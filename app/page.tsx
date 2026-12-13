import type { Metadata } from "next";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Bell,
  BookOpenText,
  ChartNoAxesCombined,
  CircleHelp,
  Coins,
  Languages,
  LayoutDashboard,
  Pickaxe,
  Users,
  WalletCards,
} from "lucide-react";
import Link from "next/link";
import { BtcChartCard } from "@/app/components/btc-chart-card";
import { createAuthenticatedSupabaseClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Dashboard | Royal Place",
  description: "Your Royal Place crypto dashboard and live Bitcoin market overview.",
};

const quickActions = [
  { href: "/recharge", label: "Recharge", Icon: ArrowDownToLine },
  { href: "/withdraw", label: "Withdraw", Icon: ArrowUpFromLine },
  { href: "/records", label: "Records", Icon: ChartNoAxesCombined },
  { href: "#support", label: "Support", Icon: CircleHelp },
  { href: "/team", label: "Team", Icon: Users },
  { href: "/about", label: "About", Icon: BookOpenText },
];

const bottomNavigation = [
  { href: "/", label: "Home", Icon: LayoutDashboard },
  { href: "/mining", label: "Mining", Icon: Pickaxe },
  { href: "/packages", label: "Upgrade", Icon: Coins },
  { href: "/team", label: "Team", Icon: Users },
  { href: "/records", label: "Me", Icon: WalletCards },
];

function MiningBanner() {
  return (
    <section className="relative mt-5 min-h-44 overflow-hidden rounded-2xl border border-white/10 bg-[#11161a] sm:min-h-52">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_75%_50%,rgba(108,255,24,.15),transparent_38%),linear-gradient(110deg,#11151a_8%,#151b1b_58%,#11151a)]" />
      <div aria-hidden="true" className="absolute inset-0 opacity-20 [background-image:linear-gradient(90deg,transparent_49%,rgba(180,255,150,.2)_50%,transparent_51%),linear-gradient(transparent_49%,rgba(180,255,150,.16)_50%,transparent_51%)] [background-size:38px_38px]" />
      <div className="relative z-10 flex min-h-44 items-center justify-between gap-3 px-5 py-6 sm:min-h-52 sm:px-8">
        <div className="max-w-xs">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#a3ff12]/20 bg-[#a3ff12]/[0.07] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.17em] text-[#bbff69]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#a3ff12]" />
            Royal Place Network
          </span>
          <h2 className="mt-3 text-xl font-semibold leading-tight text-white sm:text-2xl">
            Powering the next
            <br />
            <span className="text-[#a3ff12]">digital frontier.</span>
          </h2>
          <p className="mt-2 max-w-[14rem] text-xs leading-5 text-white/50 sm:text-sm">
            Your crypto dashboard, all in one place.
          </p>
        </div>
        <div aria-hidden="true" className="relative mr-1 h-32 w-36 shrink-0 sm:mr-5 sm:h-40 sm:w-48">
          <div className="absolute inset-x-1 top-4 h-24 -rotate-6 rounded-xl border border-[#a3ff12]/30 bg-gradient-to-br from-[#29352a] via-[#101713] to-[#1c2024] shadow-[0_0_45px_rgba(163,255,18,.12)] sm:top-5 sm:h-28">
            <div className="absolute left-3 right-3 top-3 h-1 rounded-full bg-gradient-to-r from-transparent via-[#a3ff12]/80 to-transparent" />
            <div className="absolute inset-x-4 top-7 flex justify-between">
              {[0, 1].map((fan) => (
                <div
                  key={fan}
                  className="relative flex h-12 w-12 items-center justify-center rounded-full border border-white/10 bg-[#080c0a] shadow-[0_0_18px_rgba(163,255,18,.14)] sm:h-14 sm:w-14"
                >
                  <div className="absolute h-8 w-8 rounded-full border border-[#a3ff12]/40 bg-[conic-gradient(from_0deg,rgba(163,255,18,.35),transparent_30%,rgba(163,255,18,.28)_60%,transparent_80%)]" />
                  <div className="h-2.5 w-2.5 rounded-full bg-[#a3ff12] shadow-[0_0_12px_#a3ff12]" />
                </div>
              ))}
            </div>
            <div className="absolute bottom-2 left-4 right-4 h-1 rounded-full bg-white/10" />
          </div>
          <div className="absolute bottom-0 left-2 h-8 w-32 -skew-x-12 rounded-sm border border-white/10 bg-[#252b2b] sm:left-4 sm:w-44" />
          <div className="absolute bottom-2 left-5 h-1 w-24 -skew-x-12 bg-[#a3ff12]/70 blur-[2px] sm:left-8 sm:w-36" />
        </div>
      </div>
      <div className="absolute bottom-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-[#a3ff12]/40 to-transparent" />
    </section>
  );
}

export default async function DashboardPage() {
  const supabase = await createAuthenticatedSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  let availableBalance: number | null = null;
  let investedBalance: number | null = null;

  if (user) {
    const { data } = await supabase
      .from("profiles")
      .select("available_balance, invested_balance")
      .eq("id", user.id)
      .maybeSingle();
    if (data) {
      availableBalance = Number(data.available_balance);
      investedBalance = Number(data.invested_balance);
    }
  }

  return (
    <div className="mx-auto min-h-screen max-w-5xl px-4 pb-8 pt-4 sm:px-6 md:min-h-0 md:px-0 md:pt-0">
      <header className="flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#a3ff12]/25 bg-[#a3ff12]/10 text-sm font-bold text-[#a3ff12]">
            R
          </span>
          <span className="text-sm font-semibold tracking-wide text-white">
            Royal <span className="text-[#a3ff12]">Place</span>
          </span>
        </Link>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Language: English"
            className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.035] px-2.5 py-1.5 text-[11px] text-white/70"
          >
            <Languages size={13} className="text-[#a3ff12]" />
            English
          </button>
          <button
            type="button"
            aria-label="Notifications"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.035] text-white/70 transition hover:border-[#a3ff12]/40 hover:text-[#a3ff12]"
          >
            <Bell size={15} />
          </button>
        </div>
      </header>

      <MiningBanner />

      {availableBalance !== null && Number.isFinite(availableBalance) && (
        <section aria-label="Available balance" className="mt-4 flex items-center justify-between rounded-2xl border border-[#a3ff12]/20 bg-[#11161a] px-5 py-4">
          <div>
            <p className="text-xs text-white/50">Available balance</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-white">
              ${availableBalance.toFixed(2)}
              <span className="ml-2 text-xs font-medium text-[#a3ff12]">USDT</span>
            </p>
            <p className="mt-2 text-xs text-white/50">
              Package payments consumed:{" "}
              <span className="font-medium tabular-nums text-white/75">
                ${investedBalance !== null && Number.isFinite(investedBalance) ? investedBalance.toFixed(2) : "—"}
              </span>
            </p>
            <p className="mt-1 text-[10px] text-white/40">
              Non-refundable and not withdrawable; eligible mining and bonus earnings are credited separately.
            </p>
          </div>
          <Link href="/recharge" aria-label="Add funds" className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#a3ff12]/20 bg-[#a3ff12]/[0.08] text-[#a3ff12] transition hover:bg-[#a3ff12]/[0.15]">
            <ArrowDownToLine size={18} />
          </Link>
        </section>
      )}

      <section aria-label="Quick actions" className="mt-5 grid grid-cols-3 gap-2 sm:gap-3">
        {quickActions.map(({ href, label, Icon }) => (
          <Link
            key={label}
            href={href}
            className="group flex min-h-[88px] flex-col items-center justify-center gap-2 rounded-2xl border border-white/[0.08] bg-[#10141a] px-1.5 py-3 text-center transition hover:border-[#a3ff12]/30 hover:bg-[#a3ff12]/[0.04] sm:min-h-24"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#a3ff12]/15 bg-[#a3ff12]/[0.07] text-[#a3ff12] transition group-hover:border-[#a3ff12]/40 group-hover:bg-[#a3ff12]/[0.13]">
              <Icon size={17} strokeWidth={1.8} />
            </span>
            <span className="text-[10px] font-medium leading-tight text-white/70 sm:text-xs">{label}</span>
          </Link>
        ))}
      </section>

      <BtcChartCard />

      <p id="about" className="mt-5 text-center text-[10px] leading-4 text-white/35">
        Digital asset markets are volatile. Prices are indicative and not investment advice.
      </p>
      <span id="support" className="sr-only">Contact support through your account provider.</span>

      <nav
        aria-label="Main navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[#a3ff12]/20 bg-[#090c10]/95 px-2 pb-[max(env(safe-area-inset-bottom),0.5rem)] pt-2 backdrop-blur-xl md:hidden"
      >
        <div className="mx-auto grid max-w-lg grid-cols-5">
          {bottomNavigation.map(({ href, label, Icon }, index) => (
            <Link
              key={href}
              href={href}
              aria-current={index === 0 ? "page" : undefined}
              className={`flex flex-col items-center gap-1 py-1 text-[9px] font-medium ${
                index === 0 ? "text-[#a3ff12]" : "text-white/45 hover:text-white/80"
              }`}
            >
              <Icon size={17} strokeWidth={index === 0 ? 2.2 : 1.8} />
              {label}
            </Link>
          ))}
        </div>
      </nav>
    </div>
  );
}
