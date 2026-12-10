import React, { useEffect, useState } from 'react';
import { Plus, Search, History, Edit3, FileSpreadsheet, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { WorkflowStatusTag } from '../components/StatusBadge';
import type { AuthUser, Institution, ModuleKey } from '../types/neris';

interface InstitutionsViewProps {
  user: AuthUser;
  onNavigate: (mod: ModuleKey) => void;
}

export function InstitutionsView({ user, onNavigate }: InstitutionsViewProps) {
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [zone, setZone] = useState('All');
  const [category, setCategory] = useState('All');
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Institution | null>(null);
  const [formState, setFormState] = useState({
    code: '',
    name: '',
    category: 'Public Secondary',
    level: 'Secondary',
    gender: 'Mixed',
    zone: 'Kabare',
    physicalLocation: '',
    contactEmail: '',
    contactPhone: '',
    headTeacher: '',
    status: 'Active',
  });

  const [historyTarget, setHistoryTarget] = useState<Institution | null>(null);
  const [historyRows, setHistoryRows] = useState<Array<{ id: string; change_type: string; summary: string; changed_by: string; changed_at: string }>>([]);

  const canManage = user.permissions.includes('institutions.manage');

  function fetchInstitutions() {
    setLoading(true);
    const params = new URLSearchParams({ zone, category, q });
    apiFetch<{ institutions: Institution[] }>(`/api/institutions?${params.toString()}`)
      .then((res) => {
        setInstitutions(res.institutions);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load institutions.'))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    fetchInstitutions();
  }, [zone, category, q]);

  function openNew() {
    setEditing(null);
    setFormState({
      code: `KE-KIR-E-${Math.floor(100 + Math.random() * 899)}`,
      name: '',
      category: 'Public Secondary',
      level: 'Secondary',
      gender: 'Mixed',
      zone: user.scopeZone || 'Kabare',
      physicalLocation: '',
      contactEmail: '',
      contactPhone: '+254 700 ',
      headTeacher: '',
      status: 'Active',
    });
    setModalOpen(true);
  }

  function openEdit(inst: Institution) {
    setEditing(inst);
    setFormState({
      code: inst.code,
      name: inst.name,
      category: inst.category,
      level: inst.level,
      gender: inst.gender,
      zone: inst.zone,
      physicalLocation: inst.physicalLocation,
      contactEmail: inst.contactEmail,
      contactPhone: inst.contactPhone,
      headTeacher: inst.headTeacher,
      status: inst.status,
    });
    setModalOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editing) {
        await apiFetch(`/api/institutions/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(formState),
        });
      } else {
        await apiFetch('/api/institutions', {
          method: 'POST',
          body: JSON.stringify(formState),
        });
      }
      setModalOpen(false);
      fetchInstitutions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed.');
    }
  }

  async function viewHistory(inst: Institution) {
    setHistoryTarget(inst);
    try {
      const res = await apiFetch<{ history: typeof historyRows }>(`/api/institutions/${inst.id}/history`);
      setHistoryRows(res.history);
    } catch {
      setHistoryRows([]);
    }
  }

  return (
    <div className="space-y-5">
      {/* Administrative Hierarchy Banner */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg font-semibold text-[#0B1F3A]">
            Geographical &amp; Institution Registry
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Hierarchy: Kenya → Kirinyaga County → Kirinyaga East Sub-County → Kabare / Baragwi / Ngariama / Kianyaga Zones (Synthetic Pilot Institutions)
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {user.permissions.includes('excel.use') && (
            <button
              type="button"
              onClick={() => onNavigate('excel')}
              className="px-3 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-teal-700" />
              <span>Import from Excel</span>
            </button>
          )}
          {canManage && (
            <button
              type="button"
              onClick={openNew}
              className="px-3.5 py-2 text-xs font-medium bg-[#0B1F3A] hover:bg-[#13315C] text-white rounded flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Register Institution</span>
            </button>
          )}
        </div>
      </div>

      {/* Filters Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by institution name, code, or head teacher..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded"
          />
        </div>

        <select
          value={zone}
          onChange={(e) => setZone(e.target.value)}
          className="px-3 py-1.5 text-xs border border-slate-300 rounded bg-white"
        >
          <option value="All">All Pilot Zones</option>
          <option value="Kabare">Kabare Zone</option>
          <option value="Baragwi">Baragwi Zone</option>
          <option value="Ngariama">Ngariama Zone</option>
          <option value="Kianyaga">Kianyaga Zone</option>
        </select>

        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="px-3 py-1.5 text-xs border border-slate-300 rounded bg-white"
        >
          <option value="All">All Categories</option>
          <option value="Public Secondary">Public Secondary</option>
          <option value="Junior School">Junior School</option>
          <option value="Public Primary">Public Primary</option>
          <option value="Vocational Training">Vocational Training</option>
        </select>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">
          {error}
        </div>
      )}

      {/* Registry Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-4 font-medium">Code</th>
                <th className="py-2.5 px-4 font-medium">Institution Name</th>
                <th className="py-2.5 px-4 font-medium">Category &amp; Level</th>
                <th className="py-2.5 px-4 font-medium">Zone</th>
                <th className="py-2.5 px-4 font-medium">Head Teacher &amp; Contact</th>
                <th className="py-2.5 px-4 font-medium">Status</th>
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    Loading scoped institutions...
                  </td>
                </tr>
              ) : institutions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No institutions match your current filter or geographical scope.
                  </td>
                </tr>
              ) : (
                institutions.map((inst) => (
                  <tr key={inst.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap">
                      {inst.code}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{inst.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {inst.physicalLocation} · {inst.gender}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-700">
                      <div>{inst.category}</div>
                      <div className="text-[11px] text-slate-500">{inst.level}</div>
                    </td>
                    <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                      <div>{inst.zone}</div>
                      <div className="text-[11px] text-slate-500">{inst.subCounty}</div>
                    </td>
                    <td className="py-3 px-4 text-slate-700">
                      <div>{inst.headTeacher}</div>
                      <div className="text-[11px] text-slate-500 font-mono">{inst.contactPhone}</div>
                    </td>
                    <td className="py-3 px-4">
                      <WorkflowStatusTag status={inst.status} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => viewHistory(inst)}
                          className="p-1.5 border border-slate-200 rounded hover:bg-slate-100 text-slate-600"
                          title="View History"
                        >
                          <History className="w-3.5 h-3.5" />
                        </button>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => openEdit(inst)}
                            className="p-1.5 border border-slate-200 rounded hover:bg-slate-100 text-slate-700"
                            title="Edit Profile"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Register / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-xl w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="font-display font-semibold text-base text-slate-900">
                {editing ? 'Edit Institution Profile' : 'Register Synthetic Institution'}
              </h2>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Unique Institution Code</label>
                <input
                  type="text"
                  value={formState.code}
                  disabled={Boolean(editing)}
                  onChange={(e) => setFormState({ ...formState, code: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded font-mono disabled:bg-slate-100"
                  required
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Zone (Kirinyaga East)</label>
                <select
                  value={formState.zone}
                  onChange={(e) => setFormState({ ...formState, zone: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white"
                >
                  <option value="Kabare">Kabare</option>
                  <option value="Baragwi">Baragwi</option>
                  <option value="Ngariama">Ngariama</option>
                  <option value="Kianyaga">Kianyaga</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Institution Name</label>
                <input
                  type="text"
                  value={formState.name}
                  onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                  placeholder="e.g. Kerugoya East Girls Secondary (Synthetic)"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded"
                  required
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Category</label>
                <select
                  value={formState.category}
                  onChange={(e) => setFormState({ ...formState, category: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white"
                >
                  <option value="Public Secondary">Public Secondary</option>
                  <option value="Junior School">Junior School</option>
                  <option value="Public Primary">Public Primary</option>
                  <option value="Private Secondary">Private Secondary</option>
                  <option value="Vocational Training">Vocational Training</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Level</label>
                <select
                  value={formState.level}
                  onChange={(e) => setFormState({ ...formState, level: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white"
                >
                  <option value="Primary">Primary</option>
                  <option value="Junior">Junior</option>
                  <option value="Secondary">Secondary</option>
                  <option value="TVET">TVET</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Gender Classification</label>
                <select
                  value={formState.gender}
                  onChange={(e) => setFormState({ ...formState, gender: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white"
                >
                  <option value="Mixed">Mixed</option>
                  <option value="Boys">Boys</option>
                  <option value="Girls">Girls</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Status</label>
                <select
                  value={formState.status}
                  onChange={(e) => setFormState({ ...formState, status: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white"
                >
                  <option value="Active">Active</option>
                  <option value="Pending Verification">Pending Verification</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Head Teacher / Principal</label>
                <input
                  type="text"
                  value={formState.headTeacher}
                  onChange={(e) => setFormState({ ...formState, headTeacher: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Physical Location</label>
                <input
                  type="text"
                  value={formState.physicalLocation}
                  onChange={(e) => setFormState({ ...formState, physicalLocation: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Contact Email</label>
                <input
                  type="email"
                  value={formState.contactEmail}
                  onChange={(e) => setFormState({ ...formState, contactEmail: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Contact Phone</label>
                <input
                  type="text"
                  value={formState.contactPhone}
                  onChange={(e) => setFormState({ ...formState, contactPhone: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded"
                />
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-3.5 py-2 border border-slate-300 rounded text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-[#0B1F3A] text-white rounded font-medium"
                >
                  {editing ? 'Save Profile Changes' : 'Register Institution'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Institution History Modal */}
      {historyTarget && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <div>
                <h3 className="font-display font-semibold text-sm text-slate-900">
                  Institution Profile History
                </h3>
                <div className="text-xs text-slate-500">
                  {historyTarget.name} ({historyTarget.code})
                </div>
              </div>
              <button type="button" onClick={() => setHistoryTarget(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
              {historyRows.map((h) => (
                <div key={h.id} className="py-2.5 text-xs">
                  <div className="flex items-center justify-between font-medium text-slate-900">
                    <span>{h.change_type}</span>
                    <span className="font-mono text-[11px] text-slate-500">{h.changed_at.slice(0, 10)}</span>
                  </div>
                  <p className="text-slate-600 mt-0.5">{h.summary}</p>
                  <div className="text-[11px] text-slate-400 mt-0.5">Changed by: {h.changed_by}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
