/*
 * MEDIC'S – Quiz reminders (local notifications).
 *
 * Shared by the page and by the service worker (importScripts), so it must not touch the DOM
 * at load time. Needs quiz-engine.js first.
 *
 * How it works
 *   - The page writes a small "snapshot" to IndexedDB after every change (answers, import,
 *     settings): reminder settings, last answer time, and for each active question its next due
 *     date and text. A service worker cannot read localStorage, hence IndexedDB.
 *   - check() reads the snapshot, asks QuizEngine.shouldNotify, and shows at most ONE
 *     notification = ONE question. Clicking it opens that question.
 *   - check() runs: while the app is open (every minute), when the app is opened or comes back
 *     to the foreground, and in the background when the browser grants periodic background sync
 *     (installed app on Chrome/Android). Without any push server a phone cannot be woken at an
 *     exact time, which is why several layers are used.
 */
(function (root, factory) {
  root.QuizNotifications = factory(root.QuizEngine);
})(typeof self !== "undefined" ? self : this, function (Engine) {
  "use strict";

  const DB_NAME = "medics-quiz";
  const STORE = "kv";
  const KEY = "snapshot";
  const SYNC_TAG = "medics-quiz-reminder";
  const NOTIFICATION_TAG = "medics-quiz";

  /* ---------------------------- snapshot (IndexedDB) ---------------------------- */

  function openDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") { reject(new Error("IndexedDB indisponible")); return; }
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function loadSnapshot() {
    try {
      const db = await openDb();
      return await new Promise((resolve) => {
        const request = db.transaction(STORE, "readonly").objectStore(STORE).get(KEY);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => resolve(null);
      });
    } catch (error) {
      return null;
    }
  }

  async function saveSnapshot(snapshot) {
    try {
      const db = await openDb();
      await new Promise((resolve) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put(snapshot, KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch (error) { /* reminders are a bonus: never break the quiz */ }
  }

  /** Called by the page whenever progress, questions or settings change. Keeps "notified". */
  async function syncSnapshot(bank, settings) {
    const previous = await loadSnapshot();
    const lastAnswerAt = Object.values(bank.progress)
      .map((p) => p.derniere_reponse).filter(Boolean).sort().pop() || null;
    await saveSnapshot({
      settings: Engine.normalizeSettings(settings),
      lastAnswerAt,
      items: Engine.buildReminderItems(bank),
      notified: previous && previous.notified ? previous.notified : { date: "", slots: [] }
    });
  }

  /* ----------------------------------- reminders ----------------------------------- */

  /**
   * Shows a reminder if the rules allow it. `registration` is a ServiceWorkerRegistration
   * (notifications must go through it to be clickable when the page is closed).
   */
  async function check(registration, now) {
    const when = now || new Date();
    const snapshot = await loadSnapshot();
    if (!snapshot) return { shown: false, reason: "pas-de-donnees" };
    const summary = Engine.summarizeReminderItems(snapshot.items || [], when);
    const decision = Engine.shouldNotify(when, snapshot.settings, {
      dueCount: summary.dueCount, newCount: summary.newCount,
      lastAnswerAt: snapshot.lastAnswerAt, notified: snapshot.notified
    });
    if (!decision.notify || !summary.next) return { shown: false, reason: decision.reason };
    const permission = typeof Notification !== "undefined" ? Notification.permission : "denied";
    if (permission !== "granted") return { shown: false, reason: "permission" };

    const waiting = summary.dueCount + summary.newCount;
    await registration.showNotification("MEDIC'S · Une question pour vous", {
      body: summary.next.q + (waiting > 1 ? "\n" + (waiting - 1) + " autre(s) en attente" : ""),
      tag: NOTIFICATION_TAG,
      icon: "icons/icon-192.png",
      badge: "icons/icon-192.png",
      data: { url: "./index.html?quiz=1&q=" + summary.next.id, id: summary.next.id }
    });
    const today = Engine.toDateString(when);
    const sameDay = snapshot.notified && snapshot.notified.date === today ? snapshot.notified.slots : [];
    snapshot.notified = { date: today, slots: sameDay.concat([decision.slot]) };
    await saveSnapshot(snapshot);
    return { shown: true, slot: decision.slot };
  }

  /* ------------------------------ page-side scheduling ------------------------------ */

  async function permissionState() {
    if (typeof Notification === "undefined") return "unsupported";
    return Notification.permission; // "default" | "granted" | "denied"
  }

  /** Must be called from a user gesture (a tap on the switch). */
  async function requestPermission() {
    if (typeof Notification === "undefined") return "unsupported";
    if (Notification.permission === "default") return Notification.requestPermission();
    return Notification.permission;
  }

  async function getRegistration() {
    if (!("serviceWorker" in navigator)) return null;
    try { return await navigator.serviceWorker.ready; } catch (error) { return null; }
  }

  let timer = null;

  /** Starts (or stops) the page-side checks according to the settings. */
  async function schedule(settings) {
    if (timer) { clearInterval(timer); timer = null; }
    const config = Engine.normalizeSettings(settings);
    const registration = await getRegistration();
    if (!registration) return { background: false };
    // Background layer: periodic sync (only where the browser allows it).
    let background = false;
    if (registration.periodicSync) {
      try {
        if (config.notifications.actif) {
          await registration.periodicSync.register(SYNC_TAG, { minInterval: 60 * 60 * 1000 });
          background = true;
        } else {
          await registration.periodicSync.unregister(SYNC_TAG);
        }
      } catch (error) { background = false; }
    }
    if (config.notifications.actif) {
      const run = () => { check(registration).catch(() => {}); };
      run();
      timer = setInterval(run, 60 * 1000);
      document.addEventListener("visibilitychange", () => { if (!document.hidden) run(); });
    }
    return { background };
  }

  /** Test button: shows a notification right now with the next question. */
  async function sendTest(bank) {
    const registration = await getRegistration();
    if (!registration || Notification.permission !== "granted") return false;
    const next = Engine.pickNext(bank, { ignoreLimit: true }).question;
    if (!next) return false;
    await registration.showNotification("MEDIC'S · Une question pour vous", {
      body: next.question, tag: NOTIFICATION_TAG, icon: "icons/icon-192.png",
      data: { url: "./index.html?quiz=1&q=" + next.id, id: next.id }
    });
    return true;
  }

  return { SYNC_TAG, loadSnapshot, saveSnapshot, syncSnapshot, check, permissionState, requestPermission, schedule, sendTest };
});
