/* Cuentas Claras · service worker
 * - Guarda la app en el celular para que abra rápido (los datos siempre van y vienen del servidor).
 * - Recibe lo que se comparte desde WhatsApp (POST a ./compartir): archivos y texto. Lo deja en caché y abre Registro.
 * - Cola sin internet: lo registrado sin conexión queda en el celular (IndexedDB) y se envía al volver la conexión,
 *   aunque la app esté cerrada (Background Sync de Chrome; si no existe, la app lo envía al abrirse).
 */
importScripts('config.js?v=1.4.0');
const VERSION = 'cc-1.4.0';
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
        const fs = fd.getAll('archivo').filter(x => x && typeof x === 'object').slice(0, 2);
        const texto = [fd.get('titulo'), fd.get('texto')].filter(x => typeof x === 'string' && x.trim()).join('\n');
        const c = await caches.open('cc-compartido');
        for (const [i, f] of fs.entries()) {
          await c.put('compartido-' + i, new Response(f, { headers: {
            'Content-Type': f.type || 'application/octet-stream', 'X-Nombre': encodeURIComponent(f.name || 'compartido') } }));
        }
        if (texto) await c.put('compartido-texto', new Response(texto, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
      } catch (err) { /* abre la app igual */ }
      return Response.redirect('./?compartido=1', 303);
    })());
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;   // el servidor de Google no se toca
  // Primero la red (cache: 'no-cache' = siempre pregunta si hay versión nueva); si no hay internet, lo guardado.
  e.respondWith(fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' })
    .then(r => { const copia = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copia)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});

/* ---------- cola sin internet (la misma base que usa la app) ---------- */
function abrirDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('cuentas-claras', 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('cola')) db.createObjectStore('cola', { keyPath: 'idCliente' });
      if (!db.objectStoreNames.contains('config')) db.createObjectStore('config');
    };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
function pedir(db, store, modo, fn) {
  return new Promise((res, rej) => {
    const tx = db.transaction(store, modo); const q = fn(tx.objectStore(store));
    tx.oncomplete = () => res(q && q.result); tx.onerror = () => rej(tx.error);
  });
}
async function enviarCola() {
  const db = await abrirDB();
  const pin = await pedir(db, 'config', 'readonly', s => s.get('pin'));
  if (!pin) return;
  const items = await pedir(db, 'cola', 'readonly', s => s.getAll());
  for (const it of items) {
    const r = await fetch(self.CC_SERVIDOR, { method: 'POST', redirect: 'follow',
      body: JSON.stringify({ pin: pin, accion: 'guardar', datos: it.datos, archivos: it.archivos }) });
    const j = await r.json();
    if (j.ok) await pedir(db, 'cola', 'readwrite', s => s.delete(it.idCliente));
    else { it.error = j.error || 'error'; await pedir(db, 'cola', 'readwrite', s => s.put(it)); }
  }
  await pedir(db, 'config', 'readwrite', s => s.put(new Date().toISOString(), 'ultimoEnvio'));
  (await self.clients.matchAll()).forEach(c => c.postMessage({ tipo: 'cola-enviada' }));
}
self.addEventListener('sync', e => { if (e.tag === 'cola') e.waitUntil(enviarCola()); });
