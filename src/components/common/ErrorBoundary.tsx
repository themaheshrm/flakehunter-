import { Component, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface State {
  error: Error | null;
}

/** Catches render errors per route so one broken page never blanks the app. */
export class RouteErrorBoundary extends Component<{ children?: ReactNode }, State> {
  state: State = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error("FlakeHunter route error", error);
  }
  render() {
    if (!this.state.error) return this.props.children ?? null;
    return (
      <div className="mx-auto mt-16 max-w-md rounded-xl border border-border bg-surface p-6 text-center shadow-sm">
        <div className="mx-auto mb-3 grid size-10 place-items-center rounded-lg bg-bad-soft">
          <AlertTriangle className="size-4.5 text-bad" />
        </div>
        <h2 className="text-[15px] font-semibold">Something went wrong on this page</h2>
        <p className="mt-1 break-words font-mono text-xs text-ink-3">{this.state.error.message}</p>
        <div className="mt-4 flex justify-center gap-2">
          <Button onClick={() => this.setState({ error: null })}>
            <RotateCcw /> Try again
          </Button>
          <Button variant="ghost" onClick={() => (window.location.href = "/app/")}>Go to Overview</Button>
        </div>
      </div>
    );
  }
}
