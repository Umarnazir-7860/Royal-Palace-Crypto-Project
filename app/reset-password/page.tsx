import type { Metadata } from "next";
import { PasswordRecoveryForm } from "@/app/components/password-recovery-form";

export const metadata: Metadata = {
  title: "Choose a New Password | Royal Place",
  description: "Set a new password for your Royal Place account.",
};

export default function ResetPasswordPage() {
  return <PasswordRecoveryForm mode="update" />;
}
