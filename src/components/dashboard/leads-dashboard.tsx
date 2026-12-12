"use client";

import { ArrowDown, ArrowUp, Search } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ClassificationBadge, ScoreValue, StatusBadge } from "@/components/leads/badges";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRealtimeLeads, type RealtimeConnection } from "@/hooks/use-realtime-leads";
import { formatDate } from "@/lib/format";
import type { LeadListItem, LeadStats } from "@/lib/leads/repository";
import { isStalled } from "@/lib/leads/retry";

const statusOptions = [
  { value: "all", label: "All statuses" },
  { value: "pending", label: "Pending" },
  { value: "processing", label: "Enriching" },
  { value: "completed", label: "Completed" },
  { value: "partial", label: "Partial" },
  { value: "failed", label: "Failed" },
] as const;

const classificationOptions = [
  { value: "all", label: "All classifications" },
  { value: "hot", label: "Hot" },
  { value: "warm", label: "Warm" },
  { value: "cold", label: "Cold" },
  { value: "needs_review", label: "Needs review" },
  { value: "none", label: "Not classified" },
] as const;

const sortKeys = ["created_at", "full_name", "company_name", "fit_score"] as const;
type SortKey = (typeof sortKeys)[number];

const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

function compare(a: LeadListItem, b: LeadListItem, key: SortKey): number {
  if (key === "fit_score") {
    // leads without a score sort last in either direction
    if (a.fit_score === null || b.fit_score === null) return a.fit_score === b.fit_score ? 0 : a.fit_score === null ? 1 : -1;
    return a.fit_score - b.fit_score;
  }
  return a[key].localeCompare(b[key], "en", { sensitivity: "base" });
}

function ConnectionIndicator({ connection }: { connection: RealtimeConnection }) {
  const label = connection === "live" ? "Live" : connection === "connecting" ? "Connecting" : "Reconnecting";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
      <span
        aria-hidden
        className={`size-1.5 rounded-full ${connection === "live" ? "bg-emerald-500" : "animate-pulse bg-amber-500"}`}
      />
      {label}
    </span>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="bg-background px-4 py-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 font-mono text-2xl font-medium tabular-nums">{value}</dd>
      {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function SortableHead({
  label,
  sortKey,
  current,
  direction,
  onSort,
  className,
}: {
  label: string;
  sortKey: SortKey;
  current: SortKey;
  direction: "asc" | "desc";
  onSort: (key: SortKey) => void;
  className?: string;
}) {
  const active = current === sortKey;
  return (
    <TableHead className={className} aria-sort={active ? (direction === "asc" ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        {label}
        {active ? (
          direction === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />
        ) : null}
      </button>
    </TableHead>
  );
}

export function LeadsDashboard({
  initialLeads,
  initialStats,
  renderedAt,
}: {
  initialLeads: LeadListItem[];
  initialStats: LeadStats;
  // the server's clock when it rendered the page
  renderedAt: string;
}) {
  const { leads, stats, connection } = useRealtimeLeads(initialLeads, initialStats);
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const query = searchParams.get("q") ?? "";
  const status = pick(searchParams.get("status"), statusOptions.map((option) => option.value), "all");
  const classification = pick(searchParams.get("classification"), classificationOptions.map((option) => option.value), "all");
  const sort = pick(searchParams.get("sort"), sortKeys, "created_at");
  const direction = pick(searchParams.get("dir"), ["asc", "desc"] as const, sort === "created_at" || sort === "fit_score" ? "desc" : "asc");

  // filters live in the URL so a view can be bookmarked or shared; replaceState
  // keeps typing in the search box from filling the browser history
  const setParams = (updates: Record<string, string | null>) => {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(updates)) {
      if (value === null || value === "" || value === "all") params.delete(key);
      else params.set(key, value);
    }
    const search = params.toString();
    window.history.replaceState(null, "", search ? `${pathname}?${search}` : pathname);
  };

  const onSort = (key: SortKey) => {
    if (key === sort) setParams({ dir: direction === "asc" ? "desc" : "asc" });
    else setParams({ sort: key === "created_at" ? null : key, dir: null });
  };

  // "stalled" depends on the clock. Start from the server's time so the first
  // client render matches the HTML (a row crossing the one-minute mark between
  // the two would be a hydration mismatch), then keep it moving.
  const [now, setNow] = useState(() => new Date(renderedAt));
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(timer);
  }, []);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = leads.filter((lead) => {
      if (status !== "all" && lead.enrichment_status !== status) return false;
      if (classification === "none" ? lead.classification !== null : classification !== "all" && lead.classification !== classification) {
        return false;
      }
      if (!needle) return true;
      return [lead.full_name, lead.email, lead.company_name, lead.job_title ?? ""].some((value) =>
        value.toLowerCase().includes(needle),
      );
    });
    const sign = direction === "asc" ? 1 : -1;
    return filtered.sort((a, b) => {
      // the null-last rule for scores must not flip with the direction
      if (sort === "fit_score" && (a.fit_score === null || b.fit_score === null)) return compare(a, b, sort);
      return sign * compare(a, b, sort);
    });
  }, [leads, query, status, classification, sort, direction]);

  const hasFilters = query !== "" || status !== "all" || classification !== "all";

  return (
    <div className="grid gap-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-xl font-semibold tracking-tight">Leads</h1>
        <ConnectionIndicator connection={connection} />
      </div>

      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border lg:grid-cols-4">
        <Stat label="Total signups" value={String(stats.total)} />
        <Stat label="Hot leads" value={String(stats.hot)} />
        <Stat label="Being enriched" value={String(stats.inProgress)} hint="Pending or in progress" />
        <Stat
          label="Average fit score"
          value={stats.averageScore === null ? "-" : stats.averageScore.toFixed(1)}
          hint="Completed enrichments with a score"
        />
      </dl>

      <div className="grid gap-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              type="search"
              aria-label="Search leads"
              placeholder="Search name, email, company or title"
              defaultValue={query}
              onChange={(event) => setParams({ q: event.target.value })}
              className="pl-8"
            />
          </div>
          <div className="flex gap-2">
            <Select value={status} onValueChange={(value) => setParams({ status: value as string })}>
              <SelectTrigger aria-label="Filter by enrichment status" className="w-full sm:w-40">
                <SelectValue>{(value) => statusOptions.find((option) => option.value === value)?.label}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {statusOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={classification} onValueChange={(value) => setParams({ classification: value as string })}>
              <SelectTrigger aria-label="Filter by classification" className="w-full sm:w-44">
                <SelectValue>{(value) => classificationOptions.find((option) => option.value === value)?.label}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {classificationOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <SortableHead label="Name" sortKey="full_name" current={sort} direction={direction} onSort={onSort} />
                <SortableHead label="Company" sortKey="company_name" current={sort} direction={direction} onSort={onSort} className="hidden sm:table-cell" />
                <TableHead className="hidden lg:table-cell">Job title</TableHead>
                <SortableHead label="Fit" sortKey="fit_score" current={sort} direction={direction} onSort={onSort} className="text-right" />
                <TableHead className="hidden sm:table-cell">Classification</TableHead>
                <TableHead>Status</TableHead>
                <SortableHead label="Signed up" sortKey="created_at" current={sort} direction={direction} onSort={onSort} className="hidden md:table-cell" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={7} className="h-32 text-center whitespace-normal">
                    {leads.length === 0 ? (
                      <>
                        <p className="font-medium">No signups yet</p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          Submit the{" "}
                          <Link href="/signup" className="underline underline-offset-4">
                            signup form
                          </Link>{" "}
                          or insert a row into <code className="font-mono text-xs">signups</code>. It will show up here
                          without a refresh.
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="font-medium">No leads match these filters</p>
                        <Button
                          variant="link"
                          size="sm"
                          className="mt-1"
                          onClick={() => setParams({ q: null, status: null, classification: null })}
                        >
                          Clear filters
                        </Button>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ) : (
                visible.map((lead) => (
                  <TableRow key={lead.id}>
                    <TableCell className="max-w-40 sm:max-w-56">
                      <Link
                        href={`/leads/${lead.id}`}
                        className="block truncate font-medium underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-none"
                      >
                        {lead.full_name}
                      </Link>
                      {/* small screens drop the company column and show it here instead */}
                      <span className="block truncate text-xs text-muted-foreground sm:hidden">{lead.company_name}</span>
                      <span className="hidden truncate text-xs text-muted-foreground sm:block">{lead.email}</span>
                    </TableCell>
                    <TableCell className="hidden max-w-44 truncate sm:table-cell">{lead.company_name}</TableCell>
                    <TableCell className="hidden max-w-52 truncate text-muted-foreground lg:table-cell">
                      {lead.job_title ?? "-"}
                    </TableCell>
                    <TableCell className="text-right">
                      <ScoreValue score={lead.fit_score} />
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <ClassificationBadge classification={lead.classification} />
                    </TableCell>
                    <TableCell>
                      <span className="flex flex-col items-start gap-1">
                        <StatusBadge status={lead.enrichment_status} stalled={isStalled(lead, now)} />
                        {lead.classification ? (
                          <span className="sm:hidden">
                            <ClassificationBadge classification={lead.classification} />
                          </span>
                        ) : null}
                      </span>
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground md:table-cell">{formatDate(lead.created_at)}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        <p className="text-xs text-muted-foreground" aria-live="polite">
          {hasFilters ? `${visible.length} of ${leads.length} leads` : `${leads.length} ${leads.length === 1 ? "lead" : "leads"}`}
        </p>
      </div>
    </div>
  );
}
