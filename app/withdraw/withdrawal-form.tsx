"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ACCOUNT_UPDATED_EVENT } from "@/lib/supabase/account-events";

type Chain = "TRON" | "BSC";
type Eligibility = {
  miningActive: boolean;
  availableBalance: number;
  hasActivePackage: boolean;
  qualifyingEarnings: number;
  withdrawalUnlocked: boolean;
};

export function WithdrawalForm() {
  const [eligibility, setEligibility] = useState<Eligibility | null>(null);
  const [chain, setChain] = useState<Chain>("TRON");
  const [payoutAddress, setPayoutAddress] = useState("");
  const [amount, setAmount] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const refreshEligibility = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/withdraw", { cache: "no-store" });
      const result: unknown = await response.json();
      if (!response.ok || !isEligibility(result)) {
        setError(getError(result, "Could not check withdrawal eligibility."));
        setEligibility(null);
        return;
      }
      setEligibility(result);
      setError("");
    } catch {
      setError("Could not check withdrawal eligibility. Check your connection and retry.");
      setEligibility(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const handleAccountUpdate = (event: Event) => {
      const tables = (event as CustomEvent<{ tables?: string[] }>).detail?.tables ?? [];
      if (tables.some((table) =>
        table === "deposits"
        || table === "user_packages"
        || table === "withdrawals"
        || table === "referral_commissions"
      )) {
        void refreshEligibility();
      }
    };

    void refreshEligibility();
    window.addEventListener("focus", refreshEligibility);
    window.addEventListener(ACCOUNT_UPDATED_EVENT, handleAccountUpdate);
    return () => {
      window.removeEventListener("focus", refreshEligibility);
      window.removeEventListener(ACCOUNT_UPDATED_EVENT, handleAccountUpdate);
    };
  }, [refreshEligibility]);

  async function submitWithdrawal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setSubmitting(true);

    try {
      const response = await fetch("/api/withdraw", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chain, payoutAddress, amount }),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const responseError = getError(result, "Withdrawal request failed.");
        await refreshEligibility();
        setError(responseError);
        return;
      }

      if (!isWithdrawalSuccess(result)) {
        setError("Withdrawal request returned incomplete confirmation details. Contact support.");
        return;
      }
      const lockedUntil = new Date(result.lockedUntil).toLocaleString();
      setNotice(`Withdrawal queued as pending. Admin approval is available after ${lockedUntil}.`);
      setPayoutAddress("");
      setAmount("");
      await refreshEligibility();
    } catch {
      setError("Withdrawal request failed. Check your connection and retry.");
    } finally {
      setSubmitting(false);
    }
  }

  const locked = !eligibility || !eligibility.withdrawalUnlocked;
  const withdrawalStatus = loading
    ? "Checking..."
    : !eligibility
      ? "Unavailable"
      : eligibility.withdrawalUnlocked
        ? "Unlocked"
        : eligibility.miningActive
          ? "Mining session or cooldown"
          : !eligibility.hasActivePackage
            ? "No active package"
            : eligibility.qualifyingEarnings < 50
              ? `Earn $${(50 - eligibility.qualifyingEarnings).toFixed(2)} more`
              : "Balance below $50 minimum";

  return (
    <section className="mt-7 max-w-2xl rounded-2xl border border-white/10 bg-white/[0.03] p-6">
      <StatusCard label="Withdrawal status" value={withdrawalStatus} />

      {eligibility && !eligibility.withdrawalUnlocked && (
        <p role="status" className="mt-4 rounded-lg border border-amber-400/20 bg-amber-400/5 p-3 text-sm text-amber-200">
          {eligibility.miningActive
            ? "Withdrawals are locked during a mining session and its 24-hour cooldown."
            : !eligibility.hasActivePackage
              ? "Activate a package to begin qualifying for withdrawals."
              : eligibility.qualifyingEarnings < 50
                ? `Earn at least $50 from mining or referral commissions to unlock withdrawals. Qualifying earnings: $${eligibility.qualifyingEarnings.toFixed(2)}.`
                : `Your available balance must be at least $50. Current balance: $${eligibility.availableBalance.toFixed(2)}.`}
        </p>
      )}

      <form onSubmit={submitWithdrawal} className="mt-6 space-y-4">
        <label className="block text-sm text-white/70">
          Network
          <select
            value={chain}
            onChange={(event) => setChain(event.target.value === "BSC" ? "BSC" : "TRON")}
            disabled={locked || submitting}
            className="mt-2 w-full rounded-lg border border-white/15 bg-[#101010] px-3 py-3 text-white disabled:opacity-50"
          >
            <option value="TRON">TRON</option>
            <option value="BSC">BSC</option>
          </select>
        </label>
        <label className="block text-sm text-white/70">
          Payout address
          <input
            value={payoutAddress}
            onChange={(event) => setPayoutAddress(event.target.value)}
            disabled={locked || submitting}
            autoComplete="off"
            required
            className="mt-2 w-full rounded-lg border border-white/15 bg-[#101010] px-3 py-3 text-white disabled:opacity-50"
          />
        </label>
        <label className="block text-sm text-white/70">
          Amount (USD)
          <input
            type="number"
            min="50"
            max={eligibility?.availableBalance}
            step="0.000001"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            disabled={locked || submitting}
            required
            className="mt-2 w-full rounded-lg border border-white/15 bg-[#101010] px-3 py-3 text-white disabled:opacity-50"
          />
          <span className="mt-1 block text-xs text-white/45">
            Available balance: ${eligibility?.availableBalance.toFixed(6) ?? "—"}
          </span>
          <span className="mt-1 block text-xs text-white/45">
            Minimum withdrawal: $50.00
          </span>
        </label>

        {error && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-sm text-red-300">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void refreshEligibility()}
              disabled={loading}
              className="rounded-lg border border-white/15 px-3 py-2 text-white disabled:cursor-wait disabled:opacity-50"
            >
              {loading ? "Checking..." : "Try again"}
            </button>
          </div>
        )}
        {notice && <p role="status" className="text-sm text-emerald-300">{notice}</p>}

        <button
          type="submit"
          disabled={locked || submitting || loading}
          className="w-full rounded-lg bg-[#a3ff12] px-4 py-3 font-semibold text-black disabled:cursor-not-allowed disabled:opacity-40"
        >
          {submitting ? "Submitting..." : "Request withdrawal"}
        </button>
        <p className="text-xs leading-5 text-white/45">
          Requests remain pending for 48 hours before admin approval. Funds are reserved while a request is pending and returned if it is rejected.
        </p>
      </form>
    </section>
  );
}

function StatusCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-white/10 bg-black/20 p-4">
      <p className="text-xs uppercase tracking-wide text-white/45">{label}</p>
      <p className="mt-2 text-sm font-medium text-white">{value}</p>
    </div>
  );
}

function isEligibility(value: unknown): value is Eligibility {
  if (typeof value !== "object" || value === null) return false;
  const result = value as Record<string, unknown>;
  return typeof result.miningActive === "boolean"
    && typeof result.availableBalance === "number"
    && Number.isFinite(result.availableBalance)
    && typeof result.hasActivePackage === "boolean"
    && typeof result.qualifyingEarnings === "number"
    && Number.isFinite(result.qualifyingEarnings)
    && typeof result.withdrawalUnlocked === "boolean";
}

function isWithdrawalSuccess(value: unknown): value is { lockedUntil: string; withdrawalId: string; status: "pending" } {
  if (typeof value !== "object" || value === null) return false;
  const result = value as Record<string, unknown>;
  return typeof result.lockedUntil === "string"
    && Number.isFinite(Date.parse(result.lockedUntil))
    && typeof result.withdrawalId === "string"
    && result.status === "pending";
}

function getError(value: unknown, fallback: string): string {
  if (typeof value === "object" && value !== null) {
    const error = (value as Record<string, unknown>).error;
    if (typeof error === "string") return error;
  }
  return fallback;
}