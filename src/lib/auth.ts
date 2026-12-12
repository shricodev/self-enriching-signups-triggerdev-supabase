import "server-only";
import { redirect } from "next/navigation";
import type { Db } from "@/lib/leads/repository";
import { createClient } from "@/lib/supabase/server";

export type AdminSession =
  | { status: "signed_out" }
  | { status: "forbidden"; email: string | null }
  | { status: "admin"; userId: string; email: string | null; supabase: Db };

// Being signed in is not enough: the user also has to be in the admin
// allowlist, which only the database can answer. The returned client runs as
// that user, so even a page that forgot to call this would get empty results
// from row level security rather than data.
export async function getAdminSession(): Promise<AdminSession> {
  const supabase = await createClient();

  // getClaims verifies the token's signature; the cookie alone proves nothing
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) return { status: "signed_out" };

  const email = typeof claims.email === "string" ? claims.email : null;
  const { data: isAdmin, error } = await supabase.rpc("is_admin");
  if (error || isAdmin !== true) return { status: "forbidden", email };

  return { status: "admin", userId: claims.sub, email, supabase };
}

// For pages and layouts. Server actions call getAdminSession and return an
// error instead, because a redirect is the wrong answer to a button press.
export async function requireAdmin() {
  const session = await getAdminSession();
  if (session.status === "signed_out") redirect("/login");
  if (session.status === "forbidden") redirect("/not-authorized");
  return session;
}
