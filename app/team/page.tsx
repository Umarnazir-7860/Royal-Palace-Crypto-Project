"use client";

import { useEffect, useState } from "react";
import { Check, Copy, LoaderCircle, Share2, Users } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { ACCOUNT_UPDATED_EVENT } from "@/lib/supabase/account-events";
import { PACKAGE_BONUS_RULES } from "@/lib/reward-rules";

type ReferralProfile = {
  referral_code: string;
};

type NetworkMember = {
  display_email: string;
  joined_at: string;
};

export default function TeamPage() {
  const [referralCode, setReferralCode] = useState("");
  const [inviteUrl, setInviteUrl] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [copiedItem, setCopiedItem] = useState<"code" | "link" | null>(null);
  const [networkMembers, setNetworkMembers] = useState<NetworkMember[]>([]);
  const [statsUpdatedAt, setStatsUpdatedAt] = useState<Date | null>(null);

  useEffect(() => {
    let active = true;
    let refreshNetwork: (() => Promise<void>) | null = null;

    function handleAccountUpdate(event: Event) {
      const tables = (event as CustomEvent<{ tables?: string[] }>).detail?.tables ?? [];
      if (!tables.includes("referrals")) return;
      if (!refreshNetwork) return;
      void refreshNetwork().catch((statsError: unknown) => {
        const message = statsError instanceof Error ? statsError.message : "Could not refresh your network.";
        if (active) setError(message);
        console.error("Could not refresh referral network:", message);
      });
    }

    async function loadReferralCode() {
      try {
        const supabase = createSupabaseBrowserClient();
        const { data: { user }, error: authError } = await supabase.auth.getUser();
        if (authError) throw new Error(`Could not verify your session: ${authError.message}`);
        if (!user) throw new Error("Sign in to view your referral link.");

        const profileResult = await supabase
          .from("profiles")
          .select("referral_code")
          .eq("id", user.id)
          .single<ReferralProfile>();
        if (profileResult.error) throw new Error(`Could not load your referral code: ${profileResult.error.message}`);
        if (!profileResult.data.referral_code) throw new Error("No referral code is available for this account.");

        if (active) {
          const code = profileResult.data.referral_code;
          const registrationUrl = new URL("/register", window.location.origin);
          registrationUrl.searchParams.set("ref", code);
          setReferralCode(code);
          setInviteUrl(registrationUrl.toString());
          setError("");

          refreshNetwork = async () => {
            const { data, error: networkError } = await supabase.rpc("get_my_direct_referrals");
            if (networkError) throw new Error(`Could not load your network: ${networkError.message}`);
            if (!Array.isArray(data) || !data.every((member) =>
              typeof member.display_email === "string" && typeof member.joined_at === "string"
            )) {
              throw new Error("Your network returned an unexpected response.");
            }
            if (active) {
              setNetworkMembers(data);
              setStatsUpdatedAt(new Date());
              setError("");
            }
          };

          await refreshNetwork();
          if (active) window.addEventListener(ACCOUNT_UPDATED_EVENT, handleAccountUpdate);
        }
      } catch (loadError) {
        const message = loadError instanceof Error ? loadError.message : "Could not load referral information.";
        if (active) setError(message);
        console.error("Could not load referral information:", message);
      } finally {
        if (active) setIsLoading(false);
      }
    }

    void loadReferralCode();
    return () => {
      active = false;
      window.removeEventListener(ACCOUNT_UPDATED_EVENT, handleAccountUpdate);
    };
  }, []);

  async function copyText(value: string, item: "code" | "link") {
    setError("");
    try {
      await navigator.clipboard.writeText(value);
      setCopiedItem(item);
      window.setTimeout(() => setCopiedItem(null), 1800);
    } catch (copyError) {
      const message = copyError instanceof Error ? copyError.message : "Clipboard access was denied.";
      setError("Could not copy to clipboard. Please select and copy the text manually.");
      console.error("Could not copy referral information:", message);
    }
  }

  async function shareInvite() {
    if (!navigator.share) {
      await copyText(inviteUrl, "link");
      return;
    }
    try {
      await navigator.share({
        title: "Join me on Royal Place",
        text: `Sign up to Royal Place with my referral code: ${referralCode}`,
        url: inviteUrl,
      });
    } catch (shareError) {
      if (shareError instanceof Error && shareError.name === "AbortError") return;
      const message = shareError instanceof Error ? shareError.message : "Unknown share error.";
      setError("Could not open the share menu. You can copy your invite link instead.");
      console.error("Could not share referral link:", message);
    }
  }

  return (
    <div className="mx-auto max-w-3xl">
      <p className="text-sm text-[#a3ff12]">REFERRAL NETWORK</p>
      <h1 className="mt-2 text-3xl font-semibold">My Team</h1>
      <p className="mt-2 text-sm text-white/55">
        Invite friends to Royal Place with your personal referral link.
      </p>

      <section className="mt-6 rounded-2xl border border-white/10 bg-white/[0.025] p-5">
        <h2 className="text-sm font-medium text-white">Direct referral bonuses</h2>
        <p className="mt-1 text-xs leading-5 text-white/45">
          Earn the listed fixed bonus when a person you directly referred activates a package with confirmed payment.
        </p>
        <ul className="mt-3 divide-y divide-white/[0.07]">
          {PACKAGE_BONUS_RULES.map((rule) => (
            <li key={rule.packageAmount} className="flex justify-between gap-4 py-2 text-sm">
              <span className="text-white/65">${rule.packageAmount} package</span>
              <strong className="text-[#a3ff12]">${rule.referrerBonus}</strong>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-white/40">No level 2 or level 3 package commissions are paid.</p>
      </section>

      <section className="mt-7 rounded-2xl border border-white/10 bg-[#10141a] p-5 sm:p-7">
        {isLoading ? (
          <div className="flex min-h-40 items-center justify-center gap-2 text-sm text-white/55">
            <LoaderCircle size={17} className="animate-spin text-[#a3ff12]" />
            Loading your referral link...
          </div>
        ) : error && !referralCode ? (
          <p role="alert" className="rounded-xl border border-red-400/20 bg-red-400/[0.06] px-4 py-3 text-sm text-red-300">
            {error}
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-white/45">Your invitation code</p>
                <p className="mt-2 break-all font-mono text-xl font-semibold tracking-wider text-white sm:text-2xl">
                  {referralCode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void copyText(referralCode, "code")}
                className="flex shrink-0 items-center gap-1.5 rounded-full bg-[#a3ff12] px-3 py-2 text-xs font-semibold text-[#10140b] transition hover:bg-[#bcff58]"
              >
                {copiedItem === "code" ? <Check size={14} /> : <Copy size={14} />}
                {copiedItem === "code" ? "Copied" : "Copy code"}
              </button>
            </div>

            <div className="mt-6 border-t border-white/10 pt-5">
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs font-medium uppercase tracking-wider text-white/45">Your invitation link</p>
                <button
                  type="button"
                  onClick={() => void shareInvite()}
                  className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-[#a3ff12] transition hover:text-[#c5ff76]"
                >
                  <Share2 size={14} />
                  Share
                </button>
              </div>
              <div className="mt-2 flex min-w-0 items-stretch gap-2">
                <input
                  aria-label="Your invitation link"
                  readOnly
                  value={inviteUrl}
                  onFocus={(event) => event.currentTarget.select()}
                  className="h-11 min-w-0 flex-1 rounded-lg border border-white/10 bg-[#090c10] px-3 text-xs text-white/75 outline-none focus:border-[#a3ff12]/40"
                />
                <button
                  type="button"
                  onClick={() => void copyText(inviteUrl, "link")}
                  className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/15 px-3 text-xs text-[#a3ff12] transition hover:bg-white/5"
                >
                  {copiedItem === "link" ? <Check size={14} /> : <Copy size={14} />}
                  {copiedItem === "link" ? "Copied" : "Copy"}
                </button>
              </div>
              <p className="mt-2 text-xs leading-5 text-white/40">
                Anyone who registers through this link will have your code added automatically.
              </p>
            </div>
          </>
        )}

        {error && referralCode && (
          <p role="alert" className="mt-4 text-xs text-red-300">{error}</p>
        )}
      </section>

      <section className="mt-5 rounded-2xl border border-white/10 bg-white/[0.025] p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#a3ff12]/15 bg-[#a3ff12]/[0.07] text-[#a3ff12]">
              <Users size={18} />
            </span>
            <div>
              <h2 className="text-sm font-medium text-white">Your Network</h2>
              <p className="mt-1 text-xs text-white/45">People who joined with your referral link</p>
            </div>
          </div>
          <span className="text-[10px] text-white/35">
            {statsUpdatedAt ? `Updated ${statsUpdatedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "Loading"}
          </span>
        </div>
        <p className="mt-4 text-xs text-white/45">
          {networkMembers.length} {networkMembers.length === 1 ? "person has" : "people have"} joined through your link.
        </p>
        {networkMembers.length > 0 ? (
          <ul className="mt-3 divide-y divide-white/[0.07] rounded-xl border border-white/[0.07] bg-[#0a0d11] px-4">
            {networkMembers.map((member) => (
              <li key={`${member.display_email}-${member.joined_at}`} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-white">{member.display_email}</p>
                  <p className="mt-1 text-xs text-white/40">
                    Joined {new Date(member.joined_at).toLocaleDateString()}
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-[#a3ff12]/10 px-2.5 py-1 text-[10px] font-medium text-[#baff69]">
                  Joined
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 rounded-xl border border-dashed border-white/10 px-4 py-6 text-center text-sm text-white/40">
            No one has joined through your link yet.
          </p>
        )}
        {error && referralCode && (
          <p role="alert" className="mt-3 text-xs text-amber-200/80">
            Could not refresh your network. {error}
          </p>
        )}
      </section>
    </div>
  );
}
