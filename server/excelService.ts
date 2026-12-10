import ExcelJS from 'exceljs';

export interface ExcelValidationRow {
  rowNumber: number;
  raw: Record<string, string>;
  status: 'Valid' | 'Invalid' | 'Duplicate';
  errors: string[];
}

export interface ExcelValidationSummary {
  templateType: 'institutions' | 'submissions';
  totalRecords: number;
  validRecords: number;
  invalidRecords: number;
  duplicateRecords: number;
  missingFieldsCount: number;
  detectedColumns: string[];
  rows: ExcelValidationRow[];
}

const MAX_PARSED_ROWS = 2000;

export function sanitizeSpreadsheetCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function extractCellString(cellValue: ExcelJS.CellValue): string {
  if (cellValue === null || cellValue === undefined) return '';
  if (typeof cellValue === 'string' || typeof cellValue === 'number' || typeof cellValue === 'boolean') {
    return String(cellValue).trim();
  }
  if (cellValue instanceof Date) {
    return cellValue.toISOString().slice(0, 10);
  }
  if (typeof cellValue === 'object') {
    if ('result' in cellValue && cellValue.result !== undefined && cellValue.result !== null) {
      return String(cellValue.result).trim();
    }
    if ('text' in cellValue && typeof cellValue.text === 'string') {
      return cellValue.text.trim();
    }
    if ('richText' in cellValue && Array.isArray(cellValue.richText)) {
      return cellValue.richText.map((part) => part.text || '').join('').trim();
    }
  }
  return '';
}

export async function generateExcelTemplate(
  type: 'institutions' | 'submissions',
  sampleHeaders?: string[]
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(type === 'institutions' ? 'Institution_Import' : 'Submission_Return');

  if (type === 'institutions') {
    ws.columns = [
      { header: 'code', key: 'code', width: 18 },
      { header: 'name', key: 'name', width: 36 },
      { header: 'category', key: 'category', width: 20 },
      { header: 'level', key: 'level', width: 14 },
      { header: 'gender', key: 'gender', width: 12 },
      { header: 'county', key: 'county', width: 20 },
      { header: 'sub_county', key: 'sub_county', width: 18 },
      { header: 'zone', key: 'zone', width: 16 },
      { header: 'physical_location', key: 'physical_location', width: 26 },
      { header: 'contact_email', key: 'contact_email', width: 28 },
      { header: 'contact_phone', key: 'contact_phone', width: 18 },
      { header: 'head_teacher', key: 'head_teacher', width: 24 },
    ];
    ws.addRow({
      code: 'KE-KIR-E-099',
      name: 'Sample Pilot Academy (Synthetic)',
      category: 'Public Secondary',
      level: 'Secondary',
      gender: 'Mixed',
      county: 'Kirinyaga County',
      sub_county: 'Kirinyaga East',
      zone: 'Kabare',
      physical_location: 'Kabare Ridge Road',
      contact_email: 'info@sample-pilot.synthetic.edu',
      contact_phone: '+254 700 999 001',
      head_teacher: 'Mr. John Mwangi',
    });
  } else {
    const cols = sampleHeaders && sampleHeaders.length > 0
      ? sampleHeaders
      : ['institution_code', 'computer_lab_available', 'functional_computers', 'internet_connected', 'internet_bandwidth_mbps'];
    ws.addRow(cols);
    ws.addRow(['KE-KIR-E-004', 'Yes', 38, 'Yes', 25]);
    ws.columns.forEach((c) => {
      c.width = 24;
    });
  }

  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B1F3A' } };

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export async function generateValidationReportExcel(summary: ExcelValidationSummary): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Validation_Report');
  ws.columns = [
    { header: 'Row #', key: 'row', width: 10 },
    { header: 'Status', key: 'status', width: 14 },
    { header: 'Errors / Issues', key: 'errors', width: 55 },
    { header: 'Raw Record Snapshot', key: 'raw', width: 60 },
  ];
  for (const r of summary.rows.slice(0, MAX_PARSED_ROWS)) {
    ws.addRow({
      row: r.rowNumber,
      status: sanitizeSpreadsheetCell(r.status),
      errors: sanitizeSpreadsheetCell(r.errors.length > 0 ? r.errors.join('; ') : 'None'),
      raw: sanitizeSpreadsheetCell(JSON.stringify(r.raw)),
    });
  }
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B1F3A' } };
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export async function parseAndValidateExcelBuffer(
  buffer: Buffer,
  templateType: 'institutions' | 'submissions',
  columnMapping: Record<string, string>,
  existingCodes: Set<string>
): Promise<ExcelValidationSummary> {
  // Verify XLSX ZIP magic header (PK\x03\x04) before loading archive
  if (buffer.byteLength < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
    throw new Error('Invalid file signature: please upload a valid .xlsx Excel workbook.');
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) {
    throw new Error('Uploaded Excel workbook contains no worksheets.');
  }

  const headerRow = ws.getRow(1);
  const detectedColumns: string[] = [];
  headerRow.eachCell((cell, colNumber) => {
    if (colNumber <= 50) {
      detectedColumns[colNumber - 1] = extractCellString(cell.value);
    }
  });

  const rows: ExcelValidationRow[] = [];
  const seenCodes = new Set<string>();
  let validRecords = 0;
  let invalidRecords = 0;
  let duplicateRecords = 0;
  let missingFieldsCount = 0;

  const validZones = new Set(['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga']);

  ws.eachRow((row, rowNumber) => {
    if (rowNumber === 1 || rows.length >= MAX_PARSED_ROWS) return;
    const raw: Record<string, string> = {};
    let hasAnyValue = false;

    detectedColumns.forEach((colName, idx) => {
      if (!colName) return;
      const strVal = extractCellString(row.getCell(idx + 1).value);
      if (strVal) hasAnyValue = true;
      const mappedKey = Object.prototype.hasOwnProperty.call(columnMapping, colName)
        ? columnMapping[colName]
        : colName;
      if (mappedKey === '__proto__' || mappedKey === 'constructor' || mappedKey === 'prototype') return;
      raw[mappedKey] = strVal;
    });

    if (!hasAnyValue) return;

    const errors: string[] = [];
    let isDuplicate = false;

    if (templateType === 'institutions') {
      const required = ['code', 'name', 'category', 'level', 'zone'];
      for (const reqKey of required) {
        if (!raw[reqKey]) {
          errors.push(`Missing required field: ${reqKey}`);
          missingFieldsCount++;
        }
      }
      if (raw.zone && !validZones.has(raw.zone)) {
        errors.push(`Invalid pilot zone "${raw.zone}" (expected Kabare, Baragwi, Ngariama, or Kianyaga)`);
      }
      if (raw.contact_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.contact_email)) {
        errors.push(`Invalid email format: ${raw.contact_email}`);
      }
      if (raw.code) {
        if (seenCodes.has(raw.code) || existingCodes.has(raw.code)) {
          isDuplicate = true;
          errors.push(`Duplicate institution code: ${raw.code}`);
        }
        seenCodes.add(raw.code);
      }
    } else {
      const code = raw.institution_code || raw.code;
      if (!code) {
        errors.push('Missing required field: institution_code');
        missingFieldsCount++;
      } else {
        if (!existingCodes.has(code)) {
          errors.push(`Unknown institution_code "${code}" not registered in Kirinyaga East`);
        }
        if (seenCodes.has(code)) {
          isDuplicate = true;
          errors.push(`Duplicate submission row for institution_code ${code}`);
        }
        seenCodes.add(code);
      }
      if (raw.functional_computers !== undefined && raw.functional_computers !== '') {
        const n = Number(raw.functional_computers);
        if (!Number.isInteger(n) || n < 0) {
          errors.push(`functional_computers must be a non-negative integer (got "${raw.functional_computers}")`);
        }
      } else {
        errors.push('Missing required indicator: functional_computers');
        missingFieldsCount++;
      }
      if (raw.internet_bandwidth_mbps !== undefined && raw.internet_bandwidth_mbps !== '') {
        const b = Number(raw.internet_bandwidth_mbps);
        if (Number.isNaN(b) || b < 0) {
          errors.push(`internet_bandwidth_mbps must be a valid decimal >= 0 (got "${raw.internet_bandwidth_mbps}")`);
        }
      }
    }

    let status: ExcelValidationRow['status'] = 'Valid';
    if (isDuplicate) {
      status = 'Duplicate';
      duplicateRecords++;
    } else if (errors.length > 0) {
      status = 'Invalid';
      invalidRecords++;
    } else {
      validRecords++;
    }

    rows.push({ rowNumber, raw, status, errors });
  });

  return {
    templateType,
    totalRecords: rows.length,
    validRecords,
    invalidRecords,
    duplicateRecords,
    missingFieldsCount,
    detectedColumns,
    rows,
  };
}
