"use client";

import { useCallback, useEffect, useState } from "react";
import { Lock, ShieldCheck, ShieldOff } from "lucide-react";
import { api, getApiErrorMessage } from "../../../lib/api";

interface ProtectionStatus {
  enabled: boolean;
  username: string | null;
  includeProduction: boolean;
  updatedAt: string | null;
  enforcedHosts: string[];
  syncError: string | null;
  enforcement: string;
}

/**
 * Deployment protection (password gate) for preview URLs.
 * Enforcement is Caddy HTTP Basic Auth in front of the app route; the
 * panel says exactly that, including what is NOT covered (custom
 * domains), instead of implying Vercel-style SSO.
 */
export function DeploymentProtectionPanel({
  projectId,
  canMutate,
}: {
  projectId: string;
  canMutate: boolean;
}) {
  const [status, setStatus] = useState<ProtectionStatus | null>(null);
  const [loadError, setLoadError] = useState("");
  const [username, setUsername] = useState("preview");
  const [password, setPassword] = useState("");
  const [includeProduction, setIncludeProduction] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get<ProtectionStatus>(
        `/deployments/project/${projectId}/protection`,
      );
      setStatus(res.data);
      if (res.data.username) setUsername(res.data.username);
      setIncludeProduction(Boolean(res.data.includeProduction));
      setLoadError("");
    } catch (err) {
      setLoadError(
        getApiErrorMessage(err, "Deployment protection status could not be loaded."),
      );
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (enabled: boolean) => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await api.put<ProtectionStatus>(
        `/deployments/project/${projectId}/protection`,
        {
          enabled,
          username: username.trim() || "preview",
          ...(password ? { password } : {}),
          includeProduction,
        },
      );
      setStatus(res.data);
      setPassword("");
      setFeedback({
        ok: !res.data.syncError,
        text: res.data.syncError
          ? res.data.syncError
          : !enabled
            ? "Deployment protection is off. Preview URLs are public again."
            : `Deployment protection is on. ${res.data.enforcedHosts.length > 0 ? `Gated now: ${res.data.enforcedHosts.join(", ")}.` : "It will gate preview URLs as they deploy."}`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        text: getApiErrorMessage(err, "Could not update deployment protection."),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
            <Lock className="w-4 h-4 text-[#10B981]" />
            <span>Deployment Protection</span>
            {status && (
              <span
                className={`px-2 py-0.5 rounded text-xs font-mono border ${
                  status.enabled
                    ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                    : "border-[var(--border-hairline)] text-[var(--text-muted)]"
                }`}
              >
                {status.enabled ? "ON" : "OFF"}
              </span>
            )}
          </h3>
          <p className="text-xs text-[var(--text-muted)] mt-1 max-w-2xl">
            Password-gate preview URLs (PR and branch previews) so only people
            you share the password with can open them. Enforced by HTTP Basic
            Auth at the Semay proxy, before traffic reaches your app. Custom
            domains are not covered. The password is stored only as a hash and
            is never shown back.
          </p>
        </div>
        {status?.enabled ? (
          <ShieldCheck className="w-5 h-5 text-[#10B981] shrink-0" aria-hidden />
        ) : (
          <ShieldOff className="w-5 h-5 text-[var(--text-muted)] shrink-0" aria-hidden />
        )}
      </div>

      {loadError && (
        <p className="text-xs text-rose-400" role="alert">
          {loadError}
        </p>
      )}

      {status?.enabled && (
        <p className="text-xs text-[var(--text-muted)]">
          Username <span className="font-mono text-[var(--text-primary)]">{status.username}</span>
          {status.includeProduction
            ? " · also gating the Semay production subdomain"
            : " · previews only"}
          {status.updatedAt
            ? ` · last changed ${new Date(status.updatedAt).toLocaleString()}`
            : ""}
          . Enter a new password below to rotate it.
        </p>
      )}

      {canMutate && (
        <div className="flex flex-col lg:flex-row lg:items-end gap-3">
          <div className="space-y-1">
            <label
              htmlFor="protection-username"
              className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]"
            >
              Username
            </label>
            <input
              id="protection-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="off"
              className="h-10 w-full lg:w-44 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="protection-password"
              className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]"
            >
              {status?.enabled ? "New password (rotate)" : "Password"}
            </label>
            <input
              id="protection-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              placeholder={status?.enabled ? "Leave empty to keep current" : "At least 8 characters"}
              className="h-10 w-full lg:w-64 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
            />
          </div>
          <label className="inline-flex items-center gap-2 h-10 text-xs text-[var(--text-muted)] cursor-pointer">
            <input
              type="checkbox"
              checked={includeProduction}
              onChange={(e) => setIncludeProduction(e.target.checked)}
              className="accent-[#10B981]"
            />
            Also gate production subdomain
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={saving || (!status?.enabled && password.length < 8)}
              onClick={() => void save(true)}
              className="h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {saving ? "Saving..." : status?.enabled ? "Save changes" : "Enable protection"}
            </button>
            {status?.enabled && (
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  if (window.confirm("Turn off deployment protection? Preview URLs become public to anyone with the link.")) {
                    void save(false);
                  }
                }}
                className="h-10 px-4 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Turn off
              </button>
            )}
          </div>
        </div>
      )}
      {!canMutate && (
        <p className="text-xs text-[var(--text-muted)]">
          Viewers can see whether protection is on; owners and developers can change it.
        </p>
      )}
      {feedback && (
        <p
          className={`text-xs ${feedback.ok ? "text-[#10B981]" : "text-amber-400"}`}
          role="status"
        >
          {feedback.text}
        </p>
      )}
    </div>
  );
}
