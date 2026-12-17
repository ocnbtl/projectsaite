import { PrivacySettings } from "@/components/site/privacy-settings";

export const metadata = {
  title: "Privacy",
  description: "How the Sage Burress website handles contact-form information and analytics.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return (
    <div className="privacy-page">
      <article className="privacy-page__inner">
        <header className="privacy-page__intro">
          <h1>Privacy Disclosure</h1>
        </header>
        <div className="privacy-page__summary">
          <section>
            <h2>Your Messages</h2>
            <p>We use your details to reply to your inquiry. We never sell them.</p>
          </section>
          <section>
            <h2>Site Insights</h2>
            <p>Analytics and error reports help us improve this site.</p>
          </section>
        </div>
        <PrivacySettings environment={process.env.VERCEL_ENV ?? "local"} />
        <details className="privacy-page__details">
          <summary>What we collect &amp; protect</summary>
          <p>Optional public-page analytics, heatmaps and masked recordings start on in eligible regions. All three require opt-in in the European Economic Area, the United Kingdom, Switzerland, mainland China and Québec. We also ask first when Vercel cannot identify your country, US state or Canadian province or territory. Recordings require separate opt-in throughout Canada and in California, Connecticut, Delaware, Florida, Illinois, Maryland, Massachusetts, Michigan, Montana, Nevada, New Hampshire, Pennsylvania and Washington.</p>
          <p>Previous declines always apply. You can turn each feature off here. PostHog processes public-page visits, categorical actions, fixed error labels and device information in the US using random identifiers. When Analytics is allowed, we measure rapid repeated clicks and normally use our hosting provider Vercel’s estimate of your country, region and city on public pages. Vercel Web Analytics measures eligible public pageviews. Learn how <a href="https://vercel.com/legal/privacy-policy" target="_blank" rel="noreferrer">Vercel handles data</a>. This site does not currently use Google Analytics.</p>
          <p>PostHog location estimates are off by default. If you switch them on, PostHog may use your network IP to estimate your country, state or region, city and approximate coordinates for eligible public pageviews instead of using Vercel’s estimate for those views. PostHog discards the IP used for this lookup. The estimates can be wrong and do not come from GPS. Area estimates may be linked to the analytics identifiers you allow, including matching visits if Return visits is on. Enabling this option does not add location lookups to recordings, heatmaps, forms, Contact activity or other events. Turning it off stops future PostHog location lookups; turning off Analytics or all optional tracking also clears this choice.</p>
          <p>Recordings show public page content and interactions, with private areas and form inputs hidden. Contact, privacy and admin pages are not recorded. Form entries, uploaded files, sensitive URLs, network contents and console logs are excluded from PostHog.</p>
          <p>The Return visits setting lets us recognize the same browser across tabs and days using a random code. This setting is on by default in regions where Analytics is on by default. Elsewhere you can enable it separately. The code expires 30 days after creation. Turning off Return visits or Analytics clears it. We never send it with a Contact form or Contact activity. If you turn off Return visits, ordinary analytics stays within each tab.</p>
          <p>We keep the traffic source for the tab and record categories such as social or search. We use approved campaign labels and known referring site names without sending full referral links. We use a browser or crawler name to help distinguish automated traffic. We measure public-page speed and use click heatmaps without form contents or raw error messages. Contact is excluded from ordinary page tracking, recordings and heatmaps. Replay preserves approved static text, styling and checked-in public photographs. Unrecognized text, attributes and uploaded media are masked or removed before transmission.</p>
          <p>With analytics allowed, we count Contact page openings, the public page and link used to arrive, form starts and submission results, email link clicks and navigation back to public pages. A random code groups those actions for up to 30 minutes on that opening. We never send what you type or select to analytics. This code stays separate from your message and other browsing sessions.</p>
          <p>When analytics are allowed at submission, our server counts website inquiries accepted by our email provider. This sends a separate count to PostHog without form fields, visitor or session identifiers, or email provider IDs. It does not tell us whether a message reached the inbox.</p>
          <p>Your preferences are saved in browser storage. Do Not Track and Global Privacy Control keep optional tracking off. Opting out stops future collection. Previously collected data is retained. See <a href="https://posthog.com/privacy" target="_blank" rel="noreferrer">PostHog’s privacy policy</a>.</p>
        </details>
        <div className="privacy-page__contact">
          <p>Questions or deletion requests? <a href="mailto:contact@sageburress.com">contact@sageburress.com</a></p>
          <p className="privacy-page__date">Updated December 16, 2026</p>
        </div>
      </article>
    </div>
  );
}
