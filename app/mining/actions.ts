"use server";

import { createAuthenticatedSupabaseClient } from "@/lib/supabase/server";
import {
  getMiningTierProgress,
  type MiningTierProgress,
} from "@/lib/supabase/tier-logic";

export type MiningStatus = {
  status: "ready" | "mining" | "cooldown" | "deposit_required" | "claimed";
  totalDeposit: number;
  activePackageAmount: number;
  activePackageCount: number;
  balanceFundedPackageAmount: number;
  availableBalance: number;
  totalMinedEarnings: number;
  miningSessionCredited: number;
  miningSessionDailyReward: number;
  miningSessionRateChangedAt: string | null;
  miningSessionRateBaseCredited: number;
  lastMinedAt: string | null;
  nextClaimAt: string | null;
  remainingSeconds: number;
};

export type MiningActionResult =
  | { ok: true; data: MiningStatus }
  | { ok: false; error: string };

export type MiningTierProgressActionResult =
  | { ok: true; data: MiningTierProgress }
  | { ok: false; error: string };

function miningRpcErrorMessage(code: string | undefined, functionName: string) {
  if (code === "PGRST202" || code === "42883") {
    return `Supabase cannot find ${functionName}. Apply supabase/migrations/20261213_package_mining_rewards.sql in this project's SQL Editor, then retry. If already applied, refresh the Supabase API schema cache.`;
  }
  return "Could not load mining status. Check the Supabase server log for the database error.";
}

function parseMiningStatus(
  value: unknown,
  availableBalance: number,
  activePackageAmount: number,
  activePackageCount: number,
  balanceFundedPackageAmount: number,
  applyBalanceEligibility = false,
): MiningStatus {
  if (typeof value !== "object" || value === null) {
    throw new Error("Mining service returned an invalid response.");
  }

  const result = value as Record<string, unknown>;
  if (
    !("mining_session_rate_changed_at" in result)
    || !("mining_session_rate_base_credited" in result)
  ) {
    throw new Error(
      "The Supabase mining migration is outdated. Apply supabase/migrations/20261213_package_mining_rewards.sql, then refresh the API schema cache.",
    );
  }
  if (
    (result.status !== "ready" && result.status !== "mining" && result.status !== "cooldown" && result.status !== "deposit_required" && result.status !== "claimed") ||
    typeof result.total_deposit !== "number" ||
    typeof result.total_mined_earnings !== "number" ||
    typeof result.mining_session_credited !== "number" ||
    (result.mining_session_multiplier !== undefined && typeof result.mining_session_multiplier !== "number") ||
    (result.mining_session_rate_changed_at !== null && typeof result.mining_session_rate_changed_at !== "string") ||
    typeof result.mining_session_rate_base_credited !== "number" ||
    (result.last_mined_at !== null && typeof result.last_mined_at !== "string") ||
    (result.next_claim_at !== null && typeof result.next_claim_at !== "string") ||
    typeof result.remaining_seconds !== "number"
  ) {
    throw new Error("Mining service returned an invalid response.");
  }
  if (!Number.isFinite(balanceFundedPackageAmount) || balanceFundedPackageAmount < 0) {
    throw new Error("Balance-funded package amount returned an invalid value.");
  }

  const status = applyBalanceEligibility
    && result.status === "deposit_required"
    && (availableBalance >= 50 || balanceFundedPackageAmount >= 50)
    ? "ready"
    : result.status;

  return {
    status,
    totalDeposit: result.total_deposit,
    activePackageAmount,
    activePackageCount,
    balanceFundedPackageAmount,
    availableBalance,
    totalMinedEarnings: result.total_mined_earnings,
    miningSessionCredited: result.mining_session_credited,
    miningSessionDailyReward: typeof result.mining_session_multiplier === "number"
      ? result.mining_session_multiplier
      : 1,
    miningSessionRateChangedAt: result.mining_session_rate_changed_at,
    miningSessionRateBaseCredited: result.mining_session_rate_base_credited,
    lastMinedAt: result.last_mined_at,
    nextClaimAt: result.next_claim_at,
    remainingSeconds: result.remaining_seconds,
  };
}

async function getAuthenticatedClient() {
  const supabase = await createAuthenticatedSupabaseClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) {
    throw new Error("Sign in to access Bitcoin mining.");
  }
  return { supabase, userId: user.id };
}

async function getAvailableBalance(supabase: Awaited<ReturnType<typeof createAuthenticatedSupabaseClient>>, userId: string) {
  const { data, error } = await supabase
    .from("profiles")
    .select("available_balance")
    .eq("id", userId)
    .maybeSingle<{ available_balance: number | string }>();

  if (error) {
    console.error("Could not load mining account balance:", error.message);
    throw new Error("Could not load your available balance. Please refresh and try again.");
  }
  if (!data) {
    throw new Error("Your account profile could not be found. Please contact support.");
  }

  const balance = Number(data.available_balance);
  if (!Number.isFinite(balance)) {
    throw new Error("Your available balance returned an invalid value.");
  }
  return balance;
}

async function getActivePackageSummary(
  supabase: Awaited<ReturnType<typeof createAuthenticatedSupabaseClient>>,
  userId: string,
) {
  const { data, error } = await supabase
    .from("user_packages")
    .select("invested_amount, deposit_id")
    .eq("user_id", userId)
    .eq("status", "active");

  if (error) {
    console.error("Could not load active packages:", error.message);
    throw new Error("Could not load your active package total. Please refresh and try again.");
  }
  if (!Array.isArray(data)) {
    throw new Error("Active package data returned an invalid response.");
  }

  const amounts = data.reduce((summary, row) => {
    const packageAmount = Number(row.invested_amount);
    if (!Number.isFinite(packageAmount) || packageAmount < 0) {
      throw new Error("An active package returned an invalid amount.");
    }
    summary.total += packageAmount;
    if (row.deposit_id === null) summary.balanceFunded += packageAmount;
    return summary;
  }, { total: 0, balanceFunded: 0 });

  return { amount: amounts.total, balanceFundedAmount: amounts.balanceFunded, count: data.length };
}

export async function getMiningTierProgressAction(): Promise<MiningTierProgressActionResult> {
  try {
    const { supabase } = await getAuthenticatedClient();
    const { data, error } = await supabase.rpc("get_mining_tier_progress");
    if (error) {
      console.error("Could not load mining tier progress:", error.message, error.code);
      if (error.code === "PGRST202" || error.code === "42883") {
        return {
          ok: false,
          error: "Mining tier progress is not configured. Apply supabase/migrations/20261123_balance_package_purchase.sql in Supabase, then refresh the API schema cache.",
        };
      }
      return { ok: false, error: "Could not load your mining tier progress. Please refresh and try again." };
    }

    if (!isMiningTierProgressData(data)) {
      console.error("Mining tier progress RPC returned invalid data.");
      return {
        ok: false,
        error: "Mining tier data is outdated or invalid. Apply supabase/migrations/20261123_balance_package_purchase.sql, then refresh.",
      };
    }

    return {
      ok: true,
      data: getMiningTierProgress(
        Number(data.total_deposited),
        Number(data.available_balance),
        Number(data.balance_funded_package_total),
      ),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load mining tier progress.";
    console.error("Could not load mining tier progress:", message);
    return { ok: false, error: message };
  }
}

function isMiningTierProgressData(value: unknown): value is {
  total_deposited: number | string;
  available_balance: number | string;
  balance_funded_package_total: number | string;
} {
  if (typeof value !== "object" || value === null) return false;
  const result = value as Record<string, unknown>;
  return (typeof result.total_deposited === "number" || typeof result.total_deposited === "string")
    && Number.isFinite(Number(result.total_deposited))
    && (typeof result.available_balance === "number" || typeof result.available_balance === "string")
    && Number.isFinite(Number(result.available_balance))
    && (typeof result.balance_funded_package_total === "number" || typeof result.balance_funded_package_total === "string")
    && Number.isFinite(Number(result.balance_funded_package_total))
    && Number(result.balance_funded_package_total) >= 0;
}

export async function getMiningStatusAction(): Promise<MiningActionResult> {
  try {
    const { supabase, userId } = await getAuthenticatedClient();
    const { data, error } = await supabase.rpc("get_daily_mining_status");
    if (error) {
      console.error("Could not load daily mining status:", error.message);
      return { ok: false, error: miningRpcErrorMessage(error.code, "get_daily_mining_status") };
    }
    const [availableBalance, activePackages] = await Promise.all([
      getAvailableBalance(supabase, userId),
      getActivePackageSummary(supabase, userId),
    ]);
    return {
      ok: true,
      data: parseMiningStatus(
        data,
        availableBalance,
        activePackages.amount,
        activePackages.count,
        activePackages.balanceFundedAmount,
        true,
      ),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load mining status.";
    console.error("Could not load daily mining status:", message);
    return { ok: false, error: message };
  }
}

export async function claimMiningRewardAction(): Promise<MiningActionResult> {
  try {
    const { supabase, userId } = await getAuthenticatedClient();
    const { data, error } = await supabase.rpc("claim_daily_mining_reward");
    if (error) {
      console.error("Daily mining claim failed:", error.message);
      return {
        ok: false,
        error: error.code === "PGRST202" || error.code === "42883"
          ? miningRpcErrorMessage(error.code, "claim_daily_mining_reward")
          : "Mining claim could not be completed. Please try again.",
      };
    }
    const [availableBalance, activePackages] = await Promise.all([
      getAvailableBalance(supabase, userId),
      getActivePackageSummary(supabase, userId),
    ]);
    const status = parseMiningStatus(
      data,
      availableBalance,
      activePackages.amount,
      activePackages.count,
      activePackages.balanceFundedAmount,
    );
    if (
      status.status === "deposit_required"
      && (availableBalance >= 50 || activePackages.balanceFundedAmount >= 50)
    ) {
      return {
        ok: false,
        error: "Your balance qualifies for Starter mining, but the Supabase mining claim function is outdated. Apply the latest mining migration and try again.",
      };
    }
    return { ok: true, data: status };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Mining claim could not be completed.";
    console.error("Daily mining claim failed:", message);
    return { ok: false, error: message };
  }
}
