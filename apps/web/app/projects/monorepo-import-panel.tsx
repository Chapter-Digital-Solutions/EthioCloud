"use client";

import { useState } from "react";
import { Boxes, GitBranch, Search } from "lucide-react";
import { api, getApiErrorMessage } from "../../lib/api";

interface DetectedService {
  rootDirectory: string;
  suggestedName: string;
  framework: string;
  appType: string;
  buildCommand: string;
  installCommand: string;
  startCommand: string;
  outputDirectory: string;
  runtimeVersion: string;
  markers: string[];
}

interface DetectResult {
  repository: string;
  branch: string | null;
  isMonorepo: boolean;
  truncated: boolean;
  services: DetectedService[];
}

/**
 * Monorepo import: one GitHub repo with frontend + backend folders becomes
 * one Semay project per service, each pinned to its root directory and
 * sharing the repository (push/PR webhooks then deploy every service).
 */
export function MonorepoImportPanel({
  canMutate,
  onCreated,
}: {
  canMutate: boolean;
  onCreated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("main");
  const [baseName, setBaseName] = useState("");
  const [detecting, setDetecting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [result, setResult] = useState<DetectResult | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");

  if (!canMutate) return null;

  const detect = async () => {
    setDetecting(true);
    setError("");
    setFeedback("");
    setResult(null);
    try {
      const clean = repo
        .trim()
        .replace(/^https:\/\/github\.com\//i, "")
        .replace(/\.git$/i, "")
        .replace(/\/+$/, "");
      const res = await api.get<DetectResult>(
        `/github/detect-monorepo?repo=${encodeURIComponent(clean)}&branch=${encodeURIComponent(branch.trim() || "main")}`,
      );
      setResult(res.data);
      const repoBase = (clean.split("/")[1] || "app")
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, "-");
      setBaseName(repoBase);
      const sel: Record<string, boolean> = {};
      const nm: Record<string, string> = {};
      for (const svc of res.data.services) {
        sel[svc.rootDirectory] = true;
        nm[svc.rootDirectory] = svc.rootDirectory
          ? `${repoBase}-${svc.suggestedName}`.slice(0, 63)
          : repoBase;
      }
      setSelected(sel);
      setNames(nm);
      if (res.data.services.length === 0) {
        setError(
          "No deployable services were detected in this repository (looked for package.json, next/nest/vite configs, requirements.txt, go.mod, composer.json, Dockerfile and similar markers).",
        );
      }
    } catch (err) {
      setError(getApiErrorMessage(err, "Could not inspect that repository."));
    } finally {
      setDetecting(false);
    }
  };

  const create = async () => {
    if (!result) return;
    const services = result.services
      .filter((s) => selected[s.rootDirectory])
      .map((s) => ({
        name: (names[s.rootDirectory] || "").trim(),
        displayName: `${baseName} ${s.suggestedName}`,
        framework: s.framework,
        appType: s.appType,
        rootDirectory: s.rootDirectory || undefined,
        buildCommand: s.buildCommand || undefined,
        installCommand: s.installCommand || undefined,
        startCommand: s.startCommand || undefined,
        outputDirectory: s.outputDirectory || undefined,
        runtimeVersion: s.runtimeVersion || undefined,
      }));
    if (services.length === 0) {
      setError("Select at least one service to create.");
      return;
    }
    setCreating(true);
    setError("");
    try {
      const res = await api.post("/projects/monorepo", {
        repositoryUrl: `https://github.com/${result.repository}`,
        branch: branch.trim() || "main",
        services,
      });
      const failures = res.data?.failures || [];
      setFeedback(
        res.data?.message ||
          `Created ${res.data?.created?.length || 0} service(s).` +
            (failures.length > 0
              ? ` Failed: ${failures.map((f: any) => `${f.name} (${f.error})`).join("; ")}`
              : ""),
      );
      onCreated();
    } catch (err) {
      setError(getApiErrorMessage(err, "Monorepo creation failed."));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
            <Boxes className="w-4 h-4 text-[#10B981]" />
            <span>Import a monorepo</span>
          </h3>
          <p className="text-xs text-[var(--text-muted)] mt-1 max-w-2xl">
            One repository with frontend and backend folders (for example{" "}
            <span className="font-mono">apps/web</span> +{" "}
            <span className="font-mono">apps/api</span>) becomes one project per
            service, each built from its own root directory. Pushes and pull
            requests then deploy every service, with a preview per service.
          </p>
        </div>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="h-9 px-3.5 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer"
        >
          {open ? "Hide" : "Import monorepo"}
        </button>
      </div>

      {open && (
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
              placeholder="owner/repo or https://github.com/owner/repo"
              aria-label="GitHub repository"
              className="flex-1 h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
            />
            <div className="relative">
              <GitBranch className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden />
              <input
                type="text"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="main"
                aria-label="Branch"
                className="h-10 w-full sm:w-36 pl-8 pr-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
              />
            </div>
            <button
              type="button"
              disabled={detecting || !repo.trim()}
              onClick={() => void detect()}
              className="h-10 px-4 rounded-md semay-btn-primary inline-flex items-center justify-center gap-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <Search className="w-3.5 h-3.5" />
              {detecting ? "Inspecting..." : "Detect services"}
            </button>
          </div>

          {error && (
            <p className="text-xs text-rose-400" role="alert">
              {error}
            </p>
          )}
          {feedback && (
            <p className="text-xs text-[#10B981]" role="status">
              {feedback}
            </p>
          )}

          {result && result.services.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs text-[var(--text-muted)]">
                {result.isMonorepo
                  ? `Detected ${result.services.length} services in ${result.repository}. Deselect libraries or anything that should not deploy on its own.`
                  : `Detected one service in ${result.repository} — this does not look like a monorepo, but you can still create it here.`}
                {result.truncated
                  ? " GitHub truncated the file listing for this large repo, so some services may be missing."
                  : ""}
              </p>
              <div className="rounded-md border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)]">
                {result.services.map((svc) => (
                  <div
                    key={svc.rootDirectory || "(root)"}
                    className="flex flex-col sm:flex-row sm:items-center gap-2 p-3"
                  >
                    <label className="inline-flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer min-w-0">
                      <input
                        type="checkbox"
                        checked={Boolean(selected[svc.rootDirectory])}
                        onChange={(e) =>
                          setSelected((prev) => ({
                            ...prev,
                            [svc.rootDirectory]: e.target.checked,
                          }))
                        }
                        className="accent-[#10B981]"
                      />
                      <span className="font-mono">
                        {svc.rootDirectory || "(repository root)"}
                      </span>
                      <span className="px-1.5 py-0.5 rounded border border-[var(--border-hairline)] font-mono text-[11px] text-[var(--text-muted)]">
                        {svc.framework} · {svc.appType}
                      </span>
                      <span className="text-[var(--text-muted)] hidden md:inline">
                        via {svc.markers.join(", ")}
                      </span>
                    </label>
                    <input
                      type="text"
                      value={names[svc.rootDirectory] || ""}
                      onChange={(e) =>
                        setNames((prev) => ({
                          ...prev,
                          [svc.rootDirectory]: e.target.value,
                        }))
                      }
                      aria-label={`Project name for ${svc.rootDirectory || "root"}`}
                      placeholder="project-subdomain"
                      className="h-9 sm:ml-auto sm:w-56 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
                    />
                  </div>
                ))}
              </div>
              <button
                type="button"
                disabled={creating}
                onClick={() => void create()}
                className="h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {creating ? "Creating services..." : "Create selected services"}
              </button>
              <p className="text-xs text-[var(--text-muted)]">
                Each service gets its own subdomain, env vars, deployments and
                webhook secret. Add the GitHub webhook (or connect the repo) per
                service to enable push/PR deploys for all of them.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
