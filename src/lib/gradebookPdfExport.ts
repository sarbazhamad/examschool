import { jsPDF } from 'jspdf';
import {
  Exam,
  PaperSize,
  PrintOrientation,
  Subject,
  Submission,
  User,
} from '../types/schema';

export type GradebookMarginSize = 'compact' | 'standard' | 'wide';
export type GradebookDensity = 'comfortable' | 'compact';
export type GradebookStatusFilter = 'all' | 'passed' | 'failed' | 'pending_review';
export type GradebookSortBy =
  | 'studentName'
  | 'scoreDesc'
  | 'scoreAsc'
  | 'submittedDesc';

export interface GradebookPdfLabels {
  brand: string;
  brandSubtitle: string;
  reportTitle: string;
  examinerLabel: string;
  scopeLabel: string;
  allExamsLabel: string;
  generatedLabel: string;
  submissionsLabel: string;
  passRateLabel: string;
  meanScoreLabel: string;
  medianScoreLabel: string;
  scoreRangeLabel: string;
  scoreDistributionLabel: string;
  examSummaryLabel: string;
  studentCol: string;
  codeCol: string;
  examCol: string;
  subjectCol: string;
  statusCol: string;
  autoCol: string;
  manualCol: string;
  totalCol: string;
  violationsCol: string;
  submittedCol: string;
  attemptsCol: string;
  passedCol: string;
  passedStatus: string;
  failedStatus: string;
  pendingStatus: string;
  examinerSignLabel: string;
  approvalSignLabel: string;
  dateLabel: string;
  pageLabel: string;
  noRecordsLabel: string;
}

export interface GradebookPdfOptions {
  paperSize: PaperSize;
  orientation: PrintOrientation;
  marginSize: GradebookMarginSize;
  density: GradebookDensity;
  examFilter: string;
  statusFilter: GradebookStatusFilter;
  sortBy: GradebookSortBy;
  includeSummaryBanner: boolean;
  includeGradeDistribution: boolean;
  includeSubjectBreakdown: boolean;
  showStudentCode: boolean;
  showScoreBreakdown: boolean;
  showViolations: boolean;
  showSubmittedAt: boolean;
  includeSignatureFooter: boolean;
  customTitle: string;
  examinerName: string;
  institutionLogoUrl?: string;
  dir: 'rtl' | 'ltr';
  labels: GradebookPdfLabels;
}

export interface GradebookRow {
  submission: Submission;
  studentName: string;
  studentCode: string;
  examTitle: string;
  subjectName: string;
  statusText: string;
  statusKind: 'passed' | 'failed' | 'pending';
  submittedDateText: string;
}

export interface GradebookComputedData {
  rows: GradebookRow[];
  totalCount: number;
  passedCount: number;
  failedCount: number;
  pendingCount: number;
  passRate: number;
  meanScore: number;
  medianScore: number;
  minScore: number;
  maxScore: number;
  buckets: { label: string; count: number; pct: number; isPass: boolean }[];
  examSummaries: {
    examTitle: string;
    subjectName: string;
    attempts: number;
    passed: number;
    passRate: number;
    meanScore: number;
  }[];
}

const PAPER_MM: Record<PaperSize, { w: number; h: number }> = {
  A3: { w: 297, h: 420 },
  A4: { w: 210, h: 297 },
  A5: { w: 148, h: 210 },
};

const MARGIN_MM: Record<GradebookMarginSize, number> = {
  compact: 8,
  standard: 12,
  wide: 18,
};

export function prepareGradebookData(params: {
  submissions: Submission[];
  exams: Exam[];
  subjects: Subject[];
  users: User[];
  options: Pick<
    GradebookPdfOptions,
    'examFilter' | 'statusFilter' | 'sortBy' | 'labels'
  >;
}): GradebookComputedData {
  const { submissions, exams, subjects, users, options } = params;
  const examMap = new Map(exams.map((e) => [e.id, e]));
  const subjectMap = new Map(subjects.map((s) => [s.id, s]));
  const userMap = new Map(users.map((u) => [u.id, u]));

  const completed = submissions.filter((s) => s.status !== 'in_progress');
  const filtered = completed.filter((s) => {
    if (options.examFilter !== 'all' && s.examId !== options.examFilter) return false;
    if (options.statusFilter === 'pending_review') {
      return s.status === 'pending_review' || s.status === 'submitted';
    }
    if (options.statusFilter === 'passed') {
      return s.status !== 'pending_review' && s.passed;
    }
    if (options.statusFilter === 'failed') {
      return s.status !== 'pending_review' && !s.passed;
    }
    return true;
  });

  const rows: GradebookRow[] = filtered.map((s) => {
    const stu = userMap.get(s.studentId);
    const ex = examMap.get(s.examId);
    const sub = ex ? subjectMap.get(ex.subjectId) : undefined;
    const isPending = s.status === 'pending_review' || s.status === 'submitted';
    const statusKind: 'passed' | 'failed' | 'pending' = isPending
      ? 'pending'
      : s.passed
        ? 'passed'
        : 'failed';
    const statusText = isPending
      ? options.labels.pendingStatus
      : s.passed
        ? options.labels.passedStatus
        : options.labels.failedStatus;

    let submittedDateText = '—';
    if (s.submittedAt) {
      const dt = new Date(s.submittedAt);
      if (!Number.isNaN(dt.getTime())) {
        submittedDateText = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(
          2,
          '0'
        )}-${String(dt.getDate()).padStart(2, '0')} ${String(dt.getHours()).padStart(
          2,
          '0'
        )}:${String(dt.getMinutes()).padStart(2, '0')}`;
      }
    }

    return {
      submission: s,
      studentName: stu?.fullName || s.studentId,
      studentCode: stu?.studentCode || '—',
      examTitle: ex?.title || s.examId,
      subjectName: sub?.name || '—',
      statusText,
      statusKind,
      submittedDateText,
    };
  });

  rows.sort((a, b) => {
    if (options.sortBy === 'scoreDesc') {
      return b.submission.percentage - a.submission.percentage;
    }
    if (options.sortBy === 'scoreAsc') {
      return a.submission.percentage - b.submission.percentage;
    }
    if (options.sortBy === 'submittedDesc') {
      const ta = a.submission.submittedAt ? new Date(a.submission.submittedAt).getTime() : 0;
      const tb = b.submission.submittedAt ? new Date(b.submission.submittedAt).getTime() : 0;
      return tb - ta;
    }
    return a.studentName.localeCompare(b.studentName);
  });

  const totalCount = rows.length;
  const passedCount = rows.filter((r) => r.statusKind === 'passed').length;
  const failedCount = rows.filter((r) => r.statusKind === 'failed').length;
  const pendingCount = rows.filter((r) => r.statusKind === 'pending').length;
  const passRate =
    totalCount > 0 ? Number(((passedCount / totalCount) * 100).toFixed(1)) : 0;

  const pcts = rows.map((r) => r.submission.percentage).sort((a, b) => a - b);
  const meanScore =
    pcts.length > 0
      ? Number((pcts.reduce((sum, v) => sum + v, 0) / pcts.length).toFixed(1))
      : 0;
  let medianScore = 0;
  if (pcts.length > 0) {
    const mid = Math.floor(pcts.length / 2);
    medianScore =
      pcts.length % 2 === 0
        ? Number(((pcts[mid - 1] + pcts[mid]) / 2).toFixed(1))
        : Number(pcts[mid].toFixed(1));
  }
  const minScore = pcts.length > 0 ? Number(pcts[0].toFixed(1)) : 0;
  const maxScore = pcts.length > 0 ? Number(pcts[pcts.length - 1].toFixed(1)) : 0;

  const rawBuckets = [
    { label: '0–49%', min: 0, max: 49.99, count: 0, isPass: false },
    { label: '50–69%', min: 50, max: 69.99, count: 0, isPass: true },
    { label: '70–84%', min: 70, max: 84.99, count: 0, isPass: true },
    { label: '85–100%', min: 85, max: 100.1, count: 0, isPass: true },
  ];
  for (const r of rows) {
    const val = Math.max(0, Math.min(100, r.submission.percentage));
    const bk = rawBuckets.find((b) => val >= b.min && val <= b.max);
    if (bk) bk.count++;
  }
  const buckets = rawBuckets.map((b) => ({
    label: b.label,
    count: b.count,
    pct: totalCount > 0 ? Number(((b.count / totalCount) * 100).toFixed(1)) : 0,
    isPass: b.isPass,
  }));

  const byExam = new Map<string, GradebookRow[]>();
  for (const r of rows) {
    const list = byExam.get(r.submission.examId) || [];
    list.push(r);
    byExam.set(r.submission.examId, list);
  }
  const examSummaries = Array.from(byExam.entries()).map(([exId, exRows]) => {
    const ex = examMap.get(exId);
    const sub = ex ? subjectMap.get(ex.subjectId) : undefined;
    const pCount = exRows.filter((r) => r.statusKind === 'passed').length;
    const avg =
      exRows.length > 0
        ? Number(
            (
              exRows.reduce((s, r) => s + r.submission.percentage, 0) / exRows.length
            ).toFixed(1)
          )
        : 0;
    return {
      examTitle: ex?.title || exId,
      subjectName: sub?.name || '—',
      attempts: exRows.length,
      passed: pCount,
      passRate: exRows.length > 0 ? Number(((pCount / exRows.length) * 100).toFixed(1)) : 0,
      meanScore: avg,
    };
  });

  return {
    rows,
    totalCount,
    passedCount,
    failedCount,
    pendingCount,
    passRate,
    meanScore,
    medianScore,
    minScore,
    maxScore,
    buckets,
    examSummaries,
  };
}

export function estimateGradebookPageCount(
  data: GradebookComputedData,
  options: GradebookPdfOptions
): number {
  const mm = PAPER_MM[options.paperSize];
  const pageH = options.orientation === 'portrait' ? mm.h : mm.w;
  const margin = MARGIN_MM[options.marginSize];
  const usableH = pageH - margin * 2 - 14; // header/footer allowance
  let firstPageOverhead = 34;
  if (options.includeSummaryBanner) firstPageOverhead += 22;
  if (options.includeGradeDistribution) firstPageOverhead += 22;
  if (options.includeSubjectBreakdown && data.examSummaries.length > 1) {
    firstPageOverhead += 14 + data.examSummaries.length * 7;
  }
  const rowMm = options.density === 'compact' ? 6.5 : 8.5;
  const firstPageRows = Math.max(
    1,
    Math.floor(Math.max(15, usableH - firstPageOverhead) / rowMm)
  );
  const remainingRows = Math.max(0, data.rows.length - firstPageRows);
  const nextPageRows = Math.max(4, Math.floor((usableH - 12) / rowMm));
  const extraPages = remainingRows > 0 ? Math.ceil(remainingRows / nextPageRows) : 0;
  return 1 + extraPages;
}

interface TableColumnDef {
  key: string;
  label: string;
  weight: number;
  align: 'start' | 'end' | 'center';
  ltr?: boolean;
}

export async function exportGradebookPdf(params: {
  submissions: Submission[];
  exams: Exam[];
  subjects: Subject[];
  users: User[];
  options: GradebookPdfOptions;
}): Promise<void> {
  if (document.fonts?.ready) {
    await document.fonts.ready;
  }

  const { options } = params;
  const { labels } = options;
  const isRtl = options.dir === 'rtl';
  const data = prepareGradebookData(params);

  let logoImg: HTMLImageElement | null = null;
  if (options.institutionLogoUrl) {
    logoImg = await new Promise<HTMLImageElement | null>((resolve) => {
      try {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        const timer = window.setTimeout(() => resolve(null), 2000);
        img.onload = () => {
          window.clearTimeout(timer);
          resolve(img);
        };
        img.onerror = () => {
          window.clearTimeout(timer);
          resolve(null);
        };
        img.src = options.institutionLogoUrl!;
      } catch {
        resolve(null);
      }
    });
  }

  const mm = PAPER_MM[options.paperSize];
  const pageWmm = options.orientation === 'portrait' ? mm.w : mm.h;
  const pageHmm = options.orientation === 'portrait' ? mm.h : mm.w;
  const scale = 6; // ~152 DPI crisp print quality
  const canvasW = Math.round(pageWmm * scale);
  const canvasH = Math.round(pageHmm * scale);
  const pad = Math.round(MARGIN_MM[options.marginSize] * scale);
  const contentW = canvasW - pad * 2;
  const footerReserve = Math.round(11 * scale);
  const maxY = canvasH - pad - footerReserve;

  // Responsive typography scale factor (A4 portrait baseline = ~1116px contentW)
  const uiScale =
    options.paperSize === 'A5'
      ? 0.82
      : options.paperSize === 'A3'
        ? 1.16
        : 1.0;
  const densityScale = options.density === 'compact' ? 0.84 : 1.0;
  const fontFamily = '"Vazirmatn", "Plus Jakarta Sans", sans-serif';
  const monoFamily = '"Courier New", monospace';

  const px = (n: number) => Math.max(10, Math.round(n * uiScale));
  const rowH = Math.round(44 * uiScale * densityScale);
  const tableHeaderH = Math.round(42 * uiScale);

  const pages: HTMLCanvasElement[] = [];

  const createNewPage = (): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; y: number } => {
    const canvas = document.createElement('canvas');
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvasW, canvasH);

    // Top accent bar
    ctx.fillStyle = '#1d4ed8';
    ctx.fillRect(pad, pad, contentW, Math.max(3, Math.round(3 * uiScale)));

    return { canvas, ctx, y: pad + px(14) };
  };

  const drawText = (
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    opts: {
      font: string;
      color?: string;
      align?: CanvasTextAlign;
      dir?: CanvasDirection;
      maxWidth?: number;
      baseline?: CanvasTextBaseline;
    }
  ) => {
    ctx.save();
    ctx.font = opts.font;
    ctx.fillStyle = opts.color || '#0f172a';
    ctx.textAlign = opts.align || (isRtl ? 'right' : 'left');
    ctx.direction = opts.dir || (isRtl ? 'rtl' : 'ltr');
    ctx.textBaseline = opts.baseline || 'middle';
    if (opts.maxWidth && opts.maxWidth > 0) {
      ctx.fillText(text, x, y, opts.maxWidth);
    } else {
      ctx.fillText(text, x, y);
    }
    ctx.restore();
  };

  const drawHeaderBanner = (ctx: CanvasRenderingContext2D, startY: number): number => {
    let y = startY;
    const logoSize = logoImg ? px(44) : 0;
    const logoGap = logoImg ? px(12) : 0;
    const startX = isRtl ? pad + contentW - logoSize - logoGap : pad + logoSize + logoGap;
    const endX = isRtl ? pad : pad + contentW;

    if (logoImg) {
      try {
        const logoX = isRtl ? pad + contentW - logoSize : pad;
        ctx.drawImage(logoImg, logoX, y + px(2), logoSize, logoSize);
      } catch {
        // ignore image draw errors on tainted canvas
      }
    }

    // Brand + Timestamp row
    drawText(ctx, `${labels.brand} — ${labels.brandSubtitle}`, startX, y + px(8), {
      font: `600 ${px(13)}px ${fontFamily}`,
      color: '#475569',
      maxWidth: contentW - logoSize - logoGap - px(140),
    });
    drawText(ctx, new Date().toLocaleString(), endX, y + px(8), {
      font: `${px(11)}px ${monoFamily}`,
      color: '#64748b',
      align: isRtl ? 'left' : 'right',
      dir: 'ltr',
    });

    y += px(28);
    drawText(ctx, options.customTitle || labels.reportTitle, startX, y + px(10), {
      font: `bold ${px(23)}px ${fontFamily}`,
      color: '#0f172a',
      maxWidth: contentW - logoSize - logoGap,
    });

    y += px(30);
    const scopeText =
      options.examFilter === 'all'
        ? labels.allExamsLabel
        : params.exams.find((e) => e.id === options.examFilter)?.title || options.examFilter;
    const metaLine = `${labels.examinerLabel}: ${options.examinerName}   ·   ${labels.scopeLabel}: ${scopeText}`;
    drawText(ctx, metaLine, startX, y + px(6), {
      font: `${px(13)}px ${fontFamily}`,
      color: '#334155',
      maxWidth: contentW,
    });

    y += px(20);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(pad + contentW, y);
    ctx.stroke();

    return y + px(14);
  };

  const drawSummaryStrip = (ctx: CanvasRenderingContext2D, startY: number): number => {
    const cards = [
      { label: labels.submissionsLabel, value: String(data.totalCount), color: '#0f172a' },
      { label: labels.passRateLabel, value: `${data.passRate}% (${data.passedCount}/${data.totalCount})`, color: '#15803d' },
      { label: labels.meanScoreLabel, value: `${data.meanScore}%`, color: '#1d4ed8' },
      { label: labels.medianScoreLabel, value: `${data.medianScore}%`, color: '#0f172a' },
      { label: labels.scoreRangeLabel, value: `${data.minScore}% – ${data.maxScore}%`, color: '#334155' },
    ];
    const gap = px(10);
    const boxW = (contentW - gap * (cards.length - 1)) / cards.length;
    const boxH = px(74);

    cards.forEach((c, idx) => {
      const visualIdx = isRtl ? cards.length - 1 - idx : idx;
      const x = pad + visualIdx * (boxW + gap);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(x, startY, boxW, boxH);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(x, startY, boxW, boxH);

      drawText(ctx, c.label, x + boxW / 2, startY + px(22), {
        font: `600 ${px(11)}px ${fontFamily}`,
        color: '#64748b',
        align: 'center',
        maxWidth: boxW - 12,
      });
      drawText(ctx, c.value, x + boxW / 2, startY + px(50), {
        font: `bold ${px(17)}px ${fontFamily}`,
        color: c.color,
        align: 'center',
        dir: 'ltr',
        maxWidth: boxW - 12,
      });
    });

    return startY + boxH + px(14);
  };

  const drawDistributionStrip = (ctx: CanvasRenderingContext2D, startY: number): number => {
    const stripH = px(74);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(pad, startY, contentW, stripH);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(pad, startY, contentW, stripH);

    const startX = isRtl ? pad + contentW - px(14) : pad + px(14);
    drawText(ctx, labels.scoreDistributionLabel, startX, startY + px(18), {
      font: `bold ${px(12)}px ${fontFamily}`,
      color: '#0f172a',
    });

    const gap = px(14);
    const innerW = contentW - px(28);
    const segW = (innerW - gap * (data.buckets.length - 1)) / data.buckets.length;
    const barY = startY + px(48);
    const barH = px(10);

    data.buckets.forEach((bk, idx) => {
      const visualIdx = isRtl ? data.buckets.length - 1 - idx : idx;
      const sx = pad + px(14) + visualIdx * (segW + gap);

      drawText(ctx, bk.label, sx, startY + px(36), {
        font: `bold ${px(11)}px ${monoFamily}`,
        color: '#334155',
        align: 'left',
        dir: 'ltr',
      });
      drawText(ctx, `${bk.count} (${bk.pct}%)`, sx + segW, startY + px(36), {
        font: `600 ${px(11)}px ${monoFamily}`,
        color: '#0f172a',
        align: 'right',
        dir: 'ltr',
      });

      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(sx, barY, segW, barH);
      if (bk.count > 0) {
        ctx.fillStyle = bk.isPass ? '#1d4ed8' : '#dc2626';
        ctx.fillRect(sx, barY, Math.max(4, (bk.pct / 100) * segW), barH);
      }
    });

    return startY + stripH + px(14);
  };

  // Build dynamic gradebook columns
  const baseColumns: TableColumnDef[] = [
    { key: 'idx', label: '#', weight: 0.55, align: 'center', ltr: true },
    { key: 'student', label: labels.studentCol, weight: 2.3, align: 'start' },
  ];
  if (options.showStudentCode) {
    baseColumns.push({ key: 'code', label: labels.codeCol, weight: 1.15, align: 'start', ltr: true });
  }
  baseColumns.push({ key: 'exam', label: labels.examCol, weight: 2.0, align: 'start' });
  baseColumns.push({ key: 'status', label: labels.statusCol, weight: 1.25, align: 'start' });
  if (options.showScoreBreakdown) {
    baseColumns.push({ key: 'auto', label: labels.autoCol, weight: 0.85, align: 'end', ltr: true });
    baseColumns.push({ key: 'manual', label: labels.manualCol, weight: 0.85, align: 'end', ltr: true });
  }
  baseColumns.push({ key: 'total', label: labels.totalCol, weight: 1.55, align: 'end', ltr: true });
  if (options.showViolations) {
    baseColumns.push({
      key: 'violations',
      label: labels.violationsCol,
      weight: 0.9,
      align: 'end',
      ltr: true,
    });
  }
  if (options.showSubmittedAt) {
    baseColumns.push({
      key: 'submitted',
      label: labels.submittedCol,
      weight: 1.45,
      align: 'end',
      ltr: true,
    });
  }

  const orderedCols = isRtl ? [...baseColumns].reverse() : baseColumns;
  const totalWeight = orderedCols.reduce((sum, c) => sum + c.weight, 0);
  const colRects = (() => {
    let cursor = pad;
    return orderedCols.map((c) => {
      const w = (c.weight / totalWeight) * contentW;
      const rect = { ...c, x: cursor, w };
      cursor += w;
      return rect;
    });
  })();

  const drawTableHeader = (ctx: CanvasRenderingContext2D, y: number): number => {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(pad, y, contentW, tableHeaderH);

    for (const col of colRects) {
      let textX = col.x + px(8);
      let align: CanvasTextAlign = isRtl ? 'right' : 'left';
      if (col.align === 'center') {
        textX = col.x + col.w / 2;
        align = 'center';
      } else if (col.align === 'start') {
        textX = isRtl ? col.x + col.w - px(8) : col.x + px(8);
        align = isRtl ? 'right' : 'left';
      } else {
        textX = isRtl ? col.x + px(8) : col.x + col.w - px(8);
        align = isRtl ? 'left' : 'right';
      }

      drawText(ctx, col.label, textX, y + tableHeaderH / 2, {
        font: `bold ${px(11)}px ${fontFamily}`,
        color: '#ffffff',
        align,
        maxWidth: col.w - px(14),
      });
    }

    return y + tableHeaderH;
  };

  const drawTableRow = (
    ctx: CanvasRenderingContext2D,
    row: GradebookRow,
    indexNum: number,
    y: number,
    striped: boolean
  ): number => {
    ctx.fillStyle = striped ? '#f8fafc' : '#ffffff';
    ctx.fillRect(pad, y, contentW, rowH);

    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, y + rowH);
    ctx.lineTo(pad + contentW, y + rowH);
    ctx.stroke();

    const s = row.submission;
    const rowFontSize = options.density === 'compact' ? px(11) : px(12);

    for (const col of colRects) {
      let text = '';
      let color = '#0f172a';
      let font = `${rowFontSize}px ${fontFamily}`;

      switch (col.key) {
        case 'idx':
          text = String(indexNum);
          font = `600 ${rowFontSize}px ${monoFamily}`;
          color = '#64748b';
          break;
        case 'student':
          text = row.studentName;
          font = `600 ${rowFontSize}px ${fontFamily}`;
          break;
        case 'code':
          text = row.studentCode;
          font = `${px(11)}px ${monoFamily}`;
          color = '#475569';
          break;
        case 'exam':
          text = row.examTitle;
          color = '#334155';
          break;
        case 'status':
          text = row.statusText;
          font = `600 ${rowFontSize}px ${fontFamily}`;
          color =
            row.statusKind === 'passed'
              ? '#15803d'
              : row.statusKind === 'failed'
                ? '#b91c1c'
                : '#b45309';
          break;
        case 'auto':
          text = String(s.autoScore);
          font = `${rowFontSize}px ${monoFamily}`;
          break;
        case 'manual':
          text = String(s.manualScore);
          font = `${rowFontSize}px ${monoFamily}`;
          break;
        case 'total':
          text = `${s.totalScore}/${s.maxPossibleScore} (${s.percentage}%)`;
          font = `bold ${rowFontSize}px ${monoFamily}`;
          break;
        case 'violations':
          text = String(s.violations.length);
          font = `600 ${rowFontSize}px ${monoFamily}`;
          color = s.violations.length > 0 ? '#b91c1c' : '#64748b';
          break;
        case 'submitted':
          text = row.submittedDateText;
          font = `${px(10)}px ${monoFamily}`;
          color = '#475569';
          break;
      }

      let textX = col.x + px(8);
      let align: CanvasTextAlign = isRtl ? 'right' : 'left';
      if (col.align === 'center') {
        textX = col.x + col.w / 2;
        align = 'center';
      } else if (col.align === 'start') {
        textX = isRtl ? col.x + col.w - px(8) : col.x + px(8);
        align = isRtl ? 'right' : 'left';
      } else {
        textX = isRtl ? col.x + px(8) : col.x + col.w - px(8);
        align = isRtl ? 'left' : 'right';
      }

      drawText(ctx, text, textX, y + rowH / 2, {
        font,
        color,
        align,
        dir: col.ltr ? 'ltr' : isRtl ? 'rtl' : 'ltr',
        maxWidth: col.w - px(14),
      });
    }

    return y + rowH;
  };

  // Start rendering Page 1
  let page = createNewPage();
  pages.push(page.canvas);
  page.y = drawHeaderBanner(page.ctx, page.y);

  if (options.includeSummaryBanner) {
    page.y = drawSummaryStrip(page.ctx, page.y);
  }
  if (options.includeGradeDistribution) {
    page.y = drawDistributionStrip(page.ctx, page.y);
  }

  // Optional Per-Assessment Summary table when multiple exams exist
  if (options.includeSubjectBreakdown && data.examSummaries.length > 1) {
    const miniHeaderH = px(32);
    const miniRowH = px(30);
    const neededH = px(26) + miniHeaderH + data.examSummaries.length * miniRowH + px(14);
    if (page.y + neededH > maxY) {
      page = createNewPage();
      pages.push(page.canvas);
    }

    const startX = isRtl ? pad + contentW : pad;
    drawText(ctxOr(page.ctx), labels.examSummaryLabel, startX, page.y + px(8), {
      font: `bold ${px(13)}px ${fontFamily}`,
      color: '#0f172a',
    });
    page.y += px(22);

    const miniCols: TableColumnDef[] = [
      { key: 'examTitle', label: labels.examCol, weight: 2.5, align: 'start' },
      { key: 'subjectName', label: labels.subjectCol, weight: 1.8, align: 'start' },
      { key: 'attempts', label: labels.attemptsCol, weight: 0.9, align: 'end', ltr: true },
      { key: 'passed', label: labels.passedCol, weight: 0.9, align: 'end', ltr: true },
      { key: 'passRate', label: labels.passRateLabel, weight: 1.1, align: 'end', ltr: true },
      { key: 'meanScore', label: labels.meanScoreLabel, weight: 1.1, align: 'end', ltr: true },
    ];
    const orderedMini = isRtl ? [...miniCols].reverse() : miniCols;
    const mTotal = orderedMini.reduce((s, c) => s + c.weight, 0);
    let mx = pad;
    const mRects = orderedMini.map((c) => {
      const w = (c.weight / mTotal) * contentW;
      const r = { ...c, x: mx, w };
      mx += w;
      return r;
    });

    page.ctx.fillStyle = '#f1f5f9';
    page.ctx.fillRect(pad, page.y, contentW, miniHeaderH);
    page.ctx.strokeStyle = '#cbd5e1';
    page.ctx.strokeRect(pad, page.y, contentW, miniHeaderH);

    for (const c of mRects) {
      const tx =
        c.align === 'start'
          ? isRtl
            ? c.x + c.w - px(8)
            : c.x + px(8)
          : isRtl
            ? c.x + px(8)
            : c.x + c.w - px(8);
      const ta: CanvasTextAlign =
        c.align === 'start' ? (isRtl ? 'right' : 'left') : isRtl ? 'left' : 'right';
      drawText(page.ctx, c.label, tx, page.y + miniHeaderH / 2, {
        font: `bold ${px(10)}px ${fontFamily}`,
        color: '#334155',
        align: ta,
        maxWidth: c.w - px(12),
      });
    }
    page.y += miniHeaderH;

    for (const exSum of data.examSummaries) {
      if (page.y + miniRowH > maxY) {
        page = createNewPage();
        pages.push(page.canvas);
      }
      page.ctx.strokeStyle = '#e2e8f0';
      page.ctx.beginPath();
      page.ctx.moveTo(pad, page.y + miniRowH);
      page.ctx.lineTo(pad + contentW, page.y + miniRowH);
      page.ctx.stroke();

      for (const c of mRects) {
        const tx =
          c.align === 'start'
            ? isRtl
              ? c.x + c.w - px(8)
              : c.x + px(8)
            : isRtl
              ? c.x + px(8)
              : c.x + c.w - px(8);
        const ta: CanvasTextAlign =
          c.align === 'start' ? (isRtl ? 'right' : 'left') : isRtl ? 'left' : 'right';

        let val = '';
        if (c.key === 'examTitle') val = exSum.examTitle;
        else if (c.key === 'subjectName') val = exSum.subjectName;
        else if (c.key === 'attempts') val = String(exSum.attempts);
        else if (c.key === 'passed') val = String(exSum.passed);
        else if (c.key === 'passRate') val = `${exSum.passRate}%`;
        else if (c.key === 'meanScore') val = `${exSum.meanScore}%`;

        drawText(page.ctx, val, tx, page.y + miniRowH / 2, {
          font: `${px(11)}px ${c.ltr ? monoFamily : fontFamily}`,
          color: c.key === 'passRate' ? '#15803d' : '#0f172a',
          align: ta,
          dir: c.ltr ? 'ltr' : isRtl ? 'rtl' : 'ltr',
          maxWidth: c.w - px(12),
        });
      }
      page.y += miniRowH;
    }

    page.y += px(14);
  }

  // Student Gradebook Table
  if (page.y + tableHeaderH + rowH > maxY) {
    page = createNewPage();
    pages.push(page.canvas);
  }

  page.y = drawTableHeader(page.ctx, page.y);

  if (data.rows.length === 0) {
    drawText(page.ctx, labels.noRecordsLabel, pad + contentW / 2, page.y + px(36), {
      font: `${px(13)}px ${fontFamily}`,
      color: '#64748b',
      align: 'center',
    });
    page.y += px(72);
  } else {
    data.rows.forEach((row, idx) => {
      if (page.y + rowH > maxY) {
        page = createNewPage();
        pages.push(page.canvas);
        page.y = drawTableHeader(page.ctx, page.y);
      }
      page.y = drawTableRow(page.ctx, row, idx + 1, page.y, idx % 2 === 1);
    });
  }

  // Optional Signature Footer Block on last page
  if (options.includeSignatureFooter) {
    const sigH = px(82);
    if (page.y + sigH + px(16) > maxY) {
      page = createNewPage();
      pages.push(page.canvas);
    }
    const sigY = page.y + px(28);
    const colW = contentW * 0.42;
    const leftX = pad;
    const rightX = pad + contentW - colW;

    const firstSigX = isRtl ? rightX : leftX;
    const secondSigX = isRtl ? leftX : rightX;

    page.ctx.strokeStyle = '#94a3b8';
    page.ctx.lineWidth = 1.2;

    // Examiner Signature
    drawText(
      page.ctx,
      `${labels.examinerSignLabel}: ${options.examinerName}`,
      isRtl ? firstSigX + colW : firstSigX,
      sigY,
      {
        font: `600 ${px(12)}px ${fontFamily}`,
        color: '#334155',
      }
    );
    page.ctx.beginPath();
    page.ctx.moveTo(firstSigX, sigY + px(38));
    page.ctx.lineTo(firstSigX + colW, sigY + px(38));
    page.ctx.stroke();

    // Approval Signature + Date
    drawText(
      page.ctx,
      `${labels.approvalSignLabel} (${labels.dateLabel})`,
      isRtl ? secondSigX + colW : secondSigX,
      sigY,
      {
        font: `600 ${px(12)}px ${fontFamily}`,
        color: '#334155',
      }
    );
    page.ctx.beginPath();
    page.ctx.moveTo(secondSigX, sigY + px(38));
    page.ctx.lineTo(secondSigX + colW, sigY + px(38));
    page.ctx.stroke();
  }

  // Draw Footers with exact "Page X / Y" across all pages
  const totalPages = pages.length;
  pages.forEach((pCanvas, i) => {
    const pCtx = pCanvas.getContext('2d')!;
    const footerY = canvasH - pad - px(8);
    pCtx.strokeStyle = '#e2e8f0';
    pCtx.lineWidth = 1;
    pCtx.beginPath();
    pCtx.moveTo(pad, footerY - px(14));
    pCtx.lineTo(pad + contentW, footerY - px(14));
    pCtx.stroke();

    drawText(
      pCtx,
      `${labels.brand} · ${options.customTitle || labels.reportTitle}`,
      isRtl ? pad + contentW : pad,
      footerY,
      {
        font: `${px(10)}px ${fontFamily}`,
        color: '#64748b',
      }
    );
    drawText(
      pCtx,
      `${labels.pageLabel} ${i + 1} / ${totalPages}`,
      isRtl ? pad : pad + contentW,
      footerY,
      {
        font: `600 ${px(10)}px ${monoFamily}`,
        color: '#475569',
        align: isRtl ? 'left' : 'right',
        dir: 'ltr',
      }
    );
  });

  // Compile into jsPDF
  const pdf = new jsPDF({
    orientation: options.orientation,
    unit: 'mm',
    format: options.paperSize.toLowerCase() as 'a3' | 'a4' | 'a5',
  });

  pages.forEach((pCanvas, idx) => {
    if (idx > 0) {
      pdf.addPage(options.paperSize.toLowerCase(), options.orientation);
    }
    const imgData = pCanvas.toDataURL('image/png');
    pdf.addImage(imgData, 'PNG', 0, 0, pageWmm, pageHmm);
  });

  const slug =
    options.examFilter === 'all' ? 'all-assessments' : options.examFilter.slice(0, 18);
  pdf.save(`gradebook-${slug}-${options.paperSize}-${options.orientation}.pdf`);
}

function ctxOr(ctx: CanvasRenderingContext2D): CanvasRenderingContext2D {
  return ctx;
}
