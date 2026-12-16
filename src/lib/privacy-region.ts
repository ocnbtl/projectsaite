import "server-only";
import { headers } from "next/headers";
import { privacyRegion } from "./analytics-policy";

export async function requestPrivacyRegion() {
  const request = await headers();
  // Vercel injects coarse edge location. Outside that platform it is untrusted.
  // Only a validated country code can accompany the policy. Never forward IP, city, state or coordinates.
  return privacyRegion(process.env.VERCEL === "1", request.get("x-vercel-ip-country"), request.get("x-vercel-ip-country-region"), request.get("sec-gpc"), request.get("dnt"));
}
