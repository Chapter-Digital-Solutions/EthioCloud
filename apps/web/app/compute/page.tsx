"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import { Box, HardDrive, Play, Trash2, Cpu } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";

export default function CloudComputePage() {
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [pods, setPods] = useState<Array<{ id: string; name: string; runtime: string; status: string; expiresAt: string; containerId?: string | null }>>([]);
  const [volumes, setVolumes] = useState<Array<{ id: string; name: string; sizeGb: number; mountPath: string; hostPath?: string | null }>>([]);
  const [workers, setWorkers] = useState<Array<{ id: string; projectName: string; name: string; command: string; status: string; pid?: number | null }>>([]);

  const [podName, setPodName] = useState("");
  const [volName, setVolName] = useState("");
  const [workerProjectId, setWorkerProjectId] = useState("");
  const [workerName, setWorkerName] = useState("");
  const [workerCmd, setWorkerCmd] = useState("node worker.js");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get("/platform/compute");
      const list = res.data?.projects || [];
      setProjects(list);
      setPods(res.data?.pods || []);
      setVolumes(res.data?.volumes || []);
      setWorkers(res.data?.workers || []);
      if (list.length > 0) setWorkerProjectId((p) => p || list[0].id);
    } catch (err: any) {
      setError(err?.response?.data?.message || "Could not load compute data.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const createPod = async (e: FormEvent) => {
    e.preventDefault();
    if (!podName.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.post("/platform/compute/pods", { name: podName.trim() });
      setPodName("");
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.message || "Could not start the pod.");
    } finally {
      setBusy(false);
    }
  };

  const createVolume = async (e: FormEvent) => {
    e.preventDefault();
    if (!volName.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.post("/platform/compute/volumes", { name: volName.trim(), sizeGb: 10 });
      setVolName("");
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.message || "Could not create the volume.");
    } finally {
      setBusy(false);
    }
  };

  const createWorker = async (e: FormEvent) => {
    e.preventDefault();
    if (!workerProjectId || !workerName.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.post("/platform/compute/workers", {
        projectId: workerProjectId,
        name: workerName.trim(),
        command: workerCmd.trim(),
      });
      setWorkerName("");
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.message || "Could not start the worker.");
    } finally {
      setBusy(false);
    }
  };

  const removeItem = async (kind: string, id: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api.delete(`/platform/compute/${kind}/${id}`);
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.message || "Could not remove the item.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConsoleShell breadcrumb="Cloud Compute">
      <PageContainer>
        <PageHeader
          title="Cloud Pods, Persistent Volumes & Background Workers"
          description="Isolated ephemeral Cloud Pods (sandboxes), mountable Persistent Volumes (drives), and always-on Background Workers (daemons)."
        />

        {error && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Cloud Pods */}
          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Box className="w-4 h-4 text-[#0EA5E9]" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Cloud Pods (Sandboxes)
              </h2>
            </div>
            <form onSubmit={createPod} className="flex gap-2">
              <input
                type="text"
                required
                value={podName}
                onChange={(e) => setPodName(e.target.value)}
                placeholder="eval-pod-1"
                className="flex-1 h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
              />
              <button
                type="submit"
                disabled={busy}
                className="h-8 px-3 rounded semay-btn-primary text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
              >
                <Play className="w-3 h-3" />
                <span>Launch</span>
              </button>
            </form>
            <div className="space-y-2 text-xs">
              {pods.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
                >
                  <div>
                    <p className="font-medium text-[var(--text-primary)]">{p.name}</p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      {p.runtime} · {p.status} · expires {formatRelativeTime(p.expiresAt)}
                    </p>
                    {p.containerId && (
                      <p className="font-mono text-[10px] text-[var(--text-muted)] truncate">
                        container {p.containerId.slice(0, 12)}
                      </p>
                    )}
                  </div>
                  <button type="button" onClick={() => removeItem("pod", p.id)} className="text-red-400" disabled={busy}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Persistent Volumes */}
          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-emerald-400" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Persistent Volumes (Drives)
              </h2>
            </div>
            <form onSubmit={createVolume} className="flex gap-2">
              <input
                type="text"
                required
                value={volName}
                onChange={(e) => setVolName(e.target.value)}
                placeholder="shared-assets-vol"
                className="flex-1 h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
              />
              <button
                type="submit"
                disabled={busy}
                className="h-8 px-3 rounded semay-btn-primary text-xs font-semibold disabled:opacity-50"
              >
                Create
              </button>
            </form>
            <div className="space-y-2 text-xs">
              {volumes.map((v) => (
                <div
                  key={v.id}
                  className="flex items-center justify-between rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
                >
                  <div>
                    <p className="font-medium text-[var(--text-primary)]">{v.name}</p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      {v.sizeGb} GB · {v.mountPath}
                    </p>
                    {v.hostPath && (
                      <p className="font-mono text-[10px] text-[var(--text-muted)] truncate">
                        {v.hostPath}
                      </p>
                    )}
                  </div>
                  <button type="button" onClick={() => removeItem("volume", v.id)} className="text-red-400">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Background Workers */}
          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-amber-400" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Background Workers (Daemons)
              </h2>
            </div>
            <form onSubmit={createWorker} className="space-y-2">
              <select
                value={workerProjectId}
                onChange={(e) => setWorkerProjectId(e.target.value)}
                className="w-full h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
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
                  required
                  value={workerName}
                  onChange={(e) => setWorkerName(e.target.value)}
                  placeholder="queue-worker"
                  className="flex-1 h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="h-8 px-3 rounded semay-btn-primary text-xs font-semibold disabled:opacity-50"
                >
                  Start
                </button>
              </div>
              <input
                type="text"
                value={workerCmd}
                onChange={(e) => setWorkerCmd(e.target.value)}
                className="w-full h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-[11px] text-[var(--text-secondary)]"
              />
            </form>
            <div className="space-y-2 text-xs">
              {workers.map((w) => (
                <div
                  key={w.id}
                  className="flex items-center justify-between rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
                >
                  <div>
                    <p className="font-medium text-[var(--text-primary)]">
                      {w.name} ({w.projectName})
                    </p>
                    <p className="font-mono text-[11px] text-[var(--text-muted)]">
                      {w.command} · {w.status}{w.pid ? ` · pid ${w.pid}` : ""}
                    </p>
                  </div>
                  <button type="button" onClick={() => removeItem("worker", w.id)} className="text-red-400">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      </PageContainer>
    </ConsoleShell>
  );
}
