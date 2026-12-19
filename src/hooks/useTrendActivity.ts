import { useEffect, useRef, useState, useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  fetchTrendActivity,
  trendQueryKeys,
  type TrendDashboardData,
  type TrendWindow,
} from "@/lib/trends/trendService";

export type TrendLiveStatus = "connecting" | "live" | "offline";

export function useTrendActivity(window: TrendWindow) {
  const queryClient = useQueryClient();
  const [liveStatus, setLiveStatus] = useState<TrendLiveStatus>("connecting");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const query = useQuery<TrendDashboardData, Error>({
    queryKey: trendQueryKeys.byWindow(window),
    queryFn: () => fetchTrendActivity(window),
    staleTime: 15_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });

  const invalidateTrends = useCallback(() => {
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
    }
    debounceRef.current = setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: trendQueryKeys.all });
    }, 350);
  }, [queryClient]);

  useEffect(() => {
    setLiveStatus("connecting");
    const channel = supabase
      .channel(`trend-dashboard-${window}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "posts" },
        () => invalidateTrends()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "likes" },
        () => invalidateTrends()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "comments" },
        () => invalidateTrends()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "reshares" },
        () => invalidateTrends()
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setLiveStatus("live");
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setLiveStatus("offline");
        }
      });

    return () => {
      if (debounceRef.current !== null) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      void supabase.removeChannel(channel);
    };
  }, [window, invalidateTrends]);

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: trendQueryKeys.byWindow(window) });
  }, [queryClient, window]);

  return {
    ...query,
    liveStatus,
    refresh,
  };
}
