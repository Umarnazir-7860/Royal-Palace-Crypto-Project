"use server";

import { createAuthenticatedSupabaseClient } from "@/lib/supabase/server";

export type PackagePurchaseResult =
  | { ok: true; amount: number; balanceAfter: number }
  | { ok: false; error: string };

export async function purchasePackageWithBalanceAction(
  packageId: string,
  requestId: string,
): Promise<PackagePurchaseResult> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(packageId)) {
    return { ok: false, error: "The selected package is invalid. Refresh and try again." };
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    return { ok: false, error: "The purchase confirmation is invalid. Close it and try again." };
  }

  const supabase = await createAuthenticatedSupabaseClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return { ok: false, error: "Sign in before purchasing a package with your available balance." };
  }

  const { data, error } = await supabase.rpc("purchase_package_with_balance", {
    p_package_id: packageId,
    p_request_id: requestId,
  });
  if (error) {
    console.error("Wallet package purchase failed:", error.message, error.code);
    if (error.code === "PGRST202" || error.code === "42883") {
      return {
        ok: false,
        error: "Wallet package purchases are not configured yet. Apply the latest Supabase migration, then try again.",
      };
    }
    return { ok: false, error: "Could not complete the package purchase. Refresh and try again." };
  }

  if (!isRecord(data)) {
    console.error("Wallet package purchase returned invalid data.");
    return { ok: false, error: "The purchase service returned an invalid response. Please contact support." };
  }
  if (data.ok === false && data.code === "INSUFFICIENT_BALANCE") {
    return { ok: false, error: "Your available balance is no longer enough. Refresh the page or use crypto recharge." };
  }
  if (data.ok === false && data.code === "PACKAGE_UNAVAILABLE") {
    return { ok: false, error: "This package is no longer available. Refresh and choose another package." };
  }
  if (data.ok === false && data.code === "IDEMPOTENCY_CONFLICT") {
    return { ok: false, error: "This confirmation was already used for a different package. Close it and try again." };
  }
  if (data.ok === false && data.code === "INVALID_REQUEST") {
    return { ok: false, error: "The purchase confirmation is invalid. Close it and try again." };
  }

  const amount = isNumericValue(data.amount) ? Number(data.amount) : Number.NaN;
  const balanceAfter = isNumericValue(data.balance_after) ? Number(data.balance_after) : Number.NaN;
  if (
    data.ok !== true
    || !Number.isFinite(amount)
    || amount <= 0
    || !Number.isFinite(balanceAfter)
    || balanceAfter < 0
  ) {
    console.error("Wallet package purchase returned invalid account values.");
    return { ok: false, error: "The purchase service returned invalid account data. Please contact support." };
  }

  return { ok: true, amount, balanceAfter };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNumericValue(value: unknown): value is number | string {
  return (typeof value === "number" || typeof value === "string")
    && (typeof value !== "string" || value.trim() !== "")
    && Number.isFinite(Number(value));
}
