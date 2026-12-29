// Notifications, et écran d'attente pendant que le site se réveille. Aucune page de l'arbre n'est gardée ici.
const ATTENTE=/*ATTENTE*/'';
// À l'ouverture, l'écran d'attente s'affiche tout de suite ; il ouvre ensuite /?pret=1, que l'on laisse passer.
self.addEventListener('fetch',e=>{ const u=new URL(e.request.url); if(!ATTENTE||e.request.mode!=='navigate'||e.request.method!=='GET'||u.pathname!=='/'||u.searchParams.get('pret'))return; e.respondWith(new Response(ATTENTE,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}})); });
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('push',e=>e.waitUntil(self.registration.showNotification('Arbre de famille',{body:'Tu as reçu un nouveau message.',icon:'/icon-192.png',badge:'/icon-192.png',tag:'message'})));
self.addEventListener('notificationclick',e=>{ e.notification.close(); e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(l=>{ for(const c of l){ if('focus' in c){ c.postMessage('boite'); return c.focus(); } } return self.clients.openWindow('/?boite=1'); })); });
