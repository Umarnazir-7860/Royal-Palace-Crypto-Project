import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

export async function createAuthenticatedSupabaseClient() {
  const cookieStore = await cookies();
  return createServerClient(
    requiredEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requiredEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        },
      },
    },
  );
}

export function createSupabaseAdminClient() {
  const serviceKey = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!isServiceRoleKey(serviceKey)) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY is not a server service-role key. Use a Supabase secret key (sb_secret_...) or legacy service_role JWT.",
    );
  }

  return createClient(
    requiredEnv("NEXT_PUBLIC_SUPABASE_URL"),
    serviceKey,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}

function isServiceRoleKey(key: string): boolean {
  if (key.startsWith("sb_secret_")) return true;

  const payload = key.split(".")[1];
  if (!payload) return false;

  try {
    const claims: { role?: unknown } = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    return claims.role === "service_role";
  } catch {
    return false;
  }
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}
