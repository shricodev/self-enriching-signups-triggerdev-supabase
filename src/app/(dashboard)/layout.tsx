import Link from "next/link";
import { signOut } from "@/app/login/actions";
import { AppName } from "@/components/app-name";
import { Button } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth";

export default async function DashboardLayout({ children }: LayoutProps<"/">) {
  // layouts don't re-run on every navigation, so this is for the header only.
  // Each page checks access itself before it loads anything.
  const session = await requireAdmin();

  return (
    <>
      <header className="border-b">
        <div className="mx-auto flex h-12 w-full max-w-6xl items-center gap-6 px-4">
          <Link href="/dashboard" className="rounded focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <AppName />
          </Link>
          <nav aria-label="Main" className="text-sm">
            <Link href="/dashboard" className="text-muted-foreground hover:text-foreground">
              Leads
            </Link>
          </nav>
          <div className="ml-auto flex items-center gap-3">
            {session.email ? <span className="hidden text-xs text-muted-foreground sm:inline">{session.email}</span> : null}
            <form action={signOut}>
              <Button type="submit" variant="ghost" size="sm">
                Sign out
              </Button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
    </>
  );
}
