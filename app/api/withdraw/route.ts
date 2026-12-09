import { NextResponse } from "next/server";
import { createAuthenticatedSupabaseClient, createSupabaseAdminClient } from "@/lib/supabase/server";
import { sendTransactionalEmail } from "@/lib/email";

type Chain = "TRON" | "BSC";
type WithdrawalResult = {
  ok: boolean;
  code?: string;
  withdrawal_id?: string;
  status?: string;
  locked_until?: string;
};

export async function GET() {
  const supabase = await createAuthenticatedSupabaseClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: "Sign in to check withdrawal eligibility." }, { status: 401 });
  }

  const { data, error } = await supabase.rpc("get_withdrawal_eligibility");
  if (error) {
    console.error("Could not check withdrawal eligibility:", error.message);
    return NextResponse.json({ error: "Could not check withdrawal eligibility." }, { status: 500 });
  }
  if (
    !isRecord(data)
    || typeof data.mining_active !== "boolean"
    || typeof data.has_active_package !== "boolean"
    || typeof data.withdrawal_unlocked !== "boolean"
  ) {
    console.error("Withdrawal eligibility returned an invalid result.");
    return NextResponse.json({ error: "Could not check withdrawal eligibility." }, { status: 500 });
  }
  const availableBalance = Number(data.available_balance);
  const qualifyingEarnings = Number(data.qualifying_earnings);
  if (!Number.isFinite(availableBalance) || !Number.isFinite(qualifyingEarnings)) {
    console.error("Withdrawal eligibility returned an invalid balance or earnings total.");
    return NextResponse.json({ error: "Your withdrawal eligibility is invalid." }, { status: 500 });
  }

  return NextResponse.json({
    miningActive: data.mining_active,
    availableBalance,
    hasActivePackage: data.has_active_package,
    qualifyingEarnings,
    withdrawalUnlocked: data.withdrawal_unlocked,
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const supabase = await createAuthenticatedSupabaseClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: "Sign in before requesting a withdrawal." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  if (!isRecord(body) || !isChain(body.chain) || typeof body.payoutAddress !== "string") {
    return NextResponse.json({ error: "Provide a supported network and payout address." }, { status: 400 });
  }

  const payoutAddress = body.payoutAddress.trim();
  if (!isPayoutAddressValid(body.chain, payoutAddress)) {
    return NextResponse.json({ error: "Payout address is invalid for the selected network." }, { status: 400 });
  }
  const amount = parseAmount(body.amount);
  if (amount === null) {
    return NextResponse.json({ error: "Withdrawal amount must be a positive amount with no more than six decimal places." }, { status: 400 });
  }

  const { data, error } = await supabase.rpc("request_withdrawal", {
    p_chain: body.chain,
    p_payout_address: payoutAddress,
    p_amount_usd: amount,
  });
  if (error) {
    console.error("Withdrawal request failed:", error.message);
    return NextResponse.json({ error: "Withdrawal request could not be processed. Please try again." }, { status: 500 });
  }

  if (!isWithdrawalResult(data)) {
    console.error("Withdrawal request returned an invalid response.");
    return NextResponse.json({ error: "Withdrawal request could not be processed. Please try again." }, { status: 500 });
  }

  if (!data.ok) {
    switch (data.code) {
      case "MINING_ACTIVE":
        return NextResponse.json({ error: "Withdrawals are locked during a mining session and its 24-hour cooldown." }, { status: 400 });
      case "PACKAGE_REQUIRED":
        return NextResponse.json({ error: "Activate a package before requesting a withdrawal." }, { status: 403 });
      case "EARNINGS_REQUIRED":
        return NextResponse.json({ error: "Withdrawals unlock after you earn at least $50 from mining or referral commissions." }, { status: 403 });
      case "MINIMUM_WITHDRAWAL":
        return NextResponse.json({ error: "The minimum withdrawal amount is $50." }, { status: 400 });
      case "INSUFFICIENT_BALANCE":
        return NextResponse.json({ error: "Withdrawal amount exceeds your available balance." }, { status: 400 });
      case "INVALID_REQUEST":
        return NextResponse.json({ error: "Withdrawal request is invalid." }, { status: 400 });
      default:
        console.error("Withdrawal request returned an unknown rejection code:", data.code);
        return NextResponse.json({ error: "Withdrawal request could not be processed." }, { status: 500 });
    }
  }

  if (!data.withdrawal_id || !data.locked_until || data.status !== "pending") {
    console.error("Withdrawal request returned incomplete success details.");
    return NextResponse.json({ error: "Withdrawal request could not be processed. Please contact support." }, { status: 500 });
  }

  const admin = createSupabaseAdminClient();
  const { data: adminProfiles } = await admin
    .from("profiles")
    .select("email")
    .eq("role", "admin");
  await sendTransactionalEmail({
    to: (adminProfiles ?? []).map((profile) => profile.email).filter((email): email is string => Boolean(email)),
    subject: "New withdrawal awaiting approval",
    text: `${user.email ?? "A user"} requested a $${amount} USDT withdrawal on ${body.chain}. Payout address: ${payoutAddress}`,
  });
  if (user.email) {
    await sendTransactionalEmail({
      to: [user.email],
      subject: "Withdrawal request submitted",
      text: `Your $${amount} USDT withdrawal request was submitted and is awaiting admin approval.`,
    });
  }

  return NextResponse.json({
    withdrawalId: data.withdrawal_id,
    status: data.status,
    lockedUntil: data.locked_until,
  }, { status: 201 });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isChain(value: unknown): value is Chain {
  return value === "TRON" || value === "BSC";
}

function isPayoutAddressValid(chain: Chain, address: string): boolean {
  return chain === "TRON"
    ? /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)
    : /^0x[0-9a-fA-F]{40}$/.test(address);
}

function parseAmount(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const amount = String(value).trim();
  if (
    !/^(?:0|[1-9]\d{0,13})(?:\.\d{1,6})?$/.test(amount)
    || !Number.isFinite(Number(amount))
    || Number(amount) <= 0
  ) return null;
  return amount;
}

function isWithdrawalResult(value: unknown): value is WithdrawalResult {
  if (!isRecord(value)) return false;
  return typeof value.ok === "boolean"
    && (value.code === undefined || typeof value.code === "string")
    && (value.withdrawal_id === undefined || typeof value.withdrawal_id === "string")
    && (value.status === undefined || typeof value.status === "string")
    && (value.locked_until === undefined || typeof value.locked_until === "string");
}