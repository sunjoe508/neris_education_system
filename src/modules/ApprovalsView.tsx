import React, { useEffect, useState } from 'react';
import { CheckCircle2, RotateCcw, XCircle } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { WorkflowStatusTag } from '../components/StatusBadge';
import type { ApprovalItem, AuthUser } from '../types/neris';

export function ApprovalsView({ user }: { user: AuthUser }) {
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [selected, setSelected] = useState<ApprovalItem | null>(null);
  const [comments, setComments] = useState('');
  const [filter, setFilter] = useState<'All' | 'Pending'>('All');
  const [feedback, setFeedback] = useState<string | null>(null);

  const canDecide = user.permissions.includes('approvals.decide');

  function loadApprovals() {
    apiFetch<{ approvals: ApprovalItem[] }>('/api/approvals')
      .then((res) => {
        setApprovals(res.approvals);
        if (selected) {
          const updated = res.approvals.find((a) => a.id === selected.id);
          if (updated) setSelected(updated);
        } else if (res.approvals.length > 0) {
          setSelected(res.approvals[0]);
        }
      })
      .catch(() => {});
  }

  useEffect(() => {
    loadApprovals();
  }, []);

  async function decide(decision: 'Approved' | 'Returned' | 'Rejected') {
    if (!selected) return;
    setFeedback(null);
    await apiFetch(`/api/approvals/${selected.id}/decide`, {
      method: 'POST',
      body: JSON.stringify({ decision, comments }),
    });
    setComments('');
    setFeedback(`Workflow item ${selected.id} marked as ${decision}.`);
    loadApprovals();
  }

  const visible = approvals.filter((a) => filter === 'All' || a.decision === 'Pending');

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg font-semibold text-[#0B1F3A]">
            Approvals &amp; Workflow Governance
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Human-in-the-loop review for data requests, form versions, school submissions, dataset verifications, and generated reports.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded border border-slate-200 text-xs shrink-0">
          <button
            type="button"
            onClick={() => setFilter('All')}
            className={`px-3 py-1.5 rounded font-medium ${filter === 'All' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
          >
            All ({approvals.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('Pending')}
            className={`px-3 py-1.5 rounded font-medium ${filter === 'Pending' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
          >
            Pending ({approvals.filter((a) => a.decision === 'Pending').length})
          </button>
        </div>
      </div>

      {feedback && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-900 font-medium">
          {feedback}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 h-fit">
          {visible.map((ap) => (
            <div
              key={ap.id}
              onClick={() => setSelected(ap)}
              className={`p-4 cursor-pointer transition-colors ${
                selected?.id === ap.id ? 'bg-teal-50/50' : 'hover:bg-slate-50'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-mono text-[11px] text-slate-500">
                  {ap.id} · {ap.entityType} · {ap.currentStage}
                </span>
                <WorkflowStatusTag status={ap.decision} />
              </div>
              <div className="text-xs font-semibold text-slate-900 mt-1">{ap.entityTitle}</div>
              <div className="text-[11px] text-slate-500 mt-1">
                Requested by {ap.requestedBy} · {ap.requestedAt.slice(0, 10)}
              </div>
            </div>
          ))}
        </div>

        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          {selected ? (
            <>
              <div className="border-b border-slate-200 pb-3 flex items-start justify-between gap-2">
                <div>
                  <div className="font-mono text-xs text-slate-500">
                    {selected.entityType} · {selected.entityId}
                  </div>
                  <h2 className="font-display text-base font-semibold text-[#0B1F3A] mt-0.5">
                    {selected.entityTitle}
                  </h2>
                </div>
                <WorkflowStatusTag status={selected.decision} />
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">Current Stage</div>
                  <div className="font-medium text-slate-900">{selected.currentStage}</div>
                </div>
                <div>
                  <div className="text-slate-500">Responsible Role</div>
                  <div className="font-mono text-slate-900">{selected.assignedRole}</div>
                </div>
                <div>
                  <div className="text-slate-500">Requested By</div>
                  <div className="text-slate-900">{selected.requestedBy}</div>
                </div>
                <div>
                  <div className="text-slate-500">Reviewed By</div>
                  <div className="text-slate-900">{selected.reviewerName || 'Awaiting review'}</div>
                </div>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded text-xs text-slate-700">
                {selected.comments}
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-800 mb-2">Approval History Timeline</h3>
                <div className="space-y-2 border-t border-slate-100 pt-2">
                  {selected.history.map((h, i) => (
                    <div key={i} className="text-xs flex items-start justify-between gap-3">
                      <div>
                        <span className="font-semibold text-slate-900">{h.stage}</span> · {h.actor} ({h.decision})
                        <div className="text-[11px] text-slate-500">{h.comment}</div>
                      </div>
                      <span className="font-mono text-[11px] text-slate-400 whitespace-nowrap">
                        {h.timestamp.slice(0, 10)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {canDecide && selected.decision === 'Pending' && (
                <div className="pt-3 border-t border-slate-200 space-y-3 text-xs">
                  <textarea
                    rows={2}
                    value={comments}
                    onChange={(e) => setComments(e.target.value)}
                    placeholder="Enter review comments, verification notes, or correction instructions..."
                    className="w-full px-3 py-2 border border-slate-300 rounded"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => decide('Approved')}
                      className="px-3.5 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded font-medium flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => decide('Returned')}
                      className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded font-medium flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Return for Correction</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => decide('Rejected')}
                      className="px-3.5 py-2 bg-rose-700 hover:bg-rose-800 text-white rounded font-medium flex items-center gap-1.5"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="py-12 text-center text-xs text-slate-500">Select a workflow item to inspect history and review.</div>
          )}
        </div>
      </div>
    </div>
  );
}
