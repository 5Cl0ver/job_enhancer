/*
 * Job Enhancer's service worker (spec 046 E): only for web push — the
 * morning summary. It caches nothing and never touches the app's requests.
 * Registered only when the user turns push on.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let note = {};
  try {
    note = event.data ? event.data.json() : {};
  } catch {
    note = { title: "Job Enhancer", body: event.data ? event.data.text() : "" };
  }
  const title = note.title || "Job Enhancer";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: note.body || "",
      tag: note.tag || "job-enhancer",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url: note.url || "/find/results?status=new" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/find/results?status=new", self.location.origin);
  // Only ever open the app itself.
  const url = target.origin === self.location.origin ? target.href : "/find/results?status=new";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if (new URL(w.url).origin === self.location.origin && "focus" in w) {
          w.navigate(url);
          return w.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
