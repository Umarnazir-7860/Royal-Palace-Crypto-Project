import Link from "next/link";
import { createAuthenticatedSupabaseClient } from "@/lib/supabase/server";

const TABS = [
  { key: "deposits", label: "Deposits" },
  { key: "withdrawals", label: "Withdrawals" },
  { key: "yields", label: "Daily earnings" },
  { key: "commissions", label: "Referral commissions" },
  { key: "rewards", label: "Package rewards" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

type RecordRow = {
  id: string;
  title: string;
  detail?: string;
  amount: number;
  status?: string;
  date: string;
};

const PAGE_SIZE = 50;

export default async function RecordsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; page?: string }>;
}) {
  const { tab, page: pageParam } = await searchParams;
  const activeTab: TabKey = TABS.some((item) => item.key === tab) ? (tab as TabKey) : "deposits";
  const requestedPage = Number(pageParam);
  const maxPage = Math.floor(Number.MAX_SAFE_INTEGER / PAGE_SIZE);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 && requestedPage <= maxPage
    ? requestedPage
    : 1;

  const supabase = await createAuthenticatedSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();

  let rows: RecordRow[] = [];
  let hasMore = false;
  let loadError = "";
  if (user) {
    try {
      rows = await loadRows(supabase, activeTab, user.id, page);
      hasMore = rows.length > PAGE_SIZE;
      rows = rows.slice(0, PAGE_SIZE);
    } catch (error) {
      console.error(`Could not load ${activeTab} records:`, error instanceof Error ? error.message : error);
      loadError = "Could not load your records. Please refresh and try again.";
    }
  }

  return (
    <div className="mx-auto max-w-5xl">
      <p className="text-sm text-[#a3ff12]">ACCOUNT ACTIVITY</p>
      <h1 className="mt-2 text-3xl font-semibold">Records</h1>

      <nav className="mt-6 flex flex-wrap gap-2" aria-label="Record categories">
        {TABS.map((item) => {
          const active = item.key === activeTab;
          return (
            <Link
              key={item.key}
              href={`/records?tab=${item.key}&page=1`}
              aria-current={active ? "page" : undefined}
              className={
                active
                  ? "rounded-full border border-[#a3ff12] bg-[#a3ff12]/10 px-3 py-1.5 text-xs text-[#a3ff12]"
                  : "rounded-full border border-white/10 px-3 py-1.5 text-xs text-white/65 hover:border-white/30"
              }
            >
              {item.label}
            </Link>
          );
        })}
      </nav>

      <section className="mt-7 rounded-2xl border border-white/10 bg-white/[0.03]">
        {!user ? (
          <p className="p-6 text-sm text-white/55">Sign in to view your records.</p>
        ) : loadError ? (
          <p role="alert" className="p-6 text-sm text-red-300">{loadError}</p>
        ) : rows.length === 0 ? (
          <p className="p-6 text-sm text-white/55">{page === 1 ? "No records yet." : "No records on this page."}</p>
        ) : (
          <ul className="divide-y divide-white/10">
            {rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-white">{row.title}</p>
                  {row.detail && (
                    <p className="mt-1 truncate font-mono text-xs text-white/45">{row.detail}</p>
                  )}
                  <p className="mt-1 text-xs text-white/45">{formatDate(row.date)}</p>
                </div>
                <div className="flex items-center gap-3">
                  {row.status && <StatusBadge status={row.status} />}
                  <p className="text-sm font-semibold text-white">{formatUsd(row.amount)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="mt-3 text-xs text-white/35">
        {rows.length > 0
          ? `Showing records ${(page - 1) * PAGE_SIZE + 1}–${(page - 1) * PAGE_SIZE + rows.length}. `
          : ""}
        Times are shown in UTC.
      </p>
      {user && !loadError && (page > 1 || hasMore) && (
        <nav className="mt-4 flex justify-between" aria-label="Record pages">
          {page > 1 ? (
            <Link
              href={`/records?tab=${activeTab}&page=${page - 1}`}
              className="rounded-full border border-white/10 px-4 py-2 text-sm text-white/70 hover:border-white/30"
            >
              Previous
            </Link>
          ) : <span />}
          {hasMore && (
            <Link
              href={`/records?tab=${activeTab}&page=${page + 1}`}
              className="rounded-full border border-white/10 px-4 py-2 text-sm text-white/70 hover:border-white/30"
            >
              Next
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}

type Supabase = Awaited<ReturnType<typeof createAuthenticatedSupabaseClient>>;

async function loadRows(supabase: Supabase, tab: TabKey, userId: string, page: number): Promise<RecordRow[]> {
  const rangeStart = (page - 1) * PAGE_SIZE;
  const rangeEnd = rangeStart + PAGE_SIZE;
  switch (tab) {
    case "deposits": {
      const { data, error } = await supabase
        .from("deposits")
        .select("id, chain, tx_hash, amount_usd, status, created_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(rangeStart, rangeEnd);
      if (error) throw new Error(error.message);
      return (data ?? []).map((row) => ({
        id: row.id,
        title: `${row.chain} deposit`,
        detail: row.tx_hash ?? undefined,
        amount: Number(row.amount_usd),
        status: row.status,
        date: row.created_at,
      }));
    }
    case "withdrawals": {
      const { data, error } = await supabase
        .from("withdrawals")
        .select("id, chain, payout_address, amount_usd, status, created_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(rangeStart, rangeEnd);
      if (error) throw new Error(error.message);
      return (data ?? []).map((row) => ({
        id: row.id,
        title: `${row.chain} withdrawal`,
        detail: row.payout_address,
        amount: Number(row.amount_usd),
        status: row.status,
        date: row.created_at,
      }));
    }
    case "yields": {
      const { data, error } = await supabase
        .from("transactions")
        .select("id, amount, created_at")
        .eq("user_id", userId)
        .eq("type", "mining_reward")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(rangeStart, rangeEnd);
      if (error) throw new Error(error.message);
      return (data ?? []).map((row) => ({
        id: row.id,
        title: "Daily earnings",
        amount: Number(row.amount),
        status: "credited",
        date: row.created_at,
      }));
    }
    case "commissions": {
      const { data, error } = await supabase
        .from("referral_commissions")
        .select("id, level, amount_usd, created_at")
        .eq("referrer_id", userId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(rangeStart, rangeEnd);
      if (error) throw new Error(error.message);
      return (data ?? []).map((row) => ({
        id: row.id,
        title: "Direct referrer bonus",
        amount: Number(row.amount_usd),
        date: row.created_at,
      }));
    }
    case "rewards": {
      const { data, error } = await supabase
        .from("transactions")
        .select("id, amount, created_at")
        .eq("user_id", userId)
        .eq("type", "package_reward")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(rangeStart, rangeEnd);
      if (error) throw new Error(error.message);
      return (data ?? []).map((row) => ({
        id: row.id,
        title: "Account activation bonus",
        amount: Number(row.amount),
        status: "credited",
        date: row.created_at,
      }));
    }
  }
}

function StatusBadge({ status }: { status: string }) {
  const tone = (() => {
    switch (status.toLowerCase()) {
      case "confirmed":
      case "approved":
      case "completed":
      case "credited":
      case "paid":
        return "border-emerald-400/30 bg-emerald-400/10 text-emerald-300";
      case "pending":
        return "border-amber-400/30 bg-amber-400/10 text-amber-300";
      case "rejected":
      case "failed":
        return "border-red-400/30 bg-red-400/10 text-red-300";
      default:
        return "border-white/15 bg-white/5 text-white/65";
    }
  })();
  return (
    <span className={`rounded-full border px-2.5 py-1 text-xs capitalize ${tone}`}>{status}</span>
  );
}

function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`;
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    ...(dateOnly ? {} : { hour: "numeric", minute: "2-digit" }),
    timeZone: "UTC",
  });
}