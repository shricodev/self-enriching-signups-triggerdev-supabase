"use client";

import { CheckCircle2 } from "lucide-react";
import { useActionState } from "react";
import { submitSignup, type SignupFormState } from "@/app/signup/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const initialState: SignupFormState = { status: "idle" };

function Field({
  id,
  label,
  optional,
  error,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={id}>
        {label}
        {optional ? <span className="font-normal text-muted-foreground">optional</span> : null}
      </Label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function SignupForm() {
  const [state, formAction, pending] = useActionState(submitSignup, initialState);

  if (state.status === "success") {
    return (
      <div role="status" className="rounded-lg border bg-card p-6">
        <CheckCircle2 className="size-5 text-emerald-600" aria-hidden />
        <h2 className="mt-3 font-medium">Thanks, you&apos;re on the list.</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          We&apos;ll be in touch at the email address you gave us. You can close this page.
        </p>
      </div>
    );
  }

  const errors = state.status === "error" ? state.fieldErrors : {};
  const values = state.status === "error" ? state.values : {};
  const describedBy = (id: string) => (errors[id] ? `${id}-error` : undefined);

  return (
    <form action={formAction} className="grid gap-5 rounded-lg border bg-card p-6" noValidate>
      {state.status === "error" ? (
        <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {state.message}
        </p>
      ) : null}

      <Field id="fullName" label="Full name" error={errors.fullName}>
        <Input
          id="fullName"
          name="fullName"
          autoComplete="name"
          required
          maxLength={120}
          defaultValue={values.fullName}
          aria-invalid={Boolean(errors.fullName)}
          aria-describedby={describedBy("fullName")}
        />
      </Field>

      <Field id="email" label="Work email" error={errors.email}>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          defaultValue={values.email}
          aria-invalid={Boolean(errors.email)}
          aria-describedby={describedBy("email")}
        />
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="companyName" label="Company name" error={errors.companyName}>
          <Input
            id="companyName"
            name="companyName"
            autoComplete="organization"
            required
            maxLength={160}
            defaultValue={values.companyName}
            aria-invalid={Boolean(errors.companyName)}
            aria-describedby={describedBy("companyName")}
          />
        </Field>

        <Field id="companyWebsite" label="Company website" optional error={errors.companyWebsite}>
          <Input
            id="companyWebsite"
            name="companyWebsite"
            inputMode="url"
            autoComplete="url"
            placeholder="example.com"
            maxLength={300}
            defaultValue={values.companyWebsite}
            aria-invalid={Boolean(errors.companyWebsite)}
            aria-describedby={describedBy("companyWebsite")}
          />
        </Field>
      </div>

      <Field id="useCase" label="What are you looking to achieve with our product?" error={errors.useCase}>
        <Textarea
          id="useCase"
          name="useCase"
          required
          rows={4}
          maxLength={2000}
          defaultValue={values.useCase}
          aria-invalid={Boolean(errors.useCase)}
          aria-describedby={describedBy("useCase")}
        />
      </Field>

      {/* not for people: off screen, out of the tab order and hidden from assistive tech */}
      <div aria-hidden className="absolute -left-[9999px] size-px overflow-hidden">
        <label htmlFor="fax">Fax number</label>
        <input id="fax" name="fax" type="text" tabIndex={-1} autoComplete="off" />
      </div>

      <Button type="submit" size="lg" disabled={pending} className="justify-self-start px-4">
        {pending ? "Submitting…" : "Request early access"}
      </Button>
    </form>
  );
}
