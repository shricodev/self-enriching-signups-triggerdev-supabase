import { cn } from "cn";

export function AppName({ className }: { className?: string }) {
  return (
    <span className={cn("font-mono text-sm font-medium tracking-tight", className)}>
      trigger.dev <span className="text-muted-foreground">&lt;&gt;</span> supabase
    </span>
  );
}
