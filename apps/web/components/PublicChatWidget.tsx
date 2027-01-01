"use client";

/**
 * Public Semay Bot — the floating "Chat with us" widget on public pages.
 * No login needed: it talks to POST /public/copilot/chat, which answers
 * from Semay's public help knowledge only (never user/workspace data).
 * Conversation lives in component state only — nothing is stored in the
 * browser or on the server.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { MessageCircle, Send, X } from "lucide-react";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "../lib/site";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "/api/v1";

const CHIPS = [
  "How much does Semay cost?",
  "How do I deploy my app?",
  "Can I deploy frontend and backend?",
  "How do I create an account?",
  "What is Birr Spend Guard?",
];

interface BotLink {
  label: string;
  href: string;
}

interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  note?: string;
  links?: BotLink[];
  error?: boolean;
}

const GREETING: ChatMessage = {
  role: "assistant",
  text: "Selam! I am the **Semay Bot**. Ask me about Semay in simple words — pricing in Birr, deploying frontend and backend, databases, domains, or creating an account. No login needed.",
  links: [{ label: "Create free account", href: "/register" }],
};

/** Tiny safe renderer: **bold** and line breaks only, no raw HTML. */
function renderText(text: string) {
  return text.split("\n").map((line, i) => (
    <span key={i} className="block">
      {line.split(/(\*\*[^*]+\*\*)/g).map((part, j) =>
        part.startsWith("**") && part.endsWith("**") ? (
          <strong key={j} className="font-semibold">
            {part.slice(2, -2)}
          </strong>
        ) : (
          <span key={j}>{part}</span>
        ),
      )}
    </span>
  ));
}

export function PublicChatWidget() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([GREETING]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, sending, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        toggleRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  async function send(raw: string) {
    const text = raw.trim();
    if (!text || sending) return;
    const history = messages
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.text.slice(0, 1000) }));
    setMessages((prev) => [...prev, { role: "user", text }]);
    setInput("");
    setSending(true);
    try {
      const res = await fetch(`${API_BASE}/public/copilot/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text.slice(0, 1000), history }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.text) {
        const msg =
          res.status === 429
            ? "You have sent many messages. Please wait a little and try again."
            : data?.message || "Semay Bot could not answer right now. Please try again.";
        setMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            text: `${msg}\nFor a human, email ${SUPPORT_EMAIL}.`,
            error: true,
            links: [{ label: "Contact us", href: "/contact" }],
          },
        ]);
        return;
      }
      const links: BotLink[] = Array.isArray(data.actions)
        ? data.actions
            .filter((a: any) => a?.type === "link" && a?.href && a?.label)
            .slice(0, 3)
            .map((a: any) => ({ label: String(a.label), href: String(a.href) }))
        : [];
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: String(data.text),
          note: data.note ? String(data.note) : undefined,
          links,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: `I could not reach Semay right now. Check your connection and try again, or email ${SUPPORT_EMAIL}.`,
          error: true,
          links: [{ label: "Contact us", href: "/contact" }],
        },
      ]);
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  return (
    <div className="fixed bottom-4 right-4 z-[70] flex flex-col items-end gap-3 sm:bottom-6 sm:right-6">
      {open && (
        <section
          role="dialog"
          aria-label="Chat with Semay Bot"
          className="flex h-[min(560px,calc(100dvh-7rem))] w-[min(384px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] shadow-[0_28px_70px_-24px_rgba(0,0,0,0.65)]"
        >
          <header className="flex items-center gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
            <span
              aria-hidden
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#10B981] text-[#070709]"
            >
              <MessageCircle size={20} aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-display text-base font-semibold leading-tight text-[var(--text-primary)]">
                Semay Bot
              </p>
              <p className="text-xs leading-tight text-[var(--text-muted)]">
                Chat with us — answers about Semay, no login needed
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                toggleRef.current?.focus();
              }}
              aria-label="Close chat"
              className="semay-focusable flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X size={20} aria-hidden />
            </button>
          </header>

          <div
            ref={scrollRef}
            aria-live="polite"
            className="semay-scroll flex-1 space-y-3 overflow-y-auto px-4 py-4"
          >
            {messages.map((m, i) => (
              <div
                key={i}
                className={m.role === "user" ? "flex justify-end" : "flex justify-start"}
              >
                <div
                  className={
                    m.role === "user"
                      ? "max-w-[85%] rounded-2xl rounded-br-md bg-[#10B981] px-3.5 py-2.5 text-sm leading-relaxed text-[#070709]"
                      : `max-w-[88%] rounded-2xl rounded-bl-md border px-3.5 py-2.5 text-sm leading-relaxed text-[var(--text-primary)] ${
                          m.error
                            ? "border-red-400/40 bg-red-500/10"
                            : "border-[var(--border-hairline)] bg-[var(--bg-elevated)]"
                        }`
                  }
                >
                  {renderText(m.text)}
                  {m.links && m.links.length > 0 && (
                    <span className="mt-2 flex flex-wrap gap-2">
                      {m.links.map((l) => (
                        <Link
                          key={`${l.href}-${l.label}`}
                          href={l.href}
                          onClick={() => setOpen(false)}
                          className="semay-focusable inline-flex min-h-10 items-center rounded-full border border-[#10B981]/50 px-3 text-xs font-semibold text-[var(--accent-text)] hover:bg-[#10B981]/10"
                        >
                          {l.label}
                        </Link>
                      ))}
                    </span>
                  )}
                  {m.note && (
                    <span className="mt-2 block text-[11px] leading-snug text-[var(--text-muted)]">
                      {m.note}
                    </span>
                  )}
                </div>
              </div>
            ))}
            {sending && (
              <p className="text-xs text-[var(--text-muted)]" role="status">
                Semay Bot is typing…
              </p>
            )}
          </div>

          <div className="border-t border-[var(--border-hairline)] px-4 pb-3 pt-2">
            <div className="semay-scroll mb-2 flex gap-2 overflow-x-auto pb-1">
              {CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={sending}
                  onClick={() => send(chip)}
                  className="semay-focusable min-h-10 shrink-0 rounded-full border border-[var(--border-strong)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:border-[#10B981]/60 hover:text-[var(--text-primary)] disabled:opacity-50"
                >
                  {chip}
                </button>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                send(input);
              }}
              className="flex items-center gap-2"
            >
              <label htmlFor="semay-bot-input" className="sr-only">
                Ask Semay Bot a question
              </label>
              <input
                id="semay-bot-input"
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value.slice(0, 1000))}
                placeholder="Ask about Semay…"
                maxLength={1000}
                autoComplete="off"
                className="min-h-11 min-w-0 flex-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              <button
                type="submit"
                disabled={sending || !input.trim()}
                aria-label="Send message"
                className="semay-focusable flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#10B981] text-[#070709] transition hover:bg-[#34D399] disabled:opacity-40"
              >
                <Send size={18} aria-hidden />
              </button>
            </form>
            <p className="mt-2 text-center text-[11px] leading-snug text-[var(--text-muted)]">
              Bot answers public Semay questions only. Human help:{" "}
              <a href={SUPPORT_MAILTO} className="underline underline-offset-2">
                {SUPPORT_EMAIL}
              </a>
            </p>
          </div>
        </section>
      )}

      <button
        ref={toggleRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={open ? "Close Semay Bot chat" : "Chat with us — open Semay Bot"}
        className="semay-focusable flex min-h-12 items-center gap-2 rounded-full bg-[#10B981] py-3 pl-4 pr-5 font-display text-sm font-semibold text-[#070709] shadow-[0_16px_40px_-12px_rgba(16,185,129,0.55)] transition hover:bg-[#34D399]"
      >
        {open ? <X size={20} aria-hidden /> : <MessageCircle size={20} aria-hidden />}
        {open ? "Close" : "Chat with us"}
      </button>
    </div>
  );
}
