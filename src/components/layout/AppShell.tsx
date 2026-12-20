import { useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { EngineRunner } from "@/features/agents/EngineRunner";

export function AppShell() {
  const [mobileNav, setMobileNav] = useState(false);
  const { pathname } = useLocation();
  // Close the mobile drawer when the route changes (state adjusted during render).
  const [navPath, setNavPath] = useState(pathname);
  if (navPath !== pathname) {
    setNavPath(pathname);
    setMobileNav(false);
  }
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname]);
  return (
    <div className="flex min-h-screen">
      <EngineRunner />
      <Sidebar />
      <DialogPrimitive.Root open={mobileNav} onOpenChange={setMobileNav}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-ink/25 md:hidden" />
          <DialogPrimitive.Content className="fixed inset-y-0 left-0 z-50 flex md:hidden [&>aside]:flex [&>aside]:h-full">
            <DialogPrimitive.Title className="sr-only">Navigation</DialogPrimitive.Title>
            <Sidebar />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onMenu={() => setMobileNav(true)} />
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 md:px-8 md:py-7 animate-fade-in" key={pathname}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
