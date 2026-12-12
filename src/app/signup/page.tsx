import type { Metadata } from "next";
import { AppName } from "@/components/app-name";
import { SignupForm } from "@/components/signup/signup-form";

export const metadata: Metadata = { title: "Early access" };

export default function SignupPage() {
  return (
    <main className="mx-auto w-full max-w-xl flex-1 px-4 py-10 sm:py-16">
      <AppName />
      <h1 className="mt-8 text-2xl font-semibold tracking-tight">Request early access</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Workflow orchestration and background jobs for engineering teams. Tell us a little about what you&apos;re
        building and we&apos;ll get back to you.
      </p>

      <div className="mt-8">
        <SignupForm />
      </div>

      <section aria-labelledby="privacy-heading" className="mt-6 text-sm text-muted-foreground">
        <h2 id="privacy-heading" className="font-medium text-foreground">
          How we use this information
        </h2>
        <p className="mt-1">
          After you submit this form we look up publicly available professional information about you and your
          company, such as your role, what your company does and its size, using web search and an AI model. We use it
          to understand whether our product is a good fit and to prepare for a conversation with you. We don&apos;t
          look for private contact details or anything unrelated to your work, and we don&apos;t send automated
          outreach.
        </p>
      </section>
    </main>
  );
}
