import { cn } from "cn";
import type { Basis, Classification, Confidence, IdentityStatus } from "@/lib/ai/schemas";
import type { EnrichmentStatus, NotificationStatus } from "@/lib/leads/repository";

// Colour is only used here: enrichment status, classification, confidence and
// where a fact came from. Everything else in the app stays neutral. Each badge
// also carries its meaning as text, so colour is never the only signal.

type Tone = "neutral" | "green" | "amber" | "red" | "blue" | "violet";

const tones: Record<Tone, { text: string; dot: string }> = {
  neutral: { text: "text-muted-foreground", dot: "bg-neutral-400" },
  green: { text: "text-emerald-700", dot: "bg-emerald-500" },
  amber: { text: "text-amber-700", dot: "bg-amber-500" },
  red: { text: "text-red-700", dot: "bg-red-500" },
  blue: { text: "text-sky-700", dot: "bg-sky-500" },
  violet: { text: "text-violet-700", dot: "bg-violet-500" },
};

function Pill({ tone, pulse, children, className }: { tone: Tone; pulse?: boolean; children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5.5 items-center gap-1.5 rounded-md border bg-background px-1.5 text-xs font-medium whitespace-nowrap",
        tones[tone].text,
        className,
      )}
    >
      <span aria-hidden className={cn("size-1.5 rounded-full", tones[tone].dot, pulse && "animate-pulse")} />
      {children}
    </span>
  );
}

const statusLabels: Record<EnrichmentStatus, { label: string; tone: Tone }> = {
  pending: { label: "Pending", tone: "neutral" },
  processing: { label: "Enriching", tone: "blue" },
  completed: { label: "Completed", tone: "green" },
  partial: { label: "Partial", tone: "amber" },
  failed: { label: "Failed", tone: "red" },
};

export function StatusBadge({ status, stalled }: { status: EnrichmentStatus; stalled?: boolean }) {
  if (stalled) return <Pill tone="amber">Stalled</Pill>;
  const { label, tone } = statusLabels[status];
  return (
    <Pill tone={tone} pulse={status === "processing"}>
      {label}
    </Pill>
  );
}

export const classificationLabels: Record<Classification, { label: string; tone: Tone }> = {
  hot: { label: "Hot", tone: "red" },
  warm: { label: "Warm", tone: "amber" },
  cold: { label: "Cold", tone: "blue" },
  needs_review: { label: "Needs review", tone: "violet" },
};

export function ClassificationBadge({ classification }: { classification: Classification | null }) {
  if (!classification) return <span className="text-muted-foreground">-</span>;
  const { label, tone } = classificationLabels[classification];
  return <Pill tone={tone}>{label}</Pill>;
}

const confidenceTones: Record<Confidence, Tone> = { high: "green", medium: "amber", low: "neutral" };

export function ConfidenceBadge({ confidence, label = "confidence" }: { confidence: Confidence; label?: string }) {
  return (
    <Pill tone={confidenceTones[confidence]}>
      {confidence.charAt(0).toUpperCase() + confidence.slice(1)} {label}
    </Pill>
  );
}

const basisLabels: Record<Basis, { label: string; tone: Tone; title: string }> = {
  verified: { label: "Verified", tone: "green", title: "Stated directly by a source" },
  estimated: { label: "Estimated", tone: "amber", title: "An approximation, or not stated in these exact words" },
  inferred: { label: "Inferred", tone: "violet", title: "A conclusion drawn from the sources, not stated by one" },
};

export function BasisBadge({ basis }: { basis: Basis }) {
  const { label, tone, title } = basisLabels[basis];
  return (
    <span title={title} className="inline-flex">
      <Pill tone={tone}>{label}</Pill>
    </span>
  );
}

// A buying signal is either something a source shows, or a conclusion.
export function SignalKindBadge({ kind }: { kind: "observed" | "inferred" }) {
  return kind === "observed" ? (
    <span title="Seen directly in a source" className="inline-flex">
      <Pill tone="green">Observed</Pill>
    </span>
  ) : (
    <BasisBadge basis="inferred" />
  );
}

const identityLabels: Record<IdentityStatus, { label: string; tone: Tone }> = {
  confirmed: { label: "Identity confirmed", tone: "green" },
  probable: { label: "Identity probable", tone: "amber" },
  ambiguous: { label: "Identity ambiguous", tone: "violet" },
  unresolved: { label: "Identity unresolved", tone: "neutral" },
};

export function IdentityBadge({ status }: { status: IdentityStatus }) {
  const { label, tone } = identityLabels[status];
  return <Pill tone={tone}>{label}</Pill>;
}

const matchLabels: Record<"confirmed" | "probable" | "unresolved", { label: string; tone: Tone }> = {
  confirmed: { label: "Company confirmed", tone: "green" },
  probable: { label: "Company probable", tone: "amber" },
  unresolved: { label: "Company not found", tone: "neutral" },
};

export function CompanyMatchBadge({ status }: { status: "confirmed" | "probable" | "unresolved" }) {
  const { label, tone } = matchLabels[status];
  return <Pill tone={tone}>{label}</Pill>;
}

const notificationLabels: Record<NotificationStatus, { label: string; tone: Tone }> = {
  pending: { label: "Queued", tone: "neutral" },
  sending: { label: "Sending", tone: "blue" },
  sent: { label: "Sent", tone: "green" },
  failed: { label: "Failed", tone: "red" },
  skipped: { label: "Skipped", tone: "neutral" },
};

export function NotificationBadge({ status }: { status: NotificationStatus }) {
  const { label, tone } = notificationLabels[status];
  return <Pill tone={tone}>{label}</Pill>;
}

export function ScoreValue({ score, className }: { score: number | null; className?: string }) {
  if (score === null) return <span className={cn("text-muted-foreground", className)}>-</span>;
  return <span className={cn("font-mono tabular-nums", className)}>{score}</span>;
}
