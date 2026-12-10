import React, { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  LineChart,
  Line,
  Legend,
} from 'recharts';
import {
  FilePlus2,
  ArrowRight,
  RefreshCw,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  ClipboardEdit,
  Database,
  Users,
  Settings,
  Lock,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { WorkflowStatusTag } from '../components/StatusBadge';
import type { AuthUser, ModuleKey } from '../types/neris';

interface DashboardData {
  summary: {
    registeredInstitutions: number;
    totalDatasets: number;
    verifiedDatasets: number;
    activeRequests: number;
    completedRequests: number;
    pendingSubmissions: number;
    overdueSubmissions: number;
    completedSubmissions: number;
    dataReuseRate: number;
    estimatedHoursSaved?: number;
    verifiedRecordsCount: number;
    totalRecordsCount: number;
  };
  zoneBreakdown: Array<{
    zone: string;
    institutions: number;
    completed: number;
    pending: number;
    responseRate: number;
    reusableRate: number;
  }>;
  requestsByDepartment?: Array<{ department: string; count: number }>;
  monthlyTrends: Array<{ month: string; reused: number; newlyCollected: number }>;
  freshnessDistribution?: Array<{ bucket: string; count: number }>;
  pendingApprovals: Array<{
    id: string;
    entity_type: string;
    entity_title: string;
    requested_by: string;
    requested_at: string;
  }>;
  recentActivities: Array<{
    id: string;
    userName: string;
    action: string;
    relatedRecord: string;
    description: string;
    createdAt: string;
  }>;
  upcomingDeadlines: Array<{
    id: string;
    form_title: string;
    institution_name: string;
    zone: string;
    due_date: string;
    status: string;
  }>;
  recentRequests: Array<{
    id: string;
    reference_code: string;
    title: string;
    department: string;
    reporting_period: string;
    status: string;
    deadline: string;
  }>;
  adminMetrics?: {
    totalUsers: number;
    activeUsers: number;
    pendingVerificationUsers: number;
    suspendedUsers: number;
    usersByRole: Array<{ roleCode: string; roleName: string; total: number; verified: number }>;
    totalAuditEvents: number;
    totalEmailOutbox: number;
    freshnessPolicyDays: number;
    activePeriods: string[];
  };
  stewardMetrics?: {
    pendingVerificationRecords: Array<{
      id: string;
      indicatorKey: string;
      valueText: string;
      unit: string;
      reportingPeriod: string;
      freshnessDate: string;
      institutionName: string;
      zone: string;
      datasetName: string;
    }>;
    pendingDatasets: Array<{
      id: string;
      code: string;
      name: string;
      domain: string;
      verificationStatus: string;
      reportingPeriod: string;
    }>;
    definitionConflictsCount: number;
    unverifiedRecordsCount: number;
  };
  auditorMetrics?: {
    totalAuditEvents: number;
    actionBreakdown: Array<{ action: string; count: number }>;
    recentAuditDetailed: Array<{
      id: string;
      userName: string;
      userRole: string;
      action: string;
      relatedRecord: string;
      description: string;
      previousValue: unknown;
      newValue: unknown;
      createdAt: string;
    }>;
    recentApprovalDecisions: Array<{
      id: string;
      entityType: string;
      entityTitle: string;
      decision: string;
      reviewerName: string | null;
      reviewedAt: string | null;
      comments: string;
    }>;
  };
  zonalInstitutions?: Array<{
    id: string;
    code: string;
    name: string;
    category: string;
    zone: string;
    status: string;
    headTeacher: string;
    verifiedRecords: number;
    pendingForms: number;
    overdueForms: number;
    returnedForms: number;
    completedForms: number;
  }>;
  schoolWorkspace?: {
    institution: {
      id: string;
      code: string;
      name: string;
      category: string;
      level: string;
      zone: string;
      headTeacher: string;
      status: string;
    } | null;
    assignments: Array<{
      id: string;
      formId: string;
      formCode: string;
      formTitle: string;
      reportingPeriod: string;
      dueDate: string;
      status: string;
      isPartialReuse: boolean;
      missingFieldsCount: number;
      reviewerComments: string | null;
    }>;
    verifiedRecords: Array<{
      id: string;
      indicatorKey: string;
      valueText: string;
      unit: string;
      reportingPeriod: string;
      isVerified: boolean;
      freshnessDate: string;
    }>;
  };
}

interface OverviewDashboardProps {
  user: AuthUser;
  onNavigate: (mod: ModuleKey) => void;
  onStartNewRequest: () => void;
}

interface KpiCard {
  label: string;
  value: string | number;
  sub: string;
  highlight?: boolean;
}

function KpiStrip({ items }: { items: KpiCard[] }) {
  const colsClass =
    items.length === 4 ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-2 lg:grid-cols-5';
  return (
    <div className={`grid grid-cols-1 ${colsClass} gap-4`}>
      {items.map((kpi) => (
        <div
          key={kpi.label}
          className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between"
        >
          <div className="text-xs font-medium text-slate-500">{kpi.label}</div>
          <div
            className={`font-mono tabular-nums text-2xl font-semibold mt-2 ${
              kpi.highlight ? 'text-teal-700' : 'text-[#0B1F3A]'
            }`}
          >
            {kpi.value}
          </div>
          <div className="text-[11px] text-slate-500 mt-1.5">{kpi.sub}</div>
        </div>
      ))}
    </div>
  );
}

function DashboardHeader({
  title,
  subtitle,
  onRefresh,
  actions,
}: {
  title: string;
  subtitle: string;
  onRefresh: () => void;
  actions?: React.ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
      <div>
        <h1 className="font-display text-xl font-semibold text-[#0B1F3A]">{title}</h1>
        <p className="text-xs text-slate-600 mt-1">{subtitle}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
        <button
          type="button"
          onClick={onRefresh}
          className="px-3 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 whitespace-nowrap"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
        {actions}
      </div>
    </div>
  );
}

export function OverviewDashboard({ user, onNavigate, onStartNewRequest }: OverviewDashboardProps) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stewardNotice, setStewardNotice] = useState<string | null>(null);

  function load() {
    setLoading(true);
    apiFetch<DashboardData>('/api/dashboard')
      .then((res) => {
        setData(res);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load dashboard.'))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load();
  }, [user.id]);

  async function handleQuickVerifyRecord(recordId: string) {
    try {
      await apiFetch(`/api/repository/records/${recordId}/verify`, { method: 'POST' });
      setStewardNotice(`Verified repository record ${recordId} for reuse.`);
      load();
    } catch (err) {
      setStewardNotice(err instanceof Error ? err.message : 'Verification failed.');
    }
  }

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="h-16 bg-white border border-slate-200 rounded animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 bg-white border border-rose-200 rounded text-sm text-rose-800">
        {error || 'Dashboard metrics unavailable.'}
      </div>
    );
  }

  // 1. SCHOOL USER DASHBOARD — Focused single-institution reporting workspace (no macro clutter)
  if (user.roleCode === 'SCHOOL_USER') {
    const ws = data.schoolWorkspace;
    const assignments = ws?.assignments || [];
    const returnedForms = assignments.filter((a) => a.status === 'Returned');
    const actionNeeded = assignments.filter((a) =>
      ['Returned', 'Overdue', 'Pending', 'Draft Saved'].includes(a.status)
    );
    const completed = assignments.filter((a) => ['Submitted', 'Approved'].includes(a.status));

    return (
      <div className="space-y-6">
        <DashboardHeader
          title={
            ws?.institution
              ? `${ws.institution.name} — Institution Reporting Workspace`
              : 'School User Reporting Workspace'
          }
          subtitle={`${user.designation} · Code: ${ws?.institution?.code || 'Assigned'} · ${
            ws?.institution?.zone || user.scopeZone || 'Pilot'
          } Zone · Reuse first, update where necessary`}
          onRefresh={load}
          actions={
            <>
              <button
                type="button"
                onClick={() => onNavigate('excel')}
                className="px-3 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 text-slate-700 flex items-center gap-1.5"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-teal-700" />
                <span>Excel Templates</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('school_portal')}
                className="px-4 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded flex items-center gap-2"
              >
                <span>Open Submission Portal</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </>
          }
        />

        {returnedForms.length > 0 && (
          <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-rose-900">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
              <div>
                <div className="font-semibold">
                  {returnedForms.length} Submission Returned for Correction
                </div>
                <div className="mt-0.5 text-rose-800">
                  {returnedForms[0].formTitle}
                  {returnedForms[0].reviewerComments
                    ? ` — Reviewer note: "${returnedForms[0].reviewerComments}"`
                    : ''}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('school_portal')}
              className="px-3 py-1.5 bg-rose-700 hover:bg-rose-800 text-white text-xs font-medium rounded shrink-0"
            >
              Correct &amp; Resubmit
            </button>
          </div>
        )}

        <KpiStrip
          items={[
            { label: 'Assigned Reporting Forms', value: assignments.length, sub: 'Active for your institution' },
            { label: 'Action Required', value: actionNeeded.length, sub: `${returnedForms.length} returned · ${data.summary.overdueSubmissions} overdue`, highlight: actionNeeded.length > 0 },
            { label: 'Submitted / Approved', value: completed.length, sub: 'Completed institutional returns' },
            { label: 'Verified School Records', value: data.summary.verifiedRecordsCount, sub: 'Stored in repository for reuse' },
          ]}
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Assigned Forms &amp; Targeted Updates
                </h2>
                <p className="text-xs text-slate-500">
                  Partial-reuse forms collect only missing or expired fields for your school
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('school_portal')}
                className="text-xs text-teal-700 hover:underline font-medium flex items-center gap-1"
              >
                <span>Open Portal</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            {assignments.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                No reporting forms currently assigned to your institution.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Form</th>
                      <th className="py-2 pr-3 font-medium">Scope</th>
                      <th className="py-2 pr-3 font-medium">Due Date</th>
                      <th className="py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {assignments.map((a) => (
                      <tr key={a.id} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-slate-900">{a.formTitle}</div>
                          <div className="font-mono text-[11px] text-slate-500">{a.formCode} · Period {a.reportingPeriod}</div>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600 whitespace-nowrap">
                          {a.isPartialReuse
                            ? `Targeted (${a.missingFieldsCount || 'missing'} fields)`
                            : 'Full Return'}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-slate-600 whitespace-nowrap">{a.dueDate}</td>
                        <td className="py-2.5">
                          <WorkflowStatusTag status={a.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Verified Institution Repository Baseline
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('institutions')}
                className="text-xs text-teal-700 hover:underline font-medium"
              >
                School Profile
              </button>
            </div>
            {ws?.institution && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded text-xs space-y-1 text-slate-700">
                <div className="font-semibold text-[#0B1F3A]">{ws.institution.name}</div>
                <div>
                  {ws.institution.category} · {ws.institution.level} · Head: {ws.institution.headTeacher}
                </div>
              </div>
            )}
            <div className="divide-y divide-slate-100">
              {(ws?.verifiedRecords || []).map((rec) => (
                <div key={rec.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-mono text-slate-800 truncate">{rec.indicatorKey}</div>
                    <div className="text-[11px] text-slate-500">
                      Period {rec.reportingPeriod} · Fresh {rec.freshnessDate}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono font-semibold text-[#0B1F3A]">
                      {rec.valueText} {rec.unit !== 'Boolean (Yes/No)' ? rec.unit : ''}
                    </div>
                    <div className="text-[10px] text-emerald-700 font-medium">
                      {rec.isVerified ? 'Verified' : 'Pending'}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 2. SYSTEM ADMINISTRATOR DASHBOARD — Platform Governance, User Verification & Policies
  if (user.roleCode === 'SYSTEM_ADMIN' && data.adminMetrics) {
    const adm = data.adminMetrics;
    return (
      <div className="space-y-6">
        <DashboardHeader
          title="System Administration & Governance Console"
          subtitle={`${user.designation} · User account verification, role-permission boundaries, audit oversight, and reuse freshness policy`}
          onRefresh={load}
          actions={
            <>
              <button
                type="button"
                onClick={() => onNavigate('users')}
                className="px-3.5 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 text-slate-800 flex items-center gap-1.5"
              >
                <Users className="w-3.5 h-3.5 text-teal-700" />
                <span>Manage Users</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="px-4 py-2 text-xs font-semibold bg-[#0B1F3A] hover:bg-[#13315C] text-white rounded flex items-center gap-1.5"
              >
                <Settings className="w-3.5 h-3.5" />
                <span>System Policies</span>
              </button>
            </>
          }
        />

        <KpiStrip
          items={[
            { label: 'Registered Accounts', value: adm.totalUsers, sub: `${adm.activeUsers} active · ${adm.suspendedUsers} suspended` },
            { label: 'Pending Email Confirmation', value: adm.pendingVerificationUsers, sub: `${adm.totalEmailOutbox} verification emails logged`, highlight: adm.pendingVerificationUsers > 0 },
            { label: 'Immutable Audit Events', value: adm.totalAuditEvents, sub: 'Security & workflow ledger' },
            { label: 'Freshness Policy Threshold', value: `${adm.freshnessPolicyDays}d`, sub: `Active periods: ${adm.activePeriods.join(', ')}` },
            { label: 'Registered Pilot Schools', value: data.summary.registeredInstitutions, sub: `${data.summary.dataReuseRate}% pilot reuse rate` },
          ]}
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  User Accounts &amp; Email Confirmation by Designation
                </h2>
                <p className="text-xs text-slate-500">
                  Provisioned System Admin vs. email-confirmed self-registered designations
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('users')}
                className="text-xs text-teal-700 hover:underline font-medium flex items-center gap-1"
              >
                <span>Directory</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={adm.usersByRole} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="roleName" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip contentStyle={{ fontSize: 12, borderRadius: 6 }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="total" name="Registered" fill="#0B1F3A" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="verified" name="Email Confirmed" fill="#0F766E" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Recent Security &amp; Governance Events
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('audit')}
                className="text-xs text-teal-700 hover:underline font-medium flex items-center gap-1"
              >
                <span>Full Audit Ledger</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              {data.recentActivities.slice(0, 7).map((act) => (
                <div key={act.id} className="py-2 text-xs flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-slate-900 font-medium">{act.description}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {act.userName} · <span className="font-mono">{act.action}</span> · {act.relatedRecord}
                    </div>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 whitespace-nowrap">
                    {act.createdAt.slice(0, 10)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 3. DATA STEWARD DASHBOARD — Data Definitions, Freshness & Record Verification
  if (user.roleCode === 'DATA_STEWARD' && data.stewardMetrics) {
    const st = data.stewardMetrics;
    return (
      <div className="space-y-6">
        <DashboardHeader
          title="Data Stewardship & Repository Quality Console"
          subtitle={`${user.designation} · Govern indicator definitions, verify incoming school records, and protect reuse eligibility`}
          onRefresh={load}
          actions={
            <>
              <button
                type="button"
                onClick={() => onNavigate('reuse_engine')}
                className="px-3.5 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 text-slate-800"
              >
                Inspect Reuse Engine
              </button>
              <button
                type="button"
                onClick={() => onNavigate('repository')}
                className="px-4 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded flex items-center gap-1.5"
              >
                <Database className="w-3.5 h-3.5" />
                <span>Open Repository</span>
              </button>
            </>
          }
        />

        {stewardNotice && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{stewardNotice}</span>
          </div>
        )}

        <KpiStrip
          items={[
            { label: 'Verified Repository Records', value: data.summary.verifiedRecordsCount, sub: `Of ${data.summary.totalRecordsCount} total records` },
            { label: 'Awaiting Steward Verification', value: st.unverifiedRecordsCount, sub: 'Blocked from reuse until verified', highlight: st.unverifiedRecordsCount > 0 },
            { label: 'Definition / Review Flags', value: st.definitionConflictsCount, sub: 'Requires schema or human review' },
            { label: 'Verified Datasets', value: `${data.summary.verifiedDatasets} / ${data.summary.totalDatasets}`, sub: `${st.pendingDatasets.length} datasets pending review` },
            { label: 'Pilot Data Reuse Rate', value: `${data.summary.dataReuseRate}%`, sub: 'Verified reuse eligibility' },
          ]}
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Repository Freshness Profile
            </h2>
            <p className="text-xs text-slate-500 mb-4">
              Age distribution of stored indicator records against the 180-day freshness policy
            </p>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.freshnessDistribution || []} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="bucket" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip contentStyle={{ fontSize: 12, borderRadius: 6 }} />
                  <Bar dataKey="count" name="Records" fill="#0F766E" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Records Awaiting Steward Verification
                </h2>
                <p className="text-xs text-slate-500">
                  Verify accurate records so future requests can reuse them without re-collection
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('approvals')}
                className="text-xs text-teal-700 hover:underline font-medium flex items-center gap-1"
              >
                <span>Approvals Queue</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            {st.pendingVerificationRecords.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                All repository records are currently verified.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Institution</th>
                      <th className="py-2 pr-3 font-medium">Indicator</th>
                      <th className="py-2 pr-3 font-medium">Value</th>
                      <th className="py-2 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {st.pendingVerificationRecords.map((rec) => (
                      <tr key={rec.id} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-slate-900">{rec.institutionName}</div>
                          <div className="text-[11px] text-slate-500">{rec.zone} Zone · {rec.datasetName}</div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-slate-700">{rec.indicatorKey}</td>
                        <td className="py-2.5 pr-3 font-mono font-semibold text-[#0B1F3A]">
                          {rec.valueText} <span className="font-normal text-slate-500">{rec.unit}</span>
                        </td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleQuickVerifyRecord(rec.id)}
                            className="px-2.5 py-1 bg-teal-700 hover:bg-teal-800 text-white rounded text-[11px] font-medium"
                          >
                            Verify
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // 4. AUDITOR DASHBOARD — Strictly Read-Only Compliance & Accountability Inspection
  if (user.roleCode === 'AUDITOR' && data.auditorMetrics) {
    const aud = data.auditorMetrics;
    return (
      <div className="space-y-6">
        <DashboardHeader
          title="Compliance & Accountability Audit Dashboard"
          subtitle={`${user.designation} · Strictly Read-Only Oversight · Immutable system activity logs, approval provenance, and data lineage`}
          onRefresh={load}
          actions={
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 border border-slate-300 rounded text-xs font-medium text-slate-700">
                <Lock className="w-3.5 h-3.5 text-slate-600" />
                <span>Read-Only Mode Enforced</span>
              </span>
              <button
                type="button"
                onClick={() => onNavigate('audit')}
                className="px-4 py-2 text-xs font-semibold bg-[#0B1F3A] hover:bg-[#13315C] text-white rounded flex items-center gap-1.5"
              >
                <span>Open Full Audit Trail</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          }
        />

        <KpiStrip
          items={[
            { label: 'Immutable Audit Events', value: aud.totalAuditEvents, sub: 'Tamper-evident activity ledger', highlight: true },
            { label: 'Verified Repository Records', value: `${data.summary.verifiedRecordsCount} / ${data.summary.totalRecordsCount}`, sub: 'Source-traceable values' },
            { label: 'Scoped Institutions', value: data.summary.registeredInstitutions, sub: 'Kirinyaga East pilot scope' },
            { label: 'Pending Approval Items', value: data.pendingApprovals.length, sub: 'Awaiting officer decision' },
          ]}
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="font-display text-sm font-semibold text-slate-900">
              System Activity by Audit Action Type
            </h2>
            <p className="text-xs text-slate-500 mb-4">
              Distribution of logged platform events across authentication, reuse, submissions, and approvals
            </p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={aud.actionBreakdown} layout="vertical" margin={{ top: 4, right: 16, left: 10, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis type="number" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis dataKey="action" type="category" width={140} tick={{ fontSize: 10, fill: '#334155' }} />
                  <Tooltip contentStyle={{ fontSize: 12, borderRadius: 6 }} />
                  <Bar dataKey="count" name="Events" fill="#0B1F3A" radius={[0, 3, 3, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Recent Governance &amp; Approval Decisions
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('approvals')}
                className="text-xs text-teal-700 hover:underline font-medium flex items-center gap-1"
              >
                <span>Inspect Approvals</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              {aud.recentApprovalDecisions.map((ap) => (
                <div key={ap.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900">{ap.entityTitle}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {ap.entityType} · Reviewed by {ap.reviewerName || 'System'} · {ap.comments || 'No comment'}
                    </div>
                  </div>
                  <WorkflowStatusTag status={ap.decision} />
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="font-display text-sm font-semibold text-slate-900 mb-3">
            Latest Immutable Audit Events (with State Diffs)
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 pr-3 font-medium">Timestamp</th>
                  <th className="py-2 pr-3 font-medium">Actor</th>
                  <th className="py-2 pr-3 font-medium">Action</th>
                  <th className="py-2 font-medium">Description &amp; Recorded Changes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {aud.recentAuditDetailed.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      {ev.createdAt.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <span className="font-medium text-slate-900">{ev.userName}</span>{' '}
                      <span className="font-mono text-[10px] text-slate-500">({ev.userRole})</span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-teal-800 whitespace-nowrap">{ev.action}</td>
                    <td className="py-2.5 text-slate-700">
                      <div>{ev.description}</div>
                      {Boolean(ev.previousValue || ev.newValue) && (
                        <div className="font-mono text-[10px] text-slate-500 mt-0.5">
                          {ev.previousValue ? `Prev: ${JSON.stringify(ev.previousValue)} ` : ''}
                          {ev.newValue ? `New: ${JSON.stringify(ev.newValue)}` : ''}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // 5. ZONAL OFFICER DASHBOARD — Strictly Scoped Assigned Zone Supervision
  if (user.roleCode === 'ZONAL_OFFICER') {
    const zoneSchools = data.zonalInstitutions || [];
    return (
      <div className="space-y-6">
        <DashboardHeader
          title={`${user.scopeZone || 'Assigned'} Zone Supervision Dashboard`}
          subtitle={`${user.designation} · Strictly scoped to ${user.scopeZone || 'assigned'} Zone institutions, return verification, and local deadlines`}
          onRefresh={load}
          actions={
            <>
              <button
                type="button"
                onClick={() => onNavigate('approvals')}
                className="px-3.5 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 text-slate-800"
              >
                Review Zone Submissions
              </button>
              <button
                type="button"
                onClick={() => onNavigate('reuse_engine')}
                className="px-4 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded flex items-center gap-1.5"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Check Zone Reuse Baseline</span>
              </button>
            </>
          }
        />

        <KpiStrip
          items={[
            { label: `${user.scopeZone || 'Zone'} Institutions`, value: data.summary.registeredInstitutions, sub: 'Within your assigned zone only' },
            { label: 'Pending Returns', value: data.summary.pendingSubmissions, sub: `${data.summary.overdueSubmissions} overdue in zone`, highlight: data.summary.overdueSubmissions > 0 },
            { label: 'Completed Submissions', value: data.summary.completedSubmissions, sub: 'Submitted or approved' },
            { label: 'Zone Reuse Readiness', value: `${data.summary.dataReuseRate}%`, sub: `${data.summary.verifiedRecordsCount} verified records`, highlight: true },
          ]}
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Institutions in {user.scopeZone} Zone
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('institutions')}
                className="text-xs text-teal-700 hover:underline font-medium flex items-center gap-1"
              >
                <span>Institution Profiles</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Institution</th>
                    <th className="py-2 pr-3 font-medium">Head Teacher</th>
                    <th className="py-2 pr-3 font-medium text-right">Verified Recs</th>
                    <th className="py-2 pr-3 font-medium text-right">Open / Overdue</th>
                    <th className="py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {zoneSchools.map((inst) => (
                    <tr key={inst.id} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-slate-900">{inst.name}</div>
                        <div className="font-mono text-[11px] text-slate-500">{inst.code} · {inst.category}</div>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600">{inst.headTeacher}</td>
                      <td className="py-2.5 pr-3 text-right font-mono text-slate-800">{inst.verifiedRecords}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">
                        <span className={inst.overdueForms > 0 ? 'text-rose-700 font-semibold' : 'text-slate-700'}>
                          {inst.pendingForms + inst.returnedForms} / {inst.overdueForms}
                        </span>
                      </td>
                      <td className="py-2.5"><WorkflowStatusTag status={inst.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="font-display text-sm font-semibold text-slate-900 mb-3">
              Zone Form Deadlines &amp; Follow-Up
            </h2>
            {data.upcomingDeadlines.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                No pending deadlines in {user.scopeZone} Zone.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {data.upcomingDeadlines.map((d) => (
                  <div key={d.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{d.institution_name}</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {d.form_title} · Due <span className="font-mono">{d.due_date}</span>
                      </div>
                    </div>
                    <WorkflowStatusTag status={d.status} />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // 6. SUB-COUNTY OFFICER DASHBOARD — Kirinyaga East Operational Control & Consolidation
  if (user.roleCode === 'SUB_COUNTY_OFFICER') {
    const atRiskInsts = (data.zonalInstitutions || []).filter(
      (i) => i.overdueForms > 0 || i.returnedForms > 0 || i.pendingForms > 0
    );
    return (
      <div className="space-y-6">
        <DashboardHeader
          title="Kirinyaga East Sub-County Operational Control"
          subtitle={`${user.designation} · Form distribution, overdue school tracking, Excel consolidation, and zone compliance`}
          onRefresh={load}
          actions={
            <>
              <button
                type="button"
                onClick={() => onNavigate('form_builder')}
                className="px-3 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 text-slate-700 flex items-center gap-1.5"
              >
                <ClipboardEdit className="w-3.5 h-3.5 text-teal-700" />
                <span>Form Builder</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('excel')}
                className="px-3 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 text-slate-700 flex items-center gap-1.5"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-teal-700" />
                <span>Excel Import</span>
              </button>
              <button
                type="button"
                onClick={onStartNewRequest}
                className="px-4 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded flex items-center gap-2"
              >
                <FilePlus2 className="w-4 h-4" />
                <span>CREATE NEW DATA REQUEST</span>
              </button>
            </>
          }
        />

        <KpiStrip
          items={[
            { label: 'Kirinyaga East Schools', value: data.summary.registeredInstitutions, sub: 'Across 4 administrative zones' },
            { label: 'Pending / Overdue Returns', value: `${data.summary.pendingSubmissions} / ${data.summary.overdueSubmissions}`, sub: 'Requires zonal follow-up', highlight: data.summary.overdueSubmissions > 0 },
            { label: 'Completed Returns', value: data.summary.completedSubmissions, sub: 'Submitted or approved' },
            { label: 'Data Reuse Avoidance', value: `${data.summary.dataReuseRate}%`, sub: `${data.summary.estimatedHoursSaved || 0} officer hrs saved`, highlight: true },
            { label: 'Pending Approvals', value: data.pendingApprovals.length, sub: 'Awaiting operational sign-off' },
          ]}
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="font-display text-sm font-semibold text-slate-900 mb-3">
              Zone Submission &amp; Reuse Matrix
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Zone</th>
                    <th className="py-2 pr-3 font-medium text-right">Schools</th>
                    <th className="py-2 pr-3 font-medium text-right">Completed</th>
                    <th className="py-2 pr-3 font-medium text-right">Pending</th>
                    <th className="py-2 text-right font-medium">Reuse %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.zoneBreakdown.map((z) => (
                    <tr key={z.zone} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 font-medium text-slate-900">{z.zone}</td>
                      <td className="py-2.5 pr-3 text-right font-mono">{z.institutions}</td>
                      <td className="py-2.5 pr-3 text-right font-mono text-emerald-700">{z.completed}</td>
                      <td className="py-2.5 pr-3 text-right font-mono text-amber-700">{z.pending}</td>
                      <td className="py-2.5 text-right font-mono font-semibold text-teal-700">{z.reusableRate}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Institutions Requiring Follow-Up
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('approvals')}
                className="text-xs text-teal-700 hover:underline font-medium flex items-center gap-1"
              >
                <span>Approval Queue</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
              {atRiskInsts.slice(0, 6).map((inst) => (
                <div key={inst.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">{inst.name}</div>
                    <div className="text-[11px] text-slate-500">
                      {inst.zone} Zone · {inst.headTeacher}
                    </div>
                  </div>
                  <div className="font-mono text-[11px] shrink-0 text-right">
                    {inst.overdueForms > 0 && <span className="text-rose-700 font-semibold">{inst.overdueForms} overdue </span>}
                    {inst.pendingForms > 0 && <span className="text-amber-700">{inst.pendingForms} pending</span>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 7. COUNTY OFFICER DASHBOARD — County Coordination, Approval Bottlenecks & Compliance
  if (user.roleCode === 'COUNTY_OFFICER') {
    return (
      <div className="space-y-6">
        <DashboardHeader
          title="Kirinyaga County Education Coordination Dashboard"
          subtitle={`${user.designation} · County-wide compliance oversight, approval queue governance, and cross-zone reuse efficiency`}
          onRefresh={load}
          actions={
            <>
              <button
                type="button"
                onClick={() => onNavigate('documents')}
                className="px-3.5 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 text-slate-800"
              >
                County Briefings
              </button>
              <button
                type="button"
                onClick={onStartNewRequest}
                className="px-4 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded flex items-center gap-2"
              >
                <FilePlus2 className="w-4 h-4" />
                <span>CREATE NEW DATA REQUEST</span>
              </button>
            </>
          }
        />

        <KpiStrip
          items={[
            { label: 'County Pilot Institutions', value: data.summary.registeredInstitutions, sub: 'Kirinyaga East pilot scope' },
            { label: 'Pending County Approvals', value: data.pendingApprovals.length, sub: 'Requests, forms & submissions', highlight: data.pendingApprovals.length > 0 },
            { label: 'Active Data Requests', value: data.summary.activeRequests, sub: `${data.summary.completedRequests} completed` },
            { label: 'County Data Reuse Rate', value: `${data.summary.dataReuseRate}%`, sub: 'Prevented duplicate requests', highlight: true },
          ]}
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Zone Compliance &amp; Reuse Readiness
            </h2>
            <p className="text-xs text-slate-500 mb-4">
              Submission response rate vs. verified reusable repository rate across Kirinyaga East
            </p>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.zoneBreakdown} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="zone" tick={{ fontSize: 12, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#475569' }} unit="%" />
                  <Tooltip contentStyle={{ fontSize: 12, borderRadius: 6 }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="responseRate" name="Submission Response %" fill="#0B1F3A" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="reusableRate" name="Reusable Repository %" fill="#0F766E" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                County Approval &amp; Escalation Queue
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('approvals')}
                className="text-xs text-teal-700 hover:underline font-medium flex items-center gap-1"
              >
                <span>Open Queue</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              {data.pendingApprovals.map((ap) => (
                <div key={ap.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">{ap.entity_title}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {ap.entity_type} · Requested by {ap.requested_by}
                    </div>
                  </div>
                  <WorkflowStatusTag status="Pending" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 8. NATIONAL OFFICER DASHBOARD (Executive Policy & Reuse Intelligence)
  const kpis: KpiCard[] = [
    {
      label: 'Registered Institutions',
      value: data.summary.registeredInstitutions,
      sub: 'Pilot scope (Kirinyaga East)',
    },
    {
      label: 'Active Requests',
      value: data.summary.activeRequests,
      sub: `${data.summary.completedRequests} completed`,
    },
    {
      label: 'Pending Submissions',
      value: data.summary.pendingSubmissions,
      sub: `${data.summary.overdueSubmissions} overdue`,
    },
    {
      label: 'Verified Datasets',
      value: data.summary.verifiedDatasets,
      sub: `${data.summary.verifiedRecordsCount} of ${data.summary.totalRecordsCount} records`,
    },
    {
      label: 'Data Reuse Rate',
      value: `${data.summary.dataReuseRate}%`,
      sub: `${data.summary.estimatedHoursSaved || 0} administrative hrs saved`,
      highlight: true,
    },
  ];

  return (
    <div className="space-y-6">
      <DashboardHeader
        title="National Policy & Reuse Intelligence Overview"
        subtitle={`${user.designation} · One Trusted Source of Data. Less Repetition. Better Decisions. · Pilot: Kirinyaga East Sub-County (Synthetic Data)`}
        onRefresh={load}
        actions={
          <button
            type="button"
            onClick={onStartNewRequest}
            className="px-4 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded flex items-center gap-2 whitespace-nowrap transition-colors"
          >
            <FilePlus2 className="w-4 h-4" />
            <span>CREATE NEW DATA REQUEST</span>
          </button>
        }
      />

      <KpiStrip items={kpis} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5">
          <div className="mb-4">
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Zone Performance &amp; Reuse Readiness
            </h2>
            <p className="text-xs text-slate-500">
              Submission completion vs. existing reusable data rate by Kirinyaga East zone
            </p>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.zoneBreakdown} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="zone" tick={{ fontSize: 12, fill: '#475569' }} />
                <YAxis tick={{ fontSize: 11, fill: '#475569' }} unit="%" />
                <Tooltip contentStyle={{ fontSize: 12, borderRadius: 6 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="responseRate" name="Submission Response %" fill="#0B1F3A" radius={[3, 3, 0, 0]} />
                <Bar dataKey="reusableRate" name="Reusable Repository %" fill="#0F766E" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5">
          <div className="mb-4">
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Data Reuse vs. New Collection Trends
            </h2>
            <p className="text-xs text-slate-500">
              Monthly institution-indicator units fulfilled via reuse instead of new forms
            </p>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.monthlyTrends} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#475569' }} />
                <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                <Tooltip contentStyle={{ fontSize: 12, borderRadius: 6 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="reused" name="Reused Existing Records" stroke="#0F766E" strokeWidth={2.5} dot={{ r: 4 }} />
                <Line type="monotone" dataKey="newlyCollected" name="Newly Collected Forms" stroke="#0B1F3A" strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-sm font-semibold text-slate-900">Executive Data Request Register</h2>
            <button
              type="button"
              onClick={() => onNavigate('requests')}
              className="text-xs text-teal-700 hover:underline font-medium flex items-center gap-1"
            >
              <span>All Requests</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 pr-3 font-medium">Reference</th>
                  <th className="py-2 pr-3 font-medium">Title</th>
                  <th className="py-2 pr-3 font-medium">Department</th>
                  <th className="py-2 pr-3 font-medium">Deadline</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recentRequests.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-mono text-slate-700 whitespace-nowrap">{r.reference_code}</td>
                    <td className="py-2.5 pr-3 font-medium text-slate-900 max-w-[200px] truncate">{r.title}</td>
                    <td className="py-2.5 pr-3 text-slate-600 max-w-[140px] truncate">{r.department}</td>
                    <td className="py-2.5 pr-3 font-mono text-slate-600 whitespace-nowrap">{r.deadline}</td>
                    <td className="py-2.5">
                      <WorkflowStatusTag status={r.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-sm font-semibold text-slate-900">Pending Approvals &amp; Sign-Off</h2>
            <button
              type="button"
              onClick={() => onNavigate('approvals')}
              className="text-xs text-teal-700 hover:underline font-medium flex items-center gap-1"
            >
              <span>Review Queue</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {data.pendingApprovals.map((ap) => (
              <div key={ap.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 truncate">{ap.entity_title}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {ap.entity_type} · Requested by {ap.requested_by}
                  </div>
                </div>
                <WorkflowStatusTag status="Pending" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
