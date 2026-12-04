import type {
  AgentActivityEntry,
  AiCapability,
  ApprovalRequest,
  ExecutableScenarioDefinition,
  Incident,
  PriorityPolicyRule,
  RunbookCategory,
  ServiceHealth,
  TimelineActor,
  TimelineEvent,
} from "@/types";

export const NOW_ISO = "2026-12-04T09:00:00.000Z";

type TimelineStep = [minutesAfterStart: number, actor: TimelineActor, label: string];

function buildTimeline(incidentId: string, startIso: string, steps: TimelineStep[]): TimelineEvent[] {
  return steps.map(([minutes, actor, label], index) => ({
    id: `${incidentId}-${index + 1}`,
    time: new Date(Date.parse(startIso) + minutes * 60_000).toISOString(),
    actor,
    label,
  }));
}

type IncidentSeed = Omit<Incident, "timeline"> & { steps: TimelineStep[] };

function createIncident({ steps, ...seed }: IncidentSeed): Incident {
  return { ...seed, timeline: buildTimeline(seed.id, seed.detectedAt, steps) };
}

export const EXECUTABLE_MVP_SCENARIOS: ExecutableScenarioDefinition[] = [
  {
    scenarioKey: "high_cpu",
    title: "High CPU Utilization",
    affectedService: "Payment API",
    symptoms: "CPU utilization 96.8%, elevated response latency, increased active requests.",
    suggestedRemediation: "Mitigate the test workload using a predefined controlled action.",
    runbookCategoryId: 14,
  },
  {
    scenarioKey: "low_disk",
    title: "Critically Low Disk Space",
    affectedService: "Inventory Database",
    symptoms: "Disk utilization 97.2%, critically low available storage, database write pressure.",
    suggestedRemediation: "Perform controlled log cleanup in the simulated environment.",
    runbookCategoryId: 15,
  },
  {
    scenarioKey: "service_unavailable",
    title: "Service Unavailable",
    affectedService: "Authentication Service",
    symptoms: "Failed health checks, unavailable service, elevated connection errors.",
    suggestedRemediation: "Restart the managed service in the simulated environment.",
    runbookCategoryId: 16,
  },
  {
    scenarioKey: "high_memory",
    title: "High Memory Utilization",
    affectedService: "Application Server",
    symptoms: "Memory utilization 94.5%, increased memory pressure, degraded response time.",
    suggestedRemediation: "Mitigate the test workload using a predefined controlled action.",
    runbookCategoryId: 8,
  },
  {
    scenarioKey: "api_latency",
    title: "API Latency Spike",
    affectedService: "Payment API",
    symptoms: "Average response latency 2.8 seconds, elevated p95 latency, increased request queue.",
    suggestedRemediation: "Apply a predefined simulated traffic mitigation action.",
    runbookCategoryId: 10,
  },
];

export const INITIAL_INCIDENTS: Incident[] = [
  createIncident({
    id: "INC-2401",
    scenarioKey: "high_cpu",
    title: "High CPU Utilization",
    description:
      "Payment API compute nodes are sustaining 96.8% CPU utilization with elevated response latency and a sharp rise in active requests.",
    businessImpact: "Payment processing throughput is degraded with rising request timeouts for checkout requests.",
    category: "Performance",
    priority: "P2",
    service: "Payment API",
    status: "Awaiting Approval",
    detectedAt: "2026-12-04T08:10:00.000Z",
    riskLevel: "Medium",
    approvalStatus: "Pending human approval (APR-0301)",
    executionStatus: "Not started (blocked until human approval)",
    verificationStatus: "Pending",
    logs: [
      "08:10:04 payment-api-01 WARN cpu_utilization=96.8% sustained over 5m window",
      "08:11:19 payment-api-01 WARN active_requests=482 response_latency_ms=1420",
      "08:13:45 payment-api-02 WARN worker thread saturation reached 95%",
    ],
    aiAnalysis: {
      analysisStatus: "Mock analysis ready (Demo — Gemini not connected)",
      confidenceLevel: "91% (Mock estimate)",
      summary:
        "Mock AI summary: CPU utilization on Payment API climbed to 96.8% alongside a surge in active concurrent requests. Because this is a P2 incident, human approval is required before running any controlled workload mitigation.",
      classification: "Compute performance: high CPU utilization (high_cpu)",
      priorityRecommendation: "P2 High. Customer-facing payment path is degraded; human approval required.",
      probableRootCause:
        "CPU saturation driven by concurrent request spikes and heavy payload serialization on Payment API workers.",
      supportingEvidence: [
        "CPU utilization 96.8% sustained above 90% threshold (simulated metric)",
        "Elevated response latency correlated with active request surge (simulated metric)",
        "Increased active requests across Payment API worker pool (simulated log)",
      ],
      runbookCategoryId: 14,
      riskAssessment:
        "Medium. Applying a workload mitigation action alters active traffic handling on Payment API and requires engineer approval.",
      suggestedNextAction: "Mitigate the test workload using a predefined controlled action.",
    },
    steps: [
      [0, "System", "Incident INC-2401 detected from Payment API CPU telemetry"],
      [2, "AI", "Mock AI investigation correlated 96.8% CPU with active request surge"],
      [4, "AI", "Scenario matched: high_cpu (UIR-01 Category 14)"],
      [6, "AI", "Approval requested under P2 policy (APR-0301)"],
    ],
  }),
  createIncident({
    id: "INC-2402",
    scenarioKey: "low_disk",
    title: "Critically Low Disk Space",
    description:
      "Inventory Database storage utilization has reached 97.2%, leaving critically low available storage and creating database write pressure.",
    businessImpact: "Inventory write operations face imminent storage exhaustion if free space is not reclaimed.",
    category: "Capacity",
    priority: "P2",
    service: "Inventory Database",
    status: "Awaiting Approval",
    detectedAt: "2026-12-04T07:35:00.000Z",
    riskLevel: "Medium",
    approvalStatus: "Pending human approval (APR-0302)",
    executionStatus: "Not started (blocked until human approval)",
    verificationStatus: "Pending",
    logs: [
      "07:35:08 inventory-db-01 CRITICAL disk_utilization=97.2% available_gb=6.4",
      "07:36:40 inventory-db-01 WARN write_queue_wait_ms=410 database write pressure detected",
      "07:38:15 inventory-db-01 WARN diagnostic log archive growth exceeded daily threshold",
    ],
    aiAnalysis: {
      analysisStatus: "Mock analysis ready (Demo — Gemini not connected)",
      confidenceLevel: "94% (Mock estimate)",
      summary:
        "Mock AI summary: Disk utilization on Inventory Database reached 97.2% due to accumulated unrotated diagnostic logs, causing database write pressure. Under P2 policy, controlled log cleanup awaits human approval.",
      classification: "Storage capacity: critically low disk space (low_disk)",
      priorityRecommendation: "P2 High. Critical storage pressure on Inventory Database requires human approval.",
      probableRootCause:
        "Accumulated diagnostic and query trace logs consumed free volume capacity on the Inventory Database host.",
      supportingEvidence: [
        "Disk utilization 97.2% on Inventory Database primary volume (simulated metric)",
        "Critically low available storage remaining (6.4 GB free) (simulated metric)",
        "Database write pressure and elevated flush latency (simulated log)",
      ],
      runbookCategoryId: 15,
      riskAssessment:
        "Medium. Storage operations on Inventory Database affect a stateful data service and require human approval.",
      suggestedNextAction: "Perform controlled log cleanup in the simulated environment.",
    },
    steps: [
      [0, "System", "Incident INC-2402 detected from Inventory Database storage monitor"],
      [3, "AI", "Mock AI analysis identified 97.2% disk utilization and write pressure"],
      [5, "AI", "Scenario matched: low_disk (UIR-01 Category 15)"],
      [7, "AI", "Approval requested under P2 policy (APR-0302)"],
    ],
  }),
  createIncident({
    id: "INC-2403",
    scenarioKey: "service_unavailable",
    title: "Service Unavailable",
    description:
      "Authentication Service is failing health checks and reporting elevated connection errors, leaving the authentication endpoint unavailable.",
    businessImpact: "Users cannot sign in or refresh session tokens while Authentication Service remains unavailable.",
    category: "Service Outage",
    priority: "P1",
    service: "Authentication Service",
    status: "Investigating",
    detectedAt: "2026-12-04T08:40:00.000Z",
    riskLevel: "High",
    approvalStatus: "Not applicable (P1 human-led policy)",
    executionStatus: "Blocked (no automated execution for P1)",
    verificationStatus: "Pending human verification",
    logs: [
      "08:40:02 auth-svc-01 ERROR health_check=/healthz failed status=503",
      "08:40:28 edge-proxy ERROR upstream Authentication Service connection refused (errors=184/min)",
      "08:41:10 auth-svc-01 CRITICAL worker process unresponsive to readiness probes",
    ],
    aiAnalysis: {
      analysisStatus: "Mock advisory analysis ready (Demo — Gemini not connected)",
      confidenceLevel: "89% (Mock estimate)",
      summary:
        "Mock AI summary: Authentication Service failed consecutive health checks with elevated connection errors. Under P1 policy, remediation is strictly human-led and no automated approval or execution is permitted.",
      classification: "Service outage: service unavailable (service_unavailable)",
      priorityRecommendation: "P1 Critical. Complete Authentication Service outage; immediate human-led response.",
      probableRootCause:
        "Authentication Service process deadlock or dependency socket exhaustion causing readiness probes to fail.",
      supportingEvidence: [
        "Failed health checks on /healthz across Authentication Service instances (simulated probe)",
        "Service unavailable (HTTP 503) at edge ingress (simulated metric)",
        "Elevated connection errors from upstream callers (simulated log)",
      ],
      runbookCategoryId: 16,
      riskAssessment:
        "High. P1 critical outage; autonomous execution and auto-approval are disabled by policy. Engineer leads all actions.",
      suggestedNextAction: "Restart the managed service in the simulated environment (human-led decision only).",
    },
    steps: [
      [0, "System", "Incident INC-2403 detected from Authentication Service health-check failure"],
      [1, "AI", "Mock AI triage flagged P1 critical outage and elevated connection errors"],
      [2, "AI", "Scenario matched: service_unavailable (UIR-01 Category 16)"],
      [3, "Human", "On-call engineer investigating under strict P1 human-led policy"],
    ],
  }),
  createIncident({
    id: "INC-2404",
    scenarioKey: "high_memory",
    title: "High Memory Utilization",
    description:
      "Application Server reached 94.5% memory utilization with increasing memory pressure and degraded response times before simulated mitigation resolved the issue.",
    businessImpact: "Application Server response times slowed during peak memory pressure and returned to baseline after verification.",
    category: "Capacity",
    priority: "P3",
    service: "Application Server",
    status: "Resolved",
    detectedAt: "2026-12-04T06:15:00.000Z",
    riskLevel: "Low",
    approvalStatus: "Approved in mock UI (APR-0303)",
    executionStatus: "Completed in simulated environment",
    verificationStatus: "Passed (simulated recovery check)",
    logs: [
      "06:15:11 app-srv-01 WARN memory_utilization=94.5% heap pressure elevated",
      "06:17:04 app-srv-01 WARN gc_pause_ms=640 degraded response time observed",
      "06:26:30 simulator INFO controlled workload mitigation completed (mock)",
      "06:28:00 verifier INFO memory_utilization=62.4% response_time=68ms (simulated pass)",
    ],
    aiAnalysis: {
      analysisStatus: "Mock analysis ready (Demo — Gemini not connected)",
      confidenceLevel: "92% (Mock estimate)",
      summary:
        "Mock AI summary: Application Server memory utilization peaked at 94.5% with degraded response time. Following simulated human approval (APR-0303) and controlled workload mitigation, simulated verification confirmed recovery.",
      classification: "Memory capacity: high memory utilization (high_memory)",
      priorityRecommendation: "P3 Medium. Memory pressure degraded response times; human approval required before action.",
      probableRootCause:
        "Cached session and batch buffers retained in Application Server heap memory under sustained test load.",
      supportingEvidence: [
        "Memory utilization peaked at 94.5% prior to mitigation (simulated metric)",
        "Increased memory pressure and GC pause duration (simulated log)",
        "Degraded response time recovered to 68 ms after simulated verification (simulated metric)",
      ],
      runbookCategoryId: 8,
      riskAssessment:
        "Low. Controlled workload mitigation is reversible and passed post-action verification in the mock environment.",
      suggestedNextAction: "Mitigate the test workload using a predefined controlled action.",
    },
    steps: [
      [0, "System", "Incident INC-2404 detected from Application Server memory monitor"],
      [2, "AI", "Mock AI analysis correlated 94.5% memory utilization with response slowdown"],
      [5, "AI", "Scenario matched: high_memory (UIR-01 Category 8); approval requested (APR-0303)"],
      [9, "Human", "Approved controlled workload mitigation in mock UI (APR-0303)"],
      [13, "System", "Simulated remediation and recovery verification passed; incident resolved"],
    ],
  }),
  createIncident({
    id: "INC-2405",
    scenarioKey: "api_latency",
    title: "API Latency Spike",
    description:
      "Payment API is experiencing an API latency spike with 2.8 seconds average response latency, elevated p95 latency, and an increasing request queue.",
    businessImpact: "API consumers experience slow responses and queued payment calls while triage begins.",
    category: "Performance",
    priority: "P3",
    service: "Payment API",
    status: "Detected",
    detectedAt: "2026-12-04T08:55:00.000Z",
    riskLevel: "Medium",
    approvalStatus: "Not requested yet (awaiting triage)",
    executionStatus: "Not started",
    verificationStatus: "Pending",
    logs: [
      "08:55:03 payment-api-gw WARN avg_response_latency=2.8s threshold=0.5s",
      "08:55:29 payment-api-gw WARN p95_latency=4.4s request_queue_depth=190",
    ],
    aiAnalysis: {
      analysisStatus: "Mock initial triage summary (Demo — Gemini not connected)",
      confidenceLevel: "84% (Mock estimate)",
      summary:
        "Mock AI summary: Newly detected API latency spike on Payment API with average latency at 2.8 seconds, elevated p95 latency, and growing request queue depth. Initial triage is underway before any approval request is raised.",
      classification: "API performance: latency spike (api_latency)",
      priorityRecommendation: "P3 Medium. Latency degradation on Payment API without full service outage.",
      probableRootCause:
        "Increased upstream request queue depth and downstream dependency wait time inflating Payment API response latency.",
      supportingEvidence: [
        "Average response latency 2.8 seconds against 0.5s baseline (simulated metric)",
        "Elevated p95 latency at 4.4 seconds (simulated metric)",
        "Increased request queue depth of 190 pending requests (simulated log)",
      ],
      runbookCategoryId: 10,
      riskAssessment:
        "Medium. Applying a simulated traffic mitigation action changes request routing and will require P3 approval if proposed.",
      suggestedNextAction: "Apply a predefined simulated traffic mitigation action.",
    },
    steps: [[0, "System", "Incident INC-2405 newly detected from Payment API latency threshold alert"]],
  }),
];

export const INITIAL_APPROVALS: ApprovalRequest[] = [
  {
    id: "APR-0301",
    incidentId: "INC-2401",
    scenarioKey: "high_cpu",
    priority: "P2",
    proposedAction: "Mitigate the test workload using a predefined controlled action.",
    riskLevel: "Medium",
    reason: "P2 High incident requires human approval before modifying active Payment API workload handling.",
    requestedAt: "2026-12-04T08:16:00.000Z",
    status: "pending",
  },
  {
    id: "APR-0302",
    incidentId: "INC-2402",
    scenarioKey: "low_disk",
    priority: "P2",
    proposedAction: "Perform controlled log cleanup in the simulated environment.",
    riskLevel: "Medium",
    reason: "P2 High incident requires human approval before reclaiming log storage on Inventory Database.",
    requestedAt: "2026-12-04T07:42:00.000Z",
    status: "pending",
  },
  {
    id: "APR-0303",
    incidentId: "INC-2404",
    scenarioKey: "high_memory",
    priority: "P3",
    proposedAction: "Mitigate the test workload using a predefined controlled action.",
    riskLevel: "Low",
    reason: "P3 Medium incident required human approval in mock workflow prior to simulated workload mitigation.",
    requestedAt: "2026-12-04T06:20:00.000Z",
    decidedAt: "2026-12-04T06:24:00.000Z",
    status: "approved",
    executionResult:
      "Simulated controlled workload mitigation completed and recovery check passed (mock UI state only; no real host or backend action occurred).",
  },
];

export const SERVICE_HEALTH: ServiceHealth[] = [
  { name: "Payment API", state: "degraded", uptime: "99.64%", latencyMs: 2800 },
  { name: "Inventory Database", state: "degraded", uptime: "99.78%", latencyMs: 185 },
  { name: "Authentication Service", state: "outage", uptime: "99.12%", latencyMs: 5000 },
  { name: "Application Server", state: "operational", uptime: "99.94%", latencyMs: 68 },
];

export const AGENT_ACTIVITY: AgentActivityEntry[] = [
  { id: "act-1", time: "2026-12-04T08:55:00.000Z", kind: "detection", message: "Detected API latency spike (2.8s avg) on Payment API (INC-2405)" },
  { id: "act-2", time: "2026-12-04T08:42:00.000Z", kind: "analysis", message: "Investigating Authentication Service outage under P1 human-led policy (INC-2403)" },
  { id: "act-3", time: "2026-12-04T08:40:00.000Z", kind: "detection", message: "Flagged Authentication Service health-check failures as P1 Critical (INC-2403)" },
  { id: "act-4", time: "2026-12-04T08:16:00.000Z", kind: "approval", message: "Requested human approval for Payment API workload mitigation (APR-0301 / INC-2401)" },
  { id: "act-5", time: "2026-12-04T08:10:00.000Z", kind: "detection", message: "Detected high CPU utilization (96.8%) on Payment API (INC-2401)" },
  { id: "act-6", time: "2026-12-04T07:42:00.000Z", kind: "approval", message: "Requested human approval for Inventory Database log cleanup (APR-0302 / INC-2402)" },
  { id: "act-7", time: "2026-12-04T06:28:00.000Z", kind: "execution", message: "Completed simulated workload mitigation and verification on Application Server (INC-2404)" },
  { id: "act-8", time: "2026-12-04T06:20:00.000Z", kind: "recommendation", message: "Matched high_memory scenario to UIR-01 category 08 for Application Server (INC-2404)" },
];

export const PRIORITY_POLICY: PriorityPolicyRule[] = [
  { priority: "P1", rule: "Human handles remediation. No autonomous execution.", mode: "Human-led" },
  { priority: "P2", rule: "Human approval required.", mode: "Approval required" },
  { priority: "P3", rule: "Human approval required.", mode: "Approval required" },
  { priority: "P4", rule: "Approved low-risk actions execute automatically.", mode: "Auto-execute if low risk" },
];

export const RUNBOOK_ID = "UIR-01";

export const RUNBOOK_TITLE = "Unified Intelligent IT Incident Detection and Resolution";

export const RUNBOOK_DESCRIPTION =
  "One centralised intelligent runbook containing 18 problem-specific troubleshooting categories and 10 capabilities of one central AI agent, mapped to 5 executable MVP incident scenarios.";

export const RUNBOOK_CATEGORIES: RunbookCategory[] = [
  {
    id: 1,
    name: "Incident Overload",
    description: "Large volumes of alerts arrive at once and hide the incidents that matter.",
    detectionMethod: "Alert rate exceeds five times the seven-day baseline within a ten-minute window.",
    investigationProcedure: "Group alerts by service and fingerprint, then rank groups by customer impact.",
    aiCapability: "Duplicate Incident Detection",
    priorityConsiderations: "Protect P1 and P2 signals first. Suppress duplicate P4 noise only after grouping.",
    approvalRequirements: "Suppressing alert rules for P2 or P3 requires approval. Grouping does not.",
    verificationSteps: ["Alert volume returns below baseline for 30 minutes", "No P1 or P2 signal was suppressed"],
  },
  {
    id: 2,
    name: "Incomplete Information",
    description: "Incoming tickets lack the logs, metrics or context needed for triage.",
    detectionMethod: "Required fields such as service, timestamp or affected user count are missing.",
    investigationProcedure: "Pull logs and metrics for the affected service over the detection window and attach them.",
    aiCapability: "Automatic Incident Enrichment",
    priorityConsiderations: "Missing data on a P1 is escalated to a human immediately, without waiting for enrichment.",
    approvalRequirements: "None for read-only enrichment.",
    verificationSteps: ["All required fields are populated", "Enrichment is attached to the incident timeline"],
  },
  {
    id: 3,
    name: "Manual Ticket Creation",
    description: "Engineers create tickets by hand from alerts, which delays triage.",
    detectionMethod: "An alert reaches a critical threshold without a linked incident record.",
    investigationProcedure: "Create the incident record from the alert payload and link related signals.",
    aiCapability: "Automatic Ticket Updates and Recurring Incident Detection",
    priorityConsiderations: "Record creation is never delayed for P1 or P2 incidents.",
    approvalRequirements: "None. Record creation is not an infrastructure change.",
    verificationSteps: ["Incident record exists with the alert payload", "Related signals are linked"],
  },
  {
    id: 4,
    name: "Incorrect Classification",
    description: "Incidents are placed in the wrong category, sending them to the wrong team.",
    detectionMethod: "Human reclassification rate above 10% in a week, or conflicting category signals.",
    investigationProcedure: "Compare symptoms against category definitions and past resolutions, then propose a category.",
    aiCapability: "AI Incident Classification",
    priorityConsiderations: "Reclassification must never downgrade a P1 incident.",
    approvalRequirements: "Reclassification is recorded automatically and does not trigger execution.",
    verificationSteps: ["Category accepted by the assigned team", "Routing is updated in the timeline"],
  },
  {
    id: 5,
    name: "Severity and Urgency",
    description: "Priority does not reflect customer impact or business urgency.",
    detectionMethod: "Priority conflicts with measured impact such as error rate or affected users.",
    investigationProcedure: "Assess blast radius, affected revenue flows and time to SLA breach.",
    aiCapability: "Severity and Priority Assessment",
    priorityConsiderations: "Use the P1 to P4 policy. Upgrades take effect immediately. Downgrades need a recorded reason.",
    approvalRequirements: "Downgrading a P1 or P2 incident requires human approval.",
    verificationSteps: ["Priority matches measured impact", "Priority change is recorded with a reason"],
  },
  {
    id: 6,
    name: "Assignment and Impact",
    description: "Incidents are routed without considering the service owner or customer impact.",
    detectionMethod: "Incident unassigned for more than ten minutes, or assigned to a team that does not own the service.",
    investigationProcedure: "Map the affected service to its owning team and estimate affected users.",
    aiCapability: "AI Incident Classification",
    priorityConsiderations: "P1 incidents page the owning on-call immediately.",
    approvalRequirements: "None. Assignment is not an infrastructure change.",
    verificationSteps: ["Owning team has acknowledged", "Impact estimate is recorded"],
  },
  {
    id: 7,
    name: "Context and History",
    description: "Engineers lack prior incidents and changes that relate to the current failure.",
    detectionMethod: "The incident references a service with changes or incidents in the last 14 days.",
    investigationProcedure: "Retrieve recent deployments, configuration changes and closed incidents for the same service.",
    aiCapability: "Automatic Incident Enrichment",
    priorityConsiderations: "Context lookup must not delay the P1 handoff.",
    approvalRequirements: "None. Lookup is read-only.",
    verificationSteps: ["Related changes are linked to the incident", "Relevant prior incident is referenced"],
  },
  {
    id: 8,
    name: "Root Cause Investigation",
    description: "The underlying cause of a failure is unknown or only partly understood.",
    detectionMethod: "Symptoms persist after first mitigation, or recur within seven days.",
    investigationProcedure: "Build a hypothesis list, rank it by evidence and test the top hypothesis with read-only checks.",
    aiCapability: "AI Diagnosis and Log Analysis",
    priorityConsiderations: "P1 investigations are human-led. The AI supplies ranked hypotheses only.",
    approvalRequirements: "Any change proposed by a hypothesis follows the priority approval policy.",
    verificationSteps: ["Root cause is confirmed by evidence", "No recurrence for seven days"],
    mappedScenarios: ["high_memory"],
  },
  {
    id: 9,
    name: "Log Analysis",
    description: "Relevant errors are buried in high-volume logs.",
    detectionMethod: "Error rate change above threshold with no matching alert rule.",
    investigationProcedure: "Cluster error signatures and correlate them by time with deployments and infrastructure events.",
    aiCapability: "AI Diagnosis and Log Analysis",
    priorityConsiderations: "Log access for P1 incidents follows least-privilege rules.",
    approvalRequirements: "None for read-only analysis.",
    verificationSteps: ["Top error signature is linked to a root cause hypothesis"],
  },
  {
    id: 10,
    name: "Infrastructure Investigation",
    description: "Hardware, network or platform components are suspected.",
    detectionMethod: "Device health events, packet loss or flapping interfaces.",
    investigationProcedure: "Check device health, interface counters and recent maintenance windows.",
    aiCapability: "AI Diagnosis and Log Analysis",
    priorityConsiderations: "Network changes on P3 or lower can be scheduled.",
    approvalRequirements: "Drain or failover actions require approval.",
    verificationSteps: ["Interface is stable for 30 minutes", "Affected devices report healthy"],
    mappedScenarios: ["api_latency"],
  },
  {
    id: 11,
    name: "Runbook Discovery",
    description: "The correct runbook is hard to find, or does not exist for a new problem.",
    detectionMethod: "No runbook matches with confidence above the threshold.",
    investigationProcedure: "Search runbook categories by symptoms and by similar past incidents.",
    aiCapability: "Intelligent Runbook Matching",
    priorityConsiderations: "Unmatched P1 incidents are escalated to a human.",
    approvalRequirements: "Adding a new runbook step requires review.",
    verificationSteps: ["Match confidence is recorded", "New pattern is proposed for review"],
  },
  {
    id: 12,
    name: "Incorrect Runbook Selection",
    description: "A runbook that does not fit the incident is applied.",
    detectionMethod: "Verification fails after a runbook step, or an engineer overrides the runbook.",
    investigationProcedure: "Compare runbook preconditions with current evidence and reselect.",
    aiCapability: "Intelligent Runbook Matching",
    priorityConsiderations: "Stop automated steps immediately on a mismatch.",
    approvalRequirements: "Any reselection that changes production needs approval.",
    verificationSteps: ["Preconditions are checked before each step"],
  },
  {
    id: 13,
    name: "Knowledge Dependency",
    description: "Resolution depends on one person's knowledge.",
    detectionMethod: "The same engineer resolves repeated incidents, or the runbook lacks steps.",
    investigationProcedure: "Capture resolution steps from the timeline and identify undocumented actions.",
    aiCapability: "Automatic Ticket Updates and Recurring Incident Detection",
    priorityConsiderations: "Knowledge capture happens after P1 closure, not during the incident.",
    approvalRequirements: "Publishing runbook content requires review.",
    verificationSteps: ["Runbook is updated with reviewed steps"],
  },
  {
    id: 14,
    name: "Manual Repetitive Resolution",
    description: "The same fix is applied by hand again and again.",
    detectionMethod: "The same runbook step is executed three or more times in 30 days.",
    investigationProcedure: "Confirm the step is safe, reversible and fully verified before automating it.",
    aiCapability: "Automated Remediation",
    priorityConsiderations: "Autonomous execution applies only to low-risk P4 actions. P2 and P3 still need approval.",
    approvalRequirements: "Human approval for P2 and P3. Low-risk P4 actions execute automatically.",
    verificationSteps: ["Post-action health check passes", "Rollback is available"],
    mappedScenarios: ["high_cpu"],
  },
  {
    id: 15,
    name: "Unsafe Execution",
    description: "A remediation step could cause wider damage if run incorrectly.",
    detectionMethod: "The proposed action touches production traffic, data or access controls.",
    investigationProcedure: "Assess blast radius, rollback path and change window.",
    aiCapability: "Risk Assessment and Human Approval",
    priorityConsiderations: "P1 is human-only. No autonomous execution.",
    approvalRequirements: "Blocked until a human approves. Rejections are logged.",
    verificationSteps: ["Rollback is tested in a dry run", "Approval is recorded before execution"],
    mappedScenarios: ["low_disk"],
  },
  {
    id: 16,
    name: "Verification and Escalation",
    description: "Recovery is claimed without proof, or the incident stalls.",
    detectionMethod: "Health checks still fail after remediation, or no progress for 30 minutes.",
    investigationProcedure: "Run recovery checks on the affected service and escalate to the owning on-call if they fail.",
    aiCapability: "Recovery Verification and Escalation",
    priorityConsiderations: "P1 escalates immediately to the incident commander.",
    approvalRequirements: "Escalation needs no approval. Closure requires verification.",
    verificationSteps: ["Health checks pass for 15 minutes", "Customer-facing error rate is at baseline"],
    mappedScenarios: ["service_unavailable"],
  },
  {
    id: 17,
    name: "Ticket Documentation",
    description: "Incident records lack a clear summary of actions and outcomes.",
    detectionMethod: "Incident closed without a resolution summary, or with missing timeline entries.",
    investigationProcedure: "Assemble the timeline, actions and approvals into a summary.",
    aiCapability: "Automatic Ticket Updates and Recurring Incident Detection",
    priorityConsiderations: "Document P1 incidents within 24 hours of closure.",
    approvalRequirements: "None.",
    verificationSteps: ["Summary includes cause, actions, approvals and results"],
  },
  {
    id: 18,
    name: "Monitoring and Recurring Incidents",
    description: "Incidents repeat, or monitoring fails to detect the issue early.",
    detectionMethod: "Three or more incidents with a similar signature within 30 days.",
    investigationProcedure: "Group recurring signatures and propose monitoring or capacity changes.",
    aiCapability: "Automatic Ticket Updates and Recurring Incident Detection",
    priorityConsiderations: "A recurring P1 triggers a problem review.",
    approvalRequirements: "Monitoring rule changes require review.",
    verificationSteps: ["Recurrence signature is tracked", "Alert covers the failure mode"],
  },
];

export const AI_CAPABILITIES: AiCapability[] = [
  { id: 1, name: "Duplicate Incident Detection", description: "Groups alerts that describe the same failure so engineers see one incident." },
  { id: 2, name: "Automatic Incident Enrichment", description: "Attaches logs, metrics, recent changes and related history to each incident." },
  { id: 3, name: "AI Incident Classification", description: "Proposes a category and owning team from symptoms and past resolutions." },
  { id: 4, name: "Severity and Priority Assessment", description: "Recommends a priority from measured customer and business impact." },
  { id: 5, name: "AI Diagnosis and Log Analysis", description: "Ranks root-cause hypotheses from correlated logs and metrics." },
  { id: 6, name: "Intelligent Runbook Matching", description: "Selects the runbook category that fits the evidence and reports confidence." },
  { id: 7, name: "Automated Remediation", description: "Executes approved low-risk steps and verifies each one before continuing." },
  { id: 8, name: "Risk Assessment and Human Approval", description: "Rates the risk of each proposed action and blocks it until a human approves." },
  { id: 9, name: "Recovery Verification and Escalation", description: "Checks that service has recovered and escalates when it has not." },
  { id: 10, name: "Automatic Ticket Updates and Recurring Incident Detection", description: "Writes timeline updates and flags incidents that keep recurring." },
];

export function getRunbookCategory(id: number) {
  return RUNBOOK_CATEGORIES.find((category) => category.id === id);
}

export function getExecutableScenario(scenarioKey: ExecutableScenarioDefinition["scenarioKey"]) {
  return EXECUTABLE_MVP_SCENARIOS.find((scenario) => scenario.scenarioKey === scenarioKey);
}
