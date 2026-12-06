"use client";

import { useState, FormEvent } from "react";
import { AlertCircle, CheckCircle2, Mail, MessageSquare, User, Send } from "lucide-react";
import { Input } from "../../components/ui/Input";
import { Button } from "../../components/ui/Button";
import { api } from "../../lib/api";

const channels = [
  { icon: "📧", label: "Email", value: "support@semay.et" },
  { icon: "💬", label: "Live Chat", value: "Available 9am – 6pm EAT" },
  { icon: "📍", label: "Office", value: "Bole, Addis Ababa, Ethiopia" },
  { icon: "🌐", label: "Platform", value: "status.semay.et" },
];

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
      const m = (err as { response?: { data?: { message?: string | string[] } } })
        ?.response?.data?.message;
      setError(
        Array.isArray(m)
          ? m.join(", ")
          : m || "Could not deliver your message right now. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* ── Hero ── */}
      <section className="py-20 px-4 text-center">
        <div className="max-w-2xl mx-auto space-y-4 animate-fade-in-up">
          <span className="inline-flex items-center gap-2 bg-[#0EA5E9]/10 text-[#0EA5E9] border border-[#0EA5E9]/30 rounded-full px-4 py-1.5 text-sm font-semibold">
            Contact
          </span>
          <h1 className="text-4xl font-extrabold text-[var(--text-primary)]">How can we help?</h1>
          <p className="text-[var(--text-muted)] text-lg">
            Our team typically responds within one business day.
          </p>
        </div>
      </section>

      <section className="pb-24 px-4">
        <div className="max-w-5xl mx-auto grid md:grid-cols-5 gap-8">
          {/* Info column */}
          <div className="md:col-span-2 space-y-6 animate-fade-in-up animate-delay-100">
            <div className="bg-[var(--bg-surface)] rounded-2xl border border-[var(--border-hairline)] p-6 space-y-4">
              <h2 className="font-bold text-[var(--text-primary)]">Contact Information</h2>
              {channels.map((c) => (
                <div key={c.label} className="flex items-start gap-3">
                  <span className="text-xl">{c.icon}</span>
                  <div>
                    <p className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wide">{c.label}</p>
                    <p className="text-sm text-[var(--text-primary)] mt-0.5">{c.value}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="bg-[#0EA5E9]/10 rounded-2xl border border-[#0EA5E9]/25 p-6">
              <h3 className="font-bold text-[var(--text-primary)] mb-2">Enterprise Support</h3>
              <p className="text-sm text-[var(--text-muted)] leading-relaxed">
                Looking for dedicated support, custom SLAs, or an onboarding engineer? Talk to our sales team.
              </p>
              <a
                href="mailto:sales@semay.et"
                className="inline-block mt-4 text-sm font-semibold text-[#0EA5E9] hover:underline"
              >
                Contact Sales →
              </a>
            </div>
          </div>

          {/* Form column */}
          <div className="md:col-span-3 animate-fade-in-up animate-delay-200">
            <div className="bg-[var(--bg-surface)] rounded-2xl border border-[var(--border-hairline)] p-8">
              {sent ? (
                <div className="text-center py-12 space-y-4">
                  <CheckCircle2 className="w-12 h-12 text-[#10B981] mx-auto" />
                  <h2 className="text-xl font-bold text-[var(--text-primary)]">Message Sent!</h2>
                  <p className="text-[var(--text-muted)] text-sm">We&apos;ll get back to you within one business day.</p>
                  <Button variant="secondary" onClick={() => setSent(false)}>Send another</Button>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-5">
                  <h2 className="font-bold text-[var(--text-primary)] text-lg mb-1">Send us a message</h2>

                  {error && (
                    <div className="flex items-center gap-2 rounded-md border border-[#EF4444]/30 bg-[#EF4444]/10 px-3.5 py-2.5 text-xs text-[#EF4444]">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{error}</span>
                    </div>
                  )}

                  <div className="grid sm:grid-cols-2 gap-4">
                    <Input
                      label="Your Name"
                      placeholder="Abebe Bekele"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      icon={<User size={15} />}
                      required
                    />
                    <Input
                      label="Email"
                      type="email"
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      icon={<Mail size={15} />}
                      required
                    />
                  </div>

                  <Input
                    label="Subject"
                    placeholder="How can we help?"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    icon={<MessageSquare size={15} />}
                    required
                  />

                  <div className="space-y-1.5">
                    <label className="block text-sm font-medium text-[var(--text-primary)]">Message</label>
                    <textarea
                      rows={5}
                      placeholder="Describe your question or issue in detail..."
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      required
                      className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[#0EA5E9] transition-all"
                    />
                  </div>

                  <Button type="submit" size="lg" loading={loading} className="w-full sm:w-auto">
                    <Send size={16} />
                    Send Message
                  </Button>
                </form>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
