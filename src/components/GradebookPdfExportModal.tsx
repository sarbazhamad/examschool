import React, { useMemo, useState } from 'react';
import { Download, FileText, Printer, X } from 'lucide-react';
import { TranslationDict } from '../i18n/translations';
import {
  estimateGradebookPageCount,
  exportGradebookPdf,
  GradebookDensity,
  GradebookMarginSize,
  GradebookPdfLabels,
  GradebookPdfOptions,
  GradebookSortBy,
  GradebookStatusFilter,
  prepareGradebookData,
} from '../lib/gradebookPdfExport';
import {
  Exam,
  InstitutionSettings,
  PaperSize,
  PrintOrientation,
  PrintSettings,
  Subject,
  Submission,
  User,
} from '../types/schema';

interface GradebookPdfExportModalProps {
  t: TranslationDict;
  dir: 'rtl' | 'ltr';
  currentUser: User;
  printSettings: PrintSettings;
  institutionSettings?: InstitutionSettings;
  onPrintSettingsChange?: (next: PrintSettings) => void;
  subjects: Subject[];
  exams: Exam[];
  users: User[];
  submissions: Submission[];
  initialExamFilter?: string;
  onClose: () => void;
}

export const GradebookPdfExportModal: React.FC<GradebookPdfExportModalProps> = ({
  t,
  dir,
  currentUser,
  printSettings,
  institutionSettings,
  onPrintSettingsChange,
  subjects,
  exams,
  users,
  submissions,
  initialExamFilter = 'all',
  onClose,
}) => {
  const [paperSize, setPaperSize] = useState<PaperSize>(printSettings.paperSize);
  const [orientation, setOrientation] = useState<PrintOrientation>(
    printSettings.orientation
  );
  const [marginSize, setMarginSize] = useState<GradebookMarginSize>('standard');
  const [density, setDensity] = useState<GradebookDensity>('comfortable');
  const [examFilter, setExamFilter] = useState<string>(initialExamFilter);
  const [statusFilter, setStatusFilter] = useState<GradebookStatusFilter>('all');
  const [sortBy, setSortBy] = useState<GradebookSortBy>('studentName');

  const [customTitle, setCustomTitle] = useState<string>(
    t.gradebookExport.defaultReportTitle
  );
  const [examinerName, setExaminerName] = useState<string>(currentUser.fullName);

  const [includeSummaryBanner, setIncludeSummaryBanner] = useState(true);
  const [includeGradeDistribution, setIncludeGradeDistribution] = useState(true);
  const [includeSubjectBreakdown, setIncludeSubjectBreakdown] = useState(true);
  const [includeSignatureFooter, setIncludeSignatureFooter] = useState(true);

  const [showStudentCode, setShowStudentCode] = useState(true);
  const [showScoreBreakdown, setShowScoreBreakdown] = useState(true);
  const [showViolations, setShowViolations] = useState(true);
  const [showSubmittedAt, setShowSubmittedAt] = useState(false);

  const [generating, setGenerating] = useState(false);

  const labels: GradebookPdfLabels = useMemo(
    () => ({
      brand: institutionSettings?.institutionName?.trim() || t.brand,
      brandSubtitle: institutionSettings?.institutionSubtitle?.trim() || t.brandSubtitle,
      reportTitle: t.gradebookExport.defaultReportTitle,
      examinerLabel: t.gradebookExport.examinerLabel,
      scopeLabel: t.gradebookExport.examFilterLabel,
      allExamsLabel: t.common.all,
      generatedLabel: new Date().toLocaleDateString(),
      submissionsLabel: t.teacher.submissionsCount,
      passRateLabel: t.teacher.passRate,
      meanScoreLabel: t.analytics.meanScore,
      medianScoreLabel: t.analytics.medianScore,
      scoreRangeLabel: t.analytics.minMaxScore,
      scoreDistributionLabel: t.teacher.scoreDistribution,
      examSummaryLabel: t.analytics.examPassRatesTitle,
      studentCol: t.roles.student,
      codeCol: t.gradebookExport.colStudentCode,
      examCol: t.analytics.examTitle,
      subjectCol: t.analytics.subject,
      statusCol: t.common.status,
      autoCol: t.teacher.autoScore,
      manualCol: t.teacher.manualScore,
      totalCol: t.teacher.totalScore,
      violationsCol: t.examRoom.violations,
      submittedCol: t.gradebookExport.colSubmittedAt,
      attemptsCol: t.analytics.attempts,
      passedCol: t.analytics.passed,
      passedStatus: t.common.passed,
      failedStatus: t.common.failed,
      pendingStatus: t.common.pendingReview,
      examinerSignLabel: t.gradebookExport.examinerSign,
      approvalSignLabel: t.gradebookExport.approvalSign,
      dateLabel: t.gradebookExport.dateLabel,
      pageLabel: t.gradebookExport.pageLabel,
      noRecordsLabel: t.common.noData,
    }),
    [t]
  );

  const currentOptions: GradebookPdfOptions = useMemo(
    () => ({
      paperSize,
      orientation,
      marginSize,
      density,
      examFilter,
      statusFilter,
      sortBy,
      includeSummaryBanner,
      includeGradeDistribution,
      includeSubjectBreakdown,
      showStudentCode,
      showScoreBreakdown,
      showViolations,
      showSubmittedAt,
      includeSignatureFooter,
      customTitle: customTitle.trim() || t.gradebookExport.defaultReportTitle,
      examinerName: examinerName.trim() || currentUser.fullName,
      institutionLogoUrl: institutionSettings?.institutionLogoUrl?.trim() || undefined,
      dir,
      labels,
    }),
    [
      paperSize,
      orientation,
      marginSize,
      density,
      examFilter,
      statusFilter,
      sortBy,
      includeSummaryBanner,
      includeGradeDistribution,
      includeSubjectBreakdown,
      showStudentCode,
      showScoreBreakdown,
      showViolations,
      showSubmittedAt,
      includeSignatureFooter,
      customTitle,
      examinerName,
      currentUser.fullName,
      institutionSettings?.institutionLogoUrl,
      dir,
      labels,
      t.gradebookExport.defaultReportTitle,
    ]
  );

  const previewData = useMemo(
    () =>
      prepareGradebookData({
        submissions,
        exams,
        subjects,
        users,
        options: currentOptions,
      }),
    [submissions, exams, subjects, users, currentOptions]
  );

  const estimatedPages = useMemo(
    () => estimateGradebookPageCount(previewData, currentOptions),
    [previewData, currentOptions]
  );

  const handleDownloadPdf = async () => {
    setGenerating(true);
    try {
      onPrintSettingsChange?.({ paperSize, orientation });
      await exportGradebookPdf({
        submissions,
        exams,
        subjects,
        users,
        options: currentOptions,
      });
    } finally {
      setGenerating(false);
    }
  };

  const handleApplyAndPrint = () => {
    onPrintSettingsChange?.({ paperSize, orientation });
    onClose();
    setTimeout(() => window.print(), 120);
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                {t.gradebookExport.modalTitle}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {t.gradebookExport.modalSubtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto px-6 py-5 space-y-6">
          {/* 1. Scope & Identity */}
          <section className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.gradebookExport.reportTitleLabel}
                </label>
                <input
                  type="text"
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.gradebookExport.examinerLabel}
                </label>
                <input
                  type="text"
                  value={examinerName}
                  onChange={(e) => setExaminerName(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.gradebookExport.examFilterLabel}
                </label>
                <select
                  value={examFilter}
                  onChange={(e) => setExamFilter(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none"
                >
                  <option value="all">{t.common.all}</option>
                  {exams.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.title}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.gradebookExport.statusFilterLabel}
                </label>
                <select
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as GradebookStatusFilter)
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none"
                >
                  <option value="all">{t.common.all}</option>
                  <option value="passed">{t.common.passed}</option>
                  <option value="failed">{t.common.failed}</option>
                  <option value="pending_review">{t.common.pendingReview}</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.gradebookExport.sortByLabel}
                </label>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as GradebookSortBy)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none"
                >
                  <option value="studentName">{t.gradebookExport.sortStudent}</option>
                  <option value="scoreDesc">{t.gradebookExport.sortScoreDesc}</option>
                  <option value="scoreAsc">{t.gradebookExport.sortScoreAsc}</option>
                  <option value="submittedDesc">{t.gradebookExport.sortDateDesc}</option>
                </select>
              </div>
            </div>
          </section>

          {/* 2. Customizable Print Layout */}
          <section className="border-t border-slate-200 pt-5 space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-2">
                  {t.gradebookExport.paperOrientationLabel}
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                    {(['A3', 'A4', 'A5'] as PaperSize[]).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setPaperSize(sz)}
                        className={`rounded-md px-3 py-1.5 font-mono text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                          paperSize === sz
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                    {(['portrait', 'landscape'] as PrintOrientation[]).map((ori) => (
                      <button
                        key={ori}
                        type="button"
                        onClick={() => setOrientation(ori)}
                        className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                          orientation === ori
                            ? 'bg-blue-700 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {t.print[ori]}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-2">
                    {t.gradebookExport.marginsLabel}
                  </label>
                  <select
                    value={marginSize}
                    onChange={(e) =>
                      setMarginSize(e.target.value as GradebookMarginSize)
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800"
                  >
                    <option value="compact">{t.gradebookExport.marginCompact}</option>
                    <option value="standard">{t.gradebookExport.marginStandard}</option>
                    <option value="wide">{t.gradebookExport.marginWide}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-2">
                    {t.gradebookExport.densityLabel}
                  </label>
                  <select
                    value={density}
                    onChange={(e) => setDensity(e.target.value as GradebookDensity)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800"
                  >
                    <option value="comfortable">
                      {t.gradebookExport.densityComfortable}
                    </option>
                    <option value="compact">{t.gradebookExport.densityCompact}</option>
                  </select>
                </div>
              </div>
            </div>
          </section>

          {/* 3. Summary Blocks & Columns */}
          <section className="border-t border-slate-200 pt-5 grid grid-cols-1 gap-6 sm:grid-cols-2">
            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-slate-700">
                {t.gradebookExport.sectionsLabel}
              </p>
              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSummaryBanner}
                  onChange={(e) => setIncludeSummaryBanner(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-blue-700"
                />
                <span>{t.gradebookExport.includeSummary}</span>
              </label>
              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeGradeDistribution}
                  onChange={(e) => setIncludeGradeDistribution(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-blue-700"
                />
                <span>{t.gradebookExport.includeDistribution}</span>
              </label>
              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSubjectBreakdown}
                  onChange={(e) => setIncludeSubjectBreakdown(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-blue-700"
                />
                <span>{t.gradebookExport.includeExamBreakdown}</span>
              </label>
              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSignatureFooter}
                  onChange={(e) => setIncludeSignatureFooter(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-blue-700"
                />
                <span>{t.gradebookExport.includeSignature}</span>
              </label>
            </div>

            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-slate-700">
                {t.gradebookExport.columnsLabel}
              </p>
              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showStudentCode}
                  onChange={(e) => setShowStudentCode(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-blue-700"
                />
                <span>{t.gradebookExport.colStudentCode}</span>
              </label>
              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showScoreBreakdown}
                  onChange={(e) => setShowScoreBreakdown(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-blue-700"
                />
                <span>{t.gradebookExport.colScoreBreakdown}</span>
              </label>
              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showViolations}
                  onChange={(e) => setShowViolations(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-blue-700"
                />
                <span>{t.gradebookExport.colViolations}</span>
              </label>
              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showSubmittedAt}
                  onChange={(e) => setShowSubmittedAt(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-blue-700"
                />
                <span>{t.gradebookExport.colSubmittedAt}</span>
              </label>
            </div>
          </section>

          {/* Live Summary Strip */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3 text-slate-700">
              <span className="font-semibold text-slate-900">
                {t.gradebookExport.previewSummaryLabel}:
              </span>
              <span className="tabular-nums">
                {previewData.totalCount} {t.gradebookExport.matchingRows}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums text-emerald-700 font-medium">
                {t.teacher.passRate}: {previewData.passRate}%
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {t.analytics.meanScore}: {previewData.meanScore}%
              </span>
            </div>
            <div className="font-mono text-slate-600 tabular-nums" dir="ltr">
              {paperSize} · {orientation} · ~{estimatedPages} {t.gradebookExport.pageLabel}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            {t.common.cancel}
          </button>
          <button
            type="button"
            onClick={handleApplyAndPrint}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>{t.gradebookExport.applyAndPrintBtn}</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={generating}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>
              {generating
                ? t.gradebookExport.generating
                : t.gradebookExport.downloadPdfBtn}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
