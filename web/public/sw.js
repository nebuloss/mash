// mash's service worker: keeps the content-named scripts and styles, and
// receives what other apps share to mash (a photo, a file, a link), which
// the page then puts in the field of the open chat. Browsers only run it
// over HTTPS.
const ASSETS = 'mash-assets-v1';
const SHARED = 'mash-share';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (e.request.method === 'POST' && url.pathname === '/share') {
    e.respondWith(receiveShare(e.request));
    return;
  }
  // Their names change with their content: what is cached is right forever.
  if (e.request.method === 'GET' && url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.open(ASSETS).then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) void c.put(e.request, res.clone());
      return res;
    }));
  }
});

async function receiveShare(req) {
  try {
    const form = await req.formData();
    const cache = await caches.open(SHARED);
    for (const k of await cache.keys()) await cache.delete(k);
    const files = form.getAll('file').filter((f) => f && typeof f === 'object');
    const meta = {
      title: String(form.get('title') || ''),
      text: String(form.get('text') || ''),
      url: String(form.get('url') || ''),
      files: files.map((f, i) => ({ i, name: f.name || 'file', type: f.type || '' })),
    };
    await cache.put('/shared/meta', new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json' } }));
    await Promise.all(files.map((f, i) => cache.put('/shared/' + i, new Response(f))));
  } catch {
    // Whatever came, the page opens.
  }
  return Response.redirect('/?share=1', 303);
}

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((ws) => (ws[0] ? ws[0].focus() : self.clients.openWindow('/'))));
});
