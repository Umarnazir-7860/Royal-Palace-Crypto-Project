import { NextResponse } from "next/server";
import { createAuthenticatedSupabaseClient } from "@/lib/supabase/server";

type StartMiningResult = {
  ok: boolean;
  code?: string;
  session_id?: string;
  status?: string;
  tier_level?: string;
  mining_rate?: number;
  yield_multiplier?: number;
  started_at?: string;
  ends_at?: string;
};

export async function POST() {
  const supabase = await createAuthenticatedSupabaseClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: "Sign in before starting mining." }, { status: 401 });
  }

  const { data, error } = await supabase.rpc("start_mining_session");
  if (error) {
    console.error("Could not start mining session:", error.message);
    return NextResponse.json({ error: "Mining could not be started. Please try again." }, { status: 500 });
  }

  if (!isStartMiningResult(data)) {
    console.error("Mining start returned an invalid response.");
    return NextResponse.json({ error: "Mining could not be started. Please try again." }, { status: 500 });
  }
  if (!data.ok && data.code === "MINING_ALREADY_ACTIVE") {
    return NextResponse.json({ error: "A mining session is already active." }, { status: 409 });
  }
  if (!data.ok) {
    return NextResponse.json({ error: "Mining could not be started. Please try again." }, { status: 400 });
  }

  return NextResponse.json({ session: data }, { status: 201 });
}

function isStartMiningResult(value: unknown): value is StartMiningResult {
  if (typeof value !== "object" || value === null) return false;
  const result = value as Record<string, unknown>;
  return typeof result.ok === "boolean"
    && (result.code === undefined || typeof result.code === "string")
    && (result.session_id === undefined || typeof result.session_id === "string")
    && (result.status === undefined || typeof result.status === "string")
    && (result.tier_level === undefined || typeof result.tier_level === "string")
    && (result.mining_rate === undefined || typeof result.mining_rate === "number")
    && (result.yield_multiplier === undefined || typeof result.yield_multiplier === "number")
    && (result.started_at === undefined || typeof result.started_at === "string")
    && (result.ends_at === undefined || typeof result.ends_at === "string");
}
