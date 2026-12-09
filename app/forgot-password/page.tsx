import type { Metadata } from "next";
import { PasswordRecoveryForm } from "@/app/components/password-recovery-form";

export const metadata: Metadata = {
  title: "Reset Password | Royal Place",
  description: "Request a secure password reset link for your Royal Place account.",
};

export default function ForgotPasswordPage() {
  return <PasswordRecoveryForm mode="request" />;
}
