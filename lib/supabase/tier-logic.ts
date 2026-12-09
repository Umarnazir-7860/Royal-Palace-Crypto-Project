import type { SupabaseClient } from "@supabase/supabase-js";

export type MiningTier = {
  tierLevel: "base" | "pro";
  isUnlocked: boolean;
  totalDeposited: number;
  threshold: number;
  miningRate: number;
  yieldMultiplier: number;
};

export type MiningProgressTier = {
  name: "Starter" | "Bronze" | "Silver" | "Gold" | "Diamond";
  depositRequirement: number;
  referralRequirement: number;
  rateMultiplier: number;
  isUnlocked: boolean;
};

export type MiningTierProgress = {
  tiers: MiningProgressTier[];
  currentTier: MiningProgressTier | null;
  nextTier: MiningProgressTier | null;
  totalDeposited: number;
  availableBalance: number;
  balanceFundedPackageBalance: number;
  qualifyingFunds: number;
  directReferralCount: number;
  remainingDeposit: number;
  remainingReferrals: number;
  progressPercent: number;
};

export const MINING_PROGRESS_TIERS: readonly MiningProgressTier[] = [
  { name: "Starter", depositRequirement: 50, referralRequirement: 0, rateMultiplier: 1, isUnlocked: false },
  { name: "Bronze", depositRequirement: 100, referralRequirement: 3, rateMultiplier: 1.25, isUnlocked: false },
  { name: "Silver", depositRequirement: 300, referralRequirement: 5, rateMultiplier: 1.5, isUnlocked: false },
  { name: "Gold", depositRequirement: 500, referralRequirement: 10, rateMultiplier: 2, isUnlocked: false },
  { name: "Diamond", depositRequirement: 1000, referralRequirement: 20, rateMultiplier: 2.5, isUnlocked: false },
];

export function getMiningTierProgress(
  totalDeposited: number,
  directReferralCount: number,
  availableBalance = 0,
  balanceFundedPackageBalance = 0,
): MiningTierProgress {
  if (!Number.isFinite(totalDeposited) || totalDeposited < 0) {
    throw new Error("Confirmed deposit total is invalid.");
  }
  if (!Number.isFinite(availableBalance) || availableBalance < 0) {
    throw new Error("Available balance is invalid.");
  }
  if (!Number.isFinite(balanceFundedPackageBalance) || balanceFundedPackageBalance < 0) {
    throw new Error("Balance-funded package amount is invalid.");
  }
  if (!Number.isInteger(directReferralCount) || directReferralCount < 0) {
    throw new Error("Direct referral count is invalid.");
  }

  const qualifyingFunds = Math.max(totalDeposited, availableBalance + balanceFundedPackageBalance);
  const tiers = MINING_PROGRESS_TIERS.map((tier) => ({
    ...tier,
    isUnlocked: qualifyingFunds >= tier.depositRequirement
      && directReferralCount >= tier.referralRequirement,
  }));
  const currentTier = [...tiers].reverse().find((tier) => tier.isUnlocked) ?? null;
  const nextTier = tiers.find((tier) => !tier.isUnlocked) ?? null;

  const depositProgress = nextTier
    ? Math.min(1, qualifyingFunds / nextTier.depositRequirement)
    : 1;
  const referralProgress = nextTier
    ? nextTier.referralRequirement === 0
      ? 1
      : Math.min(1, directReferralCount / nextTier.referralRequirement)
    : 1;

  return {
    tiers,
    currentTier,
    nextTier,
    totalDeposited,
    availableBalance,
    balanceFundedPackageBalance,
    qualifyingFunds,
    directReferralCount,
    remainingDeposit: nextTier ? Math.max(0, nextTier.depositRequirement - qualifyingFunds) : 0,
    remainingReferrals: nextTier ? Math.max(0, nextTier.referralRequirement - directReferralCount) : 0,
    progressPercent: Math.min(depositProgress, referralProgress) * 100,
  };
}

type TierUnlockResult = {
  tier_level: "base" | "pro";
  is_tier_unlocked: boolean;
  total_deposited: number | string;
  threshold: number | string;
};

type TierConfig = {
  tier_level: "base" | "pro";
  mining_rate: number | string;
  yield_multiplier: number | string;
};

export async function getMiningTier(
  supabase: SupabaseClient,
  userId: string,
): Promise<MiningTier> {
  const { data: unlockData, error: unlockError } = await supabase.rpc(
    "check_and_unlock_tier",
    { p_user_id: userId, p_threshold: null },
  );
  if (unlockError) {
    console.error("Could not check mining tier:", unlockError.message);
    throw new Error("Could not check your mining tier. Please try again.");
  }

  const unlock = parseTierUnlockResult(unlockData);
  const { data: config, error: configError } = await supabase
    .from("mining_tier_config")
    .select("tier_level, mining_rate, yield_multiplier")
    .eq("tier_level", unlock.tier_level)
    .maybeSingle<TierConfig>();

  if (configError) {
    console.error("Could not load mining tier rates:", configError.message);
    throw new Error("Could not load mining tier rates. Please try again.");
  }
  if (!config || config.tier_level !== unlock.tier_level) {
    throw new Error("Mining tier configuration is missing.");
  }

  const miningRate = Number(config.mining_rate);
  const yieldMultiplier = Number(config.yield_multiplier);
  if (!Number.isFinite(miningRate) || miningRate <= 0 || !Number.isFinite(yieldMultiplier) || yieldMultiplier <= 0) {
    throw new Error("Mining tier configuration returned invalid rates.");
  }

  return {
    tierLevel: unlock.tier_level,
    isUnlocked: unlock.is_tier_unlocked,
    totalDeposited: Number(unlock.total_deposited),
    threshold: Number(unlock.threshold),
    miningRate,
    yieldMultiplier,
  };
}

function parseTierUnlockResult(value: unknown): TierUnlockResult {
  if (typeof value !== "object" || value === null) {
    throw new Error("Mining tier service returned an invalid response.");
  }
  const result = value as Record<string, unknown>;
  if (
    (result.tier_level !== "base" && result.tier_level !== "pro")
    || typeof result.is_tier_unlocked !== "boolean"
    || (typeof result.total_deposited !== "number" && typeof result.total_deposited !== "string")
    || (typeof result.threshold !== "number" && typeof result.threshold !== "string")
    || !Number.isFinite(Number(result.total_deposited))
    || !Number.isFinite(Number(result.threshold))
  ) {
    throw new Error("Mining tier service returned an invalid response.");
  }
  return {
    tier_level: result.tier_level,
    is_tier_unlocked: result.is_tier_unlocked,
    total_deposited: result.total_deposited,
    threshold: result.threshold,
  };
}
