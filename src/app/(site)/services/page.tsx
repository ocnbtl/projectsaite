import { permanentRedirect } from "next/navigation";
import { campaignSource } from "@/lib/analytics-policy";
import { campaignMedium } from "@/lib/public-audience";

export default async function ServicesPage({ searchParams }: {
  searchParams: Promise<{ utm_source?: string | string[]; utm_medium?: string | string[] }>;
}) {
  const params = await searchParams;
  const source = campaignSource(params.utm_source);
  const medium = campaignMedium(params.utm_medium);
  const landing = "/services/modeling";
  if (!source) permanentRedirect(landing);
  // Carry only known categories. Never forward a campaign name, click ID or arbitrary text.
  const tags = new URLSearchParams({ utm_source: source });
  if (medium) tags.set("utm_medium", medium);
  permanentRedirect(landing + "?" + tags);
}
