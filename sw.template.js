const name = 'tandem-' + self.registration.scope + '-'
const cacheId = name + 'REVISION'
const files = SHELL_LIST.map(path => new URL(path,self.registration.scope).href)
self.addEventListener('install', e => e.waitUntil(caches.open(cacheId).then(cache => cache.addAll(files))))
self.addEventListener('activate', e => e.waitUntil((async () => {
  const keys = await caches.keys()
  await Promise.all(keys.filter(key => key.startsWith(name) && key !== cacheId).map(key => caches.delete(key)))
  await self.clients.claim()
})()))
self.addEventListener('fetch', e => {
  if (e.request.method === 'GET' && files.includes(e.request.url))
    // Same-origin static shell only. Module requests may have Origin headers
    // that differ from install-time requests on hosts that send Vary: Origin.
    e.respondWith(caches.open(cacheId).then(async cache => (await cache.match(e.request.url,{ignoreVary:true})) || fetch(e.request)))
})
