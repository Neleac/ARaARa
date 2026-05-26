var CACHE_NAME = "araara-v11-src-assets";
var IDLE_FRAME_COUNT = 24;
var IDLE_FRAME_URLS = [];
var LIPSYNC_CONFIGS = {
  "ara-ara": 10,
  "kawaii": 28,
  "ohayo": 22,
  "sumimasen": 14
};
var LIPSYNC_FRAME_URLS = [];
var AUDIO_URLS = [
  "./assets/audio/ohayo.mp3",
  "./assets/audio/kawaii.mp3",
  "./assets/audio/sumimasen.mp3",
  "./assets/audio/ara-ara.mp3"
];

for (var i = 0; i < IDLE_FRAME_COUNT; i += 1) {
  IDLE_FRAME_URLS.push("./assets/idle/waifu-idle-" + String(i).padStart(2, "0") + ".png");
}

Object.keys(LIPSYNC_CONFIGS).forEach(function(key) {
  for (var i = 0; i < LIPSYNC_CONFIGS[key]; i += 1) {
    LIPSYNC_FRAME_URLS.push(
      "./assets/lipsync/" + key + "/frame-" + String(i).padStart(2, "0") + ".png"
    );
  }
});

var URLS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./manifest.webmanifest",
  "./assets/favicon.png"
].concat(IDLE_FRAME_URLS, LIPSYNC_FRAME_URLS, AUDIO_URLS);

self.addEventListener("install", function(event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function(cache) {
      return cache.addAll(URLS);
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", function(event) {
  event.waitUntil(
    caches.keys().then(function(keys) {
      return Promise.all(keys.map(function(key) {
        if (key !== CACHE_NAME) {
          return caches.delete(key);
        }
        return Promise.resolve();
      }));
    }).then(function() {
      return self.clients.claim();
    })
  );
});

self.addEventListener("fetch", function(event) {
  if (event.request.method !== "GET") {
    return;
  }

  event.respondWith(
    fetch(event.request).then(function(response) {
      var url = new URL(event.request.url);
      var shouldCache = response.ok &&
        url.origin === self.location.origin &&
        (url.pathname.endsWith(".html") ||
          url.pathname.endsWith(".css") ||
          url.pathname.endsWith(".js") ||
          url.pathname.endsWith(".mp3") ||
          url.pathname.endsWith(".png") ||
          url.pathname.endsWith(".webmanifest") ||
          url.pathname === "/");

      if (shouldCache) {
        var copy = response.clone();
        caches.open(CACHE_NAME).then(function(cache) {
          cache.put(event.request, copy);
        });
      }

      return response;
    }).catch(function() {
      return caches.match(event.request).then(function(cached) {
      if (cached) {
        return cached;
      }

        return caches.match("./index.html");
      });
    })
  );
});
