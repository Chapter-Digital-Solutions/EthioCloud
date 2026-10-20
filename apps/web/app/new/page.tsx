"use client";

import { useEffect, useState } from "react";
import axios from "axios";

interface Repository {
  id: string;
  name: string;
  fullName: string;
  url: string;
  defaultBranch: string;
  description: string;
  updatedAt: string;
  isPrivate?: boolean;
}

interface EnvVar {
  key: string;
  value: string;
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

export default function NewProject() {
  const [repos, setRepos] = useState<Repository[]>([]);
  const [isConnected, setIsConnected] = useState(false);
  const [loadingRepos, setLoadingRepos] = useState(true);
  const [selectedRepo, setSelectedRepo] = useState<Repository | null>(null);
  
  // Project Config Form
  const [projectName, setProjectName] = useState("");
  const [framework, setFramework] = useState("nextjs");
  const [buildCommand, setBuildCommand] = useState("");
  const [installCommand, setInstallCommand] = useState("");
  const [outputDir, setOutputDir] = useState("");
  const [rootDir, setRootDir] = useState("");
  const [envVars, setEnvVars] = useState<EnvVar[]>([]);
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const fetchRepos = async () => {
      const token = localStorage.getItem("token");
      if (!token) {
        window.location.href = "/login";
        return;
      }
      try {
        const res = await axios.get(`${API_URL}/github/repositories`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.data && Array.isArray(res.data.repositories)) {
          setRepos(res.data.repositories);
          setIsConnected(res.data.connected);
        } else if (Array.isArray(res.data)) {
          setRepos(res.data);
        }
      } catch (err) {
        console.error("Failed to fetch repos", err);
      } finally {
        setLoadingRepos(false);
      }
    };
    fetchRepos();
  }, []);

  const handleConnectGitHub = () => {
    window.location.href = `${API_URL}/auth/github`;
  };

  const handleSelectRepo = (repo: Repository) => {
    setSelectedRepo(repo);
    setProjectName(repo.name);
    // Presets
    setBuildCommand("npm run build");
    setInstallCommand("npm install");
    setOutputDir(".next");
  };

  const handleFrameworkChange = (val: string) => {
    setFramework(val);
    if (val === "nextjs") {
      setBuildCommand("npm run build");
      setInstallCommand("npm install");
      setOutputDir(".next");
    } else if (val === "vite" || val === "react") {
      setBuildCommand("npm run build");
      setInstallCommand("npm install");
      setOutputDir("dist");
    } else {
      setBuildCommand("");
      setInstallCommand("");
      setOutputDir("");
    }
  };

  const addEnvVar = () => {
    if (!newKey.trim() || !newValue.trim()) return;
    setEnvVars([...envVars, { key: newKey.trim(), value: newValue.trim() }]);
    setNewKey("");
    setNewValue("");
  };

  const removeEnvVar = (index: number) => {
    setEnvVars(envVars.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectName.trim()) {
      setError("Project name is required");
      return;
    }
    setSubmitting(true);
    setError("");

    const token = localStorage.getItem("token");
    try {
      const res = await axios.post(
        `${API_URL}/projects`,
        {
          name: projectName,
          framework,
          repositoryUrl: selectedRepo?.url,
          repositoryId: selectedRepo?.id,
          buildCommand,
          installCommand,
          outputDirectory: outputDir,
          rootDirectory: rootDir,
          envVars,
        },
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      // Redirect to newly created project dashboard
      window.location.href = `/projects/${res.data.id}`;
    } catch (err: any) {
      setError(err.response?.data?.message || "Failed to create project");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#0B0F19] text-slate-100 py-12 px-4 sm:px-6 lg:px-8 font-sans">
      <div className="max-w-6xl mx-auto">
        <div className="mb-8">
          <h1 className="text-3xl font-extrabold text-white tracking-tight">Create a New Project</h1>
          <p className="text-slate-400 mt-2">Link your GitHub repository and deploy it to the cloud instantly.</p>
        </div>

        <div className="grid lg:grid-cols-12 gap-8">
          {/* Left: Repositories List */}
          <div className="lg:col-span-5 bg-[#161B26] border border-[#232936] rounded-2xl p-6 shadow-xl space-y-4">
            <div className="flex justify-between items-center pb-2 border-b border-[#232936]">
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                <svg className="w-5 h-5 text-purple-400" fill="currentColor" viewBox="0 0 24 24"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>
                Import GitHub Repository
              </h2>
            </div>

            {/* Connect GitHub Banner if not connected */}
            {!isConnected && (
              <div className="bg-purple-950/30 border border-purple-500/40 p-4 rounded-xl space-y-3">
                <div className="flex items-center gap-2 text-purple-300 font-semibold text-xs">
                  <span>✨</span>
                  <span>Connect your GitHub account to access your live repositories</span>
                </div>
                <button
                  type="button"
                  onClick={handleConnectGitHub}
                  className="w-full bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs py-2.5 rounded-lg transition-all shadow-md flex items-center justify-center gap-2"
                >
                  <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z"/></svg>
                  Connect GitHub Account
                </button>
              </div>
            )}

            {loadingRepos ? (
              <div className="flex flex-col items-center justify-center py-12">
                <svg className="animate-spin h-8 w-8 text-purple-500 mb-3" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                </svg>
                <p className="text-slate-400 text-sm">Fetching your repositories...</p>
              </div>
            ) : (
              <div className="space-y-3">
                {repos.map((repo) => (
                  <div
                    key={repo.id}
                    onClick={() => handleSelectRepo(repo)}
                    className={`p-4 border rounded-xl cursor-pointer transition-all ${
                      selectedRepo?.id === repo.id
                        ? "border-purple-500 bg-purple-950/20"
                        : "border-[#232936] hover:border-slate-500 hover:bg-[#1C2230]"
                    }`}
                  >
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-white">{repo.name}</span>
                        {repo.isPrivate && (
                          <span className="bg-slate-800 text-slate-400 text-[10px] uppercase font-bold px-1.5 py-0.5 rounded">Private</span>
                        )}
                      </div>
                      <button className="text-xs font-semibold bg-purple-600 hover:bg-purple-700 text-white px-3 py-1.5 rounded-lg transition-colors">
                        Import
                      </button>
                    </div>
                    {repo.description && (
                      <p className="text-xs text-slate-400 mt-1 line-clamp-1">{repo.description}</p>
                    )}
                    <p className="text-[10px] text-slate-500 mt-2">
                      Updated {new Date(repo.updatedAt).toLocaleDateString()}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right: Configure Settings */}
          <div className="lg:col-span-7">
            {selectedRepo ? (
              <form onSubmit={handleSubmit} className="bg-[#161B26] border border-[#232936] rounded-2xl p-8 shadow-xl space-y-6">
                <div>
                  <h2 className="text-xl font-bold text-white mb-1">Configure Project</h2>
                  <p className="text-slate-400 text-sm">Setup framework and deployment parameters for <span className="text-purple-400 font-semibold">{selectedRepo.name}</span>.</p>
                </div>

                {error && (
                  <div className="bg-red-950/30 border border-red-500/50 text-red-300 p-4 rounded-xl text-sm">
                    ⚠️ {error}
                  </div>
                )}

                <div className="grid md:grid-cols-2 gap-6">
                  <div>
                    <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Project Name</label>
                    <input
                      type="text"
                      value={projectName}
                      onChange={(e) => setProjectName(e.target.value)}
                      className="w-full bg-[#0B0F19] border border-[#232936] rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-purple-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Framework Preset</label>
                    <select
                      value={framework}
                      onChange={(e) => handleFrameworkChange(e.target.value)}
                      className="w-full bg-[#0B0F19] border border-[#232936] rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-purple-500 appearance-none"
                    >
                      <option value="nextjs">Next.js</option>
                      <option value="vite">Vite</option>
                      <option value="react">React</option>
                      <option value="other">Other / Custom</option>
                    </select>
                  </div>
                </div>

                <div className="border-t border-[#232936] pt-6 space-y-4">
                  <h3 className="font-bold text-white text-base">Build and Output Settings</h3>
                  
                  <div className="grid md:grid-cols-2 gap-6">
                    <div>
                      <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Build Command</label>
                      <input
                        type="text"
                        placeholder="e.g. npm run build"
                        value={buildCommand}
                        onChange={(e) => setBuildCommand(e.target.value)}
                        className="w-full bg-[#0B0F19] border border-[#232936] rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-purple-500"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Install Command</label>
                      <input
                        type="text"
                        placeholder="e.g. npm install"
                        value={installCommand}
                        onChange={(e) => setInstallCommand(e.target.value)}
                        className="w-full bg-[#0B0F19] border border-[#232936] rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-purple-500"
                      />
                    </div>
                  </div>

                  <div className="grid md:grid-cols-2 gap-6">
                    <div>
                      <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Output Directory</label>
                      <input
                        type="text"
                        placeholder="e.g. .next"
                        value={outputDir}
                        onChange={(e) => setOutputDir(e.target.value)}
                        className="w-full bg-[#0B0F19] border border-[#232936] rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-purple-500"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Root Directory</label>
                      <input
                        type="text"
                        placeholder="./"
                        value={rootDir}
                        onChange={(e) => setRootDir(e.target.value)}
                        className="w-full bg-[#0B0F19] border border-[#232936] rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-purple-500"
                      />
                    </div>
                  </div>
                </div>

                <div className="border-t border-[#232936] pt-6 space-y-4">
                  <h3 className="font-bold text-white text-base">Environment Variables (Optional)</h3>
                  
                  <div className="space-y-3">
                    {envVars.map((v, i) => (
                      <div key={i} className="flex justify-between items-center bg-[#0B0F19] border border-[#232936] p-3 rounded-xl">
                        <span className="text-sm font-semibold font-mono text-purple-400">{v.key}</span>
                        <div className="flex items-center gap-3">
                          <span className="text-sm text-slate-400 font-mono">••••••••</span>
                          <button
                            type="button"
                            onClick={() => removeEnvVar(i)}
                            className="text-xs text-red-400 hover:text-red-300 font-bold"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ))}

                    <div className="grid grid-cols-5 gap-3">
                      <input
                        type="text"
                        placeholder="KEY"
                        value={newKey}
                        onChange={(e) => setNewKey(e.target.value)}
                        className="col-span-2 bg-[#0B0F19] border border-[#232936] rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-purple-500"
                      />
                      <input
                        type="text"
                        placeholder="VALUE"
                        value={newValue}
                        onChange={(e) => setNewValue(e.target.value)}
                        className="col-span-2 bg-[#0B0F19] border border-[#232936] rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-purple-500"
                      />
                      <button
                        type="button"
                        onClick={addEnvVar}
                        className="bg-purple-600/30 border border-purple-500/50 hover:bg-purple-600 text-purple-200 hover:text-white px-3 py-2 rounded-xl text-xs font-bold transition-all"
                      >
                        Add
                      </button>
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white font-bold py-4 rounded-xl text-sm transition-all shadow-lg shadow-purple-900/20 disabled:opacity-50"
                >
                  {submitting ? "Deploying Project..." : "Deploy to EthioCloud"}
                </button>
              </form>
            ) : (
              <div className="bg-[#161B26] border border-[#232936] rounded-2xl p-12 text-center text-slate-400 shadow-xl min-h-[400px] flex flex-col justify-center items-center">
                <svg className="w-16 h-16 text-slate-600 mb-4 animate-bounce" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 100-6 3 3 0 000 6z"/>
                </svg>
                <h3 className="font-bold text-white text-lg mb-2">Select a Repository</h3>
                <p className="max-w-xs text-sm">Choose a GitHub repository from the left panel to begin setting up your deployment environment.</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
