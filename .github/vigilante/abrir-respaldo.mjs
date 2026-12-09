// Abre un respaldo cifrado (lo usa Claude o David si hace falta restaurar).
// Uso: node abrir-respaldo.mjs carniceros-AAAA-MM-DD.enc llave-privada-respaldos.pem > respaldo.json
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import crypto from "node:crypto";
const [file, keyFile] = process.argv.slice(2);
const b = readFileSync(file);
if (b.subarray(0, 4).toString() !== "CXR1") throw new Error("No es un respaldo de Carniceros");
const l = b.readUInt16BE(4); let o = 6;
const wrapped = b.subarray(o, o += l), iv = b.subarray(o, o += 12), tag = b.subarray(o, o += 16), enc = b.subarray(o);
const key = crypto.privateDecrypt({ key: readFileSync(keyFile), oaepHash: "sha256", padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, wrapped);
const d = crypto.createDecipheriv("aes-256-gcm", key, iv); d.setAuthTag(tag);
process.stdout.write(gunzipSync(Buffer.concat([d.update(enc), d.final()])));
