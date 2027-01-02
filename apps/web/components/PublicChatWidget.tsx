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
import { Send, X } from "lucide-react";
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
  text: "ሰላም! እኔ **ሰማይ ቦት (Semay Bot)** ነኝ — from Addis Ababa, for Ethiopian builders.\nAsk me in English or አማርኛ about Semay: pricing in Birr (ETB), deploying frontend and backend, databases, domains, or creating an account. No login needed.",
  links: [{ label: "Create free account", href: "/register" }],
};

/** Semay Bot mark: a friendly robot wearing an Ethiopian tricolor scarf. */
function BotMark({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="shrink-0"
    >
      {/* Antenna */}
      <line
        x1="12"
        y1="2.6"
        x2="12"
        y2="4.8"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <circle cx="12" cy="2.2" r="1.3" fill="#FCDD09" />
      {/* Robot head */}
      <rect x="4.2" y="4.6" width="15.6" height="10.2" rx="3.6" fill="currentColor" />
      {/* Eyes and mouth */}
      <circle cx="9.2" cy="9.3" r="1.55" fill="#34D399" />
      <circle cx="14.8" cy="9.3" r="1.55" fill="#34D399" />
      <rect x="9.6" y="12" width="4.8" height="1.3" rx="0.65" fill="#10B981" />
      {/* Ethiopian scarf: green, yellow, red, with a short tail */}
      <rect x="3.4" y="14.6" width="17.2" height="2.2" rx="1.1" fill="#078930" />
      <rect x="3.4" y="16.6" width="17.2" height="2.2" rx="1.1" fill="#FCDD09" />
      <rect x="3.4" y="18.6" width="17.2" height="2.2" rx="1.1" fill="#DA121A" />
      <rect x="17.2" y="19.2" width="2.6" height="3.8" rx="1.2" fill="#DA121A" />
      <rect x="17.2" y="20.4" width="2.6" height="1" fill="#FCDD09" />
    </svg>
  );
}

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
          aria-label="Chat with ሰማይ ቦት (Semay Bot)"
          className="flex h-[min(560px,calc(100dvh-7rem))] w-[min(384px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] shadow-[0_28px_70px_-24px_rgba(0,0,0,0.65)]"
        >
          {/* Ethiopian tricolor accent: green, yellow, red. */}
          <div aria-hidden className="flex h-1 w-full shrink-0">
            <span className="h-full flex-1 bg-[#078930]" />
            <span className="h-full flex-1 bg-[#FCDD09]" />
            <span className="h-full flex-1 bg-[#DA121A]" />
          </div>
          <header className="flex items-center gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
            <span
              aria-hidden
              className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#0B0B0D] ring-2 ring-[#FCDD09]/70"
            >
              <BotMark size={30} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-display text-base font-semibold leading-tight text-[var(--text-primary)]">
                ሰማይ ቦት <span className="text-[var(--text-muted)]">· Semay Bot</span>
              </p>
              <p className="text-xs leading-tight text-[var(--text-muted)]">
                የኢትዮጵያ ገንቢዎች ዋና መርጃ · Ethiopian cloud helper, no login needed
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
            data-lenis-prevent
            onWheel={(e) => e.stopPropagation()}
            className="semay-scroll flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4"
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
                ሰማይ ቦት is typing…
              </p>
            )}
          </div>

          <div className="border-t border-[var(--border-hairline)] px-4 pb-3 pt-2">
            <div
              data-lenis-prevent
              className="semay-scroll mb-2 flex gap-2 overflow-x-auto overscroll-contain pb-1"
            >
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
        aria-label={open ? "Close Semay Bot chat" : "Chat with us — open ሰማይ ቦት (Semay Bot)"}
        className="semay-focusable flex min-h-12 items-center gap-2 rounded-full bg-[#10B981] py-3 pl-4 pr-5 font-display text-sm font-semibold text-[#070709] shadow-[0_16px_40px_-12px_rgba(16,185,129,0.55)] ring-2 ring-[#FCDD09]/70 transition hover:bg-[#34D399]"
      >
        {open ? (
          <X size={20} aria-hidden />
        ) : (
          <span className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-full ring-2 ring-[#070709]/40">
            <BotMark size={26} />
          </span>
        )}
        {open ? "Close" : "Chat with us"}
      </button>
    </div>
  );
}
