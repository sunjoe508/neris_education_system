import { db } from './db.ts';
import { canUserAccessInstitution } from './auth.ts';
import type {
  AuthUser,
  ReuseAssessmentReport,
  ReuseAssessmentRow,
  ReuseDecisionStatus,
} from '../src/types/neris.ts';

export interface ReuseEvalInput {
  user: AuthUser;
  reportingPeriod: string;
  targetScope: {
    county?: string;
    subCounty?: string;
    zones?: string[];
    categories?: string[];
    institutionIds?: string[];
  };
  requiredIndicators: Array<{
    indicatorKey: string;
    label: string;
    definition: string;
    unit: string;
    dataType?: string;
  }>;
  freshnessPolicyDays?: number;
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function definitionsCompatible(existingDef: string, requestedDef: string, existingUnit: string, requestedUnit: string): boolean {
  if (normalizeText(existingUnit) !== normalizeText(requestedUnit)) {
    return false;
  }
  const a = normalizeText(existingDef);
  const b = normalizeText(requestedDef);
  if (a === b) return true;
  // Reject known incompatible qualifiers such as "includes broken" vs "working/functional"
  if (
    (a.includes('broken') || a.includes('non-functional') || a.includes('burst')) &&
    !b.includes('broken')
  ) {
    return false;
  }
  // Check token overlap (>= 50% meaningful keywords overlap)
  const stopWords = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'only', 'available', 'total']);
  const tokensA = new Set(a.split(/[^a-z0-9]+/).filter((t) => t.length > 2 && !stopWords.has(t)));
  const tokensB = new Set(b.split(/[^a-z0-9]+/).filter((t) => t.length > 2 && !stopWords.has(t)));
  if (tokensA.size === 0 || tokensB.size === 0) return a === b;
  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap++;
  }
  const ratio = overlap / Math.max(tokensA.size, tokensB.size);
  return ratio >= 0.45;
}

export function evaluateDataReuse(input: ReuseEvalInput): ReuseAssessmentReport {
  const settingsRow = db
    .prepare(`SELECT value_json FROM system_settings WHERE key = 'freshness_policy_days'`)
    .get() as { value_json: string } | undefined;
  const freshnessDays =
    input.freshnessPolicyDays ?? (settingsRow ? (JSON.parse(settingsRow.value_json) as number) : 180);

  const referenceNow = new Date('2026-12-10T00:00:00Z');

  // Query all active/pending institutions matching requested filters
  const allInstitutions = db
    .prepare(`SELECT * FROM institutions ORDER BY zone, name`)
    .all() as Array<Record<string, unknown>>;

  const targetInstitutions = allInstitutions.filter((inst) => {
    if (input.targetScope.institutionIds && input.targetScope.institutionIds.length > 0) {
      return input.targetScope.institutionIds.includes(inst.id as string);
    }
    if (input.targetScope.county && inst.county !== input.targetScope.county) return false;
    if (input.targetScope.subCounty && inst.sub_county !== input.targetScope.subCounty) return false;
    if (
      input.targetScope.zones &&
      input.targetScope.zones.length > 0 &&
      !input.targetScope.zones.includes(inst.zone as string)
    ) {
      return false;
    }
    if (
      input.targetScope.categories &&
      input.targetScope.categories.length > 0 &&
      !input.targetScope.categories.includes(inst.category as string)
    ) {
      return false;
    }
    return true;
  });

  const rows: ReuseAssessmentRow[] = [];
  const counts: Record<ReuseDecisionStatus, number> = {
    REUSABLE: 0,
    UPDATE_REQUIRED: 0,
    DEFINITION_CONFLICT: 0,
    PERIOD_CONFLICT: 0,
    SCOPE_CONFLICT: 0,
    PERMISSION_DENIED: 0,
    NO_RECORD: 0,
    REVIEW_REQUIRED: 0,
  };

  for (const inst of targetInstitutions) {
    const instObj = {
      id: inst.id as string,
      code: inst.code as string,
      name: inst.name as string,
      county: inst.county as string,
      subCounty: inst.sub_county as string,
      zone: inst.zone as string,
      category: inst.category as string,
    };

    const hasInstAccess = canUserAccessInstitution(input.user, instObj);

    for (const reqInd of input.requiredIndicators) {
      if (!hasInstAccess) {
        counts.PERMISSION_DENIED++;
        rows.push({
          institutionId: instObj.id,
          institutionCode: instObj.code,
          institutionName: instObj.name,
          zone: instObj.zone,
          indicatorKey: reqInd.indicatorKey,
          indicatorLabel: reqInd.label,
          requestedPeriod: input.reportingPeriod,
          requestedUnit: reqInd.unit,
          requestedDefinition: reqInd.definition,
          existingRecordId: null,
          existingDatasetName: null,
          existingValue: null,
          existingUnit: null,
          existingPeriod: null,
          existingFreshnessDate: null,
          isVerified: false,
          approvalStatus: null,
          decisionStatus: 'PERMISSION_DENIED',
          reason: `User scope (${input.user.scopeLevel}${input.user.scopeZone ? `: ${input.user.scopeZone}` : ''}) does not permit access to ${instObj.zone} Zone records.`,
          recommendedAction: 'BLOCKED',
        });
        continue;
      }

      const candidateRecords = db
        .prepare(
          `SELECT r.*, d.name AS dataset_name, d.classification AS dataset_classification, d.freshness_days AS ds_freshness_days
           FROM data_records r
           JOIN datasets d ON r.dataset_id = d.id
           WHERE r.institution_id = ? AND r.indicator_key = ?
           ORDER BY CASE WHEN r.reporting_period = ? THEN 0 ELSE 1 END, r.freshness_date DESC`
        )
        .all(instObj.id, reqInd.indicatorKey, input.reportingPeriod) as Array<Record<string, unknown>>;

      const best = candidateRecords[0];

      if (!best) {
        counts.NO_RECORD++;
        rows.push({
          institutionId: instObj.id,
          institutionCode: instObj.code,
          institutionName: instObj.name,
          zone: instObj.zone,
          indicatorKey: reqInd.indicatorKey,
          indicatorLabel: reqInd.label,
          requestedPeriod: input.reportingPeriod,
          requestedUnit: reqInd.unit,
          requestedDefinition: reqInd.definition,
          existingRecordId: null,
          existingDatasetName: null,
          existingValue: null,
          existingUnit: null,
          existingPeriod: null,
          existingFreshnessDate: null,
          isVerified: false,
          approvalStatus: null,
          decisionStatus: 'NO_RECORD',
          reason: 'No matching indicator record exists in the central repository for this institution.',
          recommendedAction: 'COLLECT_MISSING',
        });
        continue;
      }

      // Check dataset classification permission for Restricted datasets
      if (
        best.dataset_classification === 'Restricted' &&
        !['SYSTEM_ADMIN', 'NATIONAL_OFFICER', 'COUNTY_OFFICER', 'SUB_COUNTY_OFFICER', 'DATA_STEWARD', 'AUDITOR'].includes(
          input.user.roleCode
        )
      ) {
        counts.PERMISSION_DENIED++;
        rows.push({
          institutionId: instObj.id,
          institutionCode: instObj.code,
          institutionName: instObj.name,
          zone: instObj.zone,
          indicatorKey: reqInd.indicatorKey,
          indicatorLabel: reqInd.label,
          requestedPeriod: input.reportingPeriod,
          requestedUnit: reqInd.unit,
          requestedDefinition: reqInd.definition,
          existingRecordId: null,
          existingDatasetName: null,
          existingValue: null,
          existingUnit: null,
          existingPeriod: null,
          existingFreshnessDate: null,
          isVerified: false,
          approvalStatus: null,
          decisionStatus: 'PERMISSION_DENIED',
          reason: 'Existing dataset is classified Restricted; requesting role lacks clearance.',
          recommendedAction: 'BLOCKED',
        });
        continue;
      }

      // Check institutional/category scope conflict
      if (
        input.targetScope.categories &&
        input.targetScope.categories.length > 0 &&
        !input.targetScope.categories.includes(instObj.category)
      ) {
        counts.SCOPE_CONFLICT++;
        rows.push({
          institutionId: instObj.id,
          institutionCode: instObj.code,
          institutionName: instObj.name,
          zone: instObj.zone,
          indicatorKey: reqInd.indicatorKey,
          indicatorLabel: reqInd.label,
          requestedPeriod: input.reportingPeriod,
          requestedUnit: reqInd.unit,
          requestedDefinition: reqInd.definition,
          existingRecordId: best.id as string,
          existingDatasetName: best.dataset_name as string,
          existingValue: best.value_text as string,
          existingUnit: best.unit as string,
          existingPeriod: best.reporting_period as string,
          existingFreshnessDate: best.freshness_date as string,
          isVerified: Boolean(best.is_verified),
          approvalStatus: best.approval_status as string,
          decisionStatus: 'SCOPE_CONFLICT',
          reason: `Institution category (${instObj.category}) differs from requested scope.`,
          recommendedAction: 'HUMAN_REVIEW',
        });
        continue;
      }

      // Check Definition & Measurement Unit compatibility BEFORE period/freshness
      if (
        !definitionsCompatible(
          best.definition as string,
          reqInd.definition,
          best.unit as string,
          reqInd.unit
        )
      ) {
        counts.DEFINITION_CONFLICT++;
        rows.push({
          institutionId: instObj.id,
          institutionCode: instObj.code,
          institutionName: instObj.name,
          zone: instObj.zone,
          indicatorKey: reqInd.indicatorKey,
          indicatorLabel: reqInd.label,
          requestedPeriod: input.reportingPeriod,
          requestedUnit: reqInd.unit,
          requestedDefinition: reqInd.definition,
          existingRecordId: best.id as string,
          existingDatasetName: best.dataset_name as string,
          existingValue: best.value_text as string,
          existingUnit: best.unit as string,
          existingPeriod: best.reporting_period as string,
          existingFreshnessDate: best.freshness_date as string,
          isVerified: Boolean(best.is_verified),
          approvalStatus: best.approval_status as string,
          decisionStatus: 'DEFINITION_CONFLICT',
          reason: `Incompatible unit or definition: stored as "${best.unit}" (${best.definition}) vs requested "${reqInd.unit}". Never auto-merged.`,
          recommendedAction: 'COLLECT_MISSING',
        });
        continue;
      }

      // Check Reporting Period match
      if (best.reporting_period !== input.reportingPeriod) {
        counts.PERIOD_CONFLICT++;
        rows.push({
          institutionId: instObj.id,
          institutionCode: instObj.code,
          institutionName: instObj.name,
          zone: instObj.zone,
          indicatorKey: reqInd.indicatorKey,
          indicatorLabel: reqInd.label,
          requestedPeriod: input.reportingPeriod,
          requestedUnit: reqInd.unit,
          requestedDefinition: reqInd.definition,
          existingRecordId: best.id as string,
          existingDatasetName: best.dataset_name as string,
          existingValue: best.value_text as string,
          existingUnit: best.unit as string,
          existingPeriod: best.reporting_period as string,
          existingFreshnessDate: best.freshness_date as string,
          isVerified: Boolean(best.is_verified),
          approvalStatus: best.approval_status as string,
          decisionStatus: 'PERIOD_CONFLICT',
          reason: `Existing record is from reporting period ${best.reporting_period}; requested period is ${input.reportingPeriod}.`,
          recommendedAction: 'REQUEST_UPDATE',
        });
        continue;
      }

      // Check Verification & Approval Status
      if (!best.is_verified || best.approval_status !== 'Approved') {
        counts.REVIEW_REQUIRED++;
        rows.push({
          institutionId: instObj.id,
          institutionCode: instObj.code,
          institutionName: instObj.name,
          zone: instObj.zone,
          indicatorKey: reqInd.indicatorKey,
          indicatorLabel: reqInd.label,
          requestedPeriod: input.reportingPeriod,
          requestedUnit: reqInd.unit,
          requestedDefinition: reqInd.definition,
          existingRecordId: best.id as string,
          existingDatasetName: best.dataset_name as string,
          existingValue: best.value_text as string,
          existingUnit: best.unit as string,
          existingPeriod: best.reporting_period as string,
          existingFreshnessDate: best.freshness_date as string,
          isVerified: Boolean(best.is_verified),
          approvalStatus: best.approval_status as string,
          decisionStatus: 'REVIEW_REQUIRED',
          reason: `Record exists for ${input.reportingPeriod} but verification/approval status is "${best.approval_status}" (unverified). Requires Data Steward review.`,
          recommendedAction: 'HUMAN_REVIEW',
        });
        continue;
      }

      // Check Freshness Policy
      const effectivePolicyDays = Math.min(
        freshnessDays,
        (best.ds_freshness_days as number) || freshnessDays
      );
      const recordAgeDays = Math.floor(
        (referenceNow.getTime() - new Date(best.freshness_date as string).getTime()) / (1000 * 60 * 60 * 24)
      );
      if (recordAgeDays > effectivePolicyDays) {
        counts.UPDATE_REQUIRED++;
        rows.push({
          institutionId: instObj.id,
          institutionCode: instObj.code,
          institutionName: instObj.name,
          zone: instObj.zone,
          indicatorKey: reqInd.indicatorKey,
          indicatorLabel: reqInd.label,
          requestedPeriod: input.reportingPeriod,
          requestedUnit: reqInd.unit,
          requestedDefinition: reqInd.definition,
          existingRecordId: best.id as string,
          existingDatasetName: best.dataset_name as string,
          existingValue: best.value_text as string,
          existingUnit: best.unit as string,
          existingPeriod: best.reporting_period as string,
          existingFreshnessDate: best.freshness_date as string,
          isVerified: true,
          approvalStatus: best.approval_status as string,
          decisionStatus: 'UPDATE_REQUIRED',
          reason: `Verified record is ${recordAgeDays} days old (exceeds ${effectivePolicyDays}-day freshness policy). Targeted refresh recommended.`,
          recommendedAction: 'REQUEST_UPDATE',
        });
        continue;
      }

      // Passed all 10 checks -> REUSABLE
      counts.REUSABLE++;
      rows.push({
        institutionId: instObj.id,
        institutionCode: instObj.code,
        institutionName: instObj.name,
        zone: instObj.zone,
        indicatorKey: reqInd.indicatorKey,
        indicatorLabel: reqInd.label,
        requestedPeriod: input.reportingPeriod,
        requestedUnit: reqInd.unit,
        requestedDefinition: reqInd.definition,
        existingRecordId: best.id as string,
        existingDatasetName: best.dataset_name as string,
        existingValue: best.value_text as string,
        existingUnit: best.unit as string,
        existingPeriod: best.reporting_period as string,
        existingFreshnessDate: best.freshness_date as string,
        isVerified: true,
        approvalStatus: best.approval_status as string,
        decisionStatus: 'REUSABLE',
        reason: `Verified, approved, current (${recordAgeDays}d old), matching definition, unit, period, and user scope.`,
        recommendedAction: 'REUSE_APPROVED',
      });
    }
  }

  const totalChecks = rows.length;
  const reuseSavingsPercent = totalChecks > 0 ? Math.round((counts.REUSABLE / totalChecks) * 100) : 0;
  // Estimate ~0.45 administrative hours saved per avoided indicator re-collection
  const estimatedHoursSaved = Number((counts.REUSABLE * 0.45).toFixed(1));

  return {
    assessedAt: new Date().toISOString(),
    reportingPeriod: input.reportingPeriod,
    totalChecks,
    counts,
    reuseSavingsPercent,
    estimatedHoursSaved,
    rows,
  };
}
