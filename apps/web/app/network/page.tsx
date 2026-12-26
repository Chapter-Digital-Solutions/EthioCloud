"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  Image as ImageIcon,
  Network,
  RefreshCw,
  Trash2,
  Wand2,
} from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { useOrgRole } from "../../hooks/useOrgRole";

interface LinkRow {
  id: string;
  projectName: string;
  staticIp: string;
  vpcPeerId?: string | null;
  updatedAt?: string;
}

interface MediaRule {
  id: string;
  hostname: string;
  formats: string[];
  maxWidth: number;
}

interface OptimizeResult {
  rule: { id: string; hostname: string; format: string; maxWidth: number };
  imageUrl: string;
  format: string;
  mime: string;
  originalBytes: number;
  optimizedBytes: number;
  savedPercent: number;
  originalWidth: number | null;
  originalHeight: number | null;
  width: number;
  height: number;
  durationMs: number;
  cachedFile: string;
  dataUrl: string | null;
}

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export default function PrivateLinkAndMediaPage() {
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>(
    [],
  );
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [mediaDomains, setMediaDomains] = useState<MediaRule[]>([]);
  const [outboundIp, setOutboundIp] = useState<string | null>(null);
  const [projectId, setProjectId] = useState("");
  const [vpcPeerId, setVpcPeerId] = useState("");
  const [hostname, setHostname] = useState("");
  const [maxWidth, setMaxWidth] = useState("1920");

  const [savingLink, setSavingLink] = useState(false);
  const [addingDomain, setAddingDomain] = useState(false);
  const [testingDomain, setTestingDomain] = useState(false);
  const [selectedRuleId, setSelectedRuleId] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [optimizing, setOptimizing] = useState(false);
  const [result, setResult] = useState<OptimizeResult | null>(null);

  const [error, setError] = useState("");
  const [optimizeError, setOptimizeError] = useState("");

  const load = useCallback(async () => {
    try {
      setError("");
      const res = await api.get("/platform/network-media");
      const list = res.data?.projects || [];
      const rules: MediaRule[] = res.data?.mediaDomains || [];
      setProjects(list);
      setLinks(res.data?.links || []);
      setMediaDomains(rules);
      setOutboundIp(res.data?.outboundIp || null);
      if (list.length > 0) setProjectId((p) => p || list[0].id);
      setSelectedRuleId((cur) =>
        cur && rules.some((r) => r.id === cur) ? cur : rules[0]?.id || "",
      );
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load network & media config."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const saveLink = async (e: FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    setError("");
    setSavingLink(true);
    try {
      await api.post("/platform/network-media/private-link", {
        projectId,
        vpcPeerId: vpcPeerId.trim() || undefined,
      });
      setVpcPeerId("");
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to save private link."));
    } finally {
      setSavingLink(false);
    }
  };

  const addDomain = async (e: FormEvent) => {
    e.preventDefault();
    if (!hostname.trim()) return;
    setError("");
    setAddingDomain(true);
    try {
      const width = Number(maxWidth);
      await api.post("/platform/network-media/media-domain", {
        hostname: hostname.trim(),
        maxWidth: Number.isFinite(width) && width >= 64 ? width : 1920,
      });
      setHostname("");
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to add media domain."));
    } finally {
      setAddingDomain(false);
    }
  };

  const removeMedia = async (id: string) => {
    setError("");
    try {
      await api.delete(`/platform/network-media/media-domain/${id}`);
      if (selectedRuleId === id) setResult(null);
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to remove media domain."));
    }
  };

  const runOptimize = async () => {
    if (!selectedRuleId) {
      setOptimizeError("Allow a domain first.");
      return;
    }
    if (!imageUrl.trim()) {
      setOptimizeError("Paste an image URL first.");
      return;
    }
    setOptimizeError("");
    setOptimizing(true);
    setResult(null);
    try {
      const res = await api.post(
        `/platform/network-media/media-domain/${selectedRuleId}/optimize`,
        { imageUrl: imageUrl.trim() },
      );
      setResult(res.data);
    } catch (err: unknown) {
      setOptimizeError(
        getApiErrorMessage(err, "The image could not be optimized."),
      );
    } finally {
      setOptimizing(false);
    }
  };

  return (
    <ConsoleShell breadcrumb="Private Link & Media">
      <PageContainer>
        <PageHeader
          title="Private Link & Media Optimizer"
          description="Save the real outbound IP of this server for each project, and let the optimizer take and convert images from allowed domains (WebP/AVIF)."
          action={
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md semay-btn-secondary text-xs font-medium"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Recheck IP</span>
            </button>
          }
        />

        {error && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Network className="w-4 h-4 text-[#0EA5E9]" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Private Link (Static Outbound IPs)
              </h2>
            </div>

            <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">
                Outbound IP of this server right now
              </span>
              <code className="font-mono text-sky-400">
                {outboundIp || "could not detect"}
              </code>
            </div>

            <form onSubmit={saveLink} className="space-y-2.5">
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
              >
                {projects.length === 0 && (
                  <option value="">No projects yet</option>
                )}
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={vpcPeerId}
                  onChange={(e) => setVpcPeerId(e.target.value)}
                  placeholder="Optional VPC Peer ID (vpc-0a1b2c)"
                  className="flex-1 h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                />
                <button
                  type="submit"
                  disabled={savingLink || !projectId}
                  className="h-9 px-3.5 rounded semay-btn-primary text-xs font-semibold disabled:opacity-50"
                >
                  {savingLink ? "Detecting..." : "Assign Static IP"}
                </button>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Assigning asks a public IP service for this server&apos;s real
                outbound IP and saves it. The VPC peer ID is only saved as a
                label. A real private link between two networks needs a cloud
                account.
              </p>
            </form>

            <div className="space-y-2 text-xs">
              {links.length === 0 && (
                <p className="text-[var(--text-muted)]">
                  No static IP assigned yet.
                </p>
              )}
              {links.map((l) => {
                const matches = Boolean(outboundIp) && outboundIp === l.staticIp;
                return (
                  <div
                    key={l.id}
                    className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="font-medium text-[var(--text-primary)]">
                      {l.projectName}
                    </span>
                    <div className="flex items-center gap-2">
                      <code className="font-mono text-emerald-400">
                        {l.staticIp}
                        {l.vpcPeerId ? ` · ${l.vpcPeerId}` : ""}
                      </code>
                      {outboundIp && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            matches
                              ? "bg-emerald-500/15 text-emerald-400"
                              : "bg-amber-500/15 text-amber-400"
                          }`}
                        >
                          {matches ? "Current" : "Changed"}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-violet-400" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Media Optimizer (Remote Domains)
              </h2>
            </div>
            <form onSubmit={addDomain} className="flex flex-wrap gap-2">
              <input
                type="text"
                required
                value={hostname}
                onChange={(e) => setHostname(e.target.value)}
                placeholder="cdn.myshop.com"
                className="flex-1 min-w-[160px] h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
              />
              <input
                type="number"
                min={64}
                max={8192}
                value={maxWidth}
                onChange={(e) => setMaxWidth(e.target.value)}
                title="Largest width in pixels"
                className="w-24 h-9 px-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
              />
              <button
                type="submit"
                disabled={addingDomain}
                className="h-9 px-3.5 rounded semay-btn-primary text-xs font-semibold disabled:opacity-50"
              >
                {addingDomain ? "Adding..." : "Allow Domain"}
              </button>
            </form>
            <div className="space-y-2 text-xs">
              {mediaDomains.length === 0 && (
                <p className="text-[var(--text-muted)]">
                  No domain allowed yet. Add a domain to let the optimizer read
                  its images.
                </p>
              )}
              {mediaDomains.map((m) => (
                <div
                  key={m.id}
                  className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 flex items-center justify-between gap-2"
                >
                  <div>
                    <p className="font-mono text-[var(--text-primary)]">
                      {m.hostname}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Formats: {m.formats.join(", ")} · Max {m.maxWidth}px
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void removeMedia(m.id)}
                    className="text-red-400"
                    title="Remove domain"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            {mediaDomains.length > 0 && (
              <div className="space-y-2.5 border-t border-[var(--border-hairline)] pt-4">
                <div className="flex items-center gap-2">
                  <Wand2 className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    Try the optimizer
                  </h3>
                </div>
                <select
                  value={selectedRuleId}
                  onChange={(e) => setSelectedRuleId(e.target.value)}
                  className="w-full h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                >
                  {mediaDomains.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.hostname} — {m.formats[0] || "webp"}, max {m.maxWidth}px
                    </option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    placeholder="https://cdn.myshop.com/photo.jpg"
                    className="flex-1 h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                  />
                  <button
                    type="button"
                    onClick={() => void runOptimize()}
                    disabled={optimizing}
                    className="h-9 px-3.5 rounded semay-btn-primary text-xs font-semibold disabled:opacity-50"
                  >
                    {optimizing ? "Working..." : "Optimize image"}
                  </button>
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  The server downloads the real image, resizes it to the rule
                  width and converts it. Images from other domains are
                  rejected.
                </p>
                {optimizeError && (
                  <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
                    {optimizeError}
                  </div>
                )}
                {result && (
                  <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 space-y-2 text-xs">
                    <p className="text-[var(--text-primary)]">
                      <span className="font-semibold">
                        {formatBytes(result.originalBytes)}
                      </span>{" "}
                      →{" "}
                      <span className="font-semibold text-emerald-400">
                        {formatBytes(result.optimizedBytes)}
                      </span>{" "}
                      ({result.savedPercent >= 0 ? "saved" : "grew"}{" "}
                      {Math.abs(result.savedPercent)}%)
                    </p>
                    <p className="font-mono text-[11px] text-[var(--text-muted)]">
                      {result.format.toUpperCase()} ·{" "}
                      {result.originalWidth && result.originalHeight
                        ? `${result.originalWidth}×${result.originalHeight}`
                        : "?"}{" "}
                      → {result.width}×{result.height} · {result.durationMs}ms ·
                      cached as {result.cachedFile}
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <p className="text-[10px] text-[var(--text-muted)]">
                          Original
                        </p>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={result.imageUrl}
                          alt="Original"
                          referrerPolicy="no-referrer"
                          className="w-full h-28 object-contain rounded border border-[var(--border-hairline)] bg-black/20"
                        />
                      </div>
                      <div className="space-y-1">
                        <p className="text-[10px] text-[var(--text-muted)]">
                          Optimized ({result.format.toUpperCase()})
                        </p>
                        {result.dataUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={result.dataUrl}
                            alt="Optimized"
                            className="w-full h-28 object-contain rounded border border-[var(--border-hairline)] bg-black/20"
                          />
                        ) : (
                          <p className="text-[11px] text-[var(--text-muted)]">
                            Saved to the server cache.
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </PageContainer>
    </ConsoleShell>
  );
}
