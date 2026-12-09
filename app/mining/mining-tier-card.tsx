import { Lock, Pickaxe, Sparkles } from "lucide-react";
import {
  MINING_PROGRESS_TIERS,
  type MiningProgressTier,
  type MiningTierProgress,
} from "@/lib/supabase/tier-logic";

const money = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function MiningTierCard({
  progress,
  error,
}: {
  progress: MiningTierProgress | null;
  error?: string;
}) {
  const current = progress?.currentTier;
  const next = progress?.nextTier;
  const currentMultiplier = current?.rateMultiplier ?? 1;
  const rateBoostPercent = next
    ? Math.round(((next.rateMultiplier / currentMultiplier) - 1) * 100)
    : 0;
  const extraDailyYield = next
    ? next.rateMultiplier - currentMultiplier
    : 0;

  return (
    <section
      aria-labelledby="mining-tier-title"
      className="mt-4 rounded-xl border border-[#a3ff12]/15 bg-[#a3ff12]/[0.035] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-[#a3ff12]">Mining tiers</p>
          <h3 id="mining-tier-title" className="mt-1 text-base font-semibold text-white">
            Tier progress &amp; unlocks
          </h3>
        </div>
        {current ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#a3ff12]/25 bg-[#a3ff12]/10 px-3 py-1 text-sm font-semibold text-[#c8ff80]">
            <Pickaxe size={14} />
            {current.name} · {formatMultiplier(current.rateMultiplier)}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1 text-sm text-white/50">
            <Lock size={13} />
            No tier unlocked
          </span>
        )}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
        {(progress?.tiers ?? MINING_PROGRESS_TIERS).map((tier) => {
          const isCurrent = current?.name === tier.name;
          const isUnlocked = tier.isUnlocked;

          return (
            <div
              key={tier.name}
              aria-current={isCurrent ? "step" : undefined}
              className={`rounded-lg border p-3 ${
                isCurrent
                  ? "border-[#a3ff12]/40 bg-[#a3ff12]/[0.09]"
                  : "border-white/[0.07] bg-black/15"
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <p className={`text-sm font-medium ${isCurrent ? "text-[#c8ff80]" : "text-white/75"}`}>
                  {tier.name}
                </p>
                {!isUnlocked && <Lock aria-label="Locked" size={13} className="shrink-0 text-white/35" />}
              </div>
              <p className="mt-1 text-xs text-white/45">{formatMultiplier(tier.rateMultiplier)} rate</p>
              <p className="mt-1 text-[10px] text-white/55">{formatRequirements(tier)}</p>
              {isCurrent && <p className="mt-2 text-[10px] font-semibold uppercase text-[#a3ff12]">Active</p>}
              {!isUnlocked && progress && (
                <div className="mt-2 space-y-1 text-[10px] leading-4 text-white/45">
                  <p>Funds: ${money.format(progress.qualifyingFunds)}/${money.format(tier.depositRequirement)}</p>
                  <p>Referrals: {progress.directReferralCount}/{tier.referralRequirement}</p>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-4 rounded-lg border border-white/[0.07] bg-black/15 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-white/55">{next ? `Progress to ${next.name}` : "Tier progress"}</span>
          <span className="font-medium text-white">
            {progress
              ? `Funds: $${money.format(progress.qualifyingFunds)}/$${money.format(next?.depositRequirement ?? current?.depositRequirement ?? 1000)} · Referrals: ${progress.directReferralCount}/${next?.referralRequirement ?? current?.referralRequirement ?? 20}`
              : "—"}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={next ? `Progress to ${next.name} tier` : "Mining tier progress"}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress?.progressPercent ?? 0}
          className="mt-2.5 h-2 overflow-hidden rounded-full bg-white/10"
        >
          <div
            className="h-full rounded-full bg-[#a3ff12] transition-[width] duration-500"
            style={{ width: `${progress?.progressPercent ?? 0}%` }}
          />
        </div>
        {progress && next ? (
          <p role="status" className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#c8ff80]">
            <Lock size={13} />
            {progress.remainingDeposit > 0
              ? `Add $${money.format(progress.remainingDeposit)} in qualifying funds`
              : `You meet ${next.name}'s funding requirement`}
            {progress.remainingReferrals > 0
              ? ` and get ${progress.remainingReferrals} more direct referral${progress.remainingReferrals === 1 ? "" : "s"}`
              : ""}
            {current
              ? `. Mining continues at ${current.name} (${formatMultiplier(current.rateMultiplier)}).`
              : ` to unlock ${next.name}.`}
          </p>
        ) : progress ? (
          <p className="mt-2 text-xs font-medium text-[#c8ff80]">Diamond is unlocked, the highest mining tier.</p>
        ) : (
          <p className="mt-2 text-xs text-white/40">Progress updates with your account funding and direct referrals.</p>
        )}
        {progress && (
          <p className="mt-2 text-[10px] leading-4 text-white/40">
            Confirmed deposits, available balance, and wallet-funded package principal count toward funds; direct referrals are counted separately.
          </p>
        )}
        {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
      </div>

      <div className="mt-3 rounded-lg border border-[#a3ff12]/15 bg-[#a3ff12]/[0.045] p-3.5">
        <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#c8ff80]">
          <Sparkles size={13} />
          Next tier benefit
        </p>
        {next && current ? (
          <p className="mt-1.5 text-sm leading-5 text-white/75">
            Reach ${money.format(next.depositRequirement)} in qualifying funds and {next.referralRequirement} direct referrals for a{" "}
            <span className="font-semibold text-white">{rateBoostPercent}% faster rate</span>{" "}
            ({formatMultiplier(current.rateMultiplier)} → {formatMultiplier(next.rateMultiplier)}) and an estimated{" "}
            <span className="font-semibold text-white">+${extraDailyYield.toFixed(2)} per 24 hours</span>{" "}
            compared with your current tier, based on a $1.00 base daily yield.
          </p>
        ) : next ? (
          <p className="mt-1.5 text-sm leading-5 text-white/75">
            Unlock Starter with ${money.format(next.depositRequirement)} in qualifying funds and {next.referralRequirement} direct referrals to activate the {formatMultiplier(next.rateMultiplier)} rate. Estimated base yield: ${next.rateMultiplier.toFixed(2)} per 24 hours.
          </p>
        ) : progress ? (
          <p className="mt-1.5 text-sm leading-5 text-white/65">
            Diamond has the highest rate: 2.5x. Your estimated base $1.00 daily yield scales to $2.50 per 24 hours.
          </p>
        ) : (
          <p className="mt-1.5 text-sm text-white/45">Your next tier benefit appears with your confirmed deposit total.</p>
        )}
      </div>
    </section>
  );
}

function formatMultiplier(multiplier: number): string {
  return `${multiplier.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}x`;
}

function formatRequirements(tier: MiningProgressTier): string {
  const referralRequirement = tier.referralRequirement > 0
    ? ` + ${tier.referralRequirement} Ref`
    : "";
  return `Req: $${money.format(tier.depositRequirement)}${referralRequirement}`;
}
