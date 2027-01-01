"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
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
import Link from "next/link";
import { useOrgRole } from "../../hooks/useOrgRole";
import { copyTextWithFallback, COPY_FAILED_MESSAGE } from "../../components/console/clipboard";

interface LinkRow {
  id: string;
  projectName: string;
  staticIp: string;
  webhookUrl?: string | null;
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
  signedUrl?: { signedPath: string; expiresAt: string; ttlHours: number } | null;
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
  const [webhookUrl, setWebhookUrl] = useState("");
  const [hostname, setHostname] = useState("");
  const [maxWidth, setMaxWidth] = useState("1920");

  const [savingLink, setSavingLink] = useState(false);
  const [addingDomain, setAddingDomain] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [selectedRuleId, setSelectedRuleId] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [optimizeFormat, setOptimizeFormat] = useState("webp");
  const [optimizing, setOptimizing] = useState(false);
  const [result, setResult] = useState<OptimizeResult | null>(null);
  const [signedSamples, setSignedSamples] = useState<Record<string, string>>({});

  const [error, setError] = useState("");
  const [optimizeError, setOptimizeError] = useState("");
  const [search, setSearch] = useState("");
  const { role } = useOrgRole();
  const canEdit = role === 'OWNER' || role === 'DEVELOPER';

  const load = useCallback(async () => {
    setLoading(true);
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
    } finally {
      setLoading(false);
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
        webhookUrl: webhookUrl.trim() || undefined,
      });
      setWebhookUrl("");
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Could not save the outbound IP watch. Try again."));
    } finally {
      setSavingLink(false);
    }
  };

  const clearWebhook = async (link: LinkRow) => {
    setError("");
    try {
      const project = projects.find((p) => p.name === link.projectName);
      if (!project) {
        setError("Project not found for this tracked IP.");
        return;
      }
      await api.post("/platform/network-media/private-link", {
        projectId: project.id,
        webhookUrl: "",
      });
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to clear the webhook."));
    }
  };

  const deleteLink = async (id: string, name: string) => {
    if (!window.confirm(`Stop watching the outbound IP for ${name}?`)) return;
    setDeletingId(id);
    setError("");
    try {
      await api.delete(`/platform/network-media/private-link/${id}`);
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Could not stop watching that IP. Try again."));
    } finally {
      setDeletingId(null);
    }
  };

  const copyText = async (key: string, text: string) => {
    if (await copyTextWithFallback(text)) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } else {
      setError(COPY_FAILED_MESSAGE);
    }
  };

  const addDomain = async (e: FormEvent) => {
    e.preventDefault();
    if (!hostname.trim()) return;
    setError("");
    setAddingDomain(true);
    try {
      const width = Number(maxWidth);
      if (!Number.isFinite(width) || width < 64 || width > 8192) {
        setError("Max width must be between 64 and 8192 pixels.");
        return;
      }
      await api.post("/platform/network-media/media-domain", {
        hostname: hostname.trim(),
        maxWidth: width,
      });
      setHostname("");
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to add media domain."));
    } finally {
      setAddingDomain(false);
    }
  };

  const removeMedia = async (id: string, hostname: string) => {
    if (!window.confirm(`Remove ${hostname} from the media optimizer allowlist? Its sample URLs will stop working.`)) return;
    setDeletingId(id);
    setError("");
    try {
      await api.delete(`/platform/network-media/media-domain/${id}`);
      if (selectedRuleId === id) setResult(null);
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to remove media domain."));
    } finally {
      setDeletingId(null);
    }
  };

  const fetchSignedSample = async (rule: MediaRule) => {
    setError("");
    try {
      const res = await api.get(
        `/platform/network-media/media-domain/${rule.id}/signed-url`,
        {
          params: {
            url: `https://${rule.hostname}/image.jpg`,
            w: 800,
            fmt: "webp",
          },
        },
      );
      const origin =
        typeof window !== "undefined" ? window.location.origin : "";
      setSignedSamples((prev) => ({
        ...prev,
        [rule.id]: `${origin}/api/v1${res.data.signedPath}`,
      }));
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to generate a signed URL."));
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
        { imageUrl: imageUrl.trim(), format: optimizeFormat },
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

  const visibleLinks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return links.filter(
      (l) =>
        !q ||
        `${l.projectName} ${l.staticIp} ${l.webhookUrl || ""}`
          .toLowerCase()
          .includes(q),
    );
  }, [links, search]);
  const visibleDomains = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mediaDomains.filter(
      (m) => !q || m.hostname.toLowerCase().includes(q),
    );
  }, [mediaDomains, search]);

  return (
    <ConsoleShell breadcrumb="Outbound IP & images">
      <PageContainer>
        <PageHeader
          title="Outbound IP & image optimizer"
          description="Two tools: (1) see the IP address your apps appear to send from — give this address to outside services that ask you to allow it; (2) shrink images from websites you allow. First step: pick a project below to start watching its IP address."
          action={
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 min-h-10 disabled:opacity-50 cursor-pointer px-3 rounded-md semay-btn-secondary text-xs font-medium"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>{loading ? "Checking…" : "Recheck IP"}</span>
            </button>
          }
        />

        {error && (
          <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex flex-wrap items-center gap-2">
            <span>{error}</span>
            <button type="button" onClick={() => void load()} className="underline font-semibold cursor-pointer min-h-10 px-2">Retry</button>
          </div>
        )}
        {loading && <p className="text-xs text-[var(--text-muted)]" role="status">Loading network &amp; media config…</p>}
        {!canEdit && (
          <p className="text-xs text-[var(--text-muted)]">
            Read-only viewer: tracked IPs and media domains are visible, changing them needs an Owner or Developer.
          </p>
        )}
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search projects, IP addresses or image websites…"
          aria-label="Search network records"
          className="h-9 w-full max-w-md rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)]"
        />
        {!loading && projects.length === 0 && (
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-sm text-[var(--text-muted)] flex flex-wrap items-center gap-3">
            <span>No projects yet. Create a project first — each project gets its own IP watch here.</span>
            {canEdit && <Link href="/new" className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold">New project</Link>}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Network className="w-4 h-4 text-[#10B981]" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Outbound IP address (shared by this server — give this to services that ask)
              </h2>
            </div>

            <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">
                The IP address your apps send from right now (shared by all projects on this server — it is not yours alone)
              </span>
              <code className="font-mono text-sky-400">
                {loading ? "checking…" : outboundIp || "could not detect"}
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
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                disabled={!canEdit}
                placeholder="Send me a message at this web address if it changes (optional)"
                className="w-full h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={savingLink || !projectId || !canEdit}
                className="min-h-10 px-3.5 rounded semay-btn-primary text-xs font-semibold disabled:opacity-50"
              >
                {savingLink ? "Detecting..." : "Watch this project's IP"}
              </button>
              <p className="text-xs text-[var(--text-muted)]">
                This is the shared outbound IP of the Semay server — it is{" "}
                <strong>not</strong> a static or per-project IP, and it can
                change. Whitelist it on external firewalls/databases, and add
                a webhook to be notified (HMAC-signed POST, header{" "}
                <span className="font-mono">x-semay-signature</span>) when it
                changes. Semay re-checks hourly. Leave the webhook blank to
                keep the current one; clear it from the tracked record below.
              </p>
            </form>

            <div className="space-y-2 text-xs">
              {visibleLinks.length === 0 && (
                <p className="text-[var(--text-muted)]">
                  {error && links.length === 0
                    ? "Tracked IPs unavailable — use Retry above."
                    : links.length > 0
                      ? "No tracked projects match your search."
                      : "No project is being watched yet. Pick a project above to start."}
                </p>
              )}
              {visibleLinks.map((l) => {
                const matches = Boolean(outboundIp) && outboundIp === l.staticIp;
                return (
                  <div
                    key={l.id}
                    className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-[var(--text-primary)]">
                        {l.projectName}
                      </span>
                      {outboundIp && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-xs font-semibold ${
                            matches
                              ? "bg-emerald-500/15 text-emerald-400"
                              : "bg-amber-500/15 text-amber-400"
                          }`}
                        >
                          {matches ? "Current" : "Changed"}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-[var(--text-muted)]">
                        Watched outbound IP:
                      </span>
                      <code className="font-mono text-emerald-400">
                        {l.staticIp}
                      </code>
                      <button
                        type="button"
                        onClick={() => void copyText(`ip-${l.id}`, l.staticIp)}
                        title="Copy IP"
                        className="text-sky-400 min-h-10 px-1 font-semibold cursor-pointer"
                      >
                        {copiedKey === `ip-${l.id}` ? "Copied" : "Copy IP"}
                      </button>
                    </div>
                    {l.webhookUrl && (
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-[var(--text-muted)]">
                          Alert webhook (signed):
                        </span>
                        <span className="text-[var(--text-muted)] truncate max-w-[260px]">
                          {l.webhookUrl}
                        </span>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => void clearWebhook(l)}
                            className="text-amber-400 min-h-10 px-1 font-semibold cursor-pointer"
                          >
                            Clear webhook
                          </button>
                        )}
                      </div>
                    )}
                    {canEdit && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => void deleteLink(l.id, l.projectName)}
                          disabled={deletingId === l.id}
                          className="text-red-400 text-xs min-h-10 px-2 cursor-pointer disabled:opacity-50"
                          title="Delete record"
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-violet-400" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Image optimizer — websites you allow
              </h2>
            </div>
            <form onSubmit={addDomain} className="flex flex-wrap gap-2">
              <input
                type="text"
                required
                value={hostname}
                onChange={(e) => setHostname(e.target.value)}
                placeholder="cdn.myshop.com"
                aria-label="Website address for images"
                disabled={!canEdit}
                className="flex-1 min-w-[160px] h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
              />
              <input
                type="number"
                min={64}
                max={8192}
                value={maxWidth}
                onChange={(e) => setMaxWidth(e.target.value)}
                title="Largest width in pixels"
                aria-label="Largest width in pixels"
                disabled={!canEdit}
                className="w-24 h-9 px-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
              />
              <button
                type="submit"
                disabled={addingDomain || !canEdit}
                className="min-h-10 px-3.5 rounded semay-btn-primary text-xs font-semibold disabled:opacity-50"
              >
                {addingDomain ? "Adding..." : "Allow Domain"}
              </button>
            </form>
            <div className="space-y-2 text-xs">
              {visibleDomains.length === 0 && (
                <p className="text-[var(--text-muted)]">
                  {error && mediaDomains.length === 0
                    ? "Media domains unavailable — use Retry above."
                    : mediaDomains.length > 0
                      ? "No media domains match your search."
                      : "No website allowed yet. Add one above so Semay may shrink its images."}
                </p>
              )}
              {visibleDomains.map((m) => {
                const sample = signedSamples[m.id] || "";
                return (
                  <div
                    key={m.id}
                    className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="font-mono text-[var(--text-primary)]">
                          {m.hostname}
                        </p>
                        <p className="text-xs text-[var(--text-muted)]">
                          Max {m.maxWidth}px · {m.formats.join(", ")}
                        </p>
                      </div>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => void removeMedia(m.id, m.hostname)}
                          disabled={deletingId === m.id}
                          aria-label={`Remove ${m.hostname}`}
                          className="text-red-400 min-w-10 min-h-10 inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
                          title="Remove domain"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-[var(--text-muted)]">
                        Signed delivery URL (expires in 24h):
                      </span>
                      {sample ? (
                        <>
                          <code className="font-mono text-sky-400 truncate max-w-[260px]">
                            {sample}
                          </code>
                          <button
                            type="button"
                            onClick={() => void copyText(`sample-${m.id}`, sample)}
                            className="text-sky-400 min-h-10 px-1 font-semibold cursor-pointer"
                          >
                            {copiedKey === `sample-${m.id}` ? "Copied" : "Copy"}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void fetchSignedSample(m)}
                          className="text-sky-400 min-h-10 px-1 font-semibold cursor-pointer"
                        >
                          Generate signed sample URL
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-[var(--text-muted)]">
                      Public delivery requires this HMAC-signed, expiring URL
                      — unsigned image-proxy URLs do not work. Generate a
                      fresh one before it expires.
                    </p>
                  </div>
                );
              })}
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
                  <select
                    value={optimizeFormat}
                    onChange={(e) => setOptimizeFormat(e.target.value)}
                    className="h-9 px-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                  >
                    <option value="webp">WebP</option>
                    <option value="avif">AVIF</option>
                  </select>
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
                    disabled={optimizing || !canEdit}
                    title={canEdit ? undefined : "Read-only viewers cannot run the optimizer"}
                    className="min-h-10 px-3.5 rounded semay-btn-primary text-xs font-semibold disabled:opacity-50"
                  >
                    {optimizing ? "Working..." : "Optimize image"}
                  </button>
                </div>
                <p className="text-xs text-[var(--text-muted)]">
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
                    <p className="font-mono text-xs text-[var(--text-muted)]">
                      {result.format.toUpperCase()} ·{" "}
                      {result.originalWidth && result.originalHeight
                        ? `${result.originalWidth}×${result.originalHeight}`
                        : "?"}{" "}
                      → {result.width}×{result.height} · {result.durationMs}ms ·
                      cached as {result.cachedFile}
                    </p>
                    {result.signedUrl && (
                      <p className="text-xs text-[var(--text-muted)] break-all">
                        Signed delivery URL (expires{" "}
                        {new Date(result.signedUrl.expiresAt).toLocaleString()}
                        ):{" "}
                        <code className="font-mono text-sky-400">
                          {typeof window !== "undefined"
                            ? window.location.origin
                            : ""}
                          /api/v1{result.signedUrl.signedPath}
                        </code>
                      </p>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <p className="text-xs text-[var(--text-muted)]">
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
                        <p className="text-xs text-[var(--text-muted)]">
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
                          <p className="text-xs text-[var(--text-muted)]">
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
