"use client";

import { useState, FormEvent } from "react";
import { Mail, MessageSquare, User, Send } from "lucide-react";
import { Input } from "../../components/ui/Input";
import { Button } from "../../components/ui/Button";

const channels = [
  { icon: "📧", label: "Email", value: "support@ethiocloud.com" },
  { icon: "💬", label: "Live Chat", value: "Available 9am – 6pm EAT" },
  { icon: "📍", label: "Office", value: "Bole, Addis Ababa, Ethiopia" },
  { icon: "📞", label: "Phone", value: "+251 (0) 11 XXX XXXX" },
];

export default function Contact() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    await new Promise((r) => setTimeout(r, 900));
    setLoading(false);
    setSent(true);
  };

  return (
    <div className="min-h-screen">
      {/* ── Hero ── */}
      <section className="py-20 px-4 text-center">
        <div className="max-w-2xl mx-auto space-y-4 animate-fade-in-up">
          <span className="inline-flex items-center gap-2 bg-purple-50 text-purple-700 border border-purple-200 rounded-full px-4 py-1.5 text-sm font-semibold">
            Contact
          </span>
          <h1 className="text-4xl font-extrabold text-slate-900">How can we help?</h1>
          <p className="text-slate-500 text-lg">
            Our team typically responds within one business day.
          </p>
        </div>
      </section>

      <section className="pb-24 px-4">
        <div className="max-w-5xl mx-auto grid md:grid-cols-5 gap-8">
          {/* Info column */}
          <div className="md:col-span-2 space-y-6 animate-fade-in-up animate-delay-100">
            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
              <h2 className="font-bold text-slate-900">Contact Information</h2>
              {channels.map((c) => (
                <div key={c.label} className="flex items-start gap-3">
                  <span className="text-xl">{c.icon}</span>
                  <div>
                    <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">{c.label}</p>
                    <p className="text-sm text-slate-800 mt-0.5">{c.value}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="bg-purple-50 rounded-2xl border border-purple-200 p-6">
              <h3 className="font-bold text-purple-900 mb-2">Enterprise Support</h3>
              <p className="text-sm text-purple-700 leading-relaxed">
                Looking for dedicated support, custom SLAs, or an onboarding engineer? Talk to our sales team.
              </p>
              <a
                href="mailto:sales@ethiocloud.com"
                className="inline-block mt-4 text-sm font-semibold text-purple-700 hover:text-purple-800 underline"
              >
                Contact Sales →
              </a>
            </div>
          </div>

          {/* Form column */}
          <div className="md:col-span-3 animate-fade-in-up animate-delay-200">
            <div className="bg-white rounded-2xl border border-slate-200 p-8">
              {sent ? (
                <div className="text-center py-12 space-y-4">
                  <div className="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto text-3xl">
                    ✅
                  </div>
                  <h2 className="text-xl font-bold text-slate-900">Message Sent!</h2>
                  <p className="text-slate-500 text-sm">We'll get back to you within one business day.</p>
                  <Button variant="secondary" onClick={() => setSent(false)}>Send another</Button>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-5">
                  <h2 className="font-bold text-slate-900 text-lg mb-1">Send us a message</h2>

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
                    <label className="block text-sm font-medium text-slate-700">Message</label>
                    <textarea
                      rows={5}
                      placeholder="Describe your question or issue in detail..."
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      required
                      className="w-full rounded-lg border border-slate-300 hover:border-slate-400 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500 transition-all"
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
