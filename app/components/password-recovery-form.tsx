"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { CircleCheck, Eye, EyeOff, KeyRound, LoaderCircle, Mail, Sparkles } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

type PasswordRecoveryFormProps = {
  mode: "request" | "update";
};

export function PasswordRecoveryForm({ mode }: PasswordRecoveryFormProps) {
  const isUpdate = mode === "update";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  const [isComplete, setIsComplete] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setIsError(false);

    if (isUpdate && password !== confirmPassword) {
      setMessage("The passwords do not match.");
      setIsError(true);
      return;
    }

    setIsSubmitting(true);
    try {
      const supabase = createSupabaseBrowserClient();
      if (!isUpdate) {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: new URL(
            "/auth/callback?next=/reset-password",
            process.env.NEXT_PUBLIC_SITE_URL || window.location.origin,
          ).toString(),
        });
        if (error) {
          console.error("Could not request password reset:", error.message);
          setMessage("Could not send the reset email. Please try again later.");
          setIsError(true);
          return;
        }
        setIsComplete(true);
        return;
      }

      const { data: { user }, error: sessionError } = await supabase.auth.getUser();
      if (sessionError || !user) {
        if (sessionError) console.error("Password reset session is unavailable:", sessionError.message);
        setMessage("This reset link is invalid or expired. Request a new password reset email.");
        setIsError(true);
        return;
      }

      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        console.error("Could not update password:", error.message);
        setMessage("Could not update your password. Please try again.");
        setIsError(true);
        return;
      }
      setIsComplete(true);
    } catch (error) {
      console.error("Password recovery request failed:", error);
      setMessage("We couldn't complete your request. Check your connection and try again.");
      setIsError(true);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="relative z-50 flex min-h-dvh items-center justify-center overflow-x-hidden bg-[#080b10] px-4 py-6 text-white">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -left-32 top-[-10rem] h-96 w-96 rounded-full bg-[#a3ff12]/10 blur-[120px]" />
        <div className="absolute -right-32 bottom-[-12rem] h-[28rem] w-[28rem] rounded-full bg-emerald-500/10 blur-[140px]" />
      </div>

      <section className="relative w-full max-w-md overflow-hidden rounded-3xl border border-white/10 bg-[#10141b]/95 shadow-[0_24px_100px_rgba(0,0,0,.55)] backdrop-blur-xl">
        <div className="h-1 w-full bg-gradient-to-r from-transparent via-[#a3ff12] to-transparent" />
        <div className="px-6 py-8 sm:px-10">
          <div className="mb-7 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#a3ff12]/25 bg-[#a3ff12]/10 text-[#a3ff12]">
              <Sparkles size={25} />
            </div>
            <Link href="/" className="text-sm font-bold tracking-[0.24em] text-white">
              <span className="text-[#a3ff12]">ROYAL</span> PLACE
            </Link>
            <h1 className="mt-4 text-2xl font-semibold tracking-tight">
              {isUpdate ? "Set a new password" : "Forgot your password?"}
            </h1>
            <p className="mt-2 text-sm text-white/50">
              {isUpdate
                ? "Choose a new password for your account."
                : "Enter your email and we’ll send you a secure reset link."}
            </p>
          </div>

          {isComplete ? (
            <div className="space-y-5 text-center">
              <div role="status" className="flex items-start gap-3 rounded-xl border border-[#a3ff12]/25 bg-[#a3ff12]/[0.07] px-4 py-3 text-left text-sm leading-5 text-[#d4ff9a]">
                <CircleCheck aria-hidden="true" size={19} className="mt-0.5 shrink-0 text-[#a3ff12]" />
                <span>
                  {isUpdate
                    ? "Your password has been updated."
                    : "If an account exists for that email, a password reset link will arrive shortly."}
                </span>
              </div>
              <Link
                href={isUpdate ? "/login?auth=password-updated" : "/login"}
                className="flex h-11 w-full items-center justify-center rounded-xl bg-[#a3ff12] px-4 text-sm font-bold text-[#10140b] transition hover:bg-[#b7ff4a]"
              >
                {isUpdate ? "Continue to sign in" : "Back to sign in"}
              </Link>
            </div>
          ) : (
            <form className="space-y-4" onSubmit={handleSubmit}>
              {isUpdate ? (
                <>
                  <label className="block">
                    <span className="mb-2 block text-xs font-medium text-white/65">New password</span>
                    <span className="flex items-center rounded-xl border border-white/10 bg-[#0b0e14] transition focus-within:border-[#a3ff12]/60 focus-within:ring-2 focus-within:ring-[#a3ff12]/10">
                      <KeyRound className="ml-4 shrink-0 text-white/35" size={17} />
                      <input
                        type={showPassword ? "text" : "password"}
                        name="password"
                        autoComplete="new-password"
                        minLength={6}
                        required
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        placeholder="At least 6 characters"
                        className="h-11 w-full bg-transparent px-3 text-sm text-white outline-none placeholder:text-white/25"
                      />
                      <button
                        type="button"
                        aria-label={showPassword ? "Hide passwords" : "Show passwords"}
                        onClick={() => setShowPassword((visible) => !visible)}
                        className="mr-3 rounded-md p-1.5 text-white/40 transition hover:text-[#a3ff12]"
                      >
                        {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                      </button>
                    </span>
                  </label>
                  <label className="block">
                    <span className="mb-2 block text-xs font-medium text-white/65">Confirm new password</span>
                    <span className="flex items-center rounded-xl border border-white/10 bg-[#0b0e14] transition focus-within:border-[#a3ff12]/60 focus-within:ring-2 focus-within:ring-[#a3ff12]/10">
                      <KeyRound className="ml-4 shrink-0 text-white/35" size={17} />
                      <input
                        type={showPassword ? "text" : "password"}
                        name="confirm-password"
                        autoComplete="new-password"
                        minLength={6}
                        required
                        value={confirmPassword}
                        onChange={(event) => setConfirmPassword(event.target.value)}
                        placeholder="Enter your new password again"
                        className="h-11 w-full bg-transparent px-3 text-sm text-white outline-none placeholder:text-white/25"
                      />
                    </span>
                  </label>
                </>
              ) : (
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
              )}

              {message && (
                <p role={isError ? "alert" : "status"} className={`text-sm ${isError ? "text-red-300" : "text-[#d4ff9a]"}`}>
                  {message}
                </p>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                aria-busy={isSubmitting}
                className="relative flex h-11 w-full items-center justify-center rounded-xl bg-[#a3ff12] px-4 text-sm font-bold text-[#10140b] transition hover:bg-[#b7ff4a] disabled:cursor-wait disabled:opacity-60"
              >
                {isSubmitting && <LoaderCircle aria-hidden="true" size={18} className="absolute left-4 animate-spin" />}
                {isSubmitting
                  ? (isUpdate ? "Updating password..." : "Sending reset link...")
                  : (isUpdate ? "Update password" : "Send reset link")}
              </button>
              <p className="text-center text-sm text-white/45">
                Remembered it?{" "}
                <Link href="/login" className="font-medium text-[#a3ff12] transition hover:text-[#c3ff73]">
                  Sign in
                </Link>
              </p>
            </form>
          )}
        </div>
      </section>
    </main>
  );
}
