const BOX = "biup-room-files";
const files = t => [...new Set([...t.matchAll(/(?:src|href)="([^":]+)"/g)].map(m => m[1]).concat("app.js?v=" + (t.match(/data-v="(\d+)"/) || [])[1]))];
async function fresh(){ // 새 버전의 파일을 모두 받은 뒤에만 바꾼다
  const c = await caches.open(BOX), r = await fetch("./", {cache:"no-store"}); if(!r.ok) return false; const t = await r.clone().text(), old = await (await c.match("./"))?.text(); if(old === t) return false;
  await c.addAll(files(t).map(f => new Request(f, {cache:"no-store"}))); await c.put("./", r); const keep = new Set(files(t).concat("./").map(f => new URL(f, registration.scope).href)); for(const k of await c.keys()) if(!keep.has(k.url)) await c.delete(k); return !!old;
}
addEventListener("install", e => { skipWaiting(); e.waitUntil(fresh().catch(() => {})); });
addEventListener("activate", e => e.waitUntil(clients.claim()));
addEventListener("fetch", e => {
  const u = new URL(e.request.url); if(e.request.method !== "GET" || !u.href.startsWith(registration.scope)) return;
  if(e.request.mode === "navigate"){ e.respondWith(caches.match("./", {cacheName:BOX}).then(r => r || fetch(e.request))); e.waitUntil(new Promise(r => setTimeout(r, 700)).then(fresh).then(async n => { if(n) for(const c of await clients.matchAll()) c.postMessage("new"); }).catch(() => {})); }
  else e.respondWith(caches.match(e.request, {cacheName:BOX}).then(r => r || fetch(e.request)));
});
addEventListener("message", e => { if(e.data === "check") e.waitUntil(fresh().catch(() => {}).then(async () => { const t = await (await caches.match("./", {cacheName:BOX}))?.text(); e.ports[0]?.postMessage((t?.match(/data-v="(\d+)"/) || [])[1] || ""); })); });
