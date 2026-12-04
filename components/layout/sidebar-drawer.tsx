"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Settings, UserRound } from "lucide-react";
import { toast } from "sonner";
import { BrandMark } from "@/components/layout/brand-mark";
import { NAV_ITEMS } from "@/components/layout/nav-items";
import { SystemStatusIndicator } from "@/components/shared/system-status-indicator";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SERVICE_HEALTH } from "@/lib/mock-data";
import { cn, getOverallServiceState } from "@/lib/utils";

type SidebarDrawerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function SidebarDrawer({ open, onOpenChange }: SidebarDrawerProps) {
  const pathname = usePathname();
  const overallState = getOverallServiceState(SERVICE_HEALTH);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent side="left" className="gap-0 p-0">
        <div className="flex items-center gap-3 border-b border-border px-5 py-4 pr-12">
          <BrandMark />
          <div className="flex min-w-0 flex-col">
            <DialogTitle className="font-mono text-sm font-semibold tracking-[0.18em]">VIGILOPS</DialogTitle>
            <DialogDescription className="text-xs">IT Operations Control Centre</DialogDescription>
          </div>
        </div>

        <nav aria-label="Primary" className="flex-1 overflow-y-auto px-3 py-4">
          <ul className="flex flex-col gap-1">
            {NAV_ITEMS.map((item) => {
              const isActive = pathname === item.href;
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => onOpenChange(false)}
                    className={cn(
                      "flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isActive
                        ? "bg-primary/15 text-foreground"
                        : "text-muted-foreground hover:bg-panel-raised hover:text-foreground",
                    )}
                  >
                    <Icon aria-hidden="true" className={cn("size-4", isActive && "text-accent")} />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="flex flex-col gap-4 border-t border-border p-4">
          <div className="flex flex-col gap-1 rounded-md border border-border bg-background px-3 py-2.5">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">System status</p>
            <SystemStatusIndicator state={overallState} />
          </div>

          <Button
            variant="ghost"
            className="justify-start"
            onClick={() => toast.info("Settings will be available in a later phase.")}
          >
            <Settings />
            Settings
          </Button>

          <div className="flex items-center gap-3 px-1">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-panel-raised text-muted-foreground">
              <UserRound aria-hidden="true" className="size-4" />
            </span>
            <div className="flex min-w-0 flex-col">
              <p className="text-sm font-medium text-foreground">Engineer</p>
              <p className="text-xs text-muted-foreground">On-call, Platform SRE</p>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
