"use client";

import { useState, FormEvent } from "react";
import { Bell, GitBranch, ExternalLink, Unlink } from "lucide-react";
import { api, getApiErrorMessage } from "../../lib/api";
import type { SettingsOrg, SettingsProfile } from "./SettingsGeneralTab";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "/api/v1";

const WEBHOOK_EVENT_OPTIONS = [
  { id: "deployment.failed", label: "A deploy fails" },
  { id: "deployment.ready", label: "A deploy is live" },
  { id: "domain.verified", label: "A domain is verified" },
] as const;

export function SettingsIntegrationsTab({
  profile,
  activeOrg,
  onRefresh,
}: {
  profile: SettingsProfile;
  activeOrg: SettingsOrg | null;
  onRefresh: () => Promise<void>;
}) {
  const githubConnected = profile.linkedProviders.includes("GITHUB");
  const [disconnecting, setDisconnecting] = useState(false);

  const [webhookUrl, setWebhookUrl] = useState(activeOrg?.webhookUrl || "");
  const [webhookEvents, setWebhookEvents] = useState<string[]>(
    activeOrg?.webhookEvents || ["deployment.failed", "deployment.ready"],
  );
  const [savingWebhook, setSavingWebhook] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const isOwner = activeOrg?.role === "OWNER";

  const handleDisconnectGitHub = async () => {
    if (disconnecting) return;
    if (
      !window.confirm(
        "Disconnect GitHub? Semay will lose access to your GitHub account — you cannot sign in with GitHub or pick repositories until you reconnect.",
      )
    ) {
      return;
    }
    setDisconnecting(true);
    setErr("");
    setMsg("");
    try {
      await api.delete("/auth/oauth/GITHUB");
      setMsg("GitHub disconnected. Semay no longer has access to your GitHub account.");
      await onRefresh();
    } catch (e: any) {
      setErr(getApiErrorMessage(e, "Failed to disconnect GitHub."));
    } finally {
      setDisconnecting(false);
    }
  };

  const toggleEvent = (eventId: string) => {
    setWebhookEvents((prev) =>
      prev.includes(eventId)
        ? prev.filter((e) => e !== eventId)
        : [...prev, eventId],
    );
  };

  const handleSaveWebhook = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeOrg) return;
    const url = webhookUrl.trim();
    if (url) {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        setErr("Webhook URL is not a valid URL.");
        return;
      }
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        setErr("Webhook URL must start with https:// (or http://).");
        return;
      }
      if (webhookEvents.length === 0) {
        setErr(
          "Pick at least one trigger event — with none selected the server would send every event.",
        );
        return;
      }
    }
    setSavingWebhook(true);
    setMsg("");
    setErr("");
    try {
      await api.patch(`/organizations/${activeOrg.id}`, {
        webhookUrl: url || null,
        webhookEvents,
      });
      setMsg(
        url
          ? "Saved. Semay will send messages to that address."
          : "Webhook removed — Semay will not send messages anywhere.",
      );
      await onRefresh();
    } catch (e: any) {
      setErr(getApiErrorMessage(e, "Failed to save webhook settings."));
    } finally {
      setSavingWebhook(false);
    }
  };

  return (
    <div className="space-y-6">
      {err && <p role="alert" className="text-xs text-red-400">{err}</p>}
      {msg && <p className="text-xs text-emerald-400">{msg}</p>}

      {/* GitHub Connection Card */}
      <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-[#10B981]" />
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              {"GitHub"}
            </h2>
          </div>
          <span
            className={`px-2.5 py-0.5 rounded-full text-xs font-medium border ${
              githubConnected
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                : "border-[var(--border-hairline)] text-[var(--text-muted)]"
            }`}
          >
            {githubConnected
              ? "Connected"
              : "Not connected"}
          </span>
        </div>

        <p className="text-xs text-[var(--text-secondary)]">
          Connect GitHub so Semay can see your repositories and deploy when
          you push code.
          {githubConnected &&
            " Reconnect if you removed Semay's access on GitHub and deploys stopped."}
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`${API_URL}/auth/github?mode=link&next=${encodeURIComponent("/settings?tab=integrations")}`}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>
              {githubConnected ? "Reconnect GitHub" : "Connect GitHub"}
            </span>
          </a>

          {githubConnected &&
            (() => {
              const onlyMethod =
                !profile.hasPassword && profile.linkedProviders.length <= 1;
              return (
                <>
                  <button
                    type="button"
                    disabled={disconnecting || onlyMethod}
                    title={
                      onlyMethod
                        ? "GitHub is your only way to sign in. Set a password in the Security tab first."
                        : undefined
                    }
                    onClick={handleDisconnectGitHub}
                    className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-red-500/40 text-xs font-medium text-red-400 hover:bg-red-500/10 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    <span>{disconnecting ? "Disconnecting…" : "Disconnect GitHub"}</span>
                  </button>
                  {onlyMethod && (
                    <span className="text-xs text-[var(--text-muted)]">
                      GitHub is your only way to sign in — set a password in the Security tab before disconnecting.
                    </span>
                  )}
                </>
              );
            })()}
        </div>
      </section>

      {/* Webhooks & Notifications */}
      {activeOrg && (
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#10B981]" />
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              {"Messages to Slack, Discord, or your server"}
            </h2>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            Semay can send a message to a Slack or Discord channel (or your
            own server) when a deploy finishes or a domain is verified. Paste
            the webhook address from Slack/Discord below.
          </p>

          <form onSubmit={handleSaveWebhook} className="space-y-4 max-w-xl">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Webhook address
              </label>
              <input
                type="url"
                disabled={!isOwner}
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                maxLength={2048}
                placeholder="https://hooks.slack.com/services/… (leave empty for no messages)"
                className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] disabled:opacity-60"
              />
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-[var(--text-secondary)]">
                Send a message when
              </p>
              <div className="flex flex-wrap gap-3">
                {WEBHOOK_EVENT_OPTIONS.map((ev) => (
                  <label
                    key={ev.id}
                    className="inline-flex items-center gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--text-primary)] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      disabled={!isOwner}
                      checked={webhookEvents.includes(ev.id)}
                      onChange={() => toggleEvent(ev.id)}
                    />
                    <span>{ev.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {!isOwner && (
              <p className="text-[12px] text-[var(--text-muted)]">
                Only the workspace Owner can see or change this address, so it
                is hidden from you. Ask the Owner if messages should go somewhere else.
              </p>
            )}
            {isOwner && (
              <button
                type="submit"
                disabled={savingWebhook}
                className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
              >
                {savingWebhook
                  ? "Saving…"
                  : webhookUrl.trim()
                    ? "Save message settings"
                    : "Turn off messages"}
              </button>
            )}
          </form>
        </section>
      )}
    </div>
  );
}
