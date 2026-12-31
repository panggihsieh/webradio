// Keeps the page itself usable offline. Radio and weather always need the network.
const CACHE = 'webradio-1'
const FILES = ['./', 'app.css', 'app.js', 'stations.json', 'regions.json', 'manifest.webmanifest', 'icon-192.png']

self.addEventListener('install', e => {
  self.skipWaiting()
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)))
})

self.addEventListener('activate', e => {
  // Other pages may share this origin on GitHub Pages: only touch our own caches.
  e.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(k => k.startsWith('webradio-') && k !== CACHE).map(k => caches.delete(k)))))
})

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) {
      const copy = r.clone()
      e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy)))
    }
    return r
  }).catch(() => caches.match(e.request, {ignoreSearch: true}).then(r => r || Response.error())))
})
