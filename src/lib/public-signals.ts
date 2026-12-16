import { publicArea } from "./analytics-policy";

// One optional lookup per eligible public document. Keep the result in memory
// only, and clear it on withdrawal or leaving the public measurement boundary.
export function areaLookup() {
  let controller: AbortController | undefined;
  let pending: Promise<void> | undefined;
  let area: ReturnType<typeof publicArea> = {};
  return {
    get: () => area,
    clear() {
      controller?.abort();
      controller = undefined;
      pending = undefined;
      area = {};
    },
    start(country: string, ready: () => void) {
      if (pending) return pending;
      const current = controller = new AbortController();
      const timer = setTimeout(() => current.abort(), 700);
      pending = (async () => {
        try {
          const response = await fetch("/api/public-area", {
            mode: "same-origin", redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
            headers: { "x-public-analytics": "1" }, cache: "no-store", signal: current.signal,
          });
          if (!response.ok) return;
          const data = await response.json();
          if (!current.signal.aborted && data?.country === country) {
            area = publicArea(country, data.region, data.city);
            if (area.region || area.city) ready();
          }
        } catch { /* Country only on timeout, malformed response or missing support. */ }
        finally { clearTimeout(timer); }
      })();
      return pending;
    },
  };
}

// The three-click threshold follows the SDK. Require the same non-private
// target as well. Nothing about the target or coordinates goes to PostHog.
export function rapidClicks() {
  let previous: { element: Element; time: number; x: number; y: number; count: number } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function reset() {
    clearTimeout(timer);
    previous = undefined;
  }
  function observe(event: MouseEvent) {
    const element = event.target;
    if (!event.isTrusted || event.button !== 0 || !event.detail || event.altKey || event.ctrlKey ||
      event.metaKey || event.shiftKey || !(element instanceof Element) ||
      element.closest("form,input,textarea,select,[contenteditable],.ph-no-capture,.ph-mask,[data-analytics-private],video,iframe,canvas,a[download],a[href^='mailto:'],a[href^='tel:'],a[href*='?']")) {
      reset();
      return false;
    }
    const { timeStamp: time, clientX: x, clientY: y } = event;
    const count = previous && previous.element === element && time >= previous.time && time - previous.time < 1000 &&
      Math.abs(x - previous.x) + Math.abs(y - previous.y) < 30 ? previous.count + 1 : 1;
    previous = { element, time, x, y, count };
    clearTimeout(timer);
    timer = setTimeout(reset, 1000);
    return count === 3;
  }
  return { observe, reset };
}
