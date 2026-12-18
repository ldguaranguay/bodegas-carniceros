// Service worker: siempre intenta la versión más nueva de la red y usa la copia guardada solo sin conexión.
// Cambia VERSION en cada publicación para que todos los teléfonos se actualicen solos.
const VERSION = "2026-12-18-90";
const CACHE = "bodegas-" + VERSION;

// Notificaciones push de Firebase Cloud Messaging (llegan con la app cerrada).
// v 88: ya NO se usa el SDK de Firebase aquí. Ese SDK no muestra el aviso si cree que la app está "visible", y en el iPhone
// la app que quedó en segundo plano (la usaron en la tarde) sigue contando como visible: los recordatorios de las 21:00 se perdían.
// Ahora este archivo muestra cada aviso él mismo.
// Numerito en el ícono de la app (como WhatsApp): sube con cada aviso que llega con la app cerrada;
// al abrir la app se pone el número real de pendientes.
const BADGE_URL = "./__badge";
const badgeGet = () => caches.open("badge").then(c => c.match(BADGE_URL)).then(r => r ? r.text() : "0").then(t => parseInt(t, 10) || 0).catch(() => 0);
const badgeSet = n => caches.open("badge").then(c => c.put(BADGE_URL, new Response(String(n)))).catch(() => {});
const IOS = /iP(hone|ad|od)|Macintosh/.test((self.navigator && self.navigator.userAgent) || "");
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { notification: { body: e.data ? e.data.text() : "" } }; }
  const n = d.notification || {};
  const title = n.title || "Carniceros";
  const opts = { body: n.body || "", icon: n.icon || "icons/icon-192.png", badge: n.badge || "icons/icon-192.png", tag: n.tag || "", renotify: !!n.tag,
    vibrate: n.vibrate || [200, 100, 200, 100, 400], data: { link: (d.fcmOptions && d.fcmOptions.link) || n.click_action || "" } };
  e.waitUntil((async () => {
    // Con la app abierta y en pantalla (Android/computadora) no hace falta el globo: la app ya lo muestra.
    // En el iPhone se muestra siempre (Apple corta los avisos si un push llega sin mostrarse).
    const cs = await self.clients.matchAll({ type: "window", includeUncontrolled: true }).catch(() => []);
    const open = !IOS && cs.some(c => c.focused && c.visibilityState === "visible");
    if (open) cs.forEach(c => { try { c.postMessage({ push: { title, body: opts.body } }); } catch (_) {} });
    else await self.registration.showNotification(title, opts);
    if (self.navigator && self.navigator.setAppBadge) {
      const k = (await badgeGet()) + 1; await badgeSet(k); await self.navigator.setAppBadge(k).catch(() => {});
    }
  })());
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
