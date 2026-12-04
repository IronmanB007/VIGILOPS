"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useState,
  type ReactNode,
} from "react";
import { INITIAL_APPROVALS, INITIAL_INCIDENTS } from "@/lib/mock-data";
import type {
  ApprovalDecision,
  ApprovalRequest,
  Incident,
  NotificationEntry,
  NotificationItem,
  TimelineEvent,
} from "@/types";

type StoreState = {
  incidents: Incident[];
  approvals: ApprovalRequest[];
  selectedIncidentId: string;
  readNotificationIds: string[];
};

type StoreAction =
  | { type: "select-incident"; incidentId: string }
  | { type: "decide-approval"; approvalId: string; decision: ApprovalDecision; decidedAt: string }
  | { type: "finish-execution"; approvalId: string; completedAt: string }
  | { type: "mark-notifications-read"; notificationIds: string[] };

type TimelineInput = Pick<TimelineEvent, "time" | "actor" | "label">;

type VigilopsContextValue = {
  isReady: boolean;
  incidents: Incident[];
  approvals: ApprovalRequest[];
  selectedIncidentId: string;
  selectIncident: (incidentId: string) => void;
  decideApproval: (approvalId: string, decision: ApprovalDecision) => void;
  notifications: NotificationEntry[];
  unreadNotificationCount: number;
  markAllNotificationsRead: () => void;
};

const EXECUTION_DURATION_MS = 2000;
const STORE_READY_DELAY_MS = 450;

const VigilopsContext = createContext<VigilopsContextValue | null>(null);

function appendTimelineEvent(incident: Incident, event: TimelineInput): Incident {
  const nextEvent: TimelineEvent = {
    id: `${incident.id}-${incident.timeline.length + 1}`,
    ...event,
  };
  return { ...incident, timeline: [...incident.timeline, nextEvent] };
}

function storeReducer(state: StoreState, action: StoreAction): StoreState {
  switch (action.type) {
    case "select-incident":
      return { ...state, selectedIncidentId: action.incidentId };

    case "decide-approval": {
      const approval = state.approvals.find((item) => item.id === action.approvalId);
      if (approval?.status !== "pending") return state;

      const isApproved = action.decision === "approve";

      const approvals = state.approvals.map((item): ApprovalRequest =>
        item.id === approval.id
          ? {
              ...item,
              status: isApproved ? "approved" : "rejected",
              decidedAt: action.decidedAt,
              executionResult: isApproved
                ? "Execution in progress (simulated in the mock environment)."
                : "Not executed. Rejected by engineer.",
            }
          : item,
      );

      const incidents = state.incidents.map((incident): Incident => {
        if (incident.id !== approval.incidentId) return incident;
        const updated: Incident = { ...incident, status: isApproved ? "Remediating" : "Manual Handling" };
        return appendTimelineEvent(updated, {
          time: action.decidedAt,
          actor: "Human",
          label: isApproved
            ? `Approved: ${approval.proposedAction}`
            : "Rejected proposed action and handed to manual handling",
        });
      });

      return { ...state, approvals, incidents };
    }

    case "finish-execution": {
      const approval = state.approvals.find((item) => item.id === action.approvalId);
      if (approval?.status !== "approved") return state;

      const approvals = state.approvals.map((item): ApprovalRequest =>
        item.id === approval.id
          ? {
              ...item,
              executionResult: "Simulated execution succeeded. Mock state only; no infrastructure was changed.",
            }
          : item,
      );

      const incidents = state.incidents.map((incident): Incident => {
        if (incident.id !== approval.incidentId) return incident;
        const resolved: Incident = { ...incident, status: "Resolved" };
        return appendTimelineEvent(resolved, {
          time: action.completedAt,
          actor: "System",
          label: "Recovery verification passed (simulated)",
        });
      });

      return { ...state, approvals, incidents };
    }

    case "mark-notifications-read":
      return {
        ...state,
        readNotificationIds: Array.from(new Set([...state.readNotificationIds, ...action.notificationIds])),
      };
  }
}

function createInitialState(): StoreState {
  return {
    incidents: INITIAL_INCIDENTS,
    approvals: INITIAL_APPROVALS,
    selectedIncidentId: INITIAL_INCIDENTS[0].id,
    readNotificationIds: [],
  };
}

export function VigilopsProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(storeReducer, undefined, createInitialState);
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setIsReady(true), STORE_READY_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const selectIncident = useCallback((incidentId: string) => {
    dispatch({ type: "select-incident", incidentId });
  }, []);

  const decideApproval = useCallback((approvalId: string, decision: ApprovalDecision) => {
    const decidedAt = new Date().toISOString();
    dispatch({ type: "decide-approval", approvalId, decision, decidedAt });

    if (decision === "approve") {
      window.setTimeout(() => {
        dispatch({ type: "finish-execution", approvalId, completedAt: new Date().toISOString() });
      }, EXECUTION_DURATION_MS);
    }
  }, []);

  const markAllNotificationsRead = useCallback(() => {
    const notificationIds = [
      ...state.incidents.filter((incident) => incident.priority === "P1").map((incident) => `notif-${incident.id}`),
      ...state.approvals.filter((approval) => approval.status === "pending").map((approval) => `notif-${approval.id}`),
    ];
    dispatch({ type: "mark-notifications-read", notificationIds });
  }, [state.incidents, state.approvals]);

  const notifications = useMemo<NotificationItem[]>(() => {
    const criticalItems = state.incidents
      .filter((incident) => incident.priority === "P1")
      .map((incident) => ({
        id: `notif-${incident.id}`,
        title: `P1 incident: ${incident.id}`,
        description: incident.title,
        time: incident.detectedAt,
        href: "/incidents",
      }));

    const approvalItems = state.approvals
      .filter((approval) => approval.status === "pending")
      .map((approval) => ({
        id: `notif-${approval.id}`,
        title: `Approval needed: ${approval.incidentId}`,
        description: approval.proposedAction,
        time: approval.requestedAt,
        href: "/approvals",
      }));

    return [...criticalItems, ...approvalItems].sort((a, b) => b.time.localeCompare(a.time));
  }, [state.incidents, state.approvals]);

  const notificationEntries = useMemo<NotificationEntry[]>(
    () =>
      notifications.map((notification) => ({
        ...notification,
        isRead: state.readNotificationIds.includes(notification.id),
      })),
    [notifications, state.readNotificationIds],
  );

  const unreadNotificationCount = notificationEntries.filter((notification) => !notification.isRead).length;

  const value = useMemo<VigilopsContextValue>(
    () => ({
      isReady,
      incidents: state.incidents,
      approvals: state.approvals,
      selectedIncidentId: state.selectedIncidentId,
      selectIncident,
      decideApproval,
      notifications: notificationEntries,
      unreadNotificationCount,
      markAllNotificationsRead,
    }),
    [
      isReady,
      state.incidents,
      state.approvals,
      state.selectedIncidentId,
      selectIncident,
      decideApproval,
      notificationEntries,
      unreadNotificationCount,
      markAllNotificationsRead,
    ],
  );

  return <VigilopsContext.Provider value={value}>{children}</VigilopsContext.Provider>;
}

export function useVigilops() {
  const context = useContext(VigilopsContext);
  if (!context) {
    throw new Error("useVigilops must be used within VigilopsProvider");
  }
  return context;
}
