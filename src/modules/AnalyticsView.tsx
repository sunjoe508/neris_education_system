import React, { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
  LineChart,
  Line,
} from 'recharts';
import { apiFetch } from '../lib/api';

interface AnalyticsResponse {
  summary: {
    registeredInstitutions: number;
    totalDatasets: number;
    verifiedDatasets: number;
    activeRequests: number;
    completedRequests: number;
    pendingSubmissions: number;
    overdueSubmissions: number;
    dataReuseRate: number;
    verifiedRecordsCount: number;
    totalRecordsCount: number;
  };
  zoneBreakdown: Array<{ zone: string; completed: number; pending: number; responseRate: number; reusableRate: number }>;
  requestsByDepartment: Array<{ department: string; count: number }>;
  monthlyTrends: Array<{ month: string; reused: number; newlyCollected: number }>;
  reuseVsCollection: Array<{ name: string; value: number }>;
  freshnessDistribution: Array<{ bucket: string; count: number }>;
}

const CHART_COLORS = ['#0F766E', '#D97706', '#0B1F3A', '#64748B'];

export function AnalyticsView() {
  const [period, setPeriod] = useState('All');
  const [zone, setZone] = useState('All');
  const [category, setCategory] = useState('All');
  const [data, setData] = useState<AnalyticsResponse | null>(null);

  useEffect(() => {
    const p = new URLSearchParams({ period, zone, category });
    apiFetch<AnalyticsResponse>(`/api/dashboard?${p.toString()}`)
      .then(setData)
      .catch(() => {});
  }, [period, zone, category]);

  if (!data) {
    return <div className="p-6 bg-white border border-slate-200 rounded text-xs text-slate-500">Loading calculated analytics...</div>;
  }

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg font-semibold text-[#0B1F3A]">
            Reporting &amp; Intelligence Analytics
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            All metrics and charts are dynamically calculated from repository records and submissions within your authorised geographical scope.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select value={period} onChange={(e) => setPeriod(e.target.value)} className="px-3 py-1.5 border border-slate-300 rounded bg-white">
            <option value="All">All Reporting Periods</option>
            <option value="2026">2026</option>
            <option value="2025">2025</option>
          </select>
          <select value={zone} onChange={(e) => setZone(e.target.value)} className="px-3 py-1.5 border border-slate-300 rounded bg-white">
            <option value="All">All Zones (Kirinyaga East)</option>
            <option value="Kabare">Kabare</option>
            <option value="Baragwi">Baragwi</option>
            <option value="Ngariama">Ngariama</option>
            <option value="Kianyaga">Kianyaga</option>
          </select>
          <select value={category} onChange={(e) => setCategory(e.target.value)} className="px-3 py-1.5 border border-slate-300 rounded bg-white">
            <option value="All">All Institution Categories</option>
            <option value="Public Secondary">Public Secondary</option>
            <option value="Junior School">Junior School</option>
            <option value="Public Primary">Public Primary</option>
            <option value="Vocational Training">Vocational Training</option>
          </select>
        </div>
      </div>

      {/* Calculated Indicators Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        {[
          { label: 'Institutions', val: data.summary.registeredInstitutions },
          { label: 'Datasets', val: data.summary.totalDatasets },
          { label: 'Verified Sets', val: data.summary.verifiedDatasets },
          { label: 'Active Req.', val: data.summary.activeRequests },
          { label: 'Pending Sub.', val: data.summary.pendingSubmissions },
          { label: 'Overdue Sub.', val: data.summary.overdueSubmissions },
          { label: 'Reuse Rate', val: `${data.summary.dataReuseRate}%` },
          { label: 'Quality Verified', val: `${data.summary.totalRecordsCount > 0 ? Math.round((data.summary.verifiedRecordsCount / data.summary.totalRecordsCount) * 100) : 0}%` },
        ].map((k) => (
          <div key={k.label} className="bg-white border border-slate-200 rounded-lg p-3">
            <div className="text-[11px] text-slate-500">{k.label}</div>
            <div className="font-mono tabular-nums text-lg font-semibold text-[#0B1F3A] mt-0.5">{k.val}</div>
          </div>
        ))}
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="font-display text-sm font-semibold text-slate-900 mb-3">Submissions by Zone</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.zoneBreakdown}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="zone" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip contentStyle={{ fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="completed" name="Completed" fill="#0F766E" radius={[3, 3, 0, 0]} />
                <Bar dataKey="pending" name="Pending / Overdue" fill="#D97706" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="font-display text-sm font-semibold text-slate-900 mb-3">Data Reuse vs. New Collection Split</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={data.reuseVsCollection} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={85} label>
                  {data.reuseVsCollection.map((_, idx) => (
                    <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="font-display text-sm font-semibold text-slate-900 mb-3">Data Requests by Department</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.requestsByDepartment} layout="vertical" margin={{ left: 30 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis type="number" tick={{ fontSize: 11 }} />
                <YAxis dataKey="department" type="category" width={140} tick={{ fontSize: 11 }} />
                <Tooltip contentStyle={{ fontSize: 12 }} />
                <Bar dataKey="count" name="Requests" fill="#0B1F3A" radius={[0, 3, 3, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="font-display text-sm font-semibold text-slate-900 mb-3">Dataset Freshness Distribution</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.freshnessDistribution}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="bucket" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip contentStyle={{ fontSize: 12 }} />
                <Bar dataKey="count" name="Repository Records" fill="#0F766E" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="font-display text-sm font-semibold text-slate-900 mb-3">Monthly Reporting &amp; Reuse Trends</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.monthlyTrends}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip contentStyle={{ fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="reused" name="Reused Existing Data" stroke="#0F766E" strokeWidth={2.5} />
                <Line type="monotone" dataKey="newlyCollected" name="Newly Collected" stroke="#0B1F3A" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
