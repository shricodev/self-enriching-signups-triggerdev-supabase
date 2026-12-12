import Link from "next/link";

export default function LeadNotFound() {
  return (
    <div className="py-16 text-center">
      <h1 className="text-lg font-medium">Lead not found</h1>
      <p className="mt-1 text-sm text-muted-foreground">It may have been deleted, or the link is wrong.</p>
      <Link href="/dashboard" className="mt-4 inline-block text-sm underline underline-offset-4">
        Back to leads
      </Link>
    </div>
  );
}
