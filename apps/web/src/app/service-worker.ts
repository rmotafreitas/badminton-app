import { toast } from "sonner";
import { storedUi } from "@/shared/i18n";

/** The service worker's cache of photos (public/sw.js). They are a signed-in person's data. */
const MEDIA_CACHE = "bb-media-v1";
const RELOADED_AT = "bb:stale-reload-at";

/** Sign-out: the photos stored on this device go with the rest of the person's data. */
export async function wipeMediaCache(): Promise<void> {
  try {
    await globalThis.caches?.delete(MEDIA_CACHE);
  } catch {
    // No Cache Storage (private mode, an old browser): nothing was stored.
  }
}

/** Activates the worker that is waiting and reloads on it. */
function activate(worker: ServiceWorker) {
  navigator.serviceWorker.addEventListener("controllerchange", () => window.location.reload(), { once: true });
  worker.postMessage({ type: "SKIP_WAITING" });
}

/** The newer worker of this registration once it has everything stored, or undefined after `timeoutMs`. */
function waitingWorker(registration: ServiceWorkerRegistration, timeoutMs: number): Promise<ServiceWorker | undefined> {
  if (registration.waiting) return Promise.resolve(registration.waiting);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), timeoutMs);
    const watch = (worker: ServiceWorker | null) =>
      worker?.addEventListener("statechange", () => {
        if (worker.state !== "installed") return;
        clearTimeout(timer);
        resolve(worker);
      });
    watch(registration.installing);
    registration.addEventListener("updatefound", () => watch(registration.installing), { once: true });
  });
}

/**
 * A screen's code could not be loaded: this page is from an older deploy and that file is gone from the server (the
 * worker only stores ahead what most people open). Move to the new version and reload, once: if the reload doesn't
 * help (offline, say), the error is left to the screen's own error state rather than looping.
 */
async function recoverFromStaleCode() {
  const last = Number(sessionStorage.getItem(RELOADED_AT) ?? 0);
  if (Date.now() - last < 60_000 || !navigator.onLine) return;
  sessionStorage.setItem(RELOADED_AT, String(Date.now()));
  const registration = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
  if (!registration) return window.location.reload();
  await registration.update().catch(() => undefined);
  // No newer version: the file is only missing from this phone (asked for offline), and a fresh page fetches it.
  if (!registration.installing && !registration.waiting) return window.location.reload();
  const worker = await waitingWorker(registration, 15_000);
  if (worker) activate(worker);
  else window.location.reload();
}

let codeFailed = false;

/**
 * A screen's code failed to load in this page (offline, and it isn't one the worker stores ahead). Asking for it again
 * won't help, as a browser remembers an import that failed: the way back is to load the page again.
 */
export const codeLoadFailed = (): boolean => codeFailed;

/**
 * The error screen is up because code is missing and there is a connection now: load the page again, by itself. The
 * same way, and under the same once-a-minute guard, as for a stale deploy: if the file is gone because a deploy
 * replaced it while the phone was offline, only the new version has it.
 */
export function reloadForMissingCode(): void {
  if (codeFailed) void recoverFromStaleCode();
}

/**
 * Registers the service worker. A new version waits until the user chooses to reload (never under them while they
 * are recording a rally or typing a score).
 */
export function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || import.meta.env.DEV) return;
  window.addEventListener("vite:preloadError", (event) => {
    // Handled here: the app moves to the new version and reloads, or (offline) the screen's error state says why.
    event.preventDefault();
    codeFailed = true;
    void recoverFromStaleCode();
  });
  window.addEventListener("load", async () => {
    try {
      const registration = await navigator.serviceWorker.register("/sw.js");
      const offer = (worker: ServiceWorker) => {
        // Read when the toast is raised: the language may have been changed since the page loaded.
        const t = storedUi().common;
        return toast(t.updateReady, {
          id: "app-update",
          duration: Number.POSITIVE_INFINITY,
          action: { label: t.reload, onClick: () => activate(worker) },
        });
      };
      if (registration.waiting && navigator.serviceWorker.controller) offer(registration.waiting);
      registration.addEventListener("updatefound", () => {
        const worker = registration.installing;
        worker?.addEventListener("statechange", () => {
          if (worker.state === "installed" && navigator.serviceWorker.controller) offer(worker);
        });
      });
      // Check for a new deploy whenever the app comes back to the foreground.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") void registration.update().catch(() => undefined);
      });
    } catch {
      // No service worker: the app still works online.
    }
  });
}
