import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { IncidentStatus, Priority, RiskLevel, ServiceHealth, ServiceState } from "@/types";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const dateTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const timeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "2-digit",
  month: "short",
  year: "numeric",
});

export function formatDateTime(iso: string) {
  return `${dateTimeFormatter.format(new Date(iso))} UTC`;
}

export function formatTime(iso: string) {
  return `${timeFormatter.format(new Date(iso))} UTC`;
}

export function formatDate(iso: string) {
  return dateFormatter.format(new Date(iso));
}

export function formatDuration(minutes: number) {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder === 0 ? `${hours}h` : `${hours}h ${remainder}m`;
}

export const PRIORITY_META: Record<Priority, { label: string; badge: string; dot: string }> = {
  P1: { label: "P1 Critical", badge: "border-p1/40 bg-p1/15 text-p1", dot: "bg-p1" },
  P2: { label: "P2 High", badge: "border-p2/40 bg-p2/15 text-p2", dot: "bg-p2" },
  P3: { label: "P3 Medium", badge: "border-p3/40 bg-p3/15 text-p3", dot: "bg-p3" },
  P4: { label: "P4 Low", badge: "border-p4/40 bg-p4/15 text-p4", dot: "bg-p4" },
  P5: { label: "P5 Info", badge: "border-p5/40 bg-p5/15 text-p5", dot: "bg-p5" },
};

export const PRIORITY_HEX: Record<Priority, string> = {
  P1: "#ef4444",
  P2: "#f97316",
  P3: "#eab308",
  P4: "#60a5fa",
  P5: "#94a3b8",
};

export const STATUS_TONE: Record<IncidentStatus, string> = {
  Detected: "text-muted-foreground",
  Investigating: "text-accent",
  "Awaiting Approval": "text-p3",
  Remediating: "text-primary",
  "Manual Handling": "text-p2",
  Resolved: "text-success",
};

export const RISK_TONE: Record<RiskLevel, string> = {
  Low: "border-success/40 bg-success/15 text-success",
  Medium: "border-p3/40 bg-p3/15 text-p3",
  High: "border-p1/40 bg-p1/15 text-p1",
};

export const SERVICE_STATE_META: Record<ServiceState, { label: string; overallLabel: string; text: string; dot: string }> = {
  operational: {
    label: "Operational",
    overallLabel: "All systems operational",
    text: "text-success",
    dot: "bg-success",
  },
  degraded: {
    label: "Degraded",
    overallLabel: "Partial degradation",
    text: "text-p3",
    dot: "bg-p3",
  },
  outage: {
    label: "Outage",
    overallLabel: "Major outage",
    text: "text-p1",
    dot: "bg-p1",
  },
};

const SERVICE_STATE_SEVERITY: Record<ServiceState, number> = { operational: 0, degraded: 1, outage: 2 };

export function getOverallServiceState(services: ServiceHealth[]): ServiceState {
  return services.reduce<ServiceState>(
    (worst, service) =>
      SERVICE_STATE_SEVERITY[service.state] > SERVICE_STATE_SEVERITY[worst] ? service.state : worst,
    "operational",
  );
}
