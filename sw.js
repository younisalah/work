/* work - offline shell */
var CACHE = "work-v10";
var CORE = [
  "./",
  "./index.html",
  "./css/style.css",
  "./js/main.js",
  "./manifest.json",
  "./assets/fonts/merriweather.woff2",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/icons/icon-maskable-192.png",
  "./assets/icons/icon-maskable-512.png"
];
var DATA = "./data/items.json";
var EMPTY = JSON.stringify({ items: [] });

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      return Promise.all(
        CORE.map(function (u) {
          return c.add(new Request(u, { cache: "reload" })).catch(function () {});
        })
      ).then(function () {
        /* the task file is optional: a missing file must not break install */
        return c.add(new Request(DATA, { cache: "reload" })).catch(function () {});
      });
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== CACHE) return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

function networkFirst(req, fallbackUrl) {
  /* bypass the browser http cache: github pages serves assets with a
     10 minute max-age, which kept old css on screen after a deploy */
  return fetch(new Request(req, { cache: "reload" })).then(function (res) {
    if (res && res.ok) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
    }
    return res;
  }).catch(function () {
    return caches.match(req, { ignoreSearch: true }).then(function (hit) {
      if (hit) return hit;
      if (fallbackUrl) return caches.match(fallbackUrl, { ignoreSearch: true });
      throw new Error("offline");
    });
  });
}

function staleWhileRevalidate(req) {
  return caches.match(req, { ignoreSearch: true }).then(function (hit) {
    var net = fetch(req).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
      }
      return res;
    }).catch(function () { return hit; });
    return hit || net;
  });
}

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  /* task list: try the repo first so edits show up on refresh */
  if (url.pathname.indexOf("/data/items.json") !== -1) {
    e.respondWith(
      networkFirst(req).catch(function () {
        return caches.match(req, { ignoreSearch: true }).then(function (hit) {
          return hit || new Response(EMPTY, { headers: { "Content-Type": "application/json" } });
        });
      })
    );
    return;
  }

  if (req.mode === "navigate") {
    e.respondWith(networkFirst(req, "./index.html").catch(function () {
      return caches.match("./index.html", { ignoreSearch: true });
    }));
    return;
  }

  /* css and js go to the network first so a deploy lands on the next reload */
  if (/\.(css|js)$/.test(url.pathname)) {
    e.respondWith(networkFirst(req));
    return;
  }

  e.respondWith(staleWhileRevalidate(req));
});
