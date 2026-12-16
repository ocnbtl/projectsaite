import { campaignSource, trafficSource } from "./analytics-policy";

const browserKey = "sage-return-browser-v1";
const channelKey = "sage-entry-channel-v1";
const duration = 30 * 86400000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const social = new Set(["instagram", "tiktok", "facebook", "threads", "youtube", "pinterest", "linkedin", "snapchat"]);
const search = new Set(["google", "bing", "duckduckgo", "google_business"]);
const assistants = new Set(["chatgpt", "claude", "perplexity", "gemini"]);
const media = new Set(["social", "organic", "social-media", "social_media", "organic_social", "organic-social",
  "referral", "email", "paid", "cpc", "ppc", "paid_social", "paid-social", "paidsocial", "display", "cpm", "paid_search"]);
const paid = new Set(["paid", "cpc", "ppc", "paid_social", "paid-social", "paidsocial", "display", "cpm", "paid_search"]);
const categories = new Set(["organic_social", "organic_search", "direct", "unattributed", "referral", "email", "ai", "paid", "internal"]);
const domains: Record<string, string> = {
  instagram: "instagram.com", facebook: "facebook.com", tiktok: "tiktok.com", threads: "threads.net",
  youtube: "youtube.com", google: "google.com", bing: "bing.com", duckduckgo: "duckduckgo.com",
  pinterest: "pinterest.com", linkedin: "linkedin.com", snapchat: "snapchat.com",
  chatgpt: "chatgpt.com", claude: "claude.ai", perplexity: "perplexity.ai", gemini: "gemini.google.com",
};

export function forgetReturnBrowser() {
  try { localStorage.removeItem(browserKey); } catch { /* Storage is unavailable. */ }
}
export function forgetEntryChannel() {
  try { sessionStorage.removeItem(channelKey); } catch { /* Storage is unavailable. */ }
}

// The SDK keeps its tab-only identity. Only ordinary, eligible public analytics
// use a separate random browser key. Never replace an explicit test identity.
export function returnBrowser(tabId: unknown): string | undefined {
  try {
    if (typeof tabId !== "string" || !uuid.test(tabId)) return;
    const now = Date.now();
    const raw = localStorage.getItem(browserKey);
    if (raw) {
      try {
        const data = JSON.parse(raw);
        if (typeof data?.id === "string" && uuid.test(data.id) && data.id[14] === "4" &&
          Number.isSafeInteger(data.created) && data.created <= now && now - data.created < duration) return data.id;
      } catch { /* Replace malformed storage with a fresh key. */ }
    }
    const id = crypto.randomUUID();
    const record = JSON.stringify({ id, created: now });
    localStorage.setItem(browserKey, record);
    if (localStorage.getItem(browserKey) === record) return id;
  } catch { /* Retain the tab identity if browser storage is unavailable. */ }
}

export function campaignMedium(value: unknown) {
  if (typeof value !== "string") return;
  const medium = value.toLowerCase();
  return media.has(medium) ? medium : undefined;
}

export function landingEvidence(href: string, referrer: string) {
  const source = trafficSource(href, referrer);
  const query = new URL(href).searchParams;
  const tag = campaignSource(query.get("utm_source"));
  const medium = (query.get("utm_medium") ?? "").toLowerCase();
  const paidSignal = paid.has(medium) || ["gclid", "msclkid", "wbraid", "gbraid"].some(key => query.has(key));
  const channel = paidSignal ? "paid" : medium === "email" ? "email" :
    social.has(source) ? "organic_social" : search.has(source) ? "organic_search" :
    assistants.has(source) ? "ai" : source === "other_referral" ? "referral" :
    source === "internal" ? "internal" :
    referrer || [...query.keys()].some(key => /^(utm_|fbclid$|ttclid$|igshid$)/i.test(key)) ? "unattributed" : "direct";
  // Never forward campaign strings, click IDs, query strings or full referrers.
  const refSource = trafficSource(new URL(href).origin, referrer);
  return { source, channel, tag, medium: tag ? campaignMedium(medium) : undefined,
    domain: Object.hasOwn(domains, refSource) ? domains[refSource] : undefined };
}

export function entryChannel(entry: ReturnType<typeof landingEvidence>, source: string, reset: boolean) {
  const fallback = source === entry.source ? entry.channel : "unattributed";
  try {
    const item = JSON.parse(sessionStorage.getItem(channelKey) ?? "null");
    if (!reset && item?.source === source && categories.has(item?.channel)) return item.channel as string;
    sessionStorage.setItem(channelKey, JSON.stringify({ source, channel: fallback }));
  } catch { /* Ignore inaccessible or malformed session storage. */ }
  return fallback;
}
