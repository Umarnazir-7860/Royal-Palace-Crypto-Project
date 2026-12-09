import "server-only";

import { createAuthenticatedSupabaseClient } from "@/lib/supabase/server";

export type AdminDashboardData = {
  metrics: {
    users: number;
    deposits: number;
    withdrawals: number;
    commissions: number;
    mining: number;
    directReferrals: number;
  };
  users: Array<{
    id: string;
    email: string | null;
    balance: number;
    totalDeposited: number;
    isActive: boolean;
    directReferrals: number;
    networkReferrals: number;
    qualifyingDirectReferrals: number;
    referralEarnings: number;
    createdAt: string;
  }>;
  deposits: Array<{
    id: string;
    userId: string;
    email: string | null;
    chain: string;
    txHash: string;
    amount: number;
    status: string;
    txMode: string | null;
    expectedAmount: number | null;
    submittedAmount: number | null;
    verifiedAmount: number | null;
    receiptPath: string | null;
    createdAt: string;
  }>;
  withdrawals: Array<{
    id: string;
    userId: string;
    email: string | null;
    chain: string;
    address: string;
    amount: number;
    status: string;
    createdAt: string;
  }>;
  referrals: Array<{
    userId: string;
    referrerId: string;
    level: number;
    userEmail: string | null;
    referrerEmail: string | null;
    userCreatedAt: string;
    confirmedDepositTotal: number;
  }>;
  mining: Array<{ userId: string; email: string | null; amount: number; createdAt: string }>;
};

type ProfileRow = {
  id: string;
  email: string | null;
  available_balance: number | string;
  created_at: string;
};
type DepositRow = {
  id: string;
  user_id: string;
  chain: string;
  tx_hash: string;
  amount_usd: number | string;
  status: string;
  tx_mode?: string | null;
  expected_amount?: number | string | null;
  submitted_amount?: number | string | null;
  verified_amount?: number | string | null;
  receipt_path?: string | null;
  created_at: string;
};
type WithdrawalRow = {
  id: string;
  user_id: string;
  chain: string;
  payout_address: string;
  amount_usd: number | string;
  status: string;
  created_at: string;
};
type ReferralRow = {
  user_id: string;
  referrer_id: string;
  level: number;
  user_email: string | null;
  referrer_email: string | null;
  user_created_at: string;
  confirmed_deposit_total: number | string;
};
type CommissionRow = { referrer_id: string; amount_usd: number | string };
type TransactionRow = { user_id: string; amount: number | string; created_at: string; type: string };

async function fetchAll<T>(
  resource: string,
  queryPage: (from: number, to: number) => PromiseLike<{
    data: T[] | null;
    error: { message?: string; code?: string; details?: string; hint?: string } | null;
  }>,
): Promise<T[]> {
  const rows: T[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await queryPage(from, from + pageSize - 1);
    if (error) {
      const diagnostic = [
        error.message || "Supabase returned no error message.",
        error.code && `Code: ${error.code}`,
        error.details && `Details: ${error.details}`,
        error.hint && `Hint: ${error.hint}`,
      ].filter(Boolean).join(" ");
      throw new Error(`Could not load ${resource}: ${diagnostic}`);
    }
    const page = data ?? [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

export async function getAdminDashboardData(): Promise<AdminDashboardData | null> {
  const sessionClient = await createAuthenticatedSupabaseClient();
  const { data: { user }, error: authError } = await sessionClient.auth.getUser();
  if (authError || !user) return null;

  const { data: profile, error: roleError } = await sessionClient
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle<{ role: string }>();
  if (roleError) throw new Error(`Could not verify admin role: ${roleError.message}`);
  if (profile?.role !== "admin") return null;

  const [profileRows, depositRows, withdrawalRows, referralRows, commissionRows, transactionRows] = await Promise.all([
    fetchAll<ProfileRow>("profiles", (from, to) => sessionClient.from("profiles")
      .select("id,email,available_balance,created_at")
      .order("created_at", { ascending: false })
      .range(from, to)),
    fetchAll<DepositRow>("deposits", (from, to) => sessionClient.from("deposits")
      .select("id,user_id,chain,tx_hash,amount_usd,status,tx_mode,expected_amount,submitted_amount,verified_amount,receipt_path,created_at")
      .order("created_at", { ascending: false })
      .range(from, to)),
    fetchAll<WithdrawalRow>("withdrawals", (from, to) => sessionClient.from("withdrawals")
      .select("id,user_id,chain,payout_address,amount_usd,status,created_at")
      .order("created_at", { ascending: false })
      .range(from, to)),
    fetchAll<ReferralRow>("referral member details", (from, to) => sessionClient.rpc("admin_get_referral_details", {
      p_offset: from,
      p_limit: to - from + 1,
    })),
    fetchAll<CommissionRow>("referral commissions", (from, to) => sessionClient.from("referral_commissions")
      .select("referrer_id,amount_usd")
      .range(from, to)),
    fetchAll<TransactionRow>("mining transactions", (from, to) => sessionClient.from("transactions")
      .select("user_id,amount,created_at,type")
      .eq("type", "mining_reward")
      .order("created_at", { ascending: false })
      .range(from, to)),
  ]);

  const profilesById = new Map(profileRows.map((row) => [row.id, row]));
  const depositsByUser = new Map<string, number>();
  for (const row of depositRows) {
    if (row.status === "confirmed") {
      depositsByUser.set(row.user_id, (depositsByUser.get(row.user_id) ?? 0) + Number(row.amount_usd));
    }
  }
  const referralsByUser = new Map<string, ReferralRow[]>();
  for (const referral of referralRows) {
    const userReferrals = referralsByUser.get(referral.referrer_id) ?? [];
    userReferrals.push(referral);
    referralsByUser.set(referral.referrer_id, userReferrals);
  }
  const referralEarningsByUser = new Map<string, number>();
  for (const commission of commissionRows) {
    referralEarningsByUser.set(
      commission.referrer_id,
      (referralEarningsByUser.get(commission.referrer_id) ?? 0) + Number(commission.amount_usd),
    );
  }
  const users = profileRows.map((row) => ({
    id: row.id,
    email: row.email,
    balance: Number(row.available_balance),
    totalDeposited: depositsByUser.get(row.id) ?? 0,
    isActive: (depositsByUser.get(row.id) ?? 0) >= 100,
    directReferrals: (referralsByUser.get(row.id) ?? []).filter((referral) => referral.level === 1).length,
    networkReferrals: (referralsByUser.get(row.id) ?? []).length,
    qualifyingDirectReferrals: (referralsByUser.get(row.id) ?? [])
      .filter((referral) => referral.level === 1 && Number(referral.confirmed_deposit_total) >= 100).length,
    referralEarnings: referralEarningsByUser.get(row.id) ?? 0,
    createdAt: row.created_at,
  }));

  return {
    metrics: {
      users: profileRows.length,
      deposits: depositRows.filter((row) => row.status === "confirmed").reduce((sum, row) => sum + Number(row.amount_usd), 0),
      withdrawals: withdrawalRows.filter((row) => row.status === "approved" || row.status === "paid").reduce((sum, row) => sum + Number(row.amount_usd), 0),
      commissions: commissionRows.reduce((sum, row) => sum + Number(row.amount_usd), 0),
      mining: transactionRows.reduce((sum, row) => sum + Number(row.amount), 0),
      directReferrals: referralRows.filter((row) => row.level === 1).length,
    },
    users,
    deposits: depositRows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      email: profilesById.get(row.user_id)?.email ?? null,
      chain: row.chain,
      txHash: row.tx_hash,
      amount: Number(row.amount_usd),
      status: row.status,
      txMode: row.tx_mode ?? null,
      expectedAmount: row.expected_amount == null ? null : Number(row.expected_amount),
      submittedAmount: row.submitted_amount == null ? null : Number(row.submitted_amount),
      verifiedAmount: row.verified_amount == null ? null : Number(row.verified_amount),
      receiptPath: row.receipt_path ?? null,
      createdAt: row.created_at,
    })),
    withdrawals: withdrawalRows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      email: profilesById.get(row.user_id)?.email ?? null,
      chain: row.chain,
      address: row.payout_address,
      amount: Number(row.amount_usd),
      status: row.status,
      createdAt: row.created_at,
    })),
    referrals: referralRows.map((row) => ({
      userId: row.user_id,
      referrerId: row.referrer_id,
      level: row.level,
      userEmail: row.user_email,
      referrerEmail: row.referrer_email,
      userCreatedAt: row.user_created_at,
      confirmedDepositTotal: Number(row.confirmed_deposit_total),
    })),
    mining: transactionRows.map((row) => ({
      userId: row.user_id,
      email: profilesById.get(row.user_id)?.email ?? null,
      amount: Number(row.amount),
      createdAt: row.created_at,
    })),
  };
}
