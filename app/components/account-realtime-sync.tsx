"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { ACCOUNT_UPDATED_EVENT } from "@/lib/supabase/account-events";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function AccountRealtimeSync() {
  const router = useRouter();

  useEffect(() => {
    let supabase: ReturnType<typeof createSupabaseBrowserClient>;
    try {
      supabase = createSupabaseBrowserClient();
    } catch (error) {
      console.error("Could not start account realtime updates:", error);
      return;
    }

    let active = true;
    let currentUserId: string | null = null;
    let channel: RealtimeChannel | null = null;
    let refreshTimer: number | undefined;
    const changedTables = new Set<string>();

    function clearPendingRefresh() {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      refreshTimer = undefined;
      changedTables.clear();
    }

    function removeChannel() {
      if (!channel) return;
      void supabase.removeChannel(channel);
      channel = null;
    }

    function refreshAccount(table: string) {
      changedTables.add(table);
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        const tables = [...changedTables];
        changedTables.clear();
        window.dispatchEvent(new CustomEvent(ACCOUNT_UPDATED_EVENT, { detail: { tables } }));
        router.refresh();
        refreshTimer = undefined;
      }, 120);
    }

    async function connectAccountChannel() {
      const { data: { user }, error } = await supabase.auth.getUser();
      if (error) {
        console.error("Could not identify the account for realtime updates:", error.message);
        return;
      }
      if (!active) return;

      if (!user) {
        clearPendingRefresh();
        currentUserId = null;
        removeChannel();
        return;
      }
      if (user.id === currentUserId) return;

      clearPendingRefresh();
      removeChannel();
      currentUserId = user.id;
      const userId = user.id;
      channel = supabase
        .channel(`account-updates-${userId}`)
        .on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "profiles",
          filter: `id=eq.${userId}`,
        }, () => refreshAccount("profiles"))
        .on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "packages",
        }, () => refreshAccount("packages"))
        .on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "user_packages",
          filter: `user_id=eq.${userId}`,
        }, () => refreshAccount("user_packages"))
        .on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "deposits",
          filter: `user_id=eq.${userId}`,
        }, () => refreshAccount("deposits"))
        .on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "withdrawals",
          filter: `user_id=eq.${userId}`,
        }, () => refreshAccount("withdrawals"))
        .on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "yield_records",
          filter: `user_id=eq.${userId}`,
        }, () => refreshAccount("yield_records"))
        .on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "transactions",
          filter: `user_id=eq.${userId}`,
        }, () => refreshAccount("transactions"))
        .on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "referrals",
          filter: `user_id=eq.${userId}`,
        }, () => refreshAccount("referrals"))
        .on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "referrals",
          filter: `referrer_id=eq.${userId}`,
        }, () => refreshAccount("referrals"))
        .on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "referral_commissions",
          filter: `referrer_id=eq.${userId}`,
        }, () => refreshAccount("referral_commissions"))
        .on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "referral_commissions",
          filter: `investor_id=eq.${userId}`,
        }, () => refreshAccount("referral_commissions"))
        .subscribe((status, error) => {
          if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            console.error("Account realtime channel failed:", status, error);
          }
        });
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if ((session?.user.id ?? null) !== currentUserId) {
        window.setTimeout(() => {
          void connectAccountChannel();
        }, 0);
      }
    });

    void connectAccountChannel();
    return () => {
      active = false;
      subscription.unsubscribe();
      removeChannel();
      clearPendingRefresh();
    };
  }, [router]);

  return null;
}
