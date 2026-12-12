"use client";

import { Button } from "@/components/ui/button";

export default function DashboardError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="py-16 text-center" role="alert">
      <h1 className="text-lg font-medium">Something went wrong loading this page</h1>
      <p className="mt-1 text-sm text-muted-foreground">The details were logged on the server. Trying again usually helps.</p>
      <Button variant="outline" className="mt-4" onClick={reset}>
        Try again
      </Button>
    </div>
  );
}
