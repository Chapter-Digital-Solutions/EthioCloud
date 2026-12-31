"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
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
import { api, getApiErrorMessage } from "../../lib/api";
import { formatFullDate, formatRelativeTime } from "../../lib/format";
import { SpendGuardPanel } from "../../components/billing/SpendGuardPanel";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "../../lib/site";
import { useLanguage } from "../../lib/i18n";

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
    cancelAtPeriodEnd?: boolean;
  };
  paymentsVisible?: boolean;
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
  return getApiErrorMessage(err, fallback);
}

function formatEtb(amount: number): string {
  return `${amount.toLocaleString("en-US")} ETB`;
}

export default function BillingPage() {
  const { t } = useLanguage();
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
  const [billingLoading, setBillingLoading] = useState(true);
  const [historySearch, setHistorySearch] = useState("");
  const [historyStatus, setHistoryStatus] = useState("ALL");
  const [historySort, setHistorySort] = useState<"newest" | "oldest" | "amountDesc" | "amountAsc">("newest");
  const [invoiceNumbers, setInvoiceNumbers] = useState<Record<string, string>>({});
  const [intendedPlan, setIntendedPlan] = useState<string | null>(null);

  useEffect(() => {
    const stored = localStorage.getItem("semay_intended_plan");
    if (stored && stored !== "free") setIntendedPlan(stored);
  }, []);

  const loadBilling = useCallback(async () => {
    try {
      const [plansRes, subRes] = await Promise.all([
        api.get<PlanItem[]>("/billing/plans"),
        api.get<SubscriptionSummary>("/billing/subscription"),
      ]);
      setPlans(plansRes.data);
      setSummary(subRes.data);
      // Invoice numbers for successful payments (best-effort: the ledger
      // below is truthful with or without them).
      api
        .get<Array<{ id: string; invoiceNumber: string }>>("/billing/invoices")
        .then((invRes) => {
          const map: Record<string, string> = {};
          (Array.isArray(invRes.data) ? invRes.data : []).forEach((inv) => {
            if (inv.id && inv.invoiceNumber) map[inv.id] = inv.invoiceNumber;
          });
          setInvoiceNumbers(map);
        })
        .catch(() => setInvoiceNumbers({}));
      return plansRes.data;
    } catch (err: unknown) {
      setErrorMsg(extractErrorMessage(err, "Failed to load billing details."));
      return [] as PlanItem[];
    } finally {
      setBillingLoading(false);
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
          } else {
            setErrorMsg(
              `Payment ${txRef} is not verified yet (status: ${res.data?.status || "PENDING"}). Your plan has not changed. If you completed payment, use Verify in the payment history below in a minute.`,
            );
          }
        })
        .catch((err: unknown) => {
          setErrorMsg(
            extractErrorMessage(
              err,
              "Could not verify the payment you returned from. Your plan has not changed — check payment history below.",
            ),
          );
        })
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
    if (plan.priceEtb > 0 && selectedProvider === "TELEBIRR") {
      const phone = telebirrPhone.trim();
      if (phone && !/^(09|07|\+?251[79])\d{8}$/.test(phone)) {
        setErrorMsg(
          "Enter a valid Ethiopian Telebirr number (e.g. 0911000000), or leave it blank.",
        );
        return;
      }
    }
    if (activePlanId !== plan.id || plan.priceEtb > 0) {
      // Server preview: over-quota warnings, effective timing, no-proration.
      let previewText = "";
      try {
        const preview = await api.get(`/billing/plan-change-preview/${plan.id}`);
        const d = preview.data;
        previewText = [
          d.isRenewal ? `Renew ${plan.name} for another 30 days.` : `Change to ${plan.name}.`,
          `Takes effect: ${d.takesEffect}.`,
          ...(d.warnings || []),
        ].join("\n\n");
      } catch {
        previewText =
          plan.priceEtb > 0
            ? `Pay ${plan.priceEtb.toLocaleString("en-US")} ETB for ${plan.name} (30 days). Fees already paid are not refunded pro-rata.`
            : "Downgrade to Free. Existing resources keep running; new creation uses Free quotas.";
      }
      const mode = selectedProvider === "TELEBIRR" ? telebirrMode : chapaMode;
      if (
        !window.confirm(
          `${previewText}${plan.priceEtb > 0 ? `\n\nVia ${selectedProvider === "TELEBIRR" ? "Telebirr Direct" : "Chapa"}${mode === "sandbox" || mode === "test" ? " (sandbox/test — no real charge)" : ""}.` : ""}`,
        )
      ) {
        return;
      }
    }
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
      if (data.scheduledDowngrade) {
        setPendingTx(null);
        setCheckoutMsg(
          `Downgrade scheduled: ${data.currentPlanId} quotas continue until ${formatFullDate(data.effectiveAt)}, then Free quotas apply. Existing resources keep running. You can undo this with Undo cancellation below.`,
        );
        await loadBilling();
        return;
      }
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

      if (!data.txRef) {
        // Fail closed: no checkout URL and no transaction to complete.
        setErrorMsg(
          "Checkout did not return a payment session, so nothing was charged and your plan is unchanged. Please retry, or contact support if this persists.",
        );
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
      } else {
        setErrorMsg(
          `Sandbox payment ${txRef} was not confirmed as upgraded (status: ${res.data?.status || "unknown"}). Your plan is unchanged.`,
        );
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
    if (
      !window.confirm(
        "Cancel renewal? Paid quotas continue until the end of the period you already paid for, then the workspace moves to Free quotas. Existing resources keep running and nothing is deleted. No pro-rata refund (see Terms). You can undo this before the period ends.",
      )
    ) {
      return;
    }
    setErrorMsg("");
    setCheckoutMsg("");
    setCancellingSub(true);
    try {
      const res = await api.post("/billing/cancel");
      setCheckoutMsg(
        res.data?.cancelAtPeriodEnd
          ? `Renewal cancelled. ${res.data.previousPlanId} quotas stay active until ${formatFullDate(res.data.effectiveAt)}, then Free quotas apply.`
          : `Subscription cancelled (${res.data?.previousPlanId || activePlanId} → Free). Workspace quotas have been updated.`,
      );
      await loadBilling();
    } catch (err: unknown) {
      setErrorMsg(extractErrorMessage(err, "Failed to cancel subscription."));
    } finally {
      setCancellingSub(false);
    }
  };

  const handleResumeSubscription = async () => {
    setErrorMsg("");
    setCancellingSub(true);
    try {
      await api.post("/billing/resume");
      setCheckoutMsg("Scheduled cancellation undone — renew from this page before the period ends to keep paid quotas.");
      await loadBilling();
    } catch (err: unknown) {
      setErrorMsg(extractErrorMessage(err, "Failed to resume subscription."));
    } finally {
      setCancellingSub(false);
    }
  };

  const handleRefundRequest = async (tx: PaymentItem) => {
    const reason = window.prompt(
      `Request a refund for ${formatEtb(tx.amountEtb)} (${tx.txRef})? Refunds are verified and settled manually by support — no money moves automatically. Why do you need a refund?`,
    );
    if (!reason || reason.trim().length < 10) {
      if (reason !== null) setErrorMsg("Please give a reason of at least 10 characters.");
      return;
    }
    try {
      const res = await api.post("/billing/refund-request", { txRef: tx.txRef, reason: reason.trim() });
      setCheckoutMsg(res.data?.message || "Refund request filed. Track it in Help Desk.");
    } catch (err: unknown) {
      setErrorMsg(extractErrorMessage(err, "Failed to file refund request."));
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
      let message = extractErrorMessage(err, "Failed to download invoice PDF.");
      const blobData = (err as { response?: { data?: unknown } })?.response?.data;
      if (blobData instanceof Blob) {
        try {
          const parsed = JSON.parse(await blobData.text()) as {
            message?: string | string[];
          };
          if (Array.isArray(parsed.message)) message = parsed.message.join(", ");
          else if (parsed.message) message = parsed.message;
        } catch {
          // keep generic message
        }
      }
      setErrorMsg(message);
    } finally {
      setDownloadingInvoiceId(null);
    }
  };

  const visiblePayments = useMemo(() => {
    const rows = [...(summary?.payments || [])];
    const q = historySearch.trim().toLowerCase();
    const filtered = rows.filter(
      (tx) =>
        (historyStatus === "ALL" || tx.status === historyStatus) &&
        (!q ||
          [tx.txRef, tx.provider, tx.planId, invoiceNumbers[tx.id] || ""]
            .join(" ")
            .toLowerCase()
            .includes(q)),
    );
    filtered.sort((a, b) =>
      historySort === "amountDesc"
        ? b.amountEtb - a.amountEtb
        : historySort === "amountAsc"
          ? a.amountEtb - b.amountEtb
          : historySort === "oldest"
            ? +new Date(a.createdAt) - +new Date(b.createdAt)
            : +new Date(b.createdAt) - +new Date(a.createdAt),
    );
    return filtered;
  }, [summary?.payments, historySearch, historyStatus, historySort, invoiceNumbers]);

  const exportHistoryCsv = async () => {
    // Full server-side history (the table only shows the latest 10).
    try {
      const res = await api.get("/billing/invoices/export.csv", { responseType: "blob" });
      const url = URL.createObjectURL(new Blob([res.data], { type: "text/csv" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "semay-payment-history.csv";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setErrorMsg(extractErrorMessage(err, "Failed to export payment history CSV."));
    }
  };

  const modeLabel = (mode: string) =>
    mode === "sandbox"
      ? t("billing.modeSandbox")
      : mode === "test"
        ? t("billing.modeTest")
        : mode === "disabled"
          ? t("billing.modeDisabled")
          : t("billing.modeLive");

  const activePlanId = summary?.subscription?.planId || "free";
  const chapaMode = summary?.providers?.chapa?.mode || "sandbox";
  const telebirrMode = summary?.providers?.telebirr?.mode || "sandbox";

  return (
    <ConsoleShell breadcrumb="Billing">
      <PageContainer>
        <div className="flex items-start justify-between gap-3">
          <PageHeader title={t("billing.title")} description={t("billing.sub")} />
          <button
            type="button"
            onClick={() => void loadBilling()}
            disabled={billingLoading}
            className="semay-btn-secondary inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-3 text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            {billingLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
            {t("common.refresh")}
          </button>
        </div>

        {billingLoading && (
          <p className="text-xs text-[var(--text-muted)] inline-flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> {t("billing.loading")}
          </p>
        )}

        <SpendGuardPanel isOwner={isOwner} />

        {summary?.plan && summary?.usage && (
          <section className="grid grid-cols-2 md:grid-cols-4 border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-y md:divide-y-0 md:divide-x divide-[var(--border-hairline)]">
            <StatCard label={t("billing.activePlan")} value={summary.plan.name} />
            <StatCard
              label={t("billing.services")}
              value={`${summary.usage.projectsCount} / ${summary.plan.maxProjects < 0 ? "∞" : summary.plan.maxProjects}`}
              sublabel={
                summary.plan.maxProjects >= 0 &&
                summary.usage.projectsCount >= summary.plan.maxProjects
                  ? t("billing.overQuota")
                  : undefined
              }
            />
            <StatCard
              label={t("billing.databases")}
              value={`${summary.usage.databasesCount} / ${summary.plan.maxDatabases < 0 ? "∞" : summary.plan.maxDatabases}`}
              sublabel={
                summary.plan.maxDatabases >= 0 &&
                summary.usage.databasesCount >= summary.plan.maxDatabases
                  ? t("billing.overQuota")
                  : undefined
              }
            />
            <StatCard
              label={t("billing.storageUsed")}
              value={`${summary.usage.usedStorageMb} / ${summary.plan.maxStorageMb} MB`}
              sublabel={`${summary.usage.allocatedStorageMb} MB ${t("billing.storageAllocated")}${
                summary.usage.usedStorageMb > summary.plan.maxStorageMb
                  ? ` · ${t("billing.overQuota")}`
                  : summary.plan.maxStorageMb > 0 &&
                      summary.usage.usedStorageMb / summary.plan.maxStorageMb >= 0.8
                    ? ` · ${t("billing.nearQuota")}`
                    : ""
              }`}
            />
          </section>
        )}

        {summary?.subscription?.status === "PAST_DUE" && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs text-[var(--text-primary)] space-y-1">
                <p className="font-medium text-amber-300">
                  {t("billing.pastDueTitle")}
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
                {t("billing.subStatus")}:{" "}
                <span className="font-mono text-[var(--text-primary)]">
                  {summary.subscription.status}
                </span>
                {summary.subscription.currentPeriodEnd && (
                  <>
                    {" "}
                    · {t("billing.periodEnds")}{" "}
                    <span className="font-mono text-[var(--text-primary)]">
                      {formatFullDate(summary.subscription.currentPeriodEnd)}
                    </span>
                  </>
                )}
              </div>
              {summary.subscription.cancelAtPeriodEnd ? (
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span className="text-amber-300">
                    Renewal cancelled — paid quotas end{" "}
                    {summary.subscription.currentPeriodEnd
                      ? formatFullDate(summary.subscription.currentPeriodEnd)
                      : "at period end"}
                    , then Free quotas. Existing resources keep running.
                  </span>
                  <button
                    type="button"
                    disabled={cancellingSub}
                    onClick={handleResumeSubscription}
                    className="inline-flex items-center gap-1.5 rounded border border-[#10B981]/40 bg-[#10B981]/10 px-3 py-1.5 text-xs font-medium text-[#10B981] hover:bg-[#10B981]/20 disabled:opacity-50 cursor-pointer"
                  >
                    Undo cancellation
                  </button>
                </span>
              ) : (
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
                {cancellingSub ? t("billing.cancelling") : t("billing.cancelSub")}
              </button>
              )}
            </div>
          )}

        {!isOwner && (
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs text-[var(--text-muted)]">
            {t("billing.youHave")} <span className="font-mono text-[var(--text-primary)]">{role}</span> {t("billing.ownerOnlyNote")}
          </div>
        )}

        {errorMsg && (
          <div role="alert" className="rounded-md border border-[#EF4444]/35 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#EF4444] flex flex-wrap items-center gap-3">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => void loadBilling()}
              className="underline font-medium cursor-pointer min-h-8"
            >
              {t("common.retry")}
            </button>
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
            <span className="font-medium text-[var(--text-primary)]">{t("billing.gateway")}</span>
            <span className="text-[var(--text-muted)] ml-2">
              {t("billing.gatewaySub")}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={chapaMode === "disabled"}
              aria-pressed={selectedProvider === "CHAPA"}
              title={chapaMode === "disabled" ? "Chapa is not configured on this server" : undefined}
              onClick={() => setSelectedProvider("CHAPA")}
              className={`inline-flex min-h-10 items-center gap-2 px-3 py-1.5 rounded text-xs font-medium border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                selectedProvider === "CHAPA"
                  ? "border-[#10B981] bg-[#10B981]/10 text-[var(--text-primary)]"
                  : "border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <CreditCard className="w-3.5 h-3.5 text-[#10B981]" />
              <span>Chapa</span>
              <span className="font-mono text-[12px] text-[var(--text-muted)]">
                {modeLabel(chapaMode)}
              </span>
            </button>
            <button
              type="button"
              disabled={telebirrMode === "disabled"}
              aria-pressed={selectedProvider === "TELEBIRR"}
              title={telebirrMode === "disabled" ? "Telebirr Direct is not configured on this server" : undefined}
              onClick={() => setSelectedProvider("TELEBIRR")}
              className={`inline-flex min-h-10 items-center gap-2 px-3 py-1.5 rounded text-xs font-medium border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                selectedProvider === "TELEBIRR"
                  ? "border-[#10B981] bg-[#10B981]/10 text-[var(--text-primary)]"
                  : "border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Smartphone className="w-3.5 h-3.5 text-[#10B981]" />
              <span>Telebirr Direct</span>
              <span className="font-mono text-[12px] text-[var(--text-muted)]">
                {modeLabel(telebirrMode)}
              </span>
            </button>
          </div>
          {selectedProvider === "TELEBIRR" && (
            <div className="w-full sm:w-auto flex items-center gap-2">
              <label
                htmlFor="telebirr-phone-input"
                className="text-[12px] text-[var(--text-muted)] whitespace-nowrap"
              >
                {t("billing.telebirrPhone")}
              </label>
              <input
                id="telebirr-phone-input"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                maxLength={13}
                value={telebirrPhone}
                onChange={(e) => setTelebirrPhone(e.target.value)}
                placeholder="0911000000"
                className="h-8 w-36 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
              />
            </div>
          )}
        </section>

        {!billingLoading && plans.length === 0 ? (
          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-10 text-center space-y-3">
            <p className="text-sm font-medium text-[var(--text-primary)]">{t("billing.plansFail")}</p>
            <p className="text-xs text-[var(--text-muted)]">
              {t("billing.plansFailSub")}{" "}
              <a className="text-[#10B981] hover:underline" href={SUPPORT_MAILTO}>
                {SUPPORT_EMAIL}
              </a>
              .
            </p>
            <button
              type="button"
              onClick={() => void loadBilling()}
              className="h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer"
            >
              {t("common.retry")}
            </button>
          </section>
        ) : (
        <section className="grid grid-cols-1 md:grid-cols-3 border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-y md:divide-y-0 md:divide-x divide-[var(--border-hairline)]">
          {plans.map((plan) => {
            const isCurrent = activePlanId === plan.id;
            const isIntended =
              !isCurrent &&
              intendedPlan !== null &&
              plan.name.toLowerCase().includes(intendedPlan);
            const features = buildPlanFeatures(plan);
            return (
              <div
                key={plan.id}
                className={`p-6 flex flex-col justify-between gap-6 ${isIntended ? "bg-[#10B981]/5 shadow-[inset_0_0_0_1px_rgba(16,185,129,0.45)]" : ""}`}
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="font-display text-base font-semibold text-[var(--text-primary)]">
                      {plan.name}
                    </span>
                    {isIntended && (
                      <span className="text-[12px] font-medium px-2 py-0.5 rounded border border-[#10B981]/40 bg-[#10B981]/10 text-[#10B981]">
                        You picked this plan
                      </span>
                    )}
                    {isCurrent && (
                      <span className="text-[12px] font-medium px-2 py-0.5 rounded border border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]">
                        {t("billing.current")}
                      </span>
                    )}
                  </div>

                  <div className="flex items-baseline gap-1.5">
                    <span className="font-display text-3xl font-semibold text-[var(--text-primary)]">
                      {plan.priceEtb.toLocaleString("en-US")}
                    </span>
                    <span className="text-xs text-[var(--text-muted)]">
                      {t("billing.perMonth")}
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
                  disabled={!isOwner || (isCurrent && plan.priceEtb === 0) || loadingPlan !== null}
                  onClick={() => handleSelectPlan(plan)}
                  className={`w-full h-10 rounded-md text-xs font-semibold inline-flex items-center justify-center gap-2 ${
                    !isOwner || (isCurrent && plan.priceEtb === 0)
                      ? "semay-btn-secondary opacity-60 cursor-not-allowed"
                      : "semay-btn-primary cursor-pointer"
                  }`}
                >
                  {loadingPlan === plan.id && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  {isCurrent && plan.priceEtb > 0
                    ? summary?.subscription?.status === "PAST_DUE"
                      ? `Renew now — ${plan.priceEtb.toLocaleString("en-US")} ETB`
                      : `Renew / extend 30 days — ${plan.priceEtb.toLocaleString("en-US")} ETB`
                    : isCurrent
                      ? t("billing.currentPlan")
                    : !isOwner
                      ? t("billing.ownerOnlyBtn")
                      : plan.priceEtb === 0
                        ? t("billing.switchFree")
                        : selectedProvider === "TELEBIRR"
                          ? t("billing.payTelebirr")
                          : t("billing.payChapa")}
                </button>
              </div>
            );
          })}
        </section>
        )}

        {/* Payment History Ledger */}
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                {t("billing.history")}
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                {summary?.paymentsVisible === false
                  ? "Payment history and invoices are visible to the workspace OWNER only."
                  : t("billing.historySub")}
              </p>
            </div>
            <span className="text-xs text-[var(--text-muted)]">
              {visiblePayments.length} / {summary?.payments?.length || 0}{" "}
              {t("billing.latestRecords")}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-hairline)] px-5 py-3">
            <input
              type="search"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder={t("billing.searchHistory")}
              aria-label={t("billing.searchHistory")}
              className="h-9 min-w-[200px] flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs text-[var(--text-primary)]"
            />
            <select
              value={historyStatus}
              onChange={(e) => setHistoryStatus(e.target.value)}
              aria-label={t("billing.status")}
              className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)]"
            >
              <option value="ALL">{t("billing.allStatuses")}</option>
              <option value="SUCCESS">{t("billing.paid")}</option>
              <option value="PENDING">{t("billing.pending")}</option>
              <option value="FAILED">{t("billing.failed")}</option>
            </select>
            <select
              value={historySort}
              onChange={(e) => setHistorySort(e.target.value as typeof historySort)}
              aria-label="Sort payment history"
              className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)]"
            >
              <option value="newest">{t("common.sortNewest")}</option>
              <option value="oldest">{t("common.sortOldest")}</option>
              <option value="amountDesc">{t("billing.sortAmountDesc")}</option>
              <option value="amountAsc">{t("billing.sortAmountAsc")}</option>
            </select>
            <button
              type="button"
              onClick={() => void exportHistoryCsv()}
              disabled={!isOwner}
              className="semay-btn-secondary inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {t("common.exportCsv")}
            </button>
            {(historySearch || historyStatus !== "ALL") && (
              <button
                type="button"
                onClick={() => { setHistorySearch(""); setHistoryStatus("ALL"); }}
                className="min-h-9 px-2 text-xs text-[#10B981] underline cursor-pointer"
              >
                {t("common.clearFilters")}
              </button>
            )}
          </div>
          {visiblePayments.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border-hairline)] text-[12px] font-medium text-[var(--text-muted)]">
                  <tr>
                    <th className="px-5 py-3">Transaction ref</th>
                    <th className="px-5 py-3">{t("billing.invoiceNo")}</th>
                    <th className="px-5 py-3">{t("billing.provider")}</th>
                    <th className="px-5 py-3">{t("billing.plan")}</th>
                    <th className="px-5 py-3">{t("billing.amount")}</th>
                    <th className="px-5 py-3">{t("billing.status")}</th>
                    <th className="px-5 py-3">{t("billing.date")}</th>
                    <th className="px-5 py-3 text-right">{t("billing.action")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {visiblePayments.map((tx) => {
                    const isSandboxProvider =
                      tx.provider === "TELEBIRR"
                        ? telebirrMode === "sandbox"
                        : chapaMode === "sandbox";
                    return (
                      <tr key={tx.id}>
                        <td className="px-5 py-3 font-mono text-[12px] text-[var(--text-primary)]">
                          {tx.txRef}
                        </td>
                        <td className="px-5 py-3 font-mono text-[12px] text-[var(--text-secondary)]">
                          {invoiceNumbers[tx.id] || "—"}
                        </td>
                        <td className="px-5 py-3 font-mono text-[12px] text-[var(--text-secondary)]">
                          {tx.provider}
                        </td>
                        <td className="px-5 py-3 capitalize text-[var(--text-primary)]">
                          {tx.planId}
                        </td>
                        <td className="px-5 py-3 text-[var(--text-primary)]">
                          {formatEtb(tx.amountEtb)}
                        </td>
                        <td className="px-5 py-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[12px] font-medium border ${
                              tx.status === "SUCCESS"
                                ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                                : tx.status === "PENDING"
                                  ? "border-amber-500/35 bg-amber-500/10 text-amber-400"
                                  : "border-[#EF4444]/35 bg-[#EF4444]/10 text-[#EF4444]"
                            }`}
                          >
                            {tx.status === "SUCCESS"
                              ? t("billing.paid")
                              : tx.status === "PENDING"
                                ? t("billing.pending")
                                : t("billing.failed")}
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
                            <>
                            <button
                              type="button"
                              disabled={downloadingInvoiceId === tx.id}
                              onClick={() => handleDownloadInvoice(tx.id, tx.txRef)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#10B981] hover:underline cursor-pointer disabled:opacity-50"
                            >
                              {downloadingInvoiceId === tx.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Download className="w-3.5 h-3.5" />
                              )}
                              {downloadingInvoiceId === tx.id ? "Downloading..." : t("billing.invoicePdf")}
                            </button>
                            {isOwner && (
                              <button
                                type="button"
                                onClick={() => void handleRefundRequest(tx)}
                                className="ml-3 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:underline cursor-pointer"
                              >
                                Request refund
                              </button>
                            )}
                            </>
                          ) : tx.status === "PENDING" && isOwner ? (
                            isSandboxProvider ? (
                              <button
                                type="button"
                                disabled={completingTxRef === tx.txRef}
                                onClick={() =>
                                  handleCompleteSandbox(tx.txRef, tx.provider, tx.planId)
                                }
                                className="text-xs font-medium text-[#10B981] hover:underline cursor-pointer disabled:opacity-50"
                              >
                                {completingTxRef === tx.txRef ? "Verifying..." : t("billing.completeSandbox")}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={completingTxRef === tx.txRef}
                                onClick={() =>
                                  handleVerifyTransaction(tx.txRef, tx.provider)
                                }
                                className="text-xs font-medium text-[#10B981] hover:underline cursor-pointer disabled:opacity-50"
                              >
                                {completingTxRef === tx.txRef ? "Checking..." : t("billing.verify")}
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
              {(summary?.payments?.length || 0) === 0
                ? t("billing.noPayments")
                : t("billing.noPaymentsMatch")}
            </div>
          )}
        </section>

        {/* Interactive Sandbox Checkout Modal */}
        {pendingTx && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
            role="dialog"
            aria-modal="true"
            aria-label={`Sandbox checkout for ${pendingTx.planName}`}
            onKeyDown={(e) => {
              if (e.key === "Escape" && !completingTxRef) setPendingTx(null);
            }}
          >
            <div className="w-full max-w-md rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5 shadow-2xl max-h-[calc(100vh-2rem)] overflow-y-auto">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <span className="font-mono text-[12px] uppercase tracking-wider text-[#10B981]">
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
                    {formatEtb(pendingTx.amountEtb)}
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
                    className="w-full h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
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
                  Confirm sandbox payment — no real charge — {formatEtb(pendingTx.amountEtb)}
                </button>
              </div>
            </div>
          </div>
        )}
      </PageContainer>
    </ConsoleShell>
  );
}
