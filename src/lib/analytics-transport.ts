// One attempt only: an SDK retry must not outlive a privacy choice. The caller
// supplies an already sanitized event; no browser URL, referrer or credentials
// are added here. Dropped packets are intentionally not persisted or retried.
export function privacyTransport() {
  const active = new Set<AbortController>();
  return {
    cancel() {
      for (const controller of active) controller.abort();
      active.clear();
    },
    send(host: string, key: string, event: { event: string; properties: Record<string, unknown> }, permitted: () => boolean,
      areaRequest = false) {
      if (!permitted()) return;
      const props = event.properties;
      if (areaRequest) {
        if (host !== "https://us.i.posthog.com" || event.event !== "$pageview" || props.sage_area_request_version !== 1 ||
          props.environment !== "production" || props.$process_person_profile !== false ||
          Object.keys(props).some(k => /^(?:\$?geoip|\$?ip$|\$?set|\$?forwarded)/i.test(k))) return;
      } else if (props.sage_area_request_version !== undefined) return;
      const controller = new AbortController();
      active.add(controller);
      const snapshot = event.event === "$snapshot";
      const body = JSON.stringify(snapshot ? event : { api_key: key, batch: [event] });
      if (!permitted()) { active.delete(controller); return; }
      const endpoint = areaRequest ? "https://us.i.posthog.com/e/" : `${host.replace(/\/$/, "")}/${snapshot ? "s" : "e"}/?ip=0`;
      void fetch(endpoint, {
        method: "POST", body, headers: { "Content-Type": "application/json" },
        credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store",
        keepalive: false, signal: controller.signal, redirect: "error",
      }).catch(() => { /* Optional telemetry is lossy, never retried. */ })
        .finally(() => active.delete(controller));
    },
  };
}
