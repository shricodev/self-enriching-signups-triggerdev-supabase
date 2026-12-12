"use server";

import { getSignupFieldErrors, signupSchema } from "@/lib/leads/signup";
import { createAdminClient } from "@/lib/supabase/admin";

export type SignupFormState =
  | { status: "idle" }
  | { status: "success" }
  | { status: "error"; message: string; fieldErrors: Record<string, string>; values: Record<string, string> };

// Every accepted signup starts paid research, so the form is capped as a
// whole. Crude, but it needs no extra infrastructure and it bounds the bill.
const MAX_SIGNUPS_PER_HOUR = 30;

const fields = ["fullName", "email", "companyName", "companyWebsite", "useCase"] as const;

export async function submitSignup(_previous: SignupFormState, formData: FormData): Promise<SignupFormState> {
  const values = Object.fromEntries(
    fields.map((field) => {
      const value = formData.get(field);
      return [field, typeof value === "string" ? value : ""];
    }),
  );

  // hidden from people, irresistible to form-filling bots. Answer as if it
  // worked so the bot has nothing to adapt to.
  if (formData.get("fax")) return { status: "success" };

  const parsed = signupSchema.safeParse(values);
  if (!parsed.success) {
    return {
      status: "error",
      message: "Please check the highlighted fields.",
      fieldErrors: getSignupFieldErrors(parsed.error),
      values,
    };
  }

  const failed = (message: string): SignupFormState => ({ status: "error", message, fieldErrors: {}, values });
  const db = createAdminClient();

  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const recent = await db.from("signups").select("id", { count: "exact", head: true }).gte("created_at", oneHourAgo);
  if (recent.error) {
    // the code only: postgres messages can quote row values
    console.error("signup: could not count recent signups", recent.error.code);
    return failed("Something went wrong on our side. Please try again in a moment.");
  }
  if ((recent.count ?? 0) >= MAX_SIGNUPS_PER_HOUR) {
    return failed("We're getting a lot of signups right now. Please try again in an hour.");
  }

  // This insert is all the app does. The database webhook on this table is
  // what starts the enrichment; nothing here calls Trigger.dev.
  const { error } = await db.from("signups").insert({
    full_name: parsed.data.fullName,
    email: parsed.data.email,
    company_name: parsed.data.companyName,
    company_website: parsed.data.companyWebsite,
    use_case: parsed.data.useCase,
  });

  // unique violation: this address already signed up. Same answer either way,
  // so the form can't be used to find out who is on the list.
  if (error && error.code !== "23505") {
    console.error("signup: insert failed", error.code);
    return failed("Something went wrong on our side. Please try again in a moment.");
  }

  return { status: "success" };
}
