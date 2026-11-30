// PEANUT OS Offline-Speicher. Bei jeder Aenderung VERSION hochzaehlen.
var VERSION='peanut-v9';
importScripts('hub/files.js'); // T3 Hub: Liste der Dateien (HUB_FILES), erzeugt von tools/build-hub.sh
var TILES='peanut-tiles'; // Kartenteile: bleiben ueber Updates hinweg erhalten
var FILES=['./','index.html','barlow-400.woff2','barlow-500.woff2','barlow-600.woff2','barlow-700.woff2','apple-touch-icon.png','apple-touch-icon-152.png','apple-touch-icon-167.png'];

self.addEventListener('install',function(e){
  e.waitUntil(caches.open(VERSION).then(function(c){return c.addAll(FILES.concat(HUB_FILES))}).then(function(){return self.skipWaiting()}));
});
self.addEventListener('activate',function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){return k!==VERSION&&k!==TILES}).map(function(k){return caches.delete(k)}));
  }).then(function(){return self.clients.claim()}));
});
// Seite immer frisch holen, an GitHubs 10-Minuten-Zwischenspeicher vorbei.
function fresh(req){
  var u=req.url;
  if(/\.(woff2?|png)$/.test(u.split('?')[0]))return req;
  return new Request(u+(u.indexOf('?')<0?'?':'&')+'_='+Date.now(),{credentials:'same-origin'});
}
self.addEventListener('fetch',function(e){
  if(e.request.method!=='GET')return;
  var u=e.request.url;
  // Kartenteile: erst Speicher, sonst Internet (und dann merken)
  if(u.indexOf('tile.openstreetmap.org')>0){
    e.respondWith(caches.open(TILES).then(function(c){
      return c.match(u).then(function(hit){
        return hit||fetch(e.request).then(function(r){if(r&&r.ok)c.put(u,r.clone());return r});
      });
    }));
    return;
  }
  // Alles andere von fremden Seiten (z. B. Radio) nicht anfassen
  if(u.indexOf(self.location.origin)!==0)return;
  // Eigene Dateien: erst Internet, nach 8 Sekunden ohne Antwort der Speicher
  var net=new Promise(function(ok,fail){setTimeout(fail,8000);fetch(fresh(e.request)).then(ok,fail)});
  e.respondWith(net.then(function(r){
    if(r&&r.ok){var copy=r.clone();caches.open(VERSION).then(function(c){c.put(e.request,copy)})}
    return r;
  }).catch(function(){
    return caches.match(e.request,{ignoreSearch:true}).then(function(r){return r||caches.match('index.html')});
  }));
});
