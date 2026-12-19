"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import { Box, HardDrive, Link2, Play, Trash2, Cpu, Unlink } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import { useOrgRole } from "../../hooks/useOrgRole";

export default function CloudComputePage() {
  const { canMutate } = useOrgRole();
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [pods, setPods] = useState<Array<{ id: string; name: string; runtime: string; status: string; expiresAt: string; containerId?: string | null }>>([]);
  const [volumes, setVolumes] = useState<Array<{ id: string; name: string; sizeGb: number; mountPath: string; hostPath?: string | null; attachedTo?: string | null }>>([]);
  const [workers, setWorkers] = useState<Array<{ id: string; projectName: string; name: string; command: string; status: string; pid?: number | null }>>([]);

  const [podName, setPodName] = useState("");
  const [podVolumeId, setPodVolumeId] = useState("");
  const [volName, setVolName] = useState("");
  const [volMountPath, setVolMountPath] = useState("/data");
  const [attachTargets, setAttachTargets] = useState<Record<string, string>>({});
  const [workerProjectId, setWorkerProjectId] = useState("");
  const [workerName, setWorkerName] = useState("");
  const [workerCmd, setWorkerCmd] = useState("node worker.js");
  const [workerVolumeId, setWorkerVolumeId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const availableVolumes = volumes.filter((v) => !v.attachedTo);

  const load = useCallback(async () => {
    try {
      const res = await api.get("/platform/compute");
      const list = res.data?.projects || [];
      setProjects(list);
      setPods(res.data?.pods || []);
      setVolumes(res.data?.volumes || []);
      setWorkers(res.data?.workers || []);
      if (list.length > 0) setWorkerProjectId((p) => p || list[0].id);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Could not load compute data."));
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
      await api.post("/platform/compute/pods", {
        name: podName.trim(),
        ...(podVolumeId ? { volumeId: podVolumeId } : {}),
      });
      setPodName("");
      setPodVolumeId("");
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Could not start the pod."));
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
      await api.post("/platform/compute/volumes", {
        name: volName.trim(),
        sizeGb: 10,
        mountPath: volMountPath.trim() || "/data",
      });
      setVolName("");
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Could not create the volume."));
    } finally {
      setBusy(false);
    }
  };

  const attachVolume = async (volumeId: string) => {
    const selection = attachTargets[volumeId];
    if (!selection || busy) return;
    const colonIdx = selection.indexOf(":");
    if (colonIdx <= 0) return;
    const targetKind = selection.slice(0, colonIdx);
    const targetId = selection.slice(colonIdx + 1);
    setBusy(true);
    setError("");
    try {
      await api.post(`/platform/compute/volumes/${volumeId}/attach`, {
        targetKind,
        targetId,
      });
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Could not attach volume."));
    } finally {
      setBusy(false);
    }
  };

  const detachVolume = async (volumeId: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api.post(`/platform/compute/volumes/${volumeId}/detach`);
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Could not detach volume."));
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
        ...(workerVolumeId ? { volumeId: workerVolumeId } : {}),
      });
      setWorkerName("");
      setWorkerVolumeId("");
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Could not start the worker."));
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
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Could not remove the item."));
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
            {canMutate && (
              <form onSubmit={createPod} className="space-y-2">
                <div className="flex gap-2">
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
                </div>
                <select
                  value={podVolumeId}
                  onChange={(e) => setPodVolumeId(e.target.value)}
                  className="w-full h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] text-[var(--text-secondary)]"
                >
                  <option value="">No volume mount (-v)</option>
                  {availableVolumes.map((v) => (
                    <option key={v.id} value={v.id}>
                      Mount {v.name} ({v.mountPath})
                    </option>
                  ))}
                </select>
              </form>
            )}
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
                  {canMutate && (
                    <button type="button" onClick={() => removeItem("pod", p.id)} className="text-red-400" disabled={busy}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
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
            {canMutate && (
              <form onSubmit={createVolume} className="space-y-2">
                <div className="flex gap-2">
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
                </div>
                <input
                  type="text"
                  value={volMountPath}
                  onChange={(e) => setVolMountPath(e.target.value)}
                  placeholder="/data"
                  className="w-full h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-[11px] text-[var(--text-secondary)]"
                />
              </form>
            )}
            <div className="space-y-2 text-xs">
              {volumes.map((v) => {
                const runningPods = pods.filter((p) => p.status === "RUNNING");
                const runningWorkers = workers.filter((w) => w.status === "RUNNING");
                const defaultTarget =
                  runningPods[0]
                    ? `pod:${runningPods[0].id}`
                    : runningWorkers[0]
                      ? `worker:${runningWorkers[0].id}`
                      : projects[0]
                        ? `project:${projects[0].id}`
                        : "";
                const selectedTarget = attachTargets[v.id] ?? defaultTarget;
                return (
                  <div
                    key={v.id}
                    className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <div className="min-w-0">
                        <p className="font-medium text-[var(--text-primary)]">{v.name}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          {v.sizeGb} GB · {v.mountPath}
                        </p>
                        {v.attachedTo && (
                          <p className="font-mono text-[10px] text-emerald-400 truncate">
                            Mounted to {v.attachedTo}
                          </p>
                        )}
                        {v.hostPath && (
                          <p className="font-mono text-[10px] text-[var(--text-muted)] truncate">
                            {v.hostPath}
                          </p>
                        )}
                      </div>
                      {canMutate && (
                        <div className="flex items-center gap-2 shrink-0">
                          {v.attachedTo && (
                            <button
                              type="button"
                              title="Detach volume"
                              onClick={() => detachVolume(v.id)}
                              disabled={busy}
                              className="text-amber-400 disabled:opacity-50"
                            >
                              <Unlink className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => removeItem("volume", v.id)}
                            disabled={busy || Boolean(v.attachedTo)}
                            title={v.attachedTo ? "Detach before deleting" : "Delete volume"}
                            className="text-red-400 disabled:opacity-30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                    {canMutate && !v.attachedTo && (runningPods.length > 0 || runningWorkers.length > 0 || projects.length > 0) && (
                      <div className="flex gap-1.5">
                        <select
                          value={selectedTarget}
                          onChange={(e) =>
                            setAttachTargets((prev) => ({
                              ...prev,
                              [v.id]: e.target.value,
                            }))
                          }
                          className="flex-1 h-7 px-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[11px] text-[var(--text-secondary)]"
                        >
                          {runningPods.map((p) => (
                            <option key={`pod:${p.id}`} value={`pod:${p.id}`}>
                              Pod: {p.name}
                            </option>
                          ))}
                          {runningWorkers.map((w) => (
                            <option key={`worker:${w.id}`} value={`worker:${w.id}`}>
                              Worker: {w.name}
                            </option>
                          ))}
                          {projects.map((pr) => (
                            <option key={`project:${pr.id}`} value={`project:${pr.id}`}>
                              Project: {pr.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={busy || !selectedTarget}
                          onClick={() => attachVolume(v.id)}
                          className="h-7 px-2.5 rounded semay-btn-secondary text-[11px] inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <Link2 className="w-3 h-3" />
                          <span>Attach</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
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
            {canMutate && (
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
                <select
                  value={workerVolumeId}
                  onChange={(e) => setWorkerVolumeId(e.target.value)}
                  className="w-full h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] text-[var(--text-secondary)]"
                >
                  <option value="">No volume mount (-v)</option>
                  {availableVolumes.map((v) => (
                    <option key={v.id} value={v.id}>
                      Mount {v.name} ({v.mountPath})
                    </option>
                  ))}
                </select>
              </form>
            )}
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
                  {canMutate && (
                    <button type="button" onClick={() => removeItem("worker", w.id)} className="text-red-400">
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
