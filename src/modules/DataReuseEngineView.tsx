import React, { useEffect, useState } from 'react';
import { Cpu, Play, CheckCircle2, FilePlus2, UserCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { ReuseStatusTag } from '../components/StatusBadge';
import type { AuthUser, ReuseAssessmentReport, ReuseDecisionStatus } from '../types/neris';

const PRESET_SCENARIOS = [
  {
    id: 'ict_readiness_2026',
    title: '2026 Secondary & Junior School ICT Connectivity & Lab Readiness',
    reportingPeriod: '2026',
    zones: ['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga'],
    categories: ['Public Secondary', 'Junior School'],
    indicators: [
      {
        indicatorKey: 'computer_lab_available',
        label: 'Computer Laboratory Available',
        definition: 'Dedicated functional computer laboratory present',
        unit: 'Boolean (Yes/No)',
        dataType: 'boolean',
      },
      {
        indicatorKey: 'functional_computers',
        label: 'Functional Computers Count',
        definition: 'Working desktop and laptop computers for learner instruction',
        unit: 'Units',
        dataType: 'integer',
      },
      {
        indicatorKey: 'internet_connected',
        label: 'Active Internet Connectivity',
        definition: 'Active broadband, fibre, or fixed LTE internet connection',
        unit: 'Boolean (Yes/No)',
        dataType: 'boolean',
      },
      {
        indicatorKey: 'internet_bandwidth_mbps',
        label: 'Internet Bandwidth Speed',
        definition: 'Measured download bandwidth capacity available to school',
        unit: 'Mbps',
        dataType: 'decimal',
      },
    ],
  },
  {
    id: 'enrolment_2026',
    title: '2026 Term 3 Learner Enrolment Verification',
    reportingPeriod: '2026',
    zones: ['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga'],
    categories: ['Public Secondary'],
    indicators: [
      {
        indicatorKey: 'total_enrolment',
        label: 'Total Student Enrolment',
        definition: 'Total active enrolled learners across all grades/forms',
        unit: 'Learners',
        dataType: 'integer',
      },
    ],
  },
];

export function DataReuseEngineView({ user }: { user: AuthUser }) {
  const [selectedPresetId, setSelectedPresetId] = useState(PRESET_SCENARIOS[0].id);
  const [reportingPeriod, setReportingPeriod] = useState('2026');
  const [selectedZones, setSelectedZones] = useState<string[]>(['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga']);
  const [freshnessDays, setFreshnessDays] = useState(180);
  const [statusFilter, setStatusFilter] = useState<'ALL' | ReuseDecisionStatus>('ALL');

  const [report, setReport] = useState<ReuseAssessmentReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const preset = PRESET_SCENARIOS.find((p) => p.id === selectedPresetId) || PRESET_SCENARIOS[0];

  async function runAssessment() {
    setLoading(true);
    setActionMsg(null);
    setError(null);
    try {
      const res = await apiFetch<{ report: ReuseAssessmentReport }>('/api/reuse/assess', {
        method: 'POST',
        body: JSON.stringify({
          reportingPeriod,
          targetScope: {
            county: 'Kirinyaga County',
            subCounty: 'Kirinyaga East',
            zones: selectedZones,
            categories: preset.categories,
          },
          requiredIndicators: preset.indicators,
          freshnessPolicyDays: freshnessDays,
        }),
      });
      setReport(res.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run assessment.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    runAssessment();
  }, [selectedPresetId]);

  function toggleZone(z: string) {
    setSelectedZones((prev) =>
      prev.includes(z) ? prev.filter((item) => item !== z) : [...prev, z]
    );
  }

  async function executeReuseAction(actionType: 'REUSE_APPROVED' | 'COLLECT_TARGETED' | 'SEND_FOR_REVIEW') {
    if (!report) return;
    setActionMsg(null);
    setError(null);

    try {
      if (actionType === 'REUSE_APPROVED') {
        const instIds = Array.from(
          new Set(report.rows.filter((r) => r.decisionStatus === 'REUSABLE').map((r) => r.institutionId))
        );
        const res = await apiFetch<{ message: string }>('/api/reuse/execute-action', {
          method: 'POST',
          body: JSON.stringify({
            actionType,
            requestTitle: preset.title,
            reportingPeriod,
            targetInstitutionIds: instIds,
            missingIndicators: [],
          }),
        });
        setActionMsg(res.message);
      } else if (actionType === 'COLLECT_TARGETED') {
        const targetRows = report.rows.filter((r) =>
          ['NO_RECORD', 'UPDATE_REQUIRED', 'PERIOD_CONFLICT', 'DEFINITION_CONFLICT'].includes(r.decisionStatus)
        );
        const instIds = Array.from(new Set(targetRows.map((r) => r.institutionId)));
        const indMap = new Map<string, { indicatorKey: string; label: string; unit: string; dataType: string }>();
        for (const r of targetRows) {
          const found = preset.indicators.find((i) => i.indicatorKey === r.indicatorKey);
          if (found) indMap.set(found.indicatorKey, found);
        }
        const res = await apiFetch<{ formCode: string; assignedCount: number }>('/api/reuse/execute-action', {
          method: 'POST',
          body: JSON.stringify({
            actionType,
            requestTitle: preset.title,
            reportingPeriod,
            targetInstitutionIds: instIds,
            missingIndicators: Array.from(indMap.values()),
          }),
        });
        setActionMsg(
          `Targeted collection form ${res.formCode} published to ${res.assignedCount} institutions needing updates/missing records. Reusable schools were automatically exempted.`
        );
      } else {
        const reviewIds = Array.from(
          new Set(report.rows.filter((r) => r.decisionStatus === 'REVIEW_REQUIRED').map((r) => r.institutionId))
        );
        const res = await apiFetch<{ message: string }>('/api/reuse/execute-action', {
          method: 'POST',
          body: JSON.stringify({
            actionType,
            requestTitle: preset.title,
            reportingPeriod,
            targetInstitutionIds: reviewIds,
            missingIndicators: [],
          }),
        });
        setActionMsg(res.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    }
  }

  const visibleRows = report
    ? statusFilter === 'ALL'
      ? report.rows
      : report.rows.filter((r) => r.decisionStatus === statusFilter)
    : [];

  const canExecuteActions = user.permissions.includes('requests.create');

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-teal-800">
              <Cpu className="w-4 h-4" />
              <span>Core Innovation · Reuse First. Update Where Necessary. Collect Only What Is Missing.</span>
            </div>
            <h1 className="font-display text-xl font-semibold text-[#0B1F3A] mt-1">
              NERIS Data Reuse Engine &amp; Assessment Report
            </h1>
            <p className="text-xs text-slate-600 mt-1">
              Evaluates 10 governance checks (indicator, institution, reporting period, definition, unit, freshness, verification, approval, access permissions, geographical scope) before issuing any collection form.
            </p>
          </div>
          <button
            type="button"
            onClick={runAssessment}
            disabled={loading || selectedZones.length === 0}
            className="px-4 py-2 bg-[#0B1F3A] hover:bg-[#13315C] disabled:opacity-50 text-white text-xs font-semibold rounded flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{loading ? 'Evaluating Repository...' : 'Run Reuse Assessment'}</span>
          </button>
        </div>

        {/* Assessment Parameters Bar */}
        <div className="mt-4 pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Request Scenario</label>
            <select
              value={selectedPresetId}
              onChange={(e) => setSelectedPresetId(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
            >
              {PRESET_SCENARIOS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Requested Reporting Period</label>
            <select
              value={reportingPeriod}
              onChange={(e) => setReportingPeriod(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
            >
              <option value="2026">2026</option>
              <option value="2025">2025</option>
              <option value="2027">2027</option>
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Freshness Policy Threshold (Days)</label>
            <input
              type="number"
              min={30}
              max={730}
              value={freshnessDays}
              onChange={(e) => setFreshnessDays(Number(e.target.value) || 180)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Target Pilot Zones</label>
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga'].map((z) => {
                const active = selectedZones.includes(z);
                return (
                  <button
                    key={z}
                    type="button"
                    onClick={() => toggleZone(z)}
                    className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                      active
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {z}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">{error}</div>
      )}
      {actionMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-900 font-medium">
          {actionMsg}
        </div>
      )}

      {report && (
        <>
          {/* Summary Impact & 8 Decision Status Counts */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-4 bg-[#0B1F3A] text-white rounded-lg p-5 flex flex-col justify-between">
              <div>
                <div className="text-xs text-teal-300 font-medium">Avoided Duplication Impact</div>
                <div className="mt-2 flex items-baseline gap-3">
                  <span className="font-mono tabular-nums text-3xl font-bold text-white">
                    {report.reuseSavingsPercent}%
                  </span>
                  <span className="text-xs text-slate-300">
                    ({report.counts.REUSABLE} of {report.totalChecks} checks reusable)
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-2">
                  Estimated <span className="font-mono text-white font-semibold">{report.estimatedHoursSaved} hrs</span> of school &amp; officer reporting burden saved. Incompatible units, unverified records, and unauthorised zones are strictly blocked from silent merging.
                </p>
              </div>

              {canExecuteActions && (
                <div className="mt-4 pt-3 border-t border-slate-700 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => executeReuseAction('REUSE_APPROVED')}
                    disabled={report.counts.REUSABLE === 0}
                    className="px-3 py-1.5 bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white text-xs font-medium rounded flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Reuse Approved</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => executeReuseAction('COLLECT_TARGETED')}
                    className="px-3 py-1.5 bg-white text-[#0B1F3A] hover:bg-slate-100 text-xs font-medium rounded flex items-center gap-1.5"
                  >
                    <FilePlus2 className="w-3.5 h-3.5" />
                    <span>Collect Missing / Updates Only</span>
                  </button>
                  {report.counts.REVIEW_REQUIRED > 0 && (
                    <button
                      type="button"
                      onClick={() => executeReuseAction('SEND_FOR_REVIEW')}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium rounded flex items-center gap-1.5"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Send for Human Review</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-display text-xs font-semibold text-slate-800">
                  Decision Status Breakdown (Click status to filter table)
                </h2>
                {statusFilter !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setStatusFilter('ALL')}
                    className="text-xs text-teal-700 hover:underline font-medium"
                  >
                    Show All ({report.totalChecks})
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {(Object.keys(report.counts) as ReuseDecisionStatus[]).map((st) => {
                  const selected = statusFilter === st;
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(selected ? 'ALL' : st)}
                      className={`p-2.5 rounded border text-left transition-colors ${
                        selected
                          ? 'border-teal-700 bg-teal-50/60'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="font-mono tabular-nums text-lg font-semibold text-slate-900">
                        {report.counts[st]}
                      </div>
                      <div className="mt-1">
                        <ReuseStatusTag status={st} />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Visual Comparison Matrix Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Institution-by-Indicator Comparison Matrix ({visibleRows.length} rows)
              </h3>
              <span className="text-xs text-slate-500">
                Human approval required before reusing flagged or stale data
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">Institution &amp; Zone</th>
                    <th className="py-2.5 px-3 font-medium">Requested Indicator</th>
                    <th className="py-2.5 px-3 font-medium">Existing Repository Record</th>
                    <th className="py-2.5 px-3 font-medium">Decision Status</th>
                    <th className="py-2.5 px-3 font-medium">Engine Governance Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleRows.map((row, idx) => (
                    <tr key={`${row.institutionId}-${row.indicatorKey}-${idx}`} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{row.institutionName}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {row.institutionCode} · {row.zone}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{row.indicatorLabel}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          Period {row.requestedPeriod} · Unit: {row.requestedUnit}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        {row.existingValue !== null ? (
                          <div>
                            <div className="font-mono font-medium text-slate-900">
                              {row.existingValue} <span className="text-slate-500">{row.existingUnit}</span>
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Period {row.existingPeriod} · As at {row.existingFreshnessDate} · {row.isVerified ? 'Verified' : 'Unverified'}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">No accessible record</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <ReuseStatusTag status={row.decisionStatus} />
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 max-w-xs">{row.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
