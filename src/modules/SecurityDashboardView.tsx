import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  DatabaseBackup,
  RefreshCw,
  FileKey2,
  Download,
  Plus,
  Lock,
  Activity,
} from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api';
import type { AuthUser } from '../types/neris';

interface VulnerabilityRow {
  id: string;
  title: string;
  component: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  cvss: number;
  status: string;
  riskLevel: string;
  evidence: string;
}

interface SecurityIncident {
  id: string;
  category: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  affectedComponent: string;
  title: string;
  description: string;
  status: 'Open' | 'Investigating' | 'Contained' | 'Resolved' | 'Closed';
  containmentActions: string | null;
  remediation: string | null;
  lessonsLearned: string | null;
  reportedBy: string;
  detectedAt: string;
  resolvedAt: string | null;
}

interface BackupRecord {
  id: string;
  filename: string;
  format: string;
  checksumSha256: string;
  encrypted: boolean;
  sizeBytes: number;
  status: string;
  restoreTestedAt: string | null;
  restoreVerified: boolean;
  createdBy: string;
  createdAt: string;
}

interface PrivacyRequest {
  id: string;
  requestType: string;
  subjectRef: string;
  institutionalScope: string;
  reason: string;
  status: string;
  handledBy: string | null;
  createdAt: string;
  completedAt: string | null;
}

interface SecurityOverviewData {
  securityStatus: 'Hardened' | 'Attention Required';
  auditIntegrity: {
    intact: boolean;
    totalEvents: number;
    chainedEvents: number;
    legacyUnchainedEvents: number;
    brokenEventId: string | null;
  };
  mfaStats: {
    totalActiveUsers: number;
    mfaEnabledUsers: number;
    adminMfaEnabled: boolean;
  };
  governance: {
    envAdminPasswordConfigured: boolean;
    firebaseAuthConfigured: boolean;
    smtpConfigured: boolean;
    directDependenciesCount: number;
    rpoHours: number;
    rtoHours: number;
  };
  telemetry: {
    failedLogins24h: number;
    lockedAccountsCount: number;
    openHighIncidentsCount: number;
    suspiciousEvents: Array<{
      id: string;
      user_name: string;
      user_role: string;
      action: string;
      related_record: string;
      description: string;
      ip_address: string | null;
      created_at: string;
    }>;
  };
  vulnerabilities: VulnerabilityRow[];
  incidents: SecurityIncident[];
  backups: BackupRecord[];
  privacyRequests: PrivacyRequest[];
  retentionPolicy: {
    auditLogs: number;
    operationalReturns: number;
    expiredSessions: number;
    backups: number;
  };
}

type SecurityTab = 'vulnerabilities' | 'incidents' | 'backups' | 'privacy';

export function SecurityDashboardView({ user }: { user: AuthUser }) {
  const [data, setData] = useState<SecurityOverviewData | null>(null);
  const [tab, setTab] = useState<SecurityTab>('vulnerabilities');
  const [sevFilter, setSevFilter] = useState<string>('All');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Incident modal state
  const [showNewIncident, setShowNewIncident] = useState(false);
  const [incTitle, setIncTitle] = useState('');
  const [incCategory, setIncCategory] = useState('Unauthorised account access');
  const [incSeverity, setIncSeverity] = useState<'Critical' | 'High' | 'Medium' | 'Low'>('Medium');
  const [incComponent, setIncComponent] = useState('Authentication & Session Control');
  const [incDescription, setIncDescription] = useState('');
  const [incContainment, setIncContainment] = useState('');

  // Privacy request form state
  const [showNewPrivacy, setShowNewPrivacy] = useState(false);
  const [prvType, setPrvType] = useState<'Access / Correction' | 'Deletion / Erasure' | 'Retention Review'>('Access / Correction');
  const [prvSubject, setPrvSubject] = useState('');
  const [prvScope, setPrvScope] = useState('Kirinyaga East Pilot');
  const [prvReason, setPrvReason] = useState('');

  const canManage = user.permissions.includes('settings.manage') && user.roleCode !== 'AUDITOR';

  async function loadOverview() {
    setLoading(true);
    try {
      const res = await apiFetch<SecurityOverviewData>('/api/security/overview');
      setData(res);
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Unable to load security overview.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadOverview();
  }, []);

  async function handleVerifyAuditChain() {
    setBusyAction('audit');
    setFeedback(null);
    try {
      const res = await apiFetch<SecurityOverviewData['auditIntegrity']>('/api/security/audit-verify');
      setFeedback({
        type: res.intact ? 'success' : 'error',
        text: res.intact
          ? `Cryptographic SHA-256 chain verified intact across ${res.chainedEvents} chained audit events.`
          : `Audit chain integrity failure detected at event ${res.brokenEventId}.`,
      });
      await loadOverview();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Audit verification failed.' });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateBackup() {
    setBusyAction('backup');
    setFeedback(null);
    try {
      const res = await apiFetch<{ id: string; rowCount: number; tableCount: number }>('/api/security/backups', {
        method: 'POST',
      });
      setFeedback({
        type: 'success',
        text: `Encrypted AES-256-GCM snapshot ${res.id} created (${res.rowCount} rows across ${res.tableCount} tables).`,
      });
      await loadOverview();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Backup creation failed.' });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleVerifyBackupRestore(id: string) {
    setBusyAction(`restore-${id}`);
    setFeedback(null);
    try {
      const res = await apiFetch<{ ok: boolean; rowCount: number; tableCount: number }>(
        `/api/security/backups/${id}/verify-restore`,
        { method: 'POST' }
      );
      setFeedback({
        type: res.ok ? 'success' : 'error',
        text: res.ok
          ? `Restore verification passed for ${id}: AES-256-GCM decrypted and SHA-256 checksum matched (${res.rowCount} rows).`
          : `Restore verification checksum mismatch for ${id}.`,
      });
      await loadOverview();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Restore verification failed.' });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDownloadBackup(id: string, filename: string) {
    const token = getAuthToken();
    const res = await fetch(`/api/security/backups/${id}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleCreateIncident(e: React.FormEvent) {
    e.preventDefault();
    setBusyAction('incident');
    setFeedback(null);
    try {
      await apiFetch('/api/security/incidents', {
        method: 'POST',
        body: JSON.stringify({
          title: incTitle,
          category: incCategory,
          severity: incSeverity,
          affectedComponent: incComponent,
          description: incDescription,
          containmentActions: incContainment,
        }),
      });
      setShowNewIncident(false);
      setIncTitle('');
      setIncDescription('');
      setIncContainment('');
      setFeedback({ type: 'success', text: 'Security incident logged and recorded in the immutable audit trail.' });
      await loadOverview();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Failed to log incident.' });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleResolveIncident(id: string) {
    setBusyAction(`inc-${id}`);
    try {
      await apiFetch(`/api/security/incidents/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: 'Resolved',
          remediation: 'Containment verified and control state validated by System Administrator.',
          lessonsLearned: 'Recorded in NERIS post-incident review log.',
        }),
      });
      await loadOverview();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Unable to update incident.' });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreatePrivacyRequest(e: React.FormEvent) {
    e.preventDefault();
    setBusyAction('privacy');
    try {
      await apiFetch('/api/security/privacy-requests', {
        method: 'POST',
        body: JSON.stringify({
          requestType: prvType,
          subjectRef: prvSubject,
          institutionalScope: prvScope,
          reason: prvReason,
        }),
      });
      setShowNewPrivacy(false);
      setPrvSubject('');
      setPrvReason('');
      setFeedback({ type: 'success', text: 'Kenya DPA 2019 privacy request logged for governance review.' });
      await loadOverview();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Unable to log privacy request.' });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCompletePrivacyRequest(id: string) {
    setBusyAction(`prv-${id}`);
    try {
      await apiFetch(`/api/security/privacy-requests/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'Completed' }),
      });
      await loadOverview();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Unable to update privacy request.' });
    } finally {
      setBusyAction(null);
    }
  }

  if (loading && !data) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 text-xs text-slate-500">
        Loading NERIS Security &amp; System Health telemetry...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="bg-white border border-rose-200 rounded-lg p-6 text-xs text-rose-800">
        Unable to load security overview.
      </div>
    );
  }

  const filteredVulns = data.vulnerabilities.filter(
    (v) => sevFilter === 'All' || v.severity === sevFilter
  );

  return (
    <div className="space-y-5 text-xs">
      {/* Page Title & Live Posture Banner */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#0B1F3A]" />
            <h1 className="font-display text-lg font-semibold text-[#0B1F3A]">
              Security &amp; System Health Governance Center
            </h1>
          </div>
          <p className="text-slate-600 mt-1">
            Live posture telemetry, cryptographic audit verification, incident response, encrypted backups, and Kenya
            Data Protection Act (2019) workflows.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            className={`px-3 py-1.5 rounded border font-medium flex items-center gap-1.5 ${
              data.securityStatus === 'Hardened'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            {data.securityStatus === 'Hardened' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-700" />
            )}
            <span>Posture: {data.securityStatus}</span>
          </div>
          <button
            type="button"
            onClick={loadOverview}
            className="px-3 py-1.5 border border-slate-300 rounded hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 font-medium"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-lg border flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="font-semibold underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Honest Action Required Notices */}
      {(!data.mfaStats.adminMfaEnabled || !data.backups.some((b) => b.restoreVerified)) && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-amber-950 space-y-1">
          <div className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-700" />
            <span>Outstanding Hardening Actions Detected from Live Runtime Checks</span>
          </div>
          <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
            {!data.mfaStats.adminMfaEnabled && (
              <li>
                System Administrator account has not enrolled TOTP MFA yet — open your profile menu → Two-Factor Auth
                (MFA) to enroll.
              </li>
            )}
            {!data.backups.some((b) => b.restoreVerified) && (
              <li>
                No restore-verified AES-256-GCM backup snapshot recorded yet — open the Backups &amp; DR tab to create
                and verify a snapshot.
              </li>
            )}
          </ul>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
          <div className="text-slate-500 flex items-center justify-between">
            <span>Audit Hash Chain</span>
            <FileKey2 className="w-4 h-4 text-teal-700" />
          </div>
          <div className="text-xl font-semibold text-[#0B1F3A] tabular-nums">
            {data.auditIntegrity.intact ? 'Intact' : 'Broken'}
          </div>
          <div className="text-[11px] text-slate-500 tabular-nums">
            {data.auditIntegrity.chainedEvents} chained · {data.auditIntegrity.totalEvents} total events
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
          <div className="text-slate-500 flex items-center justify-between">
            <span>MFA Coverage</span>
            <Lock className="w-4 h-4 text-[#0B1F3A]" />
          </div>
          <div className="text-xl font-semibold text-[#0B1F3A] tabular-nums">
            {data.mfaStats.mfaEnabledUsers} / {data.mfaStats.totalActiveUsers}
          </div>
          <div className="text-[11px] text-slate-500">
            Admin MFA: {data.mfaStats.adminMfaEnabled ? 'Enabled (TOTP)' : 'Not Yet Enrolled'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
          <div className="text-slate-500 flex items-center justify-between">
            <span>Auth Telemetry (24h)</span>
            <Activity className="w-4 h-4 text-amber-700" />
          </div>
          <div className="text-xl font-semibold text-[#0B1F3A] tabular-nums">
            {data.telemetry.failedLogins24h} failed
          </div>
          <div className="text-[11px] text-slate-500 tabular-nums">
            {data.telemetry.lockedAccountsCount} locked · {data.telemetry.openHighIncidentsCount} open high incidents
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
          <div className="text-slate-500 flex items-center justify-between">
            <span>Encrypted Backups</span>
            <DatabaseBackup className="w-4 h-4 text-teal-700" />
          </div>
          <div className="text-xl font-semibold text-[#0B1F3A] tabular-nums">
            {data.backups.filter((b) => b.restoreVerified).length} verified
          </div>
          <div className="text-[11px] text-slate-500 tabular-nums">
            Target RPO {data.governance.rpoHours}h · RTO {data.governance.rtoHours}h
          </div>
        </div>
      </div>

      {/* Section Tabs */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="border-b border-slate-200 px-4 pt-3 flex flex-wrap gap-2 bg-slate-50/70">
          {(
            [
              ['vulnerabilities', `Vulnerability Register (${data.vulnerabilities.length})`],
              ['incidents', `Incident Response & Events (${data.incidents.length})`],
              ['backups', `Backups, DR & Audit Verification (${data.backups.length})`],
              ['privacy', `Kenya DPA 2019 & Supply Chain (${data.privacyRequests.length})`],
            ] as Array<[SecurityTab, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`px-3.5 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                tab === key
                  ? 'border-[#0B1F3A] text-[#0B1F3A] bg-white rounded-t'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* TAB 1: VULNERABILITY REGISTER */}
        {tab === 'vulnerabilities' && (
          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-slate-600">
                Real-time security assessment findings backed by codebase inspection and live runtime state.
              </div>
              <div className="flex items-center gap-2">
                <span className="text-slate-500">Severity:</span>
                {['All', 'Critical', 'High', 'Medium'].map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSevFilter(s)}
                    className={`px-2.5 py-1 rounded border text-[11px] font-medium ${
                      sevFilter === s
                        ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600 uppercase">
                  <tr>
                    <th className="py-2.5 px-3">ID</th>
                    <th className="py-2.5 px-3">Finding &amp; Evidence</th>
                    <th className="py-2.5 px-3">Component</th>
                    <th className="py-2.5 px-3">Severity</th>
                    <th className="py-2.5 px-3">CVSS 4.0</th>
                    <th className="py-2.5 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredVulns.map((v) => (
                    <tr key={v.id} className="hover:bg-slate-50/60 align-top">
                      <td className="py-3 px-3 font-mono font-semibold text-slate-800 whitespace-nowrap">{v.id}</td>
                      <td className="py-3 px-3 space-y-0.5">
                        <div className="font-semibold text-slate-900">{v.title}</div>
                        <div className="text-[11px] text-slate-600">{v.evidence}</div>
                      </td>
                      <td className="py-3 px-3 text-slate-700 whitespace-nowrap">{v.component}</td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded border text-[11px] font-medium ${
                            v.severity === 'Critical'
                              ? 'bg-rose-50 border-rose-200 text-rose-800'
                              : v.severity === 'High'
                              ? 'bg-amber-50 border-amber-200 text-amber-800'
                              : 'bg-slate-100 border-slate-200 text-slate-700'
                          }`}
                        >
                          {v.severity}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-slate-800">{v.cvss.toFixed(1)}</td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded border text-[11px] font-medium ${
                            v.status === 'Patched'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : v.status === 'Action Required' || v.status === 'Critical Alert'
                              ? 'bg-amber-50 border-amber-200 text-amber-900'
                              : 'bg-sky-50 border-sky-200 text-sky-900'
                          }`}
                        >
                          {v.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 2: INCIDENT RESPONSE & THREAT EVENTS */}
        {tab === 'incidents' && (
          <div className="p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-slate-600">
                Track unauthorised access attempts, brute-force lockouts, containment steps, and post-incident review.
              </div>
              {canManage && (
                <button
                  type="button"
                  onClick={() => setShowNewIncident(!showNewIncident)}
                  className="px-3 py-1.5 bg-[#0B1F3A] text-white rounded font-medium flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Log Security Incident</span>
                </button>
              )}
            </div>

            {showNewIncident && canManage && (
              <form onSubmit={handleCreateIncident} className="p-4 bg-slate-50 border border-slate-200 rounded space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Incident Title</label>
                    <input
                      type="text"
                      value={incTitle}
                      onChange={(e) => setIncTitle(e.target.value)}
                      placeholder="e.g. Unusual bulk export attempt"
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                      required
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Category</label>
                    <select
                      value={incCategory}
                      onChange={(e) => setIncCategory(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                    >
                      <option>Unauthorised account access</option>
                      <option>Suspicious activity / anomaly</option>
                      <option>Privilege escalation attempt</option>
                      <option>Malicious file upload</option>
                      <option>Data integrity tampering</option>
                      <option>Credential compromise</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Severity</label>
                    <select
                      value={incSeverity}
                      onChange={(e) => setIncSeverity(e.target.value as 'Critical' | 'High' | 'Medium' | 'Low')}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                    >
                      <option value="Critical">Critical</option>
                      <option value="High">High</option>
                      <option value="Medium">Medium</option>
                      <option value="Low">Low</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Affected Component</label>
                    <input
                      type="text"
                      value={incComponent}
                      onChange={(e) => setIncComponent(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                      required
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Immediate Containment Actions</label>
                    <input
                      type="text"
                      value={incContainment}
                      onChange={(e) => setIncContainment(e.target.value)}
                      placeholder="e.g. Revoked user session and verified scope"
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Description</label>
                  <textarea
                    rows={2}
                    value={incDescription}
                    onChange={(e) => setIncDescription(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                    required
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewIncident(false)}
                    className="px-3 py-1.5 border border-slate-300 rounded text-slate-700 bg-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busyAction === 'incident'}
                    className="px-4 py-1.5 bg-teal-700 text-white rounded font-medium"
                  >
                    Save Incident Record
                  </button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto border border-slate-200 rounded">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600 uppercase">
                  <tr>
                    <th className="py-2.5 px-3">ID</th>
                    <th className="py-2.5 px-3">Incident &amp; Containment</th>
                    <th className="py-2.5 px-3">Severity</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Detected</th>
                    <th className="py-2.5 px-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {data.incidents.map((inc) => (
                    <tr key={inc.id} className="align-top hover:bg-slate-50/60">
                      <td className="py-3 px-3 font-mono font-semibold text-slate-800 whitespace-nowrap">{inc.id}</td>
                      <td className="py-3 px-3 space-y-1">
                        <div className="font-semibold text-slate-900">
                          {inc.title} <span className="text-slate-500 font-normal">({inc.category})</span>
                        </div>
                        <div className="text-[11px] text-slate-600">{inc.description}</div>
                        {inc.containmentActions && (
                          <div className="text-[11px] text-teal-800">Containment: {inc.containmentActions}</div>
                        )}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">{inc.severity}</td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded border text-[11px] font-medium ${
                            inc.status === 'Resolved' || inc.status === 'Closed'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-amber-50 border-amber-200 text-amber-800'
                          }`}
                        >
                          {inc.status}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {inc.detectedAt.slice(0, 16).replace('T', ' ')}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {canManage && inc.status !== 'Resolved' && inc.status !== 'Closed' ? (
                          <button
                            type="button"
                            onClick={() => handleResolveIncident(inc.id)}
                            disabled={busyAction === `inc-${inc.id}`}
                            className="px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-100 font-medium"
                          >
                            Mark Resolved
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="space-y-2">
              <div className="font-semibold text-slate-800">Recent Security &amp; Access Telemetry Events</div>
              <div className="overflow-x-auto border border-slate-200 rounded">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600 uppercase">
                    <tr>
                      <th className="py-2 px-3">Timestamp</th>
                      <th className="py-2 px-3">Event</th>
                      <th className="py-2 px-3">Actor / Target</th>
                      <th className="py-2 px-3">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-[11px]">
                    {data.telemetry.suspiciousEvents.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-4 px-3 text-slate-500">
                          No failed login, lockout, or denied-access events recorded yet.
                        </td>
                      </tr>
                    ) : (
                      data.telemetry.suspiciousEvents.map((ev) => (
                        <tr key={ev.id}>
                          <td className="py-2 px-3 font-mono text-slate-500 whitespace-nowrap">
                            {ev.created_at.slice(0, 19).replace('T', ' ')}
                          </td>
                          <td className="py-2 px-3 font-mono font-medium text-slate-800 whitespace-nowrap">
                            {ev.action}
                          </td>
                          <td className="py-2 px-3 text-slate-700 whitespace-nowrap">
                            {ev.user_name} ({ev.related_record})
                          </td>
                          <td className="py-2 px-3 text-slate-600">{ev.description}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: BACKUPS, DR & AUDIT HASH-CHAIN VERIFICATION */}
        {tab === 'backups' && (
          <div className="p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-slate-600">
                Create AES-256-GCM encrypted database snapshots, run live SHA-256 restore integrity checks, and verify
                the tamper-evident audit hash chain.
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleVerifyAuditChain}
                  disabled={busyAction === 'audit'}
                  className="px-3 py-1.5 border border-slate-300 rounded hover:bg-slate-50 text-slate-800 font-medium flex items-center gap-1.5"
                >
                  <FileKey2 className="w-3.5 h-3.5 text-teal-700" />
                  <span>{busyAction === 'audit' ? 'Verifying...' : 'Verify Audit Hash Chain'}</span>
                </button>
                {canManage && (
                  <button
                    type="button"
                    onClick={handleCreateBackup}
                    disabled={busyAction === 'backup'}
                    className="px-3 py-1.5 bg-[#0B1F3A] text-white rounded font-medium flex items-center gap-1.5"
                  >
                    <DatabaseBackup className="w-3.5 h-3.5" />
                    <span>{busyAction === 'backup' ? 'Encrypting...' : 'Create Encrypted Backup'}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600 uppercase">
                  <tr>
                    <th className="py-2.5 px-3">Backup ID</th>
                    <th className="py-2.5 px-3">Format &amp; SHA-256 Checksum</th>
                    <th className="py-2.5 px-3">Size</th>
                    <th className="py-2.5 px-3">Restore Test Status</th>
                    <th className="py-2.5 px-3">Created</th>
                    <th className="py-2.5 px-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {data.backups.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-5 px-3 text-slate-500">
                        No encrypted backup snapshots created yet. Click &ldquo;Create Encrypted Backup&rdquo; above.
                      </td>
                    </tr>
                  ) : (
                    data.backups.map((b) => (
                      <tr key={b.id} className="hover:bg-slate-50/60">
                        <td className="py-3 px-3 font-mono font-semibold text-slate-800 whitespace-nowrap">{b.id}</td>
                        <td className="py-3 px-3 space-y-0.5">
                          <div className="font-medium text-slate-800">{b.format}</div>
                          <div className="font-mono text-[10px] text-slate-500 truncate max-w-xs">
                            {b.checksumSha256}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap">
                          {(b.sizeBytes / 1024).toFixed(1)} KB
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded border text-[11px] font-medium ${
                              b.restoreVerified
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                : 'bg-amber-50 border-amber-200 text-amber-800'
                            }`}
                          >
                            {b.status}
                          </span>
                        </td>
                        <td className="py-3 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                          {b.createdAt.slice(0, 16).replace('T', ' ')}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {canManage ? (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleVerifyBackupRestore(b.id)}
                                disabled={busyAction === `restore-${b.id}`}
                                className="px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-100 font-medium"
                              >
                                Verify Restore
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadBackup(b.id, b.filename)}
                                className="px-2 py-1 border border-slate-300 rounded hover:bg-slate-100 text-slate-700"
                                title="Download encrypted archive"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-slate-400">Read-only</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 4: KENYA DPA 2019 & SUPPLY CHAIN */}
        {tab === 'privacy' && (
          <div className="p-5 space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 bg-slate-50 border border-slate-200 rounded space-y-2">
                <div className="font-semibold text-slate-900">Data Retention Schedule (Kenya DPA 2019 Alignment)</div>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="bg-white p-2 border border-slate-200 rounded">
                    <div className="text-slate-500">Immutable Audit Logs</div>
                    <div className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.retentionPolicy.auditLogs} days (7 yrs)
                    </div>
                  </div>
                  <div className="bg-white p-2 border border-slate-200 rounded">
                    <div className="text-slate-500">Operational Returns</div>
                    <div className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.retentionPolicy.operationalReturns} days (5 yrs)
                    </div>
                  </div>
                  <div className="bg-white p-2 border border-slate-200 rounded">
                    <div className="text-slate-500">Encrypted Backups</div>
                    <div className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.retentionPolicy.backups} days
                    </div>
                  </div>
                  <div className="bg-white p-2 border border-slate-200 rounded">
                    <div className="text-slate-500">Expired Session Pruning</div>
                    <div className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.retentionPolicy.expiredSessions} day (Auto)
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-4 bg-slate-50 border border-slate-200 rounded space-y-2">
                <div className="font-semibold text-slate-900">Runtime &amp; Supply Chain Posture</div>
                <ul className="space-y-1 text-[11px] text-slate-700">
                  <li>
                    Direct npm/dev packages tracked: <span className="font-mono font-semibold">{data.governance.directDependenciesCount}</span> (SBOM in <span className="font-mono">docs/sbom.json</span>)
                  </li>
                  <li>
                    Firebase Auth verification: <span className="font-semibold">{data.governance.firebaseAuthConfigured ? 'Enabled' : 'Fallback Mode'}</span>
                  </li>
                  <li>
                    Admin secret mode: <span className="font-semibold">{data.governance.envAdminPasswordConfigured ? 'Environment Secret' : 'First-Run Claimed Hash'}</span>
                  </li>
                  <li>
                    Scope: <span className="font-semibold">Synthetic demonstration records only (no live NEMIS/KEMIS/KNEC PII)</span>
                  </li>
                </ul>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="font-semibold text-slate-900">
                Data Subject Access, Correction &amp; Erasure Requests (Kenya DPA 2019 s.26 / s.40)
              </div>
              {canManage && (
                <button
                  type="button"
                  onClick={() => setShowNewPrivacy(!showNewPrivacy)}
                  className="px-3 py-1.5 bg-[#0B1F3A] text-white rounded font-medium flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Log Privacy Request</span>
                </button>
              )}
            </div>

            {showNewPrivacy && canManage && (
              <form onSubmit={handleCreatePrivacyRequest} className="p-4 bg-slate-50 border border-slate-200 rounded space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Request Type</label>
                    <select
                      value={prvType}
                      onChange={(e) => setPrvType(e.target.value as 'Access / Correction' | 'Deletion / Erasure' | 'Retention Review')}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                    >
                      <option value="Access / Correction">Access / Correction</option>
                      <option value="Deletion / Erasure">Deletion / Erasure</option>
                      <option value="Retention Review">Retention Review</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Subject / Record Reference</label>
                    <input
                      type="text"
                      value={prvSubject}
                      onChange={(e) => setPrvSubject(e.target.value)}
                      placeholder="e.g. INST-004-CONTACT"
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                      required
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Institutional Scope</label>
                    <input
                      type="text"
                      value={prvScope}
                      onChange={(e) => setPrvScope(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Justification &amp; Action Notes</label>
                  <textarea
                    rows={2}
                    value={prvReason}
                    onChange={(e) => setPrvReason(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                    required
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewPrivacy(false)}
                    className="px-3 py-1.5 border border-slate-300 rounded text-slate-700 bg-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busyAction === 'privacy'}
                    className="px-4 py-1.5 bg-teal-700 text-white rounded font-medium"
                  >
                    Submit Privacy Request
                  </button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto border border-slate-200 rounded">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600 uppercase">
                  <tr>
                    <th className="py-2.5 px-3">ID</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3">Subject &amp; Justification</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {data.privacyRequests.map((p) => (
                    <tr key={p.id} className="align-top hover:bg-slate-50/60">
                      <td className="py-3 px-3 font-mono font-semibold text-slate-800 whitespace-nowrap">{p.id}</td>
                      <td className="py-3 px-3 whitespace-nowrap">{p.requestType}</td>
                      <td className="py-3 px-3 space-y-0.5">
                        <div className="font-semibold text-slate-900">
                          {p.subjectRef} · <span className="font-normal text-slate-500">{p.institutionalScope}</span>
                        </div>
                        <div className="text-[11px] text-slate-600">{p.reason}</div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded border text-[11px] font-medium ${
                            p.status === 'Completed'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-amber-50 border-amber-200 text-amber-800'
                          }`}
                        >
                          {p.status}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {canManage && p.status === 'Pending Review' ? (
                          <button
                            type="button"
                            onClick={() => handleCompletePrivacyRequest(p.id)}
                            disabled={busyAction === `prv-${p.id}`}
                            className="px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-100 font-medium"
                          >
                            Complete
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
