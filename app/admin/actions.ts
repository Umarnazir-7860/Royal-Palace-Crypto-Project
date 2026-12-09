"use server";

import { revalidatePath } from "next/cache";
import { createAuthenticatedSupabaseClient } from "@/lib/supabase/server";
import { sendTransactionalEmail } from "@/lib/email";

export async function reviewWithdrawalAction(withdrawalId: string, decision: "approved" | "rejected") {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(withdrawalId)) {
    return { ok: false as const, error: "Invalid withdrawal request." };
  }
  if (decision !== "approved" && decision !== "rejected") {
    return { ok: false as const, error: "Invalid withdrawal decision." };
  }

  const supabase = await createAuthenticatedSupabaseClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { ok: false as const, error: "Sign in is required." };

  const { data: profile, error: roleError } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle<{ role: string }>();
  if (roleError || profile?.role !== "admin") {
    return { ok: false as const, error: "Admin access required." };
  }

  const { error } = await supabase.rpc("admin_review_withdrawal", {
    p_withdrawal_id: withdrawalId,
    p_decision: decision,
  });
  if (error) {
    console.error("Admin withdrawal review failed:", error.message);
    return { ok: false as const, error: error.message };
  }

  const { data: withdrawal } = await supabase
    .from("withdrawals")
    .select("user_id,amount_usd,chain")
    .eq("id", withdrawalId)
    .maybeSingle<{ user_id: string; amount_usd: number | string; chain: string }>();
  if (withdrawal) {
    const { data: targetProfile } = await supabase
      .from("profiles")
      .select("email")
      .eq("id", withdrawal.user_id)
      .maybeSingle<{ email: string | null }>();
    if (targetProfile?.email) {
      await sendTransactionalEmail({
        to: [targetProfile.email],
        subject: `Withdrawal ${decision}`,
        text: `Your $${Number(withdrawal.amount_usd).toFixed(2)} USDT ${withdrawal.chain} withdrawal request was ${decision}.`,
      });
    }
  }

  revalidatePath("/admin");
  return { ok: true as const };
}

export async function reviewDepositAction(
  depositId: string,
  decision: "approved" | "rejected",
  verifiedAmount: number,
  adminNote: string,
) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(depositId)) {
    return { ok: false as const, error: "Invalid deposit request." };
  }
  if (decision !== "approved" && decision !== "rejected") {
    return { ok: false as const, error: "Invalid deposit decision." };
  }

  const supabase = await createAuthenticatedSupabaseClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { ok: false as const, error: "Sign in is required." };

  const { data: profile, error: roleError } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle<{ role: string }>();
  if (roleError || profile?.role !== "admin") {
    return { ok: false as const, error: "Admin access required." };
  }

  const { error } = await supabase.rpc("admin_review_deposit", {
    p_deposit_id: depositId,
    p_decision: decision,
    p_verified_amount: decision === "approved" ? verifiedAmount : null,
    p_admin_note: adminNote.trim() || null,
  });
  if (error) {
    console.error("Admin deposit review failed:", error.message);
    return { ok: false as const, error: error.message };
  }

  const { data: deposit } = await supabase
    .from("deposits")
    .select("user_id,amount_usd,chain")
    .eq("id", depositId)
    .maybeSingle<{ user_id: string; amount_usd: number | string; chain: string }>();
  if (deposit) {
    const { data: targetProfile } = await supabase
      .from("profiles")
      .select("email")
      .eq("id", deposit.user_id)
      .maybeSingle<{ email: string | null }>();
    if (targetProfile?.email) {
      await sendTransactionalEmail({
        to: [targetProfile.email],
        subject: `Deposit ${decision}`,
        text: decision === "approved"
          ? `Your $${Number(verifiedAmount).toFixed(2)} USDT ${deposit.chain} deposit was approved and processed.`
          : `Your $${Number(deposit.amount_usd).toFixed(2)} USDT ${deposit.chain} deposit was rejected.${adminNote.trim() ? ` Reason: ${adminNote.trim()}` : ""}`,
      });
    }
  }

  revalidatePath("/admin");
  return { ok: true as const };
}
