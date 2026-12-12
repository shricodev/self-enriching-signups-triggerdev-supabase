"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

export type LoginFormState = { error: string | null; email: string };

const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(200),
});

export async function signIn(_previous: LoginFormState, formData: FormData): Promise<LoginFormState> {
  const email = typeof formData.get("email") === "string" ? (formData.get("email") as string) : "";
  const parsed = credentialsSchema.safeParse({ email, password: formData.get("password") });
  if (!parsed.success) return { error: "Enter your email and password.", email };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  // one message for every failure, so the form doesn't reveal which accounts exist
  if (error) return { error: "Incorrect email or password.", email };

  redirect("/dashboard");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
