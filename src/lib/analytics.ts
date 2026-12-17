"use client";

import type { PostHog, PostHogConfig } from "posthog-js";
import { safeHeatmap, trafficAgent, CONTACT_PLACEMENTS, campaignSource } from "./analytics-policy";
import { collectionPath, DEFAULT_PREFERENCES, PRIVACY_KEY, type PrivacyPreferences, type PrivacyRegion } from "./analytics-policy";
import { replayAttribute, replayText } from "./replay-safety";
import { privacyTransport } from "./analytics-transport";
import { areaLookup } from "./public-signals";
import { entryChannel, forgetEntryChannel, forgetReturnBrowser, landingEvidence, returnBrowser } from "./public-audience";
import { ATTRIBUTION_KEY, SERVICES, REELS, CONSENT_KEY, INTERNAL_KEY, PREFERENCES_EVENT, EVENT_NAMES, isAnalyticsEnvironment, publicPath, trafficSource, type AnalyticsConsent, type AnalyticsEvent, type EventProperties } from "./analytics-policy";

let client: PostHog | undefined;
let loading: Promise<void> | undefined;
let deployment = "local";
let lastPage: string | null = null;
let source = "direct_or_unknown";
let landingSource: string | undefined;
let landing: ReturnType<typeof landingEvidence> | undefined;
let channel = "unattributed";
let firstPublicView = true;
let regionPolicy: PrivacyRegion = { defaultsAllowed: false, replayDefaultAllowed: false, blocked: false };
const transport = privacyTransport();
const area = areaLookup();
let waitingSession: string | undefined;
let areaSaveFailed = false;
let areaGeneration = 0;
function forgetArea() {
  waitingSession = undefined;
  area.clear();
}
const sourceNames = new Set(["instagram", "facebook", "threads", "google", "bing", "chatgpt", "duckduckgo", "youtube", "tiktok", "pinterest", "linkedin", "snapchat", "claude", "gemini", "perplexity", "google_business", "internal", "other_referral", "direct_or_unknown"]);

// Before consent only a category is retained in memory, never a URL or identifier.
function rememberSource() {
  landing ??= landingEvidence(location.href, document.referrer);
  landingSource ??= landing.source;
  if (!allowed() || !readPreferences().analytics) return;
  try {
    const saved = sessionStorage.getItem(ATTRIBUTION_KEY);
    const fresh = firstPublicView && !!(landing.tag || landing.domain || landing.channel === "paid");
    source = !fresh && saved && sourceNames.has(saved) ? saved : landingSource;
    sessionStorage.setItem(ATTRIBUTION_KEY, source);
    channel = entryChannel(landing, source, fresh);
  } catch { source = landingSource; channel = landing.channel; }
}

export function contactSource() {
  const observed = trafficSource(location.href, document.referrer);
  const campaign = campaignSource(new URLSearchParams(location.search).get("utm_source"));
  if (campaign) return campaign;
  const contextual = source === "direct_or_unknown" ? landingSource ?? observed : source;
  return sourceNames.has(contextual) ? contextual : "direct_or_unknown";
}

export function analyticsEnvironment() { return deployment === "production" ? "production" : "test"; }

export function readConsent(): AnalyticsConsent | null {
  try {
    const value = localStorage.getItem(CONSENT_KEY);
    return value === "analytics" || value === "recordings" || value === "denied" ? value : null;
  } catch { return null; }
}

export function privacySignal() {
  return regionPolicy.blocked || navigator.doNotTrack === "1" || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}

export function readPreferences(defaultsAllowed = regionPolicy.defaultsAllowed, replayDefaultAllowed = regionPolicy.replayDefaultAllowed): PrivacyPreferences {
  try {
    const raw = localStorage.getItem(PRIVACY_KEY);
    if (raw) {
      const value = JSON.parse(raw);
      if (["analytics", "heatmaps", "recordings"].every(k => typeof value?.[k] === "boolean")) {
        const returns = value.returns === undefined ? defaultsAllowed : value.returns === true;
        const revision = Number.isSafeInteger(value.geoipRevision) && value.geoipRevision > 0 ? value.geoipRevision : 0;
        return { analytics: value.analytics, heatmaps: value.heatmaps, recordings: value.recordings, returns: value.analytics && returns,
          ...(revision ? { geoipRevision: revision, geoip: !areaSaveFailed && value.analytics && value.geoip === true } : {}) };
      }
      return { analytics: false, heatmaps: false, recordings: false };
    }
    const legacy = readConsent();
    if (legacy === "denied") return { analytics: false, heatmaps: false, recordings: false };
    if (legacy === "recordings") return { analytics: true, heatmaps: true, recordings: true, returns: defaultsAllowed };
    if (legacy === "analytics") return { analytics: true, heatmaps: true, recordings: false, returns: defaultsAllowed };
    return defaultsAllowed ? { analytics: true, heatmaps: true, recordings: replayDefaultAllowed, returns: true } : { ...DEFAULT_PREFERENCES };
  } catch { return { analytics: false, heatmaps: false, recordings: false }; }
}

export function savePreferences(value: PrivacyPreferences, environment: string) {
  cancelPendingAnalytics();
  // A delayed settings tab cannot restore a revoked grant. The counter stays
  // inside the existing preferences record and never enters telemetry.
  const current = readPreferences();
  const revision = current.geoipRevision ?? 0;
  const optIn = value.analytics && value.geoip === true && current.analytics && revision === (value.geoipRevision ?? 0) &&
    revision < Number.MAX_SAFE_INTEGER && canChooseGeoIP(environment, regionPolicy);
  const next = { ...value, geoip: optIn, geoipRevision: Math.min(Number.MAX_SAFE_INTEGER, revision + 1) };
  try {
    const encoded = JSON.stringify(next);
    localStorage.setItem(PRIVACY_KEY, encoded);
    if (localStorage.getItem(PRIVACY_KEY) !== encoded) throw Error("Storage unavailable");
    areaSaveFailed = false;
  } catch {
    areaSaveFailed = true;
    window.dispatchEvent(new Event(PREFERENCES_EVENT));
    return false;
  }
  if (!value.analytics || !value.returns) forgetReturnBrowser();
  if (!value.recordings) client?.stopSessionRecording();
  if (!value.heatmaps) client?.set_config({ capture_heatmaps: false });
  if (!Object.values(next).includes(true)) {
    client?.opt_out_capturing(); client?.reset(); lastPage = null;
    try { sessionStorage.removeItem(ATTRIBUTION_KEY); } catch { /* Storage unavailable. */ }
  }
  void syncAnalytics(environment);
  window.dispatchEvent(new Event(PREFERENCES_EVENT));
  return true;
}

export function internalVisitor() {
  try { return localStorage.getItem(INTERNAL_KEY) === "true"; } catch { return true; }
}

export function environmentAllowed() {
  return isAnalyticsEnvironment(deployment, location.hostname, process.env.NEXT_PUBLIC_POSTHOG_TEST_MODE === "true");
}

const areaBrowsers = new Set(["EdgiOS", "EdgA", "Edg", "OPR", "SamsungBrowser", "Firefox", "FxiOS", "CriOS", "Chrome", "Safari"]);
const publicId = /^[0-9a-f]{8}-[0-9a-f]{4}-[47][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function canChooseGeoIP(environment: string, policy: PrivacyRegion) {
  return environment === "production" && process.env.NEXT_PUBLIC_POSTHOG_TEST_MODE !== "true" &&
    (process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com") === "https://us.i.posthog.com" &&
    (location.origin === "https://sageburress.com" || location.origin === "https://www.sageburress.com") &&
    !!policy.countryCode && policy.geoipEligible === true && !policy.blocked && !privacySignal() && !internalVisitor() &&
    !navigator.webdriver && areaBrowsers.has(trafficAgent(navigator.userAgent) ?? "");
}

// An eligible measurement must still be on the same visible, canonical
// document after SDK startup. No query, hash, redirect, or private surface.
function areaView() {
  const prefs = readPreferences();
  if (!prefs.analytics || !prefs.geoip || !prefs.geoipRevision || !canChooseGeoIP(deployment, regionPolicy)) return;
  const path = collectionPath(location.pathname);
  if (!path || path === "/services" || location.href !== location.origin + path ||
    document.visibilityState !== "visible" || window.top !== window.self) return;
  const roots = document.querySelectorAll("main#main-content");
  const canonical = document.querySelectorAll<HTMLLinkElement>('link[rel="canonical"][href]');
  if (roots.length !== 1 || canonical.length !== 1 || canonical[0].href !== "https://sageburress.com" + path ||
    document.querySelector("[data-no-analytics],main form,main input,main textarea,main select,main [contenteditable]") ||
    document.activeElement?.closest("form,input,select,textarea,[contenteditable],[data-analytics-private]") ||
    Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="robots"]')).some(m => /\b(noindex|none)\b/i.test(m.content))) return;
  return { path, root: roots[0], canonical: canonical[0], revision: prefs.geoipRevision, policy: regionPolicy, generation: areaGeneration };
}
type AreaView = NonNullable<ReturnType<typeof areaView>>;
let requestingArea: AreaView | undefined;
function sameAreaView(expected: AreaView) {
  const now = areaView();
  return !!now && expected.path === now.path && expected.root === now.root && expected.canonical === now.canonical &&
    expected.revision === now.revision && expected.policy === now.policy && expected.generation === now.generation;
}

function allowed() {
  // The saved map's screenshot URL is separate from its clean data URL.
  // Vercel Analytics already excludes all query-bearing visits.
  if (location.search === "?sage_preview=heatmap") return false;
  return environmentAllowed() && !internalVisitor() && !privacySignal() && Object.values(readPreferences()).includes(true) && collectionPath(location.pathname) !== null;
}

export function analyticsActive() { return Boolean(client) && allowed() && readPreferences().analytics; }

function replayAllowed() {
  return allowed() && readPreferences().recordings && !location.search && !location.hash;
}

function heatmapsAllowed() {
  return allowed() && readPreferences().heatmaps && !location.search && !location.hash;
}

// A closed property list removes SDK URL/referrer/person defaults as well as accidental application data.
const protocolKeys = new Set(["token", "distinct_id", "$device_id", "$session_id", "$window_id", "$insert_id", "$lib", "$lib_version", "$browser", "$browser_version", "$os", "$os_version", "$device_type", "$screen_height", "$screen_width", "$viewport_height", "$viewport_width", "$snapshot_bytes", "$snapshot_data", "$snapshot_source"]);
const appKeys = new Set(["action", "destination", "reason", "service", "placement", "reel", "faq", "metric", "value", "traffic_source", "environment", "schema_version", "page_path", "$current_url", "$pathname", "$host", "$process_person_profile", "$geoip_disable"]);

export const beforeSend: PostHogConfig["before_send"] = (event) => {
  if (!event || !allowed()) return null;
  if (event.event === "$snapshot") {
    if (!replayAllowed()) return null;
    // rrweb CSSOM/custom/plugin events can carry arbitrary strings outside DOM
    // masking. Admit only masked DOM and positional interaction records.
    const snapshots = event.properties?.$snapshot_data;
    if (!Array.isArray(snapshots)) return null;
    event.properties.$snapshot_data = snapshots.filter(snapshot => {
      if (!snapshot || typeof snapshot !== "object") return false;
      if ([0, 1, 2, 4].includes(snapshot.type)) return true;
      return snapshot.type === 3 && snapshot.data && typeof snapshot.data === "object" && [0, 1, 2, 3, 4, 6, 12].includes(snapshot.data.source);
    });
    if (!event.properties.$snapshot_data.length) return null;
  } else if (event.event === "$$heatmap") {
    if (!heatmapsAllowed()) return null;
  } else if (!readPreferences().analytics || !(EVENT_NAMES as readonly string[]).includes(event.event)) return null;
  const properties = Object.fromEntries(Object.entries(event.properties ?? {}).filter(([key]) => protocolKeys.has(key) || appKeys.has(key)));
  const categories: Record<string, readonly unknown[]> = {
    action: ["contact", "email", "external_link", "portfolio", "service"],
    reason: ["invalid_form", "rate_limited", "delivery_not_configured", "delivery_failed", "network", "unexpected_response", "runtime_error", "unhandled_rejection", "media_load"],
    service: SERVICES,
    placement: ["navigation", "page", ...CONTACT_PLACEMENTS], reel: REELS, metric: ["CLS", "LCP", "INP", "FCP", "TTFB"],
  };
  for (const [key, values] of Object.entries(categories)) if (!values.includes(properties[key])) delete properties[key];
  if (typeof properties.destination !== "string" || !publicPath(properties.destination)) delete properties.destination;
  if (!Number.isInteger(properties.faq) || Number(properties.faq) < 0 || Number(properties.faq) >= 20) delete properties.faq;
  if (typeof properties.value !== "number" || !Number.isFinite(properties.value) || properties.value < 0 || properties.value >= 3_600_000) delete properties.value;
  const path = publicPath(location.pathname)!;
  properties.$current_url = `https://sageburress.com${path}`;
  properties.$pathname = path;
  properties.$host = "sageburress.com";
  properties.page_path = path;
  properties.environment = deployment === "production" ? "production" : "test";
  properties.traffic_source = source;
  properties.schema_version = 2;
  if (event.event !== "$snapshot" && event.event !== "$$heatmap") {
    const persistent = readPreferences().returns ? returnBrowser(properties.distinct_id) : undefined;
    if (persistent) {
      properties.distinct_id = persistent;
      delete properties.$device_id;
    }
    properties.visit_scope = persistent ? "browser_30d" : "tab";
    properties.traffic_channel = channel;
    if (event.event === "$pageview" || event.event === "public_area_available") {
      const place = area.get();
      if (event.event === "public_area_available" &&
        (!waitingSession || waitingSession !== properties.$session_id || !(place.region || place.city))) return null;
      if (regionPolicy.countryCode) properties.$geoip_country_code = regionPolicy.countryCode;
      if (place.country === regionPolicy.countryCode) {
        if (place.region) properties.$geoip_subdivision_1_code = place.region;
        if (place.city) properties.$geoip_city_name = place.city;
      }
      waitingSession = event.event === "$pageview" && !(place.region || place.city) &&
        typeof properties.$session_id === "string" ? properties.$session_id : undefined;
    }
    if (event.event === "$pageview") {
      properties.sage_signals_version = 1;
      if (firstPublicView && landing && landing.source === source) {
        if (landing.tag) properties.utm_source = landing.tag;
        if (landing.medium) properties.utm_medium = landing.medium;
        if (landing.domain) properties.$referring_domain = landing.domain;
      }
      firstPublicView = false;
    }
    const agent = trafficAgent(navigator.userAgent, navigator.webdriver);
    // PostHog virtual filters read this key. Only send the allowlisted family token.
    if (agent) properties.$raw_user_agent = agent;
  }
  if (event.event === "$$heatmap") {
    properties.$heatmap_data = safeHeatmap(event.properties?.$heatmap_data, location.origin);
    if (!Object.keys(properties.$heatmap_data).length) return null;
  }
  // Error Tracking receives only these fixed labels, never the original error,
  // stack, message, source code, URL, console output or user-entered content.
  if (event.event === "$exception") {
    const reason = properties.reason;
    if (reason !== "unhandled_rejection" && reason !== "runtime_error") return null;
    const kind = reason === "unhandled_rejection" ? "UnhandledPromiseRejection" : "SiteRuntimeError";
    properties.$exception_list = [{ type: kind, value: reason, mechanism: { type: "generic", handled: false } }];
    properties.$exception_level = "error";
    properties.$exception_fingerprint = "sage-public-" + reason;
    properties.$issue_name = reason === "runtime_error" ? "Public page script error" : "Public page promise rejection";
  }
  properties.$process_person_profile = false;
  properties.$geoip_disable = true;
  if (event.event === "$exception" || event.event === "$rageclick" || event.event === "public_area_available") {
    return { uuid: event.uuid, event: event.event, timestamp: event.timestamp, properties };
  }
  event.properties = properties;
  delete event.$set;
  delete event.$set_once;
  return event;
};

// Return null to the SDK for every captured event: sanitized events use our
// abortable one-shot transport, never the SDK retry/beacon/persistence queues.
const sendOnce: PostHogConfig["before_send"] = event => {
  const proof = event?.event === "$pageview" ? requestingArea : undefined;
  const anonymous = event?.properties?.distinct_id;
  const safe = beforeSend(event);
  if (safe && proof && typeof anonymous === "string" && publicId.test(anonymous) &&
    publicId.test(String(safe.properties.$session_id)) && publicId.test(String(safe.properties.distinct_id))) {
    if (!sameAreaView(proof)) return null;
    // Rebuild this one envelope. No host estimate, IP field, GeoIP override,
    // SDK person attributes, or late helper can accompany an enriched view.
    forgetArea();
    const properties = Object.fromEntries(Object.entries(safe.properties).filter(([key]) => !/^\$?geoip|^\$?ip$/i.test(key)));
    properties.sage_area_request_version = 1;
    const packet = { event: "$pageview", uuid: safe.uuid, timestamp: safe.timestamp, properties };
    transport.send("https://us.i.posthog.com", process.env.NEXT_PUBLIC_POSTHOG_KEY!, packet,
      () => allowed() && sameAreaView(proof), true);
    return null;
  }
  if (safe) transport.send(process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com", process.env.NEXT_PUBLIC_POSTHOG_KEY!, safe, () => {
    if (safe.event === "$snapshot") return replayAllowed();
    if (safe.event === "$$heatmap") return heatmapsAllowed();
    return allowed() && readPreferences().analytics;
  });
  return null;
};

export async function syncAnalytics(environment: string, policy?: PrivacyRegion) {
  if (policy) regionPolicy = policy;
  deployment = environment;
  const preferences = readPreferences();
  const blocked = internalVisitor() || privacySignal();
  if (blocked || !preferences.analytics) forgetArea();
  if (blocked || !preferences.returns || !preferences.analytics) forgetReturnBrowser();
  if (blocked || !preferences.analytics) {
    forgetEntryChannel();
    try { sessionStorage.removeItem(ATTRIBUTION_KEY); } catch { /* Storage may be disabled. */ }
  }
  rememberSource();
  if (!allowed() || !process.env.NEXT_PUBLIC_POSTHOG_KEY) {
    cancelPendingAnalytics();
    client?.set_config({ capture_heatmaps: false });
    client?.stopSessionRecording();
    if (!Object.values(readPreferences()).includes(true) || internalVisitor() || privacySignal()) {
      client?.opt_out_capturing();
      client?.reset();
      try { sessionStorage.removeItem(ATTRIBUTION_KEY); } catch { /* Storage may be disabled. */ }
    }
    lastPage = null;
    return;
  }
  // Run in parallel with initialization. A slower response never stalls or
  // repeats a pageview. Only the same eligible session can receive the result.
  const proof = areaView();
  if (proof) {
    forgetArea();
    window.addEventListener("pagehide", cancelPendingAnalytics);
  } else if (preferences.analytics && environment === "production" && regionPolicy.countryCode &&
    collectionPath(location.pathname) !== lastPage) {
    void area.start(regionPolicy.countryCode, () => {
      if (waitingSession && analyticsActive()) track("public_area_available");
    });
  }
  if (!client) {
    loading ??= (async () => {
      // No PostHog network request or identifier is created until explicit consent.
      const { default: posthog } = await import("posthog-js/full/no-external");
      if (!allowed()) return;
      posthog.init(process.env.NEXT_PUBLIC_POSTHOG_KEY!, {
        api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com",
        ui_host: "https://us.posthog.com",
        defaults: "2026-05-30",
        persistence: "sessionStorage",
        person_profiles: "never",
        ip: false,
        autocapture: false,
        capture_pageview: false,
        capture_pageleave: false,
        capture_dead_clicks: false,
        rageclick: false,
        capture_exceptions: false,
        capture_performance: false,
        enable_heatmaps: false,
        capture_heatmaps: false,
        enable_recording_console_log: false,
        disable_surveys: true,
        disable_session_recording: true,
        disable_capture_url_hashes: true,
        save_referrer: false,
        save_campaign_params: false,
        advanced_disable_feature_flags: true,
        request_batching: false,
        disable_compression: process.env.NEXT_PUBLIC_POSTHOG_TEST_MODE === "true",
        opt_out_useragent_filter: process.env.NEXT_PUBLIC_POSTHOG_TEST_MODE === "true",
        get_current_url: () => `https://sageburress.com${publicPath(location.pathname) ?? "/"}`,
        before_send: sendOnce,
        session_recording: {
          maskAllInputs: true,
          // Public editorial copy, layout and checked-in photographs must remain
          // visible. Blanket attribute masking also destroys replay styling.
          maskTextSelector: "[data-analytics-private], .ph-mask",
          maskTextClass: /.*/,
          maskTextFn: replayText,
          maskAttributeFn: replayAttribute,
          inlineStylesheet: false,
          maskAllElementAttributes: false,
          blockSelector: "form, input, textarea, select, [contenteditable], video, canvas, iframe, object, embed, script, style, noscript, .ph-no-capture, [data-analytics-private], a[href^='mailto:'], a[href^='tel:'], a[href*='?'], a[download], img:not([src^='/_next/image?url=%2Fmedia%2F']):not([src^='/media/'])",
          slimDOMOptions: { script: true, comment: true, headMetaVerification: true },
          recordBody: false,
          recordHeaders: false,
          captureJsonLd: false,
          collectFonts: false,
          recordCrossOriginIframes: false,
          captureCanvas: { recordCanvas: false },
          maskCapturedNetworkRequestFn: (request) => {
            // The SDK also calls this with { name } for replay navigation metadata.
            // Keep only a fixed public route there; discard actual network entries.
            if (Object.keys(request).length === 1 && replayAllowed()) {
              return { ...request, name: `https://sageburress.com${publicPath(location.pathname)}` };
            }
            return null;
          },
        },
      });
      client = posthog;
    })().catch((error: unknown) => {
      // Optional analytics must never interrupt browsing or sending an inquiry.
      if (process.env.NODE_ENV === "development") console.warn("Optional analytics unavailable", error);
    }).finally(() => { loading = undefined; });
    await loading;
  }
  if (!client || !allowed()) return;
  if (client.has_opted_out_capturing()) client.opt_in_capturing({ captureEventName: false });
  client.set_config({ capture_heatmaps: heatmapsAllowed() });
  if (replayAllowed()) client.startSessionRecording();
  else client.stopSessionRecording();
  const path = publicPath(location.pathname);
  if (path !== lastPage && readPreferences().analytics) {
    lastPage = path;
    requestingArea = proof;
    try { track("$pageview"); } finally { requestingArea = undefined; }
    if (path?.startsWith("/services/")) track("service_viewed", { service: path.split("/")[2] });
  }
}

export function stopAnalytics() {
  cancelPendingAnalytics();
  client?.set_config({ capture_heatmaps: false });
  client?.stopSessionRecording();
  lastPage = null;
}

export function cancelPendingAnalytics() {
  areaGeneration++;
  transport.cancel();
  forgetArea();
}

export function track(event: AnalyticsEvent, properties: EventProperties = {}) {
  if (!client || !allowed() || !readPreferences().analytics) return false;
  const safe: EventProperties = {};
  if (["contact", "email", "external_link", "portfolio", "service"].includes(properties.action ?? "")) safe.action = properties.action;
  if (properties.destination && publicPath(properties.destination)) safe.destination = publicPath(properties.destination)!;
  if (["invalid_form", "rate_limited", "delivery_not_configured", "delivery_failed", "network", "unexpected_response", "runtime_error", "unhandled_rejection", "media_load"].includes(properties.reason ?? "")) safe.reason = properties.reason;
  if ((SERVICES as readonly string[]).includes(properties.service ?? "")) safe.service = properties.service;
  else if (location.pathname.startsWith("/services/")) safe.service = location.pathname.split("/")[2];
  if (["navigation", "page", ...CONTACT_PLACEMENTS].includes(properties.placement ?? "")) safe.placement = properties.placement;
  if (REELS.includes(properties.reel ?? "")) safe.reel = properties.reel;
  if (Number.isInteger(properties.faq) && properties.faq! >= 0 && properties.faq! < 20) safe.faq = properties.faq;
  if (["CLS", "LCP", "INP", "FCP", "TTFB"].includes(properties.metric ?? "") && Number.isFinite(properties.value) && properties.value! >= 0 && properties.value! < 3_600_000) {
    safe.metric = properties.metric;
    safe.value = Math.round(properties.value! * 1000) / 1000;
  }
  try {
    if (event === "$exception") {
      if (safe.reason !== "runtime_error" && safe.reason !== "unhandled_rejection") return false;
      // Use the SDK exception path with a fixed category only. The closed
      // transport replaces the generated stack and message before sending.
      client.captureException(new Error(safe.reason), safe);
    } else client.capture(event, safe);
    return true;
  } catch { return false; }
}

export function saveConsent(value: AnalyticsConsent, environment: string) {
  try { localStorage.setItem(CONSENT_KEY, value); } catch { return false; }
  return savePreferences({ analytics: value !== "denied", heatmaps: value !== "denied", recordings: value === "recordings" }, environment);
}
