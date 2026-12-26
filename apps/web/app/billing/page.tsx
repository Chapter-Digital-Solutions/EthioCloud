"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Check,
  Loader2,
  ShieldCheck,
  Smartphone,
  CreditCard,
  X,
  Download,
  AlertTriangle,
  Ban,
} from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { StatCard } from "../../components/console/StatCard";
import { useOrgRole } from "../../hooks/useOrgRole";
import { api } from "../../lib/api";
import { formatFullDate, formatRelativeTime } from "../../lib/format";

interface PlanItem {
  id: string;
  name: string;
  priceEtb: number;
  maxProjects: number;
  maxMemoryMb: number;
  maxCpu: number;
  maxStorageMb: number;
  maxDatabases: number;
  description?: string;
}

interface PaymentItem {
  id: string;
  txRef: string;
  planId: string;
  amountEtb: number;
  currency: string;
  provider: string;
  status: string;
  createdAt: string;
}

interface SubscriptionSummary {
  subscription: {
    id: string;
    planId: string;
    status: string;
    provider: string;
    currentPeriodEnd: string | null;
    gracePeriodEndsAt?: string | null;
    cancelledAt?: string | null;
  };
  plan: PlanItem;
  usage: {
    projectsCount: number;
    databasesCount: number;
    allocatedStorageMb: number;
    usedStorageMb: number;
  };
  providers?: {
    chapa?: { mode: "live" | "test" | "sandbox" | "disabled" };
    telebirr?: { mode: "live" | "sandbox" | "disabled" };
  };
  payments?: PaymentItem[];
}

function buildPlanFeatures(plan: PlanItem): string[] {
  const projLabel =
    plan.maxProjects < 0
      ? "Unlimited services"
      : `${plan.maxProjects} services`;
  const memLabel =
    plan.maxMemoryMb >= 1024
      ? `${plan.maxMemoryMb / 1024} GB RAM per service / ${plan.maxCpu} vCPU`
      : `${plan.maxMemoryMb} MB RAM per service / ${plan.maxCpu} vCPU`;
  const dbLabel =
    plan.maxDatabases < 0
      ? "Unlimited managed databases"
      : plan.maxDatabases === 0
        ? "No managed databases"
        : `${plan.maxDatabases} managed database${plan.maxDatabases === 1 ? "" : "s"}`;
  const storageLabel =
    plan.maxStorageMb >= 1024
      ? `${Math.round(plan.maxStorageMb / 1024)} GB S3 storage`
      : `${plan.maxStorageMb} MB S3 storage`;

  return [projLabel, memLabel, dbLabel, storageLabel];
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (
    typeof err === "object" &&
    err !== null &&
    "response" in err &&
    typeof (err as { response?: { data?: { message?: string } } }).response?.data?.message === "string"
  ) {
    return (err as { response: { data: { message: string } } }).response.data.message;
  }
  return fallback;
}

export default function BillingPage() {
  const { role } = useOrgRole();
  const isOwner = role === "OWNER";

  const [plans, setPlans] = useState<PlanItem[]>([]);
  const [summary, setSummary] = useState<SubscriptionSummary | null>(null);
  const [checkoutMsg, setCheckoutMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [loadingPlan, setLoadingPlan] = useState<string | null>(null);
  const [selectedProvider, setSelectedProvider] = useState<"CHAPA" | "TELEBIRR">("CHAPA");
  const [telebirrPhone, setTelebirrPhone] = useState("");
  const [pendingTx, setPendingTx] = useState<{
    txRef: string;
    planId: string;
    planName: string;
    amountEtb: number;
    provider: "CHAPA" | "TELEBIRR";
  } | null>(null);
  const [completingTxRef, setCompletingTxRef] = useState<string | null>(null);
  const [cancellingSub, setCancellingSub] = useState(false);
  const [downloadingInvoiceId, setDownloadingInvoiceId] = useState<string | null>(null);

  const loadBilling = useCallback(async () => {
    try {
      const [plansRes, subRes] = await Promise.all([
        api.get<PlanItem[]>("/billing/plans"),
        api.get<SubscriptionSummary>("/billing/subscription"),
      ]);
      setPlans(plansRes.data);
      setSummary(subRes.data);
      return plansRes.data;
    } catch (err: unknown) {
      setErrorMsg(extractErrorMessage(err, "Failed to load billing details."));
      return [] as PlanItem[];
    }
  }, []);

  useEffect(() => {
    const token = localStorage.getItem("user");
    if (!token) {
      window.location.href = "/login";
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const txRef = params.get("tx_ref");
    const sandboxTx = params.get("sandbox_tx");
    const urlProvider = params.get("provider");
    const urlPlan = params.get("plan");
    if (txRef) {
      api
        .get(`/billing/verify/${encodeURIComponent(txRef)}`)
        .then((res) => {
          if (res.data?.verified) {
            const provName =
              (res.data?.provider || urlProvider) === "TELEBIRR"
                ? "Telebirr Direct"
                : "Chapa";
            setCheckoutMsg(
              `Payment verified via ${provName}. Active plan upgraded to ${res.data.planId}.`,
            );
          }
        })
        .catch(() => {})
        .finally(() => {
          window.history.replaceState({}, "", "/billing");
          loadBilling();
        });
    } else if (sandboxTx) {
      const prov: "CHAPA" | "TELEBIRR" =
        urlProvider === "TELEBIRR" ? "TELEBIRR" : "CHAPA";
      loadBilling().then((loadedPlans) => {
        const targetPlanId = urlPlan || "starter";
        const matchedPlan = loadedPlans.find((p) => p.id === targetPlanId);
        setPendingTx({
          txRef: sandboxTx,
          planId: targetPlanId,
          planName: matchedPlan?.name || targetPlanId.toUpperCase(),
          amountEtb: matchedPlan?.priceEtb ?? 0,
          provider: prov,
        });
        window.history.replaceState({}, "", "/billing");
      });
    } else {
      loadBilling();
    }
  }, [loadBilling]);

  const handleSelectPlan = async (plan: PlanItem) => {
    setErrorMsg("");
    setCheckoutMsg("");
    setLoadingPlan(plan.id);
    try {
      const res = await api.post("/billing/checkout", {
        planId: plan.id,
        provider: selectedProvider,
        ...(selectedProvider === "TELEBIRR" && telebirrPhone.trim()
          ? { telebirrPhone: telebirrPhone.trim() }
          : {}),
      });
      const data = res.data;
      if (data.upgraded) {
        setPendingTx(null);
        setCheckoutMsg(`Active plan updated to ${plan.name} (0 ETB/mo).`);
        await loadBilling();
        return;
      }

      if (!data.sandbox && data.checkoutUrl?.startsWith("http")) {
        window.location.href = data.checkoutUrl;
        return;
      }

      const activeProv: "CHAPA" | "TELEBIRR" =
        data.provider === "TELEBIRR" ? "TELEBIRR" : selectedProvider;

      setPendingTx({
        txRef: data.txRef,
        planId: plan.id,
        planName: plan.name,
        amountEtb: data.amountEtb,
        provider: activeProv,
      });
    } catch (err: unknown) {
      setErrorMsg(extractErrorMessage(err, "Failed to initiate checkout."));
    } finally {
      setLoadingPlan(null);
    }
  };

  const handleCompleteSandbox = async (
    txRef: string,
    provider: string,
    planId?: string,
  ) => {
    setErrorMsg("");
    setCompletingTxRef(txRef);
    try {
      const res = await api.post(
        `/billing/sandbox/complete/${encodeURIComponent(txRef)}`,
        provider === "TELEBIRR" && telebirrPhone.trim()
          ? { telebirrPhone: telebirrPhone.trim() }
          : {},
      );
      if (res.data?.upgraded) {
        const provLabel = provider === "TELEBIRR" ? "Telebirr Direct" : "Chapa";
        setCheckoutMsg(
          `${provLabel} payment verified (${txRef}). Plan upgraded to ${res.data.planId || planId || "new tier"} and quotas are now active.`,
        );
        setPendingTx(null);
        await loadBilling();
      }
    } catch (err: unknown) {
      setErrorMsg(extractErrorMessage(err, "Failed to verify sandbox payment."));
    } finally {
      setCompletingTxRef(null);
    }
  };

  const handleVerifyTransaction = async (txRef: string, provider: string) => {
    setErrorMsg("");
    setCompletingTxRef(txRef);
    try {
      const res = await api.get(`/billing/verify/${encodeURIComponent(txRef)}`);
      if (res.data?.verified) {
        const provLabel = provider === "TELEBIRR" ? "Telebirr Direct" : "Chapa";
        setCheckoutMsg(
          `${provLabel} payment verified (${txRef}). Active plan upgraded to ${res.data.planId}.`,
        );
        await loadBilling();
      } else {
        setErrorMsg(
          `Transaction ${txRef} is still ${res.data?.status || "PENDING"}. Complete payment on Chapa checkout first, then click Verify.`,
        );
      }
    } catch (err: unknown) {
      setErrorMsg(extractErrorMessage(err, "Failed to verify transaction."));
    } finally {
      setCompletingTxRef(null);
    }
  };

  const handleCancelSubscription = async () => {
    setErrorMsg("");
    setCheckoutMsg("");
    setCancellingSub(true);
    try {
      const res = await api.post("/billing/cancel");
      setCheckoutMsg(
        `Subscription cancelled (${res.data?.previousPlanId || activePlanId} → Free). Workspace quotas have been updated.`,
      );
      await loadBilling();
    } catch (err: unknown) {
      setErrorMsg(extractErrorMessage(err, "Failed to cancel subscription."));
    } finally {
      setCancellingSub(false);
    }
  };

  const handleDownloadInvoice = async (txId: string, txRef: string) => {
    setErrorMsg("");
    setDownloadingInvoiceId(txId);
    try {
      const res = await api.get(
        `/billing/invoices/${encodeURIComponent(txId)}/download?format=pdf`,
        { responseType: "blob" },
      );
      const blob = new Blob([res.data], { type: "application/pdf" });
      const url = window.URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `semay-invoice-${txRef}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setErrorMsg(extractErrorMessage(err, "Failed to download invoice PDF."));
    } finally {
      setDownloadingInvoiceId(null);
    }
  };

  const activePlanId = summary?.subscription?.planId || "free";
  const chapaMode = summary?.providers?.chapa?.mode || "sandbox";
  const telebirrMode = summary?.providers?.telebirr?.mode || "sandbox";

  return (
    <ConsoleShell breadcrumb="Billing">
      <PageContainer>
        <PageHeader
          title="Billing"
          description="Workspace plan quotas and ETB settlement via Chapa or Telebirr Direct."
        />

        {summary?.plan && summary?.usage && (
          <section className="grid grid-cols-2 md:grid-cols-4 border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-y md:divide-y-0 md:divide-x divide-[var(--border-hairline)]">
            <StatCard label="Active plan" value={summary.plan.name} />
            <StatCard
              label="Services"
              value={`${summary.usage.projectsCount} / ${summary.plan.maxProjects < 0 ? "∞" : summary.plan.maxProjects}`}
            />
            <StatCard
              label="Databases"
              value={`${summary.usage.databasesCount} / ${summary.plan.maxDatabases < 0 ? "∞" : summary.plan.maxDatabases}`}
            />
            <StatCard
              label="Storage quota"
              value={`${summary.usage.allocatedStorageMb} / ${summary.plan.maxStorageMb} MB`}
            />
          </section>
        )}

        {summary?.subscription?.status === "PAST_DUE" && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs text-[var(--text-primary)] space-y-1">
                <p className="font-medium text-amber-300">
                  Subscription payment past due — grace period active
                </p>
                <p className="text-[var(--text-secondary)]">
                  Your paid quotas remain active until{" "}
                  <span className="font-mono text-[var(--text-primary)]">
                    {summary.subscription.gracePeriodEndsAt
                      ? formatFullDate(summary.subscription.gracePeriodEndsAt)
                      : "the end of the 3-day grace window"}
                  </span>
                  . Renew below to avoid automatic downgrade to the Free plan.
                </p>
              </div>
            </div>
          </div>
        )}

        {isOwner &&
          activePlanId !== "free" &&
          (summary?.subscription?.status === "ACTIVE" ||
            summary?.subscription?.status === "PAST_DUE") && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs">
              <div className="text-[var(--text-secondary)]">
                Subscription status:{" "}
                <span className="font-mono text-[var(--text-primary)]">
                  {summary.subscription.status}
                </span>
                {summary.subscription.currentPeriodEnd && (
                  <>
                    {" "}
                    · Current period ends{" "}
                    <span className="font-mono text-[var(--text-primary)]">
                      {formatFullDate(summary.subscription.currentPeriodEnd)}
                    </span>
                  </>
                )}
              </div>
              <button
                type="button"
                disabled={cancellingSub}
                onClick={handleCancelSubscription}
                className="inline-flex items-center gap-1.5 rounded border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-1.5 text-xs font-medium text-[#EF4444] hover:bg-[#EF4444]/20 disabled:opacity-50 cursor-pointer"
              >
                {cancellingSub ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Ban className="w-3.5 h-3.5" />
                )}
                {cancellingSub ? "Cancelling..." : "Cancel subscription"}
              </button>
            </div>
          )}

        {!isOwner && (
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs text-[var(--text-muted)]">
            You have <span className="font-mono text-[var(--text-primary)]">{role}</span> access in this workspace. Only workspace owners can change plans or initiate ETB payments.
          </div>
        )}

        {errorMsg && (
          <div className="rounded-md border border-[#EF4444]/35 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#EF4444]">
            {errorMsg}
          </div>
        )}

        {checkoutMsg && (
          <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs text-[#10B981] flex items-center justify-between gap-3">
            <span>{checkoutMsg}</span>
            <button
              type="button"
              onClick={() => setCheckoutMsg("")}
              className="text-[#10B981]/80 hover:text-[#10B981] cursor-pointer"
              aria-label="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Payment provider selector */}
        <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="text-xs">
            <span className="font-medium text-[var(--text-primary)]">Payment gateway</span>
            <span className="text-[var(--text-muted)] ml-2">
              Choose how ETB upgrades are settled.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedProvider("CHAPA")}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded text-xs font-medium border transition-colors cursor-pointer ${
                selectedProvider === "CHAPA"
                  ? "border-[#0EA5E9] bg-[#0EA5E9]/10 text-[var(--text-primary)]"
                  : "border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <CreditCard className="w-3.5 h-3.5 text-[#0EA5E9]" />
              <span>Chapa</span>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {chapaMode}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedProvider("TELEBIRR")}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded text-xs font-medium border transition-colors cursor-pointer ${
                selectedProvider === "TELEBIRR"
                  ? "border-[#0EA5E9] bg-[#0EA5E9]/10 text-[var(--text-primary)]"
                  : "border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Smartphone className="w-3.5 h-3.5 text-[#0EA5E9]" />
              <span>Telebirr Direct</span>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {telebirrMode}
              </span>
            </button>
          </div>
          {selectedProvider === "TELEBIRR" && (
            <div className="w-full sm:w-auto flex items-center gap-2">
              <label
                htmlFor="telebirr-phone-input"
                className="text-[11px] text-[var(--text-muted)] whitespace-nowrap"
              >
                Telebirr MSISDN:
              </label>
              <input
                id="telebirr-phone-input"
                type="tel"
                value={telebirrPhone}
                onChange={(e) => setTelebirrPhone(e.target.value)}
                placeholder="0911000000"
                className="h-8 w-36 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
              />
            </div>
          )}
        </section>

        <section className="grid grid-cols-1 md:grid-cols-3 border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-y md:divide-y-0 md:divide-x divide-[var(--border-hairline)]">
          {plans.map((plan) => {
            const isCurrent = activePlanId === plan.id;
            const features = buildPlanFeatures(plan);
            return (
              <div
                key={plan.id}
                className="p-6 flex flex-col justify-between gap-6"
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="font-display text-base font-semibold text-[var(--text-primary)]">
                      {plan.name}
                    </span>
                    {isCurrent && (
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded border border-[#0EA5E9]/35 bg-[#0EA5E9]/10 text-[#0EA5E9]">
                        Current
                      </span>
                    )}
                  </div>

                  <div className="flex items-baseline gap-1.5">
                    <span className="font-display text-3xl font-semibold text-[var(--text-primary)]">
                      {plan.priceEtb.toLocaleString()}
                    </span>
                    <span className="text-xs text-[var(--text-muted)]">
                      ETB / mo
                    </span>
                  </div>

                  <p className="text-xs text-[var(--text-muted)]">
                    {plan.description}
                  </p>

                  <ul className="space-y-2.5 pt-2 border-t border-[var(--border-hairline)]">
                    {features.map((feat) => (
                      <li
                        key={feat}
                        className="flex items-center gap-2 text-xs text-[var(--text-primary)]"
                      >
                        <Check className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  disabled={!isOwner || isCurrent || loadingPlan === plan.id}
                  onClick={() => handleSelectPlan(plan)}
                  className={`w-full h-10 rounded-md text-xs font-semibold inline-flex items-center justify-center gap-2 ${
                    !isOwner || isCurrent
                      ? "semay-btn-secondary opacity-60 cursor-not-allowed"
                      : "semay-btn-primary cursor-pointer"
                  }`}
                >
                  {loadingPlan === plan.id && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  {isCurrent
                    ? "Current plan"
                    : !isOwner
                      ? "Owner only"
                      : plan.priceEtb === 0
                        ? "Switch to Free"
                        : selectedProvider === "TELEBIRR"
                          ? "Pay with Telebirr Direct"
                          : "Pay with Chapa (Telebirr, CBE Birr, Cards)"}
                </button>
              </div>
            );
          })}
        </section>

        {/* Payment History Ledger */}
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Payment history
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                ETB settlement transactions via Chapa and Telebirr Direct.
              </p>
            </div>
            <span className="text-xs text-[var(--text-muted)]">
              {summary?.payments?.length || 0} records
            </span>
          </div>
          {summary?.payments && summary.payments.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border-hairline)] text-[11px] font-medium text-[var(--text-muted)]">
                  <tr>
                    <th className="px-5 py-3">Transaction ref</th>
                    <th className="px-5 py-3">Provider</th>
                    <th className="px-5 py-3">Plan</th>
                    <th className="px-5 py-3">Amount</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3">Date</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {summary.payments.map((tx) => {
                    const isSandboxProvider =
                      tx.provider === "TELEBIRR"
                        ? telebirrMode === "sandbox"
                        : chapaMode === "sandbox";
                    return (
                      <tr key={tx.id}>
                        <td className="px-5 py-3 font-mono text-[11px] text-[var(--text-primary)]">
                          {tx.txRef}
                        </td>
                        <td className="px-5 py-3 font-mono text-[11px] text-[var(--text-secondary)]">
                          {tx.provider}
                        </td>
                        <td className="px-5 py-3 capitalize text-[var(--text-primary)]">
                          {tx.planId}
                        </td>
                        <td className="px-5 py-3 text-[var(--text-primary)]">
                          {tx.amountEtb.toLocaleString()} {tx.currency}
                        </td>
                        <td className="px-5 py-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                              tx.status === "SUCCESS"
                                ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                                : tx.status === "PENDING"
                                  ? "border-amber-500/35 bg-amber-500/10 text-amber-400"
                                  : "border-[#EF4444]/35 bg-[#EF4444]/10 text-[#EF4444]"
                            }`}
                          >
                            {tx.status === "SUCCESS"
                              ? "Paid"
                              : tx.status === "PENDING"
                                ? "Pending"
                                : "Failed"}
                          </span>
                        </td>
                        <td
                          className="px-5 py-3 text-[var(--text-muted)]"
                          title={formatFullDate(tx.createdAt)}
                        >
                          {formatRelativeTime(tx.createdAt)}
                        </td>
                        <td className="px-5 py-3 text-right">
                          {tx.status === "SUCCESS" ? (
                            <button
                              type="button"
                              disabled={downloadingInvoiceId === tx.id}
                              onClick={() => handleDownloadInvoice(tx.id, tx.txRef)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#0EA5E9] hover:underline cursor-pointer disabled:opacity-50"
                            >
                              {downloadingInvoiceId === tx.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Download className="w-3.5 h-3.5" />
                              )}
                              {downloadingInvoiceId === tx.id ? "Downloading..." : "Invoice (PDF)"}
                            </button>
                          ) : tx.status === "PENDING" && isOwner ? (
                            isSandboxProvider ? (
                              <button
                                type="button"
                                disabled={completingTxRef === tx.txRef}
                                onClick={() =>
                                  handleCompleteSandbox(tx.txRef, tx.provider, tx.planId)
                                }
                                className="text-xs font-medium text-[#0EA5E9] hover:underline cursor-pointer disabled:opacity-50"
                              >
                                {completingTxRef === tx.txRef ? "Verifying..." : "Complete"}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={completingTxRef === tx.txRef}
                                onClick={() =>
                                  handleVerifyTransaction(tx.txRef, tx.provider)
                                }
                                className="text-xs font-medium text-[#0EA5E9] hover:underline cursor-pointer disabled:opacity-50"
                              >
                                {completingTxRef === tx.txRef ? "Checking..." : "Verify"}
                              </button>
                            )
                          ) : (
                            <span className="text-[var(--text-muted)]">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="px-6 py-8 text-center text-xs text-[var(--text-muted)]">
              No payment transactions recorded yet.
            </div>
          )}
        </section>

        {/* Interactive Sandbox Checkout Modal */}
        {pendingTx && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
            <div className="w-full max-w-md rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5 shadow-2xl">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#0EA5E9]">
                    {pendingTx.provider === "TELEBIRR"
                      ? "Telebirr Direct · Sandbox"
                      : "Chapa Checkout · Sandbox"}
                  </span>
                  <h3 className="font-display text-lg font-semibold text-[var(--text-primary)] mt-1">
                    Upgrade to {pendingTx.planName}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingTx(null)}
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  aria-label="Close checkout"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Transaction ref</span>
                  <span className="font-mono text-[var(--text-primary)]">{pendingTx.txRef}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Amount due</span>
                  <span className="font-semibold text-[var(--text-primary)]">
                    {pendingTx.amountEtb.toLocaleString()} ETB
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Billing cycle</span>
                  <span className="text-[var(--text-primary)]">30 days</span>
                </div>
              </div>

              {pendingTx.provider === "TELEBIRR" && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[var(--text-primary)]">
                    Telebirr mobile number (sandbox)
                  </label>
                  <input
                    type="tel"
                    value={telebirrPhone}
                    onChange={(e) => setTelebirrPhone(e.target.value)}
                    placeholder="0911000000"
                    className="w-full h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:border-[#0EA5E9]"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPendingTx(null)}
                  className="semay-btn-secondary h-9 px-4 rounded-md text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={completingTxRef === pendingTx.txRef}
                  onClick={() =>
                    handleCompleteSandbox(
                      pendingTx.txRef,
                      pendingTx.provider,
                      pendingTx.planId,
                    )
                  }
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-[#10B981] text-black font-semibold text-xs cursor-pointer disabled:opacity-60"
                >
                  {completingTxRef === pendingTx.txRef ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  )}
                  Confirm &amp; Pay {pendingTx.amountEtb.toLocaleString()} ETB
                </button>
              </div>
            </div>
          </div>
        )}
      </PageContainer>
    </ConsoleShell>
  );
}
