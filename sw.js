/* Cuentas Claras · service worker
 * - Guarda la app en el celular para que abra rápido (los datos siempre van y vienen del servidor).
 * - Recibe lo que se comparte desde WhatsApp (POST a ./compartir), lo deja en caché y abre "Nuevo" con el archivo.
 */
const VERSION = 'cc-1.3.1';
const ARCHIVOS = ['./', 'index.html', 'estilos.css', 'app.js', 'config.js', 'manifest.webmanifest',
                  'iconos/icono-192.png', 'iconos/icono-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== VERSION && k !== 'cc-compartido').map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/compartir')) {
    e.respondWith((async () => {
      try {
        const fd = await e.request.formData();
        const fs = fd.getAll('archivo').filter(x => x && typeof x === 'object').slice(0, 3);
        const c = await caches.open('cc-compartido');
        for (const [i, f] of fs.entries()) {
          await c.put('compartido-' + i, new Response(f, { headers: {
            'Content-Type': f.type || 'application/octet-stream', 'X-Nombre': encodeURIComponent(f.name || 'compartido') } }));
        }
      } catch (err) { /* abre la app igual */ }
      return Response.redirect('./?compartido=1', 303);
    })());
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;   // el servidor de Google no se toca
  // Primero la red (para tener siempre la última versión); si no hay internet, lo guardado.
  // cache: 'no-cache' = siempre pregunta al servidor si hay versión nueva (GitHub Pages guarda copias 10 minutos)
  e.respondWith(fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' })
    .then(r => { const copia = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copia)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
