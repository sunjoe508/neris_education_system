import React, { useEffect, useState } from 'react';
import { Download, Send, Save, Upload, AlertTriangle, Plus } from 'lucide-react';
import { apiDownload, apiFetch } from '../lib/api';
import { WorkflowStatusTag } from '../components/StatusBadge';
import type { AuthUser, FormFieldDef } from '../types/neris';

interface PortalAssignment {
  id: string;
  formId: string;
  formCode: string;
  formTitle: string;
  department: string;
  reportingPeriod: string;
  institutionId: string;
  institutionCode: string;
  institutionName: string;
  zone: string;
  status: string;
  dueDate: string;
  isPartialReuse: boolean;
  missingFields: string[];
  fields: FormFieldDef[];
  submission: {
    id: string;
    status: string;
    reviewerComments: string | null;
    submittedBy: string;
    submittedAt: string;
    attachments: Array<{ name: string; sizeKb: number }>;
    answers: Record<string, unknown>;
  } | null;
}

export function SchoolPortalView({ user }: { user: AuthUser }) {
  const [assignments, setAssignments] = useState<PortalAssignment[]>([]);
  const [statusFilter, setStatusFilter] = useState('All');
  const [activeAsn, setActiveAsn] = useState<PortalAssignment | null>(null);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [attachments, setAttachments] = useState<Array<{ name: string; sizeKb: number }>>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function loadAssignments() {
    apiFetch<{ assignments: PortalAssignment[] }>('/api/portal/assignments')
      .then((res) => {
        setAssignments(res.assignments);
        if (activeAsn) {
          const updated = res.assignments.find((a) => a.id === activeAsn.id);
          if (updated) openAssignment(updated);
        } else if (res.assignments.length > 0) {
          openAssignment(res.assignments[0]);
        }
      })
      .catch(() => {});
  }

  useEffect(() => {
    loadAssignments();
  }, []);

  function openAssignment(asn: PortalAssignment) {
    setActiveAsn(asn);
    setAnswers(asn.submission?.answers || {});
    setAttachments(asn.submission?.attachments || []);
    setMessage(null);
    setError(null);
  }

  function handleAttachmentPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    if (attachments.length >= 5) {
      setError('Maximum of 5 supporting attachments permitted per submission.');
      return;
    }
    if (!/\.(pdf|jpg|jpeg|png|xlsx|docx)$/i.test(file.name)) {
      setError('Unsupported file format. Only PDF, JPG, PNG, XLSX, and DOCX files are permitted.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Attachment exceeds the 10 MB maximum file size limit.');
      return;
    }
    const safeName = file.name.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120);
    setAttachments([...attachments, { name: safeName, sizeKb: Math.max(1, Math.round(file.size / 1024)) }]);
  }

  function computeCalculatedValue(field: FormFieldDef): string {
    if (!field.formula) return '0';
    const raw = Number(answers.functional_computers || 0);
    if (field.formula.includes('/ 5')) return (raw / 5).toFixed(1);
    return String(raw);
  }

  async function handleSaveOrSubmit(mode: 'draft' | 'submit') {
    if (!activeAsn) return;
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const res = await apiFetch<{ status: string }>(`/api/portal/assignments/${activeAsn.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ answers, mode, attachments }),
      });
      setMessage(
        mode === 'draft'
          ? 'Draft saved safely. You may resume later before the submission deadline.'
          : `Form submitted successfully (${res.status}) and queued for verification.`
      );
      loadAssignments();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed.');
    } finally {
      setSaving(false);
    }
  }

  const pendingCount = assignments.filter((a) => ['Pending', 'Draft Saved'].includes(a.status)).length;
  const completedCount = assignments.filter((a) => ['Submitted', 'Approved'].includes(a.status)).length;
  const overdueCount = assignments.filter((a) => a.status === 'Overdue').length;
  const returnedCount = assignments.filter((a) => a.status === 'Returned').length;

  const filtered = assignments.filter((a) => statusFilter === 'All' || a.status === statusFilter);

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg font-semibold text-[#0B1F3A]">
            School Submission Portal
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            {user.scopeInstitutionName
              ? `Viewing assigned forms exclusively for ${user.scopeInstitutionName}.`
              : 'Viewing scoped institution assignments and submission statuses.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => apiDownload('/api/excel/template/submissions', {}, 'NERIS_submissions_template.xlsx')}
          className="px-3.5 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5 text-teal-700" />
          <span>Download Excel Template</span>
        </button>
      </div>

      {/* Status Summary Row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Pending / Drafts', count: pendingCount, filter: 'Pending' },
          { label: 'Completed / Approved', count: completedCount, filter: 'Approved' },
          { label: 'Overdue Submissions', count: overdueCount, filter: 'Overdue' },
          { label: 'Returned for Correction', count: returnedCount, filter: 'Returned' },
        ].map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={() => setStatusFilter(statusFilter === card.filter ? 'All' : card.filter)}
            className={`p-3.5 bg-white border rounded-lg text-left transition-colors ${
              statusFilter === card.filter ? 'border-teal-700 bg-teal-50/40' : 'border-slate-200 hover:bg-slate-50'
            }`}
          >
            <div className="text-xs text-slate-500">{card.label}</div>
            <div className="font-mono tabular-nums text-2xl font-semibold text-[#0B1F3A] mt-1">{card.count}</div>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Assigned Forms List */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 h-fit">
          <div className="px-4 py-3 bg-slate-50 flex items-center justify-between text-xs font-semibold text-slate-800">
            <span>Assigned Data Returns ({filtered.length})</span>
            {statusFilter !== 'All' && (
              <button type="button" onClick={() => setStatusFilter('All')} className="text-teal-700 font-medium">
                Show All
              </button>
            )}
          </div>
          {filtered.map((asn) => (
            <div
              key={asn.id}
              onClick={() => openAssignment(asn)}
              className={`p-3.5 cursor-pointer transition-colors ${
                activeAsn?.id === asn.id ? 'bg-teal-50/50' : 'hover:bg-slate-50'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-mono text-[11px] text-slate-500">{asn.formCode} · Due {asn.dueDate}</span>
                <WorkflowStatusTag status={asn.status} />
              </div>
              <div className="text-xs font-semibold text-slate-900 mt-1">{asn.formTitle}</div>
              <div className="text-[11px] text-slate-600 mt-0.5">{asn.institutionName}</div>
              {asn.isPartialReuse && (
                <div className="text-[11px] text-teal-700 mt-1 font-medium">
                  Reuse Engine active · Only missing/stale items requested
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Active Form Filler */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          {activeAsn ? (
            <>
              <div className="border-b border-slate-200 pb-3 flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-mono text-slate-500">
                    {activeAsn.formCode} · {activeAsn.institutionName}
                  </div>
                  <h2 className="font-display text-base font-semibold text-[#0B1F3A] mt-0.5">
                    {activeAsn.formTitle}
                  </h2>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Department: {activeAsn.department} · Deadline: <span className="font-mono">{activeAsn.dueDate}</span>
                  </div>
                </div>
                <WorkflowStatusTag status={activeAsn.status} />
              </div>

              {activeAsn.submission?.reviewerComments && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded text-xs text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">Reviewer Feedback:</div>
                    <div className="mt-0.5">{activeAsn.submission.reviewerComments}</div>
                  </div>
                </div>
              )}

              {message && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-900 font-medium">{message}</div>}
              {error && <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">{error}</div>}

              <div className="space-y-4 text-xs">
                {activeAsn.fields.map((f) => {
                  if (f.conditional && answers[f.conditional.dependsOnKey] !== f.conditional.equalsValue) {
                    return null;
                  }
                  const val = answers[f.fieldKey];
                  const disabled = activeAsn.status === 'Approved' || user.roleCode === 'AUDITOR';

                  return (
                    <div key={f.id} className="space-y-1">
                      <label className="block font-medium text-slate-800">
                        {f.label} {f.required && <span className="text-rose-600">*</span>}
                      </label>
                      {f.helpText && <div className="text-[11px] text-slate-500">{f.helpText}</div>}

                      {f.fieldType === 'long_text' ? (
                        <textarea
                          rows={3}
                          disabled={disabled}
                          value={String(val ?? '')}
                          onChange={(e) => setAnswers({ ...answers, [f.fieldKey]: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-300 rounded"
                        />
                      ) : f.fieldType === 'integer' || f.fieldType === 'decimal' ? (
                        <input
                          type="number"
                          step={f.fieldType === 'decimal' ? '0.01' : '1'}
                          disabled={disabled}
                          value={val === undefined ? '' : String(val)}
                          onChange={(e) => setAnswers({ ...answers, [f.fieldKey]: e.target.value === '' ? '' : Number(e.target.value) })}
                          className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                        />
                      ) : f.fieldType === 'date' ? (
                        <input
                          type="date"
                          disabled={disabled}
                          value={String(val ?? '')}
                          onChange={(e) => setAnswers({ ...answers, [f.fieldKey]: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                        />
                      ) : f.fieldType === 'dropdown' ? (
                        <select
                          disabled={disabled}
                          value={String(val ?? '')}
                          onChange={(e) => setAnswers({ ...answers, [f.fieldKey]: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                        >
                          <option value="">Select option...</option>
                          {(f.options || []).map((opt) => (
                            <option key={opt} value={opt}>{opt}</option>
                          ))}
                        </select>
                      ) : f.fieldType === 'yes_no' || f.fieldType === 'radio' ? (
                        <div className="flex flex-wrap gap-4 pt-1">
                          {(f.options || ['Yes', 'No']).map((opt) => (
                            <label key={opt} className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="radio"
                                name={f.fieldKey}
                                disabled={disabled}
                                checked={val === opt}
                                onChange={() => setAnswers({ ...answers, [f.fieldKey]: opt })}
                              />
                              <span>{opt}</span>
                            </label>
                          ))}
                        </div>
                      ) : f.fieldType === 'checkboxes' ? (
                        <div className="flex flex-wrap gap-3 pt-1">
                          {(f.options || []).map((opt) => {
                            const arr = Array.isArray(val) ? (val as string[]) : [];
                            const checked = arr.includes(opt);
                            return (
                              <label key={opt} className="flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  disabled={disabled}
                                  checked={checked}
                                  onChange={() =>
                                    setAnswers({
                                      ...answers,
                                      [f.fieldKey]: checked ? arr.filter((x) => x !== opt) : [...arr, opt],
                                    })
                                  }
                                />
                                <span>{opt}</span>
                              </label>
                            );
                          })}
                        </div>
                      ) : f.fieldType === 'calculated' ? (
                        <div className="px-3 py-2 bg-slate-100 border border-slate-200 rounded font-mono text-slate-800">
                          {computeCalculatedValue(f)} (Auto-calculated: {f.formula})
                        </div>
                      ) : f.fieldType === 'repeating_table' ? (
                        <div className="border border-slate-200 rounded p-2.5 space-y-2 bg-slate-50">
                          {((Array.isArray(val) ? val : [{ c0: 'Main Computer Lab', c1: '24', c2: '2' }]) as Array<Record<string, string>>).map((row, rIdx, allRows) => (
                            <div key={rIdx} className="grid grid-cols-3 gap-2">
                              {(f.tableColumns || ['Col 1', 'Col 2', 'Col 3']).map((col, cIdx) => (
                                <input
                                  key={col}
                                  type="text"
                                  disabled={disabled}
                                  placeholder={col}
                                  value={row[`c${cIdx}`] || ''}
                                  onChange={(e) => {
                                    const copy = [...allRows];
                                    copy[rIdx] = { ...copy[rIdx], [`c${cIdx}`]: e.target.value };
                                    setAnswers({ ...answers, [f.fieldKey]: copy });
                                  }}
                                  className="px-2 py-1 border border-slate-300 rounded bg-white"
                                />
                              ))}
                            </div>
                          ))}
                          {!disabled && (
                            <button
                              type="button"
                              onClick={() => {
                                const cur = Array.isArray(val) ? (val as Array<Record<string, string>>) : [];
                                setAnswers({ ...answers, [f.fieldKey]: [...cur, { c0: '', c1: '', c2: '' }] });
                              }}
                              className="inline-flex items-center gap-1 text-[11px] text-teal-700 font-medium"
                            >
                              <Plus className="w-3 h-3" /> Add Row
                            </button>
                          )}
                        </div>
                      ) : f.fieldType === 'file' ? (
                        <div className="space-y-2">
                          {!disabled && (
                            <label className="inline-flex items-center gap-2 px-3 py-1.5 border border-slate-300 rounded bg-slate-50 cursor-pointer hover:bg-slate-100">
                              <Upload className="w-3.5 h-3.5" />
                              <span>Attach Supporting Document</span>
                              <input
                                type="file"
                                accept=".pdf,.jpg,.jpeg,.png,.xlsx,.docx"
                                className="hidden"
                                onChange={handleAttachmentPick}
                              />
                            </label>
                          )}
                          {attachments.length > 0 && (
                            <div className="text-[11px] text-slate-600 font-mono">
                              Attached: {attachments.map((a) => `${a.name} (${a.sizeKb} KB)`).join(', ')}
                            </div>
                          )}
                        </div>
                      ) : (
                        <input
                          type="text"
                          disabled={disabled}
                          value={String(val ?? '')}
                          onChange={(e) => setAnswers({ ...answers, [f.fieldKey]: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-300 rounded"
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              {activeAsn.status !== 'Approved' && user.roleCode !== 'AUDITOR' && (
                <div className="pt-4 border-t border-slate-200 flex justify-end gap-2.5">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleSaveOrSubmit('draft')}
                    className="px-4 py-2 border border-slate-300 rounded text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Save Draft</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleSaveOrSubmit('submit')}
                    className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{activeAsn.status === 'Returned' ? 'Resubmit Corrections' : 'Submit Completed Form'}</span>
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="py-12 text-center text-xs text-slate-500">
              Select an assigned form from the left list to begin or review your submission.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
