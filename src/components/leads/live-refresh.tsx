"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";

// Re-renders the lead page when its signup row changes or a timeline event is
// added. The page itself is a server component, so "refresh" means asking the
// server for it again rather than patching state in the browser.
export function LiveRefresh({ signupId }: { signupId: string }) {
  const router = useRouter();

  useEffect(() => {
    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let subscribedBefore = false;
    let active = true;
    let channel: RealtimeChannel | undefined;

    // a finishing enrichment writes several rows at once; one refresh covers them
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => router.refresh(), 250);
    };

    const subscribe = async () => {
      // the socket needs the user's token before the channel is joined, or the
      // subscription is registered as anon and row level security hides everything
      await supabase.realtime.setAuth();
      if (!active) return;

      channel = supabase
        .channel(`lead-${signupId}`)
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "signups", filter: `id=eq.${signupId}` }, refresh)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "enrichment_events", filter: `signup_id=eq.${signupId}` },
          refresh,
        )
        .subscribe((status) => {
          if (status !== "SUBSCRIBED") return;
          // after a reconnect, catch up on whatever was missed while offline
          if (subscribedBefore) refresh();
          subscribedBefore = true;
        });
    };

    void subscribe();

    return () => {
      active = false;
      clearTimeout(timer);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [router, signupId]);

  return null;
}
