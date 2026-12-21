import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Download,
  FileSpreadsheet,
  Printer,
  RotateCcw,
  Search,
} from 'lucide-react';
import { TranslationDict } from '../i18n/translations';
import {
  computeComprehensiveAnalytics,
  computeInstitutionStudentAnalytics,
  DifficultyCalibrationState,
} from '../lib/analyticsEngine';
import {
  exportAnalyticsReportCsv,
  exportAnalyticsReportExcel,
  exportStudentAnalyticsCsv,
  exportStudentAnalyticsExcel,
} from '../lib/exportUtils';
import {
  AcademicStage,
  AssessmentType,
  AttendanceRecord,
  ClassSection,
  Department,
  DifficultyLevel,
  Exam,
  InstitutionSettings,
  Question,
  Subject,
  Submission,
  User,
} from '../types/schema';
import { RichTextMath } from './RichTextMath';

interface AnalyticsReportPanelProps {
  t: TranslationDict;
  scope: 'admin' | 'teacher';
  departments: Department[];
  stages?: AcademicStage[];
  sections?: ClassSection[];
  subjects: Subject[];
  questions: Question[];
  exams: Exam[];
  submissions: Submission[];
  users?: User[];
  attendanceRecords?: AttendanceRecord[];
  institutionSettings?: InstitutionSettings;
}

type QuestionSortKey = 'missDesc' | 'facilityAsc' | 'attemptsDesc' | 'discDesc';

export const AnalyticsReportPanel: React.FC<AnalyticsReportPanelProps> = ({
  t,
  scope,
  departments,
  stages = [],
  sections = [],
  subjects,
  questions,
  exams,
  submissions,
  users = [],
  attendanceRecords = [],
  institutionSettings,
}) => {
  const [departmentId, setDepartmentId] = useState<string>('all');
  const [subjectId, setSubjectId] = useState<string>('all');
  const [assessmentType, setAssessmentType] = useState<'all' | AssessmentType>('all');
  const [examId, setExamId] = useState<string>('all');

  const [questionSearch, setQuestionSearch] = useState('');
  const [questionDiffFilter, setQuestionDiffFilter] = useState<'all' | DifficultyLevel>('all');
  const [questionSort, setQuestionSort] = useState<QuestionSortKey>('missDesc');
  const [studentSearch, setStudentSearch] = useState('');

  const availableSubjects = useMemo(() => {
    if (departmentId === 'all') return subjects;
    return subjects.filter((s) => s.departmentId === departmentId);
  }, [subjects, departmentId]);

  const availableExams = useMemo(() => {
    return exams.filter((ex) => {
      if (departmentId !== 'all' && ex.departmentId !== departmentId) return false;
      if (subjectId !== 'all' && ex.subjectId !== subjectId) return false;
      if (assessmentType !== 'all' && ex.assessmentType !== assessmentType) return false;
      return true;
    });
  }, [exams, departmentId, subjectId, assessmentType]);

  const report = useMemo(() => {
    return computeComprehensiveAnalytics({
      departments,
      subjects,
      questions,
      exams,
      submissions,
      filters: {
        departmentId,
        subjectId,
        examId,
        assessmentType,
      },
    });
  }, [departments, subjects, questions, exams, submissions, departmentId, subjectId, examId, assessmentType]);

  const filteredQuestionMetrics = useMemo(() => {
    const query = questionSearch.trim().toLowerCase();
    const rows = report.questionMetrics.filter((qm) => {
      if (questionDiffFilter !== 'all' && qm.taggedDifficulty !== questionDiffFilter) {
        return false;
      }
      if (query) {
        return (
          qm.question.stem.toLowerCase().includes(query) ||
          qm.subjectName.toLowerCase().includes(query)
        );
      }
      return true;
    });

    return [...rows].sort((a, b) => {
      if (questionSort === 'facilityAsc') {
        return a.facilityIndex - b.facilityIndex || b.attempts - a.attempts;
      }
      if (questionSort === 'attemptsDesc') {
        return b.attempts - a.attempts || b.missRate - a.missRate;
      }
      if (questionSort === 'discDesc') {
        return (b.discriminationIndex ?? -2) - (a.discriminationIndex ?? -2);
      }
      return b.missRate - a.missRate || b.attempts - a.attempts;
    });
  }, [report.questionMetrics, questionSearch, questionDiffFilter, questionSort]);

  const hasActiveFilters =
    departmentId !== 'all' ||
    subjectId !== 'all' ||
    assessmentType !== 'all' ||
    examId !== 'all';

  const resetFilters = () => {
    setDepartmentId('all');
    setSubjectId('all');
    setAssessmentType('all');
    setExamId('all');
    setQuestionSearch('');
    setQuestionDiffFilter('all');
  };

  const scopeLabel = useMemo(() => {
    const parts: string[] = [];
    if (departmentId !== 'all') {
      parts.push(departments.find((d) => d.id === departmentId)?.name || departmentId);
    }
    if (subjectId !== 'all') {
      parts.push(subjects.find((s) => s.id === subjectId)?.name || subjectId);
    }
    if (assessmentType !== 'all') {
      parts.push(t.assessmentTypes[assessmentType]);
    }
    if (examId !== 'all') {
      parts.push(exams.find((e) => e.id === examId)?.title || examId);
    }
    return parts.length > 0 ? parts.join(' · ') : t.common.all;
  }, [departmentId, subjectId, assessmentType, examId, departments, subjects, exams, t]);

  const studentReport = useMemo(() => {
    if (scope !== 'admin' || users.length === 0) return null;
    return computeInstitutionStudentAnalytics({
      users,
      departments,
      stages,
      sections,
      subjects,
      exams,
      submissions,
      attendanceRecords,
      institutionSettings,
      filters: {
        departmentId,
        subjectId,
        examId,
        assessmentType,
      },
    });
  }, [
    scope,
    users,
    departments,
    stages,
    sections,
    subjects,
    exams,
    submissions,
    attendanceRecords,
    institutionSettings,
    departmentId,
    subjectId,
    examId,
    assessmentType,
  ]);

  const filteredStudentRows = useMemo(() => {
    if (!studentReport) return [];
    const q = studentSearch.trim().toLowerCase();
    if (!q) return studentReport.rows;
    return studentReport.rows.filter(
      (r) =>
        r.student.fullName.toLowerCase().includes(q) ||
        r.student.username.toLowerCase().includes(q) ||
        (r.student.studentCode || '').toLowerCase().includes(q) ||
        r.departmentName.toLowerCase().includes(q)
    );
  }, [studentReport, studentSearch]);

  const effectiveBrandName = institutionSettings?.institutionName?.trim() || t.brand;

  const { summary } = report;
  const maxBandCount = Math.max(1, ...report.gradeDistribution.map((b) => b.count));

  // SVG Pass/Fail Ring geometry
  const ringRadius = 46;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const passArcLength =
    summary.totalCompleted > 0
      ? (summary.passRate / 100) * ringCircumference
      : 0;

  const calibrationLabel = (state: DifficultyCalibrationState): string => {
    switch (state) {
      case 'aligned':
        return t.analytics.calAligned;
      case 'harder_than_tagged':
        return t.analytics.calHarder;
      case 'easier_than_tagged':
        return t.analytics.calEasier;
      default:
        return t.analytics.calInsufficient;
    }
  };

  const calibrationColor = (state: DifficultyCalibrationState): string => {
    switch (state) {
      case 'aligned':
        return 'text-emerald-700';
      case 'harder_than_tagged':
        return 'text-red-700';
      case 'easier_than_tagged':
        return 'text-amber-700';
      default:
        return 'text-slate-500';
    }
  };

  return (
    <div className="space-y-6">
      {/* Print-Only Header */}
      <div className="hidden print-only border-b border-slate-300 pb-3 mb-4">
        <div className="flex items-baseline justify-between gap-4">
          <div>
            <h1 className="text-lg font-bold text-slate-900">{t.analytics.title}</h1>
            <p className="text-xs text-slate-600 mt-0.5">
              {t.brand} · {scopeLabel}
            </p>
          </div>
          <p className="text-xs font-mono text-slate-500 tabular-nums" dir="ltr">
            {new Date().toLocaleDateString()}
          </p>
        </div>
      </div>

      {/* Report Header & Filter Toolbar */}
      <div className="no-print rounded-xl border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">{t.analytics.title}</h2>
            <p className="text-xs text-slate-500 mt-0.5">{t.analytics.subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={summary.totalCompleted === 0 && report.examBreakdown.length === 0}
              onClick={() =>
                exportAnalyticsReportCsv(report, {
                  title: t.analytics.title,
                  scopeLabel,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{t.common.exportCsv}</span>
            </button>
            <button
              type="button"
              disabled={summary.totalCompleted === 0 && report.examBreakdown.length === 0}
              onClick={() =>
                exportAnalyticsReportExcel(report, {
                  title: t.analytics.title,
                  scopeLabel,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
              <span>{t.common.exportExcel}</span>
            </button>
            {scope === 'admin' && studentReport && (
              <>
                <button
                  type="button"
                  disabled={studentReport.rows.length === 0}
                  onClick={() =>
                    exportStudentAnalyticsCsv(studentReport, {
                      title: t.analytics.studentAnalyticsTitle,
                      brandName: effectiveBrandName,
                      scopeLabel,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{t.analytics.exportStudentCsv}</span>
                </button>
                <button
                  type="button"
                  disabled={studentReport.rows.length === 0}
                  onClick={() =>
                    exportStudentAnalyticsExcel(studentReport, {
                      title: t.analytics.studentAnalyticsTitle,
                      brandName: effectiveBrandName,
                      scopeLabel,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>{t.analytics.exportStudentExcel}</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>{t.common.printPdf}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {scope === 'admin' && (
            <select
              value={departmentId}
              onChange={(e) => {
                setDepartmentId(e.target.value);
                setSubjectId('all');
                setExamId('all');
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none"
            >
              <option value="all">{t.analytics.scopeAllDepartments}</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          )}

          <select
            value={subjectId}
            onChange={(e) => {
              setSubjectId(e.target.value);
              setExamId('all');
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">{t.analytics.scopeAllSubjects}</option>
            {availableSubjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.code})
              </option>
            ))}
          </select>

          <select
            value={assessmentType}
            onChange={(e) => {
              setAssessmentType(e.target.value as 'all' | AssessmentType);
              setExamId('all');
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">{t.analytics.scopeAllTypes}</option>
            <option value="exam">{t.assessmentTypes.exam}</option>
            <option value="quiz">{t.assessmentTypes.quiz}</option>
            <option value="assignment">{t.assessmentTypes.assignment}</option>
          </select>

          <select
            value={examId}
            onChange={(e) => setExamId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">{t.analytics.scopeAllExams}</option>
            {availableExams.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.title}
              </option>
            ))}
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t.analytics.resetFilters}</span>
            </button>
          )}
        </div>
      </div>

      {/* Empty State */}
      {summary.totalCompleted === 0 && (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center space-y-3">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
            <BarChart3 className="h-5 w-5" />
          </div>
          <h3 className="text-sm font-semibold text-slate-900">
            {t.analytics.noAnalyticsTitle}
          </h3>
          <p className="mx-auto max-w-lg text-xs text-slate-500 leading-relaxed">
            {t.analytics.noAnalyticsDesc}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="no-print inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t.analytics.resetFilters}</span>
            </button>
          )}
        </div>
      )}

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">{t.teacher.passRate}</p>
          <p className="mt-2 text-2xl font-bold text-emerald-700 tabular-nums">
            {summary.passRate}%
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {summary.passedCount} {t.common.passed} · {summary.failedCount} {t.common.failed}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">{t.analytics.meanScore}</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {summary.meanScore}%
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {t.analytics.medianScore}: {summary.medianScore}%
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">{t.analytics.stdDeviation}</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            ±{summary.stdDev}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {summary.minScore}% – {summary.maxScore}%
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">{t.teacher.submissionsCount}</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {summary.totalCompleted}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {summary.gradedCount} {t.common.graded} · {summary.pendingReviewCount}{' '}
            {t.analytics.pending}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 col-span-2 lg:col-span-1">
          <p className="text-xs font-medium text-slate-500">{t.teacher.avgTime}</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {summary.avgCompletionMinutes} {t.common.minutes}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {t.analytics.violationsTotal}: {summary.totalViolations}
          </p>
        </div>
      </div>

      {/* Section 1: Pass Rate Donut + Grade Distribution Histogram */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 print-badge-card">
        {/* Pass Rate & Submission Mode Breakdown */}
        <section className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              {t.analytics.passRateOverview}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">{t.analytics.passVsFail}</p>
          </div>

          <div className="flex items-center gap-6">
            <div className="relative h-28 w-28 shrink-0">
              <svg viewBox="0 0 120 120" className="h-28 w-28 -rotate-90" role="img" aria-label={t.teacher.passRate}>
                <circle
                  cx="60"
                  cy="60"
                  r={ringRadius}
                  fill="none"
                  stroke={summary.totalCompleted > 0 ? '#fee2e2' : '#e2e8f0'}
                  strokeWidth="12"
                />
                {summary.totalCompleted > 0 && (
                  <circle
                    cx="60"
                    cy="60"
                    r={ringRadius}
                    fill="none"
                    stroke="#15803d"
                    strokeWidth="12"
                    strokeDasharray={`${passArcLength} ${ringCircumference}`}
                    strokeLinecap="butt"
                  />
                )}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-lg font-bold text-slate-900 tabular-nums">
                  {summary.passRate}%
                </span>
                <span className="text-[11px] text-slate-500">{t.common.passed}</span>
              </div>
            </div>

            <div className="min-w-0 flex-1 space-y-2.5 text-xs">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <span className="font-medium text-emerald-700">{t.common.passed}</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {summary.passedCount} (
                  {summary.totalCompleted > 0
                    ? ((summary.passedCount / summary.totalCompleted) * 100).toFixed(1)
                    : '0.0'}
                  %)
                </span>
              </div>
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <span className="font-medium text-red-700">{t.common.failed}</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {summary.failedCount} (
                  {summary.totalCompleted > 0
                    ? ((summary.failedCount / summary.totalCompleted) * 100).toFixed(1)
                    : '0.0'}
                  %)
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">{t.analytics.inProgressLabel}</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {summary.inProgressCount}
                </span>
              </div>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-4 space-y-2 text-xs">
            <p className="font-semibold text-slate-700">{t.analytics.submissionModesTitle}</p>
            <div className="grid grid-cols-3 gap-2 pt-1 text-center">
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-2 py-2">
                <p className="text-slate-500 truncate">{t.analytics.manualSubmit}</p>
                <p className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {summary.manualSubmissions}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-2 py-2">
                <p className="text-slate-500 truncate">{t.analytics.timeExpiredSubmit}</p>
                <p className="mt-1 font-mono text-sm font-bold text-amber-700 tabular-nums">
                  {summary.timeExpiredSubmissions}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-2 py-2">
                <p className="text-slate-500 truncate">{t.analytics.violationsSubmit}</p>
                <p className="mt-1 font-mono text-sm font-bold text-red-700 tabular-nums">
                  {summary.maxViolationsSubmissions}
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Grade Distribution Histogram */}
        <section className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                {t.analytics.gradeDistributionTitle}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {t.analytics.descriptiveStats}: {t.analytics.meanScore} {summary.meanScore}% ·{' '}
                {t.analytics.medianScore} {summary.medianScore}% · {t.analytics.stdDeviation}{' '}
                {summary.stdDev}
              </p>
            </div>
          </div>

          <div className="space-y-3 pt-1">
            {report.gradeDistribution.map((band) => {
              const widthPct = Math.round((band.count / maxBandCount) * 100);
              return (
                <div key={band.id} className="grid grid-cols-12 items-center gap-3 text-xs">
                  <div className="col-span-3 sm:col-span-3 flex items-center justify-between gap-2">
                    <span dir="ltr" className="font-mono font-medium text-slate-800 tabular-nums">
                      {band.label}
                    </span>
                    <span
                      dir="ltr"
                      className={`font-mono font-semibold ${
                        band.isPassingBand ? 'text-slate-600' : 'text-red-700'
                      }`}
                    >
                      {band.gradeCode}
                    </span>
                  </div>
                  <div className="col-span-6 sm:col-span-7">
                    <div className="h-4 w-full overflow-hidden rounded bg-slate-100">
                      <div
                        className={`h-full rounded transition-all ${
                          band.isPassingBand ? 'bg-blue-700' : 'bg-red-600'
                        }`}
                        style={{
                          width: `${band.count > 0 ? Math.max(4, widthPct) : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                  <div className="col-span-3 sm:col-span-2 text-end font-mono tabular-nums text-slate-800">
                    <span className="font-semibold">{band.count}</span>{' '}
                    <span className="text-slate-500">({band.percentOfTotal}%)</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Section 2: Difficulty Tier Calibration (Easy / Medium / Hard) */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden print-badge-card">
        <div className="border-b border-slate-200 px-5 py-4">
          <h3 className="text-base font-semibold text-slate-900">
            {t.analytics.difficultyCalibrationTitle}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {t.analytics.difficultyCalibrationHint}
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-start text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3 text-start">{t.analytics.taggedDifficulty}</th>
                <th className="px-4 py-3 text-end">{t.analytics.bankCount}</th>
                <th className="px-4 py-3 text-end">{t.analytics.evaluatedCount}</th>
                <th className="px-4 py-3 text-end">{t.analytics.attempts}</th>
                <th className="px-4 py-3 text-end">{t.analytics.facilityIndex}</th>
                <th className="px-4 py-3 text-end">{t.analytics.missRate}</th>
                <th className="px-4 py-3 text-end">{t.analytics.avgEarned}</th>
                <th className="px-4 py-3 text-start">{t.analytics.observedDifficulty}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.difficultyTiers.map((tier) => (
                <tr key={tier.difficulty} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 text-xs font-semibold text-slate-900">
                    {t.difficulty[tier.difficulty]}
                  </td>
                  <td className="px-4 py-3 text-end font-mono text-xs tabular-nums text-slate-700">
                    {tier.bankQuestionCount}
                  </td>
                  <td className="px-4 py-3 text-end font-mono text-xs tabular-nums text-slate-700">
                    {tier.evaluatedQuestionCount}
                  </td>
                  <td className="px-4 py-3 text-end font-mono text-xs tabular-nums text-slate-700">
                    {tier.totalAttempts}
                  </td>
                  <td className="px-4 py-3 text-end font-mono text-xs font-semibold tabular-nums text-emerald-700">
                    {tier.totalAttempts > 0 ? `${tier.correctRate}%` : '—'}
                  </td>
                  <td className="px-4 py-3 text-end font-mono text-xs font-semibold tabular-nums text-red-700">
                    {tier.totalAttempts > 0 ? `${tier.missRate}%` : '—'}
                  </td>
                  <td className="px-4 py-3 text-end font-mono text-xs tabular-nums text-slate-700">
                    {tier.totalAttempts > 0 ? `${tier.avgScorePercent}%` : '—'}
                  </td>
                  <td className={`px-4 py-3 text-xs font-medium ${calibrationColor(tier.calibration)}`}>
                    {calibrationLabel(tier.calibration)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 3: Assessment & Subject Pass Rates */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Per-Assessment Pass Rates */}
        <section
          className={`${
            report.subjectBreakdown.length > 1 ? 'lg:col-span-7' : 'lg:col-span-12'
          } rounded-xl border border-slate-200 bg-white overflow-hidden`}
        >
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="text-base font-semibold text-slate-900">
              {t.analytics.examPassRatesTitle}
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-start">{t.analytics.examTitle}</th>
                  <th className="px-4 py-3 text-end">{t.analytics.attempts}</th>
                  <th className="px-4 py-3 text-end">{t.analytics.passed}</th>
                  <th className="px-4 py-3 text-end">{t.teacher.passRate}</th>
                  <th className="px-4 py-3 text-end">{t.analytics.meanScore}</th>
                  <th className="px-4 py-3 text-end">{t.analytics.avgTime}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.examBreakdown.map((row) => (
                  <tr key={row.exam.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="text-xs font-semibold text-slate-900">{row.exam.title}</p>
                      <p className="text-[11px] text-slate-500">
                        {row.subjectName} · {t.assessmentTypes[row.exam.assessmentType]} ·{' '}
                        {t.analytics.passingThreshold}:{' '}
                        <span className="tabular-nums">{row.exam.passingScorePercent}%</span>
                      </p>
                    </td>
                    <td className="px-4 py-3 text-end font-mono text-xs tabular-nums text-slate-700">
                      {row.attemptsCount}
                    </td>
                    <td className="px-4 py-3 text-end font-mono text-xs tabular-nums text-slate-700">
                      {row.passedCount} / {row.attemptsCount}
                    </td>
                    <td className="px-4 py-3 text-end font-mono text-xs font-semibold tabular-nums">
                      <span
                        className={
                          row.attemptsCount === 0
                            ? 'text-slate-400'
                            : row.passRate >= 50
                              ? 'text-emerald-700'
                              : 'text-red-700'
                        }
                      >
                        {row.attemptsCount > 0 ? `${row.passRate}%` : '—'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-end font-mono text-xs tabular-nums text-slate-700">
                      {row.attemptsCount > 0 ? `${row.meanScore}%` : '—'}
                    </td>
                    <td className="px-4 py-3 text-end font-mono text-xs tabular-nums text-slate-600">
                      {row.avgMinutes > 0 ? `${row.avgMinutes} ${t.common.minutes}` : '—'}
                    </td>
                  </tr>
                ))}
                {report.examBreakdown.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-xs text-slate-400">
                      {t.common.noData}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Per-Subject Pass Rates (when multiple subjects exist in scope) */}
        {report.subjectBreakdown.length > 1 && (
          <section className="lg:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="text-base font-semibold text-slate-900">
                {t.analytics.subjectPassRatesTitle}
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-start text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-3 text-start">{t.analytics.subject}</th>
                    <th className="px-4 py-3 text-end">{t.analytics.attempts}</th>
                    <th className="px-4 py-3 text-end">{t.teacher.passRate}</th>
                    <th className="px-4 py-3 text-end">{t.analytics.meanScore}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.subjectBreakdown.map((sub) => (
                    <tr key={sub.subject.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="text-xs font-semibold text-slate-900">{sub.subject.name}</p>
                        <p className="text-[11px] text-slate-500">
                          {sub.departmentName} · <span className="font-mono">{sub.subject.code}</span>
                        </p>
                      </td>
                      <td className="px-4 py-3 text-end font-mono text-xs tabular-nums text-slate-700">
                        {sub.attemptsCount}
                      </td>
                      <td className="px-4 py-3 text-end font-mono text-xs font-semibold tabular-nums">
                        <span
                          className={
                            sub.attemptsCount === 0
                              ? 'text-slate-400'
                              : sub.passRate >= 50
                                ? 'text-emerald-700'
                                : 'text-red-700'
                          }
                        >
                          {sub.attemptsCount > 0 ? `${sub.passRate}%` : '—'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-end font-mono text-xs tabular-nums text-slate-700">
                        {sub.attemptsCount > 0 ? `${sub.meanScore}%` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>

      {/* Section 4: Per-Question Difficulty & Discrimination Matrix */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              {t.analytics.questionMatrixTitle}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {filteredQuestionMetrics.length} / {report.questionMetrics.length}{' '}
              {t.analytics.evaluatedCount}
            </p>
          </div>

          <div className="no-print flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 start-3 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={questionSearch}
                onChange={(e) => setQuestionSearch(e.target.value)}
                placeholder={t.common.search}
                className="w-48 rounded-lg border border-slate-200 bg-white py-1.5 ps-8 pe-3 text-xs focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(['all', 'easy', 'medium', 'hard'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setQuestionDiffFilter(lvl)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
                    questionDiffFilter === lvl
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {lvl === 'all' ? t.common.all : t.difficulty[lvl]}
                </button>
              ))}
            </div>

            <select
              value={questionSort}
              onChange={(e) => setQuestionSort(e.target.value as QuestionSortKey)}
              aria-label={t.analytics.sortBy}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="missDesc">{t.analytics.sortMissDesc}</option>
              <option value="facilityAsc">{t.analytics.sortFacilityAsc}</option>
              <option value="attemptsDesc">{t.analytics.sortAttemptsDesc}</option>
              <option value="discDesc">{t.analytics.sortDiscDesc}</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-start text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3 text-start">{t.nav.questionBank}</th>
                <th className="px-4 py-3 text-start">{t.analytics.taggedDifficulty}</th>
                <th className="px-4 py-3 text-start">{t.analytics.observedDifficulty}</th>
                <th className="px-4 py-3 text-end">{t.analytics.attempts}</th>
                <th className="px-4 py-3 text-end">{t.analytics.facilityIndex}</th>
                <th className="px-4 py-3 text-end">{t.analytics.missRate}</th>
                <th className="px-4 py-3 text-end">{t.analytics.avgEarned}</th>
                <th className="px-4 py-3 text-end">{t.analytics.discriminationIndex}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredQuestionMetrics.map((qm) => {
                const observedDiffLabel =
                  qm.observedDifficulty === 'no_data'
                    ? '—'
                    : t.difficulty[qm.observedDifficulty];
                const mismatch =
                  qm.observedDifficulty !== 'no_data' &&
                  qm.observedDifficulty !== qm.taggedDifficulty;

                return (
                  <tr key={qm.question.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 max-w-sm">
                      <div className="text-xs font-medium text-slate-900 line-clamp-2">
                        <RichTextMath text={qm.question.stem} />
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {qm.subjectName} · {t.questionTypes[qm.type]}
                        {qm.unansweredCount > 0 && (
                          <span className="tabular-nums">
                            {' '}
                            · {t.analytics.unansweredRate}: {qm.unansweredCount}
                          </span>
                        )}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                      {t.difficulty[qm.taggedDifficulty]}
                    </td>
                    <td
                      className={`px-4 py-3 text-xs font-medium whitespace-nowrap ${
                        mismatch ? 'text-amber-700' : 'text-slate-700'
                      }`}
                    >
                      {observedDiffLabel}
                    </td>
                    <td className="px-4 py-3 text-end font-mono text-xs tabular-nums text-slate-700">
                      {qm.attempts}
                    </td>
                    <td className="px-4 py-3 text-end font-mono text-xs tabular-nums text-emerald-700 font-semibold">
                      {qm.facilityIndex}%
                    </td>
                    <td className="px-4 py-3 text-end font-mono text-xs tabular-nums">
                      <span
                        className={
                          qm.missRate >= 55
                            ? 'font-semibold text-red-700'
                            : 'text-slate-700'
                        }
                      >
                        {qm.missRate}%
                      </span>
                    </td>
                    <td className="px-4 py-3 text-end font-mono text-xs tabular-nums text-slate-700">
                      {qm.avgEarnedPoints} / {qm.question.points}
                    </td>
                    <td className="px-4 py-3 text-end font-mono text-xs tabular-nums">
                      {qm.discriminationIndex !== null ? (
                        <span
                          className={
                            qm.discriminationIndex >= 0.3
                              ? 'font-semibold text-emerald-700'
                              : qm.discriminationIndex < 0.1
                                ? 'font-semibold text-red-700'
                                : 'text-slate-700'
                          }
                        >
                          {qm.discriminationIndex > 0 ? `+${qm.discriminationIndex}` : qm.discriminationIndex}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filteredQuestionMetrics.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-400">
                    {t.common.noData}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 5: Institution-Wide Student Analytics Breakdown & Export (Admin Only) */}
      {scope === 'admin' && studentReport && (
        <section className="rounded-xl border border-indigo-200/80 bg-white overflow-hidden">
          <div className="border-b border-indigo-100 bg-gradient-to-l from-indigo-50/70 via-white to-sky-50/60 px-5 py-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                {t.analytics.studentAnalyticsTitle}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {t.analytics.studentAnalyticsSubtitle}
              </p>
            </div>

            <div className="no-print flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-2.5 start-3 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  placeholder={t.common.search}
                  className="w-48 rounded-lg border border-slate-200 bg-white py-1.5 ps-8 pe-3 text-xs focus:border-indigo-600 focus:outline-none"
                />
              </div>
              <button
                type="button"
                disabled={studentReport.rows.length === 0}
                onClick={() =>
                  exportStudentAnalyticsCsv(studentReport, {
                    title: t.analytics.studentAnalyticsTitle,
                    brandName: effectiveBrandName,
                    scopeLabel,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{t.common.exportCsv}</span>
              </button>
              <button
                type="button"
                disabled={studentReport.rows.length === 0}
                onClick={() =>
                  exportStudentAnalyticsExcel(studentReport, {
                    title: t.analytics.studentAnalyticsTitle,
                    brandName: effectiveBrandName,
                    scopeLabel,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>{t.common.exportExcel}</span>
              </button>
            </div>
          </div>

          {/* Institution Student Summary Strip */}
          <div className="grid grid-cols-2 gap-3 border-b border-slate-100 bg-slate-50/60 px-5 py-3 sm:grid-cols-5 text-xs">
            <div>
              <span className="text-slate-500 block">{t.nav.students}</span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {studentReport.summary.totalStudents}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">{t.analytics.studentsAssessed}</span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {studentReport.summary.studentsWithAttempts}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">{t.analytics.institutionMean}</span>
              <span className="font-mono font-bold text-sky-700 tabular-nums">
                {studentReport.summary.institutionMeanScore}%
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">{t.analytics.avgGpa}</span>
              <span className="font-mono font-bold text-indigo-800 tabular-nums">
                {studentReport.summary.avgGpa.toFixed(2)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">{t.wave2.attendanceRate}</span>
              <span className="font-mono font-bold text-emerald-700 tabular-nums">
                {studentReport.summary.avgAttendanceRate !== null
                  ? `${studentReport.summary.avgAttendanceRate}%`
                  : '—'}
              </span>
            </div>
          </div>

          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-start text-xs">
              <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-2.5 text-start">{t.roles.student}</th>
                  <th className="px-4 py-2.5 text-start">{t.admin.departments}</th>
                  <th className="px-4 py-2.5 text-end">{t.analytics.attempts}</th>
                  <th className="px-4 py-2.5 text-end">{t.teacher.passRate}</th>
                  <th className="px-4 py-2.5 text-end">{t.analytics.meanScore}</th>
                  <th className="px-4 py-2.5 text-end">{t.wave2.weightedScore}</th>
                  <th className="px-4 py-2.5 text-center">{t.wave2.letterGrade}</th>
                  <th className="px-4 py-2.5 text-end">{t.wave2.gpaLabel}</th>
                  <th className="px-4 py-2.5 text-end">{t.wave2.attendanceRate}</th>
                  <th className="px-4 py-2.5 text-end">{t.examRoom.violations}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStudentRows.map((row) => (
                  <tr key={row.student.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900">{row.student.fullName}</div>
                      <div dir="ltr" className="font-mono text-[11px] text-slate-500">
                        {row.student.studentCode || `@${row.student.username}`}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">
                      {[row.departmentName, row.stageName !== '—' ? row.stageName : null, row.sectionName !== '—' ? row.sectionName : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </td>
                    <td dir="ltr" className="px-4 py-2.5 text-end font-mono tabular-nums">
                      {row.attemptsCount}
                    </td>
                    <td dir="ltr" className="px-4 py-2.5 text-end font-mono tabular-nums">
                      {row.attemptsCount > 0 ? `${row.passRate}%` : '—'}
                    </td>
                    <td dir="ltr" className="px-4 py-2.5 text-end font-mono tabular-nums">
                      {row.meanScore !== null ? `${row.meanScore}%` : '—'}
                    </td>
                    <td
                      dir="ltr"
                      className="px-4 py-2.5 text-end font-mono font-bold text-indigo-800 tabular-nums"
                    >
                      {row.weightedPercent !== null ? `${row.weightedPercent}%` : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      <span className="inline-flex rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono font-bold text-indigo-900">
                        {row.letterGrade}
                      </span>
                    </td>
                    <td dir="ltr" className="px-4 py-2.5 text-end font-mono font-semibold tabular-nums">
                      {row.gpaPoints !== null ? row.gpaPoints.toFixed(2) : '—'}
                    </td>
                    <td dir="ltr" className="px-4 py-2.5 text-end font-mono tabular-nums">
                      {row.attendanceRate !== null ? `${row.attendanceRate}%` : '—'}
                    </td>
                    <td
                      dir="ltr"
                      className={`px-4 py-2.5 text-end font-mono tabular-nums ${
                        row.totalViolations > 0 ? 'font-bold text-red-700' : 'text-slate-500'
                      }`}
                    >
                      {row.totalViolations}
                    </td>
                  </tr>
                ))}
                {filteredStudentRows.length === 0 && (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-xs text-slate-400">
                      {t.common.noData}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
