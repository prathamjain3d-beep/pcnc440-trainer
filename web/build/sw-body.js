// Service worker body; build/pack-assets.js prepends `const M = {path: {h: sha1, z?: 1, hdr?: 1}}` and the
// rgbez.js functions. Pages: network first (new deploys show at once), cached copy when offline.
// Assets: cache first under their content hash; .z siblings are unpacked here so loaders see the original data.
const CACHE = 'pcnc-assets', PAGES = 'pcnc-pages';
const BASE = new URL(self.registration.scope).pathname;
const TYPES = { glb: 'model/gltf-binary', gltf: 'model/gltf+json', bin: 'application/octet-stream', hdr: 'application/octet-stream',
  jpg: 'image/jpeg', png: 'image/png', js: 'text/javascript', css: 'text/css', json: 'application/json', stl: 'model/stl' };
const type = rel => TYPES[rel.split('.').pop().toLowerCase()] || 'application/octet-stream';
const keyOf = (url, h) => `${url.origin}${url.pathname}?v=${h}`;
const inflight = new Map();

// install: the pages and the (small, hashed) JS/CSS bundle, which the first visit loaded before this worker existed
self.addEventListener('install', e => e.waitUntil((async () => {
  const pages = await caches.open(PAGES), c = await caches.open(CACHE), root = new URL(BASE, location.origin);
  await Promise.all(['', ...Object.keys(PAGE_LIST)].map(p => fetch(new URL(p, root)).then(r => r.ok && pages.put(new URL(p, root), r)).catch(() => {})));
  await Promise.all(Object.entries(M).filter(([rel]) => /^assets\/[^/]+\.(js|css)$/.test(rel))
    .map(([rel, m]) => fetch(new URL(rel, root)).then(r => r.ok && c.put(keyOf(new URL(rel, root), m.h), r)).catch(() => {})));
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE);
  for (const r of await c.keys()) {          // drop files this deploy no longer has, or that changed
    const u = new URL(r.url), m = M[decodeURIComponent(u.pathname.slice(BASE.length))];
    if (!m || m.h !== u.searchParams.get('v')) await c.delete(r);
  }
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || !url.pathname.startsWith(BASE)) return;
  const rel = decodeURIComponent(url.pathname.slice(BASE.length));
  if (req.mode === 'navigate' || rel === '' || rel.endsWith('.html')) return e.respondWith(page(req));
  const m = M[rel];
  if (m && !url.search) e.respondWith(asset(rel, m, url));
});

async function page(req) {
  const c = await caches.open(PAGES);
  try { const r = await fetch(req); if (r.ok) c.put(req, r.clone()); return r; }
  catch (err) { return (await c.match(req)) || Promise.reject(err); }
}

function asset(rel, m, url) {
  const key = keyOf(url, m.h);
  if (!inflight.has(key)) {
    inflight.set(key, (async () => {
      const c = await caches.open(CACHE);
      const hit = await c.match(key);
      if (hit) return hit;
      let res = null;
      if (m.z && typeof DecompressionStream === 'function') { try { res = await unpacked(url, rel, m); } catch { res = null; } }
      if (!res) {
        const r = await fetch(url.href);
        if (!r.ok) return r;
        const b = await r.arrayBuffer();
        res = new Response(b, { headers: { 'Content-Type': r.headers.get('Content-Type') || type(rel), 'Content-Length': String(b.byteLength) } });
      }
      try { await c.put(key, res.clone()); } catch { /* storage full: still serve it */ }
      return res;
    })().finally(() => setTimeout(() => inflight.delete(key), 0)));
  }
  return inflight.get(key).then(r => r.clone());
}

async function unpacked(url, rel, m) {
  const r = await fetch(url.href + '.z');
  if (!r.ok) return null;
  let u = new Uint8Array(await r.arrayBuffer());
  if (u[0] === 0x1f && u[1] === 0x8b) u = new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  if (m.hdr) {
    if (!isPackedHdr(u)) return null;
    u = unpackHdr(u);                          // same pixels, different (literal-run) encoding than the source file
  } else {
    const h = [...new Uint8Array(await crypto.subtle.digest('SHA-1', u))].map(x => x.toString(16).padStart(2, '0')).join('');
    if (h !== m.h) return null;                // must be byte-identical to the original, else use the original
  }
  return new Response(u, { headers: { 'Content-Type': type(rel), 'Content-Length': String(u.byteLength) } });
}
