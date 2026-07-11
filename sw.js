const CACHE = "zeta-panel-v2-6-autonomia-beta";
const RECURSOS = ["/", "/static/styles.css", "/static/app.js", "/icon.svg", "/manifest.webmanifest"];

self.addEventListener("install", evento => {
    evento.waitUntil(caches.open(CACHE).then(cache => cache.addAll(RECURSOS)));
    self.skipWaiting();
});

self.addEventListener("activate", evento => {
    evento.waitUntil(
        caches.keys().then(claves => Promise.all(
            claves.filter(clave => clave !== CACHE).map(clave => caches.delete(clave))
        ))
    );
    self.clients.claim();
});

self.addEventListener("fetch", evento => {
    if (evento.request.method !== "GET" || evento.request.url.includes("/api/")) return;
    evento.respondWith(
        fetch(evento.request)
            .then(respuesta => {
                const copia = respuesta.clone();
                caches.open(CACHE).then(cache => cache.put(evento.request, copia));
                return respuesta;
            })
            .catch(() => caches.match(evento.request))
    );
});
