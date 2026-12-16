import { isAnalyticsEnvironment, privacyRegion, publicArea } from "@/lib/analytics-policy";

export function GET(request: Request) {
  const { headers } = request;
  const url = new URL(request.url);
  const country = headers.get("x-vercel-ip-country");
  const region = headers.get("x-vercel-ip-country-region");
  const trusted = process.env.VERCEL === "1" && process.env.VERCEL_ENV === "production" &&
    isAnalyticsEnvironment("production", url.hostname) && url.protocol === "https:" &&
    headers.get("host") === url.hostname && !url.search &&
    headers.get("sec-fetch-site") === "same-origin" && headers.get("x-public-analytics") === "1";
  const policy = privacyRegion(trusted, country, region, headers.get("sec-gpc"), headers.get("dnt"));
  let city: string | undefined;
  if (policy.countryCode) {
    try { city = decodeURIComponent(headers.get("x-vercel-ip-city") ?? ""); } catch { /* Unknown. */ }
  }
  // Never serialize this into the shared layout, including Contact or Privacy.
  return Response.json(publicArea(policy.countryCode, region, city), {
    headers: { "Cache-Control": "private, no-store", "Cross-Origin-Resource-Policy": "same-origin" },
  });
}
