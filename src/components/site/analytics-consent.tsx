"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useReportWebVitals } from "next/web-vitals";
import { usePrivacyRegion } from "./privacy-region";
import { rapidClicks } from "@/lib/public-signals";
import { analyticsActive, cancelPendingAnalytics, stopAnalytics, syncAnalytics, track } from "@/lib/analytics";
import { contactAction, linkPosition, rememberContactClick, syncContact } from "@/lib/contact-journey";
import { CONSENT_KEY, PRIVACY_KEY, INTERNAL_KEY, PREFERENCES_EVENT, publicPath } from "@/lib/analytics-policy";

export function AnalyticsConsent({ environment }: { environment: string }) {
  const pathname = usePathname();
  const policy = usePrivacyRegion();
  const initialPath = useRef(pathname);
  useReportWebVitals(metric => {
    if (location.pathname === initialPath.current) track("web_vital", { metric: metric.name, value: metric.value });
  });
  useEffect(() => {
    const refresh = () => {
      cancelPendingAnalytics();
      void syncAnalytics(environment, policy);
      syncContact();
    };
    refresh();
    const storage = (event: StorageEvent) => { if (event.key === CONSENT_KEY || event.key === PRIVACY_KEY || event.key === INTERNAL_KEY || event.key === null) refresh(); };
    window.addEventListener("storage", storage);
    window.addEventListener(PREFERENCES_EVENT, refresh);
    return () => { window.removeEventListener("storage", storage); window.removeEventListener(PREFERENCES_EVENT, refresh); stopAnalytics(); };
  }, [environment, policy]);

  useEffect(() => {
    void syncAnalytics(environment, policy);
    syncContact();
    let visibleSeconds = 0;
    let engaged = false;
    const timer = window.setInterval(() => {
      if (!analyticsActive()) { visibleSeconds = 0; return; }
      if (!document.hidden && !engaged) {
        visibleSeconds++;
        if (visibleSeconds >= 15) engaged = track("page_engaged");
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [environment, pathname, policy]);

  useEffect(() => {
    const burst = rapidClicks();
    const observe = (event: MouseEvent) => {
      if (location.pathname !== pathname || document.hidden || !analyticsActive()) return burst.reset();
      if (burst.observe(event)) track("$rageclick");
    };
    document.addEventListener("click", observe);
    document.addEventListener("visibilitychange", burst.reset);
    window.addEventListener(PREFERENCES_EVENT, burst.reset);
    window.addEventListener("storage", burst.reset);
    return () => {
      burst.reset();
      document.removeEventListener("click", observe);
      document.removeEventListener("visibilitychange", burst.reset);
      window.removeEventListener(PREFERENCES_EVENT, burst.reset);
      window.removeEventListener("storage", burst.reset);
    };
  }, [pathname]);

  useEffect(() => {
    const visible = () => { if (!document.hidden) syncContact(); };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("pageshow", visible);
    const click = (event: MouseEvent) => {
      const anchor = (event.target as Element)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      if (publicPath(location.pathname) === "/contact") {
        if (anchor.matches("a[href^='mailto:']")) {
          contactAction("email", anchor.closest("footer") ? "footer" : anchor.closest(".editorial-contact-layout aside") ? "direct" : "alternative");
        }
        return;
      }
      const placement = anchor.closest("footer") ? "footer" : anchor.closest("nav") ? "navigation" : "page";
      const url = new URL(anchor.href, location.origin);
      // Fragment jumps, including the skip link on a tagged page, stay in the current document.
      if (url.origin === location.origin && url.pathname === location.pathname && url.search === location.search && url.hash) return;
      if (url.protocol === "mailto:") track("key_action_clicked", { action: "email", placement: linkPosition(anchor) });
      else if (url.origin !== location.origin && ["http:", "https:"].includes(url.protocol)) track("key_action_clicked", { action: "external_link" });
      else if (publicPath(url.pathname)) {
        const action = url.pathname === "/contact" ? "contact" : url.pathname.startsWith("/services/") ? "service" : url.pathname.startsWith("/portfolio") ? "portfolio" : undefined;
        if (action === "contact") {
          const slot = linkPosition(anchor);
          if (!event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.button === 0 && (!anchor.target || anchor.target === "_self")) rememberContactClick(slot);
          track("key_action_clicked", { action, destination: "/contact", placement: slot });
        } else if (action) track("key_action_clicked", { action, destination: url.pathname, placement });
      }
    };
    const error = () => { track("site_problem", { reason: "runtime_error" }); track("$exception", { reason: "runtime_error" }); };
    const rejection = () => { track("site_problem", { reason: "unhandled_rejection" }); track("$exception", { reason: "unhandled_rejection" }); };
    const toggle = (event: Event) => {
      const detail = event.target;
      if (detail instanceof HTMLDetailsElement && detail.open && detail.hasAttribute("data-analytics-faq")) track("faq_opened", { faq: Number(detail.dataset.analyticsFaq) });
    };
    document.addEventListener("click", click);
    document.addEventListener("toggle", toggle, true);
    window.addEventListener("error", error);
    window.addEventListener("unhandledrejection", rejection);
    return () => {
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("pageshow", visible);
      document.removeEventListener("click", click);
      document.removeEventListener("toggle", toggle, true);
      window.removeEventListener("error", error);
      window.removeEventListener("unhandledrejection", rejection);
    };
  }, []);

  return null;
}
