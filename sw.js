// Service worker: siempre intenta la versión más nueva de la red y usa la copia guardada solo sin conexión.
// Cambia VERSION en cada publicación para que todos los teléfonos se actualicen solos.
const VERSION = "2026-12-09-74";
const CACHE = "bodegas-" + VERSION;

// Notificaciones push de Firebase Cloud Messaging (llegan con la app cerrada).
// Los mensajes traen "webpush.notification", así que el SDK los muestra solo.
try {
  importScripts("vendor/firebase-app-compat.js", "vendor/firebase-messaging-compat.js", "config.js");
  firebase.initializeApp(self.FIREBASE_CONFIG);
  firebase.messaging();
} catch (e) {}
// Numerito en el ícono de la app (como WhatsApp): sube con cada aviso que llega con la app cerrada;
// al abrir la app se pone el número real de pendientes.
const BADGE_URL = "./__badge";
const badgeGet = () => caches.open("badge").then(c => c.match(BADGE_URL)).then(r => r ? r.text() : "0").then(t => parseInt(t, 10) || 0).catch(() => 0);
const badgeSet = n => caches.open("badge").then(c => c.put(BADGE_URL, new Response(String(n)))).catch(() => {});
self.addEventListener("push", e => {
  if (!self.navigator || !self.navigator.setAppBadge) return;
  e.waitUntil(badgeGet().then(n => { n = n + 1; return badgeSet(n).then(() => self.navigator.setAppBadge(n)); }).catch(() => {}));
});
const CORE = ["./", "index.html", "config.js", "manifest.webmanifest",
  "vendor/firebase-app-compat.js", "vendor/firebase-auth-compat.js", "vendor/firebase-firestore-compat.js", "vendor/firebase-messaging-compat.js",
  "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png", "icons/logo.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== "badge").map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" }).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match("index.html")))
  );
});
// Al tocar un aviso se abre la sección de la que trata (tareas, pedidos o insumos).
const sectionFor = tag => { const k = String(tag || "").replace(/^p:/, "").split(":")[0];
  return k === "ch" || k === "chr" ? "chat" : ["t", "td", "w", "wr"].includes(k) ? "tareas" : k === "o" ? "pedidos" : k === "s" ? "insumos" : "inicio"; };
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const go = sectionFor(e.notification.tag);
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(cs => {
    if (cs.length) { cs[0].postMessage({ go }); return cs[0].focus(); }
    return self.clients.openWindow("./#go=" + go);
  }));
});
