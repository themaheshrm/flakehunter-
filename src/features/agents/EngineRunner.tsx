import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { flushPersist, setToastBridge, tick, useAppState } from "@/state/store";
import { TICK_MS } from "@/state/engine";

/** Drives the simulation clock and bridges store notifications to toasts. */
export function EngineRunner() {
  const speed = useAppState((s) => s.settings.simulationSpeed);
  const anyRunning = useAppState((s) => s.executions.some((e) => e.status === "running"));
  const navigate = useNavigate();

  useEffect(() => {
    setToastBridge((n) => {
      const fn = n.tone === "ok" ? toast.success : n.tone === "warn" ? toast.warning : n.tone === "bad" ? toast.error : toast;
      fn(n.title, { description: n.detail, action: n.href ? { label: "View", onClick: () => navigate(n.href!) } : undefined });
    });
  }, [navigate]);

  useEffect(() => {
    if (!anyRunning) return;
    const id = window.setInterval(() => tick(), TICK_MS / speed);
    return () => window.clearInterval(id);
  }, [anyRunning, speed]);

  useEffect(() => {
    const onUnload = () => flushPersist();
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, []);

  return null;
}
