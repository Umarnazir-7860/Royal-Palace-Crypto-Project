"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { CircleCheck, Coins, LayoutDashboard, Pickaxe, Users, Wallet, X } from "lucide-react";
import { useEffect, useState } from "react";
import { AccountRealtimeSync } from "@/app/components/account-realtime-sync";
import { SessionControls } from "@/app/components/session-controls";

const navigation = [
  { href: "/", label: "Dashboard", Icon: LayoutDashboard },
  { href: "/packages", label: "Packages", Icon: Coins },
  { href: "/recharge", label: "Recharge", Icon: Wallet },
  { href: "/mining", label: "Mining", Icon: Pickaxe },
  { href: "/team", label: "Team", Icon: Users },
];

export function AppShell({ children }: Readonly<{ children: React.ReactNode }>) {
  const pathname = usePathname();
  const router = useRouter();
  const [showAuthSuccessToast, setShowAuthSuccessToast] = useState(false);
  const isDashboard = pathname === "/";
  const isAuthPage =
    pathname === "/login"
    || pathname === "/register"
    || pathname === "/forgot-password"
    || pathname === "/reset-password";
  const isAdminPage = pathname === "/admin" || pathname.startsWith("/admin/");

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("auth") !== "success") return;

    setShowAuthSuccessToast(true);
    url.searchParams.delete("auth");
    router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
  }, [pathname, router]);

  useEffect(() => {
    if (!showAuthSuccessToast) return;
    const timeout = window.setTimeout(() => setShowAuthSuccessToast(false), 5000);
    return () => window.clearTimeout(timeout);
  }, [showAuthSuccessToast]);

  return (
    <div className="min-h-screen md:flex">
      <AccountRealtimeSync />
      {showAuthSuccessToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed left-1/2 top-4 z-[60] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-start gap-3 rounded-xl border border-[#a3ff12]/25 bg-[#111a10]/95 px-4 py-3 text-[#d4ff9a] shadow-2xl backdrop-blur-xl sm:left-auto sm:right-6 sm:translate-x-0"
        >
          <CircleCheck aria-hidden="true" size={19} className="mt-0.5 shrink-0 text-[#a3ff12]" />
          <p className="flex-1 text-sm leading-5">Signed in successfully.</p>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setShowAuthSuccessToast(false)}
            className="rounded-md p-0.5 text-current/65 transition hover:text-current"
          >
            <X aria-hidden="true" size={17} />
          </button>
        </div>
      )}
      {!isAdminPage && !isAuthPage && <aside className={`${isDashboard ? "hidden" : "block"} border-b border-white/10 bg-[#0d0f15] p-5 md:block md:min-h-screen md:w-64 md:shrink-0 md:border-b-0 md:border-r`}>
        <Link href="/" className="text-xl font-semibold tracking-wide">
          <span className="text-[#a3ff12]">ROYAL</span> PLACE
        </Link>
        <nav className="mt-8 flex gap-2 overflow-x-auto md:flex-col">
          {navigation.map(({ href, label, Icon }) => (
            <Link
              key={href}
              href={href}
              className="flex shrink-0 items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-white/65 hover:bg-white/5 hover:text-white"
            >
              <Icon size={17} />
              {label}
            </Link>
          ))}
          <Link href="/withdraw" className="rounded-xl px-3 py-2.5 text-sm text-white/65 hover:bg-white/5">
            Withdraw
          </Link>
          <Link href="/records" className="rounded-xl px-3 py-2.5 text-sm text-white/65 hover:bg-white/5">
            Records
          </Link>
        </nav>
        <p className="mt-10 hidden text-xs leading-5 text-white/35 md:block">
          USDT transactions are irreversible. Verify the selected network and wallet before sending.
        </p>
        <SessionControls />
      </aside>}
      <main className={`w-full flex-1 ${isDashboard || isAuthPage || isAdminPage ? "p-0" : "p-5 md:p-10"} ${isDashboard ? "pb-20 md:pb-10" : ""}`}>
        {children}
      </main>
    </div>
  );
}
