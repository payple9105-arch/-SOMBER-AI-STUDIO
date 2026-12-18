// Service worker de Somber: abre la app al instante y funciona sin conexión para lo ya visto.
// No guarda nada de Supabase ni del servidor de IA (otros dominios): eso siempre va a la red.
const VERSION = "somber-v1";
const SCOPE = self.registration.scope;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll([SCOPE, SCOPE + "manifest.webmanifest", SCOPE + "icon-192.png"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !req.url.startsWith(SCOPE)) return;
  // Vídeos: el navegador pide trozos (Range); se dejan pasar tal cual.
  if (req.headers.has("range") || url.pathname.endsWith(".mp4")) return;

  // La página: primero la red (para ver siempre la última versión); sin conexión, la guardada.
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req).then((res) => { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(SCOPE, copy)); return res; })
        .catch(() => caches.match(SCOPE).then((r) => r || Response.error())),
    );
    return;
  }
  // Archivos con huella (assets/…) e imágenes: de la caché si ya están, si no de la red.
  if (url.pathname.includes("/assets/") || /\.(png|jpe?g|svg|webp|woff2?)$/.test(url.pathname)) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
        return res;
      })),
    );
  }
});

// Tocar el aviso «tu vídeo está listo» abre (o enfoca) la app.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => c.url.startsWith(SCOPE));
      return open ? open.focus() : self.clients.openWindow(SCOPE);
    }),
  );
});
