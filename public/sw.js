// Lumaga Service Worker
// - Programmdateien unter /assets/ haben einen Inhalts-Hash im Namen und
//   ändern sich nie: sie kommen sofort aus dem Zwischenspeicher (schnell,
//   auch bei schlechtem Empfang) und werden nur beim ersten Mal geladen.
// - Seiten und übrige Dateien: zuerst das Netz (damit Updates ankommen),
//   bei langsamer oder fehlender Verbindung nach kurzer Wartezeit die
//   zuletzt geladene Version.
// Kauf-/Server-Anfragen (/api/) und fremde Adressen (RevenueCat, Stripe,
// Support) werden nie zwischengespeichert.

const CACHE = "lumaga-v2";
const MAX_ENTRIES = 160;
const NETWORK_TIMEOUT_MS = 4000;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

async function trimCache(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_ENTRIES; i++) {
    await cache.delete(keys[i]);
  }
}

async function fetchAndStore(cache, request) {
  const response = await fetch(request);
  if (response.ok && response.type === "basic") {
    await cache.put(request, response.clone());
    trimCache(cache);
  }
  return response;
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  return fetchAndStore(cache, request);
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  const fallback = async () =>
    (await cache.match(request)) ||
    (request.mode === "navigate" ? await cache.match("/") : undefined);

  const network = fetchAndStore(cache, request);

  // Bei langsamer Verbindung nicht ewig warten, wenn eine gespeicherte
  // Version vorhanden ist.
  const timeout = new Promise((resolve) =>
    setTimeout(resolve, NETWORK_TIMEOUT_MS, "timeout")
  );

  try {
    const winner = await Promise.race([network, timeout]);
    if (winner !== "timeout") return winner;
    const cached = await fallback();
    if (cached) return cached;
    return await network;
  } catch (error) {
    const cached = await fallback();
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheFirst(request));
    return;
  }

  event.respondWith(networkFirst(request));
});
