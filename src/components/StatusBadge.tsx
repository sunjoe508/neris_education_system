import React from 'react';
import {
  CheckCircle2,
  RefreshCw,
  AlertTriangle,
  Clock,
  ShieldAlert,
  Ban,
  HelpCircle,
  FileSearch,
} from 'lucide-react';
import type { ReuseDecisionStatus } from '../types/neris';

const REUSE_META: Record<
  ReuseDecisionStatus,
  { label: string; classes: string; icon: React.ReactNode }
> = {
  REUSABLE: {
    label: 'REUSABLE',
    classes: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />,
  },
  UPDATE_REQUIRED: {
    label: 'UPDATE_REQUIRED',
    classes: 'bg-amber-50 text-amber-800 border-amber-200',
    icon: <RefreshCw className="w-3.5 h-3.5 text-amber-700 shrink-0" />,
  },
  DEFINITION_CONFLICT: {
    label: 'DEFINITION_CONFLICT',
    classes: 'bg-rose-50 text-rose-800 border-rose-200',
    icon: <AlertTriangle className="w-3.5 h-3.5 text-rose-700 shrink-0" />,
  },
  PERIOD_CONFLICT: {
    label: 'PERIOD_CONFLICT',
    classes: 'bg-orange-50 text-orange-800 border-orange-200',
    icon: <Clock className="w-3.5 h-3.5 text-orange-700 shrink-0" />,
  },
  SCOPE_CONFLICT: {
    label: 'SCOPE_CONFLICT',
    classes: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    icon: <ShieldAlert className="w-3.5 h-3.5 text-indigo-700 shrink-0" />,
  },
  PERMISSION_DENIED: {
    label: 'PERMISSION_DENIED',
    classes: 'bg-slate-100 text-slate-800 border-slate-300',
    icon: <Ban className="w-3.5 h-3.5 text-slate-700 shrink-0" />,
  },
  NO_RECORD: {
    label: 'NO_RECORD',
    classes: 'bg-sky-50 text-sky-800 border-sky-200',
    icon: <HelpCircle className="w-3.5 h-3.5 text-sky-700 shrink-0" />,
  },
  REVIEW_REQUIRED: {
    label: 'REVIEW_REQUIRED',
    classes: 'bg-teal-50 text-teal-900 border-teal-200',
    icon: <FileSearch className="w-3.5 h-3.5 text-teal-700 shrink-0" />,
  },
};

export function ReuseStatusTag({ status }: { status: ReuseDecisionStatus }) {
  const meta = REUSE_META[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-mono font-medium border rounded whitespace-nowrap ${meta.classes}`}
    >
      {meta.icon}
      <span>{meta.label}</span>
    </span>
  );
}

export function WorkflowStatusTag({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  let cls = 'bg-slate-100 text-slate-700 border-slate-200';
  if (['approved', 'verified', 'active', 'published', 'open for submission', 'completed', 'valid'].includes(normalized)) {
    cls = 'bg-emerald-50 text-emerald-800 border-emerald-200';
  } else if (['pending', 'pending approval', 'pending verification', 'draft saved', 'in progress', 'approval', 'preview'].includes(normalized)) {
    cls = 'bg-amber-50 text-amber-800 border-amber-200';
  } else if (['overdue', 'rejected', 'returned', 'flagged', 'invalid', 'suspended', 'duplicate'].includes(normalized)) {
    cls = 'bg-rose-50 text-rose-800 border-rose-200';
  } else if (['submitted', 'draft'].includes(normalized)) {
    cls = 'bg-sky-50 text-sky-800 border-sky-200';
  }
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-xs font-medium border rounded whitespace-nowrap ${cls}`}>
      {status}
    </span>
  );
}
