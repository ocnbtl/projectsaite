"use client";

import { environmentAllowed, internalVisitor, privacySignal, readPreferences, contactSource, analyticsEnvironment } from "./analytics";
import { collectionPath, publicPath, type ContactPlacement } from "./analytics-policy";
import { privacyTransport } from "./analytics-transport";

// This short-lived, per-opening key never reaches the form API or the public SDK.
// The SDK, recording, heatmaps and pageviews remain disabled on Contact.
const transport = privacyTransport();
const lifetime = 30 * 60 * 1000;
const endpoint = "https://us.i.posthog.com";
type Stage = "arrived" | "started" | "attempted" | "invalid" | "error" | "accepted" | "email" | "left";
type Entry = { origin: string; link: ContactPlacement | "unknown"; source: string };
type Visit = Entry & { id: string; opened: number; sent: Set<Stage> };
let visit: Visit | undefined;
let handoff: (Entry & { at: number }) | undefined;
let previous: string | null | undefined;
let ready = false;
let available = false;
let expired = false;

function permitted() {
  return environmentAllowed() && !internalVisitor() && !privacySignal() && readPreferences().analytics
    && !new URLSearchParams(location.search).has("sage_preview")
    && Boolean(process.env.NEXT_PUBLIC_POSTHOG_KEY)
    && (process.env.NEXT_PUBLIC_POSTHOG_HOST || endpoint).replace(/\/$/, "") === endpoint;
}
function clear() {
  transport.cancel();
  handoff = undefined;
  visit = undefined;
  previous = null;
  expired = false;
}
function attempt(run: () => void) {
  try { run(); } catch { /* Measurement cannot interrupt navigation or the form. */ }
}

export function linkPosition(link: Element): ContactPlacement {
  if (link.closest("footer")) return "footer";
  if (link.closest(".editorial-mobile-nav")) return "mobile_menu";
  if (link.closest("header, .editorial-nav")) return "header";
  if (link.closest(".editorial-contact-callout, .contact-cta")) return "bottom";
  if (link.closest(".editorial-faq")) return "faq";
  if (link.closest(".editorial-service-page-hero, .editorial-hero")) return "hero";
  if (link.closest(".editorial-about__links")) return "about";
  return "body";
}
export function rememberContactClick(link: ContactPlacement) {
  attempt(() => {
    const origin = collectionPath(location.pathname);
    if (origin && permitted()) handoff = { origin, link, source: contactSource(), at: Date.now() };
  });
}
function entry(): Entry {
  const hop = handoff;
  handoff = undefined;
  if (hop && hop.origin === previous && Date.now() - hop.at < 30000) return hop;
  let origin = previous || "unknown";
  if (previous === undefined && document.referrer) {
    try {
      const ref = new URL(document.referrer);
      if (ref.origin === location.origin) origin = collectionPath(ref.pathname) ?? "unknown";
    } catch { /* Referrers and their parameters never leave the browser. */ }
  }
  return { origin, link: "unknown", source: contactSource() };
}
function send(stage: Stage, placement?: "direct" | "footer" | "alternative") {
  if (!permitted()) { clear(); return; }
  const v = visit;
  if (!v || v.sent.has(stage)) return;
  if (Date.now() - v.opened >= lifetime) { expired = true; visit = undefined; return; }
  if (stage !== "left" && publicPath(location.pathname) !== "/contact") return;
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY!;
  v.sent.add(stage);
  transport.send(endpoint, key, {
    event: "contact_journey",
    properties: {
      distinct_id: "sage-contact-counts", $process_person_profile: false, $geoip_disable: true,
      $host: "sageburress.com", environment: analyticsEnvironment(),
      contact_version: 1, contact_visit: v.id, contact_step: stage, origin_page: v.origin,
      contact_link: v.link, traffic_source: v.source, ...(placement ? { email_location: placement } : {}),
    },
  }, permitted);
}
function open() {
  if (!ready || !available || expired || document.hidden || visit || !permitted() || publicPath(location.pathname) !== "/contact") return;
  visit = { ...entry(), id: crypto.randomUUID(), sent: new Set(), opened: Date.now() };
  send("arrived");
}

// The rendered form and a visible route must both exist. A prefetch is insufficient.
export function contactReady(value: boolean) {
  ready = value;
  if (value) attempt(open);
}
export function syncContact() {
  attempt(() => {
    if (!permitted()) { available = false; clear(); return; }
    if (publicPath(location.pathname) === "/contact") {
      available = true;
      open();
      return;
    }
    available = false;
    const next = collectionPath(location.pathname);
    if (next && visit) send("left");
    visit = undefined;
    expired = false;
    if (previous !== next) handoff = undefined;
    previous = next;
  });
}

export function contactAction(step: "started" | "invalid" | "email", where?: "direct" | "footer" | "alternative") {
  attempt(() => { open(); send(step, where); });
}
export function beginContactSubmit() {
  attempt(() => { open(); send("attempted"); });
  const pending = visit;
  return (result: "accepted" | "error") => attempt(() => {
    if (pending && visit === pending) send(result);
  });
}
