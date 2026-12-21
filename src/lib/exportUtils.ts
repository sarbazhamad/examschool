import { jsPDF } from 'jspdf';
import {
  Exam,
  PaperSize,
  PrintOrientation,
  Submission,
  User,
  UserRole,
} from '../types/schema';
import type {
  ComprehensiveAnalyticsReport,
  InstitutionStudentAnalyticsReport,
} from './analyticsEngine';

export interface CredentialBadgeRecord {
  id: string;
  fullName: string;
  role: UserRole;
  roleLabel: string;
  username: string;
  password: string;
  email: string;
  departmentName?: string;
  studentCode?: string;
  subjectsText?: string;
}

export interface BadgeExportOptions {
  brandName: string;
  brandSubtitle: string;
  dir: 'rtl' | 'ltr';
  paperSize: PaperSize;
  orientation: PrintOrientation;
  usernameLabel?: string;
  passwordLabel?: string;
  title?: string;
  filenamePrefix?: string;
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeHtml(value: string | number | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportSubmissionsCsv(
  submissions: Submission[],
  exams: Exam[],
  users: User[],
  filename = 'exam-results.csv'
): void {
  const examMap = new Map(exams.map((e) => [e.id, e]));
  const userMap = new Map(users.map((u) => [u.id, u]));

  const headers = [
    'Submission ID',
    'Student Name',
    'Student Code',
    'Exam Title',
    'Attempt',
    'Status',
    'Auto Score',
    'Manual Score',
    'Total Score',
    'Max Score',
    'Percentage',
    'Passed',
    'Violations',
    'Submitted At',
  ];

  const rows = submissions.map((s) => {
    const stu = userMap.get(s.studentId);
    const ex = examMap.get(s.examId);
    return [
      s.id,
      stu?.fullName || s.studentId,
      stu?.studentCode || '-',
      ex?.title || s.examId,
      s.attemptNumber,
      s.status,
      s.autoScore,
      s.manualScore,
      s.totalScore,
      s.maxPossibleScore,
      `${s.percentage}%`,
      s.passed ? 'Yes' : 'No',
      s.violations.length,
      s.submittedAt || '-',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, filename);
}

export function exportSubmissionsExcel(
  submissions: Submission[],
  exams: Exam[],
  users: User[],
  filename = 'exam-results.xls'
): void {
  const examMap = new Map(exams.map((e) => [e.id, e]));
  const userMap = new Map(users.map((u) => [u.id, u]));

  const bodyRows = submissions
    .map((s) => {
      const stu = userMap.get(s.studentId);
      const ex = examMap.get(s.examId);
      return `<tr>
        <td>${escapeHtml(stu?.fullName || s.studentId)}</td>
        <td>${escapeHtml(stu?.studentCode || '-')}</td>
        <td>${escapeHtml(ex?.title || s.examId)}</td>
        <td>${s.attemptNumber}</td>
        <td>${escapeHtml(s.status)}</td>
        <td>${s.autoScore}</td>
        <td>${s.manualScore}</td>
        <td>${s.totalScore} / ${s.maxPossibleScore}</td>
        <td>${s.percentage}%</td>
        <td>${s.passed ? 'Passed' : 'Failed'}</td>
        <td>${s.violations.length}</td>
      </tr>`;
    })
    .join('');

  const html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
      <head><meta charset="UTF-8" /></head>
      <body>
        <table border="1">
          <thead>
            <tr>
              <th>Student Name</th><th>Code</th><th>Exam</th><th>Attempt</th>
              <th>Status</th><th>Auto Score</th><th>Manual Score</th>
              <th>Total</th><th>Percentage</th><th>Result</th><th>Violations</th>
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </body>
    </html>
  `;

  const blob = new Blob(['\uFEFF' + html], {
    type: 'application/vnd.ms-excel;charset=utf-8;',
  });
  triggerDownload(blob, filename);
}

export function exportUsersCsv(users: User[], filename = 'users-export.csv'): void {
  const headers = ['Full Name', 'Username', 'Email', 'Role', 'Student Code', 'Status'];
  const rows = users.map((u) =>
    [u.fullName, u.username, u.email, u.role, u.studentCode || '', u.status]
      .map(escapeCsvCell)
      .join(',')
  );
  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, filename);
}

export function exportCredentialsExcel(
  records: CredentialBadgeRecord[],
  filename = 'credentials-export.xls'
): void {
  const bodyRows = records
    .map(
      (r) => `<tr>
        <td>${escapeHtml(r.fullName)}</td>
        <td>${escapeHtml(r.roleLabel)}</td>
        <td style="font-family:monospace;">${escapeHtml(r.username)}</td>
        <td style="font-family:monospace;">${escapeHtml(r.password)}</td>
        <td>${escapeHtml(r.email)}</td>
        <td>${escapeHtml(r.departmentName || '—')}</td>
        <td>${escapeHtml(r.studentCode || r.subjectsText || '—')}</td>
      </tr>`
    )
    .join('');

  const html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
      <head><meta charset="UTF-8" /></head>
      <body>
        <table border="1">
          <thead>
            <tr style="background:#1d4ed8;color:#ffffff;font-weight:bold;">
              <th>Full Name</th>
              <th>Role</th>
              <th>Username</th>
              <th>Password</th>
              <th>Email</th>
              <th>Department</th>
              <th>Code / Subjects</th>
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </body>
    </html>
  `;

  const blob = new Blob(['\uFEFF' + html], {
    type: 'application/vnd.ms-excel;charset=utf-8;',
  });
  triggerDownload(blob, filename);
}

export function exportCredentialsWord(
  records: CredentialBadgeRecord[],
  options: BadgeExportOptions
): void {
  const prefix = options.filenamePrefix || 'credentials-badges';
  const dirAttr = options.dir === 'rtl' ? 'rtl' : 'ltr';
  const pairs: CredentialBadgeRecord[][] = [];
  for (let i = 0; i < records.length; i += 2) {
    pairs.push(records.slice(i, i + 2));
  }

  const renderCardCell = (rec?: CredentialBadgeRecord) => {
    if (!rec) return '<td style="width:50%;padding:8px;"></td>';
    const meta = [rec.departmentName, rec.studentCode, rec.subjectsText]
      .filter(Boolean)
      .join(' · ');
    return `
      <td style="width:50%;padding:8px;vertical-align:top;">
        <table style="width:100%;border:1.5px solid #cbd5e1;border-collapse:collapse;background:#ffffff;" dir="${dirAttr}">
          <tr>
            <td style="background:#1d4ed8;color:#ffffff;padding:8px 12px;font-size:12px;font-weight:bold;">
              ${escapeHtml(options.brandName)} — ${escapeHtml(rec.roleLabel)}
            </td>
          </tr>
          <tr>
            <td style="padding:12px;">
              <div style="font-size:15px;font-weight:bold;color:#0f172a;margin-bottom:4px;">
                ${escapeHtml(rec.fullName)}
              </div>
              <div style="font-size:11px;color:#475569;margin-bottom:10px;">
                ${escapeHtml(meta || rec.email)}
              </div>
              <table style="width:100%;background:#f8fafc;border:1px solid #e2e8f0;border-collapse:collapse;">
                <tr>
                  <td style="padding:6px 10px;font-size:11px;color:#475569;">${escapeHtml(
                    options.usernameLabel || 'Username'
                  )}</td>
                  <td dir="ltr" style="padding:6px 10px;font-family:Consolas,monospace;font-size:13px;font-weight:bold;color:#1d4ed8;text-align:left;">
                    ${escapeHtml(rec.username)}
                  </td>
                </tr>
                <tr>
                  <td style="padding:6px 10px;font-size:11px;color:#475569;border-top:1px solid #e2e8f0;">${escapeHtml(
                    options.passwordLabel || 'Password'
                  )}</td>
                  <td dir="ltr" style="padding:6px 10px;font-family:Consolas,monospace;font-size:13px;font-weight:bold;color:#0f172a;border-top:1px solid #e2e8f0;text-align:left;">
                    ${escapeHtml(rec.password)}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    `;
  };

  const rowsHtml = pairs
    .map((pair) => `<tr>${renderCardCell(pair[0])}${renderCardCell(pair[1])}</tr>`)
    .join('');

  const wordHtml = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office"
          xmlns:w="urn:schemas-microsoft-com:office:word"
          xmlns="http://www.w3.org/TR/REC-html40">
      <head>
        <meta charset="UTF-8" />
        <style>
          @page { size: ${options.paperSize} ${options.orientation}; margin: 12mm; }
          body { font-family: 'Vazirmatn', 'Segoe UI', Arial, sans-serif; color: #0f172a; }
        </style>
      </head>
      <body dir="${dirAttr}">
        <h2 style="margin:0 0 4px 0;color:#0f172a;">${escapeHtml(
          options.title || options.brandName
        )}</h2>
        <p style="margin:0 0 14px 0;color:#64748b;font-size:12px;">${escapeHtml(
          options.brandSubtitle
        )}</p>
        <table style="width:100%;border-collapse:collapse;">
          ${rowsHtml}
        </table>
      </body>
    </html>
  `;

  const blob = new Blob(['\uFEFF' + wordHtml], {
    type: 'application/msword;charset=utf-8;',
  });
  triggerDownload(blob, `${prefix}-${options.paperSize}-${options.orientation}.doc`);
}

// Paper dimensions in mm
const PAPER_MM: Record<PaperSize, { w: number; h: number }> = {
  A3: { w: 297, h: 420 },
  A4: { w: 210, h: 297 },
  A5: { w: 148, h: 210 },
};

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBadgeCard(
  ctx: CanvasRenderingContext2D,
  rec: CredentialBadgeRecord,
  options: BadgeExportOptions,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const isRtl = options.dir === 'rtl';
  const roleAccent =
    rec.role === 'admin' ? '#1e293b' : rec.role === 'teacher' ? '#0f766e' : '#1d4ed8';

  ctx.save();
  // Card background
  drawRoundRect(ctx, x, y, w, h, 14);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#cbd5e1';
  ctx.stroke();

  // Clip to card
  ctx.clip();

  // Top Header Band
  const headerH = Math.round(h * 0.23);
  ctx.fillStyle = roleAccent;
  ctx.fillRect(x, y, w, headerH);

  // Header text
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.max(15, Math.round(h * 0.072))}px "Vazirmatn", "Plus Jakarta Sans", sans-serif`;
  ctx.direction = isRtl ? 'rtl' : 'ltr';
  ctx.textAlign = isRtl ? 'right' : 'left';
  ctx.fillText(
    options.brandName,
    isRtl ? x + w - 20 : x + 20,
    y + headerH / 2
  );

  // Role badge text on opposite side of header
  ctx.font = `bold ${Math.max(13, Math.round(h * 0.062))}px "Vazirmatn", "Plus Jakarta Sans", sans-serif`;
  ctx.textAlign = isRtl ? 'left' : 'right';
  ctx.fillText(
    rec.roleLabel,
    isRtl ? x + 20 : x + w - 20,
    y + headerH / 2
  );

  // Full Name
  const contentTop = y + headerH + Math.round(h * 0.08);
  ctx.fillStyle = '#0f172a';
  ctx.font = `bold ${Math.max(18, Math.round(h * 0.1))}px "Vazirmatn", "Plus Jakarta Sans", sans-serif`;
  ctx.direction = isRtl ? 'rtl' : 'ltr';
  ctx.textAlign = isRtl ? 'right' : 'left';
  ctx.fillText(
    rec.fullName,
    isRtl ? x + w - 20 : x + 20,
    contentTop,
    w - 40
  );

  // Subtitle (Department / Code / Subjects / Email)
  const metaParts = [rec.departmentName, rec.studentCode, rec.subjectsText]
    .filter(Boolean)
    .join(' · ');
  ctx.fillStyle = '#475569';
  ctx.font = `${Math.max(12, Math.round(h * 0.056))}px "Vazirmatn", "Plus Jakarta Sans", sans-serif`;
  ctx.fillText(
    metaParts || rec.email,
    isRtl ? x + w - 20 : x + 20,
    contentTop + Math.round(h * 0.13),
    w - 40
  );

  // Credentials Box
  const boxX = x + 18;
  const boxW = w - 36;
  const boxH = Math.round(h * 0.41);
  const boxY = y + h - boxH - 16;

  drawRoundRect(ctx, boxX, boxY, boxW, boxH, 10);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#e2e8f0';
  ctx.stroke();

  // Divider line inside credentials box
  const midY = boxY + boxH / 2;
  ctx.beginPath();
  ctx.moveTo(boxX + 12, midY);
  ctx.lineTo(boxX + boxW - 12, midY);
  ctx.strokeStyle = '#e2e8f0';
  ctx.stroke();

  const row1Y = boxY + boxH * 0.25;
  const row2Y = boxY + boxH * 0.75;

  // Labels
  ctx.fillStyle = '#64748b';
  ctx.font = `${Math.max(11, Math.round(h * 0.052))}px "Vazirmatn", "Plus Jakarta Sans", sans-serif`;
  ctx.direction = isRtl ? 'rtl' : 'ltr';
  ctx.textAlign = isRtl ? 'right' : 'left';
  ctx.fillText(
    options.usernameLabel || 'Username',
    isRtl ? boxX + boxW - 14 : boxX + 14,
    row1Y,
    boxW * 0.36
  );
  ctx.fillText(
    options.passwordLabel || 'Password',
    isRtl ? boxX + boxW - 14 : boxX + 14,
    row2Y,
    boxW * 0.36
  );

  // Monospace English values (always LTR)
  ctx.direction = 'ltr';
  ctx.textAlign = isRtl ? 'left' : 'right';
  const valX = isRtl ? boxX + 14 : boxX + boxW - 14;

  ctx.fillStyle = '#1d4ed8';
  ctx.font = `bold ${Math.max(14, Math.round(h * 0.072))}px "Courier New", monospace`;
  ctx.fillText(`@${rec.username}`, valX, row1Y, boxW * 0.56);

  ctx.fillStyle = '#0f172a';
  ctx.fillText(rec.password, valX, row2Y, boxW * 0.56);

  ctx.restore();
}

export async function exportSingleBadgePng(
  record: CredentialBadgeRecord,
  options: BadgeExportOptions
): Promise<void> {
  if (document.fonts?.ready) {
    await document.fonts.ready;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 1000;
  canvas.height = 580;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  drawBadgeCard(ctx, record, options, 24, 24, canvas.width - 48, canvas.height - 48);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png')
  );
  if (blob) {
    triggerDownload(blob, `badge-${record.username}.png`);
  }
}

async function renderBadgeSheetCanvases(
  records: CredentialBadgeRecord[],
  options: BadgeExportOptions
): Promise<HTMLCanvasElement[]> {
  if (document.fonts?.ready) {
    await document.fonts.ready;
  }

  const mm = PAPER_MM[options.paperSize];
  const pageWmm = options.orientation === 'portrait' ? mm.w : mm.h;
  const pageHmm = options.orientation === 'portrait' ? mm.h : mm.w;

  // ~6 px per mm gives sharp ~152 DPI rendering
  const scale = 6;
  const canvasW = Math.round(pageWmm * scale);
  const canvasH = Math.round(pageHmm * scale);

  const cols =
    options.paperSize === 'A5'
      ? options.orientation === 'landscape'
        ? 2
        : 1
      : options.paperSize === 'A3'
        ? options.orientation === 'landscape'
          ? 4
          : 3
        : options.orientation === 'landscape'
          ? 3
          : 2;

  const rows =
    options.paperSize === 'A5'
      ? options.orientation === 'landscape'
        ? 2
        : 3
      : options.paperSize === 'A3'
        ? options.orientation === 'landscape'
          ? 4
          : 5
        : options.orientation === 'landscape'
          ? 3
          : 4;

  const perPage = cols * rows;
  const pages: HTMLCanvasElement[] = [];

  for (let start = 0; start < Math.max(1, records.length); start += perPage) {
    const slice = records.slice(start, start + perPage);
    const canvas = document.createElement('canvas');
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvasW, canvasH);

    const pad = 54;
    const headerSpace = 68;
    const gap = 28;

    // Sheet top title
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 26px "Vazirmatn", "Plus Jakarta Sans", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.direction = options.dir;
    ctx.textAlign = options.dir === 'rtl' ? 'right' : 'left';
    ctx.fillText(
      options.title || options.brandName,
      options.dir === 'rtl' ? canvasW - pad : pad,
      pad + 18
    );

    const gridW = canvasW - pad * 2;
    const gridH = canvasH - pad * 2 - headerSpace;
    const cardW = (gridW - gap * (cols - 1)) / cols;
    const cardH = (gridH - gap * (rows - 1)) / rows;

    slice.forEach((rec, idx) => {
      const r = Math.floor(idx / cols);
      const rawC = idx % cols;
      const c = options.dir === 'rtl' ? cols - 1 - rawC : rawC;
      const x = pad + c * (cardW + gap);
      const y = pad + headerSpace + r * (cardH + gap);
      drawBadgeCard(ctx, rec, options, x, y, cardW, cardH);
    });

    pages.push(canvas);
  }

  return pages;
}

export async function exportBadgesSheetPng(
  records: CredentialBadgeRecord[],
  options: BadgeExportOptions
): Promise<void> {
  if (records.length === 0) return;
  const canvases = await renderBadgeSheetCanvases(records, options);
  const prefix = options.filenamePrefix || 'badges';
  for (let i = 0; i < canvases.length; i++) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvases[i].toBlob((b) => resolve(b), 'image/png')
    );
    if (blob) {
      const suffix = canvases.length > 1 ? `-p${i + 1}` : '';
      triggerDownload(
        blob,
        `${prefix}-${options.paperSize}-${options.orientation}${suffix}.png`
      );
    }
  }
}

export async function exportBadgesPdf(
  records: CredentialBadgeRecord[],
  options: BadgeExportOptions
): Promise<void> {
  if (records.length === 0) return;
  const canvases = await renderBadgeSheetCanvases(records, options);
  const mm = PAPER_MM[options.paperSize];
  const pageWmm = options.orientation === 'portrait' ? mm.w : mm.h;
  const pageHmm = options.orientation === 'portrait' ? mm.h : mm.w;

  const pdf = new jsPDF({
    orientation: options.orientation,
    unit: 'mm',
    format: options.paperSize.toLowerCase() as 'a3' | 'a4' | 'a5',
  });

  canvases.forEach((canvas, idx) => {
    if (idx > 0) {
      pdf.addPage(options.paperSize.toLowerCase(), options.orientation);
    }
    const imgData = canvas.toDataURL('image/png');
    pdf.addImage(imgData, 'PNG', 0, 0, pageWmm, pageHmm);
  });

  const prefix = options.filenamePrefix || 'badges';
  pdf.save(`${prefix}-${options.paperSize}-${options.orientation}.pdf`);
}

export function exportAnalyticsReportCsv(
  report: ComprehensiveAnalyticsReport,
  meta: { title: string; scopeLabel: string },
  filename = 'zanst-analytics-report.csv'
): void {
  const lines: string[] = [];
  lines.push([meta.title, meta.scopeLabel, new Date().toISOString()].map(escapeCsvCell).join(','));
  lines.push('');

  lines.push(['SECTION', 'METRIC', 'VALUE'].map(escapeCsvCell).join(','));
  const s = report.summary;
  const summaryRows: [string, string | number][] = [
    ['Total Completed Submissions', s.totalCompleted],
    ['Passed Count', s.passedCount],
    ['Failed Count', s.failedCount],
    ['Pass Rate (%)', `${s.passRate}%`],
    ['Mean Score (%)', `${s.meanScore}%`],
    ['Median Score (%)', `${s.medianScore}%`],
    ['Std Deviation (%)', s.stdDev],
    ['Min Score (%)', `${s.minScore}%`],
    ['Max Score (%)', `${s.maxScore}%`],
    ['Avg Completion Time (min)', s.avgCompletionMinutes],
    ['Total Proctoring Violations', s.totalViolations],
  ];
  for (const [k, v] of summaryRows) {
    lines.push(['Summary', k, v].map(escapeCsvCell).join(','));
  }

  lines.push('');
  lines.push(['Grade Band', 'Grade Code', 'Submissions', 'Share (%)'].map(escapeCsvCell).join(','));
  for (const b of report.gradeDistribution) {
    lines.push([b.label, b.gradeCode, b.count, `${b.percentOfTotal}%`].map(escapeCsvCell).join(','));
  }

  lines.push('');
  lines.push(
    [
      'Exam Title',
      'Subject',
      'Department',
      'Attempts',
      'Passed',
      'Failed',
      'Pass Rate (%)',
      'Mean (%)',
      'Median (%)',
      'Avg Time (min)',
    ]
      .map(escapeCsvCell)
      .join(',')
  );
  for (const ex of report.examBreakdown) {
    lines.push(
      [
        ex.exam.title,
        ex.subjectName,
        ex.departmentName,
        ex.attemptsCount,
        ex.passedCount,
        ex.failedCount,
        `${ex.passRate}%`,
        `${ex.meanScore}%`,
        `${ex.medianScore}%`,
        ex.avgMinutes,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  lines.push('');
  lines.push(
    [
      'Question Stem',
      'Subject',
      'Type',
      'Tagged Difficulty',
      'Observed Difficulty',
      'Attempts',
      'Correct (%)',
      'Miss Rate (%)',
      'Avg Points',
      'Max Points',
      'Discrimination Index',
    ]
      .map(escapeCsvCell)
      .join(',')
  );
  for (const qm of report.questionMetrics) {
    lines.push(
      [
        qm.question.stem,
        qm.subjectName,
        qm.type,
        qm.taggedDifficulty,
        qm.observedDifficulty,
        qm.attempts,
        `${qm.facilityIndex}%`,
        `${qm.missRate}%`,
        qm.avgEarnedPoints,
        qm.question.points,
        qm.discriminationIndex !== null ? qm.discriminationIndex : 'N/A',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  const csvContent = '\uFEFF' + lines.join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, filename);
}

export function exportAnalyticsReportExcel(
  report: ComprehensiveAnalyticsReport,
  meta: { title: string; scopeLabel: string },
  filename = 'zanst-analytics-report.xls'
): void {
  const s = report.summary;
  const distRows = report.gradeDistribution
    .map(
      (b) => `<tr>
        <td>${escapeHtml(b.label)}</td>
        <td>${escapeHtml(b.gradeCode)}</td>
        <td>${b.count}</td>
        <td>${b.percentOfTotal}%</td>
      </tr>`
    )
    .join('');

  const examRows = report.examBreakdown
    .map(
      (ex) => `<tr>
        <td>${escapeHtml(ex.exam.title)}</td>
        <td>${escapeHtml(ex.subjectName)}</td>
        <td>${ex.attemptsCount}</td>
        <td>${ex.passedCount}</td>
        <td>${ex.failedCount}</td>
        <td>${ex.passRate}%</td>
        <td>${ex.meanScore}%</td>
        <td>${ex.medianScore}%</td>
        <td>${ex.avgMinutes}</td>
      </tr>`
    )
    .join('');

  const qRows = report.questionMetrics
    .map(
      (qm) => `<tr>
        <td>${escapeHtml(qm.question.stem)}</td>
        <td>${escapeHtml(qm.subjectName)}</td>
        <td>${escapeHtml(qm.taggedDifficulty)}</td>
        <td>${escapeHtml(qm.observedDifficulty)}</td>
        <td>${qm.attempts}</td>
        <td>${qm.facilityIndex}%</td>
        <td>${qm.missRate}%</td>
        <td>${qm.avgEarnedPoints} / ${qm.question.points}</td>
        <td>${qm.discriminationIndex !== null ? qm.discriminationIndex : '—'}</td>
      </tr>`
    )
    .join('');

  const html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
      <head><meta charset="UTF-8" /></head>
      <body>
        <h2>${escapeHtml(meta.title)} — ${escapeHtml(meta.scopeLabel)}</h2>
        <table border="1">
          <thead><tr><th>Metric</th><th>Value</th></tr></thead>
          <tbody>
            <tr><td>Completed Submissions</td><td>${s.totalCompleted}</td></tr>
            <tr><td>Pass Rate</td><td>${s.passRate}% (${s.passedCount} / ${s.totalCompleted})</td></tr>
            <tr><td>Mean / Median / StdDev</td><td>${s.meanScore}% / ${s.medianScore}% / ${s.stdDev}</td></tr>
            <tr><td>Min / Max Score</td><td>${s.minScore}% / ${s.maxScore}%</td></tr>
            <tr><td>Avg Completion Time</td><td>${s.avgCompletionMinutes} min</td></tr>
          </tbody>
        </table>
        <br/>
        <table border="1">
          <thead><tr><th>Score Band</th><th>Grade</th><th>Count</th><th>Share</th></tr></thead>
          <tbody>${distRows}</tbody>
        </table>
        <br/>
        <table border="1">
          <thead><tr><th>Exam</th><th>Subject</th><th>Attempts</th><th>Passed</th><th>Failed</th><th>Pass Rate</th><th>Mean</th><th>Median</th><th>Avg Min</th></tr></thead>
          <tbody>${examRows}</tbody>
        </table>
        <br/>
        <table border="1">
          <thead><tr><th>Question</th><th>Subject</th><th>Tagged Difficulty</th><th>Observed Difficulty</th><th>Attempts</th><th>Correct Rate</th><th>Miss Rate</th><th>Avg Score</th><th>Discrimination</th></tr></thead>
          <tbody>${qRows}</tbody>
        </table>
      </body>
    </html>
  `;

  const blob = new Blob(['\uFEFF' + html], {
    type: 'application/vnd.ms-excel;charset=utf-8;',
  });
  triggerDownload(blob, filename);
}

export function exportStudentAnalyticsCsv(
  report: InstitutionStudentAnalyticsReport,
  meta: { title: string; brandName: string; scopeLabel: string },
  filename = 'institution-student-analytics.csv'
): void {
  const lines: string[] = [];
  const generatedAt = new Date().toISOString();

  lines.push(
    [meta.title, meta.brandName, meta.scopeLabel, generatedAt]
      .map(escapeCsvCell)
      .join(',')
  );
  lines.push('');

  lines.push(['SUMMARY METRIC', 'VALUE'].map(escapeCsvCell).join(','));
  const s = report.summary;
  const summaryRows: [string, string | number][] = [
    ['Total Students', s.totalStudents],
    ['Active Students', s.activeStudents],
    ['Students Assessed', s.studentsWithAttempts],
    ['Completed Attempts', s.totalCompletedAttempts],
    ['Institution Mean Score (%)', `${s.institutionMeanScore}%`],
    ['Institution Pass Rate (%)', `${s.institutionPassRate}%`],
    ['Average GPA', s.avgGpa.toFixed(2)],
    [
      'Average Attendance Rate (%)',
      s.avgAttendanceRate !== null ? `${s.avgAttendanceRate}%` : 'N/A',
    ],
    ['Total Proctoring Violations', s.totalViolations],
  ];
  for (const [k, v] of summaryRows) {
    lines.push([k, v].map(escapeCsvCell).join(','));
  }

  lines.push('');
  lines.push(
    [
      'Student Code',
      'Full Name',
      'Username',
      'Email',
      'Status',
      'Department',
      'Stage',
      'Section',
      'Completed Attempts',
      'Passed',
      'Failed',
      'Pending Review',
      'Pass Rate (%)',
      'Mean Score (%)',
      'Median Score (%)',
      'Best Score (%)',
      'Lowest Score (%)',
      'Total Earned Points',
      'Total Max Points',
      'Weighted Score (%)',
      'Letter Grade',
      'GPA',
      'Attendance Rate (%)',
      'Present',
      'Late',
      'Excused',
      'Absent',
      'Proctoring Violations',
      'Last Submission',
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  for (const r of report.rows) {
    lines.push(
      [
        r.student.studentCode || '—',
        r.student.fullName,
        r.student.username,
        r.student.email,
        r.student.status,
        r.departmentName,
        r.stageName,
        r.sectionName,
        r.attemptsCount,
        r.passedCount,
        r.failedCount,
        r.pendingCount,
        `${r.passRate}%`,
        r.meanScore !== null ? `${r.meanScore}%` : '—',
        r.medianScore !== null ? `${r.medianScore}%` : '—',
        r.bestScore !== null ? `${r.bestScore}%` : '—',
        r.lowestScore !== null ? `${r.lowestScore}%` : '—',
        r.totalEarnedPoints,
        r.totalMaxPoints,
        r.weightedPercent !== null ? `${r.weightedPercent}%` : '—',
        r.letterGrade,
        r.gpaPoints !== null ? r.gpaPoints.toFixed(2) : '—',
        r.attendanceRate !== null ? `${r.attendanceRate}%` : '—',
        r.attendancePresent,
        r.attendanceLate,
        r.attendanceExcused,
        r.attendanceAbsent,
        r.totalViolations,
        r.lastSubmittedAt || '—',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  const csvContent = '\uFEFF' + lines.join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, filename);
}

export function exportStudentAnalyticsExcel(
  report: InstitutionStudentAnalyticsReport,
  meta: { title: string; brandName: string; scopeLabel: string },
  filename = 'institution-student-analytics.xls'
): void {
  const s = report.summary;
  const studentRows = report.rows
    .map(
      (r) => `<tr>
        <td style="font-family:monospace;">${escapeHtml(r.student.studentCode || '—')}</td>
        <td>${escapeHtml(r.student.fullName)}</td>
        <td style="font-family:monospace;">${escapeHtml(r.student.username)}</td>
        <td>${escapeHtml(r.student.status)}</td>
        <td>${escapeHtml(r.departmentName)}</td>
        <td>${escapeHtml(r.stageName)}</td>
        <td>${escapeHtml(r.sectionName)}</td>
        <td>${r.attemptsCount}</td>
        <td>${r.passedCount}</td>
        <td>${r.failedCount}</td>
        <td>${r.pendingCount}</td>
        <td>${r.passRate}%</td>
        <td>${r.meanScore !== null ? `${r.meanScore}%` : '—'}</td>
        <td>${r.medianScore !== null ? `${r.medianScore}%` : '—'}</td>
        <td>${r.bestScore !== null ? `${r.bestScore}%` : '—'}</td>
        <td>${r.lowestScore !== null ? `${r.lowestScore}%` : '—'}</td>
        <td>${r.totalEarnedPoints} / ${r.totalMaxPoints}</td>
        <td style="font-weight:bold;">${r.weightedPercent !== null ? `${r.weightedPercent}%` : '—'}</td>
        <td style="font-weight:bold;text-align:center;">${escapeHtml(r.letterGrade)}</td>
        <td style="font-family:monospace;">${r.gpaPoints !== null ? r.gpaPoints.toFixed(2) : '—'}</td>
        <td>${r.attendanceRate !== null ? `${r.attendanceRate}%` : '—'}</td>
        <td>${r.attendancePresent} / ${r.attendanceLate} / ${r.attendanceExcused} / ${r.attendanceAbsent}</td>
        <td>${r.totalViolations}</td>
        <td style="font-family:monospace;">${escapeHtml(
          r.lastSubmittedAt ? new Date(r.lastSubmittedAt).toLocaleString() : '—'
        )}</td>
      </tr>`
    )
    .join('');

  const html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
      <head><meta charset="UTF-8" /></head>
      <body>
        <h2>${escapeHtml(meta.brandName)} — ${escapeHtml(meta.title)}</h2>
        <p style="color:#475569;font-size:12px;">${escapeHtml(meta.scopeLabel)} · ${escapeHtml(
          new Date().toLocaleString()
        )}</p>
        <table border="1">
          <thead>
            <tr style="background:#0f172a;color:#ffffff;font-weight:bold;">
              <th>Total Students</th>
              <th>Active Students</th>
              <th>Students Assessed</th>
              <th>Completed Attempts</th>
              <th>Institution Mean</th>
              <th>Institution Pass Rate</th>
              <th>Average GPA</th>
              <th>Average Attendance</th>
              <th>Total Violations</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>${s.totalStudents}</td>
              <td>${s.activeStudents}</td>
              <td>${s.studentsWithAttempts}</td>
              <td>${s.totalCompletedAttempts}</td>
              <td>${s.institutionMeanScore}%</td>
              <td>${s.institutionPassRate}%</td>
              <td>${s.avgGpa.toFixed(2)}</td>
              <td>${s.avgAttendanceRate !== null ? `${s.avgAttendanceRate}%` : '—'}</td>
              <td>${s.totalViolations}</td>
            </tr>
          </tbody>
        </table>
        <br/>
        <table border="1">
          <thead>
            <tr style="background:#1d4ed8;color:#ffffff;font-weight:bold;">
              <th>Student Code</th>
              <th>Full Name</th>
              <th>Username</th>
              <th>Status</th>
              <th>Department</th>
              <th>Stage</th>
              <th>Section</th>
              <th>Attempts</th>
              <th>Passed</th>
              <th>Failed</th>
              <th>Pending</th>
              <th>Pass Rate</th>
              <th>Mean Score</th>
              <th>Median Score</th>
              <th>Best Score</th>
              <th>Lowest Score</th>
              <th>Points (Earned / Max)</th>
              <th>Weighted %</th>
              <th>Letter Grade</th>
              <th>GPA</th>
              <th>Attendance %</th>
              <th>Att (P/L/E/A)</th>
              <th>Violations</th>
              <th>Last Submission</th>
            </tr>
          </thead>
          <tbody>${studentRows}</tbody>
        </table>
      </body>
    </html>
  `;

  const blob = new Blob(['\uFEFF' + html], {
    type: 'application/vnd.ms-excel;charset=utf-8;',
  });
  triggerDownload(blob, filename);
}

export function exportViolationsCsv(
  submissions: Submission[],
  exams: Exam[],
  users: User[],
  filename = 'proctoring-violations.csv'
): void {
  const examMap = new Map(exams.map((e) => [e.id, e]));
  const userMap = new Map(users.map((u) => [u.id, u]));

  const headers = [
    'Timestamp',
    'Student Name',
    'Username',
    'Student Code',
    'Exam Title',
    'Attempt #',
    'Status',
    'Event Type',
    'Detail',
    'Total Violations',
    'Max Violations',
  ];

  const rows: string[] = [];
  for (const s of submissions) {
    const stu = userMap.get(s.studentId);
    const ex = examMap.get(s.examId);
    for (const v of s.violations || []) {
      rows.push(
        [
          v.timestamp,
          stu?.fullName || s.studentId,
          stu?.username || '',
          stu?.studentCode || '—',
          ex?.title || s.examId,
          s.attemptNumber,
          s.status,
          v.type,
          v.detail,
          s.violations.length,
          ex?.maxViolations ?? 3,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }
    for (const w of s.proctorWarnings || []) {
      rows.push(
        [
          w.sentAt,
          stu?.fullName || s.studentId,
          stu?.username || '',
          stu?.studentCode || '—',
          ex?.title || s.examId,
          s.attemptNumber,
          s.status,
          'proctor_warning',
          `${w.senderName}: ${w.message}`,
          s.violations.length,
          ex?.maxViolations ?? 3,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }
  }

  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, filename);
}

export function exportViolationsExcel(
  submissions: Submission[],
  exams: Exam[],
  users: User[],
  filename = 'proctoring-violations.xls'
): void {
  const examMap = new Map(exams.map((e) => [e.id, e]));
  const userMap = new Map(users.map((u) => [u.id, u]));

  const bodyRows: string[] = [];
  for (const s of submissions) {
    const stu = userMap.get(s.studentId);
    const ex = examMap.get(s.examId);
    for (const v of s.violations || []) {
      bodyRows.push(`<tr>
        <td style="font-family:monospace;">${escapeHtml(new Date(v.timestamp).toLocaleString())}</td>
        <td>${escapeHtml(stu?.fullName || s.studentId)}</td>
        <td style="font-family:monospace;">${escapeHtml(stu?.studentCode || stu?.username || '—')}</td>
        <td>${escapeHtml(ex?.title || s.examId)}</td>
        <td>#${s.attemptNumber}</td>
        <td>${escapeHtml(s.status)}</td>
        <td style="color:#b91c1c;font-weight:bold;">${escapeHtml(v.type)}</td>
        <td>${escapeHtml(v.detail)}</td>
        <td>${s.violations.length} / ${ex?.maxViolations ?? 3}</td>
      </tr>`);
    }
    for (const w of s.proctorWarnings || []) {
      bodyRows.push(`<tr>
        <td style="font-family:monospace;">${escapeHtml(new Date(w.sentAt).toLocaleString())}</td>
        <td>${escapeHtml(stu?.fullName || s.studentId)}</td>
        <td style="font-family:monospace;">${escapeHtml(stu?.studentCode || stu?.username || '—')}</td>
        <td>${escapeHtml(ex?.title || s.examId)}</td>
        <td>#${s.attemptNumber}</td>
        <td>${escapeHtml(s.status)}</td>
        <td style="color:#b45309;font-weight:bold;">proctor_warning</td>
        <td>${escapeHtml(`${w.senderName}: ${w.message}`)}</td>
        <td>${s.violations.length} / ${ex?.maxViolations ?? 3}</td>
      </tr>`);
    }
  }

  const html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
      <head><meta charset="UTF-8" /></head>
      <body>
        <h2>Proctoring Violations & Warnings Log</h2>
        <table border="1">
          <thead>
            <tr style="background:#0f172a;color:#ffffff;font-weight:bold;">
              <th>Timestamp</th>
              <th>Student Name</th>
              <th>Code / Username</th>
              <th>Exam</th>
              <th>Attempt</th>
              <th>Status</th>
              <th>Type</th>
              <th>Detail</th>
              <th>Violations</th>
            </tr>
          </thead>
          <tbody>${bodyRows.join('')}</tbody>
        </table>
      </body>
    </html>
  `;

  const blob = new Blob(['\uFEFF' + html], {
    type: 'application/vnd.ms-excel;charset=utf-8;',
  });
  triggerDownload(blob, filename);
}
