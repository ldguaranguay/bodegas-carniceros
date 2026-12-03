// Vigilante de avisos: revisa insumos y pedidos y envía notificaciones push a todos los teléfonos suscritos.
// Lo ejecuta GitHub Actions cada 10 minutos (.github/workflows/avisos.yml).
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";

const APP_URL = "https://ldguaranguay.github.io/bodegas-carniceros/";
const TZ = "America/Guayaquil";
const LOW = 2;
const HOURS = [7, 21]; // solo se envía entre las 7:00 y las 21:59, hora de Ecuador
const BODEGAS = { natabuela: "Natabuela", ibarra: "Ibarra" };

const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.log("Falta el secreto FIREBASE_SERVICE_ACCOUNT; no se envía nada."); process.exit(0); }
initializeApp({ credential: cert(JSON.parse(raw)) });
const db = getFirestore();
const fcm = getMessaging();

const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false })
  .formatToParts(new Date()).map(p => [p.type, p.value]));
const today = `${parts.year}-${parts.month}-${parts.day}`;
const hour = Number(parts.hour) % 24;
const force = process.env.FORCE === "1";
if (!force && (hour < HOURS[0] || hour > HOURS[1])) { console.log(`Fuera de horario (${hour}h). Nada que enviar.`); process.exit(0); }

const daysTo = d => Math.round((Date.parse(d + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 864e5);
const fmtDate = d => new Intl.DateTimeFormat("es-EC", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(d + "T00:00:00Z"));

const [supSnap, ordSnap, tokSnap, stateDoc] = await Promise.all([
  db.collection("supplies").get(), db.collection("orders").get(), db.collection("tokens").get(), db.doc("notif/state").get()
]);
const sent = (stateDoc.exists && stateDoc.data().sent) || {};

const alerts = [];
for (const d of supSnap.docs) {
  const s = d.data();
  if (typeof s.qty !== "number" || s.qty > LOW) continue;
  alerts.push({ key: `s:${d.id}:${s.qty}:${today}`, tag: `s:${d.id}`,
    title: `Reponer ${s.name}`, body: `${BODEGAS[s.bodega] || s.bodega}: quedan ${s.qty}. Hay que reponer.` });
}
for (const d of ordSnap.docs) {
  const o = d.data();
  if (o.done || !o.due) continue;
  const n = daysTo(o.due);
  if (n > 2) continue;
  const when = n < 0 ? `Venció hace ${-n} día${n === -1 ? "" : "s"}` : n === 0 ? "Es hoy" : n === 1 ? "Es mañana" : "En 2 días";
  alerts.push({ key: `o:${d.id}:${o.due}:${n}:${n < 0 ? today : ""}`, tag: `o:${d.id}`,
    title: `Pedido: ${o.title}`, body: `${when} (${fmtDate(o.due)})${o.bodega ? " · " + (BODEGAS[o.bodega] || o.bodega) : ""}` });
}

const pending = alerts.filter(a => force || !sent[a.key]);
const tokens = tokSnap.docs.map(d => d.id);
console.log(`Avisos activos: ${alerts.length}, nuevos: ${pending.length}, teléfonos: ${tokens.length}`);

const dead = new Set();
for (const a of pending) {
  for (let i = 0; i < tokens.length; i += 500) {
    const batch = tokens.slice(i, i + 500).filter(t => !dead.has(t));
    if (!batch.length) continue;
    const res = await fcm.sendEachForMulticast({
      tokens: batch,
      webpush: {
        notification: { title: a.title, body: a.body, icon: APP_URL + "icons/icon-192.png", badge: APP_URL + "icons/icon-192.png", tag: a.tag, renotify: true },
        fcmOptions: { link: APP_URL }
      }
    });
    res.responses.forEach((r, j) => {
      const code = r.error && r.error.code;
      if (code === "messaging/registration-token-not-registered" || code === "messaging/invalid-registration-token" || code === "messaging/invalid-argument") dead.add(batch[j]);
    });
    console.log(`"${a.title}": ${res.successCount} enviados, ${res.failureCount} fallidos`);
  }
  sent[a.key] = Date.now();
}

for (const t of dead) await db.collection("tokens").doc(t).delete();
if (dead.size) console.log(`Teléfonos dados de baja: ${dead.size}`);

// Guardar lo enviado (se olvida a los 10 días)
const cutoff = Date.now() - 10 * 864e5;
for (const k of Object.keys(sent)) if (sent[k] < cutoff) delete sent[k];
if (pending.length || dead.size) await db.doc("notif/state").set({ sent, updatedAt: Date.now() });
