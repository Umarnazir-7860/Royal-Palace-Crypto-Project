import Link from "next/link";
import { Check, CircleDollarSign } from "lucide-react";
import { PACKAGE_BONUS_RULES } from "@/lib/reward-rules";
import { MINING_PROGRESS_TIERS } from "@/lib/supabase/tier-logic";
import { createAuthenticatedSupabaseClient } from "@/lib/supabase/server";

const packages = [
  { id: "55555555-5555-4555-8555-555555555555", name: "Starter · $50", amount: 50 },
  { id: "11111111-1111-4111-8111-111111111111", name: "Starter", amount: 100 },
  { id: "22222222-2222-4222-8222-222222222222", name: "Silver", amount: 200 },
  { id: "33333333-3333-4333-8333-333333333333", name: "Gold", amount: 300 },
  { id: "44444444-4444-4444-8444-444444444444", name: "Royal", amount: 500 },
];

function getMiningTierForPackageAmount(amount: number) {
  return [...MINING_PROGRESS_TIERS]
    .reverse()
    .find((tier) => amount >= tier.depositRequirement) ?? MINING_PROGRESS_TIERS[0];
}

export default async function PackagesPage() {
  const supabase = await createAuthenticatedSupabaseClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  const activePackageIds = new Set<string>();
  let loadError = "";
  let referralCount: number | null = null;

  if (authError) {
    console.error("Could not verify session while loading packages:", authError.message);
    loadError = "Could not load your package status. Please refresh and try again.";
  } else if (user) {
    const [packagesResult, tierResult] = await Promise.all([
      supabase
        .from("user_packages")
        .select("package_id")
        .eq("user_id", user.id)
        .eq("status", "active"),
      supabase.rpc("get_mining_tier_progress"),
    ]);

    if (packagesResult.error) {
      console.error("Could not load active package status:", packagesResult.error.message);
      loadError = "Could not load your package status. Please refresh and try again.";
    } else {
      for (const row of packagesResult.data) activePackageIds.add(row.package_id);
    }

    if (tierResult.error) {
      console.error("Could not load package referral requirements:", tierResult.error.message);
      loadError = loadError
        ? `${loadError} Referral requirements are unavailable.`
        : "Referral requirements are unavailable. Please refresh and try again.";
    } else if (
      typeof tierResult.data === "object"
      && tierResult.data !== null
      && (typeof tierResult.data.direct_referral_count === "number"
        || typeof tierResult.data.direct_referral_count === "string")
      && Number.isInteger(Number(tierResult.data.direct_referral_count))
      && Number(tierResult.data.direct_referral_count) >= 0
    ) {
      referralCount = Number(tierResult.data.direct_referral_count);
    } else {
      console.error("Mining tier progress returned an invalid referral count.");
      loadError = loadError
        ? `${loadError} Referral requirements are unavailable.`
        : "Referral requirements are unavailable. Please refresh and try again.";
    }
  }

  return (
    <div className="mx-auto max-w-6xl">
      <p className="text-sm text-[#a3ff12]">INVESTMENT TIERS</p>
      <h1 className="mt-2 text-3xl font-semibold">Packages</h1>
      <p className="mt-2 text-sm text-white/55">
        Package names and mining tiers are separate. Your qualifying funds and direct referrals determine the mining rate; each package shows the tier and referral requirement it can support.
      </p>
      {loadError && (
        <p role="alert" className="mt-4 rounded-xl border border-red-400/20 bg-red-400/[0.06] px-4 py-3 text-sm text-red-300">
          {loadError}
        </p>
      )}
      <div className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {packages.map((item) => {
          const bonuses = PACKAGE_BONUS_RULES.find((rule) => rule.packageAmount === item.amount);
          const activated = activePackageIds.has(item.id);
          const miningTier = getMiningTierForPackageAmount(item.amount);
          const referralsRequired = miningTier.referralRequirement;
          const referralsNeeded = referralCount === null
            ? referralsRequired
            : Math.max(0, referralsRequired - referralCount);
          const referralLocked = Boolean(user)
            && referralsRequired > 0
            && (referralCount === null || referralsNeeded > 0);
          return (
            <article
              key={item.id}
              className={`flex flex-col rounded-2xl border border-white/10 bg-white/[0.03] p-5 transition ${
                referralLocked ? "opacity-50 grayscale" : ""
              }`}
            >
              <CircleDollarSign className="text-[#a3ff12]" size={23} />
              <div className="mt-5 flex items-center justify-between gap-3">
                <h2 className="text-lg font-medium">{item.name}</h2>
                {activated && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#a3ff12]/20 bg-[#a3ff12]/10 px-2.5 py-1 text-[11px] font-medium text-[#c8ff80]">
                    <Check size={12} />
                    Activated
                  </span>
                )}
              </div>
              <p className="mt-2 text-3xl font-semibold">
                ${item.amount}<span className="ml-2 text-sm font-normal text-white/50">USDT</span>
              </p>
              <p className="mt-3 text-sm text-white/50">Fixed one-time package</p>
              <p className="mt-3 text-sm font-medium text-[#a3ff12]">
                {bonuses
                  ? `+$${bonuses.activationBonus} bonus • +$${bonuses.referrerBonus} referrer`
                  : "No bonus"}
              </p>
              <div className="mt-4 rounded-lg border border-white/[0.07] bg-black/15 px-3 py-2.5">
                <p className="text-xs font-medium text-white/75">
                  Mining tier: {miningTier.name} · {miningTier.rateMultiplier}x
                </p>
                <p className="mt-1 text-[11px] leading-4 text-white/45">
                  Requires ${miningTier.depositRequirement} total qualifying funds
                  {" and "}
                  {referralsRequired} direct {referralsRequired === 1 ? "referral" : "referrals"}.
                </p>
                {referralLocked && (
                  <p className="mt-1 text-[11px] text-amber-200/80">
                    {referralCount === null
                      ? "Referral count could not be checked."
                      : `${referralsNeeded} more direct ${referralsNeeded === 1 ? "referral" : "referrals"} needed.`}
                  </p>
                )}
              </div>
              <p className="mt-6 flex items-center gap-2 text-xs text-white/60">
                <Check size={15} className="text-[#a3ff12]" />
                Yield parameters configured by the platform
              </p>
              {referralLocked ? (
                <button
                  type="button"
                  disabled
                  className="mt-7 cursor-not-allowed rounded-xl bg-white/10 px-4 py-3 text-center text-sm font-semibold text-white/40"
                >
                  {referralCount === null
                    ? "Referral status unavailable"
                    : `Need ${referralsNeeded} more ${referralsNeeded === 1 ? "referral" : "referrals"}`}
                </button>
              ) : (
                <Link
                  href={`/recharge?package=${item.id}`}
                  className="mt-7 rounded-xl bg-[#a3ff12] px-4 py-3 text-center text-sm font-semibold !text-black hover:bg-[#bcff58]"
                >
                  Invest / Upgrade
                </Link>
              )}
            </article>
          );
        })}
      </div>
      <p className="mt-8 text-xs leading-5 text-white/40">
        Package selection is not a promise of profit. Confirm the network, token contract, and
        receiving address before sending funds.
      </p>
    </div>
  );
}
