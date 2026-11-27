"use client";

import { useEffect, useState, FormEvent } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { api } from "../../lib/api";
import { ConsoleShell } from "../../components/console/ConsoleShell";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

interface ProfileData {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  emailVerified: boolean;
  hasPassword: boolean;
  linkedProviders: string[];
}

export default function SettingsPage() {
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [loading, setLoading] = useState(true);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState("");
  const [profileErr, setProfileErr] = useState("");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [passMsg, setPassMsg] = useState("");
  const [passErr, setPassErr] = useState("");

  const [oauthMsg, setOauthMsg] = useState("");
  const [oauthErr, setOauthErr] = useState("");

  const isPasswordStrong =
    newPassword.length >= 8 &&
    /[A-Z]/.test(newPassword) &&
    /[a-z]/.test(newPassword) &&
    /\d/.test(newPassword) &&
    /[^A-Za-z0-9]/.test(newPassword);

  useEffect(() => {
    const token =
      localStorage.getItem("token") || localStorage.getItem("access_token");
    if (!token) {
      window.location.href = "/login";
      return;
    }

    api
      .get("/auth/profile")
      .then((res) => {
        const data: ProfileData = res.data.data;
        setProfile(data);
        setFirstName(data.firstName || "");
        setLastName(data.lastName || "");
      })
      .catch((err) => {
        if (err?.response?.status === 401) {
          localStorage.clear();
          window.location.href = "/login";
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setProfileMsg("");
    setProfileErr("");
    setSavingProfile(true);
    try {
      const res = await api.patch("/auth/profile", { firstName, lastName });
      const updated = res.data.data;
      localStorage.setItem("user", JSON.stringify(updated));
      setProfile((prev) => (prev ? { ...prev, ...updated } : prev));
      setProfileMsg("Profile updated.");
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setProfileErr(msg || "Failed to update profile.");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPassMsg("");
    setPassErr("");

    if (newPassword !== confirmPassword) {
      setPassErr("Passwords do not match.");
      return;
    }
    if (!isPasswordStrong) {
      setPassErr(
        "Password must be 8+ characters and include uppercase, lowercase, number, and symbol.",
      );
      return;
    }

    setSavingPassword(true);
    try {
      const res = await api.post("/auth/change-password", {
        ...(profile?.hasPassword ? { currentPassword } : {}),
        newPassword,
      });
      setPassMsg(res.data?.message || "Password updated.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setProfile((prev) => (prev ? { ...prev, hasPassword: true } : prev));
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string | string[] } } })
        ?.response?.data?.message;
      setPassErr(Array.isArray(msg) ? msg.join(", ") : msg || "Failed to update password.");
    } finally {
      setSavingPassword(false);
    }
  };

  const handleUnlink = async (provider: "GOOGLE" | "GITHUB") => {
    setOauthMsg("");
    setOauthErr("");
    try {
      const res = await api.delete(`/auth/oauth/${provider}`);
      setOauthMsg(res.data?.message || `${provider} unlinked.`);
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              linkedProviders: prev.linkedProviders.filter((p) => p !== provider),
            }
          : prev,
      );
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setOauthErr(msg || `Could not unlink ${provider}.`);
    }
  };

  const hasGoogle = profile?.linkedProviders.includes("GOOGLE");
  const hasGithub = profile?.linkedProviders.includes("GITHUB");

  return (
    <ConsoleShell breadcrumb="Settings">
      <div className="max-w-3xl space-y-8">
        <section className="space-y-2 pb-6 border-b border-[var(--border-hairline)]">
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
            ACCOUNT &amp; SECURITY
          </p>
          <h1
            className="font-display font-bold tracking-tight text-[var(--text-primary)]"
            style={{
              fontSize: "clamp(1.85rem, 3.2vw, 2.5rem)",
              letterSpacing: "-0.03em",
            }}
          >
            Account{" "}
            <span className="font-serif italic font-normal text-[#10B981]">
              Settings
            </span>
            .
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            Manage your developer profile, password, and linked OAuth providers.
          </p>
        </section>

        {loading ? (
          <div className="space-y-4">
            <div className="h-40 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" />
            <div className="h-40 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" />
          </div>
        ) : (
          <div className="space-y-6">
            {/* 1. Developer Profile */}
            <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5">
              <div>
                <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  Developer Profile
                </h2>
                <p className="font-mono text-xs text-[var(--text-muted)] mt-0.5">
                  {profile?.email}
                </p>
              </div>

              {profileMsg && (
                <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-2.5 text-xs font-mono text-[#10B981] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{profileMsg}</span>
                </div>
              )}

              {profileErr && (
                <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-400 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{profileErr}</span>
                </div>
              )}

              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      First Name
                    </label>
                    <input
                      type="text"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      required
                      className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      Last Name
                    </label>
                    <input
                      type="text"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      required
                      className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingProfile}
                  className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingProfile ? "Saving..." : "Save Profile"}
                </button>
              </form>
            </section>

            {/* 2. Password Management */}
            <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5">
              <div>
                <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  Password Management
                </h2>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  {profile?.hasPassword
                    ? "Update your current account password."
                    : "Set a password so you can also sign in with email."}
                </p>
              </div>

              {passMsg && (
                <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-2.5 text-xs font-mono text-[#10B981]">
                  {passMsg}
                </div>
              )}

              {passErr && (
                <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-400">
                  {passErr}
                </div>
              )}

              <form onSubmit={handleChangePassword} className="space-y-4">
                {profile?.hasPassword && (
                  <div className="space-y-1.5">
                    <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      Current Password
                    </label>
                    <input
                      type="password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      required
                      className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      New Password
                    </label>
                    <input
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      required
                      className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      Confirm Password
                    </label>
                    <input
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      required
                      className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingPassword}
                  className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingPassword ? "Updating..." : "Update Password"}
                </button>
              </form>
            </section>

            {/* 3. Connected OAuth Providers */}
            <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Connected OAuth Providers
              </h2>

              {oauthMsg && (
                <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-2.5 text-xs font-mono text-[#10B981]">
                  {oauthMsg}
                </div>
              )}

              {oauthErr && (
                <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-400">
                  {oauthErr}
                </div>
              )}

              <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-md">
                <div className="px-4 py-3.5 flex items-center justify-between">
                  <div>
                    <p className="font-display text-xs font-semibold text-[var(--text-primary)]">
                      GitHub
                    </p>
                    <p className="font-mono text-[11px] text-[var(--text-muted)]">
                      {hasGithub ? "Connected" : "Not connected"}
                    </p>
                  </div>
                  {hasGithub ? (
                    <button
                      type="button"
                      onClick={() => handleUnlink("GITHUB")}
                      className="h-8 px-3 rounded-md border border-rose-500/30 bg-rose-500/10 text-rose-400 font-mono text-xs cursor-pointer"
                    >
                      Unlink
                    </button>
                  ) : (
                    <a
                      href={`${API_URL}/auth/github`}
                      className="h-8 px-3 rounded-md semay-btn-secondary inline-flex items-center font-mono text-xs"
                    >
                      Connect
                    </a>
                  )}
                </div>

                <div className="px-4 py-3.5 flex items-center justify-between">
                  <div>
                    <p className="font-display text-xs font-semibold text-[var(--text-primary)]">
                      Google
                    </p>
                    <p className="font-mono text-[11px] text-[var(--text-muted)]">
                      {hasGoogle ? "Connected" : "Not connected"}
                    </p>
                  </div>
                  {hasGoogle ? (
                    <button
                      type="button"
                      onClick={() => handleUnlink("GOOGLE")}
                      className="h-8 px-3 rounded-md border border-rose-500/30 bg-rose-500/10 text-rose-400 font-mono text-xs cursor-pointer"
                    >
                      Unlink
                    </button>
                  ) : (
                    <a
                      href={`${API_URL}/auth/google`}
                      className="h-8 px-3 rounded-md semay-btn-secondary inline-flex items-center font-mono text-xs"
                    >
                      Connect
                    </a>
                  )}
                </div>
              </div>
            </section>
          </div>
        )}
      </div>
    </ConsoleShell>
  );
}
