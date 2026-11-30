// PEANUT OS Offline-Speicher. Bei jeder Aenderung VERSION hochzaehlen.
var VERSION='peanut-v1';
var FILES=['./','index.html','fonts/barlow-400.woff2','fonts/barlow-500.woff2','fonts/barlow-600.woff2','fonts/barlow-700.woff2'];

self.addEventListener('install',function(e){
  e.waitUntil(caches.open(VERSION).then(function(c){return c.addAll(FILES)}).then(function(){return self.skipWaiting()}));
});
self.addEventListener('activate',function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){return k!==VERSION}).map(function(k){return caches.delete(k)}));
  }).then(function(){return self.clients.claim()}));
});
// Erst Internet versuchen (dann ist die Seite aktuell), ohne Netz aus dem Speicher.
self.addEventListener('fetch',function(e){
  if(e.request.method!=='GET')return;
  // Nach 3 Sekunden ohne Antwort (z. B. WLAN ohne Internet) den Speicher nehmen.
  var net=new Promise(function(ok,fail){setTimeout(fail,3000);fetch(e.request).then(ok,fail)});
  e.respondWith(net.then(function(r){
    if(r&&r.ok){var copy=r.clone();caches.open(VERSION).then(function(c){c.put(e.request,copy)})}
    return r;
  }).catch(function(){
    return caches.match(e.request,{ignoreSearch:true}).then(function(r){return r||caches.match('index.html')});
  }));
});
