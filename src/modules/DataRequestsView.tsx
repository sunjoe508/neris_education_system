import React, { useEffect, useState } from 'react';
import { FilePlus2, Cpu, Copy, CheckCircle2, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { ReuseStatusTag, WorkflowStatusTag } from '../components/StatusBadge';
import type { AuthUser, DataRequestItem, ReuseAssessmentReport } from '../types/neris';

const INDICATOR_CATALOG = [
  { indicatorKey: 'computer_lab_available', label: 'Computer Laboratory Available', definition: 'Dedicated functional computer laboratory present', unit: 'Boolean (Yes/No)', dataType: 'boolean' },
  { indicatorKey: 'functional_computers', label: 'Functional Computers Count', definition: 'Working desktop and laptop computers for learner instruction', unit: 'Units', dataType: 'integer' },
  { indicatorKey: 'internet_connected', label: 'Active Internet Connectivity', definition: 'Active broadband, fibre, or fixed LTE internet connection', unit: 'Boolean (Yes/No)', dataType: 'boolean' },
  { indicatorKey: 'internet_bandwidth_mbps', label: 'Internet Bandwidth Speed', definition: 'Measured download bandwidth capacity available to school', unit: 'Mbps', dataType: 'decimal' },
  { indicatorKey: 'total_enrolment', label: 'Total Student Enrolment', definition: 'Total active enrolled learners across all grades/forms', unit: 'Learners', dataType: 'integer' },
  { indicatorKey: 'permanent_classrooms', label: 'Permanent Classrooms', definition: 'Number of structurally sound permanent classrooms.', unit: 'Rooms', dataType: 'integer' },
  { indicatorKey: 'textbook_learner_ratio', label: 'Core Textbook Ratio', definition: 'Average number of core textbooks per learner.', unit: 'Ratio', dataType: 'decimal' },
];

export function DataRequestsView({
  user,
  openCreateInitially = false,
  onConsumedInitialCreate,
}: {
  user: AuthUser;
  openCreateInitially?: boolean;
  onConsumedInitialCreate?: () => void;
}) {
  const [requests, setRequests] = useState<DataRequestItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('All');
  const [wizardOpen, setWizardOpen] = useState(openCreateInitially);
  const [selectedRequest, setSelectedRequest] = useState<DataRequestItem | null>(null);

  // Create Request Wizard State
  const [step, setStep] = useState<1 | 2>(1);
  const [title, setTitle] = useState('');
  const [purpose, setPurpose] = useState('');
  const [reportingPeriod, setReportingPeriod] = useState('2026');
  const [deadline, setDeadline] = useState('2026-12-30');
  const [zones, setZones] = useState<string[]>(['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga']);
  const [categories, setCategories] = useState<string[]>(['Public Secondary', 'Junior School']);
  const [selectedIndicatorKeys, setSelectedIndicatorKeys] = useState<string[]>([
    'computer_lab_available',
    'functional_computers',
  ]);
  const [outputFormat, setOutputFormat] = useState('XLSX + PDF');
  const [classification, setClassification] = useState('Internal');

  const [previewReuse, setPreviewReuse] = useState<ReuseAssessmentReport | null>(null);
  const [loadingReuse, setLoadingReuse] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canCreate = user.permissions.includes('requests.create');

  useEffect(() => {
    if (openCreateInitially && canCreate) {
      setWizardOpen(true);
      onConsumedInitialCreate?.();
    }
  }, [openCreateInitially]);

  function loadRequests() {
    apiFetch<{ requests: DataRequestItem[] }>(`/api/requests?status=${encodeURIComponent(statusFilter)}`)
      .then((res) => {
        setRequests(res.requests);
        if (!selectedRequest && res.requests.length > 0) {
          setSelectedRequest(res.requests[0]);
        }
      })
      .catch(() => {});
  }

  useEffect(() => {
    loadRequests();
  }, [statusFilter]);

  function reuseFromTemplate(req: DataRequestItem) {
    setTitle(`${req.title} (Follow-up)`);
    setPurpose(req.purpose);
    setReportingPeriod(req.reportingPeriod);
    setZones(req.targetScope.zones.length ? req.targetScope.zones : ['Kabare', 'Baragwi']);
    setCategories(req.targetScope.categories.length ? req.targetScope.categories : ['Public Secondary']);
    setSelectedIndicatorKeys(req.requiredIndicators.map((i) => i.indicatorKey));
    setOutputFormat(req.outputFormat);
    setClassification(req.classification);
    setStep(1);
    setPreviewReuse(null);
    setWizardOpen(true);
  }

  async function runPrePublishReuseCheck() {
    if (!title.trim() || selectedIndicatorKeys.length === 0) {
      setError('Enter a request title and select at least one indicator.');
      return;
    }
    setError(null);
    setLoadingReuse(true);
    try {
      const indicators = INDICATOR_CATALOG.filter((i) => selectedIndicatorKeys.includes(i.indicatorKey));
      const res = await apiFetch<{ report: ReuseAssessmentReport }>('/api/reuse/assess', {
        method: 'POST',
        body: JSON.stringify({
          reportingPeriod,
          targetScope: { county: 'Kirinyaga County', subCounty: 'Kirinyaga East', zones, categories },
          requiredIndicators: indicators,
        }),
      });
      setPreviewReuse(res.report);
      setStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reuse evaluation failed.');
    } finally {
      setLoadingReuse(false);
    }
  }

  async function submitRequest(publishImmediately: boolean) {
    setSubmitting(true);
    setError(null);
    try {
      const indicators = INDICATOR_CATALOG.filter((i) => selectedIndicatorKeys.includes(i.indicatorKey));
      await apiFetch('/api/requests', {
        method: 'POST',
        body: JSON.stringify({
          title,
          purpose,
          reportingPeriod,
          targetScope: { county: 'Kirinyaga County', subCounty: 'Kirinyaga East', zones, categories },
          requiredIndicators: indicators,
          deadline,
          outputFormat,
          classification,
          publishImmediately,
        }),
      });
      setWizardOpen(false);
      setStep(1);
      setTitle('');
      setPurpose('');
      setPreviewReuse(null);
      loadRequests();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save data request.');
    } finally {
      setSubmitting(false);
    }
  }

  async function updateStatus(id: string, status: string) {
    await apiFetch(`/api/requests/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    loadRequests();
  }

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg font-semibold text-[#0B1F3A]">
            Data Request Register &amp; Reuse Gatekeeper
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Every new data request automatically executes the Data Reuse Engine before publishing to avoid duplicate collections.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded bg-white"
          >
            <option value="All">All Request Statuses</option>
            <option value="Draft">Draft</option>
            <option value="Pending Approval">Pending Approval</option>
            <option value="Approved">Approved</option>
            <option value="Published">Published</option>
            <option value="In Progress">In Progress</option>
            <option value="Completed">Completed</option>
            <option value="Closed">Closed</option>
          </select>
          {canCreate && (
            <button
              type="button"
              onClick={() => {
                setStep(1);
                setPreviewReuse(null);
                setWizardOpen(true);
              }}
              className="px-4 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded flex items-center gap-1.5 whitespace-nowrap"
            >
              <FilePlus2 className="w-4 h-4" />
              <span>Create Data Request</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
          {requests.map((req) => (
            <div
              key={req.id}
              onClick={() => setSelectedRequest(req)}
              className={`p-4 cursor-pointer transition-colors ${
                selectedRequest?.id === req.id ? 'bg-teal-50/50' : 'hover:bg-slate-50'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-mono text-slate-500">
                    {req.referenceCode} · Period {req.reportingPeriod} · {req.department}
                  </div>
                  <h3 className="font-display font-semibold text-sm text-slate-900 mt-0.5">{req.title}</h3>
                </div>
                <WorkflowStatusTag status={req.status} />
              </div>
              <p className="text-xs text-slate-600 mt-1.5 line-clamp-2">{req.purpose}</p>
              <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500">
                <span>
                  Owner: {req.ownerName} · Deadline: <span className="font-mono">{req.deadline}</span>
                </span>
                {canCreate && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      reuseFromTemplate(req);
                    }}
                    className="inline-flex items-center gap-1 text-teal-700 hover:underline font-medium"
                  >
                    <Copy className="w-3 h-3" />
                    <span>Reuse Template</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          {selectedRequest ? (
            <>
              <div className="border-b border-slate-200 pb-3 flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-mono text-slate-500">{selectedRequest.referenceCode}</div>
                  <h3 className="font-display font-semibold text-base text-[#0B1F3A]">{selectedRequest.title}</h3>
                </div>
                <WorkflowStatusTag status={selectedRequest.status} />
              </div>
              <p className="text-xs text-slate-600">{selectedRequest.purpose}</p>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">Reporting Period</div>
                  <div className="font-mono font-medium">{selectedRequest.reportingPeriod}</div>
                </div>
                <div>
                  <div className="text-slate-500">Submission Deadline</div>
                  <div className="font-mono font-medium">{selectedRequest.deadline}</div>
                </div>
                <div>
                  <div className="text-slate-500">Output Format</div>
                  <div className="font-medium">{selectedRequest.outputFormat}</div>
                </div>
                <div>
                  <div className="text-slate-500">Classification</div>
                  <div className="font-medium">{selectedRequest.classification}</div>
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-800 mb-1.5">Required Indicators</div>
                <div className="space-y-1.5">
                  {selectedRequest.requiredIndicators.map((ind) => (
                    <div key={ind.indicatorKey} className="p-2 bg-slate-50 border border-slate-200 rounded text-xs flex justify-between">
                      <span className="font-medium text-slate-800">{ind.label}</span>
                      <span className="font-mono text-slate-500">{ind.unit}</span>
                    </div>
                  ))}
                </div>
              </div>
              {selectedRequest.reuseSummary && (
                <div className="p-3 bg-teal-50/70 border border-teal-200 rounded text-xs">
                  <div className="font-semibold text-teal-900">
                    Pre-Publish Data Reuse Assessment: {selectedRequest.reuseSummary.reuseSavingsPercent}% Reusable
                  </div>
                  <div className="text-teal-800 mt-0.5">
                    {selectedRequest.reuseSummary.counts.REUSABLE} reusable checks · {selectedRequest.reuseSummary.estimatedHoursSaved} hrs saved
                  </div>
                </div>
              )}
              {canCreate && (
                <div className="pt-2 border-t border-slate-200 flex flex-wrap gap-2">
                  {selectedRequest.status === 'Draft' && (
                    <button
                      type="button"
                      onClick={() => updateStatus(selectedRequest.id, 'Pending Approval')}
                      className="px-3 py-1.5 bg-[#0B1F3A] text-white text-xs font-medium rounded"
                    >
                      Submit for Approval
                    </button>
                  )}
                  {selectedRequest.status === 'In Progress' && (
                    <button
                      type="button"
                      onClick={() => updateStatus(selectedRequest.id, 'Completed')}
                      className="px-3 py-1.5 bg-teal-700 text-white text-xs font-medium rounded"
                    >
                      Mark Completed
                    </button>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="text-xs text-slate-500 py-8 text-center">Select a request to view governance metadata.</div>
          )}
        </div>
      </div>

      {/* Create Data Request Wizard Modal (with mandatory Pre-Publish Reuse Engine Check) */}
      {wizardOpen && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-3xl w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="font-display font-semibold text-base text-[#0B1F3A]">
                  New Data Request — Step {step} of 2: {step === 1 ? 'Specify Request Scope & Indicators' : 'Pre-Publish Data Reuse Assessment'}
                </h2>
                <p className="text-xs text-slate-500">
                  NERIS checks existing central repository data before any new collection is published.
                </p>
              </div>
              <button type="button" onClick={() => setWizardOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            {error && <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">{error}</div>}

            {step === 1 ? (
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Request Title</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. 2026 Secondary ICT Lab Capacity Check"
                    className="w-full px-3 py-2 border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Purpose &amp; Policy Justification</label>
                  <textarea
                    rows={2}
                    value={purpose}
                    onChange={(e) => setPurpose(e.target.value)}
                    placeholder="Why is this data required and how will it inform decisions?"
                    className="w-full px-3 py-2 border border-slate-300 rounded"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Reporting Period</label>
                    <select value={reportingPeriod} onChange={(e) => setReportingPeriod(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded bg-white">
                      <option value="2026">2026</option>
                      <option value="2025">2025</option>
                      <option value="2027">2027</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Submission Deadline</label>
                    <input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded font-mono" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Output Format</label>
                    <select value={outputFormat} onChange={(e) => setOutputFormat(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded bg-white">
                      <option value="XLSX + PDF">XLSX + PDF</option>
                      <option value="DOCX + XLSX">DOCX + XLSX</option>
                      <option value="PPTX Briefing">PPTX Briefing</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Target Pilot Zones (Kirinyaga East)</label>
                  <div className="flex flex-wrap gap-2">
                    {['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga'].map((z) => {
                      const active = zones.includes(z);
                      return (
                        <button
                          key={z}
                          type="button"
                          onClick={() => setZones(active ? zones.filter((x) => x !== z) : [...zones, z])}
                          className={`px-3 py-1 rounded border font-medium ${active ? 'bg-teal-700 text-white border-teal-700' : 'bg-white text-slate-600 border-slate-300'}`}
                        >
                          {z}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Required Indicators &amp; Standard Definitions</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto p-1">
                    {INDICATOR_CATALOG.map((ind) => {
                      const checked = selectedIndicatorKeys.includes(ind.indicatorKey);
                      return (
                        <label key={ind.indicatorKey} className={`p-2 border rounded cursor-pointer flex items-start gap-2 ${checked ? 'border-teal-700 bg-teal-50/40' : 'border-slate-200'}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedIndicatorKeys(
                                checked
                                  ? selectedIndicatorKeys.filter((k) => k !== ind.indicatorKey)
                                  : [...selectedIndicatorKeys, ind.indicatorKey]
                              )
                            }
                            className="mt-0.5"
                          />
                          <div>
                            <div className="font-medium text-slate-900">{ind.label}</div>
                            <div className="text-[11px] text-slate-500 font-mono">{ind.unit}</div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                  <button type="button" onClick={() => setWizardOpen(false)} className="px-4 py-2 border border-slate-300 rounded text-slate-700">
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={runPrePublishReuseCheck}
                    disabled={loadingReuse}
                    className="px-4 py-2 bg-[#0B1F3A] text-white rounded font-medium flex items-center gap-2"
                  >
                    <Cpu className="w-4 h-4" />
                    <span>{loadingReuse ? 'Checking Repository...' : 'Run Data Reuse Engine'}</span>
                  </button>
                </div>
              </div>
            ) : (
              previewReuse && (
                <div className="space-y-4 text-xs">
                  <div className="p-4 bg-[#0B1F3A] text-white rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="text-teal-300 font-medium">Pre-Publish Reuse Engine Findings</div>
                      <div className="text-lg font-mono font-bold mt-0.5">
                        {previewReuse.reuseSavingsPercent}% Existing Data Reusable ({previewReuse.counts.REUSABLE} / {previewReuse.totalChecks} checks)
                      </div>
                    </div>
                    <div className="text-slate-300">
                      Estimated effort saved: <span className="font-mono text-white font-semibold">{previewReuse.estimatedHoursSaved} hrs</span>
                    </div>
                  </div>

                  <div className="border border-slate-200 rounded max-h-60 overflow-y-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="py-2 px-3">Institution</th>
                          <th className="py-2 px-3">Indicator</th>
                          <th className="py-2 px-3">Decision</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {previewReuse.rows.slice(0, 20).map((r, i) => (
                          <tr key={i}>
                            <td className="py-2 px-3 font-medium text-slate-900">{r.institutionName}</td>
                            <td className="py-2 px-3 text-slate-700">{r.indicatorLabel}</td>
                            <td className="py-2 px-3"><ReuseStatusTag status={r.decisionStatus} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap justify-between gap-2 pt-3 border-t border-slate-200">
                    <button type="button" onClick={() => setStep(1)} className="px-3.5 py-2 border border-slate-300 rounded text-slate-700">
                      Back to Parameters
                    </button>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => submitRequest(false)}
                        disabled={submitting}
                        className="px-4 py-2 border border-slate-300 rounded font-medium text-slate-800 hover:bg-slate-50"
                      >
                        Save as Draft
                      </button>
                      <button
                        type="button"
                        onClick={() => submitRequest(true)}
                        disabled={submitting}
                        className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded font-medium flex items-center gap-1.5"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Submit for Approval &amp; Publish</span>
                      </button>
                    </div>
                  </div>
                </div>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
