const APP_VERSION='7.31';
const CACHE_PREFIX='agenda-reparto-v';
const C=CACHE_PREFIX+APP_VERSION.replace(/\./g,'-')+'-online';
const APP_SHELL=['./manifest.webmanifest','./icon-192.png','./icon-512.png'];
const APP_URL=new URL('./',self.registration.scope);
const INDEX_URL=new URL('./index.html',APP_URL).href;
const SHELL_URLS=APP_SHELL.map(file=>new URL(file,APP_URL).href);
const MARKER='<meta name="agenda-version" content="'+APP_VERSION+'">';

async function verifiedIndex(response){
  return response.ok && (await response.clone().text()).includes(MARKER);
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache=await caches.open(C);
    // Non attivare il nuovo SW finché il corrispondente index non è online.
    // Evita cache incoerenti se su GitHub i file vengono pubblicati separatamente.
    const url=new URL(INDEX_URL);
    url.searchParams.set('agenda_update_check',APP_VERSION+'-'+Date.now());
    const index=await fetch(url.href,{cache:'no-store'});
    if(!await verifiedIndex(index)) throw new Error('Index non ancora allineato alla versione '+APP_VERSION);
    await cache.addAll(SHELL_URLS.map(file=>new Request(file,{cache:'reload'})));
    await cache.put(INDEX_URL,index);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys=await caches.keys();
    // L'origine GitHub Pages può ospitare anche altri progetti.
    await Promise.all(keys.filter(key=>key.startsWith(CACHE_PREFIX) && key!==C).map(key=>caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if(event.request.method!=='GET') return;
  const url=new URL(event.request.url);
  if(url.origin!==APP_URL.origin || !url.pathname.startsWith(APP_URL.pathname)) return;
  const isIndex=url.pathname===new URL(INDEX_URL).pathname || url.pathname===APP_URL.pathname;

  // Il controllo di versione deve leggere la rete, mai la copia offline.
  if(isIndex && url.searchParams.has('agenda_update_check')){
    event.respondWith(fetch(event.request,{cache:'no-store'}));
    return;
  }

  if(isIndex && event.request.mode==='navigate'){
    event.respondWith((async () => {
      let cache;
      try { cache=await caches.open(C); } catch(error) { console.warn(error); }
      let fresh;
      try { fresh=await fetch(event.request,{cache:'no-store'}); }
      catch(error) {
        return (cache && await cache.match(INDEX_URL)) || Response.error();
      }
      if(fresh.ok){
        // Una risposta valida va consegnata anche se lo storage è pieno.
        // Conserva una copia offline coerente con questo service worker.
        try {
          if(cache && await verifiedIndex(fresh)) await cache.put(INDEX_URL,fresh.clone());
        } catch(error) { console.warn('Cache indice:',error); }
        return fresh;
      }
      if((fresh.status===404 || fresh.status>=500) && cache){
        return (await cache.match(INDEX_URL)) || fresh;
      }
      return fresh;
    })());
    return;
  }

  // Solo risorse statiche dell'app; non intercettare richieste a Supabase
  // né contenuti di altre applicazioni ospitate sulla stessa origine.
  if(SHELL_URLS.includes(url.href)){
    event.respondWith((async () => {
      const cache=await caches.open(C);
      return (await cache.match(event.request)) || fetch(event.request,{cache:'no-store'});
    })());
  }
});

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_) {}
  const title = data.title || 'Agenda Reparto';
  const options = {
    body: data.body || 'Nuovo aggiornamento nell’agenda.',
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag: data.tag || 'agenda-reparto',
    renotify: true,
    data: { url: data.url || './' }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || './', self.location.origin).href;
  event.waitUntil((async () => {
    const clientsList = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clientsList) {
      if ('focus' in client) {
        if ('navigate' in client) {
          try { await client.navigate(target); } catch (_) {}
        }
        return client.focus();
      }
    }
    if (clients.openWindow) return clients.openWindow(target);
  })());
});
