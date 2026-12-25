"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { api } from "../../../lib/api";

export default function AcceptInvitePage() {
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("Accepting workspace invitation...");
  const ranRef = useRef(false);

  useEffect(() => {
    if (ranRef.current) return;
    ranRef.current = true;

    const params = new URLSearchParams(window.location.search);
    const token = params.get("token");
    if (!token) {
      setStatus("error");
      setMessage("Missing invitation token.");
      return;
    }

    if (!localStorage.getItem("user")) {
      window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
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
    <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-primary)] p-6">
      <div className="w-full max-w-md rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4 text-center">
        {status === "loading" && <Loader2 className="w-6 h-6 animate-spin text-[#0EA5E9] mx-auto" />}
        {status === "success" && <CheckCircle2 className="w-6 h-6 text-[#10B981] mx-auto" />}
        {status === "error" && <AlertCircle className="w-6 h-6 text-[#EF4444] mx-auto" />}
        <h1 className="font-display text-lg font-semibold">Workspace invitation</h1>
        <p className="text-sm text-[var(--text-muted)]">{message}</p>
        <div className="pt-2">
          <Link
            href="/teams"
            className="inline-flex items-center justify-center h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold"
          >
            Go to Teams
          </Link>
        </div>
      </div>
    </div>
  );
}
