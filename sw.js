// Notifications seulement : aucune page n'est mise en cache.
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('push',e=>e.waitUntil(self.registration.showNotification('Arbre de famille',{body:'Tu as reçu un nouveau message.',icon:'/icon-192.png',badge:'/icon-192.png',tag:'message'})));
self.addEventListener('notificationclick',e=>{ e.notification.close(); e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(l=>{ for(const c of l){ if('focus' in c){ c.postMessage('boite'); return c.focus(); } } return self.clients.openWindow('/?boite=1'); })); });
