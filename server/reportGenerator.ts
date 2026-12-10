import ExcelJS from 'exceljs';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Document, Packer, Paragraph, Table, TableRow, TableCell, TextRun, HeadingLevel, WidthType } from 'docx';
import PptxGenJS from 'pptxgenjs';

export interface ReportPayload {
  title: string;
  format: 'xlsx' | 'docx' | 'pdf' | 'pptx';
  reportingPeriod: string;
  dataAsAt: string;
  sourcesText: string;
  filters: Record<string, string>;
  templateVersion: string;
  approvalStatus: string;
  preparedBy: string;
  generatedAt: string;
  summaryStats: {
    institutionsCount: number;
    datasetsCount: number;
    verifiedRecordsCount: number;
    reuseRatePercent: number;
  };
  tableHeaders: string[];
  tableRows: Array<Array<string | number>>;
}

const DISCLAIMER_TEXT =
  'NERIS v2.0 Prototype (Synthetic Demonstration Data) · Concept Creator & Originator: Joseph Mungai · Pending institutional review and approval; not an officially endorsed Ministry of Education output.';

function safeXlsxCell(val: string | number): string | number {
  if (typeof val === 'number') return val;
  const str = String(val ?? '');
  return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
}

export async function generateReportBuffer(payload: ReportPayload): Promise<{ buffer: Buffer; mimeType: string; extension: string }> {
  if (payload.format === 'xlsx') {
    const wb = new ExcelJS.Workbook();
    wb.creator = payload.preparedBy;
    wb.created = new Date();

    const metaSheet = wb.addWorksheet('Report Metadata');
    metaSheet.columns = [
      { header: 'Metadata Attribute', key: 'attr', width: 28 },
      { header: 'Value', key: 'val', width: 70 },
    ];
    metaSheet.addRows([
      { attr: 'System', val: 'NERIS — National Education Resource, Reporting and Intelligence System' },
      { attr: 'Report Title', val: safeXlsxCell(payload.title) },
      { attr: 'Reporting Period', val: safeXlsxCell(payload.reportingPeriod) },
      { attr: 'Data As At', val: safeXlsxCell(payload.dataAsAt) },
      { attr: 'Sources', val: safeXlsxCell(payload.sourcesText) },
      { attr: 'Applied Filters', val: safeXlsxCell(JSON.stringify(payload.filters)) },
      { attr: 'Generation Date', val: safeXlsxCell(payload.generatedAt) },
      { attr: 'Template Version', val: safeXlsxCell(payload.templateVersion) },
      { attr: 'Approval Status', val: safeXlsxCell(payload.approvalStatus) },
      { attr: 'Prepared By', val: safeXlsxCell(payload.preparedBy) },
      { attr: 'Concept Creator & Originator', val: 'Joseph Mungai' },
      { attr: 'Governance Notice', val: DISCLAIMER_TEXT },
    ]);
    metaSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    metaSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B1F3A' } };

    const dataSheet = wb.addWorksheet('Consolidated Data');
    dataSheet.addRow(payload.tableHeaders.map((h) => safeXlsxCell(h)));
    dataSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    dataSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
    for (const r of payload.tableRows) {
      dataSheet.addRow(r.map((cell) => safeXlsxCell(cell)));
    }
    dataSheet.columns.forEach((col) => {
      col.width = 24;
    });

    const arrBuf = await wb.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(arrBuf),
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      extension: 'xlsx',
    };
  }

  if (payload.format === 'pdf') {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    doc.setFillColor(11, 31, 58);
    doc.rect(0, 0, doc.internal.pageSize.getWidth(), 68, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(16);
    doc.text('NERIS — National Education Resource, Reporting and Intelligence System', 36, 28);
    doc.setFontSize(11);
    doc.text(payload.title, 36, 48);

    doc.setTextColor(30, 41, 59);
    doc.setFontSize(9);
    doc.text(
      `Reporting Period: ${payload.reportingPeriod}  |  Data As At: ${payload.dataAsAt}  |  Template: ${payload.templateVersion}  |  Approval: ${payload.approvalStatus}`,
      36,
      90
    );
    doc.text(
      `Sources: ${payload.sourcesText}  |  Prepared By: ${payload.preparedBy}  |  Generated: ${payload.generatedAt.slice(0, 19).replace('T', ' ')}`,
      36,
      105
    );
    doc.text(
      `Summary — Institutions: ${payload.summaryStats.institutionsCount} | Datasets: ${payload.summaryStats.datasetsCount} | Verified Records: ${payload.summaryStats.verifiedRecordsCount} | Reuse Rate: ${payload.summaryStats.reuseRatePercent}%`,
      36,
      122
    );

    autoTable(doc, {
      startY: 138,
      head: [payload.tableHeaders],
      body: payload.tableRows.map((r) => r.map((c) => String(c))),
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [11, 31, 58], textColor: 255 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });

    const pageHeight = doc.internal.pageSize.getHeight();
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(DISCLAIMER_TEXT, 36, pageHeight - 20);

    const out = doc.output('arraybuffer');
    return {
      buffer: Buffer.from(out),
      mimeType: 'application/pdf',
      extension: 'pdf',
    };
  }

  if (payload.format === 'docx') {
    const headerRow = new TableRow({
      children: payload.tableHeaders.map(
        (h) =>
          new TableCell({
            children: [new Paragraph({ children: [new TextRun({ text: h, bold: true, size: 18 })] })],
          })
      ),
    });

    const dataRows = payload.tableRows.slice(0, 40).map(
      (r) =>
        new TableRow({
          children: r.map(
            (c) =>
              new TableCell({
                children: [new Paragraph({ children: [new TextRun({ text: String(c), size: 18 })] })],
              })
          ),
        })
    );

    const wordDoc = new Document({
      sections: [
        {
          children: [
            new Paragraph({
              text: 'NERIS — National Education Resource, Reporting and Intelligence System',
              heading: HeadingLevel.HEADING_1,
            }),
            new Paragraph({
              text: payload.title,
              heading: HeadingLevel.HEADING_2,
            }),
            new Paragraph({
              children: [
                new TextRun({ text: `Reporting Period: ${payload.reportingPeriod}   |   Data As At: ${payload.dataAsAt}`, size: 20 }),
              ],
            }),
            new Paragraph({
              children: [
                new TextRun({
                  text: `Sources: ${payload.sourcesText}   |   Template Version: ${payload.templateVersion}   |   Approval Status: ${payload.approvalStatus}`,
                  size: 20,
                }),
              ],
            }),
            new Paragraph({
              children: [
                new TextRun({
                  text: `Prepared By: ${payload.preparedBy}   |   Generated: ${payload.generatedAt}`,
                  size: 20,
                }),
              ],
            }),
            new Paragraph({ text: '' }),
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              rows: [headerRow, ...dataRows],
            }),
            new Paragraph({ text: '' }),
            new Paragraph({
              children: [new TextRun({ text: DISCLAIMER_TEXT, italics: true, size: 16 })],
            }),
          ],
        },
      ],
    });

    const buf = await Packer.toBuffer(wordDoc);
    return {
      buffer: Buffer.from(buf),
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      extension: 'docx',
    };
  }

  // PPTX
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9';
  pptx.author = payload.preparedBy;
  pptx.title = payload.title;

  const slide1 = pptx.addSlide();
  slide1.background = { color: '0B1F3A' };
  slide1.addText('NERIS v2.0', { x: 0.7, y: 0.9, w: 8, h: 0.5, fontSize: 16, bold: true, color: '2DD4BF' });
  slide1.addText(payload.title, { x: 0.7, y: 1.5, w: 11.5, h: 1.2, fontSize: 28, bold: true, color: 'FFFFFF' });
  slide1.addText(
    `Reporting Period: ${payload.reportingPeriod}  |  Data As At: ${payload.dataAsAt}\nSources: ${payload.sourcesText}\nPrepared By: ${payload.preparedBy}  |  Approval: ${payload.approvalStatus}  |  Template: ${payload.templateVersion}`,
    { x: 0.7, y: 3.0, w: 11.5, h: 1.4, fontSize: 13, color: 'CBD5E1' }
  );
  slide1.addText(DISCLAIMER_TEXT, { x: 0.7, y: 6.6, w: 11.8, h: 0.5, fontSize: 9, color: '94A3B8' });

  const slide2 = pptx.addSlide();
  slide2.addText('Executive Summary & Data Reuse Metrics', { x: 0.6, y: 0.4, w: 11, h: 0.5, fontSize: 20, bold: true, color: '0B1F3A' });
  const kpis = [
    { label: 'Registered Institutions', val: String(payload.summaryStats.institutionsCount) },
    { label: 'Repository Datasets', val: String(payload.summaryStats.datasetsCount) },
    { label: 'Verified Records', val: String(payload.summaryStats.verifiedRecordsCount) },
    { label: 'Data Reuse Rate', val: `${payload.summaryStats.reuseRatePercent}%` },
  ];
  kpis.forEach((k, idx) => {
    const x = 0.6 + idx * 3.1;
    slide2.addShape(pptx.ShapeType.rect, { x, y: 1.2, w: 2.8, h: 1.4, fill: { color: 'F1F5F9' }, line: { color: 'CBD5E1', width: 1 } });
    slide2.addText(k.label, { x: x + 0.15, y: 1.35, w: 2.5, h: 0.4, fontSize: 11, color: '475569' });
    slide2.addText(k.val, { x: x + 0.15, y: 1.85, w: 2.5, h: 0.5, fontSize: 24, bold: true, color: '0F766E' });
  });

  const rowsForSlide = [
    payload.tableHeaders.map((h) => ({ text: h, options: { bold: true, fill: { color: '0B1F3A' }, color: 'FFFFFF', fontSize: 9 } })),
    ...payload.tableRows.slice(0, 10).map((r) => r.map((c) => ({ text: String(c), options: { fontSize: 9, color: '1E293B' } }))),
  ];
  slide2.addTable(rowsForSlide, { x: 0.6, y: 2.9, w: 12.1, border: { pt: 0.5, color: 'CBD5E1' } });
  slide2.addText(DISCLAIMER_TEXT, { x: 0.6, y: 6.8, w: 12.1, h: 0.4, fontSize: 8, color: '64748B' });

  const pptxOut = (await pptx.write({ outputType: 'nodebuffer' })) as Buffer;
  return {
    buffer: Buffer.from(pptxOut),
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    extension: 'pptx',
  };
}
