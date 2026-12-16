import "server-only";
import { after } from "next/server";
import { privacyRegion } from "@/lib/analytics-policy";

const collector = "https://us.i.posthog.com";
const hosts = new Set(["sageburress.com", "www.sageburress.com"]);

// Called only after the provider returned a message ID. This module never
// receives form input, provider IDs, client IDs or a browser analytics session.
export function countAcceptedInquiry(headers: Headers) {
  try {
    if (process.env.VERCEL !== "1" || process.env.VERCEL_ENV !== "production") return;
    const host = headers.get("host");
    if (!host || !hosts.has(host) || headers.get("origin") !== `https://${host}`) return;
    const mode = headers.get("x-sage-count");
    const policy = privacyRegion(true, headers.get("x-vercel-ip-country"),
      headers.get("x-vercel-ip-country-region"), headers.get("sec-gpc"), headers.get("dnt"));
    if (policy.blocked || !(mode === "choice" || (mode === "default" && policy.defaultsAllowed))) return;
    const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
    const target = (process.env.NEXT_PUBLIC_POSTHOG_HOST || collector).replace(/\/$/, "");
    if (!key || target !== collector) return;

    // A verification can only exclude a genuine accepted submission. It cannot
    // trigger a send, exempt a submission from validation or override consent.
    const test = headers.get("x-sage-verification") === "form-test-v1";
    const body = JSON.stringify({ api_key: key, batch: [{
      uuid: crypto.randomUUID(),
      event: "website_inquiry_accepted",
      properties: {
        distinct_id: test ? "saite-hoggy-qa-desktop-20261215" : "sage-website-inquiries",
        $process_person_profile: false, $geoip_disable: true,
        environment: "production", $host: "sageburress.com",
        acceptance_source: "resend", measurement_version: 1, is_test: test,
      },
    }] });

    // One bounded attempt. No retries, redirect, browser data or credentials.
    after(async () => {
      try {
        const response = await fetch(`${collector}/e/?ip=0`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body,
          redirect: "error", cache: "no-store", credentials: "omit",
          signal: AbortSignal.timeout(2500),
        });
        if (!response.ok) console.warn("Inquiry count unavailable");
      } catch { console.warn("Inquiry count unavailable"); }
    });
  } catch {
    // Scheduling optional telemetry can never change the form response.
    console.warn("Inquiry count unavailable");
  }
}
