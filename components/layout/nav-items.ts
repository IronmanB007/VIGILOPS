import {
  BookOpen,
  ClipboardCheck,
  History,
  LayoutDashboard,
  Sparkles,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
};

export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/incidents", label: "Incidents", icon: TriangleAlert },
  { href: "/ai-analysis", label: "AI Analysis", icon: Sparkles },
  { href: "/runbook", label: "Unified Runbook", icon: BookOpen },
  { href: "/approvals", label: "Approvals", icon: ClipboardCheck },
  { href: "/history", label: "History", icon: History },
];

export function getNavItemForPath(pathname: string) {
  return NAV_ITEMS.find((item) => item.href === pathname) ?? NAV_ITEMS[0];
}
