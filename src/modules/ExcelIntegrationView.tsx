import React, { useState } from 'react';
import { Download, Upload, FileSpreadsheet, CheckCircle2, AlertCircle } from 'lucide-react';
import { apiDownload, apiFetch } from '../lib/api';
import { WorkflowStatusTag } from '../components/StatusBadge';
import type { AuthUser } from '../types/neris';

interface ValidationRow {
  rowNumber: number;
  raw: Record<string, string>;
  status: 'Valid' | 'Invalid' | 'Duplicate';
  errors: string[];
}

interface ValidationSummary {
  templateType: 'institutions' | 'submissions';
  totalRecords: number;
  validRecords: number;
  invalidRecords: number;
  duplicateRecords: number;
  missingFieldsCount: number;
  detectedColumns: string[];
  rows: ValidationRow[];
}

export function ExcelIntegrationView({ user }: { user: AuthUser }) {
  const [templateType, setTemplateType] = useState<'institutions' | 'submissions'>('submissions');
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileBase64, setFileBase64] = useState<string | null>(null);
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState<ValidationSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [commitMessage, setCommitMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const targetColumns =
    templateType === 'institutions'
      ? ['code', 'name', 'category', 'level', 'gender', 'zone', 'head_teacher', 'contact_email']
      : ['institution_code', 'computer_lab_available', 'functional_computers', 'internet_connected', 'internet_bandwidth_mbps'];

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setCommitMessage(null);
    setError(null);

    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      setFileBase64(base64);
      runValidation(base64, columnMapping);
    };
    reader.readAsDataURL(file);
  }

  async function runValidation(b64 = fileBase64, mapping = columnMapping) {
    if (!b64) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ summary: ValidationSummary }>('/api/excel/validate', {
        method: 'POST',
        body: JSON.stringify({ templateType, fileBase64: b64, columnMapping: mapping }),
      });
      setSummary(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Validation failed.');
    } finally {
      setLoading(false);
    }
  }

  async function downloadValidationReport() {
    if (!summary) return;
    await apiDownload(
      '/api/excel/validation-report',
      { method: 'POST', body: JSON.stringify({ summary }) },
      'NERIS_Validation_Report.xlsx'
    );
  }

  async function commitValidRows() {
    if (!summary) return;
    const validRows = summary.rows.filter((r) => r.status === 'Valid').map((r) => r.raw);
    if (validRows.length === 0) return;
    setLoading(true);
    try {
      const res = await apiFetch<{ importedCount: number }>('/api/excel/commit', {
        method: 'POST',
        body: JSON.stringify({ templateType, validRows }),
      });
      setCommitMessage(
        `Successfully imported ${res.importedCount} validated records. Invalid and duplicate rows were preserved in the validation report without silent discard.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk import failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-lg font-semibold text-[#0B1F3A]">
            Excel Template, Column Mapping &amp; Bulk Validation Engine
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Download official NERIS Excel templates, upload completed workbooks, inspect duplicate/missing/type errors, and export validation reports before importing.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={() => apiDownload('/api/excel/template/institutions', {}, 'NERIS_institutions_template.xlsx')}
            className="px-3 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-teal-700" />
            <span>Institutions Template (.xlsx)</span>
          </button>
          <button
            type="button"
            onClick={() => apiDownload('/api/excel/template/submissions', {}, 'NERIS_submissions_template.xlsx')}
            className="px-3 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-teal-700" />
            <span>ICT Submission Template (.xlsx)</span>
          </button>
        </div>
      </div>

      {/* Upload & Mapping Controls */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
        <div className="md:col-span-4 space-y-2 text-xs">
          <label className="block font-medium text-slate-700">1. Select Import Target</label>
          <select
            value={templateType}
            onChange={(e) => {
              setTemplateType(e.target.value as 'institutions' | 'submissions');
              setSummary(null);
            }}
            className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
          >
            <option value="submissions">Bulk ICT Form Submissions</option>
            <option value="institutions">Bulk Institution Profiles</option>
          </select>
        </div>

        <div className="md:col-span-8 space-y-2 text-xs">
          <label className="block font-medium text-slate-700">2. Upload Completed Excel Workbook (.xlsx)</label>
          <label className="flex items-center justify-between p-3 border border-dashed border-slate-300 rounded bg-slate-50 hover:bg-slate-100 cursor-pointer">
            <div className="flex items-center gap-2.5">
              <FileSpreadsheet className="w-5 h-5 text-teal-700" />
              <span className="text-slate-700 font-medium">
                {fileName ? `Selected: ${fileName}` : 'Choose an .xlsx workbook to validate (supports downloaded template or custom columns)'}
              </span>
            </div>
            <span className="px-3 py-1.5 bg-[#0B1F3A] text-white rounded font-medium flex items-center gap-1.5">
              <Upload className="w-3.5 h-3.5" />
              <span>Browse File</span>
            </span>
            <input type="file" accept=".xlsx" className="hidden" onChange={handleFileChange} />
          </label>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {commitMessage && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-900 font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{commitMessage}</span>
        </div>
      )}

      {loading && <div className="text-xs text-slate-500 p-4 bg-white border border-slate-200 rounded">Processing Excel workbook...</div>}

      {summary && (
        <div className="space-y-5">
          {/* Validation Summary Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {[
              { label: 'Total Records', val: summary.totalRecords, cls: 'text-[#0B1F3A]' },
              { label: 'Valid Records', val: summary.validRecords, cls: 'text-emerald-700' },
              { label: 'Invalid Records', val: summary.invalidRecords, cls: 'text-rose-700' },
              { label: 'Duplicate Records', val: summary.duplicateRecords, cls: 'text-amber-700' },
              { label: 'Missing Fields', val: summary.missingFieldsCount, cls: 'text-rose-700' },
            ].map((m) => (
              <div key={m.label} className="bg-white border border-slate-200 rounded-lg p-3.5">
                <div className="text-xs text-slate-500">{m.label}</div>
                <div className={`font-mono tabular-nums text-2xl font-semibold mt-1 ${m.cls}`}>{m.val}</div>
              </div>
            ))}
          </div>

          {/* Column Mapping */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xs font-semibold text-slate-800">
                Detected Excel Column Mapping
              </h3>
              <button
                type="button"
                onClick={() => runValidation(fileBase64, columnMapping)}
                className="px-3 py-1 text-xs bg-slate-100 hover:bg-slate-200 rounded font-medium text-slate-800"
              >
                Re-Validate Mapping
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              {summary.detectedColumns.map((col) => (
                <div key={col} className="p-2 bg-slate-50 border border-slate-200 rounded">
                  <div className="font-mono text-[11px] text-slate-500 truncate">Excel: {col}</div>
                  <select
                    value={columnMapping[col] || col}
                    onChange={(e) => setColumnMapping({ ...columnMapping, [col]: e.target.value })}
                    className="w-full mt-1 px-2 py-1 border border-slate-300 rounded bg-white text-[11px]"
                  >
                    <option value={col}>{col} (Auto)</option>
                    {targetColumns.map((tc) => (
                      <option key={tc} value={tc}>→ {tc}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>

          {/* Validation Detail Table + Actions */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <span className="font-display text-xs font-semibold text-slate-800">
                Row-by-Row Validation Results
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={downloadValidationReport}
                  className="px-3 py-1.5 border border-slate-300 rounded text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Validation Report (.xlsx)</span>
                </button>
                {user.roleCode !== 'AUDITOR' && summary.validRecords > 0 && (
                  <button
                    type="button"
                    onClick={commitValidRows}
                    className="px-3.5 py-1.5 bg-teal-700 hover:bg-teal-800 text-white rounded text-xs font-medium"
                  >
                    Import {summary.validRecords} Valid Record(s)
                  </button>
                )}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 px-3 font-medium">Row</th>
                    <th className="py-2 px-3 font-medium">Status</th>
                    <th className="py-2 px-3 font-medium">Record Data</th>
                    <th className="py-2 px-3 font-medium">Validation Errors</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.rows.map((r) => (
                    <tr key={r.rowNumber}>
                      <td className="py-2 px-3 font-mono text-slate-600">{r.rowNumber}</td>
                      <td className="py-2 px-3"><WorkflowStatusTag status={r.status} /></td>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-700 max-w-md truncate">
                        {JSON.stringify(r.raw)}
                      </td>
                      <td className="py-2 px-3 text-rose-700">
                        {r.errors.length > 0 ? r.errors.join('; ') : <span className="text-emerald-700">Passed all checks</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
