"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleCheck, CircleX, Eye, EyeOff, KeyRound, LoaderCircle, Mail, Sparkles, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

type AuthFormProps = {
  mode: "login" | "register";
};

type AuthToast = {
  type: "success" | "error";
  message: string;
};

export function AuthForm({ mode }: AuthFormProps) {
  const isRegister = mode === "register";
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [referralCode, setReferralCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [website, setWebsite] = useState("");
  const [toast, setToast] = useState<AuthToast | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const authStatus = searchParams.get("auth");
    const confirmationStatus = searchParams.get("confirmation");
    let hasFeedbackParam = false;

    if (isRegister) {
      const code = searchParams.get("ref");
      if (code) setReferralCode(code.trim());
    }
    if (authStatus === "registered") {
      setToast({ type: "success", message: "Account created. Check your email to confirm, then sign in." });
      hasFeedbackParam = true;
    } else if (authStatus === "created") {
      setToast({ type: "success", message: "Account created successfully. You can now sign in." });
      hasFeedbackParam = true;
    } else if (authStatus === "success") {
      setToast({ type: "success", message: "Signed in successfully." });
      hasFeedbackParam = true;
    } else if (authStatus === "confirmed") {
      setToast({ type: "success", message: "Email confirmed. You can now sign in." });
      hasFeedbackParam = true;
    } else if (authStatus === "password-updated") {
      setToast({ type: "success", message: "Password updated. Sign in with your new password." });
      hasFeedbackParam = true;
    } else if (confirmationStatus === "failed") {
      setToast({ type: "error", message: "Email confirmation failed. Request a new confirmation email and try again." });
      hasFeedbackParam = true;
    }

    if (hasFeedbackParam) {
      router.replace(isRegister ? "/register" : "/login", { scroll: false });
    }
  }, [isRegister, router]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setToast(null);

    if (isRegister && website) {
      setToast({ type: "error", message: "We couldn't verify this request. Please try again." });
      return;
    }

    setIsSubmitting(true);
    let isNavigating = false;
    try {
      const supabase = createSupabaseBrowserClient();
      if (isRegister) {
        const { data, error: authError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { referral_code: referralCode.trim() || null },
            emailRedirectTo: new URL(
              "/auth/callback",
              process.env.NEXT_PUBLIC_SITE_URL || window.location.origin,
            ).toString(),
          },
        });

        if (authError) {
          setToast({ type: "error", message: "We couldn't create your account. Check your details or try signing in if you already registered." });
          return;
        }
        isNavigating = true;
        router.replace(data.session ? "/login?auth=created" : "/login?auth=registered");
        router.refresh();
        return;
      }

      const { error: authError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (authError) {
        setToast({ type: "error", message: "Email or password is incorrect. Please try again." });
        return;
      }

      isNavigating = true;
      router.replace("/?auth=success");
      router.refresh();
    } catch (submitError) {
      console.error("Authentication request failed:", submitError);
      setToast({ type: "error", message: "We couldn't complete your request. Please check your connection and try again." });
    } finally {
      if (!isNavigating) setIsSubmitting(false);
    }
  }

  return (
    <main className="relative z-50 flex min-h-dvh items-center justify-center overflow-x-hidden bg-[#080b10] px-4 py-4 text-white">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -left-32 top-[-10rem] h-96 w-96 rounded-full bg-[#a3ff12]/10 blur-[120px]" />
        <div className="absolute -right-32 bottom-[-12rem] h-[28rem] w-[28rem] rounded-full bg-emerald-500/10 blur-[140px]" />
        <div className="absolute inset-0 opacity-[0.035] [background-image:linear-gradient(rgba(255,255,255,.7)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.7)_1px,transparent_1px)] [background-size:64px_64px]" />
      </div>

      {toast && (
        <div
          role={toast.type === "error" ? "alert" : "status"}
          aria-live={toast.type === "error" ? "assertive" : "polite"}
          className={`fixed left-1/2 top-4 z-[60] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-start gap-3 rounded-xl border px-4 py-3 shadow-2xl backdrop-blur-xl sm:left-auto sm:right-6 sm:translate-x-0 ${
            toast.type === "success"
              ? "border-[#a3ff12]/25 bg-[#111a10]/95 text-[#d4ff9a]"
              : "border-red-400/25 bg-[#211214]/95 text-red-200"
          }`}
        >
          {toast.type === "success" ? (
            <CircleCheck aria-hidden="true" size={19} className="mt-0.5 shrink-0 text-[#a3ff12]" />
          ) : (
            <CircleX aria-hidden="true" size={19} className="mt-0.5 shrink-0 text-red-300" />
          )}
          <p className="flex-1 text-sm leading-5">{toast.message}</p>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setToast(null)}
            className="rounded-md p-0.5 text-current/65 transition hover:text-current"
          >
            <X aria-hidden="true" size={17} />
          </button>
        </div>
      )}

      <section className="relative w-full max-w-md overflow-hidden rounded-3xl border border-white/10 bg-[#10141b]/95 shadow-[0_24px_100px_rgba(0,0,0,.55)] backdrop-blur-xl">
        <div className="h-1 w-full bg-gradient-to-r from-transparent via-[#a3ff12] to-transparent" />
        <div className={`px-6 sm:px-10 ${isRegister ? "py-3 sm:py-4" : "py-6 sm:py-8"}`}>
          <div className={`${isRegister ? "mb-4 sm:mb-5" : "mb-6"} text-center`}>
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#a3ff12]/25 bg-[#a3ff12]/10 text-[#a3ff12] shadow-[0_0_35px_rgba(163,255,18,.12)]">
              <Sparkles size={25} />
            </div>
            <Link href="/" className="text-sm font-bold tracking-[0.24em] text-white">
              <span className="text-[#a3ff12]">ROYAL</span> PLACE
            </Link>
            <h1 className="mt-4 text-2xl font-semibold tracking-tight">
              {isRegister ? "Create your account" : "Welcome back"}
            </h1>
            <p className="mt-2 text-sm text-white/50">
              {isRegister ? "Start your Royal Place journey." : "Sign in to continue to your dashboard."}
            </p>
          </div>

          <div className="mb-4 grid grid-cols-2 rounded-xl border border-white/10 bg-black/20 p-1">
            <Link
              href="/login"
              aria-current={!isRegister ? "page" : undefined}
              className={`rounded-lg px-3 py-2.5 text-center text-sm font-medium shadow-sm ${
                !isRegister
                  ? "bg-white/[0.08] text-[#a3ff12]"
                  : "text-white/45 transition hover:text-white/80"
              }`}
            >
              Sign In
            </Link>
            <Link
              href="/register"
              aria-current={isRegister ? "page" : undefined}
              className={`rounded-lg px-3 py-2.5 text-center text-sm font-medium shadow-sm ${
                isRegister
                  ? "bg-white/[0.08] text-[#a3ff12]"
                  : "text-white/45 transition hover:text-white/80"
              }`}
            >
              Sign Up
            </Link>
          </div>
          <form className={isRegister ? "space-y-2" : "space-y-3"} onSubmit={handleSubmit}>
            <label className="block">
              <span className="mb-2 block text-xs font-medium text-white/65">Email address</span>
              <span className="flex items-center rounded-xl border border-white/10 bg-[#0b0e14] transition focus-within:border-[#a3ff12]/60 focus-within:ring-2 focus-within:ring-[#a3ff12]/10">
                <Mail className="ml-4 shrink-0 text-white/35" size={17} />
                <input
                  type="email"
                  name="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  className="h-11 w-full bg-transparent px-3 text-sm text-white outline-none placeholder:text-white/25"
                />
              </span>
            </label>

            <label className="block">
              <span className="mb-2 block text-xs font-medium text-white/65">Password</span>
              <span className="flex items-center rounded-xl border border-white/10 bg-[#0b0e14] transition focus-within:border-[#a3ff12]/60 focus-within:ring-2 focus-within:ring-[#a3ff12]/10">
                <KeyRound className="ml-4 shrink-0 text-white/35" size={17} />
                <input
                  type={showPassword ? "text" : "password"}
                  name="password"
                  autoComplete={isRegister ? "new-password" : "current-password"}
                  minLength={6}
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={isRegister ? "At least 6 characters" : "Enter your password"}
                  className="h-11 w-full bg-transparent px-3 text-sm text-white outline-none placeholder:text-white/25"
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((visible) => !visible)}
                  className="mr-3 rounded-md p-1.5 text-white/40 transition hover:text-[#a3ff12]"
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </span>
            </label>

            {!isRegister && (
              <div className="-mt-1 flex justify-end">
                <Link href="/forgot-password" className="text-xs font-medium text-[#a3ff12] transition hover:text-[#c3ff73]">
                  Forgot password?
                </Link>
              </div>
            )}

            {isRegister && (
              <>
                <label className="block">
                  <span className="mb-2 block text-xs font-medium text-white/65">Referral code <span className="text-white/35">(optional)</span></span>
                  <input
                    type="text"
                    name="referral_code"
                    autoComplete="off"
                    value={referralCode}
                    onChange={(event) => setReferralCode(event.target.value)}
                    placeholder="Enter referral code"
                    className="h-11 w-full rounded-xl border border-white/10 bg-[#0b0e14] px-4 text-sm text-white outline-none transition placeholder:text-white/25 focus:border-[#a3ff12]/60 focus:ring-2 focus:ring-[#a3ff12]/10"
                  />
                </label>

                <label aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
                  Website
                  <input
                    type="text"
                    name="website"
                    tabIndex={-1}
                    autoComplete="off"
                    value={website}
                    onChange={(event) => setWebsite(event.target.value)}
                  />
                </label>
              </>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
              className="relative mt-2 flex h-11 w-full items-center justify-center rounded-xl bg-[#a3ff12] px-4 text-sm font-bold text-[#10140b] shadow-[0_8px_28px_rgba(163,255,18,.16)] transition hover:bg-[#b7ff4a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a3ff12] disabled:cursor-wait disabled:opacity-60"
            >
              {isSubmitting && <LoaderCircle aria-hidden="true" size={18} className="absolute left-4 animate-spin" />}
              {isSubmitting ? (isRegister ? "Creating account..." : "Signing in...") : isRegister ? "Create account" : "Sign In"}
            </button>
          </form>

          {isRegister && (
            <p className="mt-4 text-center text-sm text-white/45">
              Already have an account?{" "}
              <Link href="/login" className="font-medium text-[#a3ff12] transition hover:text-[#c3ff73]">
                Sign in
              </Link>
            </p>
          )}
          {!isRegister && (
            <p className="mt-4 text-center text-sm text-white/45">
              Don&apos;t have an account?{" "}
              <Link href="/register" className="font-medium text-[#a3ff12] transition hover:text-[#c3ff73]">
                Sign up
              </Link>
            </p>
          )}
        </div>
      </section>
    </main>
  );
}
