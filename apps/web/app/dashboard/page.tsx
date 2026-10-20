"use client";

import { useEffect, useState, useMemo } from "react";
import axios from "axios";
import Link from "next/link";
import {
  Cloud,
  Home,
  Boxes,
  Database,
  Globe,
  CloudUpload,
  Activity,
  FileText,
  CreditCard,
  Settings,
  Zap,
  Search,
  Bell,
  Plus,
  Calendar,
  ChevronDown,
  MoreHorizontal,
  Cpu,
  CheckCircle2,
  Crown,
  LogOut,
  User as UserIcon,
  Server,
  Smartphone,
  Shield,
  Layers,
  Check,
  ExternalLink,
  RefreshCw,
  HardDrive,
  X,
  ArrowRight
} from "lucide-react";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  emailVerified: boolean;
}

interface Deployment {
  id: string;
  status: string;
  url: string | null;
  createdAt?: string;
}

interface Project {
  id: string;
  name: string;
  framework: string;
  status: string;
  createdAt: string;
  deployments: Deployment[];
  branch?: string;
}

export default function Dashboard() {
  const [user, setUser] = useState<User | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [profileDropdownOpen, setProfileDropdownOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("dashboard");
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [showDomainModal, setShowDomainModal] = useState(false);
  const [showLogsModal, setShowLogsModal] = useState(false);
  const [hoveredDataPoint, setHoveredDataPoint] = useState<{ day: string; count: number; x: number; y: number } | null>(null);

  useEffect(() => {
    const token = localStorage.getItem("token");
    const userData = localStorage.getItem("user");

    if (!token || !userData) {
      window.location.href = "/login";
      return;
    }

    try {
      setUser(JSON.parse(userData));

      // Fetch projects
      axios
        .get(`${API_URL}/projects`, {
          headers: { Authorization: `Bearer ${token}` }
        })
        .then((res) => {
          if (Array.isArray(res.data)) {
            setProjects(res.data);
          }
        })
        .catch((err) => {
          console.error("Failed to fetch projects", err);
        })
        .finally(() => {
          setLoading(false);
        });
    } catch {
      localStorage.clear();
      window.location.href = "/login";
    }
  }, []);

  const handleLogout = () => {
    localStorage.clear();
    window.location.href = "/login";
  };

  const handleDeployClick = () => {
    if (!user) return;
    if (!user.emailVerified) {
      alert("⚠️ Action Blocked: You must verify your email address to deploy applications.");
      return;
    }
    window.location.href = "/new";
  };

  const handleCreateDbClick = () => {
    if (!user) return;
    if (!user.emailVerified) {
      alert("⚠️ Action Blocked: You must verify your email address to create databases.");
      return;
    }
    window.location.href = "/databases/new";
  };

  // Demo deployments matching Image 2, merged with real user projects
  const displayDeployments = useMemo(() => {
    const defaultList = [
      {
        id: "demo-1",
        name: "my-website",
        branch: "main",
        status: "Live",
        lastDeployed: "Apr 26, 2025 09:42 AM",
        icon: Globe,
        isDemo: true,
        url: null
      },
      {
        id: "demo-2",
        name: "api-service",
        branch: "develop",
        status: "Live",
        lastDeployed: "Apr 25, 2025 03:21 PM",
        icon: Server,
        isDemo: true,
        url: null
      },
      {
        id: "demo-3",
        name: "mobile-app",
        branch: "main",
        status: "Building",
        lastDeployed: "Apr 25, 2025 11:08 AM",
        icon: Smartphone,
        isDemo: true,
        url: null
      },
      {
        id: "demo-4",
        name: "blog-app",
        branch: "main",
        status: "Live",
        lastDeployed: "Apr 24, 2025 06:12 PM",
        icon: FileText,
        isDemo: true,
        url: null
      },
      {
        id: "demo-5",
        name: "admin-panel",
        branch: "feature/auth",
        status: "Pending",
        lastDeployed: "Apr 24, 2025 02:37 PM",
        icon: Shield,
        isDemo: true,
        url: null
      }
    ];

    if (projects.length === 0) {
      return defaultList;
    }

    const realList = projects.map((p) => {
      const latest = p.deployments?.[0];
      const rawStatus = latest?.status || p.status || "READY";
      const statusMap: Record<string, string> = {
        READY: "Live",
        LIVE: "Live",
        BUILDING: "Building",
        QUEUED: "Pending",
        FAILED: "Failed"
      };
      return {
        id: p.id,
        name: p.name,
        branch: p.branch || "main",
        status: statusMap[rawStatus.toUpperCase()] || rawStatus,
        lastDeployed: p.createdAt ? new Date(p.createdAt).toLocaleString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit"
        }) : "Apr 26, 2025 09:42 AM",
        icon: Globe,
        isDemo: false,
        url: latest?.url || null
      };
    });

    // Merge: Put real projects at the top, followed by demo items that don't collide
    const merged = [...realList];
    defaultList.forEach((d) => {
      if (!merged.some((m) => m.name.toLowerCase() === d.name.toLowerCase())) {
        merged.push(d);
      }
    });

    return merged.slice(0, 6);
  }, [projects]);

  const filteredDeployments = displayDeployments.filter((d) =>
    d.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    d.branch.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const displayName = user?.firstName
    ? `${user.firstName} ${user.lastName || ""}`.trim()
    : "Abebe Kebede";
  const displayRole = user?.role || "Developer";
  const displayGreeting = user?.firstName || "Abebe";

  // Activity chart data (Last 7 days matching screenshot)
  const chartPoints = [
    { day: "Apr 20", count: 2, x: 20, y: 110 },
    { day: "Apr 21", count: 1, x: 80, y: 130 },
    { day: "Apr 22", count: 2, x: 140, y: 115 },
    { day: "Apr 23", count: 4, x: 200, y: 80 },
    { day: "Apr 24", count: 3, x: 260, y: 95 },
    { day: "Apr 25", count: 5, x: 320, y: 65 },
    { day: "Apr 26", count: 6, x: 380, y: 45 }
  ];

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col justify-center items-center bg-[#070c18] text-white">
        <div className="relative">
          <div className="w-12 h-12 rounded-full border-2 border-blue-500/20 border-t-blue-500 animate-spin" />
          <Cloud className="w-5 h-5 text-blue-400 absolute inset-0 m-auto" />
        </div>
        <p className="mt-4 text-xs font-semibold text-slate-400 tracking-wider uppercase">
          Loading EthioCloud Dashboard...
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#070c18] text-slate-100 font-sans flex antialiased selection:bg-blue-600 selection:text-white">
      {/* ── LEFT SIDEBAR ─────────────────────────────────────────────── */}
      <aside className="w-64 flex-shrink-0 bg-[#060a14] border-r border-slate-800/80 flex flex-col justify-between py-5 px-4 sticky top-0 h-screen select-none z-30">
        <div className="space-y-6">
          {/* Brand Logo & Tagline */}
          <Link href="/dashboard" className="flex items-center gap-3 px-2 group">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-700 to-sky-400 flex items-center justify-center text-white shadow-lg shadow-blue-600/30 group-hover:scale-105 transition-transform">
              <Cloud className="w-6 h-6 fill-white text-transparent" />
            </div>
            <div>
              <span className="text-lg font-bold text-white tracking-tight block leading-tight">
                EthioCloud
              </span>
              <span className="text-[11px] font-medium text-slate-400 tracking-wider">
                Build · Deploy · Grow
              </span>
            </div>
          </Link>

          {/* Nav Items */}
          <nav className="space-y-1">
            <NavItem
              icon={Home}
              label="Dashboard"
              active={activeTab === "dashboard"}
              onClick={() => setActiveTab("dashboard")}
            />
            <NavItem
              icon={Boxes}
              label="Applications"
              active={activeTab === "applications"}
              onClick={() => setActiveTab("applications")}
            />
            <NavItem
              icon={Database}
              label="Databases"
              active={activeTab === "databases"}
              href="/databases"
            />
            <NavItem
              icon={HardDrive}
              label="Storage"
              active={activeTab === "storage"}
              href="/storage"
            />
            <NavItem
              icon={Globe}
              label="Domains"
              active={activeTab === "domains"}
              onClick={() => setShowDomainModal(true)}
            />
            <NavItem
              icon={CloudUpload}
              label="Deployments"
              active={activeTab === "deployments"}
              href="/new"
            />
            <NavItem
              icon={Activity}
              label="Monitoring"
              active={activeTab === "monitoring"}
              onClick={() => setActiveTab("monitoring")}
            />
            <NavItem
              icon={FileText}
              label="Logs"
              active={activeTab === "logs"}
              onClick={() => setShowLogsModal(true)}
            />
            <NavItem
              icon={CreditCard}
              label="Billing"
              active={activeTab === "billing"}
              onClick={() => setShowPlanModal(true)}
            />
            <NavItem
              icon={Settings}
              label="Settings"
              active={activeTab === "settings"}
              onClick={() => setActiveTab("settings")}
            />
          </nav>
        </div>

        {/* Bottom Sidebar Box & Country Pill */}
        <div className="space-y-4 pt-4 border-t border-slate-800/60">
          {/* Upgrade to Pro Card */}
          <div className="relative rounded-2xl bg-[#0b162c] border border-blue-500/20 p-4 overflow-hidden group">
            <div className="absolute -top-10 -right-10 w-24 h-24 bg-blue-500/10 rounded-full blur-xl pointer-events-none" />
            <div className="w-8 h-8 rounded-lg bg-blue-600/20 text-blue-400 flex items-center justify-center mb-3 border border-blue-500/30">
              <Zap className="w-4 h-4 fill-blue-400 text-blue-400" />
            </div>
            <h4 className="text-sm font-bold text-white">Upgrade to Pro</h4>
            <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
              Get more resources, custom domains and advanced features.
            </p>
            <button
              onClick={() => setShowPlanModal(true)}
              className="mt-3.5 w-full py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-md shadow-blue-600/30 transition-all text-center block"
            >
              View Plans
            </button>
          </div>

          {/* Ethiopian Region Selector */}
          <div className="flex items-center justify-between px-2 py-1 text-slate-400 hover:text-slate-200 transition-colors cursor-pointer rounded-lg hover:bg-slate-800/40">
            <div className="flex items-center gap-2.5">
              {/* Ethiopian Flag SVG Icon */}
              <div className="w-5 h-5 rounded-full overflow-hidden border border-slate-700/80 shadow-sm flex flex-col flex-shrink-0">
                <div className="h-[33.3%] bg-[#078930]" />
                <div className="h-[33.3%] bg-[#FCDD09] flex items-center justify-center">
                  <div className="w-1.5 h-1.5 rounded-full bg-[#0F47AF]" />
                </div>
                <div className="h-[33.3%] bg-[#DA121A]" />
              </div>
              <span className="text-xs font-medium text-slate-300">
                Ethiopia (Addis Ababa)
              </span>
            </div>
            <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
          </div>
        </div>
      </aside>

      {/* ── MAIN DASHBOARD VIEW ──────────────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0 overflow-y-auto">
        {/* Top Header Bar */}
        <header className="h-16 border-b border-slate-800/80 px-8 flex items-center justify-between sticky top-0 bg-[#070c18]/90 backdrop-blur-md z-20">
          {/* Search Box */}
          <div className="relative w-full max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search applications, databases, domains..."
              className="w-full bg-[#0d1628] border border-slate-800 text-sm text-slate-200 placeholder-slate-500 rounded-xl pl-9 pr-4 py-2 focus:outline-none focus:border-blue-500/80 focus:ring-1 focus:ring-blue-500/40 transition-all"
            />
          </div>

          {/* Right Controls: Notifications & User Profile */}
          <div className="flex items-center gap-5">
            {/* Notification Bell */}
            <div className="relative">
              <button
                onClick={() => setNotificationsOpen(!notificationsOpen)}
                className="w-9 h-9 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-300 hover:text-white hover:border-slate-700 transition relative"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                <span className="w-2 h-2 rounded-full bg-blue-500 absolute top-2 right-2 ring-2 ring-[#070c18]" />
              </button>

              {notificationsOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-[#0c1527] border border-slate-800 rounded-2xl shadow-2xl p-4 z-50 text-xs">
                  <div className="flex justify-between items-center mb-3 pb-2 border-b border-slate-800">
                    <span className="font-bold text-white">Notifications</span>
                    <span className="text-[10px] text-blue-400 cursor-pointer">Mark all as read</span>
                  </div>
                  <div className="space-y-2.5">
                    <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800/60">
                      <p className="font-semibold text-slate-200">🚀 Deploy Success</p>
                      <p className="text-slate-400 text-[11px] mt-0.5">my-website deployed to Addis Ababa edge nodes.</p>
                      <span className="text-[10px] text-slate-500 mt-1 block">10 minutes ago</span>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800/60">
                      <p className="font-semibold text-slate-200">🗄️ Database Backup</p>
                      <p className="text-slate-400 text-[11px] mt-0.5">Automated snapshot created for postgres-db.</p>
                      <span className="text-[10px] text-slate-500 mt-1 block">2 hours ago</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* User Profile Pill */}
            <div className="relative">
              <button
                onClick={() => setProfileDropdownOpen(!profileDropdownOpen)}
                className="flex items-center gap-3 p-1.5 rounded-xl hover:bg-slate-800/40 transition group"
              >
                <div className="w-9 h-9 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-500 flex items-center justify-center text-white font-bold text-xs ring-2 ring-blue-500/20 shadow-md">
                  {displayName
                    .split(" ")
                    .map((n) => n[0])
                    .join("")
                    .slice(0, 2)
                    .toUpperCase() || "AK"}
                </div>
                <div className="text-left hidden sm:block">
                  <p className="text-xs font-bold text-white group-hover:text-blue-400 transition leading-tight">
                    {displayName}
                  </p>
                  <p className="text-[11px] text-slate-400 capitalize">{displayRole}</p>
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-200 transition" />
              </button>

              {profileDropdownOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-[#0c1527] border border-slate-800 rounded-2xl shadow-2xl p-2 z-50 text-xs">
                  <div className="p-3 border-b border-slate-800/80 mb-1">
                    <p className="font-bold text-white truncate">{displayName}</p>
                    <p className="text-[11px] text-slate-400 truncate">{user?.email}</p>
                    <div className="mt-2 flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          user?.emailVerified ? "bg-emerald-400" : "bg-amber-400"
                        }`}
                      />
                      <span className="text-[10px] font-semibold text-slate-300">
                        {user?.emailVerified ? "Verified Account" : "Unverified"}
                      </span>
                    </div>
                  </div>
                  <Link
                    href="/dashboard"
                    onClick={() => setProfileDropdownOpen(false)}
                    className="flex items-center gap-2 px-3 py-2 text-slate-300 hover:text-white hover:bg-slate-800/60 rounded-lg transition"
                  >
                    <UserIcon className="w-4 h-4 text-slate-400" />
                    Profile & Settings
                  </Link>
                  <button
                    onClick={() => {
                      setProfileDropdownOpen(false);
                      setShowPlanModal(true);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 text-slate-300 hover:text-white hover:bg-slate-800/60 rounded-lg transition text-left"
                  >
                    <Crown className="w-4 h-4 text-amber-400" />
                    Upgrade Plan
                  </button>
                  <div className="border-t border-slate-800/80 my-1" />
                  <button
                    onClick={handleLogout}
                    className="w-full flex items-center gap-2 px-3 py-2 text-red-400 hover:text-red-300 hover:bg-red-500/10 rounded-lg transition text-left"
                  >
                    <LogOut className="w-4 h-4" />
                    Log Out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* ── UNVERIFIED WARNING BANNER (IF APPLICABLE) ─────────────── */}
        {user && !user.emailVerified && (
          <div className="mx-8 mt-6 bg-amber-500/10 border border-amber-500/30 rounded-2xl px-5 py-3.5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 text-amber-300 text-xs">
              <Shield className="w-4 h-4 flex-shrink-0 text-amber-400" />
              <span>
                Verify your email address (<strong>{user.email}</strong>) to unlock live cloud deployments & production databases.
              </span>
            </div>
            <LinkToVerify email={user.email} />
          </div>
        )}

        {/* ── PAGE CONTENT ────────────────────────────────────────── */}
        <div className="p-8 space-y-6">
          {/* Welcome Header */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2">
                Welcome back, {displayGreeting} <span className="inline-block animate-pulse">👋</span>
              </h1>
              <p className="text-xs text-slate-400 mt-1">
                Here&apos;s what&apos;s happening with your applications and infrastructure today.
              </p>
            </div>

            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2 text-slate-400 text-xs">
                <Calendar className="w-4 h-4 text-slate-400" />
                <div className="text-right">
                  <p className="font-semibold text-slate-200 leading-tight">Apr 26, 2025</p>
                  <p className="text-[10px] text-slate-500">Last updated 10:24 AM</p>
                </div>
              </div>

              <button
                onClick={handleDeployClick}
                className="flex items-center gap-2 bg-blue-600 hover:bg-blue-500 active:scale-95 text-white font-medium text-xs px-4 py-2.5 rounded-xl shadow-lg shadow-blue-600/30 transition-all cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>New Deployment</span>
              </button>
            </div>
          </div>

          {/* ── 4 STAT METRIC CARDS ──────────────────────────────────── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* 1. Total Applications */}
            <StatCard
              icon={Boxes}
              iconBg="bg-blue-600/20 text-blue-400 border border-blue-500/30"
              title="Total Applications"
              value={projects.length > 0 ? String(projects.length) : "5"}
              trend="↑ 2 this week"
              trendColor="text-emerald-400"
              strokeColor="#38bdf8"
              sparkPath="M0 25 Q 25 22, 50 18 T 100 12 T 150 15 T 200 4"
            />

            {/* 2. Running Deployments */}
            <StatCard
              icon={CloudUpload}
              iconBg="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
              title="Running Deployments"
              value="4"
              trend="↑ 1 this week"
              trendColor="text-emerald-400"
              strokeColor="#10b981"
              sparkPath="M0 25 Q 30 25, 70 20 T 130 10 T 170 12 T 200 6"
            />

            {/* 3. Databases */}
            <StatCard
              icon={Database}
              iconBg="bg-purple-500/20 text-purple-400 border border-purple-500/30"
              title="Databases"
              value="3"
              trend="↑ 1 this week"
              trendColor="text-purple-400"
              strokeColor="#a855f7"
              sparkPath="M0 25 Q 35 25, 75 18 T 120 22 T 160 14 T 200 8"
            />

            {/* 4. Domains */}
            <StatCard
              icon={Globe}
              iconBg="bg-cyan-500/20 text-cyan-400 border border-cyan-500/30"
              title="Domains"
              value="2"
              trend="↑ 0 this week"
              trendColor="text-cyan-400"
              strokeColor="#06b6d4"
              sparkPath="M0 25 Q 40 25, 80 20 T 140 24 T 170 18 T 200 12"
            />
          </div>

          {/* ── 2 COLUMN MAIN CONTENT ─────────────────────────────────── */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* ── LEFT COLUMN (Deployments Table + Charts) ── */}
            <div className="lg:col-span-8 space-y-6">
              {/* Application Deployments Table */}
              <div className="bg-[#0b1325] border border-slate-800/80 rounded-2xl p-5 shadow-xl">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-sm font-bold text-white tracking-tight">
                      Application Deployments
                    </h2>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Overview of your recent deployments
                    </p>
                  </div>
                  <button
                    onClick={() => setActiveTab("applications")}
                    className="text-xs font-semibold text-blue-400 hover:text-blue-300 flex items-center gap-1 transition"
                  >
                    View all <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-800/80 text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
                        <th className="pb-3 pl-2">App Name</th>
                        <th className="pb-3">Branch</th>
                        <th className="pb-3">Status</th>
                        <th className="pb-3">Last Deployed</th>
                        <th className="pb-3 pr-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/50 text-xs">
                      {filteredDeployments.map((app) => {
                        const IconComponent = app.icon || Globe;
                        return (
                          <tr
                            key={app.id}
                            className="hover:bg-slate-800/30 transition-colors group"
                          >
                            <td className="py-3 pl-2">
                              <div className="flex items-center gap-2.5">
                                <div className="w-7 h-7 rounded-lg bg-blue-600/10 border border-blue-500/20 text-blue-400 flex items-center justify-center flex-shrink-0">
                                  <IconComponent className="w-3.5 h-3.5" />
                                </div>
                                <span className="font-semibold text-white group-hover:text-blue-400 transition">
                                  {app.name}
                                </span>
                              </div>
                            </td>
                            <td className="py-3 text-slate-400 font-mono text-[11px]">
                              {app.branch}
                            </td>
                            <td className="py-3">
                              <StatusBadge status={app.status} />
                            </td>
                            <td className="py-3 text-slate-400 text-[11px]">
                              {app.lastDeployed}
                            </td>
                            <td className="py-3 pr-2 text-right">
                              <div className="flex items-center justify-end gap-2">
                                {app.url && (
                                  <a
                                    href={app.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600/40 border border-blue-500/40 text-blue-400 hover:text-white font-semibold text-[11px] transition shadow-sm"
                                    title={`Open ${app.name} live in new tab`}
                                  >
                                    <span>Live App</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                                <button
                                  onClick={() => {
                                    if (app.isDemo) {
                                      alert(`Managing deployment for ${app.name}`);
                                    } else {
                                      window.location.href = `/projects/${app.id}`;
                                    }
                                  }}
                                  className="p-1 rounded-lg hover:bg-slate-700/50 text-slate-400 hover:text-white transition"
                                  title="Project Details"
                                >
                                  <MoreHorizontal className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Bottom Split: Deployment Activity & Recent Activity */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Deployment Activity (Last 7 days) Chart */}
                <div className="bg-[#0b1325] border border-slate-800/80 rounded-2xl p-5 shadow-xl flex flex-col justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-white tracking-tight">
                      Deployment Activity
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">Last 7 days</p>
                  </div>

                  {/* SVG Spline Chart */}
                  <div className="relative mt-4 h-44 w-full">
                    {/* Hover Tooltip */}
                    {hoveredDataPoint && (
                      <div
                        className="absolute -top-3 bg-blue-600 text-white text-[10px] font-bold px-2 py-0.5 rounded shadow pointer-events-none -translate-x-1/2 z-10 transition-all"
                        style={{ left: `${(hoveredDataPoint.x / 400) * 100}%` }}
                      >
                        {hoveredDataPoint.count} deploys ({hoveredDataPoint.day})
                      </div>
                    )}

                    <svg
                      viewBox="0 0 400 150"
                      className="w-full h-full overflow-visible"
                    >
                      <defs>
                        <linearGradient id="chartGradient" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#2563eb" stopOpacity="0.4" />
                          <stop offset="100%" stopColor="#2563eb" stopOpacity="0.0" />
                        </linearGradient>
                      </defs>

                      {/* Horizontal Grid lines with Y-axis numbers */}
                      {[8, 6, 4, 2, 0].map((val, idx) => {
                        const yPos = 20 + idx * 28;
                        return (
                          <g key={val}>
                            <text
                              x="5"
                              y={yPos + 4}
                              className="fill-slate-600 text-[10px] font-mono select-none"
                            >
                              {val}
                            </text>
                            <line
                              x1="25"
                              y1={yPos}
                              x2="395"
                              y2={yPos}
                              stroke="#1e293b"
                              strokeWidth="0.8"
                              strokeDasharray="2 3"
                            />
                          </g>
                        );
                      })}

                      {/* Filled Spline Area */}
                      <path
                        d="M 20 110 C 50 120, 70 130, 80 130 C 110 130, 120 115, 140 115 C 170 115, 180 80, 200 80 C 230 80, 240 95, 260 95 C 290 95, 300 65, 320 65 C 350 65, 360 45, 380 45 L 380 132 L 20 132 Z"
                        fill="url(#chartGradient)"
                      />

                      {/* Smooth Spline Stroke Line */}
                      <path
                        d="M 20 110 C 50 120, 70 130, 80 130 C 110 130, 120 115, 140 115 C 170 115, 180 80, 200 80 C 230 80, 240 95, 260 95 C 290 95, 300 65, 320 65 C 350 65, 360 45, 380 45"
                        fill="none"
                        stroke="#3b82f6"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                      />

                      {/* Chart Data Points */}
                      {chartPoints.map((pt, i) => (
                        <circle
                          key={i}
                          cx={pt.x}
                          cy={pt.y}
                          r="3.5"
                          className="fill-blue-400 stroke-[#070c18] stroke-[2px] cursor-pointer hover:r-5 hover:fill-white transition-all"
                          onMouseEnter={() => setHoveredDataPoint(pt)}
                          onMouseLeave={() => setHoveredDataPoint(null)}
                        />
                      ))}
                    </svg>

                    {/* X-axis Day Labels */}
                    <div className="flex justify-between text-[10px] text-slate-500 font-mono mt-1 px-4">
                      {chartPoints.map((p) => (
                        <span key={p.day}>{p.day}</span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Recent Activity Feed */}
                <div className="bg-[#0b1325] border border-slate-800/80 rounded-2xl p-5 shadow-xl flex flex-col justify-between">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-bold text-white tracking-tight">
                      Recent Activity
                    </h3>
                    <button
                      onClick={() => setShowLogsModal(true)}
                      className="text-xs font-semibold text-blue-400 hover:text-blue-300 flex items-center gap-1 transition"
                    >
                      View all <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="space-y-3.5">
                    <ActivityItem
                      icon={CheckCircle2}
                      iconColor="text-emerald-400 bg-emerald-500/10 border-emerald-500/30"
                      title="Application deployed"
                      subtitle="my-website · 2 hours ago"
                    />
                    <ActivityItem
                      icon={CloudUpload}
                      iconColor="text-blue-400 bg-blue-500/10 border-blue-500/30"
                      title="Build completed"
                      subtitle="mobile-app · 4 hours ago"
                    />
                    <ActivityItem
                      icon={Database}
                      iconColor="text-cyan-400 bg-cyan-500/10 border-cyan-500/30"
                      title="Database created"
                      subtitle="postgres-db · 6 hours ago"
                    />
                    <ActivityItem
                      icon={Globe}
                      iconColor="text-sky-400 bg-sky-500/10 border-sky-500/30"
                      title="Domain configured"
                      subtitle="example.com · 1 day ago"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* ── RIGHT COLUMN (Resource Usage, Quick Actions, Your Plan) ── */}
            <div className="lg:col-span-4 space-y-6">
              {/* Resource Usage Card */}
              <div className="bg-[#0b1325] border border-slate-800/80 rounded-2xl p-5 shadow-xl space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-white tracking-tight">
                    Resource Usage
                  </h3>
                  <button className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-white transition">
                    This month <ChevronDown className="w-3 h-3" />
                  </button>
                </div>

                <div className="space-y-4">
                  {/* CPU Usage */}
                  <ResourceBar
                    icon={Cpu}
                    label="CPU"
                    percent={32}
                    color="bg-blue-500"
                    iconBg="bg-blue-500/10 text-blue-400 border border-blue-500/20"
                  />

                  {/* Memory Usage */}
                  <ResourceBar
                    icon={Layers}
                    label="Memory"
                    percent={48}
                    color="bg-emerald-400"
                    iconBg="bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                  />

                  {/* Storage Usage */}
                  <ResourceBar
                    icon={HardDrive}
                    label="Storage"
                    percent={64}
                    color="bg-purple-500"
                    iconBg="bg-purple-500/10 text-purple-400 border border-purple-500/20"
                  />
                </div>
              </div>

              {/* Quick Actions Card */}
              <div className="bg-[#0b1325] border border-slate-800/80 rounded-2xl p-5 shadow-xl">
                <h3 className="text-sm font-bold text-white tracking-tight mb-3">
                  Quick Actions
                </h3>
                <div className="grid grid-cols-2 gap-2.5">
                  <QuickActionButton
                    icon={CloudUpload}
                    label="Deploy Application"
                    onClick={handleDeployClick}
                    iconColor="text-blue-400"
                  />
                  <QuickActionButton
                    icon={Database}
                    label="Create Database"
                    onClick={handleCreateDbClick}
                    iconColor="text-cyan-400"
                  />
                  <QuickActionButton
                    icon={Globe}
                    label="Add Domain"
                    onClick={() => setShowDomainModal(true)}
                    iconColor="text-sky-400"
                  />
                  <QuickActionButton
                    icon={FileText}
                    label="View Logs"
                    onClick={() => setShowLogsModal(true)}
                    iconColor="text-purple-400"
                  />
                </div>
              </div>

              {/* Your Plan Card */}
              <div className="bg-[#0b1325] border border-slate-800/80 rounded-2xl p-5 shadow-xl space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Crown className="w-4 h-4 text-amber-400" />
                    <h3 className="text-sm font-bold text-white tracking-tight">
                      Your Plan
                    </h3>
                  </div>
                  <button
                    onClick={() => setShowPlanModal(true)}
                    className="text-xs font-semibold text-blue-400 hover:text-blue-300 flex items-center gap-1 transition"
                  >
                    View all <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <p className="text-[11px] text-slate-400 font-medium">
                  1 Application · 1 Database · 1 Domain
                </p>

                {/* Plan Quota Meter */}
                <div className="w-full bg-slate-800/80 rounded-full h-1.5 overflow-hidden">
                  <div className="bg-gradient-to-r from-blue-500 to-indigo-500 h-full w-[35%] rounded-full" />
                </div>

                <div className="flex items-center justify-between text-[11px] pt-1">
                  <span className="text-slate-400">Upgrade for more resources</span>
                  <span className="text-slate-500">···</span>
                </div>

                <button
                  onClick={() => setShowPlanModal(true)}
                  className="w-full py-2 px-3 rounded-xl bg-slate-800/60 hover:bg-slate-700/60 border border-slate-700 text-slate-200 text-xs font-semibold transition"
                >
                  View Plans
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── MODALS (Upgrade to Pro / Domain / Logs) ────────────────────── */}
      {showPlanModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#0c1527] border border-slate-800 rounded-3xl max-w-lg w-full p-6 space-y-5 shadow-2xl relative">
            <button
              onClick={() => setShowPlanModal(false)}
              className="absolute top-5 right-5 text-slate-400 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center">
                <Crown className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-white">Upgrade EthioCloud Plan</h3>
                <p className="text-xs text-slate-400">Scale without limits with local payment options (Telebirr, CBE).</p>
              </div>
            </div>

            <div className="space-y-3 pt-2">
              <div className="p-4 rounded-2xl bg-blue-600/10 border border-blue-500/40 flex justify-between items-center">
                <div>
                  <span className="font-bold text-white text-sm">Pro Developer</span>
                  <p className="text-xs text-slate-400">Unlimited apps, 5 DBs, custom domains, 24/7 SLA</p>
                </div>
                <div className="text-right">
                  <span className="font-extrabold text-white text-base">500 ETB</span>
                  <p className="text-[10px] text-slate-400">/ month</p>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 flex justify-between items-center">
                <div>
                  <span className="font-bold text-white text-sm">Business Cloud</span>
                  <p className="text-xs text-slate-400">Dedicated compute, VPC isolation, team seats</p>
                </div>
                <div className="text-right">
                  <span className="font-extrabold text-white text-base">2,500 ETB</span>
                  <p className="text-[10px] text-slate-400">/ month</p>
                </div>
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <button
                onClick={() => {
                  alert("🎉 Telebirr & CBE Payment gateway is opening...");
                  setShowPlanModal(false);
                }}
                className="flex-1 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 font-bold text-xs text-white transition shadow-lg shadow-blue-600/30"
              >
                Proceed with Telebirr / CBE
              </button>
              <button
                onClick={() => setShowPlanModal(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-800 text-slate-300 text-xs font-semibold hover:bg-slate-800 transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {showDomainModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#0c1527] border border-slate-800 rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl relative">
            <button
              onClick={() => setShowDomainModal(false)}
              className="absolute top-5 right-5 text-slate-400 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-sky-500/10 border border-sky-500/20 text-sky-400 flex items-center justify-center">
                <Globe className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Add Custom Domain</h3>
                <p className="text-xs text-slate-400">Point your .et or global domain to EthioCloud</p>
              </div>
            </div>
            <input
              type="text"
              placeholder="e.g. app.mydomain.et"
              className="w-full bg-[#070c18] border border-slate-800 text-sm text-slate-200 placeholder-slate-500 rounded-xl px-4 py-2.5 focus:outline-none focus:border-blue-500"
            />
            <div className="flex gap-3 pt-2">
              <button
                onClick={() => {
                  alert("Domain added! Please configure CNAME record to point to edge.ethiocloud.et");
                  setShowDomainModal(false);
                }}
                className="flex-1 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 font-bold text-xs text-white transition"
              >
                Save Domain
              </button>
              <button
                onClick={() => setShowDomainModal(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-800 text-slate-300 text-xs font-semibold hover:bg-slate-800 transition"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {showLogsModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#0c1527] border border-slate-800 rounded-3xl max-w-2xl w-full p-6 space-y-4 shadow-2xl relative">
            <button
              onClick={() => setShowLogsModal(false)}
              className="absolute top-5 right-5 text-slate-400 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-purple-500/10 border border-purple-500/20 text-purple-400 flex items-center justify-center">
                <FileText className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Platform Logs & Diagnostics</h3>
                <p className="text-xs text-slate-400">Live streaming cluster logs</p>
              </div>
            </div>
            <div className="bg-[#050811] border border-slate-800 rounded-xl p-4 font-mono text-xs text-slate-300 space-y-1 h-56 overflow-y-auto">
              <p className="text-emerald-400">[2025-04-26 10:24:12] INF edge-gateway: SSL handshake completed for *.ethiocloud.et</p>
              <p className="text-blue-400">[2025-04-26 10:23:45] INF build-worker-03: Artifact compiled for &apos;mobile-app&apos; (12.4s)</p>
              <p className="text-slate-400">[2025-04-26 10:21:00] DB postgres-master: Checkpoint complete; 12 buffers written</p>
              <p className="text-emerald-400">[2025-04-26 10:19:30] INF container-engine: Deployment container healthy (port 3000)</p>
              <p className="text-slate-400">[2025-04-26 10:15:10] INF redis-sentinel: Sentinel heartbeat verified</p>
            </div>
            <div className="flex justify-end pt-2">
              <button
                onClick={() => setShowLogsModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-200 text-xs font-semibold hover:bg-slate-700 transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── SUBCOMPONENTS ─────────────────────────────────────────────────── */

function NavItem({
  icon: Icon,
  label,
  active = false,
  href,
  onClick
}: {
  icon: React.ElementType;
  label: string;
  active?: boolean;
  href?: string;
  onClick?: () => void;
}) {
  const content = (
    <div
      onClick={onClick}
      className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-medium cursor-pointer transition-all ${
        active
          ? "bg-blue-600 text-white shadow-lg shadow-blue-600/30"
          : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/40"
      }`}
    >
      <Icon className={`w-4 h-4 ${active ? "text-white" : "text-slate-400"}`} />
      <span>{label}</span>
    </div>
  );

  if (href) {
    return <Link href={href}>{content}</Link>;
  }

  return content;
}

function StatCard({
  icon: Icon,
  iconBg,
  title,
  value,
  trend,
  trendColor,
  strokeColor,
  sparkPath
}: {
  icon: React.ElementType;
  iconBg: string;
  title: string;
  value: string;
  trend: string;
  trendColor: string;
  strokeColor: string;
  sparkPath: string;
}) {
  return (
    <div className="bg-[#0b1325] border border-slate-800/80 rounded-2xl p-5 shadow-xl relative overflow-hidden flex flex-col justify-between">
      <div className="flex items-start justify-between">
        <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${iconBg}`}>
          <Icon className="w-5 h-5" />
        </div>
      </div>

      <div className="mt-4">
        <p className="text-xs font-medium text-slate-400">{title}</p>
        <p className="text-2xl font-bold text-white tracking-tight mt-1">{value}</p>
        <p className={`text-[11px] font-semibold mt-1 flex items-center gap-1 ${trendColor}`}>
          {trend}
        </p>
      </div>

      {/* Sparkline curve */}
      <div className="mt-2 h-8 w-full overflow-hidden">
        <svg viewBox="0 0 200 30" className="w-full h-full overflow-visible">
          <path
            d={sparkPath}
            fill="none"
            stroke={strokeColor}
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </svg>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const norm = status.toLowerCase();

  if (norm === "live" || norm === "ready") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
        Live
      </span>
    );
  }

  if (norm === "building") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-blue-500/15 text-blue-400 border border-blue-500/30">
        <span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-ping" />
        Building
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30">
      <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
      {status}
    </span>
  );
}

function ActivityItem({
  icon: Icon,
  iconColor,
  title,
  subtitle
}: {
  icon: React.ElementType;
  iconColor: string;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <div className={`w-8 h-8 rounded-xl flex items-center justify-center border flex-shrink-0 ${iconColor}`}>
        <Icon className="w-4 h-4" />
      </div>
      <div>
        <p className="text-xs font-semibold text-white leading-tight">{title}</p>
        <p className="text-[11px] text-slate-400 mt-0.5">{subtitle}</p>
      </div>
    </div>
  );
}

function ResourceBar({
  icon: Icon,
  label,
  percent,
  color,
  iconBg
}: {
  icon: React.ElementType;
  label: string;
  percent: number;
  color: string;
  iconBg: string;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className={`w-6 h-6 rounded-lg flex items-center justify-center ${iconBg}`}>
            <Icon className="w-3.5 h-3.5" />
          </div>
          <span className="text-xs font-semibold text-slate-300">{label}</span>
        </div>
        <span className="text-xs font-bold text-white font-mono">{percent}%</span>
      </div>
      <div className="w-full bg-slate-800/80 rounded-full h-1.5 overflow-hidden">
        <div
          className={`${color} h-full rounded-full transition-all duration-500`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

function QuickActionButton({
  icon: Icon,
  label,
  onClick,
  iconColor
}: {
  icon: React.ElementType;
  label: string;
  onClick: () => void;
  iconColor: string;
}) {
  return (
    <button
      onClick={onClick}
      className="flex flex-col items-center justify-center p-3 rounded-xl bg-slate-900/60 hover:bg-slate-800/60 border border-slate-800/80 hover:border-slate-700 transition group cursor-pointer text-center"
    >
      <div className={`w-9 h-9 rounded-xl bg-slate-800/80 flex items-center justify-center mb-2 group-hover:scale-105 transition-transform ${iconColor}`}>
        <Icon className="w-4 h-4" />
      </div>
      <span className="text-[11px] font-semibold text-slate-300 group-hover:text-white transition leading-tight">
        {label}
      </span>
    </button>
  );
}

function LinkToVerify({ email }: { email: string }) {
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<"idle" | "success" | "error">("idle");

  const handleResend = async () => {
    if (loading || status === "success") return;
    setLoading(true);
    setStatus("idle");
    try {
      await axios.post(`${API_URL}/auth/resend-verification`, { email });
      setStatus("success");
    } catch (error) {
      console.error(error);
      setStatus("error");
    } finally {
      setLoading(false);
    }
  };

  if (status === "success") {
    return (
      <span className="text-xs font-bold text-emerald-400 whitespace-nowrap">
        ✅ Link sent! Check inbox.
      </span>
    );
  }

  return (
    <button
      onClick={handleResend}
      disabled={loading}
      className="text-xs font-bold text-amber-300 hover:text-amber-200 underline whitespace-nowrap disabled:opacity-50"
    >
      {loading ? "Sending..." : "Resend Link"}
    </button>
  );
}
