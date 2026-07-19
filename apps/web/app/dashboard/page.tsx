"use client";

import { useEffect, useState } from "react";
import axios from "axios";
import Link from "next/link";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  emailVerified: boolean;
}

export default function Dashboard() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem("token");
    const userData = localStorage.getItem("user");

    if (!token || !userData) {
      window.location.href = "/login";
      return;
    }

    try {
      setUser(JSON.parse(userData));
    } catch {
      localStorage.clear();
      window.location.href = "/login";
    } finally {
      setLoading(false);
    }
  }, []);

  const handleLogout = () => {
    localStorage.clear();
    window.location.href = "/login";
  };

  const executeRestrictedAction = (actionName: string) => {
    if (!user) return;
    if (!user.emailVerified) {
      alert(`⚠️ Action Blocked: You must verify your email address to ${actionName}.`);
      return;
    }
    alert(`🎉 Success: ${actionName} initiated!`);
  };

  if (loading) {
    return (
      <div className="min-h-[calc(100vh-4rem)] flex justify-center items-center bg-slate-50">
        <svg className="animate-spin h-10 w-10 text-purple-600" viewBox="0 0 24 24" fill="none">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
        </svg>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-slate-50">
      
      {/* ── UNVERIFIED WARNING BANNER ────────────────────── */}
      {user && !user.emailVerified && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-3 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-amber-800">
              <svg className="w-5 h-5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
              <p className="text-sm font-semibold">
                Verify your email address to unlock full cloud capabilities (Deploying, Databases, Billing).
              </p>
            </div>
            <LinkToVerify email={user.email} />
          </div>
        </div>
      )}

      {/* ── MAIN DASHBOARD CONTAINER ─────────────────────── */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        
        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 mb-10 pb-8 border-b border-slate-200">
          <div>
            <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight">Dashboard</h1>
            <p className="text-slate-500 text-sm mt-1">Welcome back, {user?.firstName} {user?.lastName}</p>
          </div>
          <button
            onClick={handleLogout}
            className="self-start h-10 px-5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold text-sm hover:bg-slate-50 transition-colors shadow-sm"
          >
            Log Out
          </button>
        </div>

        {/* Info Grid */}
        <div className="grid md:grid-cols-3 gap-6 mb-10">
          
          {/* Account Details Card */}
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
            <h3 className="font-bold text-slate-900 text-base mb-4">Account Profile</h3>
            <div className="space-y-3.5">
              <div>
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Email</p>
                <p className="text-sm font-bold text-slate-700 mt-0.5">{user?.email}</p>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Status</p>
                <div className="flex items-center gap-2 mt-1">
                  <span className={`w-2.5 h-2.5 rounded-full ${user?.emailVerified ? "bg-emerald-500" : "bg-amber-400"}`}></span>
                  <span className="text-sm font-bold text-slate-700">
                    {user?.emailVerified ? "Verified User" : "Unverified (Pending)"}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Quick Actions Card */}
          <div className="md:col-span-2 bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
            <h3 className="font-bold text-slate-900 text-base mb-4">Quick Cloud Deployments</h3>
            
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              
              {/* Deploy Action */}
              <button
                onClick={() => executeRestrictedAction("Deploy Cloud Application")}
                className={`flex flex-col items-center justify-center p-4 border rounded-xl transition-all ${
                  user?.emailVerified 
                    ? "border-purple-200 bg-purple-50/50 hover:bg-purple-50 text-purple-700 hover:border-purple-300"
                    : "border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed opacity-60"
                }`}
              >
                <span className="text-2xl mb-2">🚀</span>
                <span className="text-sm font-bold">Deploy App</span>
              </button>

              {/* Database Action */}
              <button
                onClick={() => executeRestrictedAction("Create Database")}
                className={`flex flex-col items-center justify-center p-4 border rounded-xl transition-all ${
                  user?.emailVerified 
                    ? "border-indigo-200 bg-indigo-50/50 hover:bg-indigo-50 text-indigo-700 hover:border-indigo-300"
                    : "border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed opacity-60"
                }`}
              >
                <span className="text-2xl mb-2">🗄️</span>
                <span className="text-sm font-bold">New DB</span>
              </button>

              {/* Billing Action */}
              <button
                onClick={() => executeRestrictedAction("Open Billing Console")}
                className={`flex flex-col items-center justify-center p-4 border rounded-xl transition-all ${
                  user?.emailVerified 
                    ? "border-emerald-200 bg-emerald-50/50 hover:bg-emerald-50 text-emerald-700 hover:border-emerald-300"
                    : "border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed opacity-60"
                }`}
              >
                <span className="text-2xl mb-2">💳</span>
                <span className="text-sm font-bold">Billing</span>
              </button>

              {/* Team Action */}
              <button
                onClick={() => executeRestrictedAction("Invite Team Member")}
                className={`flex flex-col items-center justify-center p-4 border rounded-xl transition-all ${
                  user?.emailVerified 
                    ? "border-pink-200 bg-pink-50/50 hover:bg-pink-50 text-pink-700 hover:border-pink-300"
                    : "border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed opacity-60"
                }`}
              >
                <span className="text-2xl mb-2">👥</span>
                <span className="text-sm font-bold">Invite Team</span>
              </button>

            </div>
          </div>

        </div>

      </div>

    </div>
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
    return <span className="text-sm font-bold text-emerald-700 whitespace-nowrap">✅ Email resent! Check your inbox.</span>;
  }

  return (
    <button 
      onClick={handleResend}
      disabled={loading}
      className="text-sm font-bold text-amber-800 hover:text-amber-900 underline whitespace-nowrap disabled:opacity-50 disabled:no-underline"
    >
      {loading ? "Sending..." : "Resend Verification Link"}
    </button>
  );
}
