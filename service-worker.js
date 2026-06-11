const CACHE_NAME = "technical-mastery-os-v5.6.0";
const ASSETS = [
  "./",
  "./index.html",
  "./src/styles.css",
  "./src/main.js",
  "./src/app/storage.js",
  "./src/app/state.js",
  "./src/app/search.js",
  "./src/app/schema.js",
  "./src/app/analytics.js",
  "./src/app/markdown.js",
  "./src/components/ui.js",
  "./data/roadmap.json",
  "./data/resources.json",
  "./data/tracks/ai-ml.json",
  "./data/tracks/cybersecurity.json",
  "./data/tracks/fitness.json",
  "./data/systems.json",
  "./data/graph.json",
  "./data/snippets.json",
  "./data/achievements.json",
  "./data/changelog.json",
  "./data/projects_pool.json",
  "./notes/phases/p0.md",
  "./notes/phases/p1.md",
  "./notes/phases/p2.md",
  "./notes/phases/p3.md",
  "./notes/phases/p4.md",
  "./notes/phases/p5.md",
  "./notes/phases/p6.md",
  "./notes/phases/p7.md",
  "./notes/phases/p8.md",
  "./notes/phases/p9.md",
  "./notes/phases/p10.md"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  
  const url = new URL(event.request.url);
  const isDynamicAsset = url.pathname.includes("/data/") || url.pathname.includes("/src/");
  
  if (isDynamicAsset) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) => {
        return cache.match(event.request).then((cached) => {
          const fetched = fetch(event.request).then((networkResponse) => {
            cache.put(event.request, networkResponse.clone());
            return networkResponse;
          }).catch(() => null);
          return cached || fetched;
        });
      })
    );
  } else {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          return response;
        });
      })
    );
  }
});
