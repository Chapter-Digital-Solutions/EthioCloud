"use client";

import { useState, useEffect, useCallback } from "react";
import { Check, Loader2, ShieldCheck } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { StatCard } from "../../components/console/StatCard";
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
  };
  plan: PlanItem;
  usage: {
    projectsCount: number;
    databasesCount: number;
    allocatedStorageMb: number;
    usedStorageMb: number;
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
  const [plans, setPlans] = useState<PlanItem[]>([]);
  const [summary, setSummary] = useState<SubscriptionSummary | null>(null);
  const [checkoutMsg, setCheckoutMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [loadingPlan, setLoadingPlan] = useState<string | null>(null);
  const [pendingTx, setPendingTx] = useState<{
    txRef: string;
    planId: string;
    amountEtb: number;
  } | null>(null);

  const loadBilling = useCallback(async () => {
    try {
      const [plansRes, subRes] = await Promise.all([
        api.get<PlanItem[]>("/billing/plans"),
        api.get<SubscriptionSummary>("/billing/subscription"),
      ]);
      setPlans(plansRes.data);
      setSummary(subRes.data);
    } catch (err: unknown) {
      setErrorMsg(extractErrorMessage(err, "Failed to load billing details."));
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
    if (txRef) {
      api
        .get(`/billing/verify/${encodeURIComponent(txRef)}`)
        .then((res) => {
          if (res.data?.verified) {
            setCheckoutMsg(
              `Payment verified via Chapa. Active plan upgraded to ${res.data.planId}.`,
            );
          }
        })
        .catch(() => {})
        .finally(() => {
          window.history.replaceState({}, "", "/billing");
          loadBilling();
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
        provider: "CHAPA",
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

      setPendingTx({
        txRef: data.txRef,
        planId: plan.id,
        amountEtb: data.amountEtb,
      });
      setCheckoutMsg(
        `Chapa sandbox checkout initialized (${data.txRef}, ${data.amountEtb.toLocaleString()} ETB). Complete the sandbox payment to trigger the verified webhook.`,
      );
    } catch (err: unknown) {
      setErrorMsg(extractErrorMessage(err, "Failed to initiate checkout."));
    } finally {
      setLoadingPlan(null);
    }
  };

  const handleCompleteSandbox = async () => {
    if (!pendingTx) return;
    setErrorMsg("");
    setLoadingPlan(pendingTx.planId);
    try {
      const res = await api.post(
        `/billing/sandbox/complete/${encodeURIComponent(pendingTx.txRef)}`,
      );
      if (res.data?.upgraded) {
        setCheckoutMsg(
          `Chapa webhook verified. Plan upgraded and new quotas are now active.`,
        );
        setPendingTx(null);
        await loadBilling();
      }
    } catch (err: unknown) {
      setErrorMsg(extractErrorMessage(err, "Failed to verify sandbox payment."));
    } finally {
      setLoadingPlan(null);
    }
  };

  const activePlanId = summary?.subscription?.planId || "free";

  return (
    <ConsoleShell breadcrumb="Billing">
      <PageContainer>
        <PageHeader
          title="Billing"
          description="Workspace plan quotas and ETB settlement via Chapa (Telebirr, CBE Birr, Cards)."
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

        {errorMsg && (
          <div className="rounded-md border border-[#EF4444]/35 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#EF4444]">
            {errorMsg}
          </div>
        )}

        {checkoutMsg && (
          <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs text-[#10B981] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span>{checkoutMsg}</span>
            {pendingTx && (
              <button
                type="button"
                onClick={handleCompleteSandbox}
                disabled={loadingPlan !== null}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#10B981] text-black font-semibold text-xs cursor-pointer shrink-0"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Complete sandbox payment ({pendingTx.amountEtb} ETB)
              </button>
            )}
          </div>
        )}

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
                  disabled={isCurrent || loadingPlan === plan.id}
                  onClick={() => handleSelectPlan(plan)}
                  className={`w-full h-10 rounded-md text-xs font-semibold cursor-pointer inline-flex items-center justify-center gap-2 ${
                    isCurrent ? "semay-btn-secondary" : "semay-btn-primary"
                  }`}
                >
                  {loadingPlan === plan.id && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  {isCurrent
                    ? "Current plan"
                    : plan.priceEtb === 0
                      ? "Switch to Free"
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
                Verified Chapa settlement transactions.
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
                    <th className="px-5 py-3">Plan</th>
                    <th className="px-5 py-3">Amount</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {summary.payments.map((tx) => (
                    <tr key={tx.id}>
                      <td className="px-5 py-3 font-mono text-[11px] text-[var(--text-primary)]">
                        {tx.txRef}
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
                          {tx.status === "SUCCESS" ? "Paid" : tx.status === "PENDING" ? "Pending" : "Failed"}
                        </span>
                      </td>
                      <td
                        className="px-5 py-3 text-[var(--text-muted)]"
                        title={formatFullDate(tx.createdAt)}
                      >
                        {formatRelativeTime(tx.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="px-6 py-8 text-center text-xs text-[var(--text-muted)]">
              No payment transactions recorded yet.
            </div>
          )}
        </section>
      </PageContainer>
    </ConsoleShell>
  );
}
