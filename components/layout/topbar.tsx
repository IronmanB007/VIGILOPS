"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Menu } from "lucide-react";
import type { FormEvent } from "react";
import { BrandMark } from "@/components/layout/brand-mark";
import { NotificationsMenu } from "@/components/layout/notifications-menu";
import { getNavItemForPath } from "@/components/layout/nav-items";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type TopbarProps = {
  onOpenNav: () => void;
};

export function Topbar({ onOpenNav }: TopbarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const currentPage = getNavItemForPath(pathname).label;

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = new FormData(event.currentTarget).get("q")?.toString().trim() ?? "";
    router.push(query ? `/incidents?q=${encodeURIComponent(query)}` : "/incidents");
  }

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur">
      <div className="flex h-16 items-center gap-3 px-4 sm:px-6 lg:px-8">
        <Button variant="ghost" size="icon" onClick={onOpenNav} aria-label="Open navigation menu" aria-haspopup="dialog">
          <Menu />
        </Button>

        <Link href="/" className="flex shrink-0 items-center gap-2.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <BrandMark />
          <span className="font-mono text-sm font-semibold tracking-[0.18em] text-foreground">VIGILOPS</span>
        </Link>

        <p aria-current="page" className="ml-2 hidden min-w-0 truncate border-l border-border pl-4 text-sm font-medium text-muted-foreground sm:block">
          {currentPage}
        </p>

        <div className="ml-auto flex items-center gap-2">
          <form role="search" onSubmit={handleSearchSubmit} className="hidden md:block">
            <Input
              type="search"
              name="q"
              aria-label="Search incidents"
              placeholder="Search incidents"
              className="h-9 w-64 lg:w-80"
            />
          </form>
          <NotificationsMenu />
          <span
            role="img"
            aria-label="Signed in as Engineer"
            className="flex size-8 shrink-0 items-center justify-center rounded-full border border-primary/40 bg-primary/15 text-xs font-semibold text-primary"
          >
            EN
          </span>
        </div>
      </div>
    </header>
  );
}
