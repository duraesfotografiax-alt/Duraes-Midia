// Service worker: deixa o app instalável e mostra as notificações do Fluxo da Mídia.
const VER = "2026-12-25c", CASCA = "duraes-app-" + VER, IMG = "duraes-img-1";
const ARQ = ["./", "app.js?v=" + VER, "novo.css?v=" + VER, "config.js", "lib/supabase.js", "lib/jszip.min.js", "lib/jspdf.umd.min.js", "fonts/archivo.woff2", "fonts/oswald.woff2", "manifest.json", "icon-192.png"];
// guarda o app inteiro no celular: ou grava tudo, ou nada
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(CASCA).then(c => c.addAll(ARQ.map(u => new Request(u, { cache: "reload" }))))); });
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("duraes-app-") && k !== CASCA) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("fetch", e => {
  const r = e.request, u = new URL(r.url), base = new URL(self.registration.scope).pathname;
  if (r.method !== "GET") return;
  // logos e foto da igreja: guarda no celular (cada arquivo tem nome único e nunca muda)
  if (u.pathname.includes("/storage/v1/object/public/midia/")){
    if (r.mode !== "cors") return;
    e.respondWith((async () => {
      const c = await caches.open(IMG), h = await c.match(r.url); if (h) return h;
      const n = await fetch(r); if (n.ok){ c.put(r.url, n.clone()).then(async () => { const k = await c.keys(); if (k.length > 250) await c.delete(k[0]); }).catch(() => {}); } return n;
    })()); return;
  }
  if (u.origin !== location.origin || !u.pathname.startsWith(base)) return;
  const p = u.pathname.slice(base.length);
  if (r.mode === "navigate"){
    if (p !== "" && p !== "index.html") return;
    e.respondWith((async () => {
      const c = await caches.open(CASCA), h = await c.match("./");
      if (!h) return fetch(r);
      const ac = new AbortController(), t = setTimeout(() => ac.abort(), 4000);
      try{ const n = await fetch(r.url, { signal: ac.signal, cache: "no-cache" }); return n.ok ? n : h; }catch(_){ return h; }finally{ clearTimeout(t); }
    })()); return;
  }
  if (p === "version.json") return;
  // IA de achar texto: 16 MB, baixa uma vez só e fica entre as versões
  if (p.startsWith("ia/") && p !== "ia/titulo.js"){
    e.respondWith((async () => { const c = await caches.open("duraes-ia-1"), h = await c.match(r.url); if (h) return h; const n = await fetch(r); if (n.ok) c.put(r.url, n.clone()).catch(() => {}); return n; })()); return;
  }
  if (/^(app\.js|novo\.css|config\.js|heic-csp\.js|manifest\.json|icon-|lib\/|fonts\/|ia\/titulo\.js)/.test(p))
    e.respondWith((async () => {
      const c = await caches.open(CASCA), h = await c.match(r.url); if (h) return h;
      const n = await fetch(r); if (n.ok) c.put(r.url, n.clone()).catch(() => {}); return n;
    })());
});

self.addEventListener("push", e => {
  let d = {};
  try{ d = e.data ? e.data.json() : {}; }catch(_){ d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "Fluxo da Mídia", {
    body: d.body || "Abra o app para ver as postagens de hoje.",
    icon: "icon-192.png",
    badge: "icon-192.png",
    tag: d.tag || "fluxo",
    renotify: true,
    data: { url: d.url || "./?aba=fluxo" }
  }));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "./?aba=fluxo", self.registration.scope).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all){
      if (c.url.startsWith(self.registration.scope)){
        try{ c.postMessage({ abrir: "fluxo" }); }catch(_){}
        return c.focus();
      }
    }
    return self.clients.openWindow(url);
  })());
});
