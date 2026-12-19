"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import { Image as ImageIcon, Network, Trash2 } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { useOrgRole } from "../../hooks/useOrgRole";

export default function PrivateLinkAndMediaPage() {
  const { canMutate } = useOrgRole();
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [links, setLinks] = useState<Array<{ id: string; projectName: string; staticIp: string; vpcPeerId?: string | null }>>([]);
  const [mediaDomains, setMediaDomains] = useState<Array<{ id: string; hostname: string; formats: string[]; maxWidth: number }>>([]);
  const [projectId, setProjectId] = useState("");
  const [vpcPeerId, setVpcPeerId] = useState("");
  const [hostname, setHostname] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setError("");
      const res = await api.get("/platform/network-media");
      const list = res.data?.projects || [];
      setProjects(list);
      setLinks(res.data?.links || []);
      setMediaDomains(res.data?.mediaDomains || []);
      if (list.length > 0) setProjectId((p) => p || list[0].id);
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
    try {
      await api.post("/platform/network-media/private-link", {
        projectId,
        vpcPeerId: vpcPeerId.trim() || undefined,
      });
      setVpcPeerId("");
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to save private link."));
    }
  };

  const addDomain = async (e: FormEvent) => {
    e.preventDefault();
    if (!hostname.trim()) return;
    setError("");
    try {
      await api.post("/platform/network-media/media-domain", {
        hostname: hostname.trim(),
      });
      setHostname("");
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to add media domain."));
    }
  };

  const removeMedia = async (id: string) => {
    setError("");
    try {
      await api.delete(`/platform/network-media/media-domain/${id}`);
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to remove media domain."));
    }
  };

  return (
    <ConsoleShell breadcrumb="Private Link & Media">
      <PageContainer>
        <PageHeader
          title="Private Link & Media Optimizer"
          description="Assign dedicated static outbound IPs / VPC peering and configure remote image optimization domains (WebP/AVIF)."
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
            {canMutate && (
              <form onSubmit={saveLink} className="space-y-2.5">
                <select
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  className="w-full h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                >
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
                    className="h-9 px-3.5 rounded semay-btn-primary text-xs font-semibold"
                  >
                    Assign Private Network
                  </button>
                </div>
              </form>
            )}
            <div className="space-y-2 text-xs">
              {links.map((l) => (
                <div
                  key={l.id}
                  className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 flex items-center justify-between"
                >
                  <span className="font-medium text-[var(--text-primary)]">
                    {l.projectName}
                  </span>
                  <code className="font-mono text-emerald-400">
                    {l.staticIp}
                    {l.vpcPeerId ? ` · ${l.vpcPeerId}` : ""}
                  </code>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-violet-400" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Media Optimizer (Remote Domains)
              </h2>
            </div>
            {canMutate && (
              <form onSubmit={addDomain} className="flex gap-2">
                <input
                  type="text"
                  required
                  value={hostname}
                  onChange={(e) => setHostname(e.target.value)}
                  placeholder="cdn.myshop.com"
                  className="flex-1 h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                />
                <button
                  type="submit"
                  className="h-9 px-3.5 rounded semay-btn-primary text-xs font-semibold"
                >
                  Allow Domain
                </button>
              </form>
            )}
            <div className="space-y-2 text-xs">
              {mediaDomains.map((m) => (
                <div
                  key={m.id}
                  className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 flex items-center justify-between"
                >
                  <div>
                    <p className="font-mono text-[var(--text-primary)]">
                      {m.hostname}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Formats: {m.formats.join(", ")} · Max {m.maxWidth}px
                    </p>
                  </div>
                  {canMutate && (
                    <button
                      type="button"
                      onClick={() => removeMedia(m.id)}
                      className="text-red-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      </PageContainer>
    </ConsoleShell>
  );
}
