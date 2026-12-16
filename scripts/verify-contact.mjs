// Executes the actual contact route and delivery code with a fake email provider.
// No real credentials, fetch implementation, network calls or deliveries are available.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import { NextRequest, NextResponse } from "next/server.js";

const input = { name: "Local Test", email: "local-test@example.invalid", inquiry: "Modeling", message: "Mocked contact verification only. No real message.", website: "" };
async function load({ key = "fake_test_key", response = { data: { id: "mock-accepted-id" }, error: null }, env = {}, fault = "" } = {}) {
  const deliveries = [];
  const pending = [], counts = [], warnings = [];
  const after = cb => { if (fault === "schedule") throw Error("unavailable"); pending.push(cb); };
  const context = vm.createContext({
    process: { env: { VERCEL: "1", VERCEL_ENV: "production", NEXT_PUBLIC_POSTHOG_KEY: "fixture",
      RESEND_API_KEY: key, CONTACT_TO_EMAIL: "recipient@example.invalid", ...env } },
    crypto, AbortSignal,
    console: { error: () => {}, warn: s => warnings.push(s) },
    fetch: async (url, options) => {
      counts.push({ url, options, data: JSON.parse(options.body) });
      if (fault === "network") throw Error("private upstream error");
      return { ok: fault !== "status" };
    },
  });
  class MockResend { emails = { send: async payload => { deliveries.push(payload); return response; } }; }
  const synthetic = exports => new vm.SyntheticModule(Object.keys(exports), function () { for (const [name, value] of Object.entries(exports)) this.setExport(name, value); }, { context });
  const modules = new Map();
  async function moduleAt(file) {
    if (modules.has(file)) return modules.get(file);
    const text = await readFile(new URL(`../${file}`, import.meta.url), "utf8");
    const code = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    const sourceModule = new vm.SourceTextModule(code, { context });
    modules.set(file, sourceModule);
    await sourceModule.link(async name => {
      if (name === "server-only") return synthetic({});
      if (name === "resend") return synthetic({ Resend: MockResend });
      if (name === "zod") return synthetic({ z });
      if (name === "next/server") return synthetic({ NextRequest, NextResponse, after });
      if (name === "@/lib/analytics-inquiry") return moduleAt("src/lib/analytics-inquiry.ts");
      if (name === "@/lib/analytics-policy") return moduleAt("src/lib/analytics-policy.ts");
      if (name === "@/lib/contact") return moduleAt("src/lib/contact.ts");
      if (name === "@/lib/rate-limit") return moduleAt("src/lib/rate-limit.ts");
      throw new Error(`Unexpected import in contact test: ${name}`);
    });
    return sourceModule;
  }
  const route = await moduleAt("src/app/api/contact/route.ts");
  await route.evaluate();
  return { deliveries, counts, warnings, post: async (payload, headers = {}) => {
    const result = await route.namespace.POST(new NextRequest("https://sageburress.com/api/contact", {
      method: "POST", headers: { "Content-Type": "application/json", "x-forwarded-for": "127.0.0.1",
        host: "sageburress.com", origin: "https://sageburress.com", "x-sage-count": "choice", ...headers },
      body: JSON.stringify(payload),
    }));
    while (pending.length) await pending.shift()();
    return result;
  } };
}
let app = await load();
let result = await app.post({ ...input, email: "invalid" });
assert.equal(result.status, 400);
assert.equal(app.deliveries.length, 0);
result = await app.post({ ...input, website: "spam.invalid" });
assert.equal(result.status, 400);
assert.equal(app.deliveries.length, 0);
result = await app.post(input);
assert.equal(result.status, 200);
assert.deepEqual(await result.json(), { ok: true, delivery: "accepted" });
assert.equal(app.deliveries.length, 1);
assert.equal(app.counts.length, 1);
const entry = app.counts[0];
assert.equal(entry.url, "https://us.i.posthog.com/e/?ip=0");
assert.equal(entry.options.redirect, "error");
assert.equal(entry.options.credentials, "omit");
assert.equal(entry.data.batch.length, 1);
assert.equal(entry.data.batch[0].event, "website_inquiry_accepted");
assert.deepEqual(entry.data.batch[0].properties, {
  distinct_id: "sage-website-inquiries", $geoip_disable: true, $process_person_profile: false,
  environment: "production", $host: "sageburress.com", acceptance_source: "resend", measurement_version: 1, is_test: false,
});
assert.doesNotMatch(entry.options.body, /contact|@|Modeling|Mocked|Local Test|mock-accepted-id|127\.0\.0|session_id|user_agent|device_id|referrer/i);
assert.equal(app.deliveries[0].to, "recipient@example.invalid");
app = await load({ key: "" });
assert.equal((await app.post(input)).status, 503);
assert.equal(app.counts.length, 0);
assert.equal(app.deliveries.length, 0);
for (const response of [{ data: null, error: null }, { data: null, error: { message: "MOCK_PRIVATE_PROVIDER_ERROR" } }]) {
  app = await load({ response });
  result = await app.post(input);
  assert.equal(result.status, 500);
  assert.equal(app.counts.length, 0);
  assert.deepEqual(await result.json(), { code: "delivery_failed" });
}
app = await load();
for (let i=0; i<5; i++) await app.post(input);
assert.equal((await app.post(input)).status, 429);
assert.equal(app.deliveries.length, 5);
assert.equal(app.counts.length, 5);
assert.equal(new Set(app.counts.map(v => v.data.batch[0].uuid)).size, 5);
for (const [env, headers, expected] of [
  [{}, { "x-sage-count": "" }, 0], [{}, { "x-sage-count": "other" }, 0],
  [{}, { "sec-gpc": "1" }, 0], [{}, { dnt: "1" }, 0],
  [{}, { origin: "https://other.invalid" }, 0], [{}, { host: "preview.invalid", origin: "https://preview.invalid" }, 0],
  [{}, { "x-sage-count": "default" }, 0],
  [{}, { "x-sage-count": "default", "x-vercel-ip-country": "DE" }, 0],
  [{}, { "x-sage-count": "choice", "x-vercel-ip-country": "DE" }, 1],
  [{}, { "x-sage-count": "default", "x-vercel-ip-country": "US", "x-vercel-ip-country-region": "OH" }, 1],
  [{ VERCEL: "" }, {}, 0], [{ VERCEL_ENV: "preview" }, {}, 0],
  [{ NEXT_PUBLIC_POSTHOG_HOST: "https://other.invalid" }, {}, 0], [{ NEXT_PUBLIC_POSTHOG_KEY: "" }, {}, 0],
  [{}, { "x-sage-verification": "form-test-v1", "x-sage-count": "" }, 0],
  [{}, { "x-sage-verification": "form-test-v1", dnt: "1" }, 0],
]) {
  app = await load({ env });
  assert.equal((await app.post(input, headers)).status, 200);
  assert.equal(app.counts.length, expected);
}
for (const fault of ["network", "schedule", "status"]) {
  app = await load({ fault });
  assert.equal((await app.post(input)).status, 200);
  assert.equal(app.deliveries.length, 1);
  assert.equal(app.counts.length, fault === "schedule" ? 0 : 1);
  assert.deepEqual(app.warnings, ["Inquiry count unavailable"]);
}
app = await load();
await app.post(input, { "x-sage-verification": "form-test-v1" });
assert.equal(app.counts.length, 1);
assert.equal(app.counts[0].data.batch[0].properties.distinct_id, "saite-hoggy-qa-desktop-20261215");
assert.equal(app.counts[0].data.batch[0].properties.is_test, true);
assert.doesNotMatch(JSON.stringify(app.deliveries), /hoggy|x-sage|form-test-v1/i);
console.log("Accepted inquiry, QA exclusion, minimized payload, privacy gates and telemetry failures passed");
console.log("PASS: real route validation, honeypot, mocked provider acceptance, missing configuration, missing provider ID, provider rejection and rate limiting. No real email sent.");
