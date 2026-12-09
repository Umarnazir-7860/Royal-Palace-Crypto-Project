import type { Metadata } from "next";
import { AuthForm } from "@/app/components/auth-form";

export const metadata: Metadata = {
  title: "Create Account | Royal Place",
  description: "Create your Royal Place account.",
};

export default function RegisterPage() {
  return <AuthForm mode="register" />;
}
