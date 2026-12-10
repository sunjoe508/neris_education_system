import React, { useEffect, useState } from 'react';
import { Bell, CheckCheck, ShieldAlert, Plus, Save } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { WorkflowStatusTag } from '../components/StatusBadge';
import type { AuditEventItem, ModuleKey, NotificationItem } from '../types/neris';

export function NotificationsView({ onNavigate }: { onNavigate: (m: ModuleKey) => void }) {
  const [items, setItems] = useState<NotificationItem[]>([]);

  function load() {
    apiFetch<{ notifications: NotificationItem[] }>('/api/notifications')
      .then((res) => setItems(res.notifications))
      .catch(() => {});
  }

  useEffect(() => {
    load();
  }, []);

  async function markAllRead() {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    load();
  }

  async function openNotification(n: NotificationItem) {
    if (!n.isRead) {
      await apiFetch(`/api/notifications/${n.id}/read`, { method: 'PATCH' });
    }
    onNavigate(n.relatedModule);
  }

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg font-semibold text-[#0B1F3A]">Notifications &amp; Alerts History</h1>
          <p className="text-xs text-slate-600 mt-1">
            Tracks data request alerts, form assignments, submission deadlines, returned returns, and approval decisions.
          </p>
        </div>
        <button
          type="button"
          onClick={markAllRead}
          className="px-3.5 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 flex items-center gap-1.5"
        >
          <CheckCheck className="w-3.5 h-3.5 text-teal-700" />
          <span>Mark All Read</span>
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
        {items.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">No notifications recorded.</div>
        ) : (
          items.map((n) => (
            <div
              key={n.id}
              onClick={() => openNotification(n)}
              className={`p-4 cursor-pointer hover:bg-slate-50 flex items-start justify-between gap-4 ${
                !n.isRead ? 'bg-teal-50/40' : ''
              }`}
            >
              <div className="flex items-start gap-3">
                <Bell className={`w-4 h-4 mt-0.5 shrink-0 ${!n.isRead ? 'text-teal-700' : 'text-slate-400'}`} />
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    {n.title} {!n.isRead && <span className="ml-2 font-mono text-[10px] text-teal-700">UNREAD</span>}
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5">{n.message}</p>
                  <div className="text-[11px] text-slate-400 mt-1">{n.category}</div>
                </div>
              </div>
              <span className="font-mono text-[11px] text-slate-400 whitespace-nowrap">{n.createdAt.slice(0, 16).replace('T', ' ')}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function AuditTrailView() {
  const [events, setEvents] = useState<AuditEventItem[]>([]);
  const [q, setQ] = useState('');
  const [action, setAction] = useState('All');

  useEffect(() => {
    const p = new URLSearchParams({ action, q });
    apiFetch<{ events: AuditEventItem[] }>(`/api/audit?${p.toString()}`)
      .then((res) => setEvents(res.events))
      .catch(() => {});
  }, [action, q]);

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-teal-800">
            <ShieldAlert className="w-4 h-4" />
            <span>Immutable Compliance Ledger · Strictly Read-Only</span>
          </div>
          <h1 className="font-display text-lg font-semibold text-[#0B1F3A] mt-0.5">
            Audit &amp; Accountability Trail
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Captures logins, logouts, data reuse decisions, imports, approvals, report generation, and permission changes with previous/new values.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter by user or record..."
            className="px-3 py-1.5 border border-slate-300 rounded w-48"
          />
          <select value={action} onChange={(e) => setAction(e.target.value)} className="px-3 py-1.5 border border-slate-300 rounded bg-white">
            <option value="All">All Actions</option>
            <option value="USER_LOGIN">USER_LOGIN</option>
            <option value="DATA_REUSE_ASSESSMENT">DATA_REUSE_ASSESSMENT</option>
            <option value="DATA_REQUEST_CREATED">DATA_REQUEST_CREATED</option>
            <option value="SUBMISSION_SUBMITTED">SUBMISSION_SUBMITTED</option>
            <option value="WORKFLOW_APPROVED">WORKFLOW_APPROVED</option>
            <option value="REPORT_GENERATED">REPORT_GENERATED</option>
            <option value="EXCEL_BULK_IMPORT_COMMITTED">EXCEL_BULK_IMPORT_COMMITTED</option>
          </select>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-3 font-medium">Timestamp</th>
                <th className="py-2.5 px-3 font-medium">User &amp; Role</th>
                <th className="py-2.5 px-3 font-medium">Action</th>
                <th className="py-2.5 px-3 font-medium">Related Record</th>
                <th className="py-2.5 px-3 font-medium">Description &amp; Diff</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {events.map((ev) => (
                <tr key={ev.id} className="hover:bg-slate-50">
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                    {ev.createdAt.slice(0, 19).replace('T', ' ')}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-900">{ev.userName}</div>
                    <div className="font-mono text-[11px] text-slate-500">{ev.userRole}</div>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-teal-800 whitespace-nowrap">{ev.action}</td>
                  <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">{ev.relatedRecord}</td>
                  <td className="py-2.5 px-3 text-slate-700">
                    <div>{ev.description}</div>
                    {Boolean(ev.previousValue || ev.newValue) && (
                      <div className="font-mono text-[10px] text-slate-500 mt-1">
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

export function UserManagementView() {
  const [users, setUsers] = useState<Array<Record<string, unknown>>>([]);
  const [roles, setRoles] = useState<Array<{ code: string; name: string; description: string }>>([]);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    username: '',
    password: '',
    roleCode: 'ZONAL_OFFICER',
    department: 'Kirinyaga East Education Office',
    scopeLevel: 'zone',
    scopeCounty: 'Kirinyaga County',
    scopeSubCounty: 'Kirinyaga East',
    scopeZone: 'Baragwi',
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  function load() {
    apiFetch<{ users: Array<Record<string, unknown>>; roles: typeof roles }>('/api/users')
      .then((res) => {
        setUsers(res.users);
        setRoles(res.roles);
      })
      .catch(() => {});
  }

  useEffect(() => {
    load();
  }, []);

  async function toggleStatus(u: Record<string, unknown>) {
    setErrMsg(null);
    try {
      const next = u.status === 'active' ? 'suspended' : 'active';
      await apiFetch(`/api/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: next }),
      });
      load();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to update user status.');
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setErrMsg(null);
    try {
      const payload = {
        ...form,
        password: form.password.trim() || undefined,
      };
      const res = await apiFetch<{ id: string; ok: boolean; temporaryPassword?: string }>('/api/users', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setCreating(false);
      setMsg(
        res.temporaryPassword
          ? `Created user ${form.fullName}. One-time temporary password: ${res.temporaryPassword} (copy now — it will not be shown again).`
          : `Created user ${form.fullName} with the configured password.`
      );
      setForm({
        ...form,
        fullName: '',
        email: '',
        username: '',
        password: '',
      });
      load();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to create user account.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg font-semibold text-[#0B1F3A]">
            User, Role &amp; Geographical Scope Management
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Enforces least-privilege role permissions paired with strict County, Sub-County, Zonal, or Institution boundaries.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating(!creating)}
          className="px-3.5 py-2 bg-[#0B1F3A] text-white text-xs font-medium rounded flex items-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add User Account</span>
        </button>
      </div>

      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-900 font-medium">{msg}</div>}
      {errMsg && <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">{errMsg}</div>}

      {creating && (
        <form onSubmit={handleCreate} className="bg-white border border-slate-200 rounded-lg p-5 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <input type="text" placeholder="Full Name" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="px-3 py-2 border border-slate-300 rounded" required />
          <input type="email" placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="px-3 py-2 border border-slate-300 rounded" required />
          <input type="text" placeholder="Username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} className="px-3 py-2 border border-slate-300 rounded" required />
          <select value={form.roleCode} onChange={(e) => setForm({ ...form, roleCode: e.target.value })} className="px-3 py-2 border border-slate-300 rounded bg-white">
            {roles.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
          </select>
          <select value={form.scopeLevel} onChange={(e) => setForm({ ...form, scopeLevel: e.target.value })} className="px-3 py-2 border border-slate-300 rounded bg-white">
            <option value="national">National</option>
            <option value="county">County</option>
            <option value="sub_county">Sub-County</option>
            <option value="zone">Zone</option>
            <option value="institution">Institution</option>
          </select>
          <select value={form.scopeZone} onChange={(e) => setForm({ ...form, scopeZone: e.target.value })} className="px-3 py-2 border border-slate-300 rounded bg-white">
            <option value="Kabare">Kabare Zone</option>
            <option value="Baragwi">Baragwi Zone</option>
            <option value="Ngariama">Ngariama Zone</option>
            <option value="Kianyaga">Kianyaga Zone</option>
          </select>
          <input
            type="password"
            minLength={8}
            placeholder="Initial Password (optional — leave blank to auto-generate)"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            className="sm:col-span-3 px-3 py-2 border border-slate-300 rounded"
          />
          <div className="sm:col-span-3 flex justify-end gap-2">
            <button type="button" onClick={() => setCreating(false)} className="px-3 py-1.5 border border-slate-300 rounded">Cancel</button>
            <button type="submit" className="px-4 py-1.5 bg-teal-700 text-white rounded font-medium">Create Account</button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-3 font-medium">User</th>
                <th className="py-2.5 px-3 font-medium">Designation &amp; Role</th>
                <th className="py-2.5 px-3 font-medium">Geographical / Data Scope</th>
                <th className="py-2.5 px-3 font-medium">Email Status</th>
                <th className="py-2.5 px-3 font-medium">Last Login</th>
                <th className="py-2.5 px-3 font-medium">Account</th>
                <th className="py-2.5 px-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={String(u.id)} className="hover:bg-slate-50">
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-900">{String(u.full_name)}</div>
                    <div className="font-mono text-[11px] text-slate-500">{String(u.username)} · {String(u.email)}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-800">{String(u.designation || u.role_name)}</div>
                    <div className="font-mono text-[10px] text-slate-500">{String(u.role_code)}</div>
                  </td>
                  <td className="py-2.5 px-3 text-slate-600">
                    {String(u.scope_level)} {u.scope_zone ? `· ${u.scope_zone}` : ''} {u.scope_institution_name ? `· ${u.scope_institution_name}` : ''}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px]">
                    {Boolean(u.email_verified) ? (
                      <span className="text-emerald-700 font-medium">Confirmed</span>
                    ) : (
                      <span className="text-amber-700 font-medium">Pending Email</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">
                    {u.last_login ? String(u.last_login).slice(0, 16).replace('T', ' ') : 'Never'}
                  </td>
                  <td className="py-2.5 px-3"><WorkflowStatusTag status={String(u.status)} /></td>
                  <td className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleStatus(u)}
                      className="px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-100 text-[11px] font-medium"
                    >
                      {u.status === 'active' ? 'Suspend' : 'Activate'}
                    </button>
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

export function SystemSettingsView() {
  const [freshnessDays, setFreshnessDays] = useState(180);
  const [periods, setPeriods] = useState('2025, 2026, 2027');
  const [areas, setAreas] = useState<Array<{ id: string; level: string; name: string; code: string }>>([]);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ settings: Record<string, unknown>; areas: typeof areas }>('/api/settings')
      .then((res) => {
        if (typeof res.settings.freshness_policy_days === 'number') {
          setFreshnessDays(res.settings.freshness_policy_days);
        }
        if (Array.isArray(res.settings.active_reporting_periods)) {
          setPeriods((res.settings.active_reporting_periods as string[]).join(', '));
        }
        setAreas(res.areas);
      })
      .catch(() => {});
  }, []);

  async function savePolicies(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ key: 'freshness_policy_days', value: freshnessDays }),
    });
    await apiFetch('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        key: 'active_reporting_periods',
        value: periods.split(',').map((s) => s.trim()).filter(Boolean),
      }),
    });
    setSaved('Governance policies updated and logged in audit trail.');
  }

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h1 className="font-display text-lg font-semibold text-[#0B1F3A]">
          System Settings &amp; Governance Configuration
        </h1>
        <p className="text-xs text-slate-600 mt-1">
          Configure Data Reuse Engine freshness policies, active reporting periods, administrative hierarchy, and external integration boundaries.
        </p>
      </div>

      {saved && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-900 font-medium">{saved}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <form onSubmit={savePolicies} className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
          <h2 className="font-display text-sm font-semibold text-slate-900">Data Reuse &amp; Reporting Policies</h2>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Default Dataset Freshness Threshold (Days)</label>
            <input
              type="number"
              min={30}
              max={730}
              value={freshnessDays}
              onChange={(e) => setFreshnessDays(Number(e.target.value) || 180)}
              className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Active Reporting Periods (comma-separated)</label>
            <input
              type="text"
              value={periods}
              onChange={(e) => setPeriods(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
            />
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-1 text-slate-600">
            <div className="font-semibold text-slate-800">External Government System Boundaries</div>
            <div>KEMIS / NEMIS / KNEC Connectors: <span className="font-mono text-amber-700">Pending Institutional Authorisation (Disabled)</span></div>
            <div>Data Protection Alignment: Kenya Data Protection Act principles (scoped access, synthetic demo records only).</div>
          </div>
          <button type="submit" className="px-4 py-2 bg-[#0B1F3A] text-white rounded font-medium flex items-center gap-1.5">
            <Save className="w-3.5 h-3.5" />
            <span>Save Governance Configuration</span>
          </button>
        </form>

        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
          <h2 className="font-display text-sm font-semibold text-slate-900">Configured Administrative Hierarchy</h2>
          <table className="w-full text-left border-collapse">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2 font-medium">Level</th>
                <th className="py-2 font-medium">Area Name</th>
                <th className="py-2 font-medium">Code</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {areas.map((a) => (
                <tr key={a.id}>
                  <td className="py-2 text-slate-600">{a.level}</td>
                  <td className="py-2 font-medium text-slate-900">{a.name}</td>
                  <td className="py-2 font-mono text-slate-600">{a.code}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
