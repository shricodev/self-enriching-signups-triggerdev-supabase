import type { Metadata } from "next";
import { Suspense } from "react";
import { LeadsDashboard } from "@/components/dashboard/leads-dashboard";
import { requireAdmin } from "@/lib/auth";
import { getLeadStats, listLeads } from "@/lib/leads/repository";

export const metadata: Metadata = { title: "Leads" };

export default async function DashboardPage() {
  const { supabase } = await requireAdmin();
  // read as the signed-in user: row level security applies to both queries
  const [leads, stats] = await Promise.all([listLeads(supabase), getLeadStats(supabase)]);

  return (
    // the table reads its filters from the URL, which needs a suspense boundary
    <Suspense>
      <LeadsDashboard initialLeads={leads} initialStats={stats} renderedAt={new Date().toISOString()} />
    </Suspense>
  );
}
