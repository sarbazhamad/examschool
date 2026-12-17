import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { TranslationDict } from '../i18n/translations';
import { apiClient } from '../lib/apiClient';
import { exportSubmissionsCsv, exportSubmissionsExcel } from '../lib/exportUtils';
import { evaluateAutoQuestion, isManualQuestion } from '../lib/gradingEngine';
import {
  AssessmentType,
  AuditLog,
  Department,
  DifficultyLevel,
  Exam,
  ManualQuestionGrade,
  Question,
  QuestionType,
  RubricCriterion,
  Subject,
  Submission,
  User,
} from '../types/schema';
import { DiagramImage } from './DiagramImage';
import { RichTextMath } from './RichTextMath';

interface TeacherDashboardProps {
  t: TranslationDict;
  currentUser: User;
  activeTab: string;
  onTabChange: (tab: string) => void;
  departments: Department[];
  subjects: Subject[];
  users: User[];
  questions: Question[];
  exams: Exam[];
  submissions: Submission[];
  onDataUpdate: (patch: {
    questions?: Question[];
    exams?: Exam[];
    submissions?: Submission[];
    auditLogs?: AuditLog[];
  }) => void;
}

const BUILTIN_DIAGRAMS = [
  {
    label: 'Physics Optics (Prism & Lens)',
    url: '/src/assets/images/diagram_physics_optics_1797439917340.jpg',
  },
  {
    label: 'Eukaryotic Cell Structure',
    url: '/src/assets/images/diagram_biology_cell_1797439915881.jpg',
  },
  {
    label: 'Geometry Inscribed Triangle',
    url: '/src/assets/images/diagram_geometry_triangle_1797439918467.jpg',
  },
];

const LATEX_SNIPPETS = [
  { label: 'a/b', code: ' $\\frac{a}{b}$ ' },
  { label: '√x', code: ' $\\sqrt{x}$ ' },
  { label: 'x²', code: ' $x^2$ ' },
  { label: '∫', code: ' $\\int_a^b f(x)\\,dx$ ' },
  { label: 'Σ', code: ' $\\sum_{i=1}^n x_i$ ' },
  { label: 'θ', code: ' $\\theta$ ' },
];

function toLocalDateTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

export const TeacherDashboard: React.FC<TeacherDashboardProps> = ({
  t,
  currentUser,
  activeTab,
  onTabChange,
  departments,
  subjects,
  users,
  questions,
  exams,
  submissions,
  onDataUpdate,
}) => {
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Analytics filter
  const [analyticsExamId, setAnalyticsExamId] = useState<string>('all');

  // Question Bank filters
  const [qSearch, setQSearch] = useState('');
  const [qSubjectFilter, setQSubjectFilter] = useState<string>('all');
  const [qDiffFilter, setQDiffFilter] = useState<'all' | DifficultyLevel>('all');
  const [showCreateQuestion, setShowCreateQuestion] = useState(false);

  // Exam modal
  const [showCreateExam, setShowCreateExam] = useState(false);

  // Manual Grading modal
  const [gradingSubmission, setGradingSubmission] = useState<Submission | null>(null);
  const [draftManualGrades, setDraftManualGrades] = useState<Record<string, ManualQuestionGrade>>(
    {}
  );

  // Create Question Form State
  const [qForm, setQForm] = useState({
    subjectId: subjects[0]?.id || '',
    type: 'mcq_single' as QuestionType,
    difficulty: 'medium' as DifficultyLevel,
    points: 4,
    stem: '',
    imageUrl: '',
    explanation: '',
    options: [
      { id: 'opt-1', text: '' },
      { id: 'opt-2', text: '' },
      { id: 'opt-3', text: '' },
      { id: 'opt-4', text: '' },
    ],
    correctOptionIds: ['opt-1'],
    correctBoolean: true,
    acceptedAnswersRaw: '',
    matchingPairs: [
      { id: 'mp-1', left: '', right: '' },
      { id: 'mp-2', left: '', right: '' },
    ],
    rubric: [
      { id: 'rub-a', title: 'وردی زانستی', maxPoints: 3, description: '' },
      { id: 'rub-b', title: 'ڕوونکردنەوە و نموونە', maxPoints: 2, description: '' },
    ] as RubricCriterion[],
  });

  // Create Exam Form State
  const [examForm, setExamForm] = useState({
    title: '',
    description: '',
    assessmentType: 'exam' as AssessmentType,
    subjectId: subjects[0]?.id || '',
    departmentId: departments[0]?.id || '',
    durationMinutes: 20,
    passingScorePercent: 50,
    attemptLimit: 2,
    negativeMarkingPenalty: 0,
    maxViolations: 3,
    shuffleQuestions: true,
    shuffleOptions: true,
    selectionMode: 'fixed' as 'fixed' | 'pool_by_difficulty',
    questionIds: questions
      .filter((q) => !subjects[0]?.id || q.subjectId === subjects[0]?.id)
      .slice(0, 4)
      .map((q) => q.id),
    poolEasy: 2,
    poolMedium: 1,
    poolHard: 1,
    availableFrom: toLocalDateTimeInput(new Date(Date.now() - 3600_000)),
    availableUntil: toLocalDateTimeInput(new Date(Date.now() + 7 * 86400_000)),
    resultsReleased: false,
  });

  useEffect(() => {
    if (subjects.length > 0 && !subjects.some((s) => s.id === qForm.subjectId)) {
      setQForm((p) => ({ ...p, subjectId: subjects[0].id }));
    }
    if (subjects.length > 0 && !subjects.some((s) => s.id === examForm.subjectId)) {
      const nextSubjectId = subjects[0].id;
      setExamForm((p) => ({
        ...p,
        subjectId: nextSubjectId,
        questionIds: questions
          .filter((q) => q.subjectId === nextSubjectId)
          .slice(0, 4)
          .map((q) => q.id),
      }));
    }
  }, [subjects, qForm.subjectId, examForm.subjectId, questions]);

  useEffect(() => {
    if (departments.length > 0 && !departments.some((d) => d.id === examForm.departmentId)) {
      setExamForm((p) => ({ ...p, departmentId: departments[0].id }));
    }
  }, [departments, examForm.departmentId]);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const examMap = useMemo(() => new Map(exams.map((e) => [e.id, e])), [exams]);
  const questionMap = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);

  const completedSubmissions = useMemo(
    () => submissions.filter((s) => s.status !== 'in_progress'),
    [submissions]
  );

  // Analytics Computation
  const analyticsData = useMemo(() => {
    const targetSubs = completedSubmissions.filter(
      (s) => analyticsExamId === 'all' || s.examId === analyticsExamId
    );
    const count = targetSubs.length;
    const avgScore =
      count > 0
        ? Number((targetSubs.reduce((sum, s) => sum + s.percentage, 0) / count).toFixed(1))
        : 0;
    const passCount = targetSubs.filter((s) => s.passed).length;
    const passRate = count > 0 ? Math.round((passCount / count) * 100) : 0;

    const durations = targetSubs
      .map((s) => {
        if (!s.submittedAt) return 0;
        return Math.max(
          1,
          Math.round(
            (new Date(s.submittedAt).getTime() - new Date(s.startedAt).getTime()) / 60_000
          )
        );
      })
      .filter((d) => d > 0);
    const avgTime =
      durations.length > 0
        ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
        : 0;

    const buckets = [
      { label: '0–49%', min: 0, max: 49.99, count: 0 },
      { label: '50–69%', min: 50, max: 69.99, count: 0 },
      { label: '70–84%', min: 70, max: 84.99, count: 0 },
      { label: '85–100%', min: 85, max: 100.1, count: 0 },
    ];
    for (const s of targetSubs) {
      const b = buckets.find((bk) => s.percentage >= bk.min && s.percentage <= bk.max);
      if (b) b.count++;
    }

    // Per-question item analysis
    const itemStats = new Map<
      string,
      { question: Question; attempts: number; misses: number; earnedSum: number }
    >();
    for (const s of targetSubs) {
      const ex = examMap.get(s.examId);
      for (const qId of s.orderedQuestionIds) {
        const q = questionMap.get(qId);
        if (!q) continue;
        const curr = itemStats.get(qId) || {
          question: q,
          attempts: 0,
          misses: 0,
          earnedSum: 0,
        };
        curr.attempts++;
        if (isManualQuestion(q.type)) {
          const mg = s.manualGrades[qId];
          const earned = mg ? mg.score : 0;
          curr.earnedSum += earned;
          if (mg && earned < q.points * 0.5) curr.misses++;
        } else {
          const res = evaluateAutoQuestion(q, s.answers[qId], ex?.negativeMarkingPenalty || 0);
          curr.earnedSum += Math.max(0, res.earned);
          if (!res.isCorrect) curr.misses++;
        }
        itemStats.set(qId, curr);
      }
    }

    const itemAnalysis = Array.from(itemStats.values())
      .map((st) => ({
        ...st,
        missRate: st.attempts > 0 ? Math.round((st.misses / st.attempts) * 100) : 0,
        avgPoints:
          st.attempts > 0 ? Number((st.earnedSum / st.attempts).toFixed(2)) : 0,
      }))
      .sort((a, b) => b.missRate - a.missRate);

    return { count, avgScore, passRate, avgTime, buckets, itemAnalysis };
  }, [completedSubmissions, analyticsExamId, examMap, questionMap]);

  const filteredQuestions = useMemo(() => {
    return questions.filter((q) => {
      if (qSubjectFilter !== 'all' && q.subjectId !== qSubjectFilter) return false;
      if (qDiffFilter !== 'all' && q.difficulty !== qDiffFilter) return false;
      if (qSearch.trim()) {
        return q.stem.toLowerCase().includes(qSearch.trim().toLowerCase());
      }
      return true;
    });
  }, [questions, qSubjectFilter, qDiffFilter, qSearch]);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setQForm((p) => ({ ...p, imageUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCreateQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qForm.stem.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const payload: Partial<Question> = {
        subjectId: qForm.subjectId || subjects[0]?.id,
        authorId: currentUser.id,
        type: qForm.type,
        difficulty: qForm.difficulty,
        points: Number(qForm.points),
        stem: qForm.stem.trim(),
        imageUrl: qForm.imageUrl.trim() || undefined,
        explanation: qForm.explanation.trim() || undefined,
      };
      if (qForm.type === 'mcq_single' || qForm.type === 'mcq_multi') {
        payload.options = qForm.options.filter((o) => o.text.trim());
        payload.correctOptionIds = qForm.correctOptionIds;
      } else if (qForm.type === 'true_false') {
        payload.correctBoolean = qForm.correctBoolean;
      } else if (qForm.type === 'fill_blank') {
        payload.acceptedAnswers = qForm.acceptedAnswersRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      } else if (qForm.type === 'matching') {
        payload.matchingPairs = qForm.matchingPairs.filter(
          (m) => m.left.trim() && m.right.trim()
        );
      } else if (qForm.type === 'short_answer' || qForm.type === 'long_essay') {
        payload.rubric = qForm.rubric.filter((r) => r.title.trim());
      }

      const res = await apiClient.createQuestion(payload);
      onDataUpdate({ questions: res.questions, auditLogs: res.auditLogs });
      setShowCreateQuestion(false);
      setQForm((p) => ({ ...p, stem: '', imageUrl: '', explanation: '' }));
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteQuestion = async (id: string) => {
    setBusy(true);
    try {
      const res = await apiClient.deleteQuestion(id);
      onDataUpdate({ questions: res.questions, exams: res.exams });
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!examForm.title.trim()) return;
    const fromMs = new Date(examForm.availableFrom).getTime();
    const untilMs = new Date(examForm.availableUntil).getTime();
    if (Number.isNaN(fromMs) || Number.isNaN(untilMs) || untilMs <= fromMs) {
      setErrorMsg(`${t.auth.deadlineLabel} > ${t.teacher.availableFrom}`);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.createExam({
        title: examForm.title.trim(),
        description: examForm.description.trim(),
        assessmentType: examForm.assessmentType,
        subjectId: examForm.subjectId || subjects[0]?.id,
        departmentId: examForm.departmentId || departments[0]?.id,
        teacherId: currentUser.id,
        durationMinutes: Number(examForm.durationMinutes),
        passingScorePercent: Number(examForm.passingScorePercent),
        attemptLimit: Number(examForm.attemptLimit),
        negativeMarkingPenalty: Number(examForm.negativeMarkingPenalty),
        maxViolations: Number(examForm.maxViolations),
        shuffleQuestions: examForm.shuffleQuestions,
        shuffleOptions: examForm.shuffleOptions,
        selectionMode: examForm.selectionMode,
        questionIds: examForm.questionIds,
        poolConfig:
          examForm.selectionMode === 'pool_by_difficulty'
            ? {
                easy: Number(examForm.poolEasy),
                medium: Number(examForm.poolMedium),
                hard: Number(examForm.poolHard),
              }
            : undefined,
        availableFrom: new Date(examForm.availableFrom).toISOString(),
        availableUntil: new Date(examForm.availableUntil).toISOString(),
        resultsReleased: examForm.resultsReleased,
        status: 'published',
      });
      onDataUpdate({ exams: res.exams, auditLogs: res.auditLogs });
      setShowCreateExam(false);
      setExamForm((p) => ({ ...p, title: '', description: '' }));
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRelease = async (examId: string) => {
    setBusy(true);
    try {
      const res = await apiClient.toggleExamRelease(examId);
      onDataUpdate({ exams: res.exams, auditLogs: res.auditLogs });
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openGradingModal = (sub: Submission) => {
    setGradingSubmission(sub);
    setDraftManualGrades({ ...sub.manualGrades });
  };

  const handleSaveManualGrades = async () => {
    if (!gradingSubmission) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.gradeSubmission(gradingSubmission.id, {
        manualGrades: draftManualGrades,
      });
      onDataUpdate({
        submissions: submissions.map((s) =>
          s.id === res.submission.id ? res.submission : s
        ),
        auditLogs: res.auditLogs,
      });
      setGradingSubmission(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const maxBucket = Math.max(1, ...analyticsData.buckets.map((b) => b.count));

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <span>{errorMsg}</span>
          <button onClick={() => setErrorMsg(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Teacher Subject Ownership Strip */}
      <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-slate-600">
          <BookOpen className="h-4 w-4 text-blue-700 shrink-0" />
          <span className="font-semibold text-slate-900">{t.auth.mySubjectsLabel}:</span>
          {subjects.length > 0 ? (
            <span className="text-slate-700">
              {subjects.map((s) => `${s.name} (${s.code})`).join(' · ')}
            </span>
          ) : (
            <span className="text-amber-700">{t.common.noData}</span>
          )}
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="no-print flex flex-wrap items-center gap-1 border-b border-slate-200 pb-3">
        {[
          { id: 'overview', label: t.nav.overview },
          { id: 'questionBank', label: t.nav.questionBank },
          { id: 'exams', label: t.nav.exams },
          { id: 'grading', label: t.nav.grading },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => onTabChange(tab.id)}
            className={`whitespace-nowrap shrink-0 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              activeTab === tab.id
                ? 'bg-blue-700 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 1. ANALYTICS OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="no-print flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-slate-900">{t.nav.overview}</h2>
            <div className="flex items-center gap-2">
              <select
                value={analyticsExamId}
                onChange={(e) => setAnalyticsExamId(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800"
              >
                <option value="all">{t.common.all}</option>
                {exams.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.title}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Printer className="h-4 w-4" />
                <span>{t.common.printPdf}</span>
              </button>
            </div>
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs font-medium text-slate-500">{t.teacher.avgScore}</p>
              <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {analyticsData.avgScore}%
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs font-medium text-slate-500">{t.teacher.passRate}</p>
              <p className="mt-2 text-2xl font-bold text-emerald-700 tabular-nums">
                {analyticsData.passRate}%
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs font-medium text-slate-500">{t.teacher.avgTime}</p>
              <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {analyticsData.avgTime} {t.common.minutes}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs font-medium text-slate-500">{t.teacher.submissionsCount}</p>
              <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {analyticsData.count}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
            {/* Score Distribution Chart */}
            <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <h3 className="text-base font-semibold text-slate-900">
                {t.teacher.scoreDistribution}
              </h3>
              <div className="space-y-3 pt-2">
                {analyticsData.buckets.map((b) => {
                  const widthPct = Math.round((b.count / maxBucket) * 100);
                  return (
                    <div key={b.label} className="space-y-1">
                      <div className="flex justify-between text-xs text-slate-600 tabular-nums">
                        <span dir="ltr" className="font-mono">
                          {b.label}
                        </span>
                        <span className="font-semibold text-slate-900">{b.count}</span>
                      </div>
                      <div className="h-3 w-full overflow-hidden rounded bg-slate-100">
                        <div
                          className="h-full rounded bg-blue-700 transition-all"
                          style={{ width: `${b.count > 0 ? Math.max(8, widthPct) : 0}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Per-Question Item Analysis */}
            <div className="lg:col-span-3 rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-4">
                <h3 className="text-base font-semibold text-slate-900">
                  {t.teacher.itemAnalysis}
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-start text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-4 py-3 text-start">{t.nav.questionBank}</th>
                      <th className="px-4 py-3 text-end">{t.teacher.attempts}</th>
                      <th className="px-4 py-3 text-end">{t.teacher.missRate}</th>
                      <th className="px-4 py-3 text-end">{t.teacher.avgScore}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {analyticsData.itemAnalysis.map((item) => (
                      <tr key={item.question.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 text-xs text-slate-800 max-w-xs truncate">
                          {item.question.stem}
                        </td>
                        <td className="px-4 py-3 text-end font-mono text-xs tabular-nums">
                          {item.attempts}
                        </td>
                        <td className="px-4 py-3 text-end font-mono text-xs tabular-nums">
                          <span
                            className={
                              item.missRate >= 50
                                ? 'font-semibold text-red-700'
                                : 'text-slate-700'
                            }
                          >
                            {item.missRate}%
                          </span>
                        </td>
                        <td className="px-4 py-3 text-end font-mono text-xs tabular-nums">
                          {item.avgPoints} / {item.question.points}
                        </td>
                      </tr>
                    ))}
                    {analyticsData.itemAnalysis.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-xs text-slate-500">
                          {t.common.noData}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. QUESTION BANK */}
      {activeTab === 'questionBank' && (
        <div className="space-y-4">
          {subjects.length === 0 && (
            <div className="no-print rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              {t.teacher.noSubjectsHint}
            </div>
          )}

          <div className="no-print flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-2.5 start-3 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={qSearch}
                  onChange={(e) => setQSearch(e.target.value)}
                  placeholder={t.common.search}
                  className="rounded-lg border border-slate-200 bg-white py-2 ps-9 pe-3 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <select
                value={qSubjectFilter}
                onChange={(e) => setQSubjectFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
              >
                <option value="all">{t.common.all}</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(['all', 'easy', 'medium', 'hard'] as const).map((d) => (
                  <button
                    key={d}
                    onClick={() => setQDiffFilter(d)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                      qDiffFilter === d
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {d === 'all' ? t.common.all : t.difficulty[d]}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Printer className="h-4 w-4" />
                <span>{t.common.printPdf}</span>
              </button>
              <button
                onClick={() => setShowCreateQuestion(true)}
                disabled={subjects.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>{t.teacher.newQuestion}</span>
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {filteredQuestions.map((q) => (
              <div
                key={q.id}
                className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="space-y-2 min-w-0 flex-1">
                  <p className="text-xs text-slate-500">
                    {subjectMap.get(q.subjectId)?.name || '—'} <span aria-hidden="true">·</span>{' '}
                    {t.questionTypes[q.type]} <span aria-hidden="true">·</span>{' '}
                    {t.difficulty[q.difficulty]} <span aria-hidden="true">·</span>{' '}
                    <span className="tabular-nums">
                      {q.points} {t.common.points}
                    </span>
                  </p>
                  <div className="text-sm font-medium text-slate-900 leading-relaxed">
                    <RichTextMath text={q.stem} />
                  </div>
                  {q.options && (
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 pt-1">
                      {q.options.map((o) => {
                        const isCorr = q.correctOptionIds?.includes(o.id);
                        return (
                          <span
                            key={o.id}
                            className={isCorr ? 'font-semibold text-emerald-700' : ''}
                          >
                            {isCorr ? '✓ ' : '• '}
                            <RichTextMath text={o.text} />
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {q.imageUrl && (
                    <DiagramImage
                      src={q.imageUrl}
                      alt={q.stem.slice(0, 30)}
                      className="h-16 w-20 object-cover"
                    />
                  )}
                  <button
                    onClick={() => handleDeleteQuestion(q.id)}
                    disabled={busy}
                    title={t.common.delete}
                    className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. EXAMS & RULES */}
      {activeTab === 'exams' && (
        <div className="space-y-4">
          {subjects.length === 0 && (
            <div className="no-print rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              {t.teacher.noSubjectsHint}
            </div>
          )}
          <div className="no-print flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-slate-900">{t.nav.exams}</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Printer className="h-4 w-4" />
                <span>{t.common.printPdf}</span>
              </button>
              <button
                onClick={() => setShowCreateExam(true)}
                disabled={subjects.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>{t.teacher.newExam}</span>
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {exams.map((ex) => (
              <div
                key={ex.id}
                className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col gap-4 md:flex-row md:items-center md:justify-between"
              >
                <div className="space-y-1.5">
                  <p className="text-xs text-slate-500 tabular-nums">
                    <span className="font-semibold text-blue-700">
                      {t.assessmentTypes[ex.assessmentType || 'exam']}
                    </span>{' '}
                    <span aria-hidden="true">·</span> {subjectMap.get(ex.subjectId)?.name || '—'}{' '}
                    <span aria-hidden="true">·</span> {ex.durationMinutes} {t.common.minutes}{' '}
                    <span aria-hidden="true">·</span> {t.teacher.passingScore}:{' '}
                    {ex.passingScorePercent}% <span aria-hidden="true">·</span>{' '}
                    {t.teacher.attemptLimit}: {ex.attemptLimit} <span aria-hidden="true">·</span>{' '}
                    {t.teacher.maxViolations}: {ex.maxViolations}
                  </p>
                  <h3 className="text-base font-semibold text-slate-900">{ex.title}</h3>
                  <p className="text-xs text-slate-600">{ex.description}</p>
                  <p className="text-xs text-slate-500 tabular-nums">
                    <span>
                      {t.teacher.availableFrom}:{' '}
                      <span dir="ltr" className="font-mono">
                        {new Date(ex.availableFrom).toLocaleString()}
                      </span>
                    </span>{' '}
                    <span aria-hidden="true">·</span>{' '}
                    <span className="font-medium text-slate-700">
                      {t.auth.deadlineLabel}:{' '}
                      <span dir="ltr" className="font-mono">
                        {new Date(ex.availableUntil).toLocaleString()}
                      </span>
                    </span>{' '}
                    <span aria-hidden="true">·</span>{' '}
                    {ex.selectionMode === 'pool_by_difficulty'
                      ? `Pool (${ex.poolConfig?.easy || 0}E/${ex.poolConfig?.medium || 0}M/${ex.poolConfig?.hard || 0}H)`
                      : `${ex.questionIds.length} questions`}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => handleToggleRelease(ex.id)}
                    disabled={busy}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 ${
                      ex.resultsReleased
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {ex.resultsReleased ? (
                      <>
                        <Eye className="h-4 w-4" />
                        <span>{t.common.released}</span>
                      </>
                    ) : (
                      <>
                        <EyeOff className="h-4 w-4" />
                        <span>{t.teacher.releaseResults}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. GRADING & REPORTS */}
      {activeTab === 'grading' && (
        <div className="space-y-4">
          <div className="no-print flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-slate-900">
              {t.teacher.manualGradingQueue}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => exportSubmissionsCsv(completedSubmissions, exams, users)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-4 w-4" />
                <span>{t.common.exportCsv}</span>
              </button>
              <button
                onClick={() => exportSubmissionsExcel(completedSubmissions, exams, users)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="h-4 w-4" />
                <span>{t.common.exportExcel}</span>
              </button>
              <button
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Printer className="h-4 w-4" />
                <span>{t.common.printPdf}</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-start text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-start">{t.roles.student}</th>
                  <th className="px-4 py-3 text-start">{t.nav.exams}</th>
                  <th className="px-4 py-3 text-start">{t.common.status}</th>
                  <th className="px-4 py-3 text-end">{t.teacher.autoScore}</th>
                  <th className="px-4 py-3 text-end">{t.teacher.manualScore}</th>
                  <th className="px-4 py-3 text-end">{t.teacher.totalScore}</th>
                  <th className="px-4 py-3 text-end">{t.examRoom.violations}</th>
                  <th className="no-print px-4 py-3 text-end">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {completedSubmissions.map((sub) => {
                  const stu = userMap.get(sub.studentId);
                  const ex = examMap.get(sub.examId);
                  return (
                    <tr key={sub.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">
                          {stu?.fullName || sub.studentId}
                        </div>
                        <div className="text-xs font-mono text-slate-500 tabular-nums" dir="ltr">
                          {stu?.studentCode || '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        {ex?.title || sub.examId}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {sub.status === 'pending_review' ? (
                          <span className="inline-flex items-center gap-1 font-medium text-amber-700">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            {t.common.pendingReview}
                          </span>
                        ) : sub.passed ? (
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {t.common.passed}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-medium text-red-700">
                            <XCircle className="h-3.5 w-3.5" />
                            {t.common.failed}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-end font-mono text-xs tabular-nums">
                        {sub.autoScore}
                      </td>
                      <td className="px-4 py-3 text-end font-mono text-xs tabular-nums">
                        {sub.manualScore}
                      </td>
                      <td className="px-4 py-3 text-end font-mono text-xs font-semibold tabular-nums">
                        {sub.totalScore} / {sub.maxPossibleScore} ({sub.percentage}%)
                      </td>
                      <td className="px-4 py-3 text-end font-mono text-xs tabular-nums">
                        <span
                          className={
                            sub.violations.length > 0
                              ? 'font-semibold text-red-700'
                              : 'text-slate-500'
                          }
                        >
                          {sub.violations.length}
                        </span>
                      </td>
                      <td className="no-print px-4 py-3 text-end">
                        <button
                          onClick={() => openGradingModal(sub)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          <ClipboardCheck className="h-3.5 w-3.5" />
                          <span>{t.common.view}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL: CREATE QUESTION */}
      {showCreateQuestion && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h3 className="text-base font-semibold text-slate-900">{t.teacher.newQuestion}</h3>
              <button
                onClick={() => setShowCreateQuestion(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreateQuestion} className="overflow-y-auto p-6 space-y-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <select
                  value={qForm.subjectId}
                  onChange={(e) => setQForm((p) => ({ ...p, subjectId: e.target.value }))}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <select
                  value={qForm.type}
                  onChange={(e) =>
                    setQForm((p) => ({ ...p, type: e.target.value as QuestionType }))
                  }
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  {(Object.keys(t.questionTypes) as QuestionType[]).map((qt) => (
                    <option key={qt} value={qt}>
                      {t.questionTypes[qt]}
                    </option>
                  ))}
                </select>
                <select
                  value={qForm.difficulty}
                  onChange={(e) =>
                    setQForm((p) => ({ ...p, difficulty: e.target.value as DifficultyLevel }))
                  }
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  <option value="easy">{t.difficulty.easy}</option>
                  <option value="medium">{t.difficulty.medium}</option>
                  <option value="hard">{t.difficulty.hard}</option>
                </select>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={qForm.points}
                  onChange={(e) => setQForm((p) => ({ ...p, points: Number(e.target.value) }))}
                  placeholder={t.common.points}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm tabular-nums"
                />
              </div>

              {/* Stem + LaTeX Helper */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-700">
                    {t.teacher.questionStem}
                  </label>
                  <div className="flex flex-wrap items-center gap-1">
                    {LATEX_SNIPPETS.map((sn) => (
                      <button
                        key={sn.label}
                        type="button"
                        onClick={() =>
                          setQForm((p) => ({ ...p, stem: p.stem + sn.code }))
                        }
                        className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-xs text-slate-700 hover:bg-slate-100"
                      >
                        {sn.label}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  required
                  rows={3}
                  value={qForm.stem}
                  onChange={(e) => setQForm((p) => ({ ...p, stem: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-3 text-sm focus:border-blue-600 focus:outline-none"
                />
                {qForm.stem.trim() && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800">
                    <RichTextMath text={qForm.stem} />
                  </div>
                )}
              </div>

              {/* Image Attachment */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-slate-700">
                  {t.teacher.imageAttachment}
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={qForm.imageUrl}
                    onChange={(e) => setQForm((p) => ({ ...p, imageUrl: e.target.value }))}
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    <option value="">—</option>
                    {BUILTIN_DIAGRAMS.map((d) => (
                      <option key={d.url} value={d.url}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                  <label className="cursor-pointer rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100">
                    {t.teacher.uploadImage}
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleImageUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {/* Dynamic Type Inputs */}
              {(qForm.type === 'mcq_single' || qForm.type === 'mcq_multi') && (
                <div className="space-y-2">
                  {qForm.options.map((opt, idx) => {
                    const checked = qForm.correctOptionIds.includes(opt.id);
                    return (
                      <div key={opt.id} className="flex items-center gap-2">
                        <input
                          type={qForm.type === 'mcq_single' ? 'radio' : 'checkbox'}
                          name="correct-opt"
                          checked={checked}
                          onChange={() => {
                            if (qForm.type === 'mcq_single') {
                              setQForm((p) => ({ ...p, correctOptionIds: [opt.id] }));
                            } else {
                              setQForm((p) => ({
                                ...p,
                                correctOptionIds: checked
                                  ? p.correctOptionIds.filter((id) => id !== opt.id)
                                  : [...p.correctOptionIds, opt.id],
                              }));
                            }
                          }}
                          className="h-4 w-4 text-blue-700"
                        />
                        <input
                          type="text"
                          value={opt.text}
                          onChange={(e) => {
                            const val = e.target.value;
                            setQForm((p) => ({
                              ...p,
                              options: p.options.map((o, i) =>
                                i === idx ? { ...o, text: val } : o
                              ),
                            }));
                          }}
                          placeholder={`Option ${idx + 1}`}
                          className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm"
                        />
                      </div>
                    );
                  })}
                </div>
              )}

              {qForm.type === 'true_false' && (
                <div className="flex items-center gap-4 text-sm">
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      checked={qForm.correctBoolean === true}
                      onChange={() => setQForm((p) => ({ ...p, correctBoolean: true }))}
                    />
                    <span>True / ڕاست</span>
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      checked={qForm.correctBoolean === false}
                      onChange={() => setQForm((p) => ({ ...p, correctBoolean: false }))}
                    />
                    <span>False / هەڵە</span>
                  </label>
                </div>
              )}

              {qForm.type === 'fill_blank' && (
                <input
                  type="text"
                  value={qForm.acceptedAnswersRaw}
                  onChange={(e) =>
                    setQForm((p) => ({ ...p, acceptedAnswersRaw: e.target.value }))
                  }
                  placeholder="Accepted answers separated by comma (e.g. 1, ١, one)"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              )}

              {qForm.type === 'matching' && (
                <div className="space-y-2">
                  {qForm.matchingPairs.map((pair, idx) => (
                    <div key={pair.id} className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={pair.left}
                        onChange={(e) => {
                          const val = e.target.value;
                          setQForm((p) => ({
                            ...p,
                            matchingPairs: p.matchingPairs.map((m, i) =>
                              i === idx ? { ...m, left: val } : m
                            ),
                          }));
                        }}
                        placeholder={`Left ${idx + 1}`}
                        className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
                      />
                      <input
                        type="text"
                        value={pair.right}
                        onChange={(e) => {
                          const val = e.target.value;
                          setQForm((p) => ({
                            ...p,
                            matchingPairs: p.matchingPairs.map((m, i) =>
                              i === idx ? { ...m, right: val } : m
                            ),
                          }));
                        }}
                        placeholder={`Right ${idx + 1}`}
                        className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
                      />
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setQForm((p) => ({
                        ...p,
                        matchingPairs: [
                          ...p.matchingPairs,
                          { id: `mp-${Date.now()}`, left: '', right: '' },
                        ],
                      }))
                    }
                    className="text-xs font-medium text-blue-700 hover:underline"
                  >
                    + {t.common.create}
                  </button>
                </div>
              )}

              {(qForm.type === 'short_answer' || qForm.type === 'long_essay') && (
                <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700">
                      {t.teacher.rubricTitle}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setQForm((p) => ({
                          ...p,
                          rubric: [
                            ...p.rubric,
                            {
                              id: `rub-${Date.now()}`,
                              title: '',
                              maxPoints: 2,
                              description: '',
                            },
                          ],
                        }))
                      }
                      className="text-xs font-medium text-blue-700 hover:underline"
                    >
                      + {t.teacher.addCriterion}
                    </button>
                  </div>
                  {qForm.rubric.map((r, idx) => (
                    <div key={r.id} className="grid grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={r.title}
                        onChange={(e) => {
                          const val = e.target.value;
                          setQForm((p) => ({
                            ...p,
                            rubric: p.rubric.map((c, i) =>
                              i === idx ? { ...c, title: val } : c
                            ),
                          }));
                        }}
                        placeholder="Criterion"
                        className="col-span-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                      />
                      <input
                        type="number"
                        min={1}
                        value={r.maxPoints}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setQForm((p) => ({
                            ...p,
                            rubric: p.rubric.map((c, i) =>
                              i === idx ? { ...c, maxPoints: val } : c
                            ),
                          }));
                        }}
                        className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs tabular-nums"
                      />
                    </div>
                  ))}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowCreateQuestion(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
                >
                  {t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: CREATE EXAM */}
      {showCreateExam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h3 className="text-base font-semibold text-slate-900">{t.teacher.newExam}</h3>
              <button
                onClick={() => setShowCreateExam(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreateExam} className="overflow-y-auto p-6 space-y-4">
              <input
                type="text"
                required
                value={examForm.title}
                onChange={(e) => setExamForm((p) => ({ ...p, title: e.target.value }))}
                placeholder="ناونیشانی تاقیکردنەوە"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
              <textarea
                rows={2}
                value={examForm.description}
                onChange={(e) => setExamForm((p) => ({ ...p, description: e.target.value }))}
                placeholder="ڕوونکردنەوە..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <select
                  value={examForm.assessmentType}
                  onChange={(e) =>
                    setExamForm((p) => ({
                      ...p,
                      assessmentType: e.target.value as AssessmentType,
                    }))
                  }
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  {(['exam', 'quiz', 'assignment'] as AssessmentType[]).map((at) => (
                    <option key={at} value={at}>
                      {t.assessmentTypes[at]}
                    </option>
                  ))}
                </select>
                <select
                  value={examForm.subjectId}
                  onChange={(e) => {
                    const nextSubjectId = e.target.value;
                    setExamForm((p) => ({
                      ...p,
                      subjectId: nextSubjectId,
                      questionIds: questions
                        .filter((q) => q.subjectId === nextSubjectId)
                        .slice(0, 4)
                        .map((q) => q.id),
                    }));
                  }}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <select
                  value={examForm.departmentId}
                  onChange={(e) =>
                    setExamForm((p) => ({ ...p, departmentId: e.target.value }))
                  }
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div>
                  <label className="text-[11px] text-slate-500">{t.teacher.duration}</label>
                  <input
                    type="number"
                    min={1}
                    value={examForm.durationMinutes}
                    onChange={(e) =>
                      setExamForm((p) => ({ ...p, durationMinutes: Number(e.target.value) }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-500">{t.teacher.passingScore}</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={examForm.passingScorePercent}
                    onChange={(e) =>
                      setExamForm((p) => ({
                        ...p,
                        passingScorePercent: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-500">{t.teacher.attemptLimit}</label>
                  <input
                    type="number"
                    min={1}
                    value={examForm.attemptLimit}
                    onChange={(e) =>
                      setExamForm((p) => ({ ...p, attemptLimit: Number(e.target.value) }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-500">
                    {t.teacher.negativeMarking}
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    min={0}
                    value={examForm.negativeMarkingPenalty}
                    onChange={(e) =>
                      setExamForm((p) => ({
                        ...p,
                        negativeMarkingPenalty: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-500">{t.teacher.maxViolations}</label>
                  <input
                    type="number"
                    min={1}
                    value={examForm.maxViolations}
                    onChange={(e) =>
                      setExamForm((p) => ({ ...p, maxViolations: Number(e.target.value) }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="text-[11px] text-slate-500">{t.teacher.availableFrom}</label>
                  <input
                    type="datetime-local"
                    required
                    dir="ltr"
                    value={examForm.availableFrom}
                    onChange={(e) =>
                      setExamForm((p) => ({ ...p, availableFrom: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-700">
                    {t.auth.deadlineLabel}
                  </label>
                  <input
                    type="datetime-local"
                    required
                    dir="ltr"
                    value={examForm.availableUntil}
                    onChange={(e) =>
                      setExamForm((p) => ({ ...p, availableUntil: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-4 text-xs text-slate-700">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={examForm.shuffleQuestions}
                    onChange={(e) =>
                      setExamForm((p) => ({ ...p, shuffleQuestions: e.target.checked }))
                    }
                  />
                  <span>{t.teacher.shuffleQuestions}</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={examForm.shuffleOptions}
                    onChange={(e) =>
                      setExamForm((p) => ({ ...p, shuffleOptions: e.target.checked }))
                    }
                  />
                  <span>{t.teacher.shuffleOptions}</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={examForm.resultsReleased}
                    onChange={(e) =>
                      setExamForm((p) => ({ ...p, resultsReleased: e.target.checked }))
                    }
                  />
                  <span>{t.teacher.releaseResults}</span>
                </label>
              </div>

              {/* Selection Mode */}
              <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                <div className="flex items-center gap-3 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setExamForm((p) => ({ ...p, selectionMode: 'fixed' }))}
                    className={`rounded-md px-3 py-1.5 ${
                      examForm.selectionMode === 'fixed'
                        ? 'bg-blue-700 text-white'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {t.teacher.fixedSet}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setExamForm((p) => ({ ...p, selectionMode: 'pool_by_difficulty' }))
                    }
                    className={`rounded-md px-3 py-1.5 ${
                      examForm.selectionMode === 'pool_by_difficulty'
                        ? 'bg-blue-700 text-white'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {t.teacher.poolMode}
                  </button>
                </div>

                {examForm.selectionMode === 'fixed' ? (
                  <div className="max-h-40 overflow-y-auto divide-y divide-slate-100">
                    {questions
                      .filter((q) => !examForm.subjectId || q.subjectId === examForm.subjectId)
                      .map((q) => {
                        const checked = examForm.questionIds.includes(q.id);
                        return (
                          <label
                            key={q.id}
                            className="flex items-center gap-2 py-1.5 text-xs text-slate-700 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setExamForm((p) => ({
                                  ...p,
                                  questionIds: checked
                                    ? p.questionIds.filter((id) => id !== q.id)
                                    : [...p.questionIds, q.id],
                                }))
                              }
                            />
                            <span className="truncate flex-1">{q.stem}</span>
                            <span className="text-slate-400 shrink-0">
                              {t.difficulty[q.difficulty]} · {q.points}
                            </span>
                          </label>
                        );
                      })}
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-3 pt-1">
                    <div>
                      <label className="text-[11px] text-slate-500">{t.difficulty.easy}</label>
                      <input
                        type="number"
                        min={0}
                        value={examForm.poolEasy}
                        onChange={(e) =>
                          setExamForm((p) => ({ ...p, poolEasy: Number(e.target.value) }))
                        }
                        className="w-full rounded border border-slate-200 px-2 py-1 text-xs tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-500">{t.difficulty.medium}</label>
                      <input
                        type="number"
                        min={0}
                        value={examForm.poolMedium}
                        onChange={(e) =>
                          setExamForm((p) => ({ ...p, poolMedium: Number(e.target.value) }))
                        }
                        className="w-full rounded border border-slate-200 px-2 py-1 text-xs tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-500">{t.difficulty.hard}</label>
                      <input
                        type="number"
                        min={0}
                        value={examForm.poolHard}
                        onChange={(e) =>
                          setExamForm((p) => ({ ...p, poolHard: Number(e.target.value) }))
                        }
                        className="w-full rounded border border-slate-200 px-2 py-1 text-xs tabular-nums"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowCreateExam(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
                >
                  {t.common.create}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: MANUAL GRADING & VIOLATION INSPECTION */}
      {gradingSubmission && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {userMap.get(gradingSubmission.studentId)?.fullName} —{' '}
                  {examMap.get(gradingSubmission.examId)?.title}
                </h3>
                <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                  {t.teacher.autoScore}: {gradingSubmission.autoScore} ·{' '}
                  {t.examRoom.violations}: {gradingSubmission.violations.length}
                </p>
              </div>
              <button
                onClick={() => setGradingSubmission(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="overflow-y-auto p-6 space-y-5">
              {/* Violation Log */}
              {gradingSubmission.violations.length > 0 && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-4 space-y-2">
                  <h4 className="text-xs font-semibold text-red-900 flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4" />
                    {t.teacher.violationLog} ({gradingSubmission.violations.length})
                  </h4>
                  <div className="space-y-1 text-xs text-red-800">
                    {gradingSubmission.violations.map((v) => (
                      <div key={v.id} className="flex justify-between gap-2">
                        <span>{v.detail}</span>
                        <span dir="ltr" className="font-mono tabular-nums shrink-0">
                          {new Date(v.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Questions Review & Essay Grading */}
              {gradingSubmission.orderedQuestionIds.map((qId, idx) => {
                const q = questionMap.get(qId);
                if (!q) return null;
                const ans = gradingSubmission.answers[qId];
                const manual = isManualQuestion(q.type);
                const currentGrade = draftManualGrades[qId] || {
                  score: 0,
                  rubricScores: {},
                  feedback: '',
                  gradedBy: currentUser.id,
                  gradedAt: new Date().toISOString(),
                };

                return (
                  <div key={qId} className="rounded-lg border border-slate-200 p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span>
                        #{idx + 1} · {t.questionTypes[q.type]}
                      </span>
                      <span className="font-mono tabular-nums">
                        {q.points} {t.common.points}
                      </span>
                    </div>
                    <div className="text-sm font-medium text-slate-900">
                      <RichTextMath text={q.stem} />
                    </div>
                    <div className="rounded-md bg-slate-50 p-3 text-sm text-slate-800">
                      {ans?.textAnswer ||
                        (ans?.selectedOptionIds || [])
                          .map((oid) => q.options?.find((o) => o.id === oid)?.text || oid)
                          .join(', ') ||
                        (typeof ans?.booleanAnswer === 'boolean'
                          ? String(ans.booleanAnswer)
                          : '—')}
                    </div>

                    {manual && (
                      <div className="space-y-3 border-t border-slate-200 pt-3">
                        {q.rubric && q.rubric.length > 0 && (
                          <div className="space-y-2">
                            <p className="text-xs font-semibold text-slate-700">
                              {t.teacher.rubricTitle}
                            </p>
                            {q.rubric.map((rc) => {
                              const rScore = currentGrade.rubricScores?.[rc.id] ?? 0;
                              return (
                                <div
                                  key={rc.id}
                                  className="flex items-center justify-between gap-3 text-xs"
                                >
                                  <span className="text-slate-700">
                                    {rc.title} ({rc.maxPoints})
                                  </span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={rc.maxPoints}
                                    step="0.5"
                                    value={rScore}
                                    onChange={(e) => {
                                      const val = Math.min(
                                        rc.maxPoints,
                                        Math.max(0, Number(e.target.value))
                                      );
                                      const nextRubric = {
                                        ...(currentGrade.rubricScores || {}),
                                        [rc.id]: val,
                                      };
                                      const sum = Object.values(nextRubric).reduce(
                                        (a, b) => a + b,
                                        0
                                      );
                                      setDraftManualGrades((prev) => ({
                                        ...prev,
                                        [qId]: {
                                          ...currentGrade,
                                          rubricScores: nextRubric,
                                          score: Math.min(q.points, sum),
                                          gradedBy: currentUser.id,
                                          gradedAt: new Date().toISOString(),
                                        },
                                      }));
                                    }}
                                    className="w-20 rounded border border-slate-200 px-2 py-1 text-end font-mono tabular-nums"
                                  />
                                </div>
                              );
                            })}
                          </div>
                        )}

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                          <div>
                            <label className="text-xs font-medium text-slate-600">
                              {t.teacher.manualScore} (0–{q.points})
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={q.points}
                              step="0.5"
                              value={currentGrade.score}
                              onChange={(e) =>
                                setDraftManualGrades((prev) => ({
                                  ...prev,
                                  [qId]: {
                                    ...currentGrade,
                                    score: Math.min(q.points, Math.max(0, Number(e.target.value))),
                                    gradedBy: currentUser.id,
                                    gradedAt: new Date().toISOString(),
                                  },
                                }))
                              }
                              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-mono tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <label className="text-xs font-medium text-slate-600">
                              {t.teacher.teacherFeedback}
                            </label>
                            <input
                              type="text"
                              value={currentGrade.feedback}
                              onChange={(e) =>
                                setDraftManualGrades((prev) => ({
                                  ...prev,
                                  [qId]: {
                                    ...currentGrade,
                                    feedback: e.target.value,
                                    gradedBy: currentUser.id,
                                    gradedAt: new Date().toISOString(),
                                  },
                                }))
                              }
                              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
              <button
                onClick={() => setGradingSubmission(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700"
              >
                {t.common.cancel}
              </button>
              <button
                onClick={handleSaveManualGrades}
                disabled={busy}
                className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
              >
                {t.teacher.saveGrade}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
