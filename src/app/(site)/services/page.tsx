import { permanentRedirect } from "next/navigation";
import { campaignSource } from "@/lib/analytics-policy";

export default async function ServicesPage({ searchParams }: {
  searchParams: Promise<{ utm_source?: string | string[] }>;
}) {
  const source = campaignSource((await searchParams).utm_source);
  permanentRedirect(source ? "/services/modeling?utm_source=" + source : "/services/modeling");
}
