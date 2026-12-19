// Service worker de Loupiot : la page, les icônes et les voix fonctionnent hors ligne.
// Change VERSION à chaque mise à jour des fichiers (surtout du dossier voix/) pour que les appareils rafraîchissent leur cache.
const VERSION = "loupiot-1";
const CORE = ["./", "index.html", "manifest.webmanifest", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png", "voix/manifest.js"];

self.addEventListener("install", e => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await Promise.all(CORE.map(u => cache.add(u).catch(() => {})));   // un fichier absent ne bloque pas l'installation
    try {   // toutes les voix listées dans voix/manifest.js, par petits groupes
      const txt = await (await fetch("voix/manifest.js", { cache: "no-store" })).text();
      const keys = [...txt.matchAll(/"([0-9a-f]{8})"/g)].map(m => m[1]);
      for (let i = 0; i < keys.length; i += 8)
        await Promise.all(keys.slice(i, i + 8).map(k => cache.add("voix/" + k + ".mp3").catch(() => {})));
    } catch (err) {}
  })());
});

self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;   // météo et autres sites : réseau direct
  const fresh = req.mode === "navigate" || /\/(voix\/manifest\.js|manifest\.webmanifest)$/.test(url.pathname);
  e.respondWith(fresh ? networkFirst(req) : cacheFirst(req));
});

async function networkFirst(req) {   // la page et les listes : toujours à jour en ligne, copie en cache hors ligne
  const cache = await caches.open(VERSION);
  try { const res = await fetch(req); if (res.ok) cache.put(req, res.clone()); return res; }
  catch (err) {
    return (await cache.match(req, { ignoreSearch: true }))
      || (req.mode === "navigate" ? (await cache.match("index.html")) || (await cache.match("./")) : null)
      || Response.error();
  }
}

async function cacheFirst(req) {   // icônes et voix : le cache d'abord
  const cache = await caches.open(VERSION);
  let res = await cache.match(req.url, { ignoreSearch: true });   // par adresse : la requête Range d'iOS ne doit pas gêner
  if (!res) {
    try { const net = await fetch(req.url); if (net.ok) cache.put(req.url, net.clone()); res = net; }
    catch (err) { return Response.error(); }
  }
  return req.headers.has("range") ? rangeOf(req, res) : res;
}

async function rangeOf(req, res) {   // Safari exige des réponses partielles (206) pour lire l'audio
  if (!res.ok || res.status === 206) return res;
  const buf = await res.arrayBuffer(), size = buf.byteLength;
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get("range")) || [];
  let start = m[1] ? +m[1] : 0, end = m[2] ? Math.min(+m[2], size - 1) : size - 1;
  if (!m[1] && m[2]) { start = Math.max(0, size - +m[2]); end = size - 1; }   // « les N derniers octets »
  if (start >= size) return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + size } });
  return new Response(buf.slice(start, end + 1), { status: 206, headers: {
    "Content-Type": res.headers.get("Content-Type") || "audio/mpeg",
    "Content-Range": "bytes " + start + "-" + end + "/" + size, "Content-Length": String(end - start + 1) } });
}
