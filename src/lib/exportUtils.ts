import { jsPDF } from 'jspdf';
import {
  Exam,
  PaperSize,
  PrintOrientation,
  Submission,
  User,
  UserRole,
} from '../types/schema';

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
