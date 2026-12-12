import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { signOut } from "@/app/login/actions";
import { AppName } from "@/components/app-name";
import { Button } from "@/components/ui/button";
import { getAdminSession } from "@/lib/auth";

export const metadata: Metadata = { title: "Not authorised" };

export default async function NotAuthorizedPage() {
  const session = await getAdminSession();
  if (session.status === "signed_out") redirect("/login");
  if (session.status === "admin") redirect("/dashboard");

  return (
    <main className="mx-auto w-full max-w-sm flex-1 px-4 py-16">
      <AppName />
      <h1 className="mt-8 text-xl font-semibold tracking-tight">You don&apos;t have access</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {session.email ? (
          <>
            You&apos;re signed in as <span className="font-medium text-foreground">{session.email}</span>, but this
            account
          </>
        ) : (
          "This account"
        )}{" "}
        isn&apos;t on the list of people who can see leads. Ask an administrator to add you.
      </p>
      <form action={signOut} className="mt-6">
        <Button type="submit" variant="outline">
          Sign out
        </Button>
      </form>
    </main>
  );
}
