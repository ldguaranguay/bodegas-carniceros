// Vigilante de avisos: revisa insumos y pedidos y envía notificaciones push a todos los teléfonos suscritos.
// Modos:
//   cambios      -> solo lo nuevo: un pedido nuevo o que entró a 2 días. Los insumos NO se avisan solos: el administrador
//                   toca "Enviar avisos de insumos" en la app (llega como reenvío).
//   recordatorio -> todos los avisos pendientes otra vez (21:00, 6:00 y 7:00 hora de Ecuador).
// Lo ya resuelto (insumo repuesto, pedido marcado listo o borrado) no se vuelve a enviar.
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { randomInt } from "node:crypto";
import { getMessaging } from "firebase-admin/messaging";

const APP_URL = "https://ldguaranguay.github.io/bodegas-carniceros/";
const TZ = "America/Guayaquil";
const LOW = 1;
const BODEGAS = { natabuela: "Natabuela", ibarra: "Ibarra" };
let MODE = process.env.MODE === "recordatorio" ? "recordatorio" : "cambios";

const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.log("Falta el secreto FIREBASE_SERVICE_ACCOUNT; no se envía nada."); process.exit(0); }
initializeApp({ credential: cert(JSON.parse(raw)) });
const db = getFirestore();
const fcm = getMessaging();

const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" })
  .formatToParts(new Date()).map(x => [x.type, x.value]));
const today = `${p.year}-${p.month}-${p.day}`;
const daysTo = d => Math.round((Date.parse(d + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 864e5);
const fmtDate = d => new Intl.DateTimeFormat("es-EC", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(d + "T00:00:00Z"));
const where = b => b ? " · " + (BODEGAS[b] || b) : "";

// Claves temporales: un administrador las pide desde la app (Mi cuenta) en ventas/claves (solo administradores la leen).
// Se pone una clave nueva de 8 cifras, se cierran las sesiones abiertas de esa persona y la clave se deja para el administrador
// (se borra sola a las 24 h). Nunca se escribe la clave en el registro (los registros de Actions son públicos). 1 lectura por minuto.
try {
  const ref = db.doc("ventas/claves"), cs = await ref.get();
  if (cs.exists) {
    const d = cs.data(), P = d.pedidos || {}, L = d.listos || {}, upd = {};
    const TEAMC = ["geovanny", "leandro", "felipe", "mayte", "dorian", "kevin", "david"];
    for (const [u, p] of Object.entries(P)) {
      if (!TEAMC.includes(u) || !p || (L[u] && L[u].at > (p.at || 0))) { upd["pedidos." + u] = FieldValue.delete(); continue; }
      const temp = String(randomInt(10000000, 100000000)).replace(/(\d{4})(\d{4})/, "$1-$2");
      const usr = await getAuth().getUserByEmail(u + "@carniceros.app");
      await getAuth().updateUser(usr.uid, { password: temp });
      await getAuth().revokeRefreshTokens(usr.uid);
      upd["listos." + u] = { temp, at: Date.now(), by: String(p.by || "") };
      upd["pedidos." + u] = FieldValue.delete();
      console.log("Clave temporal creada para " + u + ".");
    }
    for (const [u, l] of Object.entries(L)) if (!l || Date.now() - (l.at || 0) > 864e5) upd["listos." + u] = FieldValue.delete();
    if (Object.keys(upd).length) await ref.update(upd);
  }
} catch (e) { console.log("Claves temporales: no se pudo (" + (e.code || e.message) + ")."); }

// AHORRO DE LECTURAS (el plan gratis de Firebase permite 50.000 lecturas al día; el 8-dic-2026 se acabaron a las 18:34).
// Cada minuto solo se mira si hay algo nuevo (mensajes, tareas, órdenes o reenvíos desde la última revisión completa: ~6 lecturas).
// La revisión completa (≈70 lecturas) se hace solo si hay algo nuevo, en los horarios de recordatorio o cada 10 minutos.
const stateDoc = await db.doc("notif/state").get();
{
  const st = stateDoc.exists ? stateDoc.data() : {};
  const since = (st.updatedAt || 0) - 90e3;
  const hEC = +new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(new Date());
  const remDue = [21, 6, 7].includes(hEC) && new Date().getUTCMinutes() < 15 && st.remSlot !== `${today}:${hEC}`;
  const stale = Date.now() - (st.updatedAt || 0) > 10 * 60e3;
  if (!remDue && !stale && st.v2) {
    const q = await Promise.all([
      db.collection("chat").where("at", ">", since).limit(1).get(),
      db.collection("pings").where("sent", "==", false).limit(1).get(),
      db.collection("tasks").where("createdAt", ">", since).limit(1).get(),
      db.collection("tasks").where("doneAt", ">", since).limit(1).get(),
      db.collection("workorders").where("createdAt", ">", since).limit(1).get(),
    ]);
    if (q.every(x => x.empty)) { console.log("Sin novedades (revisión rápida)."); process.exit(0); }
  }
}
const [supSnap, ordSnap, tokSnap, taskSnap] = await Promise.all([
  db.collection("supplies").get(), db.collection("orders").get(), db.collection("tokens").get(), db.collection("tasks").get()
]);
const chatSnap = await db.collection("chat").where("at", ">", Date.now() - 2 * 864e5).get().catch(() => ({ docs: [] }));
const pingSnap = await db.collection("pings").where("sent", "==", false).get();
const yday = new Date(Date.parse(today + "T00:00:00Z") - 864e5).toISOString().slice(0, 10);
const woSnap = await db.collection("workorders").where("date", ">=", yday).get();
// La orden vive hasta el mediodía (hora de Ecuador) del día siguiente a su fecha.
console.log(`Lecturas: supplies ${supSnap.size}, orders ${ordSnap.size}, tokens ${tokSnap.size}, tasks ${taskSnap.size}, chat ${chatSnap.docs.length}, pings ${pingSnap.size}, wo ${woSnap.size}`);
const woAlive = w => Date.now() < Date.parse(w.date + "T12:00:00-05:00") + 864e5;
const state = stateDoc.exists ? stateDoc.data() : {};
const seen = state.seen || {};
const first = !state.v2;
// El reloj de Cloudflare corre cada minuto (siempre manda modo "recordatorio"; aquí se decide según la hora). Los recordatorios salen solo a las 21:00, 06:00 y 07:00 (Ecuador),
// una sola vez por horario; el resto de las veces solo se avisa lo nuevo.
const hourEC = +new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(new Date());
const minEC = new Date().getUTCMinutes();
const slot = `${today}:${hourEC}`;
let remSlot = state.remSlot || "";
MODE = "cambios";
if ([21, 6, 7].includes(hourEC) && minEC < 15 && remSlot !== slot) { MODE = "recordatorio"; remSlot = slot; }

// Avisos pendientes (lo que se repite en los recordatorios)
const pending = [];
// Cambios nuevos (lo que se avisa en el momento)
const changes = [];
const keep = new Set();

for (const d of supSnap.docs) {
  const s = d.data();
  if (typeof s.qty !== "number" || s.qty > LOW) continue;
  const a = { tag: `s:${d.id}`, title: `Reponer ${s.name}`, body: `${BODEGAS[s.bodega] || s.bodega}: quedan ${s.qty}. Hay que reponer.` };
  pending.push(a);

}
const orders = ordSnap.docs.map(d => ({ id: d.id, ...d.data() })).filter(o => !o.done && o.due).sort((a, b) => a.due.localeCompare(b.due));
for (const o of orders) {
  const n = daysTo(o.due);
  const kNew = `n:${o.id}`; keep.add(kNew);
  if (n <= 2) {
    const when = n < 0 ? `Venció hace ${-n} día${n === -1 ? "" : "s"}` : n === 0 ? "Es hoy" : n === 1 ? "Es mañana" : "En 2 días";
    const a = { tag: `o:${o.id}`, title: `Pedido: ${o.title}`, body: `${when} (${fmtDate(o.due)})${o.dest ? " · " + o.dest : ""}` };
    pending.push(a);
    const k = `o:${o.id}:${o.due}:${Math.max(n, -1)}`; keep.add(k);
    if (!seen[k]) { changes.push({ ...a, key: k }); seen[kNew] = seen[kNew] || Date.now(); continue; }
  }
  if (!seen[kNew]) changes.push({ key: kNew, tag: `o:${o.id}`, title: `Nuevo pedido: ${o.title}`, body: `Para el ${fmtDate(o.due)}${o.dest ? " · " + o.dest : ""}` });
}
// Pedido cambiado (título, fecha, destino o nota): se avisa a todos en el momento.
for (const d of ordSnap.docs) {
  const o = { id: d.id, ...d.data() }; if (o.done || !o.due) continue;
  const sig = [o.title || "", o.due || "", o.dest || "", o.note || ""].join("|");
  const kSig = `e:${o.id}`; keep.add(kSig);
  const prevSig = seen[kSig + ":sig"]; keep.add(kSig + ":sig");
  if (prevSig !== undefined && prevSig !== sig && seen[`n:${o.id}`]) {
    changes.push({ key: `e:${o.id}:${Date.now()}`, tag: `o:${o.id}`, title: `Pedido cambiado: ${o.title}`, body: `Para el ${fmtDate(o.due)}${o.dest ? " · " + o.dest : ""}${o.note ? " · " + o.note : ""}` });
  }
  seen[kSig + ":sig"] = sig;
}

// Tareas: la tarea nueva le llega solo al bodeguero asignado; la tarea terminada, al administrador.
const uname = u => { u = String(u || ""); return u.charAt(0).toUpperCase() + u.slice(1); };
for (const d of taskSnap.docs) {
  const t = d.data();
  if (t.status === "pendiente") {
    const a = { tag: `t:${d.id}`, to: t.assignee, title: `Tarea: ${t.title}`, body: (t.due ? `Para el ${fmtDate(t.due)}. ` : "") + "Termínala con una foto en la app." };
    pending.push(a);
    const k = `t:${d.id}:${t.assignee}`; keep.add(k);
    if (!seen[k]) changes.push({ ...a, title: `Nueva tarea: ${t.title}`, key: k });
  } else if (t.status === "hecha" && t.doneAt && Date.now() - t.doneAt < 7 * 864e5) {
    const k = `td:${d.id}`; keep.add(k);
    if (!seen[k]) changes.push({ key: k, tag: `td:${d.id}`, to: t.createdBy || "kevin", title: `Tarea terminada: ${t.title}`, body: `${uname(t.doneBy)} la terminó${t.note ? ": " + t.note : "."} Mira la foto en la app.` });
  }
}

// Órdenes de trabajo: le llegan a quienes se eligió (o a todo el equipo); cada uno la marca recibida
// y quien la envió recibe el aviso. Se recuerdan solo a quienes no la han recibido.
for (const d of woSnap.docs) {
  const w = d.data();
  if (!woAlive(w)) continue;
  const recv = w.recv || {};
  const to = (w.assignees && w.assignees.length) ? w.assignees : (w.assignee ? [w.assignee] : []);
  const a = { tag: `w:${d.id}`, toList: to, staff: !to.length, title: `Orden de trabajo: ${w.title}`, body: `${w.date === today ? "Hoy" : fmtDate(w.date)}${w.time ? " a las " + w.time : ""}${w.code ? " · Código " + w.code : ""}${w.dest ? " · " + w.dest : ""}` };
  const left = to.filter(u => !recv[u]);
  if (to.length ? left.length : !Object.keys(recv).length) pending.push({ ...a, toList: left });
  const k = `w:${d.id}`; keep.add(k);
  if (!seen[k]) changes.push({ ...a, title: `Nueva orden de trabajo: ${w.title}`, key: k });
  for (const u of Object.keys(recv)) {
    const kr = `wr:${d.id}:${u}`; keep.add(kr);
    if (!seen[kr] && w.createdBy && u !== w.createdBy) changes.push({ key: kr, tag: kr, to: w.createdBy, title: `Orden recibida: ${w.title}`, body: `${uname(u)} recibió la orden.` });
  }
}

// Chat del equipo: el mensaje le llega a quien va dirigido; la respuesta rápida (👍/👎/✓), a quien lo escribió.
// Los mensajes automáticos de tareas y órdenes no se avisan aquí (ya tienen su propio aviso).
const TEAM = ["geovanny", "leandro", "felipe", "mayte", "dorian", "kevin", "david"];
const RXN = { ok: "👍 De acuerdo", no: "👎 No", done: "✓ Hecho" };
for (const d of chatSnap.docs) {
  const m = d.data();
  if (m.to === "grupo") {
    const k = `ch:${d.id}`; keep.add(k);
    if (!seen[k]) changes.push({ key: k, tag: "ch:grupo", toList: TEAM.filter(u => u !== m.from), title: `Grupo · ${uname(m.from)}`, body: (m.text || "").slice(0, 200) || "📷 Envió una foto" });
    for (const [u, r] of Object.entries(m.rx || {})) {
      if (!r || u === m.from) continue;
      const kr = `chr:${d.id}:${u}:${r}`; keep.add(kr);
      if (!seen[kr]) changes.push({ key: kr, tag: `chr:${d.id}`, to: m.from, title: `${uname(u)}: ${RXN[r] || r}`, body: (m.text || "Tu mensaje en el grupo").slice(0, 200) });
    }
    continue;
  }
  if (m.kind === "msg" || !m.kind) {
    const k = `ch:${d.id}`; keep.add(k);
    if (!seen[k]) changes.push({ key: k, tag: `ch:${m.from}`, to: m.to, title: `Mensaje de ${uname(m.from)}`, body: (m.text || "").slice(0, 200) || "📷 Te envió una foto" });
  }
  if (m.react) {
    const kr = `chr:${d.id}:${m.react}`; keep.add(kr);
    if (!seen[kr]) changes.push({ key: kr, tag: `chr:${d.id}`, to: m.from, title: `${uname(m.to)}: ${RXN[m.react] || m.react}`, body: (m.kind === "msg" ? m.text : m.title || m.text || "").slice(0, 200) || "Tu mensaje" });
  }
}

// Los insumos solo se recuerdan a las 21:00 y a las 7:00 (no a las 6:00).
if (MODE === "recordatorio" && hourEC === 6) for (let i = pending.length - 1; i >= 0; i--) if (pending[i].tag.startsWith("s:")) pending.splice(i, 1);
const pendTags = new Set(pending.map(a => a.tag));
let toSend = MODE === "recordatorio" ? [...pending.map(a => ({ ...a, title: "Recordatorio · " + a.title })), ...changes.filter(c => !pendTags.has(c.tag))] : changes;
if (first && MODE === "cambios") { console.log("Primera ejecución: se registran los avisos actuales sin enviarlos."); toSend = []; }
for (const c of changes) seen[c.key] = Date.now();
// Reenvíos pedidos por un administrador (botón 🔔): se mandan siempre, una sola vez cada uno.
const pings = pingSnap.docs.filter(d => Date.now() - (d.data().at || 0) < 864e5);
for (const d of pings) { const x = d.data(); toSend.push({ tag: `p:${x.kind}:${x.ref}`, to: x.to || "", title: x.title, body: x.body }); }

// Un mismo teléfono puede quedar con varios tokens (al reinstalar o actualizar la app) y recibir el aviso repetido:
// por persona y por teléfono (mismo navegador) se usa solo el token más reciente; los viejos se borran.
const newest = {}, stale = [];
for (const d of tokSnap.docs) { const x = d.data(), k = (x.user || x.role || "") + "|" + (x.ua || d.id);
  if (!newest[k]) newest[k] = d; else if ((x.at || 0) > (newest[k].data().at || 0)) { stale.push(newest[k].id); newest[k] = d; } else stale.push(d.id); }
const tokens = Object.values(newest).map(d => d.id);
// Solo se acepta un nombre del equipo (un teléfono con otro nombre se trata como invitado).
const tokUser = Object.fromEntries(tokSnap.docs.map(d => [d.id, TEAM.includes(d.data().user) ? d.data().user : ""]));
const tokRole = Object.fromEntries(tokSnap.docs.map(d => [d.id, d.data().role || ""]));
console.log(`Modo ${MODE}. Pendientes: ${pending.length}, cambios nuevos: ${changes.length}, a enviar: ${toSend.length}, teléfonos: ${tokens.length}`);

// Al tocar el aviso, la app se abre en la sección de la que trata.
const sectionFor = tag => { const k = String(tag || "").replace(/^p:/, "").split(":")[0];
  return k === "ch" || k === "chr" ? "chat" : ["t", "td", "w", "wr"].includes(k) ? "tareas" : k === "o" ? "pedidos" : k === "s" ? "insumos" : "inicio"; };
const dead = new Set();
let okN = 0, badN = 0;
for (const a of toSend) {
  const list = a.toList && a.toList.length ? tokens.filter(t => a.toList.includes(tokUser[t])) : a.to ? tokens.filter(t => tokUser[t] === a.to) : a.staff ? tokens.filter(t => tokRole[t] === "bodeguero") : tokens;
  for (let i = 0; i < list.length; i += 500) {
    const batch = list.slice(i, i + 500).filter(t => !dead.has(t));
    if (!batch.length) continue;
    const res = await fcm.sendEachForMulticast({
      tokens: batch,
      webpush: {
        headers: { Urgency: "high", TTL: "43200" },
        notification: { title: a.title, body: a.body, icon: APP_URL + "icons/icon-192.png", badge: APP_URL + "icons/icon-192.png", tag: a.tag, renotify: true, vibrate: [200, 100, 200, 100, 400] },
        fcmOptions: { link: APP_URL + "#go=" + sectionFor(a.tag) }
      }
    });
    res.responses.forEach((r, j) => {
      const code = r.error && r.error.code;
      if (code === "messaging/registration-token-not-registered" || code === "messaging/invalid-registration-token" || code === "messaging/invalid-argument") dead.add(batch[j]);
    });
    // Los registros de GitHub de un repositorio público los puede ver cualquiera: no se escribe el texto del aviso ni a quién va.
    okN += res.successCount; badN += res.failureCount;
    console.log(`Aviso tipo ${String(a.tag).split(":")[0]}: ${res.successCount} enviados, ${res.failureCount} fallidos`);
  }
}
for (const d of pingSnap.docs) await d.ref.update({ sent: true, sentAt: Date.now() });
for (const t of [...dead, ...stale]) await db.collection("tokens").doc(t).delete().catch(() => {});
if (dead.size) console.log(`Teléfonos dados de baja: ${dead.size}`);

// Para los administradores (campana de la app): cuántos teléfonos de cada persona reciben avisos y cómo salió el último recordatorio.
// Se guarda en ventas/avisos-estado (solo los administradores la leen) y solo si algo cambió, para ahorrar escrituras.
try {
  const phones = {};
  for (const t of tokens) if (!dead.has(t)) { const u = tokUser[t] || "invitado"; phones[u] = (phones[u] || 0) + 1; }
  const sig = JSON.stringify(Object.entries(phones).sort());
  if (MODE === "recordatorio" || sig !== state.avSig) {
    const upd = { phones, at: Date.now() };
    if (MODE === "recordatorio") upd.lastRem = { at: Date.now(), slot, avisos: toSend.length, ok: okN, fail: badN };
    await db.doc("ventas/avisos-estado").set(upd, { merge: true });
    state.avSig = sig;
  }
} catch (e) { console.log("Estado de avisos: no se pudo guardar (" + (e.code || e.message) + ")."); }

// Olvidar lo resuelto, para que si vuelve a pasar se avise de nuevo
for (const k of Object.keys(seen)) if (!keep.has(k)) delete seen[k];
await db.doc("notif/state").set({ v2: true, seen, remSlot, updatedAt: Date.now(), lastMode: MODE, avSig: state.avSig || "" });
