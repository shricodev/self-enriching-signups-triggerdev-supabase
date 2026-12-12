import { createClient } from "@supabase/supabase-js";
import { getDatabaseEnv } from "@/lib/env";
import type { Database } from "./database.types";

// Uses the secret key and bypasses row level security. Only the tasks and
// server actions may import this. It can't be marked "server-only" because the
// tasks are bundled outside Next.js, so the guard is the key itself: it has no
// NEXT_PUBLIC_ prefix and never reaches a browser bundle.
export function createAdminClient() {
  const env = getDatabaseEnv();
  return createClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
