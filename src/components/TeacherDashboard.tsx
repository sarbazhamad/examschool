import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  AlignLeft,
  Archive,
  Bell,
  Bold,
  BookOpen,
  Calendar,
  CalendarCheck,
  CalendarClock,
  Check,
  CheckCircle2,
  CheckSquare,
  CircleDot,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Code,
  Columns,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  GitCompare,
  Image as ImageIcon,
  Italic,
  KeyRound,
  List,
  Maximize2,
  MessageSquareWarning,
  PenLine,
  Pin,
  Plus,
  Printer,
  Search,
  Sigma,
  SlidersHorizontal,
  Sparkles,
  Tag,
  TextCursorInput,
  ToggleLeft,
  Trash2,
  Upload,
  Wand2,
  X,
  XCircle,
} from 'lucide-react';
import { TranslationDict } from '../i18n/translations';
import { apiClient } from '../lib/apiClient';
import { exportSubmissionsCsv, exportSubmissionsExcel } from '../lib/exportUtils';
import { evaluateAutoQuestion, isManualQuestion } from '../lib/gradingEngine';
import {
  downloadQuestionsTemplateExcel,
  downloadQuestionsTemplateWord,
  extractMatrixFromFile,
  ParsedBulkQuestionRow,
  parseQuestionsMatrix,
} from '../lib/spreadsheetImport';
import {
  computeStudentSubjectWeightedGrade,
  DEFAULT_INSTITUTION_SETTINGS,
} from '../lib/weightedGradebook';
import {
  AcademicStage,
  Announcement,
  AssessmentType,
  AttendanceRecord,
  AttendanceStatus,
  AuditLog,
  ClassSection,
  Department,
  DifficultyLevel,
  Exam,
  InstitutionSettings,
  ManualQuestionGrade,
  PrintSettings,
  Question,
  QuestionType,
  RubricCriterion,
  Subject,
  Submission,
  User,
} from '../types/schema';
import { AnalyticsReportPanel } from './AnalyticsReportPanel';
import { DiagramImage } from './DiagramImage';
import { GradebookPdfExportModal } from './GradebookPdfExportModal';
import { PaperExamPrintModal } from './PaperExamPrintModal';
import { RichTextMath } from './RichTextMath';
import { TeacherProctoringPanel } from './TeacherProctoringPanel';

interface TeacherDashboardProps {
  t: TranslationDict;
  dir: 'rtl' | 'ltr';
  printSettings: PrintSettings;
  onPrintSettingsChange: (next: PrintSettings) => void;
  currentUser: User;
  activeTab: string;
  onTabChange: (tab: string) => void;
  departments: Department[];
  stages?: AcademicStage[];
  sections?: ClassSection[];
  subjects: Subject[];
  departmentSubjects?: Subject[];
  users: User[];
  questions: Question[];
  exams: Exam[];
  submissions: Submission[];
  institutionSettings?: InstitutionSettings;
  attendanceRecords?: AttendanceRecord[];
  announcements?: Announcement[];
  serverTimeOffsetMs: number;
  onRefreshLive: () => Promise<void>;
  onDataUpdate: (patch: {
    questions?: Question[];
    exams?: Exam[];
    submissions?: Submission[];
    attendanceRecords?: AttendanceRecord[];
    announcements?: Announcement[];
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
  dir,
  printSettings,
  onPrintSettingsChange,
  currentUser,
  activeTab,
  onTabChange,
  departments,
  stages = [],
  sections = [],
  subjects,
  departmentSubjects,
  users,
  questions,
  exams,
  submissions,
  institutionSettings = DEFAULT_INSTITUTION_SETTINGS,
  attendanceRecords = [],
  announcements = [],
  serverTimeOffsetMs,
  onRefreshLive,
  onDataUpdate,
}) => {
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoBanner, setInfoBanner] = useState<string | null>(null);

  // Analytics filter
  const [analyticsExamId, setAnalyticsExamId] = useState<string>('all');

  // Proctoring exam filter
  const [proctoringExamFilter, setProctoringExamFilter] = useState<string>('all');

  // Grading tab filter, subview, curve & PDF export modal
  const [gradingExamFilter, setGradingExamFilter] = useState<string>('all');
  const [gradingSubView, setGradingSubView] = useState<'queue' | 'batch' | 'weighted'>('queue');
  const [weightedSubjectId, setWeightedSubjectId] = useState<string>(subjects[0]?.id || '');
  const [curveDraft, setCurveDraft] = useState<number>(0);
  const [showGradebookPdfModal, setShowGradebookPdfModal] = useState(false);

  // Batch Rubric Grading Grid state
  const [batchExamId, setBatchExamId] = useState<string>(exams[0]?.id || '');
  const [batchQuestionId, setBatchQuestionId] = useState<string>('');
  const [batchDrafts, setBatchDrafts] = useState<Record<string, { score: string; feedback: string }>>({});
  const [aiGradingBusyKey, setAiGradingBusyKey] = useState<string | null>(null);

  // Paper OMR / Bulk Score Entry Modal
  const [paperScoreExam, setPaperScoreExam] = useState<Exam | null>(null);
  const [paperMaxScore, setPaperMaxScore] = useState<number>(20);
  const [paperDraftScores, setPaperDraftScores] = useState<Record<string, string>>({});

  // Appeals resolution draft
  const [appealDrafts, setAppealDrafts] = useState<
    Record<string, { score: string; reply: string }>
  >({});

  // Attendance Tracker state
  const [attSubjectId, setAttSubjectId] = useState<string>(subjects[0]?.id || '');
  const [attStageId, setAttStageId] = useState<string>('');
  const [attSectionId, setAttSectionId] = useState<string>('');
  const [attDate, setAttDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [attDraft, setAttDraft] = useState<Record<string, { status: AttendanceStatus; note: string }>>(
    {}
  );

  // Announcements state
  const [annForm, setAnnForm] = useState({
    title: '',
    body: '',
    subjectId: '',
    stageId: '',
    sectionId: '',
    pinned: false,
  });

  // Question Bank filters & bulk import & edit mode & AI / Duplicate modals
  const [qSearch, setQSearch] = useState('');
  const [qSubjectFilter, setQSubjectFilter] = useState<string>('all');
  const [qDiffFilter, setQDiffFilter] = useState<'all' | DifficultyLevel>('all');
  const [qDupOnly, setQDupOnly] = useState(false);
  const [includeSharedBank, setIncludeSharedBank] = useState(false);
  const [showCreateQuestion, setShowCreateQuestion] = useState(false);
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [aiDistractorsBusy, setAiDistractorsBusy] = useState(false);
  const [aiTranslateBusy, setAiTranslateBusy] = useState(false);
  const [aiTranslateTarget, setAiTranslateTarget] = useState<'ckb' | 'kmr' | 'ar' | 'en'>(
    dir === 'rtl' ? 'en' : 'ckb'
  );
  const [aiEditorError, setAiEditorError] = useState<string | null>(null);
  const [qEditorTab, setQEditorTab] = useState<'edit' | 'preview'>('edit');
  const qStemTextareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const [showBulkQuestionsModal, setShowBulkQuestionsModal] = useState(false);
  const [bulkQSubjectId, setBulkQSubjectId] = useState(subjects[0]?.id || '');
  const [bulkQRows, setBulkQRows] = useState<ParsedBulkQuestionRow[]>([]);
  const [bulkQFileName, setBulkQFileName] = useState('');
  const [showDuplicateFinderModal, setShowDuplicateFinderModal] = useState(false);
  const [showAiDraftModal, setShowAiDraftModal] = useState(false);
  const [aiDraftForm, setAiDraftForm] = useState({
    mode: 'draft' as 'draft' | 'blueprint',
    subjectId: subjects[0]?.id || '',
    topic: '',
    questionType: 'mcq_single' as QuestionType,
    count: 4,
    totalMarks: 40,
    includePassage: false,
    difficulty: 'medium' as DifficultyLevel,
    language: dir === 'rtl' ? 'ckb' : 'en',
  });
  const [aiBlueprintMeta, setAiBlueprintMeta] = useState<{
    suggestedTitle: string;
    durationMinutes: number;
    summary: string;
  } | null>(null);
  const [aiDraftBusy, setAiDraftBusy] = useState(false);
  const [aiDraftItems, setAiDraftItems] = useState<
    Array<{
      selected: boolean;
      type: QuestionType;
      difficulty: DifficultyLevel;
      points: number;
      stem: string;
      passageTitle?: string;
      passage?: string;
      options: Array<{ id: string; text: string }>;
      correctOptionIds: string[];
      correctBoolean: boolean;
      acceptedAnswers?: string[];
      matchingPairs?: Array<{ id: string; left: string; right: string }>;
      rubric?: RubricCriterion[];
      explanation: string;
      tags: string[];
    }>
  >([]);

  // Exam modal (create or edit), Calendar & paper exam print modal
  const [showCreateExam, setShowCreateExam] = useState(false);
  const [showExamCalendarModal, setShowExamCalendarModal] = useState(false);
  const [editingExamId, setEditingExamId] = useState<string | null>(null);
  const [examIncludeSharedBank, setExamIncludeSharedBank] = useState(false);
  const [paperPrintExam, setPaperPrintExam] = useState<Exam | null>(null);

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
    passageTitle: '',
    passage: '',
    imageUrl: '',
    explanation: '',
    tagsRaw: '',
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

  // Create / Edit Exam Form State
  const [examForm, setExamForm] = useState({
    title: '',
    description: '',
    assessmentType: 'exam' as AssessmentType,
    subjectId: subjects[0]?.id || '',
    departmentId: departments[0]?.id || '',
    targetStageId:
      stages.find((st) => st.departmentId === (departments[0]?.id || ''))?.id || '',
    targetWholeStage: true,
    targetSectionIds: [] as string[],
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
    blueprintTags: [] as string[],
    availableFrom: toLocalDateTimeInput(new Date(Date.now() - 3600_000)),
    availableUntil: toLocalDateTimeInput(new Date(Date.now() + 7 * 86400_000)),
    resultsReleased: false,
    accessPin: '',
    requireFullscreen: false,
    status: 'published' as Exam['status'],
  });

  useEffect(() => {
    if (subjects.length > 0 && !subjects.some((s) => s.id === qForm.subjectId)) {
      setQForm((p) => ({ ...p, subjectId: subjects[0].id }));
    }
    if (subjects.length > 0 && !subjects.some((s) => s.id === examForm.subjectId)) {
      const nextSubjectId = subjects[0].id;
      const nextSubject = subjects[0];
      const nextStageId =
        nextSubject.stageId ||
        stages.find((st) => st.departmentId === nextSubject.departmentId)?.id ||
        '';
      setExamForm((p) => ({
        ...p,
        subjectId: nextSubjectId,
        departmentId: nextSubject.departmentId || p.departmentId,
        targetStageId: nextStageId,
        targetSectionIds: [],
        questionIds: questions
          .filter((q) => q.subjectId === nextSubjectId)
          .slice(0, 4)
          .map((q) => q.id),
      }));
    }
  }, [subjects, stages, qForm.subjectId, examForm.subjectId, questions]);

  useEffect(() => {
    if (departments.length > 0 && !departments.some((d) => d.id === examForm.departmentId)) {
      const deptId = departments[0].id;
      setExamForm((p) => ({
        ...p,
        departmentId: deptId,
        targetStageId: stages.find((st) => st.departmentId === deptId)?.id || '',
        targetSectionIds: [],
      }));
    }
  }, [departments, stages, examForm.departmentId]);

  const allDeptSubjects = useMemo(
    () => (departmentSubjects && departmentSubjects.length > 0 ? departmentSubjects : subjects),
    [departmentSubjects, subjects]
  );
  const assignedSubjectIdSet = useMemo(() => new Set(subjects.map((s) => s.id)), [subjects]);
  const deptMap = useMemo(() => new Map(departments.map((d) => [d.id, d])), [departments]);
  const stageMap = useMemo(() => new Map(stages.map((s) => [s.id, s])), [stages]);
  const sectionMap = useMemo(() => new Map(sections.map((s) => [s.id, s])), [sections]);
  const subjectMap = useMemo(
    () => new Map(allDeptSubjects.map((s) => [s.id, s])),
    [allDeptSubjects]
  );
  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const examMap = useMemo(() => new Map(exams.map((e) => [e.id, e])), [exams]);
  const questionMap = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);

  useEffect(() => {
    if (subjects.length > 0 && !subjects.some((s) => s.id === attSubjectId)) {
      setAttSubjectId(subjects[0].id);
    }
    if (subjects.length > 0 && !subjects.some((s) => s.id === weightedSubjectId)) {
      setWeightedSubjectId(subjects[0].id);
    }
  }, [subjects, attSubjectId, weightedSubjectId]);

  useEffect(() => {
    if (gradingExamFilter !== 'all') {
      const ex = examMap.get(gradingExamFilter);
      setCurveDraft(Number(ex?.curvePoints ?? 0));
    }
  }, [gradingExamFilter, examMap]);

  const studentsList = useMemo(
    () => users.filter((u) => u.role === 'student'),
    [users]
  );

  const pendingAppeals = useMemo(
    () =>
      submissions.filter(
        (s) => s.appeal && (s.appeal.status === 'pending' || gradingExamFilter === s.examId)
      ),
    [submissions, gradingExamFilter]
  );

  const availableTagsForExamSubject = useMemo(() => {
    const tagSet = new Set<string>();
    for (const q of questions) {
      if (!examIncludeSharedBank && !assignedSubjectIdSet.has(q.subjectId)) continue;
      if (!examIncludeSharedBank && examForm.subjectId && q.subjectId !== examForm.subjectId) continue;
      for (const tg of q.tags || []) {
        if (tg.trim()) tagSet.add(tg.trim());
      }
    }
    return Array.from(tagSet).sort();
  }, [questions, examForm.subjectId, examIncludeSharedBank, assignedSubjectIdSet]);

  const availableStagesForExamDept = useMemo(() => {
    const inDept = stages.filter(
      (st) => !examForm.departmentId || st.departmentId === examForm.departmentId
    );
    const assigned = currentUser.assignedStageIds || [];
    if (assigned.length > 0) {
      const matched = inDept.filter((st) => assigned.includes(st.id));
      if (matched.length > 0) return matched;
    }
    return inDept;
  }, [stages, examForm.departmentId, currentUser.assignedStageIds]);

  const availableSectionsForExamStage = useMemo(() => {
    const inScope = sections.filter((sc) => {
      if (examForm.targetStageId) return sc.stageId === examForm.targetStageId;
      if (examForm.departmentId) return sc.departmentId === examForm.departmentId;
      return true;
    });
    const assigned = currentUser.assignedSectionIds || [];
    if (assigned.length > 0) {
      const matched = inScope.filter((sc) => assigned.includes(sc.id));
      if (matched.length > 0) return matched;
    }
    return inScope;
  }, [sections, examForm.targetStageId, examForm.departmentId, currentUser.assignedSectionIds]);

  const completedSubmissions = useMemo(
    () => submissions.filter((s) => s.status !== 'in_progress'),
    [submissions]
  );

  const activeInProgressSubmissions = useMemo(
    () => submissions.filter((s) => s.status === 'in_progress'),
    [submissions]
  );

  const gradingFilteredSubmissions = useMemo(
    () =>
      completedSubmissions.filter(
        (s) => gradingExamFilter === 'all' || s.examId === gradingExamFilter
      ),
    [completedSubmissions, gradingExamFilter]
  );

  const gradingSummary = useMemo(() => {
    const count = gradingFilteredSubmissions.length;
    const passed = gradingFilteredSubmissions.filter((s) => s.passed).length;
    const mean =
      count > 0
        ? Number(
            (
              gradingFilteredSubmissions.reduce((sum, s) => sum + s.percentage, 0) / count
            ).toFixed(1)
          )
        : 0;
    const passRate = count > 0 ? Number(((passed / count) * 100).toFixed(1)) : 0;
    return { count, passed, passRate, mean };
  }, [gradingFilteredSubmissions]);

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

  const duplicateQuestionIds = useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const q of questions) {
      const normalized = q.stem
        .trim()
        .toLowerCase()
        .replace(/[؟?!.,،:;]+/g, '')
        .replace(/\s+/g, ' ');
      if (!normalized) continue;
      const list = groups.get(normalized) || [];
      list.push(q.id);
      groups.set(normalized, list);
    }
    const dups = new Set<string>();
    for (const ids of groups.values()) {
      if (ids.length > 1) {
        ids.forEach((id) => dups.add(id));
      }
    }
    return dups;
  }, [questions]);

  const examClashIds = useMemo(() => {
    const clashes = new Set<string>();
    const activeExams = exams.filter((e) => e.status === 'published');
    for (let i = 0; i < activeExams.length; i++) {
      for (let j = i + 1; j < activeExams.length; j++) {
        const a = activeExams[i];
        const b = activeExams[j];
        if (a.departmentId !== b.departmentId) continue;
        const stageOverlap =
          !a.targetStageId || !b.targetStageId || a.targetStageId === b.targetStageId;
        if (!stageOverlap) continue;
        const secA = a.targetSectionIds || [];
        const secB = b.targetSectionIds || [];
        const sectionOverlap =
          secA.length === 0 ||
          secB.length === 0 ||
          secA.some((sid) => secB.includes(sid));
        if (!sectionOverlap) continue;
        const aStart = new Date(a.availableFrom).getTime();
        const aEnd = new Date(a.availableUntil).getTime();
        const bStart = new Date(b.availableFrom).getTime();
        const bEnd = new Date(b.availableUntil).getTime();
        if (aStart < bEnd && bStart < aEnd) {
          clashes.add(a.id);
          clashes.add(b.id);
        }
      }
    }
    return clashes;
  }, [exams]);

  const filteredQuestions = useMemo(() => {
    return questions.filter((q) => {
      const isMine = assignedSubjectIdSet.has(q.subjectId) || q.authorId === currentUser.id;
      if (!includeSharedBank && !isMine) return false;
      if (qSubjectFilter !== 'all' && q.subjectId !== qSubjectFilter) return false;
      if (qDiffFilter !== 'all' && q.difficulty !== qDiffFilter) return false;
      if (qDupOnly && !duplicateQuestionIds.has(q.id)) return false;
      if (qSearch.trim()) {
        const needle = qSearch.trim().toLowerCase();
        const tagText = (q.tags || []).join(' ').toLowerCase();
        return q.stem.toLowerCase().includes(needle) || tagText.includes(needle);
      }
      return true;
    });
  }, [
    questions,
    assignedSubjectIdSet,
    currentUser.id,
    includeSharedBank,
    qSubjectFilter,
    qDiffFilter,
    qDupOnly,
    duplicateQuestionIds,
    qSearch,
  ]);

  const resetQuestionForm = () => {
    setEditingQuestionId(null);
    setQForm({
      subjectId: subjects[0]?.id || '',
      type: 'mcq_single',
      difficulty: 'medium',
      points: 4,
      stem: '',
      passageTitle: '',
      passage: '',
      imageUrl: '',
      explanation: '',
      tagsRaw: '',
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
      ],
    });
    setAiEditorError(null);
  };

  const handleGenerateDistractors = async () => {
    const correctOpt = qForm.options.find(
      (o) => qForm.correctOptionIds.includes(o.id) && o.text.trim().length > 0
    );
    if (!qForm.stem.trim() || !correctOpt) {
      setAiEditorError(t.enhancements.aiDistractorsHint);
      return;
    }
    setAiDistractorsBusy(true);
    setAiEditorError(null);
    const activeLang =
      (typeof document !== 'undefined' && document.documentElement.lang) ||
      (dir === 'rtl' ? 'ckb' : 'en');
    const otherSlots = qForm.options.filter((o) => !qForm.correctOptionIds.includes(o.id));
    const needed = Math.max(1, otherSlots.length);
    try {
      const res = await apiClient.aiGenerateDistractors({
        subjectId: qForm.subjectId,
        questionStem: qForm.stem.trim(),
        correctOption: correctOpt.text.trim(),
        existingOptions: qForm.options.map((o) => o.text.trim()).filter(Boolean),
        count: needed,
        language: activeLang,
      });
      let cursor = 0;
      setQForm((p) => ({
        ...p,
        options: p.options.map((o) => {
          if (p.correctOptionIds.includes(o.id)) return o;
          const replacement = res.distractors[cursor++];
          return replacement ? { ...o, text: replacement } : o;
        }),
      }));
    } catch (err) {
      setAiEditorError((err as Error).message);
    } finally {
      setAiDistractorsBusy(false);
    }
  };

  const handleTranslateQuestion = async () => {
    if (!qForm.stem.trim()) return;
    setAiTranslateBusy(true);
    setAiEditorError(null);
    try {
      const acceptedList = qForm.acceptedAnswersRaw
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiClient.aiTranslateQuestion({
        stem: qForm.stem,
        passageTitle: qForm.passageTitle.trim() || undefined,
        passage: qForm.passage.trim() || undefined,
        options:
          qForm.type === 'mcq_single' || qForm.type === 'mcq_multi'
            ? qForm.options
            : undefined,
        acceptedAnswers: qForm.type === 'fill_blank' ? acceptedList : undefined,
        matchingPairs: qForm.type === 'matching' ? qForm.matchingPairs : undefined,
        explanation: qForm.explanation.trim() || undefined,
        targetLanguage: aiTranslateTarget,
      });
      const tr = res.translated;
      setQForm((p) => ({
        ...p,
        stem: tr.stem || p.stem,
        passageTitle: tr.passageTitle !== undefined ? tr.passageTitle : p.passageTitle,
        passage: tr.passage !== undefined ? tr.passage : p.passage,
        options: tr.options || p.options,
        acceptedAnswersRaw: tr.acceptedAnswers ? tr.acceptedAnswers.join(', ') : p.acceptedAnswersRaw,
        matchingPairs: tr.matchingPairs || p.matchingPairs,
        explanation: tr.explanation !== undefined ? tr.explanation : p.explanation,
      }));
    } catch (err) {
      setAiEditorError((err as Error).message);
    } finally {
      setAiTranslateBusy(false);
    }
  };

  const openEditQuestion = (q: Question) => {
    setEditingQuestionId(q.id);
    setQForm({
      subjectId: q.subjectId,
      type: q.type,
      difficulty: q.difficulty,
      points: q.points,
      stem: q.stem,
      passageTitle: q.passageTitle || '',
      passage: q.passage || '',
      imageUrl: q.imageUrl || '',
      explanation: q.explanation || '',
      tagsRaw: (q.tags || []).join(', '),
      options:
        q.options && q.options.length > 0
          ? q.options
          : [
              { id: 'opt-1', text: '' },
              { id: 'opt-2', text: '' },
              { id: 'opt-3', text: '' },
              { id: 'opt-4', text: '' },
            ],
      correctOptionIds: q.correctOptionIds || ['opt-1'],
      correctBoolean: q.correctBoolean ?? true,
      acceptedAnswersRaw: (q.acceptedAnswers || []).join(', '),
      matchingPairs:
        q.matchingPairs && q.matchingPairs.length > 0
          ? q.matchingPairs
          : [
              { id: 'mp-1', left: '', right: '' },
              { id: 'mp-2', left: '', right: '' },
            ],
      rubric:
        q.rubric && q.rubric.length > 0
          ? q.rubric
          : [
              { id: 'rub-a', title: 'وردی زانستی', maxPoints: 3, description: '' },
              { id: 'rub-b', title: 'ڕوونکردنەوە و نموونە', maxPoints: 2, description: '' },
            ],
    });
    setShowCreateQuestion(true);
  };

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

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qForm.stem.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const tags = qForm.tagsRaw
        .split(/[,;،]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const payload: Partial<Question> = {
        subjectId: qForm.subjectId || subjects[0]?.id,
        authorId: currentUser.id,
        type: qForm.type,
        difficulty: qForm.difficulty,
        points: Number(qForm.points),
        stem: qForm.stem.trim(),
        passageTitle: qForm.passageTitle.trim() || undefined,
        passage: qForm.passage.trim() || undefined,
        imageUrl: qForm.imageUrl.trim() || undefined,
        explanation: qForm.explanation.trim() || undefined,
        tags: tags.length > 0 ? tags : [],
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

      const res = editingQuestionId
        ? await apiClient.updateQuestion(editingQuestionId, payload)
        : await apiClient.createQuestion(payload);
      onDataUpdate({ questions: res.questions, auditLogs: res.auditLogs });
      setShowCreateQuestion(false);
      resetQuestionForm();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleBulkQuestionsFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    try {
      const matrix = await extractMatrixFromFile(file);
      const parsed = parseQuestionsMatrix(matrix);
      setBulkQRows(parsed);
      setBulkQFileName(file.name);
    } catch (err) {
      setErrorMsg((err as Error).message);
      setBulkQRows([]);
    }
  };

  const handleSubmitBulkQuestions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bulkQRows.length === 0) return;
    const targetSubjectId = bulkQSubjectId || subjects[0]?.id;
    if (!targetSubjectId) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.bulkCreateQuestions({
        subjectId: targetSubjectId,
        rows: bulkQRows,
      });
      onDataUpdate({ questions: res.questions, auditLogs: res.auditLogs });
      setShowBulkQuestionsModal(false);
      setBulkQRows([]);
      setBulkQFileName('');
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

  const openCreateExamModal = () => {
    setEditingExamId(null);
    const subj = subjects[0];
    const deptId = subj?.departmentId || departments[0]?.id || '';
    const stageId = subj?.stageId || stages.find((st) => st.departmentId === deptId)?.id || '';
    setExamForm({
      title: '',
      description: '',
      assessmentType: 'exam',
      subjectId: subj?.id || '',
      departmentId: deptId,
      targetStageId: stageId,
      targetWholeStage: true,
      targetSectionIds: [],
      durationMinutes: 20,
      passingScorePercent: 50,
      attemptLimit: 2,
      negativeMarkingPenalty: 0,
      maxViolations: 3,
      shuffleQuestions: true,
      shuffleOptions: true,
      selectionMode: 'fixed',
      questionIds: questions.filter((q) => !subj?.id || q.subjectId === subj.id).slice(0, 4).map((q) => q.id),
      poolEasy: 2,
      poolMedium: 1,
      poolHard: 1,
      blueprintTags: [],
      availableFrom: toLocalDateTimeInput(new Date(Date.now() - 3600_000)),
      availableUntil: toLocalDateTimeInput(new Date(Date.now() + 7 * 86400_000)),
      resultsReleased: false,
      accessPin: '',
      requireFullscreen: false,
      status: 'published',
    });
    setShowCreateExam(true);
  };

  const openEditExamModal = (ex: Exam) => {
    setEditingExamId(ex.id);
    setExamForm({
      title: ex.title,
      description: ex.description || '',
      assessmentType: ex.assessmentType || 'exam',
      subjectId: ex.subjectId,
      departmentId: ex.departmentId,
      targetStageId: ex.targetStageId || '',
      targetWholeStage: !(ex.targetSectionIds && ex.targetSectionIds.length > 0),
      targetSectionIds: ex.targetSectionIds || [],
      durationMinutes: ex.durationMinutes,
      passingScorePercent: ex.passingScorePercent,
      attemptLimit: ex.attemptLimit,
      negativeMarkingPenalty: ex.negativeMarkingPenalty,
      maxViolations: ex.maxViolations,
      shuffleQuestions: ex.shuffleQuestions,
      shuffleOptions: ex.shuffleOptions,
      selectionMode: ex.selectionMode,
      questionIds: ex.questionIds || [],
      poolEasy: ex.poolConfig?.easy ?? 2,
      poolMedium: ex.poolConfig?.medium ?? 1,
      poolHard: ex.poolConfig?.hard ?? 1,
      blueprintTags: ex.blueprintTags || [],
      availableFrom: toLocalDateTimeInput(new Date(ex.availableFrom)),
      availableUntil: toLocalDateTimeInput(new Date(ex.availableUntil)),
      resultsReleased: ex.resultsReleased,
      accessPin: ex.accessPin || '',
      requireFullscreen: Boolean(ex.requireFullscreen),
      status: ex.status || 'published',
    });
    setShowCreateExam(true);
  };

  const handleSaveExam = async (e: React.FormEvent) => {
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
      const payload: Partial<Exam> = {
        title: examForm.title.trim(),
        description: examForm.description.trim(),
        assessmentType: examForm.assessmentType,
        subjectId: examForm.subjectId || subjects[0]?.id,
        departmentId: examForm.departmentId || departments[0]?.id,
        targetStageId: examForm.targetStageId || undefined,
        targetSectionIds: examForm.targetWholeStage ? [] : examForm.targetSectionIds,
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
        blueprintTags: examForm.blueprintTags,
        availableFrom: new Date(examForm.availableFrom).toISOString(),
        availableUntil: new Date(examForm.availableUntil).toISOString(),
        resultsReleased: examForm.resultsReleased,
        accessPin: examForm.accessPin.trim() || undefined,
        requireFullscreen: examForm.requireFullscreen,
        status: examForm.status,
      };
      const res = editingExamId
        ? await apiClient.updateExam(editingExamId, payload)
        : await apiClient.createExam(payload);
      onDataUpdate({ exams: res.exams, auditLogs: res.auditLogs });
      setShowCreateExam(false);
      setEditingExamId(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Similar & duplicate question pairs (normalized token Jaccard >= 0.72)
  const similarQuestionPairs = useMemo(() => {
    const tokenize = (text: string) =>
      new Set(
        text
          .toLowerCase()
          .replace(/[؟?!.,،:;()"'`]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length > 1)
      );
    const mine = questions.filter(
      (q) => assignedSubjectIdSet.has(q.subjectId) || q.authorId === currentUser.id
    );
    const pairs: Array<{ a: Question; b: Question; similarity: number }> = [];
    for (let i = 0; i < mine.length; i++) {
      const ta = tokenize(mine[i].stem);
      if (ta.size === 0) continue;
      for (let j = i + 1; j < mine.length; j++) {
        const tb = tokenize(mine[j].stem);
        if (tb.size === 0) continue;
        let inter = 0;
        ta.forEach((w) => {
          if (tb.has(w)) inter++;
        });
        const union = ta.size + tb.size - inter;
        const sim = union > 0 ? inter / union : 0;
        if (sim >= 0.72) {
          pairs.push({ a: mine[i], b: mine[j], similarity: Math.round(sim * 100) });
        }
      }
    }
    return pairs.sort((x, y) => y.similarity - x.similarity).slice(0, 30);
  }, [questions, assignedSubjectIdSet, currentUser.id]);

  // Live schedule conflict check for Create / Edit Exam modal
  const liveExamConflicts = useMemo(() => {
    if (!showCreateExam) return [];
    const startMs = new Date(examForm.availableFrom).getTime();
    const endMs = new Date(examForm.availableUntil).getTime();
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) return [];

    return exams.filter((other) => {
      if (editingExamId && other.id === editingExamId) return false;
      if (other.status === 'archived') return false;
      if (other.departmentId !== examForm.departmentId) return false;
      const stageOverlap =
        !other.targetStageId || !examForm.targetStageId || other.targetStageId === examForm.targetStageId;
      if (!stageOverlap) return false;
      const secA = examForm.targetWholeStage ? [] : examForm.targetSectionIds;
      const secB = other.targetSectionIds || [];
      const secOverlap =
        secA.length === 0 || secB.length === 0 || secA.some((sid) => secB.includes(sid));
      if (!secOverlap) return false;
      const oStart = new Date(other.availableFrom).getTime();
      const oEnd = new Date(other.availableUntil).getTime();
      return startMs < oEnd && oStart < endMs;
    });
  }, [showCreateExam, examForm, exams, editingExamId]);

  const applyExamTemplate = (preset: 'midterm' | 'quiz' | 'final' | 'practice') => {
    if (preset === 'midterm') {
      setExamForm((p) => ({
        ...p,
        assessmentType: 'exam',
        durationMinutes: 60,
        passingScorePercent: 50,
        attemptLimit: 1,
        maxViolations: 3,
        shuffleQuestions: true,
        shuffleOptions: true,
        requireFullscreen: true,
      }));
    } else if (preset === 'quiz') {
      setExamForm((p) => ({
        ...p,
        assessmentType: 'quiz',
        durationMinutes: 15,
        passingScorePercent: 50,
        attemptLimit: 1,
        maxViolations: 3,
        shuffleQuestions: true,
        shuffleOptions: true,
        requireFullscreen: false,
      }));
    } else if (preset === 'final') {
      setExamForm((p) => ({
        ...p,
        assessmentType: 'exam',
        durationMinutes: 120,
        passingScorePercent: 50,
        attemptLimit: 1,
        maxViolations: 2,
        shuffleQuestions: true,
        shuffleOptions: true,
        requireFullscreen: true,
      }));
    } else {
      setExamForm((p) => ({
        ...p,
        assessmentType: 'assignment',
        durationMinutes: 90,
        passingScorePercent: 40,
        attemptLimit: 5,
        maxViolations: 10,
        shuffleQuestions: false,
        shuffleOptions: false,
        requireFullscreen: false,
      }));
    }
  };

  const handleGenerateAiDrafts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiDraftForm.topic.trim()) return;
    setAiDraftBusy(true);
    setErrorMsg(null);
    setAiBlueprintMeta(null);
    const activeLang =
      (typeof document !== 'undefined' && document.documentElement.lang) ||
      aiDraftForm.language ||
      (dir === 'rtl' ? 'ckb' : 'en');
    try {
      if (aiDraftForm.mode === 'blueprint') {
        const res = await apiClient.aiGenerateBlueprint({
          subjectId: aiDraftForm.subjectId || subjects[0]?.id || '',
          goalAndTopics: aiDraftForm.topic.trim(),
          totalMarks: Number(aiDraftForm.totalMarks) || 40,
          questionCount: Number(aiDraftForm.count) || 6,
          language: activeLang,
        });
        setAiBlueprintMeta({
          suggestedTitle: res.blueprint.suggestedTitle,
          durationMinutes: res.blueprint.durationMinutes,
          summary: res.blueprint.summary,
        });
        setAiDraftItems(
          res.blueprint.questions.map((d) => ({
            selected: true,
            type: (d.type || 'mcq_single') as QuestionType,
            difficulty: (d.difficulty || 'medium') as DifficultyLevel,
            points: d.points || 5,
            stem: d.stem || '',
            passageTitle: d.passageTitle,
            passage: d.passage,
            options: d.options || [
              { id: 'o1', text: 'A' },
              { id: 'o2', text: 'B' },
            ],
            correctOptionIds: d.correctOptionIds || ['o1'],
            correctBoolean: typeof d.correctBoolean === 'boolean' ? d.correctBoolean : true,
            acceptedAnswers: d.acceptedAnswers,
            matchingPairs: d.matchingPairs,
            rubric: d.rubric,
            explanation: d.explanation || '',
            tags: d.tags || [],
          }))
        );
      } else {
        const res = await apiClient.aiGenerateQuestions({
          subjectId: aiDraftForm.subjectId || subjects[0]?.id || '',
          topic: aiDraftForm.topic.trim(),
          questionType: aiDraftForm.questionType,
          difficulty: aiDraftForm.difficulty,
          count: Number(aiDraftForm.count) || 4,
          language: activeLang,
          includePassage: aiDraftForm.includePassage,
        });
        setAiDraftItems(
          res.drafts.map((d) => ({
            selected: true,
            type: (d.type || aiDraftForm.questionType) as QuestionType,
            difficulty: (d.difficulty || aiDraftForm.difficulty) as DifficultyLevel,
            points: d.points || 4,
            stem: d.stem || '',
            passageTitle: d.passageTitle,
            passage: d.passage,
            options: d.options || [
              { id: 'o1', text: 'A' },
              { id: 'o2', text: 'B' },
            ],
            correctOptionIds: d.correctOptionIds || ['o1'],
            correctBoolean: typeof d.correctBoolean === 'boolean' ? d.correctBoolean : true,
            acceptedAnswers: d.acceptedAnswers,
            matchingPairs: d.matchingPairs,
            rubric: d.rubric,
            explanation: d.explanation || '',
            tags: d.tags || [],
          }))
        );
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setAiDraftBusy(false);
    }
  };

  const handleSaveAiDrafts = async (createExamAfter = false) => {
    const chosen = aiDraftItems.filter((item) => item.selected && item.stem.trim());
    if (chosen.length === 0) return;
    const targetSubjectId = aiDraftForm.subjectId || subjects[0]?.id;
    if (!targetSubjectId) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      let latestQuestions = questions;
      const savedIds: string[] = [];
      for (const item of chosen) {
        const res = await apiClient.createQuestion({
          subjectId: targetSubjectId,
          authorId: currentUser.id,
          type: item.type,
          difficulty: item.difficulty,
          points: item.points,
          stem: item.stem,
          passageTitle: item.passageTitle || undefined,
          passage: item.passage || undefined,
          options:
            item.type === 'mcq_single' || item.type === 'mcq_multi' ? item.options : undefined,
          correctOptionIds:
            item.type === 'mcq_single' || item.type === 'mcq_multi'
              ? item.correctOptionIds
              : undefined,
          correctBoolean: item.type === 'true_false' ? item.correctBoolean : undefined,
          acceptedAnswers: item.type === 'fill_blank' ? item.acceptedAnswers : undefined,
          matchingPairs: item.type === 'matching' ? item.matchingPairs : undefined,
          rubric:
            item.type === 'short_answer' || item.type === 'long_essay' ? item.rubric : undefined,
          explanation: item.explanation || undefined,
          tags: item.tags,
        });
        latestQuestions = res.questions;
        if (res.question?.id) savedIds.push(res.question.id);
      }
      onDataUpdate({ questions: latestQuestions });
      setShowAiDraftModal(false);
      if (createExamAfter && savedIds.length > 0) {
        const subj = subjectMap.get(targetSubjectId);
        setEditingExamId(null);
        setExamForm({
          title: aiBlueprintMeta?.suggestedTitle || `${subj?.name || ''} — ${aiDraftForm.topic.trim()}`,
          description: aiBlueprintMeta?.summary || '',
          assessmentType: 'exam',
          subjectId: targetSubjectId,
          departmentId: subj?.departmentId || currentUser.departmentId || '',
          targetStageId: subj?.stageId || '',
          targetWholeStage: true,
          targetSectionIds: [],
          durationMinutes: aiBlueprintMeta?.durationMinutes || 45,
          passingScorePercent: 50,
          attemptLimit: 1,
          negativeMarkingPenalty: 0,
          maxViolations: 3,
          shuffleQuestions: true,
          shuffleOptions: true,
          selectionMode: 'fixed',
          questionIds: savedIds,
          poolEasy: 2,
          poolMedium: 2,
          poolHard: 1,
          blueprintTags: [],
          availableFrom: toLocalDateTimeInput(new Date(Date.now() - 3600_000)),
          availableUntil: toLocalDateTimeInput(new Date(Date.now() + 7 * 86400_000)),
          resultsReleased: false,
          accessPin: '',
          requireFullscreen: false,
          status: 'draft',
        });
        setShowCreateExam(true);
      }
      setAiDraftItems([]);
      setAiBlueprintMeta(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleAiSuggestManualGrade = async (
    key: string,
    q: Question,
    studentAnswer: string,
    onApply: (score: number, feedback: string) => void
  ) => {
    setAiGradingBusyKey(key);
    setErrorMsg(null);
    const activeLang =
      (typeof document !== 'undefined' && document.documentElement.lang) ||
      (dir === 'rtl' ? 'ckb' : 'en');
    try {
      const res = await apiClient.aiSuggestGrading({
        questionStem: q.stem,
        maxPoints: q.points,
        rubric: q.rubric,
        referenceNotes: q.explanation,
        studentAnswer,
        language: activeLang,
      });
      onApply(
        Math.min(q.points, Math.max(0, res.suggestion.suggestedScore)),
        res.suggestion.feedback
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setAiGradingBusyKey(null);
    }
  };

  // Batch rubric grading derived exam + manual questions + submissions
  const batchTargetExam = useMemo(
    () => exams.find((e) => e.id === batchExamId) || exams[0],
    [exams, batchExamId]
  );

  const batchManualQuestions = useMemo(() => {
    if (!batchTargetExam) return [];
    const examSubs = completedSubmissions.filter((s) => s.examId === batchTargetExam.id);
    const qIdSet = new Set<string>(batchTargetExam.questionIds || []);
    examSubs.forEach((s) => s.orderedQuestionIds.forEach((id) => qIdSet.add(id)));
    return Array.from(qIdSet)
      .map((id) => questionMap.get(id))
      .filter((q): q is Question => q !== undefined && isManualQuestion(q.type));
  }, [batchTargetExam, completedSubmissions, questionMap]);

  const batchActiveQuestion = useMemo(
    () => batchManualQuestions.find((q) => q.id === batchQuestionId) || batchManualQuestions[0],
    [batchManualQuestions, batchQuestionId]
  );

  const batchRows = useMemo(() => {
    if (!batchTargetExam || !batchActiveQuestion) return [];
    return completedSubmissions.filter(
      (s) =>
        s.examId === batchTargetExam.id &&
        s.orderedQuestionIds.includes(batchActiveQuestion.id)
    );
  }, [completedSubmissions, batchTargetExam, batchActiveQuestion]);

  useEffect(() => {
    if (!batchActiveQuestion) return;
    const next: Record<string, { score: string; feedback: string }> = {};
    for (const sub of batchRows) {
      const mg = sub.manualGrades[batchActiveQuestion.id];
      next[sub.id] = {
        score: mg ? String(mg.score) : '0',
        feedback: mg?.feedback || '',
      };
    }
    setBatchDrafts(next);
  }, [batchActiveQuestion, batchRows]);

  const handleSaveBatchGrades = async () => {
    if (!batchTargetExam || !batchActiveQuestion || batchRows.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const entries = batchRows.map((sub) => {
        const draft = batchDrafts[sub.id];
        return {
          submissionId: sub.id,
          score: Math.min(
            batchActiveQuestion.points,
            Math.max(0, Number(draft?.score ?? 0))
          ),
          feedback: draft?.feedback || '',
        };
      });
      const res = await apiClient.batchGradeQuestion(batchTargetExam.id, {
        questionId: batchActiveQuestion.id,
        entries,
      });
      const updatedMap = new Map(res.updatedSubmissions.map((s) => [s.id, s]));
      const mergedSubs = submissions.map((s) => updatedMap.get(s.id) || s);
      onDataUpdate({ submissions: mergedSubs, auditLogs: res.auditLogs });
      setInfoBanner(t.enhancements.batchSavedMsg);
      setTimeout(() => setInfoBanner(null), 4000);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCloneExam = async (examId: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.cloneExam(examId);
      onDataUpdate({ exams: res.exams, auditLogs: res.auditLogs });
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleArchiveExam = async (ex: Exam) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const nextStatus: Exam['status'] = ex.status === 'archived' ? 'published' : 'archived';
      const res = await apiClient.updateExam(ex.id, { status: nextStatus });
      onDataUpdate({ exams: res.exams, auditLogs: res.auditLogs });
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

  const handleApplyCurve = async () => {
    if (gradingExamFilter === 'all') return;
    setBusy(true);
    setErrorMsg(null);
    setInfoBanner(null);
    try {
      const res = await apiClient.applyExamCurve(gradingExamFilter, Number(curveDraft || 0));
      onDataUpdate({
        exams: res.exams,
        submissions: res.submissions,
        auditLogs: res.auditLogs,
      });
      setInfoBanner(t.wave2.curveApplied);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openPaperScoreModal = (ex: Exam) => {
    setPaperScoreExam(ex);
    const totalPts =
      ex.questionIds.reduce((sum, qId) => sum + (questionMap.get(qId)?.points || 0), 0) || 20;
    setPaperMaxScore(totalPts);
    const drafts: Record<string, string> = {};
    for (const stu of studentsList) {
      const existing = submissions.find(
        (s) => s.examId === ex.id && s.studentId === stu.id && s.isPaperEntry
      );
      if (existing) drafts[stu.id] = String(existing.manualScore);
    }
    setPaperDraftScores(drafts);
  };

  const handlePaperScoreFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    try {
      const matrix = await extractMatrixFromFile(file);
      if (matrix.length === 0) return;
      const startIdx =
        matrix[0].some((c) => /score|grade|mark|student|code|username|نمرە/i.test(String(c)))
          ? 1
          : 0;
      const next = { ...paperDraftScores };
      for (let i = startIdx; i < matrix.length; i++) {
        const row = matrix[i];
        const key = String(row[0] || '').trim().toLowerCase();
        const val = String(row[1] ?? '').trim();
        if (!key || val === '' || Number.isNaN(Number(val))) continue;
        const matched = studentsList.find(
          (u) =>
            (u.studentCode || '').toLowerCase() === key ||
            u.username.toLowerCase() === key ||
            u.fullName.toLowerCase() === key
        );
        if (matched) next[matched.id] = val;
      }
      setPaperDraftScores(next);
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleSavePaperScores = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paperScoreExam) return;
    const entries = Object.entries(paperDraftScores)
      .filter(([, raw]) => raw.trim() !== '' && !Number.isNaN(Number(raw)))
      .map(([studentId, raw]) => ({ studentId, score: Number(raw) }));
    if (entries.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.savePaperExamScores(paperScoreExam.id, {
        maxPossibleScore: Number(paperMaxScore) || 20,
        entries,
      });
      onDataUpdate({ submissions: res.submissions, auditLogs: res.auditLogs });
      setPaperScoreExam(null);
      setInfoBanner(`${t.wave2.paperSavedMsg} (${res.savedCount})`);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleResolveAppeal = async (sub: Submission, decision: 'approved' | 'rejected') => {
    const draft = appealDrafts[sub.id] || {
      score: String(sub.totalScore),
      reply: '',
    };
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.resolveGradeAppeal(sub.id, {
        decision,
        teacherReply: draft.reply,
        adjustedTotalScore:
          decision === 'approved' && draft.score.trim() !== '' ? Number(draft.score) : undefined,
      });
      onDataUpdate({
        submissions: submissions.map((s) => (s.id === res.submission.id ? res.submission : s)),
        auditLogs: res.auditLogs,
      });
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const attendanceStudents = useMemo(() => {
    const subj = subjectMap.get(attSubjectId);
    const effectiveStageId = attStageId || subj?.stageId || '';
    return studentsList.filter((stu) => {
      if (subj?.departmentId && stu.departmentId && stu.departmentId !== subj.departmentId) {
        return false;
      }
      if (effectiveStageId && stu.stageId && stu.stageId !== effectiveStageId) {
        return false;
      }
      if (attSectionId && stu.sectionId && stu.sectionId !== attSectionId) {
        return false;
      }
      return true;
    });
  }, [studentsList, attSubjectId, attStageId, attSectionId, subjectMap]);

  useEffect(() => {
    const next: Record<string, { status: AttendanceStatus; note: string }> = {};
    for (const stu of attendanceStudents) {
      const rec = attendanceRecords.find(
        (r) => r.subjectId === attSubjectId && r.studentId === stu.id && r.date === attDate
      );
      next[stu.id] = { status: rec?.status || 'present', note: rec?.note || '' };
    }
    setAttDraft(next);
  }, [attendanceStudents, attendanceRecords, attSubjectId, attDate]);

  const handleSaveAttendance = async () => {
    if (!attSubjectId || attendanceStudents.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    setInfoBanner(null);
    try {
      const entries = attendanceStudents.map((stu) => ({
        studentId: stu.id,
        status: attDraft[stu.id]?.status || 'present',
        note: attDraft[stu.id]?.note || undefined,
      }));
      const res = await apiClient.saveAttendance({
        subjectId: attSubjectId,
        stageId: attStageId || undefined,
        sectionId: attSectionId || undefined,
        date: attDate,
        entries,
      });
      onDataUpdate({ attendanceRecords: res.attendanceRecords, auditLogs: res.auditLogs });
      setInfoBanner(t.wave2.attendanceSaved);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annForm.title.trim() || !annForm.body.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const subj = annForm.subjectId ? subjectMap.get(annForm.subjectId) : undefined;
      const res = await apiClient.createAnnouncement({
        title: annForm.title.trim(),
        body: annForm.body.trim(),
        departmentId: subj?.departmentId || currentUser.departmentId,
        subjectId: annForm.subjectId || undefined,
        stageId: annForm.stageId || undefined,
        sectionId: annForm.sectionId || undefined,
        pinned: annForm.pinned,
      });
      onDataUpdate({ announcements: res.announcements, auditLogs: res.auditLogs });
      setAnnForm({ title: '', body: '', subjectId: '', stageId: '', sectionId: '', pinned: false });
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAnnouncement = async (id: string) => {
    setBusy(true);
    try {
      const res = await apiClient.deleteAnnouncement(id);
      onDataUpdate({ announcements: res.announcements, auditLogs: res.auditLogs });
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
      {infoBanner && (
        <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <span>{infoBanner}</span>
          <button onClick={() => setInfoBanner(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Teacher Subject & Scope Ownership Strip */}
      <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200/80 bg-gradient-to-l from-indigo-50/70 via-white to-sky-50/70 px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-slate-700">
          <BookOpen className="h-4 w-4 text-indigo-700 shrink-0" />
          <span className="font-semibold text-indigo-950">{t.auth.mySubjectsLabel}:</span>
          {subjects.length > 0 ? (
            <span className="text-slate-700">
              {subjects.map((s) => `${s.name} (${s.code})`).join(' · ')}
            </span>
          ) : (
            <span className="text-amber-700">{t.common.noData}</span>
          )}
          {(currentUser.assignedStageIds || []).length > 0 && (
            <span className="text-violet-800 font-medium">
              · {t.admin.stageLabel}:{' '}
              {(currentUser.assignedStageIds || [])
                .map((id) => stageMap.get(id)?.name)
                .filter(Boolean)
                .join('، ')}
            </span>
          )}
          {(currentUser.assignedSectionIds || []).length > 0 && (
            <span className="text-emerald-800 font-medium">
              · {t.admin.sectionLabel}:{' '}
              {(currentUser.assignedSectionIds || [])
                .map((id) => sectionMap.get(id)?.name)
                .filter(Boolean)
                .join('، ')}
            </span>
          )}
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="no-print flex flex-wrap items-center gap-1.5 border-b border-sky-200/80 pb-3">
        {[
          { id: 'overview', label: t.nav.overview },
          { id: 'analytics', label: t.nav.analytics },
          { id: 'questionBank', label: t.nav.questionBank },
          { id: 'exams', label: t.nav.exams },
          {
            id: 'proctoring',
            label:
              activeInProgressSubmissions.length > 0
                ? `${t.nav.proctoring} (${activeInProgressSubmissions.length})`
                : t.nav.proctoring,
          },
          { id: 'grading', label: t.nav.grading },
          { id: 'attendance', label: t.wave2.attendanceNav },
          { id: 'announcements', label: t.wave2.announcementsNav },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => onTabChange(tab.id)}
            className={`whitespace-nowrap shrink-0 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              activeTab === tab.id
                ? 'bg-sky-600 text-white shadow-xs'
                : 'border border-sky-100 bg-white text-slate-700 hover:border-sky-300 hover:bg-sky-50/70'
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
            <h2 className="text-lg font-bold text-slate-900">{t.nav.overview}</h2>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onTabChange('analytics')}
                className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-medium text-indigo-800 hover:bg-indigo-100 whitespace-nowrap shrink-0"
              >
                {t.nav.analytics} →
              </button>
              <select
                value={analyticsExamId}
                onChange={(e) => setAnalyticsExamId(e.target.value)}
                className="rounded-lg border border-sky-200 bg-white px-3 py-2 text-sm text-slate-800"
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
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-sky-50 whitespace-nowrap shrink-0"
              >
                <Printer className="h-4 w-4" />
                <span>{t.common.printPdf}</span>
              </button>
            </div>
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-5">
              <p className="text-xs font-semibold text-sky-800">{t.teacher.avgScore}</p>
              <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {analyticsData.avgScore}%
              </p>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-5">
              <p className="text-xs font-semibold text-emerald-800">{t.teacher.passRate}</p>
              <p className="mt-2 text-2xl font-bold text-emerald-800 tabular-nums">
                {analyticsData.passRate}%
              </p>
            </div>
            <div className="rounded-xl border border-violet-200 bg-violet-50/70 p-5">
              <p className="text-xs font-semibold text-violet-800">{t.teacher.avgTime}</p>
              <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {analyticsData.avgTime} {t.common.minutes}
              </p>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-5">
              <p className="text-xs font-semibold text-amber-800">{t.teacher.submissionsCount}</p>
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

      {/* COMPREHENSIVE STATISTICAL REPORT */}
      {activeTab === 'analytics' && (
        <AnalyticsReportPanel
          t={t}
          scope="teacher"
          departments={departments}
          subjects={subjects}
          questions={questions}
          exams={exams}
          submissions={submissions}
        />
      )}

      {/* 2. QUESTION BANK */}
      {activeTab === 'questionBank' && (
        <div className="space-y-4">
          {subjects.length === 0 && (
            <div className="no-print rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              {t.teacher.noSubjectsHint}
            </div>
          )}

          {duplicateQuestionIds.size > 0 && (
            <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
              <div className="flex items-center gap-2 font-medium">
                <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                <span>
                  {duplicateQuestionIds.size} · {t.enhancements.duplicateCountAlert}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setQDupOnly((v) => !v)}
                className={`rounded-lg border px-3 py-1 font-semibold transition-colors ${
                  qDupOnly
                    ? 'border-amber-700 bg-amber-700 text-white'
                    : 'border-amber-300 bg-white text-amber-900 hover:bg-amber-100'
                }`}
              >
                {t.enhancements.duplicatesFilter}
              </button>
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
              {duplicateQuestionIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => setQDupOnly((v) => !v)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                    qDupOnly
                      ? 'border-amber-300 bg-amber-100 text-amber-900'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {t.enhancements.duplicatesFilter}
                </button>
              )}
              <label className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-1.5 text-xs font-medium text-indigo-900 cursor-pointer whitespace-nowrap shrink-0">
                <input
                  type="checkbox"
                  checked={includeSharedBank}
                  onChange={(e) => setIncludeSharedBank(e.target.checked)}
                />
                <span>{t.wave2.sharedDeptBank}</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={subjects.length === 0}
                onClick={() => {
                  setAiDraftForm((p) => ({
                    ...p,
                    subjectId: qSubjectFilter !== 'all' ? qSubjectFilter : subjects[0]?.id || '',
                  }));
                  setShowAiDraftModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-3.5 py-2 text-xs font-semibold text-violet-800 hover:bg-violet-100 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-4 w-4" />
                <span>{t.enhancements.aiDraftBtn}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowDuplicateFinderModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-800 hover:bg-amber-100 whitespace-nowrap shrink-0"
              >
                <Search className="h-4 w-4" />
                <span>{t.enhancements.duplicateFinderBtn}</span>
              </button>
              <button
                type="button"
                disabled={subjects.length === 0}
                onClick={() => {
                  setBulkQSubjectId(
                    qSubjectFilter !== 'all' ? qSubjectFilter : subjects[0]?.id || ''
                  );
                  setBulkQRows([]);
                  setBulkQFileName('');
                  setShowBulkQuestionsModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Upload className="h-4 w-4" />
                <span>{t.enhancements.bulkImportQuestions}</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Printer className="h-4 w-4" />
                <span>{t.common.printPdf}</span>
              </button>
              <button
                onClick={() => {
                  resetQuestionForm();
                  setShowCreateQuestion(true);
                }}
                disabled={subjects.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>{t.teacher.newQuestion}</span>
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {filteredQuestions.map((q) => {
              const isDup = duplicateQuestionIds.has(q.id);
              const canEdit = assignedSubjectIdSet.has(q.subjectId) || q.authorId === currentUser.id;
              return (
                <div
                  key={q.id}
                  className={`rounded-xl border p-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between ${
                    isDup ? 'border-amber-300 bg-amber-50/30' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span>
                        {subjectMap.get(q.subjectId)?.name || '—'} <span aria-hidden="true">·</span>{' '}
                        {t.questionTypes[q.type]} <span aria-hidden="true">·</span>{' '}
                        {t.difficulty[q.difficulty]} <span aria-hidden="true">·</span>{' '}
                        <span className="tabular-nums">
                          {q.points} {t.common.points}
                        </span>
                      </span>
                      {!canEdit && (
                        <span className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-800">
                          {t.wave2.sharedBadge}
                        </span>
                      )}
                      {isDup && (
                        <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                          <AlertTriangle className="h-3 w-3" />
                          {t.enhancements.duplicateWarningBadge}
                        </span>
                      )}
                      {q.tags &&
                        q.tags.map((tg) => (
                          <span
                            key={tg}
                            className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-800"
                          >
                            <Tag className="h-3 w-3" />
                            {tg}
                          </span>
                        ))}
                    </div>
                    <div className="text-sm font-medium text-slate-900 leading-relaxed">
                      <RichTextMath text={q.stem} />
                    </div>
                    {q.passage && (
                      <div className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-medium text-blue-800">
                        <BookOpen className="h-3 w-3 shrink-0" />
                        <span>{q.passageTitle || t.enhancements.readingPassageTitle}</span>
                      </div>
                    )}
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

                  <div className="flex items-center gap-2 shrink-0">
                    {q.imageUrl && (
                      <DiagramImage
                        src={q.imageUrl}
                        alt={q.stem.slice(0, 30)}
                        className="h-16 w-20 object-cover"
                      />
                    )}
                    {canEdit && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditQuestion(q)}
                          title={t.wave2.editQuestion}
                          className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:border-sky-300 hover:bg-sky-50 hover:text-sky-700"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => handleDeleteQuestion(q.id)}
                          disabled={busy}
                          title={t.common.delete}
                          className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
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
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowExamCalendarModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-medium text-indigo-800 hover:bg-indigo-100 whitespace-nowrap shrink-0"
              >
                <Calendar className="h-4 w-4" />
                <span>{t.enhancements.examCalendarBtn}</span>
                {examClashIds.size > 0 && (
                  <span className="rounded bg-amber-500 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                    !
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Printer className="h-4 w-4" />
                <span>{t.common.printPdf}</span>
              </button>
              <button
                onClick={openCreateExamModal}
                disabled={subjects.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>{t.teacher.newExam}</span>
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {exams.map((ex) => {
              const deptName = deptMap.get(ex.departmentId)?.name;
              const targetStageName = ex.targetStageId ? stageMap.get(ex.targetStageId)?.name : undefined;
              const targetSectionNames = (ex.targetSectionIds || [])
                .map((sid) => sectionMap.get(sid)?.name)
                .filter(Boolean);

              const hasClash = examClashIds.has(ex.id);
              const isArchived = ex.status === 'archived';
              return (
                <div
                  key={ex.id}
                  className={`rounded-xl border p-5 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between ${
                    isArchived
                      ? 'border-slate-300 bg-slate-50/75 opacity-85'
                      : hasClash
                        ? 'border-amber-300 bg-gradient-to-br from-white via-white to-amber-50/40'
                        : 'border-sky-200/80 bg-gradient-to-br from-white via-white to-sky-50/35'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 tabular-nums">
                      <span className="font-semibold text-sky-700">
                        {t.assessmentTypes[ex.assessmentType || 'exam']}
                      </span>{' '}
                      <span aria-hidden="true">·</span> {subjectMap.get(ex.subjectId)?.name || '—'}{' '}
                      <span aria-hidden="true">·</span> {ex.durationMinutes} {t.common.minutes}{' '}
                      <span aria-hidden="true">·</span> {t.teacher.passingScore}:{' '}
                      {ex.passingScorePercent}% <span aria-hidden="true">·</span>{' '}
                      {t.teacher.attemptLimit}: {ex.attemptLimit} <span aria-hidden="true">·</span>{' '}
                      {t.teacher.maxViolations}: {ex.maxViolations}
                      {isArchived && (
                        <span className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-200/80 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          <Archive className="h-3 w-3" />
                          {t.wave2.archivedBadge}
                        </span>
                      )}
                      {typeof ex.curvePoints === 'number' && ex.curvePoints !== 0 && (
                        <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800" dir="ltr">
                          {ex.curvePoints > 0 ? `+${ex.curvePoints}` : ex.curvePoints} pts
                        </span>
                      )}
                      {(ex.accessPin || ex.hasAccessPin) && (
                        <span className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-800">
                          <KeyRound className="h-3 w-3" />
                          PIN{ex.accessPin ? `: ${ex.accessPin}` : ''}
                        </span>
                      )}
                      {ex.requireFullscreen && (
                        <span className="inline-flex items-center gap-1 rounded border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[11px] font-semibold text-violet-800">
                          <Maximize2 className="h-3 w-3" />
                          Fullscreen
                        </span>
                      )}
                      {hasClash && (
                        <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                          <CalendarClock className="h-3 w-3" />
                          {t.enhancements.clashWarning}
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-bold text-slate-900">{ex.title}</h3>
                    <p className="text-xs text-slate-600">{ex.description}</p>
                    {(deptName || targetStageName || targetSectionNames.length > 0) && (
                      <p className="text-xs font-medium text-indigo-800">
                        {[
                          deptName,
                          targetStageName,
                          targetSectionNames.length > 0
                            ? `${t.admin.sectionLabel}: ${targetSectionNames.join('، ')}`
                            : targetStageName
                              ? t.teacher.targetWholeStage
                              : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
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

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditExamModal(ex)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    <span>{t.wave2.editExam}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleCloneExam(ex.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    <span>{t.wave2.cloneExam}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleToggleArchiveExam(ex)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <Archive className="h-3.5 w-3.5" />
                    <span>{isArchived ? t.wave2.unarchiveExam : t.wave2.archiveExam}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaperPrintExam(ex)}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-white px-2.5 py-2 text-xs font-medium text-sky-800 hover:bg-sky-50 whitespace-nowrap shrink-0"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>{t.enhancements.paperExamBtn}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openPaperScoreModal(ex)}
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-2 text-xs font-medium text-indigo-800 hover:bg-indigo-100 whitespace-nowrap shrink-0"
                  >
                    <ClipboardList className="h-3.5 w-3.5" />
                    <span>{t.wave2.paperScoresBtn}</span>
                  </button>
                  {(() => {
                    const activeForExam = activeInProgressSubmissions.filter(
                      (s) => s.examId === ex.id
                    ).length;
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          setProctoringExamFilter(ex.id);
                          onTabChange('proctoring');
                        }}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 ${
                          activeForExam > 0
                            ? 'border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Clock className="h-3.5 w-3.5" />
                        <span className="tabular-nums">
                          {t.proctoring.monitorExamBtn}
                          {activeForExam > 0 ? ` (${activeForExam})` : ''}
                        </span>
                      </button>
                    );
                  })()}
                  <button
                    onClick={() => handleToggleRelease(ex.id)}
                    disabled={busy}
                    className={`inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 ${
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
              );
            })}
          </div>
        </div>
      )}

      {/* 3.5 LIVE EXAM PROCTORING & INDIVIDUAL TIME EXTENSION */}
      {activeTab === 'proctoring' && (
        <TeacherProctoringPanel
          t={t}
          exams={exams}
          subjects={subjects}
          users={users}
          submissions={submissions}
          serverTimeOffsetMs={serverTimeOffsetMs}
          initialExamFilter={proctoringExamFilter}
          onRefreshLive={onRefreshLive}
          onSubmissionExtended={(updatedSub, auditLogs) => {
            onDataUpdate({
              submissions: submissions.map((s) =>
                s.id === updatedSub.id ? updatedSub : s
              ),
              auditLogs,
            });
          }}
        />
      )}

      {/* 4. GRADING & REPORTS */}
      {activeTab === 'grading' && (
        <div className="space-y-4">
          {/* Print-only Score Summary Header */}
          <div className="hidden print-only border-b border-slate-300 pb-3 mb-3">
            <h2 className="text-base font-bold text-slate-900">
              {t.gradebookExport.defaultReportTitle}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
              {t.teacher.submissionsCount}: {gradingSummary.count} · {t.teacher.passRate}:{' '}
              {gradingSummary.passRate}% · {t.teacher.avgScore}: {gradingSummary.mean}%
            </p>
          </div>

          <div className="no-print flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setGradingSubView('queue')}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                    gradingSubView === 'queue'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.teacher.manualGradingQueue}
                </button>
                <button
                  type="button"
                  onClick={() => setGradingSubView('batch')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
                    gradingSubView === 'batch'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Columns className="h-3.5 w-3.5" />
                  <span>{t.enhancements.batchGradingBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setGradingSubView('weighted')}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                    gradingSubView === 'weighted'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.wave2.weightedGradebook}
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={gradingExamFilter}
                onChange={(e) => setGradingExamFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800"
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
                onClick={() => exportSubmissionsCsv(gradingFilteredSubmissions, exams, users)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-4 w-4" />
                <span>{t.common.exportCsv}</span>
              </button>
              <button
                type="button"
                onClick={() => exportSubmissionsExcel(gradingFilteredSubmissions, exams, users)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="h-4 w-4" />
                <span>{t.common.exportExcel}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowGradebookPdfModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
              >
                <Printer className="h-4 w-4" />
                <span>{t.gradebookExport.buttonLabel}</span>
              </button>
            </div>
          </div>

          {gradingSubView === 'batch' && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {t.enhancements.batchGradingTitle}
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={batchTargetExam?.id || ''}
                    onChange={(e) => {
                      setBatchExamId(e.target.value);
                      setBatchQuestionId('');
                    }}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800"
                  >
                    {exams.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {ex.title}
                      </option>
                    ))}
                  </select>
                  <select
                    value={batchActiveQuestion?.id || ''}
                    onChange={(e) => setBatchQuestionId(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 max-w-xs"
                  >
                    {batchManualQuestions.length === 0 && (
                      <option value="">{t.common.noData}</option>
                    )}
                    {batchManualQuestions.map((q, idx) => (
                      <option key={q.id} value={q.id}>
                        #{idx + 1} · {q.stem.slice(0, 48)} ({q.points} pts)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy || batchRows.length === 0}
                    onClick={handleSaveBatchGrades}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-40"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>{t.enhancements.batchSaveAllBtn}</span>
                  </button>
                </div>
              </div>

              {batchActiveQuestion ? (
                <div className="space-y-4">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2">
                    <div className="text-xs font-semibold text-slate-500">
                      {t.questionTypes[batchActiveQuestion.type]} · {batchActiveQuestion.points}{' '}
                      {t.common.points}
                    </div>
                    <div className="text-sm font-medium text-slate-900">
                      <RichTextMath text={batchActiveQuestion.stem} />
                    </div>
                    {batchActiveQuestion.rubric && batchActiveQuestion.rubric.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1 text-[11px] text-slate-600">
                        {batchActiveQuestion.rubric.map((rc) => (
                          <span
                            key={rc.id}
                            className="rounded border border-slate-200 bg-white px-2 py-0.5"
                          >
                            {rc.title} ({rc.maxPoints})
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {batchRows.length === 0 ? (
                    <p className="py-8 text-center text-sm text-slate-400">{t.common.noData}</p>
                  ) : (
                    <div className="space-y-3">
                      {batchRows.map((sub) => {
                        const stu = userMap.get(sub.studentId);
                        const answerText = sub.answers[batchActiveQuestion.id]?.textAnswer || '';
                        const draft = batchDrafts[sub.id] || { score: '0', feedback: '' };
                        const aiKey = `batch-${sub.id}-${batchActiveQuestion.id}`;
                        return (
                          <div
                            key={sub.id}
                            className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 p-4 lg:grid-cols-12 lg:items-start"
                          >
                            <div className="lg:col-span-6 space-y-1.5">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-semibold text-slate-900">
                                  {stu?.fullName || sub.studentId}
                                </span>
                                <span dir="ltr" className="font-mono text-slate-500">
                                  #{sub.attemptNumber}
                                </span>
                              </div>
                              <div className="rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-800 whitespace-pre-wrap min-h-[3.5rem]">
                                {answerText || '—'}
                              </div>
                            </div>
                            <div className="lg:col-span-6 grid grid-cols-1 gap-2 sm:grid-cols-4 items-end">
                              <div>
                                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                  {t.enhancements.batchScoreInput} (0–{batchActiveQuestion.points})
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  max={batchActiveQuestion.points}
                                  step="0.5"
                                  value={draft.score}
                                  onChange={(e) =>
                                    setBatchDrafts((p) => ({
                                      ...p,
                                      [sub.id]: { ...draft, score: e.target.value },
                                    }))
                                  }
                                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs tabular-nums"
                                />
                              </div>
                              <div className="sm:col-span-2">
                                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                  {t.enhancements.batchFeedbackInput}
                                </label>
                                <input
                                  type="text"
                                  value={draft.feedback}
                                  onChange={(e) =>
                                    setBatchDrafts((p) => ({
                                      ...p,
                                      [sub.id]: { ...draft, feedback: e.target.value },
                                    }))
                                  }
                                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                                />
                              </div>
                              <button
                                type="button"
                                disabled={aiGradingBusyKey === aiKey || !answerText.trim()}
                                onClick={() =>
                                  handleAiSuggestManualGrade(
                                    aiKey,
                                    batchActiveQuestion,
                                    answerText,
                                    (sScore, sFeed) =>
                                      setBatchDrafts((p) => ({
                                        ...p,
                                        [sub.id]: { score: String(sScore), feedback: sFeed },
                                      }))
                                  )
                                }
                                className="inline-flex items-center justify-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1.5 text-xs font-semibold text-violet-800 hover:bg-violet-100 disabled:opacity-40 whitespace-nowrap"
                              >
                                <Wand2 className="h-3.5 w-3.5" />
                                <span>
                                  {aiGradingBusyKey === aiKey
                                    ? t.enhancements.aiSuggesting
                                    : t.enhancements.aiSuggestGradeBtn}
                                </span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <p className="py-10 text-center text-sm text-slate-400">{t.common.noData}</p>
              )}
            </div>
          )}

          {gradingSubView === 'queue' && (
            <>
              {/* Score Curve & Paper Entry Bar when a specific exam is selected */}
              {gradingExamFilter !== 'all' && (
                <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/50 px-4 py-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <SlidersHorizontal className="h-4 w-4 text-indigo-700 shrink-0" />
                    <span className="font-semibold text-indigo-950">{t.wave2.curveLabel}:</span>
                    <input
                      type="number"
                      step="0.5"
                      min={-50}
                      max={100}
                      value={curveDraft}
                      onChange={(e) => setCurveDraft(Number(e.target.value))}
                      className="w-20 rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleApplyCurve}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      {t.wave2.applyCurveBtn}
                    </button>
                  </div>
                  {examMap.get(gradingExamFilter) && (
                    <button
                      type="button"
                      onClick={() => openPaperScoreModal(examMap.get(gradingExamFilter)!)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-white px-3 py-1.5 font-semibold text-indigo-800 hover:bg-indigo-50"
                    >
                      <ClipboardList className="h-3.5 w-3.5" />
                      <span>{t.wave2.paperScoresBtn}</span>
                    </button>
                  )}
                </div>
              )}

              {/* Student Grade Appeals Queue */}
              {pendingAppeals.length > 0 && (
                <div className="no-print rounded-xl border border-amber-200 bg-amber-50/60 p-4 space-y-3">
                  <h3 className="text-sm font-bold text-amber-950 flex items-center gap-2">
                    <MessageSquareWarning className="h-4 w-4 text-amber-700 shrink-0" />
                    <span>
                      {t.wave2.appealsTitle} ({pendingAppeals.filter((s) => s.appeal?.status === 'pending').length})
                    </span>
                  </h3>
                  <div className="space-y-2.5">
                    {pendingAppeals.map((sub) => {
                      const stu = userMap.get(sub.studentId);
                      const ex = examMap.get(sub.examId);
                      const appeal = sub.appeal!;
                      const draft = appealDrafts[sub.id] || {
                        score: String(appeal.adjustedTotalScore ?? sub.totalScore),
                        reply: appeal.teacherReply || '',
                      };
                      return (
                        <div
                          key={`appeal-${sub.id}`}
                          className="rounded-lg border border-amber-200 bg-white p-3.5 space-y-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="font-semibold text-slate-900">
                              {stu?.fullName || sub.studentId} · {ex?.title || sub.examId}{' '}
                              <span dir="ltr" className="font-mono text-sky-700">
                                ({sub.totalScore}/{sub.maxPossibleScore})
                              </span>
                            </div>
                            <span
                              className={`rounded px-2 py-0.5 font-semibold ${
                                appeal.status === 'approved'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : appeal.status === 'rejected'
                                    ? 'bg-red-100 text-red-800'
                                    : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              {appeal.status === 'approved'
                                ? t.wave2.appealApproved
                                : appeal.status === 'rejected'
                                  ? t.wave2.appealRejected
                                  : t.wave2.appealPending}
                            </span>
                          </div>
                          <p className="rounded bg-slate-50 px-3 py-2 text-slate-700">
                            {appeal.studentMessage}
                          </p>
                          {appeal.status === 'pending' ? (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <input
                                type="number"
                                step="0.5"
                                min={0}
                                max={sub.maxPossibleScore}
                                value={draft.score}
                                onChange={(e) =>
                                  setAppealDrafts((p) => ({
                                    ...p,
                                    [sub.id]: { ...draft, score: e.target.value },
                                  }))
                                }
                                placeholder={t.wave2.appealAdjustedScore}
                                className="w-24 rounded border border-slate-200 px-2 py-1.5 font-mono text-xs tabular-nums"
                              />
                              <input
                                type="text"
                                value={draft.reply}
                                onChange={(e) =>
                                  setAppealDrafts((p) => ({
                                    ...p,
                                    [sub.id]: { ...draft, reply: e.target.value },
                                  }))
                                }
                                placeholder={t.wave2.appealTeacherReply}
                                className="min-w-0 flex-1 rounded border border-slate-200 px-2.5 py-1.5 text-xs"
                              />
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleResolveAppeal(sub, 'approved')}
                                className="rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700"
                              >
                                {t.wave2.approveAppealBtn}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleResolveAppeal(sub, 'rejected')}
                                className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 font-semibold text-red-700 hover:bg-red-100"
                              >
                                {t.wave2.rejectAppealBtn}
                              </button>
                            </div>
                          ) : (
                            appeal.teacherReply && (
                              <p className="text-slate-600">
                                <span className="font-semibold">{t.wave2.appealTeacherReply}:</span>{' '}
                                {appeal.teacherReply}
                              </p>
                            )
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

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
                    {gradingFilteredSubmissions.map((sub) => {
                      const stu = userMap.get(sub.studentId);
                      const ex = examMap.get(sub.examId);
                      return (
                        <tr key={sub.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1.5 font-medium text-slate-900">
                              <span>{stu?.fullName || sub.studentId}</span>
                              {sub.isPaperEntry && (
                                <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
                                  OMR
                                </span>
                              )}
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
                    {gradingFilteredSubmissions.length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-400">
                          {t.common.noData}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {gradingSubView === 'weighted' && (
            <div className="space-y-4">
              <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50/50 p-4 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-800">{t.analytics.subject}:</span>
                  <select
                    value={weightedSubjectId}
                    onChange={(e) => setWeightedSubjectId(e.target.value)}
                    className="rounded-lg border border-sky-200 bg-white px-3 py-1.5 text-xs font-medium"
                  >
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="text-slate-600 tabular-nums">
                  {t.wave2.weightsTitle}:{' '}
                  {institutionSettings.defaultWeights.exam}% /{' '}
                  {institutionSettings.defaultWeights.quiz}% /{' '}
                  {institutionSettings.defaultWeights.assignment}% /{' '}
                  {institutionSettings.defaultWeights.attendance}%
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-start text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-4 py-3 text-start">{t.roles.student}</th>
                      <th className="px-4 py-3 text-end">{t.wave2.examWeightAvg}</th>
                      <th className="px-4 py-3 text-end">{t.wave2.quizWeightAvg}</th>
                      <th className="px-4 py-3 text-end">{t.wave2.assignWeightAvg}</th>
                      <th className="px-4 py-3 text-end">{t.wave2.attendanceRate}</th>
                      <th className="px-4 py-3 text-end">{t.wave2.weightedScore}</th>
                      <th className="px-4 py-3 text-center">{t.wave2.letterGrade}</th>
                      <th className="px-4 py-3 text-end">{t.wave2.gpaLabel}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(() => {
                      const targetSubj = subjectMap.get(weightedSubjectId);
                      const scopedStudents = studentsList.filter((stu) => {
                        if (targetSubj?.departmentId && stu.departmentId && stu.departmentId !== targetSubj.departmentId) {
                          return false;
                        }
                        if (targetSubj?.stageId && stu.stageId && stu.stageId !== targetSubj.stageId) {
                          return false;
                        }
                        return true;
                      });
                      if (scopedStudents.length === 0) {
                        return (
                          <tr>
                            <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-400">
                              {t.common.noData}
                            </td>
                          </tr>
                        );
                      }
                      return scopedStudents.map((stu) => {
                        const summary = computeStudentSubjectWeightedGrade({
                          studentId: stu.id,
                          subjectId: weightedSubjectId,
                          exams,
                          submissions,
                          attendanceRecords,
                          settings: institutionSettings,
                        });
                        return (
                          <tr key={stu.id} className="hover:bg-slate-50/70">
                            <td className="px-4 py-3">
                              <div className="font-medium text-slate-900">{stu.fullName}</div>
                              <div className="text-xs font-mono text-slate-500" dir="ltr">
                                {stu.studentCode || `@${stu.username}`}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-end font-mono text-xs tabular-nums">
                              {summary.examAvg !== null ? `${summary.examAvg}%` : '—'}
                            </td>
                            <td className="px-4 py-3 text-end font-mono text-xs tabular-nums">
                              {summary.quizAvg !== null ? `${summary.quizAvg}%` : '—'}
                            </td>
                            <td className="px-4 py-3 text-end font-mono text-xs tabular-nums">
                              {summary.assignmentAvg !== null ? `${summary.assignmentAvg}%` : '—'}
                            </td>
                            <td className="px-4 py-3 text-end font-mono text-xs tabular-nums">
                              {summary.attendanceRate !== null ? `${summary.attendanceRate}%` : '—'}
                            </td>
                            <td className="px-4 py-3 text-end font-mono text-xs font-bold text-slate-900 tabular-nums">
                              {summary.weightedPercent !== null ? `${summary.weightedPercent}%` : '—'}
                            </td>
                            <td className="px-4 py-3 text-center">
                              <span className="inline-flex rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-xs font-bold text-indigo-800">
                                {summary.letterGrade}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-end font-mono text-xs font-semibold tabular-nums">
                              {summary.gpaPoints.toFixed(2)}
                            </td>
                          </tr>
                        );
                      });
                    })()}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. ATTENDANCE TRACKER */}
      {activeTab === 'attendance' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4">
            <div>
              <h2 className="text-base font-bold text-emerald-950 flex items-center gap-2">
                <CalendarCheck className="h-4 w-4 text-emerald-700" />
                <span>{t.wave2.attendanceTitle}</span>
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={attSubjectId}
                onChange={(e) => setAttSubjectId(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <select
                value={attStageId}
                onChange={(e) => {
                  setAttStageId(e.target.value);
                  setAttSectionId('');
                }}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                <option value="">{t.admin.stageLabel}: {t.common.all}</option>
                {stages.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name}
                  </option>
                ))}
              </select>
              <select
                value={attSectionId}
                onChange={(e) => setAttSectionId(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                <option value="">{t.admin.sectionLabel}: {t.common.all}</option>
                {sections
                  .filter((sc) => !attStageId || sc.stageId === attStageId)
                  .map((sc) => (
                    <option key={sc.id} value={sc.id}>
                      {sc.name}
                    </option>
                  ))}
              </select>
              <input
                type="date"
                dir="ltr"
                value={attDate}
                onChange={(e) => setAttDate(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs"
              />
              <button
                type="button"
                disabled={busy || attendanceStudents.length === 0}
                onClick={handleSaveAttendance}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {t.wave2.attendanceSave}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-start text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-start">{t.roles.student}</th>
                  <th className="px-4 py-3 text-start">{t.common.status}</th>
                  <th className="px-4 py-3 text-start">Note</th>
                  <th className="px-4 py-3 text-end">{t.wave2.attendanceRate}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {attendanceStudents.map((stu) => {
                  const cur = attDraft[stu.id] || { status: 'present' as AttendanceStatus, note: '' };
                  const history = attendanceRecords.filter(
                    (r) => r.subjectId === attSubjectId && r.studentId === stu.id
                  );
                  const presentWeight = history.reduce((acc, r) => {
                    if (r.status === 'present' || r.status === 'excused') return acc + 1;
                    if (r.status === 'late') return acc + 0.5;
                    return acc;
                  }, 0);
                  const ratePct =
                    history.length > 0 ? Math.round((presentWeight / history.length) * 100) : 100;
                  return (
                    <tr key={stu.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{stu.fullName}</div>
                        <div className="text-xs font-mono text-slate-500" dir="ltr">
                          {stu.studentCode || `@${stu.username}`}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5 text-xs">
                          {(
                            [
                              { id: 'present', label: t.wave2.attendancePresent, cls: 'bg-emerald-600 text-white' },
                              { id: 'late', label: t.wave2.attendanceLate, cls: 'bg-amber-500 text-white' },
                              { id: 'excused', label: t.wave2.attendanceExcused, cls: 'bg-sky-600 text-white' },
                              { id: 'absent', label: t.wave2.attendanceAbsent, cls: 'bg-red-600 text-white' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                setAttDraft((p) => ({
                                  ...p,
                                  [stu.id]: { ...cur, status: opt.id },
                                }))
                              }
                              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                                cur.status === opt.id
                                  ? opt.cls
                                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="text"
                          value={cur.note}
                          onChange={(e) =>
                            setAttDraft((p) => ({
                              ...p,
                              [stu.id]: { ...cur, note: e.target.value },
                            }))
                          }
                          placeholder="..."
                          className="w-full rounded border border-slate-200 px-2.5 py-1 text-xs"
                        />
                      </td>
                      <td className="px-4 py-3 text-end font-mono text-xs font-semibold tabular-nums">
                        {ratePct}%
                      </td>
                    </tr>
                  );
                })}
                {attendanceStudents.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-xs text-slate-400">
                      {t.common.noData}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 6. CLASS ANNOUNCEMENTS */}
      {activeTab === 'announcements' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleCreateAnnouncement}
            className="lg:col-span-5 rounded-xl border border-sky-200 bg-white p-5 space-y-4 h-fit"
          >
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Bell className="h-4 w-4 text-sky-700" />
              <span>{t.wave2.newAnnouncement}</span>
            </h2>
            <input
              type="text"
              required
              value={annForm.title}
              onChange={(e) => setAnnForm((p) => ({ ...p, title: e.target.value }))}
              placeholder={t.wave2.announcementTitlePlaceholder}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-sky-600 focus:outline-none"
            />
            <textarea
              rows={4}
              required
              value={annForm.body}
              onChange={(e) => setAnnForm((p) => ({ ...p, body: e.target.value }))}
              placeholder={t.wave2.announcementBodyPlaceholder}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-sky-600 focus:outline-none"
            />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <select
                value={annForm.subjectId}
                onChange={(e) => setAnnForm((p) => ({ ...p, subjectId: e.target.value }))}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              >
                <option value="">{t.analytics.subject}: {t.common.all}</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <select
                value={annForm.stageId}
                onChange={(e) =>
                  setAnnForm((p) => ({ ...p, stageId: e.target.value, sectionId: '' }))
                }
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              >
                <option value="">{t.wave2.announcementScopeAll}</option>
                {stages.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name}
                  </option>
                ))}
              </select>
              <select
                value={annForm.sectionId}
                onChange={(e) => setAnnForm((p) => ({ ...p, sectionId: e.target.value }))}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              >
                <option value="">{t.admin.sectionLabel}: {t.common.all}</option>
                {sections
                  .filter((sc) => !annForm.stageId || sc.stageId === annForm.stageId)
                  .map((sc) => (
                    <option key={sc.id} value={sc.id}>
                      {sc.name}
                    </option>
                  ))}
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={annForm.pinned}
                onChange={(e) => setAnnForm((p) => ({ ...p, pinned: e.target.checked }))}
              />
              <Pin className="h-3.5 w-3.5 text-amber-600" />
              <span>{t.wave2.pinAnnouncement}</span>
            </label>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
            >
              {t.wave2.postAnnouncementBtn}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {announcements.map((a) => (
              <div
                key={a.id}
                className={`rounded-xl border p-4 space-y-2 ${
                  a.pinned ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      {a.pinned && <Pin className="h-3.5 w-3.5 text-amber-600 shrink-0" />}
                      <h3 className="text-sm font-bold text-slate-900">{a.title}</h3>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {a.authorName} ·{' '}
                      <span dir="ltr" className="font-mono">
                        {new Date(a.createdAt).toLocaleString()}
                      </span>
                      {a.subjectId ? ` · ${subjectMap.get(a.subjectId)?.name || ''}` : ''}
                      {a.stageId ? ` · ${stageMap.get(a.stageId)?.name || ''}` : ''}
                      {a.sectionId ? ` · ${sectionMap.get(a.sectionId)?.name || ''}` : ''}
                    </p>
                  </div>
                  {(a.authorId === currentUser.id || currentUser.role === 'admin') && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDeleteAnnouncement(a.id)}
                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                  {a.body}
                </p>
              </div>
            ))}
            {announcements.length === 0 && (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                {t.wave2.noAnnouncements}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: CREATE / EDIT QUESTION STUDIO */}
      {showCreateQuestion && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-2 sm:p-4">
          <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-slate-50 shadow-2xl">
            {/* Studio Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3.5">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white shadow-sm shrink-0">
                  <PenLine className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-slate-900 truncate">
                    {editingQuestionId ? t.wave2.editQuestion : t.teacher.newQuestion}
                  </h3>
                  <p className="text-[11px] font-medium text-slate-500 truncate">
                    {subjects.find((s) => s.id === qForm.subjectId)?.name || '—'} ·{' '}
                    {t.questionTypes[qForm.type]} · {qForm.points} {t.common.points}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Mobile Editor / Preview Switch */}
                <div className="inline-flex lg:hidden rounded-lg border border-slate-200 bg-slate-100 p-0.5">
                  <button
                    type="button"
                    onClick={() => setQEditorTab('edit')}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                      qEditorTab === 'edit'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    {t.enhancements.qStudioEditor}
                  </button>
                  <button
                    type="button"
                    onClick={() => setQEditorTab('preview')}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                      qEditorTab === 'preview'
                        ? 'bg-white text-blue-700 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    {t.enhancements.qStudioPreview}
                  </button>
                </div>

                {/* AI Translate Bar */}
                <div className="flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50/70 p-0.5">
                  <select
                    value={aiTranslateTarget}
                    onChange={(e) =>
                      setAiTranslateTarget(e.target.value as 'ckb' | 'kmr' | 'ar' | 'en')
                    }
                    className="rounded-md bg-transparent px-2 py-1 text-xs font-medium text-violet-900 focus:outline-none"
                  >
                    <option value="ckb">کوردی (سۆرانی)</option>
                    <option value="kmr">Kurdî (Kurmancî)</option>
                    <option value="ar">العربية</option>
                    <option value="en">English</option>
                  </select>
                  <button
                    type="button"
                    disabled={aiTranslateBusy || !qForm.stem.trim()}
                    onClick={handleTranslateQuestion}
                    className="inline-flex items-center gap-1 rounded-md bg-violet-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-40 whitespace-nowrap"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{aiTranslateBusy ? '...' : t.enhancements.aiTranslateBtn}</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setShowCreateQuestion(false);
                    resetQuestionForm();
                  }}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <form
              onSubmit={handleSaveQuestion}
              className="flex flex-1 min-h-0 flex-col overflow-hidden"
            >
              <div className="flex-1 overflow-y-auto p-4 sm:p-5">
                {aiEditorError && (
                  <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800 flex items-center justify-between gap-2">
                    <span>{aiEditorError}</span>
                    <button
                      type="button"
                      onClick={() => setAiEditorError(null)}
                      className="text-red-600 hover:text-red-800"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
                  {/* LEFT: AUTHORING STUDIO */}
                  <div
                    className={`lg:col-span-7 space-y-5 ${
                      qEditorTab === 'preview' ? 'hidden lg:block' : 'block'
                    }`}
                  >
                    {/* 1. Visual Question Type Picker */}
                    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {(
                          [
                            ['mcq_single', CircleDot],
                            ['mcq_multi', CheckSquare],
                            ['true_false', ToggleLeft],
                            ['fill_blank', TextCursorInput],
                            ['matching', GitCompare],
                            ['short_answer', PenLine],
                            ['long_essay', AlignLeft],
                          ] as Array<[QuestionType, React.ComponentType<{ className?: string }>]>
                        ).map(([qt, IconComp]) => {
                          const active = qForm.type === qt;
                          return (
                            <button
                              key={qt}
                              type="button"
                              onClick={() => setQForm((p) => ({ ...p, type: qt }))}
                              className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-start text-xs font-semibold transition ${
                                active
                                  ? 'border-blue-600 bg-blue-50 text-blue-900 shadow-xs ring-2 ring-blue-600/15'
                                  : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-white'
                              }`}
                            >
                              <IconComp
                                className={`h-4 w-4 shrink-0 ${
                                  active ? 'text-blue-700' : 'text-slate-400'
                                }`}
                              />
                              <span className="truncate">{t.questionTypes[qt]}</span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Subject / Segmented Difficulty / Points */}
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 pt-1 border-t border-slate-100">
                        <div className="sm:col-span-5">
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                            {t.admin.subjects}
                          </label>
                          <select
                            value={qForm.subjectId}
                            onChange={(e) =>
                              setQForm((p) => ({ ...p, subjectId: e.target.value }))
                            }
                            className="w-full rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-600 focus:bg-white focus:outline-none"
                          >
                            {subjects.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="sm:col-span-5">
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                            {t.difficulty.easy} / {t.difficulty.medium} / {t.difficulty.hard}
                          </label>
                          <div className="grid grid-cols-3 gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-1">
                            {(
                              [
                                [
                                  'easy',
                                  'bg-emerald-600 text-white shadow-xs',
                                  'text-emerald-800 hover:bg-emerald-50',
                                ],
                                [
                                  'medium',
                                  'bg-amber-500 text-white shadow-xs',
                                  'text-amber-800 hover:bg-amber-50',
                                ],
                                [
                                  'hard',
                                  'bg-rose-600 text-white shadow-xs',
                                  'text-rose-800 hover:bg-rose-50',
                                ],
                              ] as const
                            ).map(([level, activeCls, idleCls]) => (
                              <button
                                key={level}
                                type="button"
                                onClick={() => setQForm((p) => ({ ...p, difficulty: level }))}
                                className={`rounded-lg py-1.5 text-[11px] font-bold transition ${
                                  qForm.difficulty === level ? activeCls : idleCls
                                }`}
                              >
                                {t.difficulty[level]}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                            {t.common.points}
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={qForm.points}
                            onChange={(e) =>
                              setQForm((p) => ({ ...p, points: Number(e.target.value) }))
                            }
                            className="w-full rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2 text-center text-xs font-bold text-slate-900 tabular-nums focus:border-blue-600 focus:bg-white focus:outline-none"
                          />
                        </div>
                      </div>
                    </div>

                    {/* 2. Question Stem Composer with Rich Formatting & Math Toolbar */}
                    <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-3.5 py-2.5">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700">
                          <Sigma className="h-3.5 w-3.5 text-blue-600" />
                          {t.teacher.questionStem}
                        </span>
                        <div className="flex flex-wrap items-center gap-1">
                          {(
                            [
                              {
                                label: 'Bold',
                                icon: Bold,
                                apply: (el: HTMLTextAreaElement | null) => {
                                  const start = el?.selectionStart ?? qForm.stem.length;
                                  const end = el?.selectionEnd ?? qForm.stem.length;
                                  const selected = qForm.stem.slice(start, end) || 'text';
                                  const next =
                                    qForm.stem.slice(0, start) +
                                    `**${selected}**` +
                                    qForm.stem.slice(end);
                                  setQForm((p) => ({ ...p, stem: next }));
                                },
                              },
                              {
                                label: 'Italic',
                                icon: Italic,
                                apply: (el: HTMLTextAreaElement | null) => {
                                  const start = el?.selectionStart ?? qForm.stem.length;
                                  const end = el?.selectionEnd ?? qForm.stem.length;
                                  const selected = qForm.stem.slice(start, end) || 'text';
                                  const next =
                                    qForm.stem.slice(0, start) +
                                    `*${selected}*` +
                                    qForm.stem.slice(end);
                                  setQForm((p) => ({ ...p, stem: next }));
                                },
                              },
                              {
                                label: 'Code',
                                icon: Code,
                                apply: (el: HTMLTextAreaElement | null) => {
                                  const start = el?.selectionStart ?? qForm.stem.length;
                                  const end = el?.selectionEnd ?? qForm.stem.length;
                                  const selected = qForm.stem.slice(start, end) || 'code';
                                  const next =
                                    qForm.stem.slice(0, start) +
                                    `\`${selected}\`` +
                                    qForm.stem.slice(end);
                                  setQForm((p) => ({ ...p, stem: next }));
                                },
                              },
                              {
                                label: 'List',
                                icon: List,
                                apply: () => {
                                  setQForm((p) => ({
                                    ...p,
                                    stem: `${p.stem}${p.stem && !p.stem.endsWith('\n') ? '\n' : ''}• `,
                                  }));
                                },
                              },
                            ] as const
                          ).map(({ label, icon: IconComp, apply }) => (
                            <button
                              key={label}
                              type="button"
                              title={label}
                              onClick={() => apply(qStemTextareaRef.current)}
                              className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                            >
                              <IconComp className="h-3.5 w-3.5" />
                            </button>
                          ))}
                          <span className="mx-1 h-4 w-px bg-slate-200" />
                          {LATEX_SNIPPETS.map((sn) => (
                            <button
                              key={sn.label}
                              type="button"
                              onClick={() =>
                                setQForm((p) => ({ ...p, stem: p.stem + sn.code }))
                              }
                              className="rounded-lg border border-indigo-200/80 bg-indigo-50/70 px-2 py-1 font-mono text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100"
                            >
                              {sn.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <textarea
                        ref={qStemTextareaRef}
                        required
                        rows={4}
                        value={qForm.stem}
                        onChange={(e) => setQForm((p) => ({ ...p, stem: e.target.value }))}
                        placeholder={t.teacher.questionStem}
                        className="w-full resize-y bg-white p-4 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none"
                      />
                    </div>

                    {/* 3. Dynamic Answer Builder */}
                    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
                      {(qForm.type === 'mcq_single' || qForm.type === 'mcq_multi') && (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-medium text-slate-500">
                              {t.enhancements.qStudioCorrectHint}
                            </p>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={aiDistractorsBusy}
                                onClick={handleGenerateDistractors}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1.5 text-xs font-semibold text-violet-800 hover:bg-violet-100 disabled:opacity-50"
                              >
                                <Sparkles className="h-3.5 w-3.5" />
                                <span>
                                  {aiDistractorsBusy ? '...' : t.enhancements.aiDistractorsBtn}
                                </span>
                              </button>
                              {qForm.options.length < 6 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setQForm((p) => ({
                                      ...p,
                                      options: [
                                        ...p.options,
                                        { id: `opt-${Date.now()}`, text: '' },
                                      ],
                                    }))
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                  <span>{t.enhancements.qStudioAddOption}</span>
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="space-y-2.5">
                            {qForm.options.map((opt, idx) => {
                              const checked = qForm.correctOptionIds.includes(opt.id);
                              const letter = String.fromCharCode(65 + idx);
                              return (
                                <div
                                  key={opt.id}
                                  className={`group flex items-center gap-2.5 rounded-xl border p-2 transition ${
                                    checked
                                      ? 'border-emerald-400 bg-emerald-50/70 ring-2 ring-emerald-500/15'
                                      : 'border-slate-200 bg-slate-50/40 hover:border-slate-300 hover:bg-white'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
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
                                    title={t.enhancements.qStudioCorrectHint}
                                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border text-xs font-bold transition ${
                                      checked
                                        ? 'border-emerald-600 bg-emerald-600 text-white shadow-xs'
                                        : 'border-slate-200 bg-white text-slate-600 hover:border-emerald-400 hover:text-emerald-700'
                                    }`}
                                  >
                                    {checked ? <Check className="h-4 w-4" /> : letter}
                                  </button>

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
                                    placeholder={`${letter} — ...`}
                                    className="min-w-0 flex-1 bg-transparent px-2 py-1.5 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
                                  />

                                  {qForm.options.length > 2 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setQForm((p) => ({
                                          ...p,
                                          options: p.options.filter((o) => o.id !== opt.id),
                                          correctOptionIds: p.correctOptionIds.filter(
                                            (id) => id !== opt.id
                                          ),
                                        }))
                                      }
                                      className="rounded-lg p-1.5 text-slate-300 hover:bg-red-50 hover:text-red-600 transition"
                                    >
                                      <Trash2 className="h-4 w-4" />
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </>
                      )}

                      {qForm.type === 'true_false' && (
                        <div className="grid grid-cols-2 gap-3">
                          <button
                            type="button"
                            onClick={() => setQForm((p) => ({ ...p, correctBoolean: true }))}
                            className={`flex items-center justify-center gap-2 rounded-2xl border-2 px-4 py-4 text-sm font-bold transition ${
                              qForm.correctBoolean === true
                                ? 'border-emerald-600 bg-emerald-50 text-emerald-900 shadow-xs'
                                : 'border-slate-200 bg-slate-50/50 text-slate-600 hover:border-emerald-200'
                            }`}
                          >
                            <CheckCircle2
                              className={`h-5 w-5 ${
                                qForm.correctBoolean === true
                                  ? 'text-emerald-600'
                                  : 'text-slate-400'
                              }`}
                            />
                            <span>True / ڕاست</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setQForm((p) => ({ ...p, correctBoolean: false }))}
                            className={`flex items-center justify-center gap-2 rounded-2xl border-2 px-4 py-4 text-sm font-bold transition ${
                              qForm.correctBoolean === false
                                ? 'border-rose-600 bg-rose-50 text-rose-900 shadow-xs'
                                : 'border-slate-200 bg-slate-50/50 text-slate-600 hover:border-rose-200'
                            }`}
                          >
                            <XCircle
                              className={`h-5 w-5 ${
                                qForm.correctBoolean === false
                                  ? 'text-rose-600'
                                  : 'text-slate-400'
                              }`}
                            />
                            <span>False / هەڵە</span>
                          </button>
                        </div>
                      )}

                      {qForm.type === 'fill_blank' && (
                        <div className="space-y-2">
                          <input
                            type="text"
                            value={qForm.acceptedAnswersRaw}
                            onChange={(e) =>
                              setQForm((p) => ({ ...p, acceptedAnswersRaw: e.target.value }))
                            }
                            placeholder="Accepted answers separated by comma (e.g. 1, ١, one)"
                            className="w-full rounded-xl border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 text-sm focus:border-blue-600 focus:bg-white focus:outline-none"
                          />
                          {qForm.acceptedAnswersRaw.trim() && (
                            <div className="flex flex-wrap gap-1.5">
                              {qForm.acceptedAnswersRaw
                                .split(',')
                                .map((s) => s.trim())
                                .filter(Boolean)
                                .map((ans, i) => (
                                  <span
                                    key={`${ans}-${i}`}
                                    className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800"
                                  >
                                    <Check className="h-3 w-3" />
                                    {ans}
                                  </span>
                                ))}
                            </div>
                          )}
                        </div>
                      )}

                      {qForm.type === 'matching' && (
                        <div className="space-y-2.5">
                          {qForm.matchingPairs.map((pair, idx) => (
                            <div
                              key={pair.id}
                              className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-2"
                            >
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-200 text-xs font-bold text-slate-700">
                                {idx + 1}
                              </span>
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
                                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                              />
                              <GitCompare className="h-4 w-4 shrink-0 text-slate-400" />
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
                                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                              />
                              {qForm.matchingPairs.length > 2 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setQForm((p) => ({
                                      ...p,
                                      matchingPairs: p.matchingPairs.filter(
                                        (m) => m.id !== pair.id
                                      ),
                                    }))
                                  }
                                  className="rounded-lg p-1 text-slate-300 hover:bg-red-50 hover:text-red-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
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
                            className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>{t.common.create}</span>
                          </button>
                        </div>
                      )}

                      {(qForm.type === 'short_answer' || qForm.type === 'long_essay') && (
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-700">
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
                              className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              <span>{t.teacher.addCriterion}</span>
                            </button>
                          </div>
                          {qForm.rubric.map((r, idx) => (
                            <div
                              key={r.id}
                              className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-2"
                            >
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
                                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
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
                                className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-center text-xs font-bold tabular-nums focus:border-blue-600 focus:outline-none"
                              />
                              {qForm.rubric.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setQForm((p) => ({
                                      ...p,
                                      rubric: p.rubric.filter((c) => c.id !== r.id),
                                    }))
                                  }
                                  className="rounded-lg p-1 text-slate-300 hover:bg-red-50 hover:text-red-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* 4. Optional Passage, Image & Tags */}
                    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-4">
                      <div className="rounded-xl border border-blue-200/80 bg-blue-50/40 p-3 space-y-2">
                        <div className="flex items-center gap-2 text-xs font-bold text-blue-950">
                          <BookOpen className="h-3.5 w-3.5 text-blue-700" />
                          <span>{t.enhancements.passageBodyLabel}</span>
                        </div>
                        <input
                          type="text"
                          value={qForm.passageTitle}
                          onChange={(e) =>
                            setQForm((p) => ({ ...p, passageTitle: e.target.value }))
                          }
                          placeholder={t.enhancements.passageTitleLabel}
                          className="w-full rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                        />
                        <textarea
                          rows={2}
                          value={qForm.passage}
                          onChange={(e) => setQForm((p) => ({ ...p, passage: e.target.value }))}
                          placeholder={t.enhancements.passagePlaceholder}
                          className="w-full rounded-lg border border-blue-200 bg-white p-2.5 text-xs focus:border-blue-600 focus:outline-none"
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                            <ImageIcon className="h-3.5 w-3.5 text-slate-400" />
                            <span>{t.teacher.imageAttachment}</span>
                          </label>
                          <div className="flex items-center gap-2">
                            <select
                              value={qForm.imageUrl}
                              onChange={(e) =>
                                setQForm((p) => ({ ...p, imageUrl: e.target.value }))
                              }
                              className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50/60 px-2.5 py-2 text-xs focus:border-blue-600 focus:bg-white focus:outline-none"
                            >
                              <option value="">—</option>
                              {BUILTIN_DIAGRAMS.map((d) => (
                                <option key={d.url} value={d.url}>
                                  {d.label}
                                </option>
                              ))}
                            </select>
                            <label className="cursor-pointer rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap">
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

                        <div className="space-y-1.5">
                          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                            <Tag className="h-3.5 w-3.5 text-slate-400" />
                            <span>{t.enhancements.questionTagsLabel}</span>
                          </label>
                          <input
                            type="text"
                            value={qForm.tagsRaw}
                            onChange={(e) => setQForm((p) => ({ ...p, tagsRaw: e.target.value }))}
                            placeholder={t.enhancements.questionTagsPlaceholder}
                            className="w-full rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2 text-xs focus:border-blue-600 focus:bg-white focus:outline-none"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* RIGHT: LIVE STUDENT PREVIEW PANE */}
                  <div
                    className={`lg:col-span-5 lg:sticky lg:top-0 ${
                      qEditorTab === 'edit' ? 'hidden lg:block' : 'block'
                    }`}
                  >
                    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
                      <div className="flex items-center justify-between border-b border-slate-200 bg-gradient-to-r from-slate-900 to-slate-800 px-4 py-3 text-white">
                        <div className="flex items-center gap-2 text-xs font-bold">
                          <Eye className="h-4 w-4 text-sky-400" />
                          <span>{t.enhancements.qStudioPreview}</span>
                        </div>
                        <span className="rounded-md bg-white/15 px-2 py-0.5 text-[10px] font-bold tabular-nums">
                          {qForm.points} {t.common.points}
                        </span>
                      </div>

                      <div className="p-5 space-y-4">
                        {/* Meta row */}
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                          <span className="rounded-md bg-blue-50 px-2 py-0.5 text-blue-800 border border-blue-200/70">
                            {subjects.find((s) => s.id === qForm.subjectId)?.name || '—'}
                          </span>
                          <span
                            className={`rounded-md px-2 py-0.5 border ${
                              qForm.difficulty === 'easy'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : qForm.difficulty === 'hard'
                                  ? 'bg-rose-50 text-rose-800 border-rose-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {t.difficulty[qForm.difficulty]}
                          </span>
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-600">
                            {t.questionTypes[qForm.type]}
                          </span>
                        </div>

                        {/* Reading Passage Preview */}
                        {qForm.passage.trim() && (
                          <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 space-y-1">
                            {qForm.passageTitle.trim() && (
                              <p className="text-xs font-bold text-blue-950">
                                {qForm.passageTitle}
                              </p>
                            )}
                            <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                              {qForm.passage}
                            </p>
                          </div>
                        )}

                        {/* Stem Preview */}
                        <div className="text-sm font-medium leading-relaxed text-slate-900 min-h-[48px]">
                          {qForm.stem.trim() ? (
                            <RichTextMath text={qForm.stem} />
                          ) : (
                            <span className="text-slate-400 italic">
                              {t.teacher.questionStem}...
                            </span>
                          )}
                        </div>

                        {/* Diagram Preview */}
                        {qForm.imageUrl && (
                          <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50 p-2">
                            <DiagramImage src={qForm.imageUrl} alt="Preview" className="max-h-48 mx-auto rounded-lg object-contain" />
                          </div>
                        )}

                        {/* Dynamic Answer Preview */}
                        {(qForm.type === 'mcq_single' || qForm.type === 'mcq_multi') && (
                          <div className="space-y-2">
                            {qForm.options.map((opt, idx) => {
                              const isCorrect = qForm.correctOptionIds.includes(opt.id);
                              const letter = String.fromCharCode(65 + idx);
                              return (
                                <div
                                  key={opt.id}
                                  className={`flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-xs ${
                                    isCorrect
                                      ? 'border-emerald-400 bg-emerald-50/80 text-emerald-950 font-semibold'
                                      : 'border-slate-200 bg-white text-slate-700'
                                  }`}
                                >
                                  <span
                                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[11px] font-bold ${
                                      isCorrect
                                        ? 'bg-emerald-600 text-white'
                                        : 'bg-slate-100 text-slate-600'
                                    }`}
                                  >
                                    {isCorrect ? <Check className="h-3.5 w-3.5" /> : letter}
                                  </span>
                                  <span className="flex-1">
                                    {opt.text.trim() ? (
                                      <RichTextMath text={opt.text} />
                                    ) : (
                                      <span className="text-slate-400">...</span>
                                    )}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {qForm.type === 'true_false' && (
                          <div className="grid grid-cols-2 gap-2.5 text-xs font-semibold">
                            <div
                              className={`rounded-xl border px-3 py-2.5 text-center ${
                                qForm.correctBoolean === true
                                  ? 'border-emerald-400 bg-emerald-50 text-emerald-900'
                                  : 'border-slate-200 text-slate-500'
                              }`}
                            >
                              True / ڕاست
                            </div>
                            <div
                              className={`rounded-xl border px-3 py-2.5 text-center ${
                                qForm.correctBoolean === false
                                  ? 'border-rose-400 bg-rose-50 text-rose-900'
                                  : 'border-slate-200 text-slate-500'
                              }`}
                            >
                              False / هەڵە
                            </div>
                          </div>
                        )}

                        {qForm.type === 'fill_blank' && (
                          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-400">
                            ____________________
                          </div>
                        )}

                        {qForm.type === 'matching' && (
                          <div className="space-y-1.5">
                            {qForm.matchingPairs.map((pair, idx) => (
                              <div
                                key={pair.id}
                                className="grid grid-cols-2 gap-2 text-xs"
                              >
                                <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-slate-700">
                                  {idx + 1}. {pair.left || '...'}
                                </div>
                                <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 px-2.5 py-1.5 text-indigo-900">
                                  {pair.right || '...'}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {(qForm.type === 'short_answer' || qForm.type === 'long_essay') && (
                          <div className="space-y-2">
                            <div
                              className={`rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-400 ${
                                qForm.type === 'long_essay' ? 'h-24' : 'h-12'
                              }`}
                            >
                              ...
                            </div>
                            {qForm.rubric.length > 0 && (
                              <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-2.5 space-y-1">
                                <p className="text-[10px] font-bold text-amber-900">
                                  {t.teacher.rubricTitle}
                                </p>
                                {qForm.rubric.map((r) => (
                                  <div
                                    key={r.id}
                                    className="flex items-center justify-between text-[11px] text-amber-950"
                                  >
                                    <span>{r.title || '—'}</span>
                                    <span className="font-mono font-bold">{r.maxPoints}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Sticky Studio Footer */}
              <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 bg-white px-5 py-3.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateQuestion(false);
                    resetQuestionForm();
                  }}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-700 to-indigo-700 px-5 py-2 text-xs font-bold text-white shadow-sm hover:from-blue-800 hover:to-indigo-800 disabled:opacity-50"
                >
                  <Check className="h-4 w-4" />
                  <span>{editingQuestionId ? t.wave2.updateQuestion : t.common.save}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: CREATE / EDIT EXAM */}
      {showCreateExam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h3 className="text-base font-semibold text-slate-900">
                {editingExamId ? `${t.wave2.editExam} — ${examForm.title}` : t.teacher.newExam}
              </h3>
              <button
                onClick={() => {
                  setShowCreateExam(false);
                  setEditingExamId(null);
                }}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveExam} className="overflow-y-auto p-6 space-y-4">
              {!editingExamId && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <span className="text-[11px] font-semibold text-slate-600">
                    {t.enhancements.examTemplateLabel}:
                  </span>
                  {(
                    [
                      ['midterm', t.enhancements.templateMidterm],
                      ['quiz', t.enhancements.templateQuickQuiz],
                      ['final', t.enhancements.templateFinal],
                      ['practice', t.enhancements.templatePractice],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => applyExamTemplate(key)}
                      className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              {liveExamConflicts.length > 0 && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
                  <div className="flex items-center gap-1.5 font-bold">
                    <CalendarClock className="h-4 w-4 text-amber-700 shrink-0" />
                    <span>{t.enhancements.examScheduleConflictTitle}</span>
                  </div>
                  <p className="text-amber-900">{t.enhancements.examScheduleConflictDesc}</p>
                  <ul className="list-disc ps-5 font-semibold">
                    {liveExamConflicts.map((c) => (
                      <li key={c.id}>
                        {c.title} ({new Date(c.availableFrom).toLocaleString()} –{' '}
                        {new Date(c.availableUntil).toLocaleString()})
                      </li>
                    ))}
                  </ul>
                </div>
              )}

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
                    const subj = subjectMap.get(nextSubjectId);
                    const nextDeptId = subj?.departmentId || examForm.departmentId;
                    const nextStageId =
                      subj?.stageId ||
                      stages.find((st) => st.departmentId === nextDeptId)?.id ||
                      '';
                    setExamForm((p) => ({
                      ...p,
                      subjectId: nextSubjectId,
                      departmentId: nextDeptId,
                      targetStageId: nextStageId,
                      targetSectionIds: [],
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
                  onChange={(e) => {
                    const nextDeptId = e.target.value;
                    const firstStageId =
                      stages.find((st) => st.departmentId === nextDeptId)?.id || '';
                    setExamForm((p) => ({
                      ...p,
                      departmentId: nextDeptId,
                      targetStageId: firstStageId,
                      targetSectionIds: [],
                    }));
                  }}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Target Stage & Multi-Section Audience Selector */}
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-indigo-950">
                    {t.teacher.targetAudienceTitle}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-medium text-indigo-900 mb-1">
                      {t.teacher.targetStageLabel}
                    </label>
                    <select
                      value={examForm.targetStageId}
                      onChange={(e) =>
                        setExamForm((p) => ({
                          ...p,
                          targetStageId: e.target.value,
                          targetSectionIds: [],
                        }))
                      }
                      className="w-full rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs text-slate-900"
                    >
                      <option value="">{t.admin.optionalAllStages}</option>
                      {availableStagesForExamDept.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col justify-end gap-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() =>
                          setExamForm((p) => ({
                            ...p,
                            targetWholeStage: true,
                            targetSectionIds: [],
                          }))
                        }
                        className={`rounded-lg px-3 py-2 font-medium transition-colors whitespace-nowrap ${
                          examForm.targetWholeStage
                            ? 'bg-indigo-600 text-white'
                            : 'border border-indigo-200 bg-white text-indigo-900 hover:bg-indigo-50'
                        }`}
                      >
                        {t.teacher.targetWholeStage}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setExamForm((p) => ({
                            ...p,
                            targetWholeStage: false,
                          }))
                        }
                        className={`rounded-lg px-3 py-2 font-medium transition-colors whitespace-nowrap ${
                          !examForm.targetWholeStage
                            ? 'bg-emerald-600 text-white'
                            : 'border border-indigo-200 bg-white text-indigo-900 hover:bg-indigo-50'
                        }`}
                      >
                        {t.teacher.targetSpecificSections}
                      </button>
                    </div>
                  </div>
                </div>

                {!examForm.targetWholeStage && (
                  <div className="space-y-2 rounded-lg border border-emerald-200 bg-white p-3">
                    <p className="text-[11px] font-medium text-emerald-900">
                      {t.teacher.selectSectionsHint}
                    </p>
                    {availableSectionsForExamStage.length > 0 ? (
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {availableSectionsForExamStage.map((sc) => {
                          const checked = examForm.targetSectionIds.includes(sc.id);
                          const stName = stageMap.get(sc.stageId)?.name;
                          return (
                            <label
                              key={sc.id}
                              className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer transition-colors ${
                                checked
                                  ? 'border-emerald-300 bg-emerald-50 font-semibold text-emerald-900'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setExamForm((p) => ({
                                    ...p,
                                    targetSectionIds: checked
                                      ? p.targetSectionIds.filter((id) => id !== sc.id)
                                      : [...p.targetSectionIds, sc.id],
                                  }))
                                }
                              />
                              <span className="truncate">
                                {sc.name}
                                {!examForm.targetStageId && stName ? ` (${stName})` : ''}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">{t.common.noData}</p>
                    )}
                  </div>
                )}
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
                <label className="flex items-center gap-2 font-medium text-violet-900">
                  <input
                    type="checkbox"
                    checked={examForm.requireFullscreen}
                    onChange={(e) =>
                      setExamForm((p) => ({ ...p, requireFullscreen: e.target.checked }))
                    }
                  />
                  <span>{t.enhancements.requireFullscreenLabel}</span>
                </label>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {t.enhancements.examPinLabel}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  maxLength={12}
                  value={examForm.accessPin}
                  onChange={(e) => setExamForm((p) => ({ ...p, accessPin: e.target.value }))}
                  placeholder={t.enhancements.examPinPlaceholder}
                  className="w-full sm:w-64 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-mono"
                />
              </div>

              {editingExamId && (
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {t.common.status}
                  </label>
                  <select
                    value={examForm.status}
                    onChange={(e) =>
                      setExamForm((p) => ({ ...p, status: e.target.value as Exam['status'] }))
                    }
                    className="w-full sm:w-56 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                  >
                    <option value="published">{t.common.published}</option>
                    <option value="draft">{t.common.draft}</option>
                    <option value="archived">{t.common.archived}</option>
                  </select>
                </div>
              )}

              {/* Selection Mode */}
              <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium">
                  <div className="flex items-center gap-2">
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
                  <label className="inline-flex items-center gap-1.5 text-xs text-indigo-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={examIncludeSharedBank}
                      onChange={(e) => setExamIncludeSharedBank(e.target.checked)}
                    />
                    <span>{t.wave2.sharedDeptBank}</span>
                  </label>
                </div>

                {examForm.selectionMode === 'fixed' ? (
                  <div className="max-h-40 overflow-y-auto divide-y divide-slate-100">
                    {questions
                      .filter((q) => {
                        if (examIncludeSharedBank) return true;
                        return !examForm.subjectId || q.subjectId === examForm.subjectId;
                      })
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
                  <div className="space-y-3 pt-1">
                    <div className="grid grid-cols-3 gap-3">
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

                    {availableTagsForExamSubject.length > 0 && (
                      <div className="space-y-1.5 rounded-lg border border-sky-200 bg-sky-50/50 p-2.5">
                        <div className="text-[11px] font-semibold text-sky-950">
                          {t.wave2.blueprintTagsLabel}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {t.wave2.blueprintTagsHint}
                        </div>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {availableTagsForExamSubject.map((tag) => {
                            const selected = examForm.blueprintTags.includes(tag);
                            return (
                              <button
                                key={tag}
                                type="button"
                                onClick={() =>
                                  setExamForm((p) => ({
                                    ...p,
                                    blueprintTags: selected
                                      ? p.blueprintTags.filter((x) => x !== tag)
                                      : [...p.blueprintTags, tag],
                                  }))
                                }
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                                  selected
                                    ? 'border-sky-600 bg-sky-600 text-white'
                                    : 'border-sky-200 bg-white text-sky-900 hover:bg-sky-50'
                                }`}
                              >
                                <Tag className="h-3 w-3" />
                                <span>{tag}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateExam(false);
                    setEditingExamId(null);
                  }}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
                >
                  {editingExamId ? t.common.save : t.common.create}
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
                          <div className="sm:col-span-3 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <label className="text-xs font-medium text-slate-600">
                                {t.teacher.teacherFeedback}
                              </label>
                              <button
                                type="button"
                                disabled={
                                  aiGradingBusyKey === `single-${gradingSubmission.id}-${qId}` ||
                                  !(ans?.textAnswer || '').trim()
                                }
                                onClick={() =>
                                  handleAiSuggestManualGrade(
                                    `single-${gradingSubmission.id}-${qId}`,
                                    q,
                                    ans?.textAnswer || '',
                                    (sScore, sFeed) =>
                                      setDraftManualGrades((prev) => ({
                                        ...prev,
                                        [qId]: {
                                          ...currentGrade,
                                          score: sScore,
                                          feedback: sFeed,
                                          gradedBy: currentUser.id,
                                          gradedAt: new Date().toISOString(),
                                        },
                                      }))
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-800 hover:bg-violet-100 disabled:opacity-40"
                              >
                                <Wand2 className="h-3 w-3" />
                                <span>
                                  {aiGradingBusyKey === `single-${gradingSubmission.id}-${qId}`
                                    ? t.enhancements.aiSuggesting
                                    : t.enhancements.aiSuggestGradeBtn}
                                </span>
                              </button>
                            </div>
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
                              className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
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

      {/* MODAL: GRADEBOOK PDF & PRINT LAYOUT EXPORT */}
      {showGradebookPdfModal && (
        <GradebookPdfExportModal
          t={t}
          dir={dir}
          currentUser={currentUser}
          printSettings={printSettings}
          onPrintSettingsChange={onPrintSettingsChange}
          institutionSettings={institutionSettings}
          subjects={subjects}
          exams={exams}
          users={users}
          submissions={submissions}
          initialExamFilter={gradingExamFilter}
          onClose={() => setShowGradebookPdfModal(false)}
        />
      )}

      {/* MODAL: BULK IMPORT QUESTIONS FROM EXCEL / WORD / CSV */}
      {showBulkQuestionsModal && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {t.enhancements.bulkImportQuestions}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t.enhancements.bulkQuestionsHint}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBulkQuestionsModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitBulkQuestions} className="overflow-y-auto p-6 space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t.analytics.subject}
                  </label>
                  <select
                    value={bulkQSubjectId}
                    onChange={(e) => setBulkQSubjectId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                  >
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-end gap-2">
                  <button
                    type="button"
                    onClick={downloadQuestionsTemplateExcel}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{t.admin.downloadExcelTemplate}</span>
                  </button>
                  <button
                    type="button"
                    onClick={downloadQuestionsTemplateWord}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-800 hover:bg-blue-100"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{t.admin.downloadWordTemplate}</span>
                  </button>
                </div>
              </div>

              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-sky-200 bg-sky-50/40 p-6 text-center hover:border-sky-400">
                <Upload className="h-6 w-6 text-sky-700 mb-2" />
                <span className="text-xs font-semibold text-slate-800">
                  {bulkQFileName || t.admin.bulkFilePrompt}
                </span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv,.docx,.doc"
                  onChange={handleBulkQuestionsFileChange}
                  className="hidden"
                />
              </label>

              {bulkQRows.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-slate-700 tabular-nums">
                    {bulkQRows.length} · {t.admin.bulkFilePrompt}
                  </p>
                  <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200">
                    <table className="w-full text-start text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-3 py-2 text-start">#</th>
                          <th className="px-3 py-2 text-start">{t.teacher.questionStem}</th>
                          <th className="px-3 py-2 text-start">{t.common.status}</th>
                          <th className="px-3 py-2 text-end">{t.common.points}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {bulkQRows.map((row, idx) => (
                          <tr key={idx}>
                            <td className="px-3 py-2 font-mono text-slate-500">{idx + 1}</td>
                            <td className="px-3 py-2 text-slate-900 max-w-md truncate">
                              {row.stem}
                            </td>
                            <td className="px-3 py-2 text-slate-600">
                              {t.questionTypes[row.type]} · {t.difficulty[row.difficulty]}
                            </td>
                            <td className="px-3 py-2 text-end font-mono tabular-nums">
                              {row.points}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setShowBulkQuestionsModal(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy || bulkQRows.length === 0}
                  className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {t.common.save} ({bulkQRows.length})
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: PAPER EXAM BOOKLET & OMR / ANSWER KEY GENERATOR */}
      {paperPrintExam && (
        <PaperExamPrintModal
          t={t}
          dir={dir}
          exam={paperPrintExam}
          subject={subjectMap.get(paperPrintExam.subjectId)}
          questions={questions}
          printSettings={printSettings}
          institutionSettings={institutionSettings}
          onPrintSettingsChange={onPrintSettingsChange}
          onClose={() => setPaperPrintExam(null)}
        />
      )}

      {/* MODAL: PAPER EXAM / OMR BULK SCORE ENTRY */}
      {paperScoreExam && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {t.wave2.paperScoresTitle} — {paperScoreExam.title}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{t.wave2.paperScoresDesc}</p>
              </div>
              <button
                type="button"
                onClick={() => setPaperScoreExam(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSavePaperScores} className="flex flex-col overflow-hidden">
              <div className="overflow-y-auto p-6 space-y-4">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {t.wave2.paperMaxScore}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      value={paperMaxScore}
                      onChange={(e) => setPaperMaxScore(Number(e.target.value))}
                      className="w-36 rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs tabular-nums"
                    />
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100">
                    <Upload className="h-4 w-4" />
                    <span>{t.wave2.paperUploadHint}</span>
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv,.docx,.doc,.txt"
                      onChange={handlePaperScoreFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>

                <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200">
                  <table className="w-full text-start text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-2 text-start">{t.roles.student}</th>
                        <th className="px-3 py-2 text-start">{t.gradebookExport.colStudentCode}</th>
                        <th className="px-3 py-2 text-end">{t.wave2.paperScoreInput}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {studentsList
                        .filter(
                          (u) =>
                            !paperScoreExam.departmentId ||
                            !u.departmentId ||
                            u.departmentId === paperScoreExam.departmentId
                        )
                        .map((stu) => (
                          <tr key={stu.id} className="hover:bg-slate-50/70">
                            <td className="px-3 py-2 font-medium text-slate-900">{stu.fullName}</td>
                            <td className="px-3 py-2 font-mono text-slate-500" dir="ltr">
                              {stu.studentCode || `@${stu.username}`}
                            </td>
                            <td className="px-3 py-2 text-end">
                              <input
                                type="number"
                                step="0.5"
                                min={0}
                                max={paperMaxScore}
                                value={paperDraftScores[stu.id] ?? ''}
                                onChange={(e) =>
                                  setPaperDraftScores((p) => ({ ...p, [stu.id]: e.target.value }))
                                }
                                placeholder="—"
                                className="w-24 rounded border border-slate-200 px-2 py-1 text-end font-mono tabular-nums"
                              />
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
                <button
                  type="button"
                  onClick={() => setPaperScoreExam(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {t.wave2.paperSaveBtn}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: AI QUESTION DRAFTING & FULL EXAM BLUEPRINT */}
      {showAiDraftModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-violet-700" />
                <h3 className="text-base font-semibold text-slate-900">
                  {t.enhancements.aiDraftTitle}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAiDraftModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="overflow-y-auto p-6 space-y-5">
              {/* Mode Toggle */}
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setAiDraftForm((p) => ({ ...p, mode: 'draft', count: 4 }));
                    setAiBlueprintMeta(null);
                  }}
                  className={`rounded-md px-3 py-1.5 transition-colors ${
                    aiDraftForm.mode === 'draft'
                      ? 'bg-violet-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.enhancements.aiModeDraft}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAiDraftForm((p) => ({ ...p, mode: 'blueprint', count: 6 }));
                  }}
                  className={`rounded-md px-3 py-1.5 transition-colors ${
                    aiDraftForm.mode === 'blueprint'
                      ? 'bg-violet-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.enhancements.aiModeBlueprint}
                </button>
              </div>

              <form onSubmit={handleGenerateAiDrafts} className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <select
                    value={aiDraftForm.subjectId}
                    onChange={(e) =>
                      setAiDraftForm((p) => ({ ...p, subjectId: e.target.value }))
                    }
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  {aiDraftForm.mode === 'draft' ? (
                    <>
                      <select
                        value={aiDraftForm.questionType}
                        onChange={(e) =>
                          setAiDraftForm((p) => ({
                            ...p,
                            questionType: e.target.value as QuestionType,
                          }))
                        }
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                      >
                        <option value="mcq_single">{t.questionTypes.mcq_single}</option>
                        <option value="mcq_multi">{t.questionTypes.mcq_multi}</option>
                        <option value="true_false">{t.questionTypes.true_false}</option>
                        <option value="fill_blank">{t.questionTypes.fill_blank}</option>
                        <option value="matching">{t.questionTypes.matching}</option>
                        <option value="short_answer">{t.questionTypes.short_answer}</option>
                        <option value="long_essay">{t.questionTypes.long_essay}</option>
                      </select>
                      <select
                        value={aiDraftForm.difficulty}
                        onChange={(e) =>
                          setAiDraftForm((p) => ({
                            ...p,
                            difficulty: e.target.value as DifficultyLevel,
                          }))
                        }
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                      >
                        <option value="easy">{t.difficulty.easy}</option>
                        <option value="medium">{t.difficulty.medium}</option>
                        <option value="hard">{t.difficulty.hard}</option>
                      </select>
                    </>
                  ) : (
                    <>
                      <input
                        type="number"
                        min={10}
                        max={200}
                        value={aiDraftForm.totalMarks}
                        onChange={(e) =>
                          setAiDraftForm((p) => ({ ...p, totalMarks: Number(e.target.value) }))
                        }
                        placeholder={t.enhancements.aiBlueprintTotalMarks}
                        aria-label={t.enhancements.aiBlueprintTotalMarks}
                        className="rounded-lg border border-slate-200 px-3 py-2 text-xs tabular-nums"
                      />
                      <input
                        type="number"
                        min={3}
                        max={12}
                        value={aiDraftForm.count}
                        onChange={(e) =>
                          setAiDraftForm((p) => ({ ...p, count: Number(e.target.value) }))
                        }
                        aria-label={t.enhancements.aiCountLabel}
                        className="rounded-lg border border-slate-200 px-3 py-2 text-xs tabular-nums"
                      />
                    </>
                  )}
                </div>

                {aiDraftForm.mode === 'draft' && (
                  <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2">
                      <label className="text-slate-600">{t.enhancements.aiCountLabel}:</label>
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={aiDraftForm.count}
                        onChange={(e) =>
                          setAiDraftForm((p) => ({ ...p, count: Number(e.target.value) }))
                        }
                        className="w-20 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs tabular-nums"
                      />
                    </div>
                    <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={aiDraftForm.includePassage}
                        onChange={(e) =>
                          setAiDraftForm((p) => ({ ...p, includePassage: e.target.checked }))
                        }
                      />
                      <span>{t.enhancements.aiIncludePassage}</span>
                    </label>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    required
                    value={aiDraftForm.topic}
                    onChange={(e) =>
                      setAiDraftForm((p) => ({ ...p, topic: e.target.value }))
                    }
                    placeholder={
                      aiDraftForm.mode === 'blueprint'
                        ? t.enhancements.aiBlueprintGoalPlaceholder
                        : t.enhancements.aiTopicPlaceholder
                    }
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-violet-600 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={aiDraftBusy}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-violet-700 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-800 disabled:opacity-50"
                  >
                    <Sparkles className="h-4 w-4" />
                    <span>
                      {aiDraftBusy
                        ? t.enhancements.aiGenerating
                        : aiDraftForm.mode === 'blueprint'
                          ? t.enhancements.aiBlueprintGenerateBtn
                          : t.enhancements.aiGenerateBtn}
                    </span>
                  </button>
                </div>
              </form>

              {aiBlueprintMeta && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 space-y-1 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-indigo-950">
                      {aiBlueprintMeta.suggestedTitle}
                    </span>
                    <span className="font-mono text-indigo-800">
                      {aiBlueprintMeta.durationMinutes} {t.common.minutes}
                    </span>
                  </div>
                  <p className="text-indigo-900/90 leading-relaxed">{aiBlueprintMeta.summary}</p>
                </div>
              )}

              {aiDraftItems.length > 0 && (
                <div className="space-y-3">
                  {aiDraftItems.map((item, idx) => (
                    <label
                      key={idx}
                      className={`block rounded-xl border p-4 space-y-2 cursor-pointer ${
                        item.selected
                          ? 'border-violet-300 bg-violet-50/40'
                          : 'border-slate-200 bg-white opacity-70'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={item.selected}
                          onChange={() =>
                            setAiDraftItems((prev) =>
                              prev.map((it, i) =>
                                i === idx ? { ...it, selected: !it.selected } : it
                              )
                            )
                          }
                          className="mt-1"
                        />
                        <div className="flex-1 space-y-1">
                          <div className="text-xs text-slate-500">
                            {t.questionTypes[item.type]} · {t.difficulty[item.difficulty]} ·{' '}
                            {item.points} {t.common.points}
                          </div>
                          {item.passage && (
                            <div className="rounded-lg border border-sky-200 bg-sky-50/70 p-2 text-[11px] text-sky-950">
                              {item.passageTitle && (
                                <span className="block font-bold mb-0.5">{item.passageTitle}</span>
                              )}
                              <span>{item.passage}</span>
                            </div>
                          )}
                          <div className="text-sm font-medium text-slate-900">
                            <RichTextMath text={item.stem} />
                          </div>
                          {(item.type === 'mcq_single' || item.type === 'mcq_multi') && (
                            <div className="flex flex-wrap gap-3 text-xs text-slate-600 pt-1">
                              {item.options.map((o) => (
                                <span
                                  key={o.id}
                                  className={
                                    item.correctOptionIds.includes(o.id)
                                      ? 'font-semibold text-emerald-700'
                                      : ''
                                  }
                                >
                                  {item.correctOptionIds.includes(o.id) ? '✓ ' : '• '}
                                  {o.text}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {aiDraftItems.length > 0 && (
              <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 px-6 py-4">
                <button
                  type="button"
                  onClick={() => setShowAiDraftModal(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="button"
                  disabled={busy || aiDraftItems.every((i) => !i.selected)}
                  onClick={() => handleSaveAiDrafts(false)}
                  className="rounded-lg border border-violet-300 bg-violet-50 px-4 py-2 text-xs font-semibold text-violet-900 hover:bg-violet-100 disabled:opacity-50"
                >
                  {t.enhancements.aiAddSelectedBtn}
                </button>
                <button
                  type="button"
                  disabled={busy || aiDraftItems.every((i) => !i.selected)}
                  onClick={() => handleSaveAiDrafts(true)}
                  className="rounded-lg bg-violet-700 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-800 disabled:opacity-50"
                >
                  {t.enhancements.aiCreateExamFromDrafts}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: DUPLICATE & SIMILAR QUESTION SCANNER */}
      {showDuplicateFinderModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex max-h-[88vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h3 className="text-base font-semibold text-slate-900">
                {t.enhancements.duplicateFinderTitle}
              </h3>
              <button
                type="button"
                onClick={() => setShowDuplicateFinderModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="overflow-y-auto p-6 space-y-3">
              {similarQuestionPairs.length === 0 ? (
                <p className="py-10 text-center text-sm text-slate-500">
                  {t.enhancements.duplicateNone}
                </p>
              ) : (
                similarQuestionPairs.map((pair, idx) => (
                  <div
                    key={`${pair.a.id}-${pair.b.id}-${idx}`}
                    className="rounded-xl border border-amber-200 bg-amber-50/40 p-4 space-y-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between font-semibold text-amber-900">
                      <span>
                        {t.enhancements.duplicateMatchLabel}: {pair.similarity}%
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {[pair.a, pair.b].map((q) => (
                        <div
                          key={q.id}
                          className="rounded-lg border border-slate-200 bg-white p-3 flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-[11px] text-slate-400">
                              {subjectMap.get(q.subjectId)?.name} · {t.questionTypes[q.type]}
                            </div>
                            <div className="text-slate-900 font-medium mt-0.5 line-clamp-3">
                              {q.stem}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteQuestion(q.id)}
                            title={t.common.delete}
                            className="rounded border border-red-200 p-1.5 text-red-600 hover:bg-red-50 shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: EXAM SCHEDULE CALENDAR & CONFLICT MAP */}
      {showExamCalendarModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex max-h-[88vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div className="flex items-center gap-2">
                <Calendar className="h-5 w-5 text-indigo-700" />
                <h3 className="text-base font-semibold text-slate-900">
                  {t.enhancements.examCalendarBtn}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowExamCalendarModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="overflow-y-auto p-6 space-y-3">
              {[...exams]
                .sort(
                  (a, b) =>
                    new Date(a.availableFrom).getTime() - new Date(b.availableFrom).getTime()
                )
                .map((ex) => {
                  const hasClash = examClashIds.has(ex.id);
                  const stName = ex.targetStageId ? stageMap.get(ex.targetStageId)?.name : '';
                  return (
                    <div
                      key={ex.id}
                      className={`rounded-xl border p-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between ${
                        hasClash
                          ? 'border-amber-300 bg-amber-50/50'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-bold text-slate-900">{ex.title}</span>
                          <span className="text-slate-500">
                            · {subjectMap.get(ex.subjectId)?.name}
                            {stName ? ` · ${stName}` : ''}
                          </span>
                          {hasClash && (
                            <span className="rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">
                              {t.enhancements.clashWarning}
                            </span>
                          )}
                        </div>
                        <div dir="ltr" className="font-mono text-xs text-slate-600">
                          {new Date(ex.availableFrom).toLocaleString()} →{' '}
                          {new Date(ex.availableUntil).toLocaleString()}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setShowExamCalendarModal(false);
                          openEditExamModal(ex);
                        }}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 shrink-0"
                      >
                        {t.wave2.editExam}
                      </button>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
