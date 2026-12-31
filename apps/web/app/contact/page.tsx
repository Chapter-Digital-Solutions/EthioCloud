"use client";

import { useState, FormEvent } from "react";
import { AlertCircle, CheckCircle2, Send } from "lucide-react";
import { api, getApiErrorMessage } from "../../lib/api";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "../../lib/site";

const inputClass =
  "w-full h-11 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)] transition-colors disabled:opacity-50";
const labelClass =
  "block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]";

export default function Contact() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;
    if (name.trim().length < 2) {
      setError("Please add your name so we know who to reply to.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Please add a valid email address — our reply goes there.");
      return;
    }
    if (subject.trim().length < 3) {
      setError("Please add a short subject (at least 3 characters).");
      return;
    }
    if (message.trim().length < 10) {
      setError(
        `Your message is ${message.trim().length} characters — please write at least 10 so we can actually help.`,
      );
      return;
    }
    setLoading(true);
    setError("");
    try {
      await api.post("/contact", {
        name: name.trim(),
        email: email.trim(),
        subject: subject.trim(),
        message: message.trim(),
      });
      setSent(true);
      setSubject("");
      setMessage("");
    } catch (err: unknown) {
      setError(
        `${getApiErrorMessage(err, "Could not deliver your message right now.")} You can also email ${SUPPORT_EMAIL} directly.`,
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <section className="px-4 sm:px-6 lg:px-8 pt-20 pb-24">
        <div className="max-w-7xl mx-auto">
          <p className="font-mono text-[12px] uppercase tracking-[0.22em] semay-accent-text">
            ሰማይ · Contact · Addis Ababa
          </p>
          <h1
            className="font-display font-bold leading-[0.98] max-w-3xl mt-6"
            style={{ fontSize: "clamp(2.4rem, 5.5vw, 4.5rem)", letterSpacing: "-0.04em" }}
          >
            How can we{" "}
            <span className="font-serif italic font-normal semay-accent-text">help?</span>
          </h1>
          <p className="mt-5 text-base sm:text-lg text-[var(--text-muted)] max-w-2xl leading-relaxed">
            Send a message in English or አማርኛ and we will reply by email.
            Billing question, deploy stuck, Spend Guard confusion — include
            your workspace name and what you expected to happen.
          </p>

          <div className="grid lg:grid-cols-12 gap-12 mt-14 items-start">
            {/* Direct channels — ruled ledger rows, email is a real link */}
            <div className="lg:col-span-4 border-t border-[var(--border-hairline)] font-mono text-xs">
              <div className="border-b border-[var(--border-hairline)] py-5 space-y-1.5">
                <p className="uppercase tracking-wider text-[var(--text-muted)]">Email support</p>
                <a
                  href={SUPPORT_MAILTO}
                  className="inline-flex min-h-10 items-center text-sm text-[var(--text-primary)] underline underline-offset-4 semay-focusable break-all"
                >
                  {SUPPORT_EMAIL}
                </a>
                <p className="text-[var(--text-muted)] leading-relaxed">
                  The fastest route for account and billing questions.
                </p>
              </div>
              <div className="border-b border-[var(--border-hairline)] py-5 space-y-1.5">
                <p className="uppercase tracking-wider text-[var(--text-muted)]">Location</p>
                <p className="text-sm text-[var(--text-primary)]">Addis Ababa, Ethiopia</p>
                <p className="text-[var(--text-muted)] leading-relaxed">
                  Same time zone as you — no waiting on another continent.
                </p>
              </div>
              <div className="border-b border-[var(--border-hairline)] py-5 space-y-1.5">
                <p className="uppercase tracking-wider text-[var(--text-muted)]">Languages</p>
                <p className="text-sm text-[var(--text-primary)]">English · አማርኛ</p>
                <p className="text-[var(--text-muted)] leading-relaxed">
                  Write in whichever is easier; we reply in the same language.
                </p>
              </div>
            </div>

            {/* Form */}
            <div className="lg:col-span-8 lg:border-l lg:border-[var(--border-hairline)] lg:pl-12">
              {sent ? (
                <div role="status" className="space-y-4 py-6">
                  <CheckCircle2 className="w-10 h-10 semay-accent-text" />
                  <h2 className="font-display text-2xl font-bold">Message sent.</h2>
                  <p className="text-sm text-[var(--text-muted)] leading-relaxed max-w-md">
                    We will reply to{" "}
                    <span className="font-mono text-[var(--text-primary)]">{email}</span>.
                    If it is urgent, email {SUPPORT_EMAIL} directly as well.
                  </p>
                  <button
                    type="button"
                    onClick={() => setSent(false)}
                    className="h-11 px-6 rounded-md semay-btn-secondary inline-flex items-center text-sm font-semibold cursor-pointer"
                  >
                    Send another message
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSubmit} noValidate className="space-y-5">
                  <h2 className="font-display text-xl font-bold">Send us a message</h2>

                  {error && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs semay-error-text"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{error}</span>
                    </div>
                  )}

                  <div className="grid sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label htmlFor="contact-name" className={labelClass}>
                        Your name
                      </label>
                      <input
                        id="contact-name"
                        type="text"
                        autoComplete="name"
                        placeholder="Abebe Bekele"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        disabled={loading}
                        className={inputClass}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="contact-email" className={labelClass}>
                        Email
                      </label>
                      <input
                        id="contact-email"
                        type="email"
                        autoComplete="email"
                        inputMode="email"
                        placeholder="you@example.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        disabled={loading}
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="contact-subject" className={labelClass}>
                      Subject
                    </label>
                    <input
                      id="contact-subject"
                      type="text"
                      placeholder="e.g. Starter payment via Telebirr did not activate"
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      disabled={loading}
                      className={inputClass}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-baseline justify-between">
                      <label htmlFor="contact-message" className={labelClass}>
                        Message
                      </label>
                      <span className="font-mono text-[12px] text-[var(--text-muted)]" aria-live="polite">
                        {message.trim().length} / 10 min
                      </span>
                    </div>
                    <textarea
                      id="contact-message"
                      rows={6}
                      placeholder="What happened, what you expected, and your workspace name if you have one…"
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      disabled={loading}
                      className={`${inputClass} h-auto py-3 leading-relaxed`}
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full sm:w-auto h-12 px-7 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-wait"
                  >
                    <Send className="w-4 h-4" />
                    <span>{loading ? "Sending…" : "Send message"}</span>
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
