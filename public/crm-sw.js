// No CRM responses, credentials or requests are stored or replayed.
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || req.mode !== 'navigate') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  event.respondWith(fetch(req).catch(() => new Response(
    '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Interior Home Expert offline</title><main style="font:17px system-ui;margin:15vh auto;padding:24px;max-width:420px;color:#601924"><h1>Interior Home Expert</h1><p>You are offline. Connect to the internet to open your CRM.</p><a href="/">Try again</a></main>',
    {status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}}
  )));
});
