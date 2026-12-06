// Kiwiti's phone app works offline: the app itself is cached; everything live
// goes over Kiwi Link (not through here). Things shared to Kiwiti from other
// apps (Android) wait in the outbox until the laptop is reachable.
const CACHE = "kiwiti-v1";

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["./", "manifest.webmanifest", "icon-192.png"])).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

function db() {
  return new Promise((ok, no) => {
    const r = indexedDB.open("kiwiti", 1);
    r.onupgradeneeded = () => {
      for (const s of ["pocket", "outbox"]) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: "id" });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}

async function shared(req) {
  try {
    const form = await req.formData();
    const d = await db();
    const tx = d.transaction("outbox", "readwrite");
    for (const f of form.getAll("f")) {
      if (!(f instanceof File)) continue;
      const pdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
      tx.objectStore("outbox").put({ id: Date.now() + Math.random(), path: pdf ? `/api/pdf?name=${encodeURIComponent(f.name)}` : "img", blob: f, label: f.name || "Photo" });
    }
    await new Promise((ok) => (tx.oncomplete = ok));
  } catch {}
  return Response.redirect("./#shared", 303);
}

self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return;
  if (e.request.method === "POST" && u.pathname.endsWith("/share")) return e.respondWith(shared(e.request));
  if (e.request.method !== "GET") return;
  // Hashed build files never change: cache first. The page itself: network first.
  if (u.pathname.includes("/assets/")) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => {
      const copy = r.clone();
      if (r.ok) caches.open(CACHE).then((c) => c.put(e.request, copy));
      return r;
    })));
  } else {
    e.respondWith(fetch(e.request).then((r) => {
      const copy = r.clone();
      if (r.ok) caches.open(CACHE).then((c) => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || caches.match("./"))));
  }
});
