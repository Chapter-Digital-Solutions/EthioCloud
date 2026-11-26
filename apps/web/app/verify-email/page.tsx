"use client";

import { useEffect, useRef, useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import axios from "axios";
import Link from "next/link";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

function VerifyEmailContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token");
  const code = searchParams.get("code");
  const oauth = searchParams.get("oauth");
  const initialEmail = searchParams.get("email") || "";

  const [emailInput, setEmailInput] = useState(initialEmail);
  const [otpInput, setOtpInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState<"loading" | "otp" | "success" | "error">(
    token || (oauth === "true" && code) ? "loading" : "otp",
  );
  const [errorMsg, setErrorMsg] = useState("");
  const ranRef = useRef(false);

  useEffect(() => {
    if (ranRef.current) return;
    if (!token && !(oauth === "true" && code)) {
      return;
    }
    ranRef.current = true;

    const verify = async () => {
      try {
        if (oauth === "true" && code) {
          const response = await axios.post(`${API_URL}/auth/oauth/exchange`, { code });
          const { access_token, refresh_token, user } = response.data.data;

          localStorage.setItem("token", access_token);
          if (refresh_token) localStorage.setItem("refresh_token", refresh_token);
          localStorage.setItem("user", JSON.stringify(user));

          setStatus("success");
          setTimeout(() => {
            window.location.href = "/dashboard";
          }, 1500);
        } else if (oauth === "true" && token) {
          const res = await axios.get(`${API_URL}/auth/profile`, {
            headers: { Authorization: `Bearer ${token}` }
          });

          if (res.data.success) {
            localStorage.setItem("token", token);
            localStorage.setItem("user", JSON.stringify(res.data.data));
            setStatus("success");
            setTimeout(() => {
              window.location.href = "/dashboard";
            }, 1500);
          } else {
            throw new Error("Invalid OAuth Profile response");
          }
        } else {
          // Standard verification link click
          await axios.get(`${API_URL}/auth/verify?token=${token}`);

          setStatus("success");
          setTimeout(() => {
            window.location.href = "/login?verified=true";
          }, 1500);
        }
      } catch (err: any) {
        setStatus("error");
        setErrorMsg(err.response?.data?.message || "Failed to verify email. The link may have expired.");
      }
    };

    verify();
  }, [token, code, oauth]);

  const handleOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setSubmitting(true);
    try {
      await axios.post(`${API_URL}/auth/verify-otp`, {
        email: emailInput.trim(),
        otp: otpInput.trim(),
      });
      setStatus("success");
      setTimeout(() => {
        window.location.href = "/login?verified=true";
      }, 1200);
    } catch (err: any) {
      setErrorMsg(err.response?.data?.message || "Invalid or expired OTP code.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-slate-50 flex flex-col justify-center items-center p-6">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-3xl p-8 sm:p-12 text-center shadow-xl shadow-slate-200/50">

        {status === "otp" && (
          <div className="text-left">
            <h1 className="text-2xl font-extrabold text-slate-900 mb-2 text-center">Verify your email</h1>
            <p className="text-slate-500 text-sm mb-6 text-center">Enter your email and the 6-digit OTP we sent you.</p>
            {errorMsg && (
              <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm font-medium">
                {errorMsg}
              </div>
            )}
            <form onSubmit={handleOtpSubmit} className="space-y-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">Email</label>
                <input
                  type="email"
                  placeholder="abebe@company.et"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  required
                  className="block w-full h-11 px-4 rounded-xl border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">6-Digit OTP</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="482910"
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ""))}
                  required
                  className="block w-full h-12 px-4 text-center text-2xl font-mono tracking-[0.4em] rounded-xl border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500"
                />
              </div>
              <button
                type="submit"
                disabled={submitting || otpInput.length < 6}
                className="w-full h-11 rounded-xl bg-purple-600 text-white font-bold text-sm hover:bg-purple-700 transition-colors disabled:opacity-60"
              >
                {submitting ? "Verifying..." : "Verify Account"}
              </button>
            </form>
          </div>
        )}

        {status === "loading" && (
          <div className="flex flex-col items-center">
            <svg className="animate-spin h-12 w-12 text-purple-600 mb-6" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
            </svg>
            <h1 className="text-2xl font-extrabold text-slate-900 mb-2">Verifying your account</h1>
            <p className="text-slate-500 text-base">Please wait while we activate your account...</p>
          </div>
        )}

        {status === "success" && (
          <div className="flex flex-col items-center">
            <div className="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center text-3xl mb-6">✅</div>
            <h1 className="text-2xl font-extrabold text-slate-900 mb-2">Email Verified!</h1>
            <p className="text-slate-500 text-base mb-6">Redirecting you to the dashboard...</p>
          </div>
        )}

        {status === "error" && (
          <div className="flex flex-col items-center">
            <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center text-3xl mb-6">❌</div>
            <h1 className="text-2xl font-extrabold text-slate-900 mb-2">Verification Failed</h1>
            <p className="text-red-600 text-sm font-medium mb-8 bg-red-50 border border-red-100 rounded-xl px-4 py-3 w-full">
              {errorMsg}
            </p>
            <div className="flex flex-col gap-3 w-full">
              <Link
                href="/register"
                className="w-full h-11 rounded-xl bg-purple-600 text-white font-bold text-sm flex items-center justify-center hover:bg-purple-700 transition-colors shadow-md shadow-purple-500/10"
              >
                Create another account
              </Link>
              <Link
                href="/login"
                className="w-full h-11 rounded-xl border border-slate-300 bg-white text-slate-700 font-bold text-sm flex items-center justify-center hover:bg-slate-50 transition-colors shadow-sm"
              >
                Back to Sign In
              </Link>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={
      <div className="min-h-[calc(100vh-4rem)] bg-slate-50 flex flex-col justify-center items-center p-6">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-3xl p-8 sm:p-12 text-center shadow-xl shadow-slate-200/50">
          <svg className="animate-spin h-12 w-12 text-purple-600 mb-6 mx-auto" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
          </svg>
          <h1 className="text-2xl font-extrabold text-slate-900 mb-2">Loading verification page</h1>
        </div>
      </div>
    }>
      <VerifyEmailContent />
    </Suspense>
  );
}
