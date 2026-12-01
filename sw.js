/* MEDIC'S service worker: offline cache (network first) + quiz reminders. */
importScripts("quiz-engine.js", "quiz-notifications.js");

const CACHE_NAME = "medics-v19";
const PRECACHE = [
  "./", "index.html", "styles.css", "theme-neon.css", "app.js",
  "quiz-engine.js", "quiz-store.js", "quiz-notifications.js", "quiz-ui.js",
  "data/interface.json", "data/cas-index.json", "data/cas-zero-medecine-interne.json", "data/quiz.json",
  "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.allSettled(PRECACHE.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

/* Network first, so a new deployment is seen at once; the cache is the offline fallback. */
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request, { ignoreSearch: true }).then((cached) => cached || caches.match("index.html")))
  );
});

/* Quiz reminders, in the background where the browser allows it. */
self.addEventListener("periodicsync", (event) => {
  if (event.tag === QuizNotifications.SYNC_TAG) {
    event.waitUntil(QuizNotifications.check(self.registration, new Date()));
  }
});

/* A notification opens the quiz, straight on its question. */
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const url = data.url || "./index.html?quiz=1";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      const open = clients.find((client) => client.url.startsWith(self.registration.scope));
      if (open) {
        open.postMessage({ type: "medics-open-quiz", id: data.id });
        return open.focus();
      }
      return self.clients.openWindow(url);
    })
  );
});
