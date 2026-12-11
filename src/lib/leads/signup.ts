import { z } from "zod";
import { normalizeWebsite } from "./email";

const collapseWhitespace = (value: string) => value.replace(/\s+/g, " ").trim();

// Shared by the form (for field errors) and the server action (as the gate
// before the insert). The database repeats the length limits as constraints.
export const signupSchema = z.object({
  fullName: z
    .string()
    .transform(collapseWhitespace)
    .pipe(z.string().min(2, "Enter your full name").max(120, "That name is too long")),
  email: z
    .string()
    .transform((value) => value.trim().toLowerCase())
    .pipe(z.email("Enter a valid work email").max(254, "That email is too long")),
  companyName: z
    .string()
    .transform(collapseWhitespace)
    .pipe(z.string().min(1, "Enter your company name").max(160, "That company name is too long")),
  companyWebsite: z
    .string()
    .optional()
    .transform((value, context) => {
      if (!value?.trim()) return null;
      const website = normalizeWebsite(value);
      if (!website) {
        context.addIssue({ code: "custom", message: "Enter a website like example.com" });
        return z.NEVER;
      }
      return website;
    }),
  useCase: z
    .string()
    .transform((value) => value.trim())
    .pipe(
      z
        .string()
        .min(10, "Tell us a little more about what you want to achieve")
        .max(2000, "Keep this under 2000 characters"),
    ),
});

export type SignupInput = z.infer<typeof signupSchema>;

export type SignupFieldErrors = Partial<Record<keyof SignupInput, string>>;

export function getSignupFieldErrors(error: z.ZodError): SignupFieldErrors {
  const errors: SignupFieldErrors = {};
  for (const issue of error.issues) {
    const field = issue.path[0] as keyof SignupInput | undefined;
    if (field && !errors[field]) errors[field] = issue.message;
  }
  return errors;
}
