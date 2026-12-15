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
  name: "Starter · $50" | "Starter · $100" | "Silver · $200" | "Gold · $300" | "Pro · $400" | "Royal · $500";
  depositRequirement: number;
  dailyReward: number;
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
  remainingDeposit: number;
  progressPercent: number;
};

export const MINING_PROGRESS_TIERS: readonly MiningProgressTier[] = [
  { name: "Starter · $50", depositRequirement: 50, dailyReward: 0.6, isUnlocked: false },
  { name: "Starter · $100", depositRequirement: 100, dailyReward: 1, isUnlocked: false },
  { name: "Silver · $200", depositRequirement: 200, dailyReward: 2, isUnlocked: false },
  { name: "Gold · $300", depositRequirement: 300, dailyReward: 3, isUnlocked: false },
  { name: "Pro · $400", depositRequirement: 400, dailyReward: 4, isUnlocked: false },
  { name: "Royal · $500", depositRequirement: 500, dailyReward: 5, isUnlocked: false },
];

export function getMiningTierProgress(
  totalDeposited: number,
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

  const qualifyingFunds = Math.max(totalDeposited, availableBalance + balanceFundedPackageBalance);
  const tiers = MINING_PROGRESS_TIERS.map((tier) => ({
    ...tier,
    isUnlocked: qualifyingFunds >= tier.depositRequirement,
  }));
  const currentTier = [...tiers].reverse().find((tier) => tier.isUnlocked) ?? null;
  const nextTier = tiers.find((tier) => !tier.isUnlocked) ?? null;

  const depositProgress = nextTier ? Math.min(1, qualifyingFunds / nextTier.depositRequirement) : 1;

  return {
    tiers,
    currentTier,
    nextTier,
    totalDeposited,
    availableBalance,
    balanceFundedPackageBalance,
    qualifyingFunds,
    remainingDeposit: nextTier ? Math.max(0, nextTier.depositRequirement - qualifyingFunds) : 0,
    progressPercent: depositProgress * 100,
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
