"use client";

import { useCallback, useEffect, useState } from "react";
import { ShieldAlert, Plus, Trash2, CheckCircle2 } from "lucide-react";
import { api } from "../../lib/api";

interface FirewallConfig {
  enabled: boolean;
  ddosProtection: boolean;
  blockBots: boolean;
  blockedIps: string[];
  rateLimitRpm: number;
  rateLimitPath: string;
  proxySynced?: boolean;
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

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<FirewallConfig>(`/projects/${projectId}/firewall`);
      setConfig(res.data);
    } catch {
      setConfig(null);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const saveConfig = async (next: FirewallConfig) => {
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
      setMsg(
        res.data.proxySynced
          ? "Firewall rules saved and synced to Caddy edge proxy."
          : "Firewall rules saved.",
      );
    } catch (err: any) {
      setErrMsg(err?.response?.data?.message || "Failed to update firewall.");
    } finally {
      setSaving(false);
    }
  };

  const addBlockedIp = () => {
    if (!config || !newIp.trim()) return;
    const updated = {
      ...config,
      blockedIps: Array.from(new Set([...config.blockedIps, newIp.trim()])),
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

  if (loading || !config) {
    return (
      <div className="p-6 text-xs text-[var(--text-muted)]">
        Loading firewall configuration...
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
            Protect this deployment from DDoS floods, abusive bots, blocked IPs, and excessive API traffic.
          </p>
        </div>
        {canMutate && (
          <button
            type="button"
            disabled={saving}
            onClick={() => saveConfig(config)}
            className="semay-btn-primary h-8 px-4 rounded-md text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {saving ? "Syncing..." : "Save & Sync Rules"}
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
            desc: "Enable edge filtering and IP blocklist enforcement on Caddy.",
          },
          {
            key: "ddosProtection" as const,
            title: "DDoS Mitigation",
            desc: "Automatically drop malformed floods and burst traffic spikes.",
          },
          {
            key: "blockBots" as const,
            title: "Abusive Bot Shield",
            desc: "Challenge or block known automated scrapers and vulnerability scanners.",
          },
        ].map((item) => (
          <div key={item.key} className="p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-[var(--text-primary)]">{item.title}</p>
              <p className="text-xs text-[var(--text-muted)]">{item.desc}</p>
            </div>
            <input
              type="checkbox"
              disabled={!canMutate}
              checked={config[item.key]}
              onChange={(e) => setConfig({ ...config, [item.key]: e.target.checked })}
              className="w-4 h-4 accent-[#0EA5E9] cursor-pointer"
            />
          </div>
        ))}
      </div>

      {/* Rate Limiting */}
      <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-[#0EA5E9]" />
          <span className="text-xs font-semibold text-[var(--text-primary)]">
            API Route Rate Limit
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-[11px] text-[var(--text-muted)] mb-1">
              Route pattern
            </label>
            <input
              type="text"
              disabled={!canMutate}
              value={config.rateLimitPath}
              onChange={(e) => setConfig({ ...config, rateLimitPath: e.target.value })}
              className="w-full h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[var(--text-muted)] mb-1">
              Max requests / minute per IP
            </label>
            <input
              type="number"
              min={10}
              max={10000}
              disabled={!canMutate}
              value={config.rateLimitRpm}
              onChange={(e) =>
                setConfig({ ...config, rateLimitRpm: Number(e.target.value) || 120 })
              }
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
                className="h-8 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-primary)] w-64"
              />
              <button
                type="button"
                onClick={addBlockedIp}
                className="semay-btn-secondary h-8 px-3 rounded text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#0EA5E9]" />
                Block IP
              </button>
            </div>
          )}
        </div>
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
                    onClick={() => removeIp(ip)}
                    className="text-rose-400 hover:text-rose-300 cursor-pointer"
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
