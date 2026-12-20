import { lazy, Suspense, type ComponentType } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppShell } from "@/components/layout/AppShell";
import { NewAnalysisProvider } from "@/features/analysis/NewAnalysisDialog";
import { PageSkeleton } from "@/components/common/PageSkeleton";
import { RouteErrorBoundary } from "@/components/common/ErrorBoundary";

const Overview = lazy(() => import("@/pages/Overview"));
const Repositories = lazy(() => import("@/pages/Repositories"));
const RepositoryDetail = lazy(() => import("@/pages/RepositoryDetail"));
const TestIntelligence = lazy(() => import("@/pages/TestIntelligence"));
const TestDetail = lazy(() => import("@/pages/TestDetail"));
const Agents = lazy(() => import("@/pages/Agents"));
const Fixes = lazy(() => import("@/pages/Fixes"));
const FixDetail = lazy(() => import("@/pages/FixDetail"));
const PullRequests = lazy(() => import("@/pages/PullRequests"));
const Receipts = lazy(() => import("@/pages/Receipts"));
const ReceiptDetail = lazy(() => import("@/pages/ReceiptDetail"));
const Executions = lazy(() => import("@/pages/Executions"));
const Analytics = lazy(() => import("@/pages/Analytics"));
const SettingsPage = lazy(() => import("@/pages/Settings"));
const Docs = lazy(() => import("@/pages/Docs"));
const SystemStatus = lazy(() => import("@/pages/SystemStatus"));
const NotFound = lazy(() => import("@/pages/NotFound"));

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <BrowserRouter basename="/app">
          <NewAnalysisProvider>
            <Routes>
              <Route element={<AppShell />}>
                {[
                  ["/", Overview],
                  ["/repositories", Repositories],
                  ["/repositories/:repoId", RepositoryDetail],
                  ["/tests", TestIntelligence],
                  ["/tests/:testId", TestDetail],
                  ["/agents", Agents],
                  ["/fixes", Fixes],
                  ["/fixes/:fixId", FixDetail],
                  ["/pull-requests", PullRequests],
                  ["/receipts", Receipts],
                  ["/receipts/:fixId", ReceiptDetail],
                  ["/executions", Executions],
                  ["/analytics", Analytics],
                  ["/settings", SettingsPage],
                  ["/docs", Docs],
                  ["/status", SystemStatus],
                  ["*", NotFound],
                ].map(([path, Page]) => {
                  const C = Page as ComponentType;
                  return (
                    <Route
                      key={path as string}
                      path={path as string}
                      element={
                        <RouteErrorBoundary>
                          <Suspense fallback={<PageSkeleton />}>
                            <C />
                          </Suspense>
                        </RouteErrorBoundary>
                      }
                    />
                  );
                })}
              </Route>
            </Routes>
          </NewAnalysisProvider>
        </BrowserRouter>
        <Toaster position="bottom-right" toastOptions={{ className: "!font-sans !text-[13px] !rounded-lg !border-border !shadow-pop" }} />
      </TooltipProvider>
    </QueryClientProvider>
  );
}
