import { NextResponse, type NextRequest } from "next/server";
import { createAuthenticatedSupabaseClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const isPasswordRecovery = request.nextUrl.searchParams.get("next") === "/reset-password";
  const code = request.nextUrl.searchParams.get("code");
  if (!code) {
    return NextResponse.redirect(new URL("/login?confirmation=failed", request.url));
  }

  const supabase = await createAuthenticatedSupabaseClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    console.error("Could not complete email confirmation:", error.message);
    return NextResponse.redirect(new URL("/login?confirmation=failed", request.url));
  }

  return NextResponse.redirect(new URL(
    isPasswordRecovery ? "/reset-password" : "/login?auth=confirmed",
    request.url,
  ));
}
