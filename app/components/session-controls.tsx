"use client";

import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function SessionControls() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState("");
  const [isSigningOut, setIsSigningOut] = useState(false);

  useEffect(() => {
    let isMounted = true;

    let supabase: ReturnType<typeof createSupabaseBrowserClient>;
    try {
      supabase = createSupabaseBrowserClient();
    } catch (error) {
      console.error("Could not initialize browser authentication:", error);
      return;
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (isMounted) setUser(session?.user ?? null);
    });

    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!isMounted) return;
      if (sessionError) {
        console.error("Could not load the local auth session:", sessionError.message);
        return;
      }
      setUser(data.session?.user ?? null);
    }).catch((error: unknown) => {
      if (isMounted) console.error("Could not load the local auth session:", error);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  async function signOut() {
    setError("");
    setIsSigningOut(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) {
        setError("Could not sign out. Please try again.");
        console.error("Supabase sign-out failed:", signOutError.message);
        return;
      }
      router.replace("/login");
      router.refresh();
    } catch (signOutError) {
      const message = signOutError instanceof Error ? signOutError.message : "Unknown error";
      setError("Could not sign out. Please try again.");
      console.error("Supabase sign-out failed:", message);
    } finally {
      setIsSigningOut(false);
    }
  }

  if (!user) {
    return error ? <p role="alert" className="mt-6 text-xs text-red-300">{error}</p> : null;
  }

  return (
    <div className="mt-8 border-t border-white/10 pt-5">
      <p className="truncate text-xs text-white/50" title={user.email ?? undefined}>
        Signed in as
      </p>
      <p className="mt-1 truncate text-sm text-white/80" title={user.email ?? undefined}>
        {user.email ?? "Royal Place member"}
      </p>
      <button
        type="button"
        onClick={signOut}
        disabled={isSigningOut}
        className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 px-3 py-2.5 text-sm text-white/65 transition hover:border-red-400/30 hover:bg-red-400/5 hover:text-red-200 disabled:cursor-wait disabled:opacity-50"
      >
        <LogOut size={16} />
        {isSigningOut ? "Signing out..." : "Sign out"}
      </button>
      {error && <p role="alert" className="mt-3 text-xs text-red-300">{error}</p>}
    </div>
  );
}
