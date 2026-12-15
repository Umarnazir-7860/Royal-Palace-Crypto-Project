import type { Metadata } from "next";
import { BookOpenText, CircleAlert, CircleHelp, Gift, ListChecks, ShieldCheck } from "lucide-react";
import { PACKAGE_BONUS_RULES } from "@/lib/reward-rules";

export const metadata: Metadata = {
  title: "About | Royal Place",
  description: "Learn how Royal Place works and review account, risk, and support information.",
};

const sections = [
  {
    title: "What is Royal Palace",
    Icon: BookOpenText,
    paragraphs: [
      "Royal Palace is a digital-asset platform for account funding, package participation, mining features, and referral tracking.",
      "Availability and account features may depend on your region, account status, and the platform's current settings.",
    ],
  },
  {
    title: "How it works",
    Icon: ListChecks,
    paragraphs: [
      "Create one account, review the available packages and rules, then follow the on-screen steps if you choose to participate.",
      "Keep your transaction details and check your account records for updates. Confirm the network and wallet address before sending digital assets.",
    ],
  },
  {
    title: "Account rules",
    Icon: ShieldCheck,
    paragraphs: [
      "One account is allowed per user. Fake, misleading, or self-referrals are not allowed.",
      "You are responsible for keeping your sign-in details secure and for providing accurate account information.",
    ],
  },
  {
    title: "Referral and promo rules",
    Icon: Gift,
    paragraphs: [
      "An active referral is a distinct person who signed up using a valid referral link and activated at least one eligible package.",
      "Bonuses are credited only after confirmed package activation. Pending, rejected, reversed, duplicate, or unverified transactions do not qualify. The account receives $5 on $100, $200, $300, and $500 packages; the direct referrer receives $5 on $100, $15 on $200, $20 on $300, or $25 on $500.",
      `Direct referrer bonuses: ${PACKAGE_BONUS_RULES.map((rule) => `$${rule.packageAmount} package = $${rule.referrerBonus}`).join("; ")}.`,
      "Only the direct referrer receives the package-specific referral bonus. There are no level 2 or level 3 package commissions.",
      "Self-referrals, fake or duplicate accounts, false information, spam, misleading claims, abuse, and attempts to bypass the rules may lead to withheld bonuses or account review.",
    ],
  },
  {
    title: "Risk disclaimer",
    Icon: CircleAlert,
    paragraphs: [
      "Digital assets are volatile and you may lose some or all of the amount you choose to use.",
      "Returns are not guaranteed. Mining rates, package settings, and platform features may change. Nothing on this site is financial advice.",
    ],
  },
  {
    title: "Support / Contact",
    Icon: CircleHelp,
    paragraphs: [
      "For help with your account or a transaction, use the support channel provided by Royal Palace and include the relevant transaction details.",
      "A direct support email or phone number has not been configured on this page.",
    ],
  },
];

export default function AboutPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <p className="text-sm text-[#a3ff12]">INFORMATION</p>
      <h1 className="mt-2 text-3xl font-semibold">About Royal Palace</h1>
      <p className="mt-2 text-sm text-white/55">
        A quick guide to the platform, account expectations, and important risks.
      </p>

      <div className="mt-8 grid gap-4 md:grid-cols-2">
        {sections.map(({ title, Icon, paragraphs }) => (
          <section key={title} className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#a3ff12]/15 bg-[#a3ff12]/[0.07] text-[#a3ff12]">
                <Icon size={18} />
              </span>
              <h2 className="text-base font-semibold text-white">{title}</h2>
            </div>
            <div className="mt-4 space-y-3 text-sm leading-6 text-white/60">
              {paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
