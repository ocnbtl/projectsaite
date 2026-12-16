"use client";

import { ArrowUpRight, Check, LoaderCircle } from "lucide-react";
import { FormEvent, useEffect, useRef, useState } from "react";
import { internalVisitor, privacySignal, readPreferences } from "@/lib/analytics";
import { usePrivacyRegion } from "./privacy-region";
import { beginContactSubmit, contactAction, contactReady } from "@/lib/contact-journey";
import { InquirySelect } from "@/components/site/inquiry-select";

const inquiryOptions = [
  "Modeling",
  "Content Creation",
  "Makeup Artist",
  "Travel Promotions",
  "Henna",
  "Face Painting",
  "Something else",
] as const;

type FormState = "idle" | "sending" | "sent" | "fallback" | "error";

export function ContactForm({ initialInquiry = "Content Creation" }: { initialInquiry?: string }) {
  const policy = usePrivacyRegion();
  const [state, setState] = useState<FormState>("idle");
  const submitting = useRef(false);
  const [fallbackHref, setFallbackHref] = useState("mailto:contact@sageburress.com");
  const normalizedInitialInquiry = initialInquiry === "Travel Collaborations" ? "Travel Promotions" : initialInquiry;
  const selectedInquiry = inquiryOptions.includes(normalizedInitialInquiry as (typeof inquiryOptions)[number])
    ? normalizedInitialInquiry
    : "Content Creation";
  useEffect(() => {
    contactReady(true);
    return () => contactReady(false);
  }, []);
  const edited = () => contactAction("started");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    const finish = beginContactSubmit();
    setState("sending");
    const form = event.currentTarget;
    const payload = Object.fromEntries(new FormData(form).entries());

    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      // Use current preferences at submit, including changes from another tab.
      // Only a fixed permission flag accompanies the existing first-party POST.
      if (!policy.blocked && !privacySignal() && !internalVisitor() &&
          readPreferences(policy.defaultsAllowed, false).analytics) {
        headers["X-Sage-Count"] = readPreferences(false, false).analytics ? "choice" : "default";
      }
      const response = await fetch("/api/contact", {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
      const result = (await response.json()) as { ok?: boolean; code?: string; delivery?: string };

      if (response.ok && result.ok && result.delivery === "accepted") {
        finish("accepted");
        setState("sent");
        form.reset();
        return;
      }

      finish("error");
      if (result.code === "delivery_not_configured") {
        const subject = encodeURIComponent(`${String(payload.inquiry)} inquiry from ${String(payload.name)}`);
        const body = encodeURIComponent(`${String(payload.message)}\n\nFrom: ${String(payload.name)} <${String(payload.email)}>`);
        setFallbackHref(`mailto:contact@sageburress.com?subject=${subject}&body=${body}`);
        setState("fallback");
        return;
      }

      setState("error");
    } catch {
      finish("error");
      setState("error");
    } finally {
      submitting.current = false;
    }
  }

  if (state === "sent") {
    return (
      <div className="form-confirmation" role="status">
        <span><Check size={20} /></span>
        <p className="ui-label">Message received</p>
        <h2>Thank you for reaching out.</h2>
        <p>Sage will review the details and respond from contact@sageburress.com.</p>
        <button className="text-link" type="button" onClick={() => setState("idle")}>Send another inquiry</button>
      </div>
    );
  }

  return (
    <form className="contact-form ph-no-capture" data-analytics-private onSubmit={handleSubmit}
      onInvalid={() => contactAction("invalid")}>
      <div className="contact-form__row">
        <label>
          <span>Name</span>
          <input name="name" onInput={edited} type="text" autoComplete="name" minLength={2} maxLength={100} required />
        </label>
        <label>
          <span>Email</span>
          <input name="email" onInput={edited} type="email" autoComplete="email" maxLength={254} required />
        </label>
      </div>

      <InquirySelect options={inquiryOptions} initialValue={selectedInquiry} disabled={state === "sending"} onChange={edited} />

      <label>
        <span>Project details</span>
        <textarea
          name="message"
          onInput={edited}
          rows={7}
          minLength={20}
          maxLength={5000}
          placeholder="Tell me what you have in mind. Share whatever you know right now, and I can help shape the rest."
          required
        />
      </label>

      <label className="contact-form__honeypot" aria-hidden="true">
        <span>Website</span>
        <input name="website" type="text" tabIndex={-1} autoComplete="off" />
      </label>

      <div className="contact-form__footer">
        <button className="button button--dark" type="submit" disabled={state === "sending"}>
          {state === "sending" ? <LoaderCircle className="spin" size={18} /> : <ArrowUpRight size={18} />}
          {state === "sending" ? "Sending" : "Send inquiry"}
        </button>
      </div>

      {state === "fallback" && (
        <p className="form-message form-message--notice" role="status">
          Online delivery is being configured. <a href={fallbackHref}>Open this message in your email app</a> instead.
        </p>
      )}
      {state === "error" && (
        <p className="form-message form-message--error" role="alert">
          The message could not be sent. Please email <a href="mailto:contact@sageburress.com">contact@sageburress.com</a>.
        </p>
      )}
    </form>
  );
}
