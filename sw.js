// PEANUT OS Offline-Speicher. Bei jeder Aenderung VERSION hochzaehlen.
var VERSION='peanut-v18';
importScripts('hub/files.js'); // T3 Hub: Liste der Dateien (HUB_FILES), erzeugt von tools/build-hub.sh
var TILES='peanut-tiles'; // Kartenteile: bleiben ueber Updates hinweg erhalten
var OFF='peanut-offline'; // vorgeladene Karte einer geplanten Reise (wird nie automatisch geleert)
var FILES=['./','index.html','apple-touch-icon.png','apple-touch-icon-152.png','apple-touch-icon-167.png'];

self.addEventListener('install',function(e){
  e.waitUntil(caches.open(VERSION).then(function(c){return c.addAll(FILES.concat(HUB_FILES))}).then(function(){return self.skipWaiting()}));
});
self.addEventListener('activate',function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){return k!==VERSION&&k!==TILES&&k!==OFF}).map(function(k){return caches.delete(k)}));
  }).then(function(){return self.clients.claim()}));
});
// Kartenspeicher begrenzen, damit fuer die T3-Hub-Daten genug Platz bleibt (aelteste Teile fliegen raus)
var MAXT=1500,puts=0;
function trim(c){if(++puts%40)return;c.keys().then(function(k){for(var i=0;i<k.length-MAXT;i++)c.delete(k[i])})}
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
  if(/tile\.openstreetmap\.org|tile\.opentopomap\.org|World_Imagery\/MapServer\/tile/.test(u)){
    if(u.indexOf('peanut=off')>0)return; // Vorladen: PEANUT speichert selbst
    e.respondWith(caches.match(u).then(function(hit){
      return hit||caches.open(TILES).then(function(c){
        return fetch(e.request).then(function(r){if(r&&r.ok){c.put(u,r.clone()).then(function(){trim(c)})}return r});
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
