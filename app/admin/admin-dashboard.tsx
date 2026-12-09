"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  Coins,
  LayoutDashboard,
  LoaderCircle,
  Pickaxe,
  Search,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { reviewDepositAction, reviewWithdrawalAction } from "@/app/admin/actions";
import type { AdminDashboardData } from "@/lib/admin/dashboard";

type Section = "Overview" | "Users & Referrals" | "Deposits" | "Withdrawals" | "Mining Logs";

const sections: Array<{ label: Section; Icon: typeof LayoutDashboard }> = [
  { label: "Overview", Icon: LayoutDashboard },
  { label: "Users & Referrals", Icon: Users },
  { label: "Deposits", Icon: ArrowDownLeft },
  { label: "Withdrawals", Icon: ArrowUpRight },
  { label: "Mining Logs", Icon: Pickaxe },
];

const money = (value: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);

const dateTime = (value: string) =>
  new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function StatusBadge({ status }: { status: string }) {
  const tone = status === "confirmed" || status === "approved" || status === "paid" || status === "active"
    ? "border-[#a3ff12]/20 bg-[#a3ff12]/10 text-[#a3ff12]"
    : status === "pending" || status === "pending_admin_approval" || status === "inactive"
      ? "border-amber-300/20 bg-amber-300/10 text-amber-200"
      : "border-red-400/20 bg-red-400/10 text-red-300";

  return <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs capitalize ${tone}`}>{status}</span>;
}

const tableScrollClass =
  "admin-table-scroll overflow-x-auto rounded-2xl border border-white/10 bg-[#11151d] shadow-[0_18px_45px_-30px_rgba(0,0,0,0.9)]";

export function AdminDashboard({ data }: { data: AdminDashboardData }) {
  const [section, setSection] = useState<Section>("Overview");
  const [search, setSearch] = useState("");
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ message: string; ok: boolean } | null>(null);
  const [isPending, startTransition] = useTransition();
  const [depositReviewAmount, setDepositReviewAmount] = useState<Record<string, string>>({});
  const [depositReviewNote, setDepositReviewNote] = useState<Record<string, string>>({});

  const usersById = useMemo(() => new Map(data.users.map((user) => [user.id, user])), [data.users]);
  const referralsByMemberLevel = useMemo(
    () => new Map(data.referrals.map((referral) => [`${referral.userId}:${referral.level}`, referral])),
    [data.referrals],
  );
  const selectedUser = selectedUserId ? usersById.get(selectedUserId) ?? null : null;
  const normalizedSearch = search.trim().toLowerCase();
  const matchingUsers = data.users.filter((user) =>
    `${user.email ?? ""} ${user.id}`.toLowerCase().includes(normalizedSearch),
  );
  const matchingDeposits = data.deposits.filter((item) =>
    `${item.email ?? ""} ${item.txHash} ${item.chain} ${item.status}`.toLowerCase().includes(normalizedSearch),
  );
  const matchingWithdrawals = data.withdrawals.filter((item) =>
    `${item.email ?? ""} ${item.address} ${item.chain} ${item.status}`.toLowerCase().includes(normalizedSearch),
  );
  const matchingMining = data.mining.filter((item) =>
    `${item.email ?? ""} ${item.userId}`.toLowerCase().includes(normalizedSearch),
  );

  function reviewWithdrawal(id: string, decision: "approved" | "rejected") {
    setFeedback(null);
    startTransition(async () => {
      const result = await reviewWithdrawalAction(id, decision);
      setFeedback(result.ok
        ? { message: `Withdrawal ${decision}.`, ok: true }
        : { message: result.error, ok: false });
    });
  }

  function reviewDeposit(id: string, decision: "approved" | "rejected") {
    const amount = Number(depositReviewAmount[id] ?? "");
    if (decision === "approved" && (!Number.isFinite(amount) || amount <= 0)) {
      setFeedback({ message: "Enter the verified deposit amount.", ok: false });
      return;
    }
    if (decision === "rejected" && !depositReviewNote[id]?.trim()) {
      setFeedback({ message: "Enter a rejection reason.", ok: false });
      return;
    }

    setFeedback(null);
    startTransition(async () => {
      const result = await reviewDepositAction(id, decision, amount, depositReviewNote[id] ?? "");
      setFeedback(result.ok
        ? { message: `Deposit ${decision}.`, ok: true }
        : { message: result.error, ok: false });
    });
  }

  function renderUsers() {
    return (
      <>
        <div className="grid gap-3 sm:grid-cols-2 2xl:hidden">
          {matchingUsers.map((user) => {
            const parent = referralsByMemberLevel.get(`${user.id}:1`);
            const referrer = usersById.get(parent?.referrerId ?? "");
            return (
              <article key={user.id} className="min-w-0 rounded-2xl border border-white/10 bg-[#11151d] p-4 shadow-[0_18px_45px_-30px_rgba(0,0,0,0.9)]">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-all text-sm font-semibold text-white">{user.email ?? "Email unavailable"}</p>
                    <p className="mt-1 truncate font-mono text-[10px] text-white/35">{user.id}</p>
                  </div>
                  <StatusBadge status={user.isActive ? "active" : "inactive"} />
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-3">
                  {[
                    ["Balance", money(user.balance)],
                    ["Confirmed deposits", money(user.totalDeposited)],
                    ["Direct referrals", user.directReferrals.toLocaleString()],
                    ["Total network", user.networkReferrals.toLocaleString()],
                    ["Qualified direct", user.qualifyingDirectReferrals.toLocaleString()],
                    ["Referral earnings", money(user.referralEarnings)],
                  ].map(([label, value]) => (
                    <div key={label} className="min-w-0 rounded-xl border border-white/[0.06] bg-black/15 p-3">
                      <dt className="text-[11px] text-white/45">{label}</dt>
                      <dd className="mt-1 break-words text-sm font-medium text-white">{value}</dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-3 flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-white/45">
                  <span>Referred by: <span className="text-white/70">{referrer?.email ?? "—"}</span></span>
                  <span>Joined {dateTime(user.createdAt)}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedUserId(user.id)}
                  className="mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#a3ff12]/20 bg-[#a3ff12]/[0.07] px-4 text-sm font-medium text-[#c8ff80] transition hover:bg-[#a3ff12]/[0.12]"
                >
                  View referral details <ChevronRight size={16} />
                </button>
              </article>
            );
          })}
          {matchingUsers.length === 0 && (
            <p className="rounded-2xl border border-white/10 bg-[#11151d] px-4 py-10 text-center text-sm text-white/45 sm:col-span-2">
              No users match your search.
            </p>
          )}
        </div>
        <div className={`${tableScrollClass} hidden 2xl:block`} role="region" aria-label="Users and referrals table" tabIndex={0}>
          <table className="w-full min-w-[1120px] text-left text-sm">
            <thead className="border-b border-white/10 text-xs uppercase tracking-wider text-white/40">
              <tr>
                <th className="px-5 py-4 font-medium">User</th>
                <th className="px-5 py-4 font-medium">Balance</th>
                <th className="px-5 py-4 font-medium">Total deposited</th>
                <th className="px-5 py-4 font-medium">Direct referrals</th>
                <th className="px-5 py-4 font-medium">Total network</th>
                <th className="px-5 py-4 font-medium">Qualified direct</th>
                <th className="px-5 py-4 font-medium">Referral earnings</th>
                <th className="px-5 py-4 font-medium">Status</th>
                <th className="px-5 py-4 font-medium">Referred by</th>
                <th className="px-5 py-4 font-medium">Joined</th>
                <th className="px-5 py-4" />
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {matchingUsers.map((user) => {
                const parent = referralsByMemberLevel.get(`${user.id}:1`);
                return (
                  <tr key={user.id} className="text-white/75 hover:bg-white/[0.025]">
                    <td className="px-5 py-4">
                      <div className="font-medium text-white">{user.email ?? "Email unavailable"}</div>
                      <div className="mt-1 max-w-48 truncate font-mono text-xs text-white/35">{user.id}</div>
                    </td>
                    <td className="px-5 py-4">{money(user.balance)}</td>
                    <td className="px-5 py-4">{money(user.totalDeposited)}</td>
                    <td className="px-5 py-4 font-semibold text-white">{user.directReferrals}</td>
                    <td className="px-5 py-4">{user.networkReferrals}</td>
                    <td className="px-5 py-4">{user.qualifyingDirectReferrals}</td>
                    <td className="px-5 py-4 text-[#a3ff12]">{money(user.referralEarnings)}</td>
                    <td className="px-5 py-4"><StatusBadge status={user.isActive ? "active" : "inactive"} /></td>
                    <td className="px-5 py-4">{usersById.get(parent?.referrerId ?? "")?.email ?? "—"}</td>
                    <td className="px-5 py-4 text-white/50">{dateTime(user.createdAt)}</td>
                    <td className="px-5 py-4">
                      <button
                        type="button"
                        onClick={() => setSelectedUserId(user.id)}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-[#a3ff12] hover:bg-[#a3ff12]/10"
                      >
                        Referral tree <ChevronRight size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {matchingUsers.length === 0 && <EmptyRow columns={11} label="No users match your search." />}
            </tbody>
          </table>
        </div>
        {selectedUser && (
          <section className="mt-5 rounded-2xl border border-white/10 bg-[#11151d] p-5 sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-[0.18em] text-[#a3ff12]">Referral tree</p>
                <h3 className="mt-2 break-all text-lg font-semibold text-white">{selectedUser.email ?? selectedUser.id}</h3>
                <p className="mt-1 text-xs text-white/45">
                  {selectedUser.directReferrals} direct · {selectedUser.networkReferrals} total network · {selectedUser.qualifyingDirectReferrals} qualifying direct · {money(selectedUser.referralEarnings)} earned
                </p>
                <p className="mt-2 text-xs text-white/40">
                  Confirmed deposits determine active status: at least $100 USDT.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUserId(null)}
                className="rounded-lg border border-white/10 p-2 text-white/55 hover:text-white"
                aria-label="Close referral tree"
              >
                <X size={16} />
              </button>
            </div>
            <div className="mt-5 grid gap-3 lg:grid-cols-3">
              {[1, 2, 3].map((level) => {
                const members = data.referrals.filter(
                  (referral) => referral.referrerId === selectedUser.id && referral.level === level,
                );
                return (
                  <div key={level} className="rounded-xl border border-white/[0.08] bg-[#0c1016] p-4">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-white">Level {level}</p>
                      <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-xs text-white/55">{members.length}</span>
                    </div>
                    <div className="mt-3 space-y-2">
                      {members.length ? members.map((referral) => {
                        const member = usersById.get(referral.userId);
                        return (
                          <div key={referral.userId} className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                            <p className="break-all text-sm font-medium text-white/80">
                              {referral.userEmail ?? member?.email ?? "Email unavailable"}
                            </p>
                            <p className="mt-1 break-all font-mono text-[10px] text-white/35">{referral.userId}</p>
                            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="text-white/55">
                                Confirmed deposits {money(referral.confirmedDepositTotal)}
                              </span>
                              <StatusBadge status={referral.confirmedDepositTotal >= 100 ? "active" : "inactive"} />
                            </div>
                            <p className="mt-2 break-words text-xs text-white/45">
                              Referred by <span className="text-white/75">
                                {referral.referrerEmail ?? usersById.get(referral.referrerId)?.email ?? referral.referrerId}
                              </span>
                            </p>
                            <p className="mt-1 text-[10px] text-white/35">
                              Joined {dateTime(referral.userCreatedAt)}
                            </p>
                          </div>
                        );
                      }) : <p className="text-sm text-white/35">No members at this level.</p>}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </>
    );
  }

  function renderDeposits() {
    const pendingDeposits = matchingDeposits.filter((deposit) =>
      deposit.status === "pending" || deposit.status === "pending_admin_approval",
    );

    return (
      <div className="space-y-5">
        <section className="rounded-2xl border border-amber-300/20 bg-amber-300/[0.04] p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">Pending deposit approval</h2>
              <p className="mt-1 text-xs text-white/45">{pendingDeposits.length} deposit{pendingDeposits.length === 1 ? "" : "s"} awaiting review</p>
            </div>
            <Clock3 size={18} className="text-amber-200" />
          </div>
          {pendingDeposits.length === 0 ? (
            <p className="mt-4 border-t border-white/[0.06] pt-4 text-sm text-white/40">No deposits are awaiting review.</p>
          ) : (
            <div className="mt-4 space-y-3">
              {pendingDeposits.map((deposit) => (
                <article key={deposit.id} className="rounded-xl border border-white/[0.08] bg-[#11151d] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="break-all text-sm font-medium text-white">{deposit.email ?? "Email unavailable"}</p>
                      <p className="mt-1 text-xs text-white/45">{deposit.chain} · {money(deposit.verifiedAmount ?? deposit.submittedAmount ?? deposit.amount)} · {dateTime(deposit.createdAt)}</p>
                      {deposit.expectedAmount != null && (
                        <p className="mt-1 text-xs text-white/45">Expected {money(deposit.expectedAmount)} · Submitted {money(deposit.submittedAmount ?? deposit.verifiedAmount ?? deposit.amount)}</p>
                      )}
                    </div>
                    <StatusBadge status={deposit.status} />
                  </div>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <label className="text-xs text-white/50">
                      Verified amount
                      <input
                        type="number"
                        min="0"
                        step="0.000001"
                        value={depositReviewAmount[deposit.id] ?? String(deposit.verifiedAmount ?? deposit.submittedAmount ?? deposit.amount)}
                        onChange={(event) => setDepositReviewAmount((current) => ({ ...current, [deposit.id]: event.target.value }))}
                        className="mt-2 h-10 w-full rounded-lg border border-white/10 bg-black/20 px-3 text-sm text-white outline-none focus:border-[#a3ff12]/60"
                      />
                    </label>
                    <label className="text-xs text-white/50">
                      Admin note / rejection reason
                      <input
                        type="text"
                        value={depositReviewNote[deposit.id] ?? ""}
                        onChange={(event) => setDepositReviewNote((current) => ({ ...current, [deposit.id]: event.target.value }))}
                        placeholder="Required when rejecting"
                        className="mt-2 h-10 w-full rounded-lg border border-white/10 bg-black/20 px-3 text-sm text-white outline-none placeholder:text-white/25 focus:border-[#a3ff12]/60"
                      />
                    </label>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => reviewDeposit(deposit.id, "approved")}
                      className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#a3ff12]/20 bg-[#a3ff12]/10 px-4 text-xs font-medium text-[#c8ff80] disabled:opacity-50"
                    >
                      <Check size={15} /> Approve
                    </button>
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => reviewDeposit(deposit.id, "rejected")}
                      className="inline-flex h-10 items-center gap-2 rounded-lg border border-red-400/20 bg-red-400/10 px-4 text-xs font-medium text-red-200 disabled:opacity-50"
                    >
                      <X size={15} /> Reject
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <div className={tableScrollClass} role="region" aria-label="Deposits table. Scroll horizontally to see all columns." tabIndex={0}>
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="border-b border-white/10 text-xs uppercase tracking-wider text-white/40">
            <tr>
              <th className="px-5 py-4 font-medium">User</th>
              <th className="px-5 py-4 font-medium">Network</th>
              <th className="px-5 py-4 font-medium">Amount</th>
              <th className="px-5 py-4 font-medium">Transaction</th>
              <th className="px-5 py-4 font-medium">Status</th>
              <th className="px-5 py-4 font-medium">Date</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {matchingDeposits.map((deposit) => {
              const txUrl = deposit.chain === "TRON"
                ? `https://tronscan.org/#/transaction/${encodeURIComponent(deposit.txHash)}`
                : `https://bscscan.com/tx/${encodeURIComponent(deposit.txHash)}`;
              return (
                <tr key={deposit.id} className="text-white/70">
                  <td className="px-5 py-4 text-white">{deposit.email ?? "Email unavailable"}</td>
                  <td className="px-5 py-4">{deposit.chain}</td>
                  <td className="px-5 py-4">{money(deposit.verifiedAmount ?? deposit.submittedAmount ?? deposit.amount)}</td>
                  <td className="px-5 py-4">
                    <a href={txUrl} target="_blank" rel="noreferrer" className="font-mono text-xs text-[#a3ff12] hover:underline">
                      {deposit.txHash.slice(0, 12)}…{deposit.txHash.slice(-6)}
                    </a>
                  </td>
                  <td className="px-5 py-4"><StatusBadge status={deposit.status} /></td>
                  <td className="px-5 py-4 text-white/50">{dateTime(deposit.createdAt)}</td>
                </tr>
              );
            })}
            {matchingDeposits.length === 0 && <EmptyRow columns={6} label="No deposits match your search." />}
          </tbody>
        </table>
      </div>
      </div>
    );
  }

  function renderWithdrawals() {
    return (
      <div className={tableScrollClass} role="region" aria-label="Withdrawals table. Scroll horizontally to see all columns." tabIndex={0}>
        <table className="w-full min-w-[850px] text-left text-sm">
          <thead className="border-b border-white/10 text-xs uppercase tracking-wider text-white/40">
            <tr>
              <th className="px-5 py-4 font-medium">User / address</th>
              <th className="px-5 py-4 font-medium">Network</th>
              <th className="px-5 py-4 font-medium">Amount</th>
              <th className="px-5 py-4 font-medium">Status</th>
              <th className="px-5 py-4 font-medium">Requested</th>
              <th className="px-5 py-4 font-medium">Review</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {matchingWithdrawals.map((withdrawal) => (
              <tr key={withdrawal.id} className="text-white/70">
                <td className="px-5 py-4">
                  <div className="text-white">{withdrawal.email ?? "Email unavailable"}</div>
                  <div className="mt-1 max-w-64 truncate font-mono text-xs text-white/40">{withdrawal.address}</div>
                </td>
                <td className="px-5 py-4">{withdrawal.chain}</td>
                <td className="px-5 py-4">{money(withdrawal.amount)}</td>
                <td className="px-5 py-4"><StatusBadge status={withdrawal.status} /></td>
                <td className="px-5 py-4 text-white/50">{dateTime(withdrawal.createdAt)}</td>
                <td className="px-5 py-4">
                  {withdrawal.status === "pending" ? (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => reviewWithdrawal(withdrawal.id, "approved")}
                        className="inline-flex min-h-11 items-center gap-1 rounded-lg bg-[#a3ff12] px-3 py-2 text-xs font-semibold text-black disabled:opacity-50"
                      >
                        {isPending ? <LoaderCircle className="animate-spin" size={13} /> : <Check size={13} />} Approve
                      </button>
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => reviewWithdrawal(withdrawal.id, "rejected")}
                        className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-red-400/20 px-3 py-2 text-xs text-red-300 hover:bg-red-400/10 disabled:opacity-50"
                      >
                        <X size={13} /> Reject
                      </button>
                    </div>
                  ) : <span className="text-xs text-white/35">Reviewed</span>}
                </td>
              </tr>
            ))}
            {matchingWithdrawals.length === 0 && <EmptyRow columns={6} label="No withdrawals match your search." />}
          </tbody>
        </table>
      </div>
    );
  }

  function renderMining() {
    return (
      <div className={tableScrollClass} role="region" aria-label="Mining rewards table. Scroll horizontally to see all columns." tabIndex={0}>
        <table className="w-full min-w-[600px] text-left text-sm">
          <thead className="border-b border-white/10 text-xs uppercase tracking-wider text-white/40">
            <tr>
              <th className="px-5 py-4 font-medium">User</th>
              <th className="px-5 py-4 font-medium">Reward</th>
              <th className="px-5 py-4 font-medium">Claimed at</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {matchingMining.map((claim, index) => (
              <tr key={`${claim.userId}-${claim.createdAt}-${index}`} className="text-white/70">
                <td className="px-5 py-4 text-white">{claim.email ?? claim.userId}</td>
                <td className="px-5 py-4">{money(claim.amount)}</td>
                <td className="px-5 py-4 text-white/50">{dateTime(claim.createdAt)}</td>
              </tr>
            ))}
            {matchingMining.length === 0 && <EmptyRow columns={3} label="No mining claims match your search." />}
          </tbody>
        </table>
      </div>
    );
  }

  const metricCards = [
    { label: "Registered users", value: data.metrics.users.toLocaleString(), Icon: Users },
    { label: "Direct referrals", value: data.metrics.directReferrals.toLocaleString(), Icon: Users },
    { label: "Approved deposits", value: money(data.metrics.deposits), Icon: ArrowDownLeft },
    { label: "Approved withdrawals", value: money(data.metrics.withdrawals), Icon: ArrowUpRight },
    { label: "Referral commissions", value: money(data.metrics.commissions), Icon: CircleDollarSign },
    { label: "Mining rewards", value: money(data.metrics.mining), Icon: Coins },
  ];

  return (
    <div className="min-h-screen bg-[#090c11] text-white">
      <aside className="border-b border-white/[0.08] bg-[#0d1118] px-4 py-5 sm:px-6 lg:fixed lg:inset-y-0 lg:left-0 lg:z-10 lg:flex lg:w-64 lg:flex-col lg:border-b-0 lg:border-r lg:px-5">
        <Link href="/" className="inline-flex items-center gap-3 text-lg font-semibold tracking-wide">
          <span className="grid size-9 place-items-center rounded-xl bg-[#a3ff12]/10 text-[#a3ff12]"><ShieldCheck size={20} /></span>
          <span>ROYAL <span className="text-white/55">ADMIN</span></span>
        </Link>
        <p className="mt-8 hidden text-[11px] font-semibold uppercase tracking-[0.2em] text-white/35 lg:block">Workspace</p>
        <nav className="mt-5 flex gap-2 overflow-x-auto lg:flex-col">
          {sections.map(({ label, Icon }) => (
            <button
              type="button"
              key={label}
              onClick={() => { setSection(label); setSearch(""); setFeedback(null); }}
              className={`flex shrink-0 items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition ${
                section === label ? "bg-[#a3ff12]/10 font-medium text-[#a3ff12]" : "text-white/55 hover:bg-white/[0.05] hover:text-white"
              }`}
            >
              <Icon size={17} /> {label}
            </button>
          ))}
        </nav>
        <div className="mt-auto hidden rounded-xl border border-white/[0.08] bg-white/[0.025] p-4 text-xs leading-5 text-white/40 lg:block">
          <ShieldCheck size={17} className="mb-2 text-[#a3ff12]" />
          Admin actions are verified on the server and in the database.
        </div>
      </aside>

      <main className="mx-auto max-w-[1500px] px-4 py-6 sm:px-6 lg:ml-64 lg:px-9 lg:py-9">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.2em] text-[#a3ff12]">Royal Place</p>
            <h1 className="mt-2 text-2xl font-semibold sm:text-3xl">{section}</h1>
            <p className="mt-2 text-sm text-white/45">Platform activity and account operations.</p>
          </div>
          {section !== "Overview" && (
            <label className="flex h-11 w-full max-w-sm items-center gap-2 rounded-xl border border-white/10 bg-[#11151d] px-3 text-white/45 focus-within:border-[#a3ff12]/40">
              <Search size={17} />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={`Search ${section.toLowerCase()}...`}
                className="w-full bg-transparent text-sm text-white outline-none placeholder:text-white/30"
              />
            </label>
          )}
        </header>

        {feedback && (
          <p role={feedback.ok ? "status" : "alert"} className={`mt-5 rounded-xl border px-4 py-3 text-sm ${
            feedback.ok ? "border-[#a3ff12]/20 bg-[#a3ff12]/[0.06] text-[#c7ff82]" : "border-red-400/20 bg-red-400/[0.06] text-red-200"
          }`}>{feedback.message}</p>
        )}

        {section === "Overview" ? (
          <>
            <section className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {metricCards.map(({ label, value, Icon }) => (
                <article key={label} className="rounded-2xl border border-white/[0.08] bg-[#11151d] p-5">
                  <div className="flex items-center justify-between">
                    <p className="text-sm text-white/45">{label}</p>
                    <Icon size={17} className="text-[#a3ff12]" />
                  </div>
                  <p className="mt-5 text-xl font-semibold tracking-tight text-white">{value}</p>
                </article>
              ))}
            </section>
            <section className="mt-6 grid gap-4 xl:grid-cols-2">
              <article className="rounded-2xl border border-white/[0.08] bg-[#11151d] p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-semibold">Recent deposits</h2>
                    <p className="mt-1 text-xs text-white/40">{data.deposits.length.toLocaleString()} total records</p>
                  </div>
                  <button onClick={() => setSection("Deposits")} className="text-xs text-[#a3ff12] hover:underline">View all</button>
                </div>
                <div className="mt-4 space-y-3">
                  {data.deposits.slice(0, 5).map((item) => (
                    <div key={item.id} className="flex items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm text-white">{item.email ?? "Email unavailable"}</p>
                        <p className="mt-1 text-xs text-white/40">{item.chain} · {dateTime(item.createdAt)}</p>
                      </div>
                      <p className="shrink-0 text-sm font-medium">{money(item.verifiedAmount ?? item.submittedAmount ?? item.amount)}</p>
                    </div>
                  ))}
                  {!data.deposits.length && <p className="py-5 text-sm text-white/40">No deposits yet.</p>}
                </div>
              </article>
              <article className="rounded-2xl border border-white/[0.08] bg-[#11151d] p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-semibold">Pending deposit approvals</h2>
                    <p className="mt-1 text-xs text-white/40">{data.deposits.filter((item) => item.status === "pending" || item.status === "pending_admin_approval").length} awaiting review</p>
                  </div>
                  <button onClick={() => setSection("Deposits")} className="text-xs text-[#a3ff12] hover:underline">Review queue</button>
                </div>
                <div className="mt-4 space-y-3">
                  {data.deposits.filter((item) => item.status === "pending" || item.status === "pending_admin_approval").slice(0, 5).map((item) => (
                    <div key={item.id} className="flex items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm text-white">{item.email ?? "Email unavailable"}</p>
                        <p className="mt-1 text-xs text-white/40">{item.chain} · {dateTime(item.createdAt)}</p>
                      </div>
                      <p className="shrink-0 text-sm font-medium">{money(item.verifiedAmount ?? item.submittedAmount ?? item.amount)}</p>
                    </div>
                  ))}
                  {!data.deposits.some((item) => item.status === "pending" || item.status === "pending_admin_approval") && (
                    <p className="py-5 text-sm text-white/40">No deposits are awaiting review.</p>
                  )}
                </div>
              </article>
            </section>
          </>
        ) : (
          <section className="mt-7">
            {section === "Users & Referrals" && renderUsers()}
            {section === "Deposits" && renderDeposits()}
            {section === "Withdrawals" && renderWithdrawals()}
            {section === "Mining Logs" && renderMining()}
          </section>
        )}
        <footer className="mt-8 flex items-center gap-2 text-xs text-white/30">
          <Clock3 size={14} /> Dashboard data reflects the latest database snapshot.
        </footer>
      </main>
    </div>
  );
}

function EmptyRow({ columns, label }: { columns: number; label: string }) {
  return (
    <tr>
      <td colSpan={columns} className="px-5 py-12 text-center text-sm text-white/40">{label}</td>
    </tr>
  );
}
