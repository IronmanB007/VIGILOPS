"use client";

import { useState, type ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { SidebarDrawer } from "@/components/layout/sidebar-drawer";
import { Topbar } from "@/components/layout/topbar";
import { Skeleton } from "@/components/ui/skeleton";
import { VigilopsProvider, useVigilops } from "@/lib/vigilops-store";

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
  const { isReady } = useVigilops();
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
      <main id="main-content" className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
          {isReady ? children : <ShellLoading />}
        </div>
      </main>
    </div>
  );
}

function ShellLoading() {
  return (
    <div aria-busy="true" className="flex flex-col gap-6">
      <span className="sr-only">Loading control centre</span>
      <Skeleton className="h-10 w-72" />
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-28" />
        ))}
      </div>
      <Skeleton className="h-80" />
    </div>
  );
}
