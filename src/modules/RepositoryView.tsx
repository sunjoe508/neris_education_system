import React, { useEffect, useState } from 'react';
import { Search, CheckCircle, Database } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { WorkflowStatusTag } from '../components/StatusBadge';
import type { AuthUser, DataRecordItem, Dataset } from '../types/neris';

export function RepositoryView({ user }: { user: AuthUser }) {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [records, setRecords] = useState<DataRecordItem[]>([]);
  const [selectedDataset, setSelectedDataset] = useState<Dataset | null>(null);

  const [q, setQ] = useState('');
  const [domain, setDomain] = useState('All');
  const [period, setPeriod] = useState('All');
  const [verification, setVerification] = useState('All');
  const [activeTab, setActiveTab] = useState<'datasets' | 'records'>('datasets');

  const canVerify = user.permissions.includes('repository.verify');

  function loadDatasets() {
    const p = new URLSearchParams({ q, domain, period, verification });
    apiFetch<{ datasets: Dataset[] }>(`/api/repository/datasets?${p.toString()}`)
      .then((res) => {
        setDatasets(res.datasets);
        if (!selectedDataset && res.datasets.length > 0) {
          setSelectedDataset(res.datasets[0]);
        }
      })
      .catch(() => {});
  }

  function loadRecords(datasetId = 'All') {
    const p = new URLSearchParams({ datasetId, q });
    apiFetch<{ records: DataRecordItem[] }>(`/api/repository/records?${p.toString()}`)
      .then((res) => setRecords(res.records))
      .catch(() => {});
  }

  useEffect(() => {
    loadDatasets();
    loadRecords(selectedDataset ? selectedDataset.id : 'All');
  }, [q, domain, period, verification]);

  async function verifyRecord(id: string) {
    try {
      await apiFetch(`/api/repository/records/${id}/verify`, { method: 'POST' });
      loadRecords(selectedDataset ? selectedDataset.id : 'All');
      loadDatasets();
    } catch {
      // handled
    }
  }

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg font-semibold text-[#0B1F3A]">
            Central Education Data Repository
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Discover verified education datasets, standard indicator definitions, reporting periods, and provenance before launching new collections.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded border border-slate-200 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('datasets')}
            className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
              activeTab === 'datasets' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Dataset Catalog ({datasets.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('records');
              loadRecords('All');
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
              activeTab === 'records' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Stored Indicator Records ({records.length})
          </button>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search datasets, indicator keys, or institutions..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded"
          />
        </div>
        <select value={domain} onChange={(e) => setDomain(e.target.value)} className="px-3 py-1.5 text-xs border border-slate-300 rounded bg-white">
          <option value="All">All Domains</option>
          <option value="ICT Connectivity">ICT Connectivity</option>
          <option value="Enrolment">Enrolment</option>
          <option value="Infrastructure">Infrastructure</option>
          <option value="Staffing">Staffing</option>
          <option value="Learning Resources">Learning Resources</option>
          <option value="Examinations">Examinations</option>
        </select>
        <select value={period} onChange={(e) => setPeriod(e.target.value)} className="px-3 py-1.5 text-xs border border-slate-300 rounded bg-white">
          <option value="All">All Periods</option>
          <option value="2026">2026</option>
          <option value="2025">2025</option>
        </select>
        <select value={verification} onChange={(e) => setVerification(e.target.value)} className="px-3 py-1.5 text-xs border border-slate-300 rounded bg-white">
          <option value="All">All Verification States</option>
          <option value="Verified">Verified</option>
          <option value="Pending Verification">Pending Verification</option>
        </select>
      </div>

      {activeTab === 'datasets' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Dataset List */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
            {datasets.map((ds) => {
              const isSelected = selectedDataset?.id === ds.id;
              return (
                <div
                  key={ds.id}
                  onClick={() => {
                    setSelectedDataset(ds);
                    loadRecords(ds.id);
                  }}
                  className={`p-4 cursor-pointer transition-colors ${
                    isSelected ? 'bg-teal-50/50' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-mono text-teal-800">{ds.code} · {ds.domain} · Period {ds.reportingPeriod}</div>
                      <h3 className="font-display font-semibold text-sm text-slate-900 mt-0.5">{ds.name}</h3>
                    </div>
                    <WorkflowStatusTag status={ds.verificationStatus} />
                  </div>
                  <p className="text-xs text-slate-600 mt-1.5">{ds.description}</p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                    <span>Owner: {ds.ownerName}</span>
                    <span>·</span>
                    <span>Source: {ds.sourceSystem}</span>
                    <span>·</span>
                    <span className="font-mono">v{ds.version}</span>
                    <span>·</span>
                    <span className="font-mono">{ds.recordCount ?? 0} scoped records</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Dataset Provenance & Indicator Definitions */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            {selectedDataset ? (
              <>
                <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-3">
                  <div>
                    <div className="text-xs font-mono text-slate-500">{selectedDataset.code}</div>
                    <h3 className="font-display font-semibold text-base text-[#0B1F3A]">{selectedDataset.name}</h3>
                  </div>
                  <Database className="w-5 h-5 text-teal-700 shrink-0" />
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500">Reporting Period</div>
                    <div className="font-mono font-medium text-slate-900">{selectedDataset.reportingPeriod}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Freshness Policy</div>
                    <div className="font-mono font-medium text-slate-900">{selectedDataset.freshnessDays} days</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Classification</div>
                    <div className="font-medium text-slate-900">{selectedDataset.classification}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Approval Status</div>
                    <div className="font-medium text-slate-900">{selectedDataset.approvalStatus}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Submission Date</div>
                    <div className="font-mono text-slate-700">{selectedDataset.submissionDate.slice(0, 10)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Last Updated</div>
                    <div className="font-mono text-slate-700">{selectedDataset.lastUpdatedAt.slice(0, 10)}</div>
                  </div>
                </div>

                <div className="border-t border-slate-200 pt-3">
                  <h4 className="text-xs font-semibold text-slate-800 mb-2">
                    Standard Indicator Definitions
                  </h4>
                  <div className="space-y-2.5">
                    {(selectedDataset.fields || []).map((f) => (
                      <div key={f.id} className="p-2.5 bg-slate-50 border border-slate-200 rounded text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-slate-900">{f.label}</span>
                          <span className="font-mono text-[11px] text-teal-800">{f.unit}</span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 mt-0.5">{f.indicatorKey} ({f.dataType})</div>
                        <p className="text-slate-600 mt-1">{f.definition}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <div className="text-xs text-slate-500 py-8 text-center">Select a dataset to view indicator definitions and version provenance.</div>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Institution</th>
                  <th className="py-2.5 px-3 font-medium">Zone</th>
                  <th className="py-2.5 px-3 font-medium">Indicator</th>
                  <th className="py-2.5 px-3 font-medium">Value &amp; Unit</th>
                  <th className="py-2.5 px-3 font-medium">Period</th>
                  <th className="py-2.5 px-3 font-medium">Freshness</th>
                  <th className="py-2.5 px-3 font-medium">Verification</th>
                  {canVerify && <th className="py-2.5 px-3 font-medium text-right">Steward</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {records.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-slate-900">{r.institutionName}</div>
                      <div className="font-mono text-[11px] text-slate-500">{r.institutionCode}</div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-700">{r.zone}</td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-slate-900">{r.indicatorLabel}</div>
                      <div className="font-mono text-[11px] text-slate-500">{r.indicatorKey}</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-900">
                      {r.valueText} <span className="text-slate-500">{r.unit}</span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700">{r.reportingPeriod}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">{r.freshnessDate}</td>
                    <td className="py-2.5 px-3">
                      <WorkflowStatusTag status={r.isVerified ? 'Verified' : 'Pending Verification'} />
                    </td>
                    {canVerify && (
                      <td className="py-2.5 px-3 text-right">
                        {!r.isVerified && (
                          <button
                            type="button"
                            onClick={() => verifyRecord(r.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-teal-700 text-white rounded text-[11px] font-medium hover:bg-teal-800"
                          >
                            <CheckCircle className="w-3 h-3" />
                            <span>Verify</span>
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
