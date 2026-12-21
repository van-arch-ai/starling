self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
// Keep all workspace and session data out of persistent browser caches.
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return
  event.respondWith(
    fetch(event.request).catch(
      () =>
        new Response(
          '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>合聚变</title><body style="padding:16vh 8vw;font-family:system-ui"><h2>合聚变 · starling</h2><p>暂时无法连接工作区。请检查网络及本机服务。</p><a href="/">重新连接</a></body></html>',
          { headers: { 'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'no-store' } },
        ),
    ),
  )
})
