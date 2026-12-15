"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Bitcoin, LoaderCircle, Pickaxe, RefreshCw } from "lucide-react";
import {
  claimMiningRewardAction,
  getMiningTierProgressAction,
  getMiningStatusAction,
  type MiningStatus,
} from "@/app/mining/actions";
import { ACCOUNT_UPDATED_EVENT } from "@/lib/supabase/account-events";
import type { MiningTierProgress } from "@/lib/supabase/tier-logic";
import { MiningTierCard } from "@/app/mining/mining-tier-card";

function formatCountdown(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${String(hours).padStart(2, "0")}h ${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
}

type SessionElapsedAnchor = {
  elapsedSeconds: number;
  capturedAt: number;
};

export function MiningPanel() {
  const [status, setStatus] = useState<MiningStatus | null>(null);
  const [tierProgress, setTierProgress] = useState<MiningTierProgress | null>(null);
  const [tierProgressError, setTierProgressError] = useState("");
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [sessionElapsedAnchor, setSessionElapsedAnchor] = useState<SessionElapsedAnchor | null>(null);
  const [clockNow, setClockNow] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isClaiming, setIsClaiming] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const applyStatus = useCallback((nextStatus: MiningStatus) => {
    setStatus(nextStatus);
    setRemainingSeconds(nextStatus.remainingSeconds);

    if (nextStatus.status === "mining") {
      const capturedAt = performance.now();
      setClockNow(capturedAt);
      setSessionElapsedAnchor({
        elapsedSeconds: Math.max(0, 86_400 - nextStatus.remainingSeconds),
        capturedAt,
      });
    } else {
      setSessionElapsedAnchor(null);
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    const result = await getMiningStatusAction();
    if (!result.ok) {
      setError(result.error);
      return;
    }
    applyStatus(result.data);
    setError("");
  }, [applyStatus]);

  const refreshTierProgress = useCallback(async () => {
    const result = await getMiningTierProgressAction();
    if (!result.ok) {
      setTierProgressError(result.error);
      return;
    }
    setTierProgress(result.data);
    setTierProgressError("");
  }, []);

  useEffect(() => {
    if (status?.status !== "mining") return;
    let active = true;
    const interval = window.setInterval(() => {
      void getMiningStatusAction().then((result) => {
        if (!active) return;
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setStatus(result.data);
        setRemainingSeconds(result.data.remainingSeconds);
        setError("");
      });
    }, 60_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [status?.status, applyStatus]);

  useEffect(() => {
    let active = true;
    void Promise.all([getMiningStatusAction(), getMiningTierProgressAction()])
      .then(([statusResult, tierResult]) => {
        if (!active) return;
        if (statusResult.ok) {
          applyStatus(statusResult.data);
        } else {
          setError(statusResult.error);
        }
        if (tierResult.ok) {
          setTierProgress(tierResult.data);
        } else {
          setTierProgressError(tierResult.error);
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [applyStatus]);

  useEffect(() => {
    const handleAccountUpdate = (event: Event) => {
      const tables = (event as CustomEvent<{ tables?: string[] }>).detail?.tables ?? [];
      const needsStatus = tables.some((table) =>
        table === "deposits"
        || table === "user_packages"
        || table === "withdrawals"
        || table === "mining_sessions"
      ) || (tables.includes("profiles") && !tables.includes("transactions"));

      if (needsStatus) {
        void Promise.all([refreshStatus(), refreshTierProgress()]);
      } else if (tables.some((table) =>
        table === "profiles"
        || table === "transactions"
        || table === "referrals"
        || table === "referral_commissions"
      )) {
        void refreshTierProgress();
      }
    };

    window.addEventListener(ACCOUNT_UPDATED_EVENT, handleAccountUpdate);
    return () => window.removeEventListener(ACCOUNT_UPDATED_EVENT, handleAccountUpdate);
  }, [refreshStatus, refreshTierProgress]);

  useEffect(() => {
    if ((status?.status !== "mining" && status?.status !== "cooldown") || remainingSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setClockNow(performance.now());
      setRemainingSeconds((seconds) => {
        if (seconds <= 1) {
          if (status.status === "cooldown") {
            setStatus((current) => current ? { ...current, status: "ready", remainingSeconds: 0 } : current);
          }
          return 0;
        }
        return seconds - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [status?.status, remainingSeconds > 0]);

  useEffect(() => {
    if (status?.status !== "mining" || remainingSeconds > 0) return;
    void refreshStatus();
  }, [status?.status, remainingSeconds, refreshStatus]);

  async function claimReward() {
    if (isClaiming) return;
    setError("");
    setNotice("");
    setIsClaiming(true);
    try {
      const result = await claimMiningRewardAction();
      if (!result.ok) {
        setError(result.error);
        return;
      }

      if (result.data.status === "mining") {
        applyStatus(result.data);
        setNotice(
          `Mining started at $${result.data.miningSessionDailyReward.toFixed(2)} per day. Your reward will accrue gradually over the next 24 hours.`,
        );
      } else {
        applyStatus(result.data);
      }
      if (result.data.status === "deposit_required") {
        setNotice("Reach $50 in confirmed deposits, available balance, or active wallet-funded packages to unlock Starter mining.");
      }
    } finally {
      setIsClaiming(false);
    }
  }

  const locked = status?.status === "deposit_required";
  const mining = status?.status === "mining";
  const coolingDown = status?.status === "cooldown";
  const canClaim = status?.status === "ready" || status?.status === "claimed";
  const elapsedSeconds = Math.max(
    0,
    Math.min(
      86_400,
      sessionElapsedAnchor
        ? sessionElapsedAnchor.elapsedSeconds + Math.max(0, (clockNow - sessionElapsedAnchor.capturedAt) / 1000)
        : 86_400 - remainingSeconds,
    ),
  );
  const dailySessionYield = status?.miningSessionDailyReward ?? 0.6;
  const sessionStartedAtMs = status?.lastMinedAt ? Date.parse(status.lastMinedAt) : Number.NaN;
  const rateChangedAtMs = status?.miningSessionRateChangedAt
    ? Date.parse(status.miningSessionRateChangedAt)
    : sessionStartedAtMs;
  const elapsedAtRateChange = Number.isFinite(sessionStartedAtMs) && Number.isFinite(rateChangedAtMs)
    ? Math.max(0, Math.min(86_400, (rateChangedAtMs - sessionStartedAtMs) / 1000))
    : 0;
  const rateSegmentDuration = 86_400 - elapsedAtRateChange;
  const rateSegmentElapsed = Math.max(0, elapsedSeconds - elapsedAtRateChange);
  const rateSegmentProgress = rateSegmentDuration > 0
    ? Math.min(1, rateSegmentElapsed / rateSegmentDuration)
    : 1;
  const rateSegmentBase = status?.miningSessionRateBaseCredited ?? 0;
  const accruedTarget = mining
    ? Math.floor(
      (
        rateSegmentBase
        + Math.max(0, dailySessionYield - rateSegmentBase) * rateSegmentProgress
      ) * 1_000_000,
    ) / 1_000_000
    : 0;
  const displayedSessionEarnings = Math.max(
    accruedTarget,
    status?.miningSessionCredited ?? 0,
  );
  const uncreditedAccrual = Math.max(0, accruedTarget - (status?.miningSessionCredited ?? 0));
  const displayedAvailableBalance = (status?.availableBalance ?? 0) + uncreditedAccrual;
  const displayedMiningEarnings = (status?.totalMinedEarnings ?? 0) + uncreditedAccrual;

  if (isLoading) {
    return (
      <section
        aria-busy="true"
        className="mt-7 flex min-h-[28rem] items-center justify-center rounded-2xl border border-white/10 bg-[#10141a]"
      >
        <div role="status" className="flex items-center gap-3 text-sm text-white/60">
          <LoaderCircle aria-hidden="true" size={20} className="animate-spin text-[#a3ff12]" />
          Loading mining data...
        </div>
      </section>
    );
  }

  return (
    <section className="mt-7 overflow-hidden rounded-2xl border border-white/10 bg-[#10141a]">
      <div className="border-b border-white/[0.07] bg-[radial-gradient(ellipse_at_top,rgba(163,255,18,.09),transparent_65%)] p-5 sm:p-7">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#a3ff12]/20 bg-[#a3ff12]/[0.08] text-[#a3ff12]">
            <Bitcoin size={25} />
          </span>
          <div>
            <h2 className="text-lg font-semibold text-white">Daily Bitcoin Mining</h2>
            <p className="mt-1 text-xs text-white/45">Earn up to $5.00 USDT per day based on your qualifying package amount.</p>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-white/[0.07] bg-black/20 p-3">
            <p className="text-xs text-white/45">Confirmed deposits</p>
            <p className="mt-1.5 text-lg font-semibold text-white">
              {status ? `$${status.totalDeposit.toFixed(2)}` : "—"}
            </p>
            <p className="mt-1 text-[10px] text-white/35">Used for mining eligibility</p>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-black/20 p-3">
            <p className="text-xs text-white/45">Active package principal</p>
            <p className="mt-1.5 text-lg font-semibold text-white">
              {status ? `$${status.activePackageAmount.toFixed(2)}` : "—"}
            </p>
            <p className="mt-1 text-[10px] text-white/35">
              {status ? `${status.activePackageCount} active ${status.activePackageCount === 1 ? "package" : "packages"}` : "Package amount"}
            </p>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-black/20 p-3">
            <p className="text-xs text-white/45">Available balance</p>
            <p className="mt-1.5 text-lg font-semibold text-white">
              {status ? `$${displayedAvailableBalance.toFixed(6)}` : "—"}
            </p>
            <p className="mt-1 text-[10px] text-white/35">{mining ? "Includes current session accrual" : "Spendable USDT; excludes package principal"}</p>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-black/20 p-3">
            <p className="text-xs text-white/45">Lifetime mining rewards</p>
            <p className="mt-1.5 text-lg font-semibold text-[#a3ff12]">
              {status ? `$${displayedMiningEarnings.toFixed(6)}` : "—"}
            </p>
            <p className="mt-1 text-[10px] text-white/35">USDT balance credits</p>
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-[#a3ff12]/15 bg-[#a3ff12]/[0.045] px-4 py-3">
          <p className="text-sm font-medium text-white">A simple way to earn daily</p>
          <p className="mt-1 text-xs leading-5 text-white/55">
            Mining eligibility uses confirmed deposits, available balance, or principal in a wallet-funded package. Activation does not start mining; tap <span className="font-semibold text-[#c8ff80]">Start Daily Mining</span> to begin a manual 24-hour session. Mining tiers no longer require referrals.
          </p>
        </div>
        <MiningTierCard progress={tierProgress} error={tierProgressError} />
      </div>

      <div className="p-5 sm:p-7">
        {locked && (
          <p role="status" className="mb-4 rounded-xl border border-amber-300/15 bg-amber-300/[0.05] px-3 py-2.5 text-sm leading-5 text-amber-100/80">
            {status.totalDeposit < 50 && status.availableBalance < 50 && status.balanceFundedPackageAmount < 50
              ? "Starter mining requires $50 in confirmed deposits, available balance, or an active wallet-funded package."
              : "You have not met the Starter mining requirement yet. Reach $50 in qualifying funds to qualify."}
          </p>
        )}
        {coolingDown && (
          <p role="status" className="mb-4 rounded-xl border border-white/10 bg-white/[0.035] px-3 py-2.5 text-center text-sm text-white/70">
            Next Mining in: <span className="font-mono font-semibold text-[#a3ff12]">{formatCountdown(remainingSeconds)}</span>
          </p>
        )}
        {mining && (
          <div role="status" className="mb-4 rounded-xl border border-[#a3ff12]/15 bg-[#a3ff12]/[0.045] px-3 py-3 text-center">
            <p className="text-sm text-white/75">Your daily reward is accruing</p>
            <p className="mt-1 font-mono text-sm font-semibold text-[#a3ff12]">
              Session ends in {formatCountdown(remainingSeconds)}
            </p>
            <p className="mt-1 text-xs text-white/50">
              Daily reward target: ${dailySessionYield.toFixed(2)} for this 24-hour session
            </p>
            <p className="mt-1 text-[10px] leading-4 text-white/40">
              The session rate follows your current package tier when it can be adjusted without reducing already credited earnings.
            </p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-[#a3ff12] transition-[width] duration-1000"
                style={{ width: `${Math.min(100, (elapsedSeconds / 86_400) * 100)}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-white/45">
              Earned this session: ${displayedSessionEarnings.toFixed(6)} / ${dailySessionYield.toFixed(2)} USDT
            </p>
          </div>
        )}
        {error && (
          <p role="alert" className="mb-4 rounded-xl border border-red-400/20 bg-red-400/[0.06] px-3 py-2.5 text-sm text-red-300">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="mb-4 rounded-xl border border-[#a3ff12]/15 bg-[#a3ff12]/[0.06] px-3 py-2.5 text-sm text-[#c8ff80]">
            {notice}
          </p>
        )}

        {locked ? (
          <Link
            href="/recharge"
            className="flex h-12 w-full items-center justify-center rounded-full bg-white/10 px-4 text-sm font-semibold text-white/50"
          >
            Deposit to Start Mining
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => void claimReward()}
            disabled={isLoading || isClaiming || coolingDown || !canClaim}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#a3ff12] px-4 text-sm font-bold text-[#10140b] transition hover:bg-[#bcff58] disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/45"
          >
            {isClaiming
              ? <LoaderCircle size={17} className="animate-spin" />
              : coolingDown
                ? <RefreshCw size={16} />
                : <Pickaxe size={17} />}
            {isClaiming
                ? "Starting mining..."
                : mining
                  ? `Reward accruing · ${formatCountdown(remainingSeconds)}`
                : coolingDown
                  ? `Next Mining in: ${formatCountdown(remainingSeconds)}`
                : "Start Daily Mining"}
          </button>
        )}

        <p className="mt-3 text-center text-[10px] leading-4 text-white/35">
          Start each 24-hour session manually. Your reward accrues over time and is credited gradually while the session is active.
        </p>
        <button
          type="button"
          onClick={() => void Promise.all([refreshStatus(), refreshTierProgress()])}
          disabled={isLoading || isClaiming}
          className="mx-auto mt-3 flex items-center gap-1.5 text-xs text-white/40 transition hover:text-[#a3ff12] disabled:opacity-40"
        >
          <RefreshCw size={12} />
          Refresh status
        </button>
      </div>
    </section>
  );
}
