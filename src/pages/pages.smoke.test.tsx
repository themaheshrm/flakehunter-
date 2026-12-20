/**
 * Smoke test: server-render every route with demo data and fail on any render error.
 * Catches runtime crashes (bad lookups, undefined access) without a browser.
 */
import { describe, expect, it } from "vitest";
import type { ComponentType } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { NewAnalysisProvider } from "@/features/analysis/NewAnalysisDialog";
import { getState } from "@/state/store";
import Overview from "./Overview";
import Repositories from "./Repositories";
import RepositoryDetail from "./RepositoryDetail";
import TestIntelligence from "./TestIntelligence";
import TestDetail from "./TestDetail";
import Agents from "./Agents";
import Fixes from "./Fixes";
import FixDetail from "./FixDetail";
import PullRequests from "./PullRequests";
import Receipts from "./Receipts";
import ReceiptDetail from "./ReceiptDetail";
import Executions from "./Executions";
import Analytics from "./Analytics";
import SettingsPage from "./Settings";
import Docs from "./Docs";
import SystemStatus from "./SystemStatus";
import NotFound from "./NotFound";

function render(path: string, pattern: string, Page: ComponentType) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  return renderToString(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <MemoryRouter initialEntries={[path]}>
          <NewAnalysisProvider>
            <Routes>
              <Route path={pattern} element={<Page />} />
            </Routes>
          </NewAnalysisProvider>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

const s = getState();
const verifiedFix = s.fixes.find((f) => f.testId === "t_cart_discount")!;
const reviewFix = s.fixes.find((f) => f.testId === "t_webhook_retry")!;

const cases: [string, string, ComponentType, string?][] = [
  ["/", "/", Overview, "Start New Analysis"],
  ["/repositories", "/repositories", Repositories, "flaky-demo-app"],
  ["/repositories/repo_flaky_demo_app", "/repositories/:repoId", RepositoryDetail, "flaky-demo-app"],
  ["/tests", "/tests", TestIntelligence, "test_cart_total_applies_discount"],
  ["/tests/t_cart_discount", "/tests/:testId", TestDetail, "Root cause evidence"],
  ["/agents", "/agents", Agents, "AI Agent Control Center"],
  ["/fixes", "/fixes", Fixes, "Fix History"],
  [`/fixes/${verifiedFix.id}`, "/fixes/:fixId", FixDetail, "VERIFIED"],
  [`/fixes/${reviewFix.id}`, "/fixes/:fixId", FixDetail, "NEEDS HUMAN REVIEW"],
  ["/pull-requests", "/pull-requests", PullRequests, "stabilize test_cart_total_applies_discount"],
  ["/receipts", "/receipts", Receipts, "VERIFIED"],
  [`/receipts/${verifiedFix.id}`, "/receipts/:fixId", ReceiptDetail, "Proof Receipt"],
  [`/receipts/${reviewFix.id}`, "/receipts/:fixId", ReceiptDetail, "No proof receipt"],
  ["/executions", "/executions", Executions, "Checkpoints"],
  ["/analytics", "/analytics", Analytics, "Agent performance"],
  ["/settings", "/settings", SettingsPage, "Agent policy"],
  ["/docs", "/docs", Docs, "Five-minute demo tour"],
  ["/status", "/status", SystemStatus, "System Status"],
  ["/tests/does-not-exist", "/tests/:testId", TestDetail, "not found"],
  ["/nope", "*", NotFound, "not found"],
];

describe("route smoke test", () => {
  it.each(cases)("renders %s", (path, pattern, Page, expected) => {
    const html = render(path, pattern, Page);
    expect(html.length).toBeGreaterThan(200);
    if (expected) expect(html.includes(expected), `expected "${expected}" in ${path}`).toBe(true);
  });
});
