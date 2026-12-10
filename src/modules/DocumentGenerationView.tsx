import React, { useEffect, useState } from 'react';
import { FileOutput, Download } from 'lucide-react';
import { apiDownload, apiFetch } from '../lib/api';
import { WorkflowStatusTag } from '../components/StatusBadge';
import type { GeneratedReportItem } from '../types/neris';

export function DocumentGenerationView() {
  const [reports, setReports] = useState<GeneratedReportItem[]>([]);
  const [title, setTitle] = useState('Kirinyaga East ICT Readiness & Data Reuse Executive Brief');
  const [format, setFormat] = useState<'xlsx' | 'docx' | 'pdf' | 'pptx'>('pdf');
  const [reportingPeriod, setReportingPeriod] = useState('2026');
  const [zoneFilter, setZoneFilter] = useState('All');
  const [templateVersion, setTemplateVersion] = useState('NERIS-TPL-v2.0');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function loadReports() {
    apiFetch<{ reports: GeneratedReportItem[] }>('/api/documents')
      .then((res) => setReports(res.reports))
      .catch(() => {});
  }

  useEffect(() => {
    loadReports();
  }, []);

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    setGenerating(true);
    setError(null);
    try {
      await apiDownload(
        '/api/documents/generate',
        {
          method: 'POST',
          body: JSON.stringify({ title, format, reportingPeriod, zoneFilter, templateVersion }),
        },
        `NERIS_Report_${reportingPeriod}.${format}`
      );
      loadReports();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Report generation failed.');
    } finally {
      setGenerating(false);
    }
  }

  async function reDownload(r: GeneratedReportItem) {
    await apiDownload(
      '/api/documents/generate',
      {
        method: 'POST',
        body: JSON.stringify({
          title: r.title,
          format: r.format,
          reportingPeriod: r.reportingPeriod,
          zoneFilter: r.filters.zone || 'All',
          templateVersion: r.templateVersion,
          downloadOnlyId: r.id,
        }),
      },
      `NERIS_${r.id}.${r.format}`
    );
  }

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h1 className="font-display text-lg font-semibold text-[#0B1F3A]">
          Automated Document &amp; Report Generation Centre
        </h1>
        <p className="text-xs text-slate-600 mt-1">
          Generate downloadable Excel (.xlsx), Word (.docx), PDF (.pdf), and PowerPoint (.pptx) outputs embedded with reporting period, data-as-at date, provenance sources, template version, and prototype governance notices.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <form onSubmit={handleGenerate} className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-3.5 text-xs h-fit">
          <h2 className="font-display text-sm font-semibold text-slate-900">Configure New Output</h2>
          {error && <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-rose-800">{error}</div>}

          <div>
            <label className="block font-medium text-slate-700 mb-1">Report Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Output Format</label>
              <select value={format} onChange={(e) => setFormat(e.target.value as 'xlsx' | 'docx' | 'pdf' | 'pptx')} className="w-full px-3 py-2 border border-slate-300 rounded bg-white">
                <option value="xlsx">Excel Workbook (.xlsx)</option>
                <option value="docx">Word Document (.docx)</option>
                <option value="pdf">PDF Brief (.pdf)</option>
                <option value="pptx">PowerPoint Deck (.pptx)</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Reporting Period</label>
              <select value={reportingPeriod} onChange={(e) => setReportingPeriod(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded bg-white">
                <option value="2026">2026</option>
                <option value="2025">2025</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Zone Filter</label>
              <select value={zoneFilter} onChange={(e) => setZoneFilter(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded bg-white">
                <option value="All">All Pilot Zones</option>
                <option value="Kabare">Kabare</option>
                <option value="Baragwi">Baragwi</option>
                <option value="Ngariama">Ngariama</option>
                <option value="Kianyaga">Kianyaga</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Configurable Template</label>
              <select value={templateVersion} onChange={(e) => setTemplateVersion(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded bg-white">
                <option value="NERIS-TPL-v2.0">NERIS Standard Brief v2.0</option>
                <option value="NERIS-CONSOL-v2.0">Sub-County Consolidation v2.0</option>
              </select>
            </div>
          </div>

          <button
            type="submit"
            disabled={generating}
            className="w-full py-2.5 bg-[#0B1F3A] hover:bg-[#13315C] text-white font-medium rounded flex items-center justify-center gap-2"
          >
            <FileOutput className="w-4 h-4" />
            <span>{generating ? 'Building Document...' : `Generate & Download .${format.toUpperCase()}`}</span>
          </button>
        </form>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 font-display text-xs font-semibold text-slate-800">
            Generated Reports Register ({reports.length})
          </div>
          <div className="divide-y divide-slate-100">
            {reports.map((r) => (
              <div key={r.id} className="p-4 flex items-start justify-between gap-4 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-teal-800">{r.format.toUpperCase()}</span>
                    <span className="text-slate-300">·</span>
                    <span className="font-mono text-slate-500">{r.templateVersion}</span>
                    <span className="text-slate-300">·</span>
                    <WorkflowStatusTag status={r.approvalStatus} />
                  </div>
                  <div className="font-semibold text-slate-900">{r.title}</div>
                  <div className="text-[11px] text-slate-500">
                    Period {r.reportingPeriod} · Data as at {r.dataAsAt} · Prepared by {r.preparedBy}
                  </div>
                  <div className="text-[11px] text-slate-400">Sources: {r.sourcesText}</div>
                </div>
                <button
                  type="button"
                  onClick={() => reDownload(r)}
                  className="px-3 py-1.5 border border-slate-300 rounded hover:bg-slate-50 text-slate-700 font-medium flex items-center gap-1.5 shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
