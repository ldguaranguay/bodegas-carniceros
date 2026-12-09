// Respaldo diario de toda la base de datos (Firestore), cifrado.
// Corre una vez al día entre las 3:30 y 3:59 de la mañana (Ecuador), justo después de que se reinicia el límite gratis de lecturas.
// Se cifra con la llave PÚBLICA de este repositorio (respaldo-publica.pem): cualquiera puede ver el archivo .enc
// pero solo se puede abrir con la llave PRIVADA, que NO está en GitHub (la guarda David).
// GitHub guarda cada respaldo 90 días (pestaña Actions → la corrida → "Artifacts").
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import crypto from "node:crypto";

const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.log("Falta FIREBASE_SERVICE_ACCOUNT"); process.exit(0); }
initializeApp({ credential: cert(JSON.parse(raw)) });
const db = getFirestore();
const TZ = "America/Guayaquil";
const today = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());

const mark = db.doc("notif/backup");
const m = await mark.get();
if (m.exists && m.data().date === today) { console.log("El respaldo de hoy ya está hecho."); process.exit(0); }

const out = {}; let n = 0;
for (const col of await db.listCollections()) {
  const snap = await col.get();
  out[col.id] = {};
  for (const d of snap.docs) out[col.id][d.id] = d.data();
  n += snap.size;
  console.log(`${col.id}: ${snap.size}`);
}
const json = Buffer.from(JSON.stringify({ fecha: new Date().toISOString(), colecciones: out }));
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12);
const c = crypto.createCipheriv("aes-256-gcm", key, iv);
const enc = Buffer.concat([c.update(gzipSync(json)), c.final()]);
const pub = readFileSync(new URL("./respaldo-publica.pem", import.meta.url));
const wrapped = crypto.publicEncrypt({ key: pub, oaepHash: "sha256", padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, key);
// Formato: "CXR1" | largo llave (2 bytes) | llave cifrada | iv (12) | etiqueta (16) | datos
const len = Buffer.alloc(2); len.writeUInt16BE(wrapped.length);
mkdirSync("respaldo", { recursive: true });
writeFileSync(`respaldo/carniceros-${today}.enc`, Buffer.concat([Buffer.from("CXR1"), len, wrapped, iv, c.getAuthTag(), enc]));
await mark.set({ date: today, docs: n, bytes: enc.length, at: Date.now() });
console.log(`Respaldo listo: ${n} documentos, ${(enc.length / 1024).toFixed(0)} KB cifrados.`);
