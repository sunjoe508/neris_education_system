import React, { useEffect, useState } from 'react';
import { Plus, Trash2, ArrowUp, ArrowDown, Eye, Copy, Save, GitBranch } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { WorkflowStatusTag } from '../components/StatusBadge';
import type { AuthUser, FormDefinitionItem, FormFieldDef, FormFieldType, FormLifecycleStatus } from '../types/neris';

const FIELD_TYPES: Array<{ value: FormFieldType; label: string }> = [
  { value: 'short_text', label: 'Short Text' },
  { value: 'long_text', label: 'Long Text' },
  { value: 'integer', label: 'Integer' },
  { value: 'decimal', label: 'Decimal' },
  { value: 'date', label: 'Date' },
  { value: 'dropdown', label: 'Dropdown' },
  { value: 'radio', label: 'Radio Buttons' },
  { value: 'checkboxes', label: 'Checkboxes' },
  { value: 'yes_no', label: 'Yes / No' },
  { value: 'file', label: 'File Attachment' },
  { value: 'calculated', label: 'Calculated Field' },
  { value: 'repeating_table', label: 'Repeating Table' },
];

const LIFECYCLE_STEPS: FormLifecycleStatus[] = [
  'DRAFT',
  'PREVIEW',
  'APPROVAL',
  'PUBLISHED',
  'OPEN FOR SUBMISSION',
  'CLOSED',
  'ARCHIVED',
];

export function FormBuilderView({ user }: { user: AuthUser }) {
  const [forms, setForms] = useState<FormDefinitionItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState(false);

  // Editable form state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [reportingPeriod, setReportingPeriod] = useState('2026');
  const [deadline, setDeadline] = useState('2026-12-30');
  const [targetZones, setTargetZones] = useState<string[]>(['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga']);
  const [fields, setFields] = useState<FormFieldDef[]>([]);
  const [meaningChanged, setMeaningChanged] = useState(false);
  const [changeSummary, setChangeSummary] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const canBuild = user.permissions.includes('forms.build');

  function loadForms(selectId?: string) {
    apiFetch<{ forms: FormDefinitionItem[] }>('/api/forms')
      .then((res) => {
        setForms(res.forms);
        const target = selectId
          ? res.forms.find((f) => f.id === selectId)
          : res.forms.find((f) => f.id === selectedId) || res.forms[0];
        if (target) {
          selectForm(target);
        }
      })
      .catch(() => {});
  }

  useEffect(() => {
    loadForms();
  }, []);

  function selectForm(f: FormDefinitionItem) {
    setSelectedId(f.id);
    setTitle(f.title);
    setDescription(f.description);
    setReportingPeriod(f.reportingPeriod);
    setDeadline(f.deadline);
    setTargetZones(f.targetZones);
    setFields(f.fields);
    setMeaningChanged(false);
    setChangeSummary('');
    setFeedback(null);
  }

  function startNewForm() {
    setSelectedId('NEW');
    setTitle('New Education Collection Form');
    setDescription('Draft form created with NERIS No-Code Form Builder.');
    setReportingPeriod('2026');
    setDeadline('2026-12-30');
    setTargetZones(['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga']);
    setFields([
      {
        id: 'new-1',
        fieldKey: 'institution_status_confirm',
        label: 'Confirm institution profile details are accurate',
        fieldType: 'yes_no',
        required: true,
        options: ['Yes', 'No'],
        sortOrder: 1,
      },
    ]);
    setPreviewMode(false);
    setFeedback(null);
  }

  function addField(fieldType: FormFieldType) {
    const idx = fields.length + 1;
    const newField: FormFieldDef = {
      id: `tmp-${Date.now()}-${idx}`,
      fieldKey: `field_${idx}_${fieldType}`,
      label: `Question ${idx} (${FIELD_TYPES.find((t) => t.value === fieldType)?.label})`,
      fieldType,
      required: false,
      options: ['dropdown', 'radio', 'checkboxes'].includes(fieldType)
        ? ['Option A', 'Option B', 'Option C']
        : fieldType === 'yes_no'
        ? ['Yes', 'No']
        : undefined,
      tableColumns: fieldType === 'repeating_table' ? ['Item', 'Quantity', 'Condition'] : undefined,
      formula: fieldType === 'calculated' ? 'functional_computers / 5' : undefined,
      sortOrder: idx,
    };
    setFields([...fields, newField]);
  }

  function moveField(idx: number, dir: -1 | 1) {
    const next = [...fields];
    const swapIdx = idx + dir;
    if (swapIdx < 0 || swapIdx >= next.length) return;
    [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
    setFields(next.map((f, i) => ({ ...f, sortOrder: i + 1 })));
  }

  async function saveForm() {
    setFeedback(null);
    if (selectedId === 'NEW') {
      const res = await apiFetch<{ id: string; code: string }>('/api/forms', {
        method: 'POST',
        body: JSON.stringify({
          title,
          description,
          reportingPeriod,
          deadline,
          targetZones,
          fields,
          changeSummary: changeSummary || 'Initial draft',
        }),
      });
      setFeedback(`Created new form ${res.code} (v1 DRAFT).`);
      loadForms(res.id);
    } else if (selectedId) {
      const res = await apiFetch<{ versionNumber: number }>(`/api/forms/${selectedId}/version`, {
        method: 'PUT',
        body: JSON.stringify({
          title,
          description,
          deadline,
          targetZones,
          fields,
          meaningChanged,
          changeSummary: changeSummary || 'Updated form fields',
        }),
      });
      setFeedback(`Saved form configuration (active version v${res.versionNumber}).`);
      loadForms(selectedId);
    }
  }

  async function duplicateCurrent() {
    if (!selectedId || selectedId === 'NEW') return;
    const res = await apiFetch<{ id: string; code: string }>('/api/forms', {
      method: 'POST',
      body: JSON.stringify({
        title: `${title} (Copy)`,
        description,
        reportingPeriod,
        deadline,
        targetZones,
        fields,
        changeSummary: 'Duplicated from existing form definition',
      }),
    });
    setFeedback(`Duplicated form as ${res.code} (v1 DRAFT).`);
    loadForms(res.id);
  }

  async function transitionLifecycle(nextStatus: FormLifecycleStatus) {
    if (!selectedId || selectedId === 'NEW') return;
    await apiFetch(`/api/forms/${selectedId}/lifecycle`, {
      method: 'PATCH',
      body: JSON.stringify({ lifecycleStatus: nextStatus }),
    });
    setFeedback(`Form lifecycle transitioned to ${nextStatus}.`);
    loadForms(selectedId);
  }

  const activeForm = forms.find((f) => f.id === selectedId);

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg font-semibold text-[#0B1F3A]">
            No-Code Dynamic Form Builder &amp; Version Control
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Supports 12 field types, validation rules, conditional logic, live preview, and version-controlled lifecycle governance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setPreviewMode(!previewMode)}
            className="px-3 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 flex items-center gap-1.5"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>{previewMode ? 'Back to Designer' : 'Preview Form'}</span>
          </button>
          {canBuild && (
            <>
              <button
                type="button"
                onClick={duplicateCurrent}
                disabled={!activeForm}
                className="px-3 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 flex items-center gap-1.5 disabled:opacity-40"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Duplicate</span>
              </button>
              <button
                type="button"
                onClick={startNewForm}
                className="px-3.5 py-2 text-xs font-medium bg-[#0B1F3A] text-white rounded flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Form</span>
              </button>
            </>
          )}
        </div>
      </div>

      {feedback && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-900 font-medium">
          {feedback}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Form Definitions Sidebar */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 h-fit">
          <div className="px-4 py-3 font-display text-xs font-semibold text-slate-800 bg-slate-50">
            Form Definitions ({forms.length})
          </div>
          {forms.map((f) => (
            <div
              key={f.id}
              onClick={() => selectForm(f)}
              className={`p-3.5 cursor-pointer transition-colors ${
                selectedId === f.id ? 'bg-teal-50/50' : 'hover:bg-slate-50'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs font-mono text-slate-500">
                  {f.code} · v{f.currentVersion}
                </div>
                <WorkflowStatusTag status={f.lifecycleStatus} />
              </div>
              <div className="text-xs font-semibold text-slate-900 mt-1">{f.title}</div>
              <div className="text-[11px] text-slate-500 mt-1">
                {f.fields.length} questions · Due {f.deadline}
              </div>
            </div>
          ))}
        </div>

        {/* Builder / Preview Canvas */}
        <div className="lg:col-span-8 space-y-4">
          {/* Lifecycle Governance Bar */}
          {activeForm && (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800">
                  Form Lifecycle Stage (Version v{activeForm.currentVersion})
                </span>
                <span className="text-slate-500">
                  Changing published question meanings automatically creates a new version
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {LIFECYCLE_STEPS.map((st) => {
                  const current = activeForm.lifecycleStatus === st;
                  return (
                    <button
                      key={st}
                      type="button"
                      disabled={!canBuild}
                      onClick={() => transitionLifecycle(st)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors ${
                        current
                          ? 'bg-teal-700 text-white border-teal-700'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {st}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {previewMode ? (
            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
              <div className="border-b border-slate-200 pb-3">
                <div className="text-xs font-mono text-teal-800">LIVE FORM PREVIEW · PERIOD {reportingPeriod}</div>
                <h2 className="font-display text-lg font-semibold text-[#0B1F3A] mt-0.5">{title}</h2>
                <p className="text-xs text-slate-600 mt-1">{description}</p>
              </div>
              <div className="space-y-4">
                {fields.map((f, i) => (
                  <div key={f.id} className="p-3 bg-slate-50 border border-slate-200 rounded text-xs space-y-1.5">
                    <div className="font-medium text-slate-900">
                      {i + 1}. {f.label} {f.required && <span className="text-rose-600">*</span>}
                    </div>
                    {f.helpText && <div className="text-[11px] text-slate-500">{f.helpText}</div>}
                    {f.conditional && (
                      <div className="text-[11px] font-mono text-teal-700">
                        Conditional: shown when {f.conditional.dependsOnKey} = "{f.conditional.equalsValue}"
                      </div>
                    )}
                    <div className="pt-1">
                      {f.fieldType === 'long_text' ? (
                        <textarea rows={2} disabled className="w-full p-2 border border-slate-300 rounded bg-white" placeholder="Long text response..." />
                      ) : f.fieldType === 'dropdown' ? (
                        <select disabled className="w-full p-2 border border-slate-300 rounded bg-white">
                          {(f.options || []).map((o) => <option key={o}>{o}</option>)}
                        </select>
                      ) : f.fieldType === 'yes_no' || f.fieldType === 'radio' ? (
                        <div className="flex gap-4">
                          {(f.options || ['Yes', 'No']).map((o) => (
                            <label key={o} className="flex items-center gap-1.5"><input type="radio" disabled /> {o}</label>
                          ))}
                        </div>
                      ) : f.fieldType === 'checkboxes' ? (
                        <div className="flex flex-wrap gap-3">
                          {(f.options || []).map((o) => (
                            <label key={o} className="flex items-center gap-1.5"><input type="checkbox" disabled /> {o}</label>
                          ))}
                        </div>
                      ) : f.fieldType === 'repeating_table' ? (
                        <div className="border border-slate-300 rounded bg-white p-2 text-[11px] text-slate-500">
                          Repeating Table Columns: {(f.tableColumns || []).join(' | ')}
                        </div>
                      ) : (
                        <input type="text" disabled className="w-full p-2 border border-slate-300 rounded bg-white" placeholder={`${f.fieldType} input`} />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              {/* Form Metadata */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Form Title</label>
                  <input
                    type="text"
                    value={title}
                    disabled={!canBuild}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Submission Deadline</label>
                  <input
                    type="date"
                    value={deadline}
                    disabled={!canBuild}
                    onChange={(e) => setDeadline(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded font-mono"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block font-medium text-slate-700 mb-1">Description</label>
                  <input
                    type="text"
                    value={description}
                    disabled={!canBuild}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded"
                  />
                </div>
              </div>

              {/* Add Field Toolbar */}
              {canBuild && (
                <div className="border-t border-b border-slate-200 py-3">
                  <div className="text-xs font-semibold text-slate-700 mb-2">Add Question Field Type:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {FIELD_TYPES.map((ft) => (
                      <button
                        key={ft.value}
                        type="button"
                        onClick={() => addField(ft.value)}
                        className="px-2.5 py-1 text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-800 rounded border border-slate-200"
                      >
                        + {ft.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Questions List */}
              <div className="space-y-3">
                {fields.map((f, idx) => (
                  <div key={f.id} className="p-3.5 border border-slate-200 rounded bg-slate-50/50 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-teal-800 font-medium">
                        #{idx + 1} · {f.fieldType} · key: {f.fieldKey}
                      </span>
                      {canBuild && (
                        <div className="flex items-center gap-1">
                          <button type="button" onClick={() => moveField(idx, -1)} className="p-1 border border-slate-200 rounded bg-white hover:bg-slate-100" title="Move Up">
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button type="button" onClick={() => moveField(idx, 1)} className="p-1 border border-slate-200 rounded bg-white hover:bg-slate-100" title="Move Down">
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setFields(fields.filter((_, i) => i !== idx))}
                            className="p-1 border border-rose-200 rounded bg-white hover:bg-rose-50 text-rose-700"
                            title="Delete Question"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <div className="sm:col-span-8">
                        <input
                          type="text"
                          value={f.label}
                          disabled={!canBuild}
                          onChange={(e) => {
                            const next = [...fields];
                            next[idx] = { ...f, label: e.target.value };
                            setFields(next);
                          }}
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white font-medium"
                        />
                      </div>
                      <div className="sm:col-span-4 flex items-center gap-3 px-2">
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={f.required}
                            disabled={!canBuild}
                            onChange={(e) => {
                              const next = [...fields];
                              next[idx] = { ...f, required: e.target.checked };
                              setFields(next);
                            }}
                          />
                          <span>Mandatory</span>
                        </label>
                      </div>
                    </div>

                    {f.options && (
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-0.5">Options (comma-separated)</label>
                        <input
                          type="text"
                          value={f.options.join(', ')}
                          disabled={!canBuild}
                          onChange={(e) => {
                            const next = [...fields];
                            next[idx] = { ...f, options: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) };
                            setFields(next);
                          }}
                          className="w-full px-2.5 py-1 border border-slate-300 rounded bg-white text-[11px]"
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {canBuild && (
                <div className="pt-3 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-1.5 text-slate-700">
                      <input
                        type="checkbox"
                        checked={meaningChanged}
                        onChange={(e) => setMeaningChanged(e.target.checked)}
                      />
                      <GitBranch className="w-3.5 h-3.5 text-teal-700" />
                      <span>Question meaning changed (create new version)</span>
                    </label>
                    <input
                      type="text"
                      value={changeSummary}
                      onChange={(e) => setChangeSummary(e.target.value)}
                      placeholder="Version change summary..."
                      className="px-2.5 py-1.5 border border-slate-300 rounded w-56"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={saveForm}
                    className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded font-medium flex items-center gap-1.5 shrink-0"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Save Draft / Version</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Version History Card */}
          {activeForm && activeForm.versions.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <h3 className="font-display text-xs font-semibold text-slate-800 mb-2">Form Version History</h3>
              <div className="divide-y divide-slate-100 text-xs">
                {activeForm.versions.map((v) => (
                  <div key={v.id} className="py-2 flex items-center justify-between gap-3">
                    <div>
                      <span className="font-mono font-semibold text-[#0B1F3A]">v{v.versionNumber}</span>
                      <span className="mx-2 text-slate-300">·</span>
                      <span className="text-slate-700">{v.changeSummary}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      {v.createdBy} · {v.createdAt.slice(0, 10)} · {v.isPublished ? 'Published' : 'Draft'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
