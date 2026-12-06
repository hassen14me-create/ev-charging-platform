// Excerpt: the live charging screen (React, TanStack Query, realtime).
//
// Trimmed and generalized: styling, translations and branding are removed. It
// shows how the screen stays honest about what it knows and is not runnable as
// it stands.
//
// Ideas shown here:
//   - "couldn't load" is not the same as "doesn't exist"
//   - the realtime connection and the polling query can fail separately, and
//     either failure makes the numbers stale, so the screen says so
//   - realtime pushes updates straight into the query cache, and polling is the
//     safety net
//   - a failure to set up realtime must not take the whole screen down

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supa } from "@/lib/supabase";

type Session = {
  id: string; status: string | null; target_kwh: number | null;
  energy_consumed_kwh: number | null; total_cost: number | null;
  started_at: string | null; stop_reason: string | null;
};

export function LiveSession({ id }: { id: string }) {
  const queryClient = useQueryClient();

  // Health of the realtime connection, tracked apart from the query. The socket
  // can die while the last fetched values still sit in the cache, and that used
  // to render as though it were live.
  const [live, setLive] = useState<"connecting" | "live" | "stale">("connecting");

  const sessionQ = useQuery({
    queryKey: ["session", id],
    queryFn: async () => {
      const { data, error } = await supa().from("sessions").select("*").eq("id", id).maybeSingle();
      if (error) throw error;
      return data as Session | null;
    },
    // A slow heartbeat normally. While failing, retry faster so recovery is quick.
    refetchInterval: (q) => (q.state.status === "error" ? 5000 : 15000),
  });

  useEffect(() => {
    let channel: ReturnType<ReturnType<typeof supa>["channel"]> | null = null;
    try {
      channel = supa()
        .channel(`session-${id}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "sessions", filter: `id=eq.${id}` },
          // Push the change into the cache. No extra request is needed.
          (payload) => queryClient.setQueryData(["session", id], payload.new as Session),
        )
        .subscribe((status) => {
          if (status === "SUBSCRIBED") setLive("live");
          else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) setLive("stale");
        });
    } catch {
      setLive("stale");   // setup throwing outside the render path would replace the whole screen
    }
    return () => { if (channel) supa().removeChannel(channel); };
  }, [id, queryClient]);

  const session = sessionQ.data;

  if (sessionQ.isPending) return <p>Loading…</p>;

  // A failed request is not a missing session. Only say "not found" once the
  // query has succeeded and returned nothing.
  if (sessionQ.isError && session == null) {
    return (
      <div>
        <p>Reconnecting…</p>
        <button onClick={() => void sessionQ.refetch()}>Try again</button>
      </div>
    );
  }
  if (session == null) return <p>Session not found.</p>;

  const delivered = session.energy_consumed_kwh ?? 0;
  const target = session.target_kwh ?? 0;
  const percent = target > 0 ? Math.min(100, (delivered / target) * 100) : 0;
  const active = ["charging", "active", "in_progress"].includes((session.status ?? "").toLowerCase());

  // The numbers are only trustworthy while something is feeding them. Say so only
  // while the session is running. On a finished session the numbers are final.
  const stale = sessionQ.isError || live === "stale";

  // Time left from the average rate so far.
  const elapsedMin = session.started_at ? (Date.now() - new Date(session.started_at).getTime()) / 60000 : 0;
  const perMin = elapsedMin > 0 ? delivered / elapsedMin : 0;
  const minutesLeft = perMin > 0 ? Math.round(Math.max(0, target - delivered) / perMin) : null;

  return (
    <main>
      <h1>Charging</h1>
      <span>{session.status}</span>
      {active && stale && <p role="status">Live updates paused</p>}

      <progress value={percent} max={100} />
      <p>{delivered.toFixed(1)} of {target || "—"} kWh</p>

      <dl>
        <dt>Cost</dt><dd>{session.total_cost ?? 0}</dd>
        <dt>Remaining</dt>
        <dd>{!active ? "—" : minutesLeft !== null ? `${minutesLeft} min` : "Calculating…"}</dd>
      </dl>

      {!active && <p>Session ended{session.stop_reason ? ` · ${session.stop_reason}` : ""}.</p>}
    </main>
  );
}
