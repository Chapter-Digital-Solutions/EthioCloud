"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { api } from "../../../lib/api";
import { SemayLogo } from "../../../components/SemayLogo";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "../../../lib/site";

export default function AcceptInvitePage() {
  const [status, setStatus] = useState<"loading" | "success" | "error" | "signed-out">("loading");
  const [nextPath, setNextPath] = useState("/invite/accept");
  const [message, setMessage] = useState("Accepting workspace invitation...");
  const ranRef = useRef(false);

  useEffect(() => {
    if (ranRef.current) return;
    ranRef.current = true;

    const params = new URLSearchParams(window.location.search);
    const token = params.get("token");
    setNextPath(window.location.pathname + window.location.search);
    if (!token) {
      setStatus("error");
      setMessage("This invitation link is incomplete. Ask the person who invited you to send a new link.");
      return;
    }

    if (!localStorage.getItem("user")) {
      setNextPath(window.location.pathname + window.location.search);
      setStatus("signed-out");
      setMessage(
        "Sign in with the email this invite was sent to — or create a Semay account with that email first, then you will come back here to accept.",
      );
      return;
    }

    api
      .post("/organizations/invitations/accept", { token })
      .then((res) => {
        localStorage.setItem("semay_org_id", res.data.organization.id);
        localStorage.setItem("semay_org_role", res.data.member.role);
        window.dispatchEvent(new Event("semay-org-change"));
        setStatus("success");
        setMessage(`You joined ${res.data.organization.name} as ${res.data.member.role}.`);
      })
      .catch((err: unknown) => {
        const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
        setStatus("error");
        setMessage(msg || "Invitation token is invalid or expired.");
      });
  }, []);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-primary)] p-4 sm:p-6">
      <div className="w-full max-w-md space-y-6">
        <Link href="/" aria-label="Semay — home" className="inline-flex min-h-10 items-center rounded-md semay-focusable">
          <SemayLogo />
        </Link>
      <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4" aria-live="polite">
        {status === "loading" && <Loader2 className="w-6 h-6 animate-spin semay-accent-text" />}
        {status === "success" && <CheckCircle2 className="w-6 h-6 semay-accent-text" />}
        {status === "error" && <AlertCircle className="w-6 h-6 semay-error-text" />}
        <p className="font-mono text-[12px] uppercase tracking-[0.2em] semay-accent-text">
          Workspace invitation
        </p>
        <h1 className="font-display text-xl font-semibold">
          {status === "success"
            ? "You're in."
            : status === "error"
              ? "This invite didn't work."
              : status === "signed-out"
                ? "One step first."
                : "Accepting your invitation…"}
        </h1>
        <p className="text-sm text-[var(--text-muted)] leading-relaxed">{message}</p>
        {status === "success" && (
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              href="/teams"
              className="inline-flex items-center justify-center h-11 px-5 rounded-md semay-btn-primary text-sm font-semibold"
            >
              Go to Teams
            </Link>
            <Link
              href="/dashboard"
              className="inline-flex items-center justify-center h-11 px-5 rounded-md semay-btn-secondary text-sm font-semibold"
            >
              Open my dashboard
            </Link>
          </div>
        )}
        {status === "signed-out" && (
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              href={`/login?next=${encodeURIComponent(nextPath)}`}
              className="inline-flex items-center justify-center h-11 px-5 rounded-md semay-btn-primary text-sm font-semibold"
            >
              Sign in to accept
            </Link>
            <Link
              href={`/register?next=${encodeURIComponent(nextPath)}`}
              className="inline-flex items-center justify-center h-11 px-5 rounded-md semay-btn-secondary text-sm font-semibold"
            >
              Create account
            </Link>
          </div>
        )}
        {status === "error" && (
          <div className="space-y-4 pt-2">
            <div className="flex flex-wrap gap-3">
              <Link
                href="/login"
                className="inline-flex items-center justify-center h-11 px-5 rounded-md semay-btn-primary text-sm font-semibold"
              >
                Sign in
              </Link>
              <Link
                href={`/register?next=${encodeURIComponent(nextPath)}`}
                className="inline-flex items-center justify-center h-11 px-5 rounded-md semay-btn-secondary text-sm font-semibold"
              >
                Create account
              </Link>
              <Link
                href="/"
                className="inline-flex items-center justify-center h-11 px-5 rounded-md semay-btn-secondary text-sm font-semibold"
              >
                Back to Semay
              </Link>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Invites are tied to the email they were sent to and expire
              after 7 days. If you are signed in with a different email, sign
              out and sign in with the invited address, then open the invite
              link again.
              Ask the workspace owner to re-send, or email{" "}
              <a href={SUPPORT_MAILTO} className="underline underline-offset-4 semay-focusable">
                {SUPPORT_EMAIL}
              </a>
              .
            </p>
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
