import { NextResponse } from "next/server";
import {
  buildPriorityPolicySummary,
  CANONICAL_MVP_RUNBOOKS,
  CANONICAL_RUNBOOK_CODES,
  formatApprovalPolicyLabel,
  mapRiskLevelToBadge,
  type BackendApprovalPolicy,
  type BackendRiskLevel,
  type ExecutableMvpRunbook,
  type RunbookAllowlistedAction,
  type RunbookVerificationStep,
} from "@/lib/runbooks-data";
import type { ServiceName } from "@/types";
import type { SimActionId, SimRunbookId } from "@/types/simulation";

type SupabaseRunbookRow = {
  code?: unknown;
  name?: unknown;
  description?: unknown;
  incident_type?: unknown;
  matching_conditions?: unknown;
  diagnostic_steps?: unknown;
  allowlisted_actions?: unknown;
  risk_level?: unknown;
  approval_policy?: unknown;
  auto_executable?: unknown;
  rollback_steps?: unknown;
  verification_steps?: unknown;
  is_active?: unknown;
  version?: unknown;
};

type SupabaseServiceRow = {
  slug?: unknown;
  name?: unknown;
};

function asStringArray(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback;
  const cleaned = value
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim());
  return cleaned.length > 0 ? cleaned : fallback;
}

function asAllowlistedActions(
  value: unknown,
  fallback: RunbookAllowlistedAction[],
): RunbookAllowlistedAction[] {
  if (!Array.isArray(value) || value.length === 0) return fallback;
  const parsed: RunbookAllowlistedAction[] = [];

  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const rawKey = typeof obj.action_key === "string" ? obj.action_key.trim() : "";
    if (!rawKey) continue;

    const rawParams = obj.allowed_parameters;
    const allowedParameters: Record<string, string[]> = {};
    if (rawParams && typeof rawParams === "object" && !Array.isArray(rawParams)) {
      for (const [paramKey, paramVals] of Object.entries(rawParams as Record<string, unknown>)) {
        if (Array.isArray(paramVals)) {
          allowedParameters[paramKey] = paramVals.map((v) => String(v));
        }
      }
    }

    parsed.push({
      actionKey: rawKey as SimActionId,
      summary: typeof obj.summary === "string" && obj.summary.trim() ? obj.summary.trim() : rawKey,
      autoExecutable: obj.auto_executable === true,
      allowedParameters,
    });
  }

  return parsed.length > 0 ? parsed : fallback;
}

function asVerificationSteps(
  value: unknown,
  fallback: RunbookVerificationStep[],
): RunbookVerificationStep[] {
  if (!Array.isArray(value) || value.length === 0) return fallback;
  const parsed: RunbookVerificationStep[] = [];

  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const metric = typeof obj.metric === "string" ? obj.metric : "";
    const operator = typeof obj.operator === "string" ? obj.operator : "";
    const label = typeof obj.label === "string" ? obj.label : "";
    const threshold = obj.threshold;
    if (
      metric &&
      operator &&
      label &&
      (typeof threshold === "string" || typeof threshold === "number" || typeof threshold === "boolean")
    ) {
      parsed.push({ metric, operator, threshold, label });
    }
  }

  return parsed.length > 0 ? parsed : fallback;
}

function normalizeRiskLevel(value: unknown, fallback: BackendRiskLevel): BackendRiskLevel {
  if (value === "low" || value === "medium" || value === "high" || value === "critical") {
    return value;
  }
  return fallback;
}

function normalizeApprovalPolicy(
  value: unknown,
  fallback: BackendApprovalPolicy,
): BackendApprovalPolicy {
  if (value === "human_led_only" || value === "approval_required" || value === "auto_if_low_risk_p4") {
    return value;
  }
  return fallback;
}

export async function GET() {
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY?.trim();

  if (!supabaseUrl || !supabaseSecretKey) {
    return NextResponse.json({
      source: "backend-seed",
      items: CANONICAL_MVP_RUNBOOKS,
      total: CANONICAL_MVP_RUNBOOKS.length,
    });
  }

  try {
    const codeFilter = CANONICAL_RUNBOOK_CODES.join(",");
    const headers = {
      apikey: supabaseSecretKey,
      Authorization: `Bearer ${supabaseSecretKey}`,
      Accept: "application/json",
    };

    const [runbooksResp, servicesResp] = await Promise.all([
      fetch(
        `${supabaseUrl}/rest/v1/runbooks?select=code,name,description,incident_type,matching_conditions,diagnostic_steps,allowlisted_actions,risk_level,approval_policy,auto_executable,rollback_steps,verification_steps,is_active,version&is_active=eq.true&code=in.(${codeFilter})`,
        { headers, cache: "no-store" },
      ),
      fetch(
        `${supabaseUrl}/rest/v1/services?select=slug,name&is_active=eq.true`,
        { headers, cache: "no-store" },
      ),
    ]);

    if (!runbooksResp.ok) {
      return NextResponse.json({
        source: "backend-seed",
        items: CANONICAL_MVP_RUNBOOKS,
        total: CANONICAL_MVP_RUNBOOKS.length,
      });
    }

    const rawRunbooks = (await runbooksResp.json()) as SupabaseRunbookRow[];
    const rawServices = servicesResp.ok ? ((await servicesResp.json()) as SupabaseServiceRow[]) : [];

    const serviceNameBySlug = new Map<string, string>();
    for (const svc of rawServices) {
      if (typeof svc.slug === "string" && typeof svc.name === "string") {
        serviceNameBySlug.set(svc.slug, svc.name);
      }
    }

    const rowByCode = new Map<SimRunbookId, SupabaseRunbookRow>();
    for (const row of rawRunbooks) {
      if (typeof row.code === "string" && CANONICAL_RUNBOOK_CODES.includes(row.code as SimRunbookId)) {
        rowByCode.set(row.code as SimRunbookId, row);
      }
    }

    if (rowByCode.size === 0) {
      return NextResponse.json({
        source: "backend-seed",
        items: CANONICAL_MVP_RUNBOOKS,
        total: CANONICAL_MVP_RUNBOOKS.length,
      });
    }

    let matchedSupabaseCount = 0;
    const merged: ExecutableMvpRunbook[] = CANONICAL_MVP_RUNBOOKS.map((canonical) => {
      const row = rowByCode.get(canonical.code);
      if (!row) return canonical;
      matchedSupabaseCount += 1;

      const matching =
        row.matching_conditions && typeof row.matching_conditions === "object"
          ? (row.matching_conditions as Record<string, unknown>)
          : {};
      const serviceSlug =
        typeof matching.service_slug === "string" && matching.service_slug.trim()
          ? matching.service_slug.trim()
          : canonical.serviceSlug;
      const serviceName =
        (serviceNameBySlug.get(serviceSlug) as ServiceName | undefined) ??
        (typeof matching.service_name === "string" && matching.service_name.trim()
          ? (matching.service_name.trim() as ServiceName)
          : canonical.serviceName);

      const riskLevel = normalizeRiskLevel(row.risk_level, canonical.riskLevel);
      const approvalPolicy = normalizeApprovalPolicy(row.approval_policy, canonical.approvalPolicy);
      const autoExecutable =
        typeof row.auto_executable === "boolean" ? row.auto_executable : canonical.autoExecutable;
      const allowlistedActions = asAllowlistedActions(
        row.allowlisted_actions,
        canonical.allowlistedActions,
      );
      const allowedActionKey = allowlistedActions[0]?.actionKey ?? canonical.allowedActionKey;

      return {
        code: canonical.code,
        scenarioKey: canonical.scenarioKey,
        scenarioTitle: canonical.scenarioTitle,
        name: typeof row.name === "string" && row.name.trim() ? row.name.trim() : canonical.name,
        description:
          typeof row.description === "string" && row.description.trim()
            ? row.description.trim()
            : canonical.description,
        serviceName,
        serviceSlug,
        uir01CategoryId: canonical.uir01CategoryId,
        riskLevel,
        riskBadge: mapRiskLevelToBadge(riskLevel),
        approvalPolicy,
        approvalRequirementLabel: formatApprovalPolicyLabel(approvalPolicy, autoExecutable),
        priorityPolicySummary: buildPriorityPolicySummary(approvalPolicy, allowedActionKey),
        autoExecutable,
        allowedActionKey,
        allowlistedActions,
        diagnosticSteps: asStringArray(row.diagnostic_steps, canonical.diagnosticSteps),
        rollbackSteps: asStringArray(row.rollback_steps, canonical.rollbackSteps),
        verificationSteps: asVerificationSteps(row.verification_steps, canonical.verificationSteps),
        version: typeof row.version === "number" && row.version >= 1 ? row.version : canonical.version,
        dataSource: "supabase",
      };
    });

    return NextResponse.json({
      source: matchedSupabaseCount === CANONICAL_MVP_RUNBOOKS.length ? "supabase" : "hybrid",
      items: merged,
      total: merged.length,
    });
  } catch {
    return NextResponse.json({
      source: "backend-seed",
      items: CANONICAL_MVP_RUNBOOKS,
      total: CANONICAL_MVP_RUNBOOKS.length,
    });
  }
}
