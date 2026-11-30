// PEANUT OS Offline-Speicher. Bei jeder Aenderung VERSION hochzaehlen.
var VERSION='peanut-v6';
var FILES=['./','index.html','barlow-400.woff2','barlow-500.woff2','barlow-600.woff2','barlow-700.woff2','apple-touch-icon.png','apple-touch-icon-152.png','apple-touch-icon-167.png'];

self.addEventListener('install',function(e){
  e.waitUntil(caches.open(VERSION).then(function(c){return c.addAll(FILES)}).then(function(){return self.skipWaiting()}));
});
self.addEventListener('activate',function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){return k!==VERSION}).map(function(k){return caches.delete(k)}));
  }).then(function(){return self.clients.claim()}));
});
// Seite und Skripte immer frisch holen, an GitHubs 10-Minuten-Zwischenspeicher vorbei.
function fresh(req){
  var u=req.url;
  if(u.indexOf(self.location.origin)!==0||/\.woff2$/.test(u.split('?')[0]))return req;
  return new Request(u+(u.indexOf('?')<0?'?':'&')+'_='+Date.now(),{credentials:'same-origin'});
}
// Erst Internet versuchen (dann ist die Seite aktuell), ohne Netz aus dem Speicher.
self.addEventListener('fetch',function(e){
  if(e.request.method!=='GET')return;
  // Nach 3 Sekunden ohne Antwort (z. B. WLAN ohne Internet) den Speicher nehmen.
  var net=new Promise(function(ok,fail){setTimeout(fail,8000);fetch(fresh(e.request)).then(ok,fail)});
  e.respondWith(net.then(function(r){
    if(r&&r.ok){var copy=r.clone();caches.open(VERSION).then(function(c){c.put(e.request,copy)})}
    return r;
  }).catch(function(){
    return caches.match(e.request,{ignoreSearch:true}).then(function(r){return r||caches.match('index.html')});
  }));
});
