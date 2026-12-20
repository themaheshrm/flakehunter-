import { useQuery } from "@tanstack/react-query";
import { backend } from "@/lib/api";

/** Polls the FastAPI backend. A failure simply means "offline" — the UI stays in browser mode. */
export function useBackendHealth() {
  return useQuery({
    queryKey: ["backend", "health"],
    queryFn: backend.health,
    retry: false,
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
}
