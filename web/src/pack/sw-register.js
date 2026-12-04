// Registers the asset service worker (production builds only) and, on a first visit, waits briefly for it to take
// control so the big models and HDRIs already come through it compressed. Never blocks for more than `ms`.
export function swReady(ms = 2500) {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return Promise.resolve();
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
  if (navigator.serviceWorker.controller) return Promise.resolve();
  return Promise.race([
    new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })),
    new Promise(r => setTimeout(r, ms)),
  ]);
}
