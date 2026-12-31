"use client";

import { useCallback, useEffect, useState } from "react";
import { ShieldAlert, Plus, Trash2, CheckCircle2 } from "lucide-react";
import { api, getApiErrorMessage } from "../../lib/api";
import { isValidIpOrCidr } from "../dashboard/shared";

interface FirewallConfig {
  enabled: boolean;
  ddosProtection: boolean;
  blockBots: boolean;
  blockedIps: string[];
  rateLimitRpm: number;
  rateLimitPath: string;
  proxySynced?: boolean | null;
  enforcement?: {
    // null = edge state could not be read; never assume rules are live.
    blockedIps: boolean | null;
    blockBots: boolean | null;
    rateLimitRpm: boolean;
    ddosProtection: boolean;
  };
}

export function ProjectFirewallTab({
  projectId,
  canMutate,
}: {
  projectId: string;
  canMutate: boolean;
}) {
  const [config, setConfig] = useState<FirewallConfig | null>(null);
  const [newIp, setNewIp] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [errMsg, setErrMsg] = useState("");
  const [loadError, setLoadError] = useState("");
  const [dirty, setDirty] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<FirewallConfig>(`/projects/${projectId}/firewall`);
      setConfig(res.data);
      setLoadError("");
      setDirty(false);
    } catch (err) {
      setLoadError(getApiErrorMessage(err, "Could not load firewall configuration."));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const saveConfig = async (next: FirewallConfig) => {
    if (!Number.isFinite(next.rateLimitRpm) || next.rateLimitRpm < 10 || next.rateLimitRpm > 10000) {
      setErrMsg("Rate limit must be between 10 and 10,000 requests per minute.");
      return;
    }
    if (!next.rateLimitPath.trim().startsWith("/")) {
      setErrMsg("Rate-limit route pattern must start with / (for example /api/*).");
      return;
    }
    setSaving(true);
    setMsg("");
    setErrMsg("");
    try {
      const res = await api.put<FirewallConfig>(`/projects/${projectId}/firewall`, {
        enabled: next.enabled,
        ddosProtection: next.ddosProtection,
        blockBots: next.blockBots,
        blockedIps: next.blockedIps,
        rateLimitRpm: Number(next.rateLimitRpm),
        rateLimitPath: next.rateLimitPath,
      });
      setConfig(res.data);
      setDirty(false);
      if (res.data.proxySynced) {
        setMsg(
          next.enabled
            ? "Saved and synced to the Caddy edge proxy: IP blocklist and scanner shield are enforced on this project's subdomain and verified custom domains. The rate-limit and DDoS settings are stored configuration only — the edge does not enforce them yet."
            : "Saved and synced: firewall enforcement is off, so no IP or scanner rules are applied at the edge. Your saved list is kept for when you re-enable it.",
        );
      } else {
        setErrMsg("Rules saved, but the Caddy edge proxy did not confirm the sync — IP blocking may not be enforced yet. Save again once Caddy is reachable.");
      }
    } catch (err) {
      setErrMsg(getApiErrorMessage(err, "Failed to update firewall."));
    } finally {
      setSaving(false);
    }
  };

  const addBlockedIp = () => {
    if (!config) return;
    const candidate = newIp.trim();
    if (!candidate) {
      setErrMsg("Enter an IP address or CIDR range to block.");
      return;
    }
    if (!isValidIpOrCidr(candidate)) {
      setErrMsg(
        `"${candidate}" is not a valid IPv4/IPv6 address or CIDR range (a /0 range that blocks everyone is not allowed).`,
      );
      return;
    }
    if (config.blockedIps.includes(candidate)) {
      setErrMsg(`${candidate} is already blocked.`);
      return;
    }
    const updated = {
      ...config,
      blockedIps: Array.from(new Set([...config.blockedIps, candidate])),
    };
    setNewIp("");
    saveConfig(updated);
  };

  const removeIp = (ip: string) => {
    if (!config) return;
    saveConfig({
      ...config,
      blockedIps: config.blockedIps.filter((i) => i !== ip),
    });
  };

  if (loading) {
    return (
      <div className="p-6 space-y-3" aria-label="Loading firewall configuration">
        <div className="h-10 rounded bg-[var(--bg-elevated)] animate-pulse" />
        <div className="h-10 rounded bg-[var(--bg-elevated)] animate-pulse" />
      </div>
    );
  }

  if (!config) {
    return (
      <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 p-6 space-y-3">
        <p className="text-sm text-rose-400">{loadError || "Firewall configuration is unavailable."}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Edge Firewall &amp; Rate Limiting
          </h3>
          <p className="text-xs text-[var(--text-muted)]">
            IP blocklist and scanner shield are enforced at the Caddy edge on this project&apos;s subdomain and verified custom domains (preview domains are not covered). Rate-limit and DDoS settings are stored but not yet enforced — they are labelled below.
          </p>
          {config.proxySynced === null && (
            <p className="text-xs text-amber-400 mt-1">
              Could not read the Caddy edge state, so whether saved rules are currently live is unknown. Save again once Caddy is reachable to re-sync.
            </p>
          )}
        </div>
        {canMutate && (
          <button
            type="button"
            disabled={saving || !dirty}
            title={dirty ? undefined : "No unsaved changes"}
            onClick={() => saveConfig(config)}
            className="semay-btn-primary min-h-10 px-4 rounded-md text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {saving ? "Syncing..." : dirty ? "Save & Sync Rules •" : "Save & Sync Rules"}
          </button>
        )}
      </div>

      {msg && (
        <div className="flex items-center gap-2 rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-2.5 text-xs text-[#10B981]">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{msg}</span>
        </div>
      )}
      {errMsg && (
        <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-400">
          {errMsg}
        </div>
      )}

      <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
        {[
          {
            key: "enabled" as const,
            title: "Firewall Enforcement",
            desc: "Master switch for edge IP blocking and the scanner shield on Caddy. When off, saved rules below are kept but not applied.",
            badge: config.enabled
              ? config.proxySynced === null
                ? { label: "Edge state unknown", ok: false }
                : { label: "Enforced at edge", ok: true }
              : { label: "Off — rules not applied", ok: false },
          },
          {
            key: "ddosProtection" as const,
            title: "DDoS Mitigation",
            desc: "Stored configuration only — the edge does not enforce DDoS mitigation yet. Do not rely on this toggle for protection.",
            badge: { label: "Not yet enforced", ok: false },
          },
          {
            key: "blockBots" as const,
            title: "Scanner Shield",
            desc: "Block known vulnerability scanners (Nikto, sqlmap, masscan, etc.) by User-Agent at the edge. Normal API clients, search engines and uptime monitors are not blocked; User-Agent can be spoofed, so this stops scanner noise, not determined attackers.",
            badge:
              config.enforcement?.blockBots === true
                ? { label: "Enforced at edge", ok: true }
                : config.enforcement?.blockBots === null
                  ? { label: "Edge state unknown", ok: false }
                  : config.blockBots && config.enabled
                    ? { label: "Not synced to edge", ok: false }
                    : { label: "Off", ok: false },
          },
        ].map((item) => (
          <div key={item.key} className="p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-[var(--text-primary)]">
                {item.title}{" "}
                <span className={`ml-1 px-1.5 py-0.5 rounded border font-mono text-[11px] ${item.badge.ok ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]" : "border-amber-500/35 bg-amber-500/10 text-amber-400"}`}>
                  {item.badge.label}
                </span>
              </p>
              <p className="text-xs text-[var(--text-muted)]">{item.desc}</p>
            </div>
            <input
              type="checkbox"
              disabled={!canMutate}
              checked={config[item.key]}
              onChange={(e) => { setConfig({ ...config, [item.key]: e.target.checked }); setDirty(true); }}
              className="w-6 h-6 accent-[#10B981] cursor-pointer shrink-0"
            />
          </div>
        ))}
      </div>

      {/* Rate Limiting */}
      <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-[#10B981]" />
          <span className="text-xs font-semibold text-[var(--text-primary)]">
            API Route Rate Limit{" "}
            <span className="ml-1 px-1.5 py-0.5 rounded border font-mono text-[11px] border-amber-500/35 bg-amber-500/10 text-amber-400">
              Not yet enforced
            </span>
          </span>
        </div>
        <p className="text-xs text-amber-400">
          These values are saved with your firewall config, but the edge proxy does not enforce per-path rate limiting yet — traffic is not throttled by this setting.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-[var(--text-muted)] mb-1">
              Route pattern
            </label>
            <input
              type="text"
              disabled={!canMutate}
              value={config.rateLimitPath}
              onChange={(e) => { setConfig({ ...config, rateLimitPath: e.target.value }); setDirty(true); }}
              className="w-full h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-muted)] mb-1">
              Max requests / minute per IP
            </label>
            <input
              type="number"
              min={10}
              max={10000}
              disabled={!canMutate}
              value={config.rateLimitRpm}
              onChange={(e) => {
                setConfig({ ...config, rateLimitRpm: Number(e.target.value) });
                setDirty(true);
              }}
              className="w-full h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-primary)]"
            />
          </div>
        </div>
      </div>

      {/* IP Blocklist */}
      <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--text-primary)]">
            Blocked IP Addresses &amp; CIDRs ({config.blockedIps.length})
          </span>
          {canMutate && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newIp}
                onChange={(e) => setNewIp(e.target.value)}
                placeholder="e.g. 203.0.113.5 or 198.51.100.0/24"
                aria-label="IP address or CIDR to block"
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addBlockedIp(); } }}
                className="min-h-10 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-primary)] w-64"
              />
              <button
                type="button"
                disabled={saving}
                onClick={addBlockedIp}
                className="semay-btn-secondary min-h-10 px-3 rounded disabled:opacity-50 cursor-pointer text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#10B981]" />
                Block IP
              </button>
            </div>
          )}
        </div>
        <p className="px-4 pt-3 text-xs text-[var(--text-muted)]">
          Matching visitors get HTTP 403 at the edge before reaching your app.
          Careful with shared addresses: many mobile users in Ethiopia sit behind carrier NAT, so blocking one shared IP can block many legitimate visitors.
          {config.blockedIps.length > 0 && config.enforcement?.blockedIps === false && config.enabled
            ? " These rules are saved but not confirmed live on the edge — save again to re-sync."
            : ""}
        </p>
        {config.blockedIps.length === 0 ? (
          <p className="p-4 text-xs text-[var(--text-muted)]">
            No blocked IPs configured. Add an IPv4/IPv6 address or CIDR range above.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {config.blockedIps.map((ip) => (
              <div key={ip} className="px-4 py-2.5 flex items-center justify-between text-xs font-mono">
                <span className="text-[var(--text-primary)]">{ip}</span>
                {canMutate && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => removeIp(ip)}
                    className="text-rose-400 hover:text-rose-300 cursor-pointer min-w-10 min-h-10 inline-flex items-center justify-center disabled:opacity-50"
                    aria-label={`Remove ${ip}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
