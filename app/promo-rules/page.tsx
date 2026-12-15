import type { Metadata } from "next";
import { CircleAlert, Gift, ShieldCheck, Users } from "lucide-react";
import { PACKAGE_BONUS_RULES } from "@/lib/reward-rules";

export const metadata: Metadata = {
  title: "Promo / Rules | Royal Place",
  description: "Review account activation bonuses, direct referral payouts, and participation rules.",
};

const sections = [
  {
    title: "Referral program",
    Icon: Users,
    content: (
      <>
        <p>Share your referral link with people you know. Only people you refer directly count for your referral bonus.</p>
        <p className="mt-3">The direct referrer receives a fixed bonus for each eligible package activation:</p>
        <ul className="mt-3 space-y-1 rounded-xl border border-white/10 bg-black/20 p-4">
          {PACKAGE_BONUS_RULES.map((rule) => (
            <li key={rule.packageAmount} className="flex justify-between gap-4">
              <span>${rule.packageAmount} package</span>
              <strong className="text-[#c8ff80]">${rule.referrerBonus} direct referrer bonus</strong>
            </li>
          ))}
        </ul>
      </>
    ),
  },
  {
    title: "When a bonus is given",
    Icon: Gift,
    content: (
      <p>
        The account activation bonus and direct referrer bonus are credited only when the package
        is activated from a confirmed payment. Pending, rejected, reversed, duplicate, or
        unverified transactions do not qualify. The account receives $1 on $100, $2 on $200,
        $3 on $300, and $5 on $500 packages; the $50 package has no activation bonus. The direct referrer receives the
        fixed amount shown above.
      </p>
    ),
  },
  {
    title: "What counts as an active referral",
    Icon: Users,
    content: (
      <p>
        An active referral is a distinct person who signed up using a valid referral link and has
        at least one eligible package with a confirmed deposit and active status. Merely sharing
        a link or creating an account does not make a referral active.
      </p>
    ),
  },
  {
    title: "Violation rules",
    Icon: ShieldCheck,
    content: (
      <ul className="list-disc space-y-2 pl-5">
        <li>One account per user; self-referrals and fake or duplicate accounts are prohibited.</li>
        <li>Do not use false information, misleading claims, spam, or unauthorized promotional material.</li>
        <li>Abuse, manipulation, or attempts to bypass program rules may lead to withheld bonuses or account review.</li>
      </ul>
    ),
  },
  {
    title: "Important notice",
    Icon: CircleAlert,
    content: (
      <p>
        Only the direct referrer receives the package-specific referral bonus; there are no
        level 2 or level 3 package commissions. Digital-asset activity carries risk.
      </p>
    ),
  },
];

export default function PromoRulesPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <p className="text-sm text-[#a3ff12]">PROGRAM INFORMATION</p>
      <h1 className="mt-2 text-3xl font-semibold">Promo / Rules</h1>
      <p className="mt-2 text-sm text-white/55">
        Review the direct referral program and the rules for participating.
      </p>

      <div className="mt-8 grid gap-4 md:grid-cols-2">
        {sections.map(({ title, Icon, content }) => (
          <section key={title} className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#a3ff12]/15 bg-[#a3ff12]/[0.07] text-[#a3ff12]">
                <Icon size={18} />
              </span>
              <h2 className="text-base font-semibold text-white">{title}</h2>
            </div>
            <div className="mt-4 text-sm leading-6 text-white/60">{content}</div>
          </section>
        ))}
      </div>
    </div>
  );
}
