import type { Metadata } from "next";
import { AuthForm } from "@/app/components/auth-form";

export const metadata: Metadata = {
  title: "Sign In | Royal Place",
  description: "Sign in to your Royal Place account.",
};

export default function LoginPage() {
  return <AuthForm mode="login" />;
}
