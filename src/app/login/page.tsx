import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AppName } from "@/components/app-name";
import { LoginForm } from "@/components/login-form";
import { getAdminSession } from "@/lib/auth";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage() {
  const session = await getAdminSession();
  if (session.status === "admin") redirect("/dashboard");
  if (session.status === "forbidden") redirect("/not-authorized");

  return (
    <main className="mx-auto w-full max-w-sm flex-1 px-4 py-16">
      <AppName />
      <h1 className="mt-8 text-xl font-semibold tracking-tight">Sign in</h1>
      <p className="mt-1 mb-6 text-sm text-muted-foreground">For the sales team. Accounts are created by an administrator.</p>
      <LoginForm />
    </main>
  );
}
