"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { useEffect, useRef, useState } from "react";
import {
  getLeadListItem,
  getLeadStats,
  listLeads,
  type LeadListItem,
  type LeadStats,
} from "@/lib/leads/repository";
import { createClient } from "@/lib/supabase/client";

export type RealtimeConnection = "connecting" | "live" | "reconnecting";

// Keeps the leads list in step with the database.
//
// Change events are treated as "this row changed", nothing more. The row is
// read again through the normal query, because a change payload can arrive
// with large columns dropped, and because that read goes through row level
// security like every other one.
//
// Realtime does not replay what happened while the socket was down, so the
// whole list is loaded again every time the channel (re)subscribes.
//
// The channel must not be joined before the socket has the user's token. A
// channel joined too early is registered as the anon role, and every change
// then arrives as an empty record with "401: Unauthorized" attached, because
// anon is not allowed to read the table.
export function useRealtimeLeads(initialLeads: LeadListItem[], initialStats: LeadStats) {
  const [leads, setLeads] = useState(initialLeads);
  const [stats, setStats] = useState(initialStats);
  const [connection, setConnection] = useState<RealtimeConnection>("connecting");
  // rows changing in quick succession resolve out of order; only the newest read of each row is applied
  const latestRead = useRef(new Map<string, number>());

  useEffect(() => {
    const supabase = createClient();
    let active = true;
    let readCounter = 0;

    const refreshStats = async () => {
      try {
        const next = await getLeadStats(supabase);
        if (active) setStats(next);
      } catch {
        // keep the last known numbers; the next event tries again
      }
    };

    const refreshAll = async () => {
      const started = (readCounter += 1);
      try {
        const next = await listLeads(supabase);
        if (!active) return;
        setLeads((current) => {
          // rows read individually after this list was requested are newer than
          // what the list says about them
          const newer = current.filter((lead) => (latestRead.current.get(lead.id) ?? 0) > started);
          if (newer.length === 0) return next;
          const byId = new Map(newer.map((lead) => [lead.id, lead]));
          const listed = new Set(next.map((lead) => lead.id));
          return [...newer.filter((lead) => !listed.has(lead.id)), ...next.map((lead) => byId.get(lead.id) ?? lead)];
        });
      } catch {
        // same: stale is better than empty
      }
      await refreshStats();
    };

    const refreshOne = async (id: string) => {
      const read = (readCounter += 1);
      latestRead.current.set(id, read);
      try {
        const row = await getLeadListItem(supabase, id);
        if (!active || latestRead.current.get(id) !== read) return;
        setLeads((current) => {
          if (!row) return current.filter((lead) => lead.id !== id);
          const exists = current.some((lead) => lead.id === id);
          return exists ? current.map((lead) => (lead.id === id ? row : lead)) : [row, ...current];
        });
      } catch {
        // picked up by the next full refresh
      }
    };

    let channel: RealtimeChannel | undefined;

    const subscribe = async () => {
      // hand the session's access token to the socket before joining
      await supabase.realtime.setAuth();
      if (!active) return;

      channel = supabase
        .channel("leads-dashboard")
        .on("postgres_changes", { event: "*", schema: "public", table: "signups" }, (payload) => {
          const record = (payload.eventType === "DELETE" ? payload.old : payload.new) as { id?: string };
          if (!record.id) {
            // no row in the event (see above, or a payload too large to send):
            // all we know is that something changed
            void refreshAll();
            return;
          }
          if (payload.eventType === "DELETE") {
            const { id } = record;
            setLeads((current) => current.filter((lead) => lead.id !== id));
          } else {
            void refreshOne(record.id);
          }
          void refreshStats();
        })
        .subscribe((status) => {
          if (!active) return;
          if (status === "SUBSCRIBED") {
            setConnection("live");
            void refreshAll();
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            setConnection("reconnecting");
          }
        });
    };

    void subscribe();

    return () => {
      active = false;
      if (channel) void supabase.removeChannel(channel);
    };
  }, []);

  return { leads, stats, connection };
}
