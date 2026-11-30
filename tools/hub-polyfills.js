/* Ergaenzungen fuer Safari unter iOS 12 (von PEANUT, nicht Teil von T3 Hub) */
document.documentElement.setAttribute('data-theme','dark'); // PEANUT ist immer dunkel wie das Cockpit
window.onerror=function(m,f,l){var d=document.createElement('div');d.style.cssText='position:fixed;left:0;right:0;top:0;z-index:9999;background:#c0392b;color:#fff;font:15px sans-serif;padding:8px 12px';d.textContent='T3 Hub Fehler: '+m+' (Zeile '+l+')';(document.body||document.documentElement).appendChild(d)};
if(!window.structuredClone)window.structuredClone=function(o){return o===undefined?o:JSON.parse(JSON.stringify(o))};
if(window.Blob&&!Blob.prototype.text)Blob.prototype.text=function(){var b=this;return new Promise(function(ok,no){var r=new FileReader();r.onload=function(){ok(r.result)};r.onerror=function(){no(r.error)};r.readAsText(b)})};
if(window.Blob&&!Blob.prototype.arrayBuffer)Blob.prototype.arrayBuffer=function(){var b=this;return new Promise(function(ok,no){var r=new FileReader();r.onload=function(){ok(r.result)};r.onerror=function(){no(r.error)};r.readAsArrayBuffer(b)})};
if(!String.prototype.replaceAll)String.prototype.replaceAll=function(a,b){return typeof a==='string'?this.split(a).join(b):this.replace(a,b)};
if(!Object.fromEntries)Object.fromEntries=function(it){var o={};Array.from(it).forEach(function(p){o[p[0]]=p[1]});return o};
// aspect-ratio gibt es erst ab iOS 15: Hoehe aus der Breite berechnen
(function(){var A=__ASPECT__;if(window.CSS&&CSS.supports&&CSS.supports('aspect-ratio','1/1'))return;
  function fix(){for(var i=0;i<A.length;i++){var e=document.querySelectorAll(A[i][0]);for(var j=0;j<e.length;j++){var w=e[j].offsetWidth;if(w)e[j].style.height=Math.round(w/A[i][1])+'px'}}}
  var t;function soon(){clearTimeout(t);t=setTimeout(fix,30)}
  document.addEventListener('DOMContentLoaded',function(){fix();new MutationObserver(soon).observe(document.body,{childList:true,subtree:true});window.addEventListener('resize',soon)})})();
// PEANUT-Scroller: In PEANUT scrollt .app statt der ganzen Seite (altes iPad scrollt eingebettete Seiten nicht)
(function(){var orig=window.scrollTo;window.scrollTo=function(x,y){var a=document.querySelector('.app');var top=(x&&typeof x==='object')?(x.top||0):(y||0);if(a){a.scrollTop=top}else if(orig)orig.apply(window,arguments)}})();
