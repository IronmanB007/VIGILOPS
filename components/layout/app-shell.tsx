"use client";

import { useState, type ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { SidebarDrawer } from "@/components/layout/sidebar-drawer";
import { Topbar } from "@/components/layout/topbar";
import { SimulationAlertOverlay } from "@/components/simulation/simulation-alert-overlay";
import { VigilopsProvider } from "@/lib/vigilops-store";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <VigilopsProvider>
        <ShellFrame>{children}</ShellFrame>
      </VigilopsProvider>
    </MotionConfig>
  );
}

function ShellFrame({ children }: { children: ReactNode }) {
  const [isNavOpen, setIsNavOpen] = useState(false);

  return (
    <div className="flex min-h-dvh flex-1 flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:text-primary-foreground"
      >
        Skip to content
      </a>
      <Topbar onOpenNav={() => setIsNavOpen(true)} />
      <SidebarDrawer open={isNavOpen} onOpenChange={setIsNavOpen} />
      <SimulationAlertOverlay />
      <main id="main-content" className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">{children}</div>
      </main>
    </div>
  );
}
