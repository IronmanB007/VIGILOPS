"use client";

import Link from "next/link";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useVigilops } from "@/lib/vigilops-store";
import { formatDateTime } from "@/lib/utils";

export function NotificationsMenu() {
  const { notifications, unreadNotificationCount, markAllNotificationsRead } = useVigilops();
  const hasUnread = unreadNotificationCount > 0;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Notifications, ${unreadNotificationCount} unread`} className="relative">
          <Bell />
          {hasUnread ? (
            <span
              aria-hidden="true"
              className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-p1 px-1 font-mono text-[10px] font-semibold leading-none text-white"
            >
              {unreadNotificationCount}
            </span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <p className="text-sm font-semibold text-foreground">Notifications</p>
          <Button variant="ghost" size="sm" onClick={markAllNotificationsRead} disabled={!hasUnread}>
            Mark all read
          </Button>
        </div>
        {notifications.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">No notifications.</p>
        ) : (
          <ul className="max-h-80 overflow-y-auto py-1">
            {notifications.map((notification) => {
              const isUnread = !notification.isRead;
              return (
                <li key={notification.id}>
                  <DropdownMenuItem asChild>
                    <Link href={notification.href} className="flex gap-3 px-4 py-3">
                      <span
                        aria-hidden="true"
                        className={`mt-1.5 size-2 shrink-0 rounded-full ${isUnread ? "bg-accent" : "bg-border"}`}
                      />
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-sm font-medium text-foreground">{notification.title}</span>
                        <span className="truncate text-xs text-muted-foreground">{notification.description}</span>
                        <time dateTime={notification.time} className="text-xs text-muted-foreground">
                          {formatDateTime(notification.time)}
                        </time>
                      </span>
                    </Link>
                  </DropdownMenuItem>
                </li>
              );
            })}
          </ul>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
