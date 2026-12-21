import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Award,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  FileSpreadsheet,
  KeyRound,
  Lock,
  Maximize2,
  Megaphone,
  MessageSquareWarning,
  Pin,
  Play,
  Printer,
  QrCode,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  X,
  XCircle,
} from 'lucide-react';
import { TranslationDict } from '../i18n/translations';
import { apiClient } from '../lib/apiClient';
import { unlockAudioContext } from '../lib/audioAlert';
import { evaluateAutoQuestion, isManualQuestion } from '../lib/gradingEngine';
import { buildQrSvgDataUri, computeSubmissionVerificationCode } from '../lib/qrCode';
import { computeStudentSubjectWeightedGrade } from '../lib/weightedGradebook';
import {
  AcademicStage,
  Announcement,
  AttendanceRecord,
  ClassSection,
  Department,
  Exam,
  InstitutionSettings,
  Question,
  StudentAnswer,
  Subject,
  Submission,
  User,
} from '../types/schema';
import { DiagramImage } from './DiagramImage';
import { RichTextMath } from './RichTextMath';

type StudentTabId = 'myExams' | 'results' | 'practice' | 'notices';

interface StudentDashboardProps {
  t: TranslationDict;
  dir?: 'rtl' | 'ltr';
  activeTab?: string;
  onTabChange?: (tab: string) => void;
  currentUser: User;
  departments?: Department[];
  stages?: AcademicStage[];
  sections?: ClassSection[];
  subjects: Subject[];
  exams: Exam[];
  questions: Question[];
  submissions: Submission[];
  attendanceRecords?: AttendanceRecord[];
  announcements?: Announcement[];
  institutionSettings?: InstitutionSettings;
  onStartExam: (exam: Exam, accessPin?: string) => void;
  onDataUpdate?: (patch: { submissions?: Submission[] }) => void;
}

export const StudentDashboard: React.FC<StudentDashboardProps> = ({
  t,
  dir = 'rtl',
  activeTab,
  onTabChange,
  currentUser,
  departments = [],
  stages = [],
  sections = [],
  subjects,
  exams,
  questions,
  submissions,
  attendanceRecords = [],
  announcements = [],
  institutionSettings,
  onStartExam,
  onDataUpdate,
}) => {
  const [internalTab, setInternalTab] = useState<StudentTabId>('myExams');
  const currentTab: StudentTabId =
    activeTab === 'myExams' ||
    activeTab === 'results' ||
    activeTab === 'practice' ||
    activeTab === 'notices'
      ? activeTab
      : internalTab;
  const setCurrentTab = (next: StudentTabId) => {
    setInternalTab(next);
    onTabChange?.(next);
  };

  const [briefingExam, setBriefingExam] = useState<Exam | null>(null);
  const [examPinInput, setExamPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [inspectSubmission, setInspectSubmission] = useState<Submission | null>(null);
  const [showTranscriptModal, setShowTranscriptModal] = useState(false);
  const [certificateSubmission, setCertificateSubmission] = useState<Submission | null>(null);

  const [appealTargetSub, setAppealTargetSub] = useState<Submission | null>(null);
  const [appealMessage, setAppealMessage] = useState('');
  const [appealBusy, setAppealBusy] = useState(false);
  const [appealError, setAppealError] = useState<string | null>(null);

  // QR Certificate Verifier Modal state
  const [showVerifyModal, setShowVerifyModal] = useState(false);
  const [verifySubId, setVerifySubId] = useState('');
  const [verifyCodeInput, setVerifyCodeInput] = useState('');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyResult, setVerifyResult] = useState<{
    valid: boolean;
    verificationCode?: string;
    institutionName?: string;
    studentName?: string;
    studentCode?: string;
    examTitle?: string;
    subjectName?: string;
    totalScore?: number;
    maxPossibleScore?: number;
    percentage?: number;
    passed?: boolean;
    submittedAt?: string;
  } | null>(null);

  // AI Mistake Explanation state keyed by mistake item id
  const [aiExplainBusyId, setAiExplainBusyId] = useState<string | null>(null);
  const [studyPlanDays, setStudyPlanDays] = useState<number>(5);
  const [studyPlanBusy, setStudyPlanBusy] = useState(false);
  const [studyPlanError, setStudyPlanError] = useState<string | null>(null);
  const [studyPlan, setStudyPlan] = useState<{
    summary: string;
    priorityTopics: string[];
    days: {
      day: number;
      title: string;
      focusTopic: string;
      tasks: string[];
      estimatedMinutes: number;
    }[];
    examDayTip: string;
  } | null>(null);
  const [aiExplainMap, setAiExplainMap] = useState<
    Record<string, { keyConcept: string; explanation: string; studyTip: string }>
  >({});
  const [aiExplainErrorMap, setAiExplainErrorMap] = useState<Record<string, string>>({});

  // Untimed Self-Paced Practice Mode state
  const [practiceSubjectId, setPracticeSubjectId] = useState('');
  const [practiceTag, setPracticeTag] = useState('');
  const [practiceCount, setPracticeCount] = useState(10);
  const [practiceQuestions, setPracticeQuestions] = useState<Question[]>([]);
  const [practiceIndex, setPracticeIndex] = useState(0);
  const [practiceAnswer, setPracticeAnswer] = useState<StudentAnswer>({ updatedAt: '' });
  const [practiceCheckResult, setPracticeCheckResult] = useState<{
    isCorrect: boolean;
    earned: number;
    maxPoints: number;
    explanation?: string;
    correctOptionIds?: string[];
    correctBoolean?: boolean;
    acceptedAnswers?: string[];
  } | null>(null);
  const [practiceScore, setPracticeScore] = useState({ earned: 0, max: 0, checked: 0 });
  const [practiceBusy, setPracticeBusy] = useState(false);
  const [practiceNotice, setPracticeNotice] = useState<string | null>(null);

  useEffect(() => {
    if (showTranscriptModal || certificateSubmission) {
      document.body.setAttribute('data-print-portal', 'true');
    } else {
      document.body.removeAttribute('data-print-portal');
    }
    return () => {
      document.body.removeAttribute('data-print-portal');
    };
  }, [showTranscriptModal, certificateSubmission]);

  const deptMap = useMemo(() => new Map(departments.map((d) => [d.id, d])), [departments]);
  const stageMap = useMemo(() => new Map(stages.map((s) => [s.id, s])), [stages]);
  const sectionMap = useMemo(() => new Map(sections.map((s) => [s.id, s])), [sections]);
  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const questionMap = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);
  const examMap = useMemo(() => new Map(exams.map((e) => [e.id, e])), [exams]);

  const mySubmissions = useMemo(
    () => submissions.filter((s) => s.studentId === currentUser.id),
    [submissions, currentUser.id]
  );

  const releasedSubmissions = useMemo(
    () =>
      mySubmissions.filter((s) => {
        if (s.status === 'in_progress') return false;
        const ex = examMap.get(s.examId);
        return Boolean(ex?.resultsReleased);
      }),
    [mySubmissions, examMap]
  );

  const masteryStats = useMemo(() => {
    if (releasedSubmissions.length === 0) return null;

    const subjectAccum = new Map<
      string,
      { subjectId: string; name: string; sumPct: number; bestPct: number; count: number }
    >();
    const areaAccum = new Map<
      string,
      { label: string; earned: number; possible: number }
    >();

    let totalPctSum = 0;
    let passedCount = 0;

    for (const sub of releasedSubmissions) {
      const ex = examMap.get(sub.examId);
      if (!ex) continue;
      totalPctSum += sub.percentage;
      if (sub.passed) passedCount++;

      const subjName = subjectMap.get(ex.subjectId)?.name || ex.subjectId;
      const curSubj = subjectAccum.get(ex.subjectId) || {
        subjectId: ex.subjectId,
        name: subjName,
        sumPct: 0,
        bestPct: 0,
        count: 0,
      };
      curSubj.sumPct += sub.percentage;
      curSubj.bestPct = Math.max(curSubj.bestPct, sub.percentage);
      curSubj.count += 1;
      subjectAccum.set(ex.subjectId, curSubj);

      for (const qId of sub.orderedQuestionIds) {
        const q = questionMap.get(qId);
        if (!q || q.points <= 0) continue;
        let earned = 0;
        if (isManualQuestion(q.type)) {
          const mg = sub.manualGrades[qId];
          if (!mg) continue;
          earned = mg.score;
        } else {
          const res = evaluateAutoQuestion(q, sub.answers[qId], ex.negativeMarkingPenalty || 0);
          earned = Math.max(0, res.earned);
        }
        const areaKeys =
          q.tags && q.tags.length > 0
            ? q.tags
            : [`${t.questionTypes[q.type]} (${t.difficulty[q.difficulty]})`];
        for (const label of areaKeys) {
          const prev = areaAccum.get(label) || { label, earned: 0, possible: 0 };
          prev.earned += earned;
          prev.possible += q.points;
          areaAccum.set(label, prev);
        }
      }
    }

    const subjectRows = Array.from(subjectAccum.values())
      .map((r) => ({
        ...r,
        avgPct: Math.round(r.sumPct / r.count),
      }))
      .sort((a, b) => b.avgPct - a.avgPct);

    const areaRows = Array.from(areaAccum.values())
      .filter((a) => a.possible > 0)
      .map((a) => ({
        label: a.label,
        accuracy: Math.min(100, Math.round((a.earned / a.possible) * 100)),
      }))
      .sort((a, b) => a.accuracy - b.accuracy);

    return {
      overallAvg: Math.round(totalPctSum / releasedSubmissions.length),
      passedCount,
      totalReleased: releasedSubmissions.length,
      subjectRows,
      weakestAreas: areaRows.slice(0, 4),
      strongestAreas: [...areaRows].reverse().slice(0, 4),
    };
  }, [releasedSubmissions, examMap, subjectMap, questionMap, t.questionTypes, t.difficulty]);

  const progressTimeline = useMemo(() => {
    return [...releasedSubmissions]
      .sort(
        (a, b) =>
          new Date(a.submittedAt || a.startedAt).getTime() -
          new Date(b.submittedAt || b.startedAt).getTime()
      )
      .map((sub) => {
        const ex = examMap.get(sub.examId);
        return {
          id: sub.id,
          label: ex?.title || sub.examId,
          dateLabel: new Date(sub.submittedAt || sub.startedAt).toLocaleDateString(),
          percentage: sub.percentage,
          passed: sub.passed,
        };
      });
  }, [releasedSubmissions, examMap]);

  const mistakeReviewItems = useMemo(() => {
    const items: Array<{
      id: string;
      question: Question;
      subjectId: string;
      subjectName: string;
      examTitle: string;
      studentAnswerText: string;
      correctAnswerText: string;
      tag: string;
    }> = [];

    for (const sub of releasedSubmissions) {
      const ex = examMap.get(sub.examId);
      if (!ex) continue;
      const subjName = subjectMap.get(ex.subjectId)?.name || ex.subjectId;
      for (const qId of sub.orderedQuestionIds) {
        const q = questionMap.get(qId);
        if (!q) continue;
        const ans = sub.answers[qId];
        let isMiss = false;
        if (isManualQuestion(q.type)) {
          const mg = sub.manualGrades[qId];
          if (mg && mg.score < q.points * 0.6) isMiss = true;
        } else {
          const res = evaluateAutoQuestion(q, ans, ex.negativeMarkingPenalty || 0);
          if (!res.isCorrect) isMiss = true;
        }
        if (!isMiss) continue;

        const studentAnswerText =
          ans?.textAnswer ||
          (ans?.selectedOptionIds || [])
            .map((oid) => q.options?.find((o) => o.id === oid)?.text || oid)
            .join(', ') ||
          (typeof ans?.booleanAnswer === 'boolean' ? String(ans.booleanAnswer) : '—');

        let correctAnswerText = '—';
        if (q.type === 'mcq_single' || q.type === 'mcq_multi') {
          correctAnswerText = (q.correctOptionIds || [])
            .map((oid) => q.options?.find((o) => o.id === oid)?.text || oid)
            .join(', ');
        } else if (q.type === 'true_false') {
          correctAnswerText = String(q.correctBoolean);
        } else if (q.type === 'fill_blank') {
          correctAnswerText = (q.acceptedAnswers || []).join(' / ');
        } else if (q.explanation) {
          correctAnswerText = q.explanation;
        }

        items.push({
          id: `${sub.id}-${q.id}`,
          question: q,
          subjectId: ex.subjectId,
          subjectName: subjName,
          examTitle: ex.title,
          studentAnswerText,
          correctAnswerText,
          tag: q.tags?.[0] || '',
        });
      }
    }
    return items.slice(0, 20);
  }, [releasedSubmissions, examMap, subjectMap, questionMap]);

  const handleRunVerifyLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifySubId.trim()) return;
    setVerifyBusy(true);
    try {
      const res = await apiClient.verifyCertificate(
        verifySubId.trim(),
        verifyCodeInput.trim() || undefined
      );
      setVerifyResult(res);
    } catch {
      setVerifyResult({ valid: false });
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleAiExplainMistake = async (item: (typeof mistakeReviewItems)[number]) => {
    setAiExplainBusyId(item.id);
    setAiExplainErrorMap((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    const activeLang =
      (typeof document !== 'undefined' && document.documentElement.lang) ||
      (dir === 'rtl' ? 'ckb' : 'en');
    try {
      const res = await apiClient.aiExplainMistake({
        subjectName: item.subjectName,
        questionStem: item.question.stem,
        studentAnswer: item.studentAnswerText,
        correctAnswer: item.correctAnswerText,
        existingExplanation: item.question.explanation,
        language: activeLang,
      });
      setAiExplainMap((prev) => ({ ...prev, [item.id]: res.explanation }));
    } catch (err) {
      setAiExplainErrorMap((prev) => ({ ...prev, [item.id]: (err as Error).message }));
    } finally {
      setAiExplainBusyId(null);
    }
  };

  const handleGenerateStudyPlan = async () => {
    if (mistakeReviewItems.length === 0) return;
    setStudyPlanBusy(true);
    setStudyPlanError(null);
    const activeLang =
      (typeof document !== 'undefined' && document.documentElement.lang) ||
      (dir === 'rtl' ? 'ckb' : 'en');
    const topicCounts = new Map<string, { topic: string; subjectName: string; missCount: number }>();
    for (const item of mistakeReviewItems) {
      const topic = item.tag || item.subjectName;
      const key = `${item.subjectName}::${topic}`;
      const existing = topicCounts.get(key);
      if (existing) {
        existing.missCount += 1;
      } else {
        topicCounts.set(key, { topic, subjectName: item.subjectName, missCount: 1 });
      }
    }
    try {
      const res = await apiClient.aiStudyPlan({
        weakTopics: Array.from(topicCounts.values()).sort((a, b) => b.missCount - a.missCount),
        mistakeSnippets: mistakeReviewItems.slice(0, 8).map((m) => m.question.stem.slice(0, 140)),
        daysAvailable: studyPlanDays,
        language: activeLang,
      });
      setStudyPlan(res.studyPlan);
    } catch (err) {
      setStudyPlanError((err as Error).message);
    } finally {
      setStudyPlanBusy(false);
    }
  };

  const publishedExams = useMemo(
    () => exams.filter((e) => e.status === 'published'),
    [exams]
  );

  const myDept = currentUser.departmentId ? deptMap.get(currentUser.departmentId) : undefined;
  const myStage = currentUser.stageId ? stageMap.get(currentUser.stageId) : undefined;
  const mySection = currentUser.sectionId ? sectionMap.get(currentUser.sectionId) : undefined;

  const effectiveBrandName = institutionSettings?.institutionName?.trim() || t.brand;
  const effectiveBrandSubtitle =
    institutionSettings?.institutionSubtitle?.trim() || t.brandSubtitle;

  const sortedAnnouncements = useMemo(() => {
    return [...announcements].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [announcements]);

  const pinnedAnnouncements = useMemo(
    () => sortedAnnouncements.filter((a) => a.pinned).slice(0, 2),
    [sortedAnnouncements]
  );

  const weightedSubjectSummaries = useMemo(() => {
    const myReleasedExamSubjectIds = new Set(
      releasedSubmissions
        .map((s) => examMap.get(s.examId)?.subjectId)
        .filter((id): id is string => Boolean(id))
    );
    const myAttSubjectIds = new Set(
      attendanceRecords
        .filter((r) => r.studentId === currentUser.id)
        .map((r) => r.subjectId)
    );
    const relevantSubjects = subjects.filter(
      (subj) =>
        myReleasedExamSubjectIds.has(subj.id) ||
        myAttSubjectIds.has(subj.id) ||
        ((!currentUser.departmentId || subj.departmentId === currentUser.departmentId) &&
          (!currentUser.stageId || !subj.stageId || subj.stageId === currentUser.stageId))
    );

    return relevantSubjects
      .map((subj) => {
        const summary = computeStudentSubjectWeightedGrade({
          studentId: currentUser.id,
          subjectId: subj.id,
          exams,
          submissions,
          attendanceRecords,
          settings: institutionSettings,
          releasedOnly: true,
        });
        return { subject: subj, summary };
      })
      .filter(
        (row) =>
          row.summary.submissionCount > 0 || row.summary.attendanceCounts.total > 0
      );
  }, [
    subjects,
    releasedSubmissions,
    examMap,
    attendanceRecords,
    currentUser.id,
    currentUser.departmentId,
    currentUser.stageId,
    exams,
    submissions,
    institutionSettings,
  ]);

  const availablePracticeTags = useMemo(() => {
    const set = new Set<string>();
    for (const q of questions) {
      if (practiceSubjectId && q.subjectId !== practiceSubjectId) continue;
      for (const tag of q.tags || []) {
        if (tag.trim()) set.add(tag.trim());
      }
    }
    return Array.from(set).sort();
  }, [questions, practiceSubjectId]);

  const handleSubmitAppeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appealTargetSub || !appealMessage.trim()) return;
    setAppealBusy(true);
    setAppealError(null);
    try {
      const res = await apiClient.submitGradeAppeal(
        appealTargetSub.id,
        appealMessage.trim()
      );
      onDataUpdate?.({
        submissions: submissions.map((s) =>
          s.id === res.submission.id ? res.submission : s
        ),
      });
      setAppealTargetSub(null);
      setAppealMessage('');
    } catch (err) {
      setAppealError((err as Error).message);
    } finally {
      setAppealBusy(false);
    }
  };

  const handleStartPractice = async () => {
    setPracticeBusy(true);
    setPracticeNotice(null);
    try {
      const res = await apiClient.startPractice({
        subjectId: practiceSubjectId || undefined,
        tag: practiceTag.trim() || undefined,
        count: practiceCount,
      });
      if (!res.questions || res.questions.length === 0) {
        setPracticeQuestions([]);
        setPracticeNotice(t.wave2.practiceNoQuestions);
      } else {
        setPracticeQuestions(res.questions);
        setPracticeIndex(0);
        setPracticeAnswer({ updatedAt: new Date().toISOString() });
        setPracticeCheckResult(null);
        setPracticeScore({ earned: 0, max: 0, checked: 0 });
      }
    } catch (err) {
      setPracticeNotice((err as Error).message);
    } finally {
      setPracticeBusy(false);
    }
  };

  const handleCheckPractice = async () => {
    const q = practiceQuestions[practiceIndex];
    if (!q || practiceCheckResult) return;
    setPracticeBusy(true);
    setPracticeNotice(null);
    try {
      const res = await apiClient.checkPracticeAnswer(q.id, {
        ...practiceAnswer,
        updatedAt: new Date().toISOString(),
      });
      setPracticeCheckResult(res);
      setPracticeScore((prev) => ({
        earned: Number((prev.earned + res.earned).toFixed(2)),
        max: Number((prev.max + res.maxPoints).toFixed(2)),
        checked: prev.checked + 1,
      }));
    } catch (err) {
      setPracticeNotice((err as Error).message);
    } finally {
      setPracticeBusy(false);
    }
  };

  const handleNextPracticeQuestion = () => {
    if (practiceIndex + 1 < practiceQuestions.length) {
      setPracticeIndex((i) => i + 1);
      setPracticeAnswer({ updatedAt: new Date().toISOString() });
      setPracticeCheckResult(null);
    } else {
      setPracticeQuestions([]);
      setPracticeCheckResult(null);
    }
  };

  const nowMs = Date.now();
  const activePracticeQuestion = practiceQuestions[practiceIndex];

  return (
    <div className="space-y-6">
      {/* Compact Student Sub-Tab Bar */}
      <div className="no-print flex flex-wrap items-center gap-2 rounded-xl border border-sky-200/80 bg-white p-2">
        {(
          [
            { id: 'myExams', label: t.nav.myExams, icon: BookOpen },
            { id: 'results', label: t.nav.results, icon: BarChart3 },
            { id: 'practice', label: t.wave2.practiceNav, icon: RotateCcw },
            { id: 'notices', label: t.wave2.announcementsNav, icon: Megaphone, badge: sortedAnnouncements.length },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = currentTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCurrentTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-sky-50 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
              {'badge' in tab && tab.badge > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                    active ? 'bg-white/20 text-white' : 'bg-sky-100 text-sky-800'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {currentTab === 'myExams' && (
        <div className="space-y-6">
          {(myDept || myStage || mySection) && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200 bg-gradient-to-l from-emerald-50/80 via-white to-sky-50/70 px-4 py-3 text-xs text-slate-700">
              <span className="font-semibold text-emerald-800">{t.admin.assignStudentPlacement}:</span>
              {myDept && (
                <span className="font-medium text-slate-900">
                  {myDept.name}
                  {myDept.institutionLevel ? ` (${t.admin.levels[myDept.institutionLevel]})` : ''}
                </span>
              )}
              {myStage && (
                <>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="font-medium text-violet-800">{myStage.name}</span>
                </>
              )}
              {mySection && (
                <>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="font-medium text-sky-800">
                    {t.admin.sectionLabel}: {mySection.name}
                  </span>
                </>
              )}
            </div>
          )}

          {pinnedAnnouncements.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-950">
                  <Pin className="h-3.5 w-3.5 text-amber-700" />
                  <span>{t.wave2.announcementsTitle}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setCurrentTab('notices')}
                  className="text-xs font-semibold text-amber-900 hover:underline"
                >
                  {t.common.view} ({sortedAnnouncements.length})
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {pinnedAnnouncements.map((ann) => (
                  <div
                    key={ann.id}
                    className="rounded-lg border border-amber-200/80 bg-white px-3.5 py-2.5 text-xs"
                  >
                    <p className="font-bold text-slate-900">{ann.title}</p>
                    <p className="mt-0.5 text-slate-600 line-clamp-2">{ann.body}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Upcoming / Active Exams */}
          <section className="space-y-4">
            <h2 className="text-lg font-bold text-slate-900">{t.student.upcomingActive}</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {publishedExams.map((exam) => {
            const subAttempts = mySubmissions.filter((s) => s.examId === exam.id);
            const activeAttempt = subAttempts.find((s) => s.status === 'in_progress');
            const attemptsUsed = subAttempts.length;
            const fromMs = new Date(exam.availableFrom).getTime();
            const untilMs = new Date(exam.availableUntil).getTime();
            const inWindow = nowMs >= fromMs && nowMs <= untilMs;
            const canStart = Boolean(activeAttempt) || (inWindow && attemptsUsed < exam.attemptLimit);
            const subject = subjectMap.get(exam.subjectId);
            const targetStage = exam.targetStageId ? stageMap.get(exam.targetStageId) : undefined;
            const targetSectionNames = (exam.targetSectionIds || [])
              .map((sid) => sectionMap.get(sid)?.name)
              .filter(Boolean);

            return (
              <div
                key={exam.id}
                className="flex flex-col justify-between rounded-xl border border-sky-200/90 bg-gradient-to-br from-white via-white to-sky-50/40 p-5 space-y-4"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <span className="font-semibold text-sky-700">
                      {t.assessmentTypes[exam.assessmentType || 'exam']}
                    </span>{' '}
                    <span aria-hidden="true">·</span> {subject?.name || '—'}{' '}
                    <span aria-hidden="true">·</span>{' '}
                    <span className="tabular-nums">
                      {exam.durationMinutes} {t.common.minutes}
                    </span>{' '}
                    <span aria-hidden="true">·</span>{' '}
                    <span className="tabular-nums">
                      {t.teacher.passingScore}: {exam.passingScorePercent}%
                    </span>
                    {exam.hasAccessPin && (
                      <span className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-800">
                        <KeyRound className="h-3 w-3" />
                        PIN
                      </span>
                    )}
                    {exam.requireFullscreen && (
                      <span className="inline-flex items-center gap-1 rounded border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[11px] font-semibold text-violet-800">
                        <Maximize2 className="h-3 w-3" />
                        Fullscreen
                      </span>
                    )}
                  </div>
                  <h3 className="text-base font-bold text-slate-900">{exam.title}</h3>
                  <p className="text-sm text-slate-600 leading-relaxed">{exam.description}</p>
                  {(targetStage || targetSectionNames.length > 0) && (
                    <p className="text-xs font-medium text-indigo-700">
                      {targetStage ? targetStage.name : ''}
                      {targetSectionNames.length > 0
                        ? ` · ${targetSectionNames.join('، ')}`
                        : targetStage
                          ? ` · ${t.teacher.targetWholeStage}`
                          : ''}
                    </p>
                  )}
                  <p className="text-xs text-slate-500 tabular-nums pt-1">
                    <span>
                      {t.teacher.availableFrom}:{' '}
                      <span dir="ltr" className="font-mono">
                        {new Date(exam.availableFrom).toLocaleString()}
                      </span>
                    </span>{' '}
                    <span aria-hidden="true">·</span>{' '}
                    <span className="font-medium text-slate-700">
                      {t.auth.deadlineLabel}:{' '}
                      <span dir="ltr" className="font-mono">
                        {new Date(exam.availableUntil).toLocaleString()}
                      </span>
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sky-100 pt-4">
                  <div className="text-xs text-slate-600 tabular-nums space-y-0.5">
                    <div>
                      {t.student.attemptsUsed}: {attemptsUsed} / {exam.attemptLimit}
                    </div>
                    {exam.negativeMarkingPenalty > 0 && (
                      <div className="text-amber-700">
                        {t.teacher.negativeMarking}: -{exam.negativeMarkingPenalty}
                      </div>
                    )}
                  </div>

                  {canStart ? (
                    <button
                      onClick={() => {
                        unlockAudioContext();
                        if (activeAttempt) {
                          onStartExam(exam);
                        } else {
                          setExamPinInput('');
                          setPinError(null);
                          setBriefingExam(exam);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Play className="h-4 w-4" />
                      <span>{activeAttempt ? t.student.resumeExam : t.student.startExam}</span>
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 tabular-nums">
                      <Clock className="h-3.5 w-3.5" />
                      {attemptsUsed >= exam.attemptLimit
                        ? t.student.attemptsExhausted
                        : nowMs < fromMs
                          ? `${t.teacher.availableFrom}: ${new Date(exam.availableFrom).toLocaleString()}`
                          : `${t.auth.deadlineLabel}: ${new Date(exam.availableUntil).toLocaleString()}`}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
          {publishedExams.length === 0 && (
            <div className="col-span-full rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              {t.common.noData}
            </div>
          )}
        </div>
      </section>
      </div>
      )}

      {currentTab === 'results' && (
        <div className="space-y-8">
          {/* Weighted Semester Gradebook & Attendance Summary */}
          {weightedSubjectSummaries.length > 0 && (
            <section className="overflow-hidden rounded-xl border border-indigo-200/80 bg-white">
              <div className="border-b border-indigo-100 bg-gradient-to-l from-indigo-50/80 via-white to-sky-50/80 px-5 py-3.5 flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-indigo-950">
                  {t.wave2.weightedGradebook}
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <tr>
                      <th className="px-4 py-2.5 text-start">{t.analytics.subject}</th>
                      <th className="px-4 py-2.5 text-end">{t.wave2.attendanceRate}</th>
                      <th className="px-4 py-2.5 text-end">{t.wave2.examWeightAvg}</th>
                      <th className="px-4 py-2.5 text-end">{t.wave2.quizWeightAvg}</th>
                      <th className="px-4 py-2.5 text-end">{t.wave2.assignWeightAvg}</th>
                      <th className="px-4 py-2.5 text-end">{t.wave2.weightedScore}</th>
                      <th className="px-4 py-2.5 text-center">{t.wave2.letterGrade}</th>
                      <th className="px-4 py-2.5 text-end">{t.wave2.gpaLabel}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {weightedSubjectSummaries.map(({ subject, summary }) => (
                      <tr key={subject.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-semibold text-slate-900">
                          {subject.name}
                        </td>
                        <td dir="ltr" className="px-4 py-2.5 text-end font-mono tabular-nums">
                          {summary.attendanceRate !== null ? `${summary.attendanceRate}%` : '—'}
                        </td>
                        <td dir="ltr" className="px-4 py-2.5 text-end font-mono tabular-nums">
                          {summary.examAvg !== null ? `${summary.examAvg}%` : '—'}
                        </td>
                        <td dir="ltr" className="px-4 py-2.5 text-end font-mono tabular-nums">
                          {summary.quizAvg !== null ? `${summary.quizAvg}%` : '—'}
                        </td>
                        <td dir="ltr" className="px-4 py-2.5 text-end font-mono tabular-nums">
                          {summary.assignmentAvg !== null ? `${summary.assignmentAvg}%` : '—'}
                        </td>
                        <td
                          dir="ltr"
                          className="px-4 py-2.5 text-end font-mono font-bold text-indigo-800 tabular-nums"
                        >
                          {summary.weightedPercent !== null ? `${summary.weightedPercent}%` : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <span className="inline-flex rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono font-bold text-indigo-900">
                            {summary.letterGrade}
                          </span>
                        </td>
                        <td dir="ltr" className="px-4 py-2.5 text-end font-mono font-semibold">
                          {summary.gpaPoints.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Per-Subject Mastery & Weak-Topic Progress Tracker */}
          {masteryStats && (
            <section className="rounded-xl border border-indigo-200/80 bg-white p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-5 w-5 text-indigo-700 shrink-0" />
              <h2 className="text-base font-bold text-slate-900">
                {t.enhancements.subjectProgressTitle}
              </h2>
            </div>
            <div className="flex items-center gap-3 text-xs tabular-nums">
              <span className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1 font-bold text-indigo-900">
                {t.enhancements.overallMastery}: {masteryStats.overallAvg}%
              </span>
              <span className="text-slate-600">
                {t.common.passed}: {masteryStats.passedCount} / {masteryStats.totalReleased}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Per-subject progress bars */}
            <div className="lg:col-span-7 space-y-3">
              {masteryStats.subjectRows.map((row) => (
                <div key={row.subjectId} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800">{row.name}</span>
                    <span className="font-mono text-slate-600 tabular-nums">
                      {row.avgPct}% ({row.count})
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full transition-all ${
                        row.avgPct >= 75
                          ? 'bg-emerald-600'
                          : row.avgPct >= 50
                            ? 'bg-sky-600'
                            : 'bg-amber-600'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(4, row.avgPct))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            {/* Weak & Strong areas */}
            <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <h3 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <TrendingUp className="h-4 w-4 text-sky-700" />
                <span>{t.enhancements.weakTopicsTitle}</span>
              </h3>
              <div className="space-y-2">
                {masteryStats.weakestAreas.map((area) => (
                  <div
                    key={area.label}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                  >
                    <span className="truncate font-medium text-slate-800">{area.label}</span>
                    <span
                      className={`font-mono font-bold tabular-nums shrink-0 ${
                        area.accuracy >= 70
                          ? 'text-emerald-700'
                          : area.accuracy >= 50
                            ? 'text-amber-700'
                            : 'text-red-700'
                      }`}
                    >
                      {t.enhancements.accuracyLabel}: {area.accuracy}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Score Progress Over Time SVG Chart */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-blue-700" />
            <span>{t.enhancements.progressChartTitle}</span>
          </h2>
          {progressTimeline.length > 0 && (
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {progressTimeline.length} {t.nav.exams}
            </span>
          )}
        </div>
        {progressTimeline.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            {t.enhancements.progressChartEmpty}
          </p>
        ) : (
          <div className="w-full overflow-x-auto" dir="ltr">
            <svg viewBox="0 0 640 180" className="w-full min-w-[420px] h-44">
              {[0, 25, 50, 75, 100].map((val) => {
                const y = 148 - (val / 100) * 124;
                return (
                  <g key={val}>
                    <line
                      x1={42}
                      y1={y}
                      x2={616}
                      y2={y}
                      stroke={val === 50 ? '#f59e0b' : '#e2e8f0'}
                      strokeDasharray={val === 50 ? '4 4' : undefined}
                      strokeWidth={1}
                    />
                    <text
                      x={34}
                      y={y + 3}
                      textAnchor="end"
                      className="fill-slate-400 text-[10px] font-mono"
                    >
                      {val}%
                    </text>
                  </g>
                );
              })}
              {(() => {
                const count = progressTimeline.length;
                const pts = progressTimeline.map((pt, i) => {
                  const x = count === 1 ? 329 : 56 + (i / (count - 1)) * 546;
                  const y = 148 - (Math.min(100, Math.max(0, pt.percentage)) / 100) * 124;
                  return { ...pt, x, y };
                });
                const polylinePoints = pts.map((p) => `${p.x},${p.y}`).join(' ');
                return (
                  <>
                    {pts.length > 1 && (
                      <polyline
                        fill="none"
                        stroke="#1d4ed8"
                        strokeWidth={2.5}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={polylinePoints}
                      />
                    )}
                    {pts.map((p) => (
                      <g key={p.id}>
                        <circle
                          cx={p.x}
                          cy={p.y}
                          r={5}
                          fill={p.passed ? '#059669' : '#dc2626'}
                          stroke="#ffffff"
                          strokeWidth={2}
                        />
                        <text
                          x={p.x}
                          y={Math.max(14, p.y - 10)}
                          textAnchor="middle"
                          className="fill-slate-800 text-[10px] font-mono font-bold"
                        >
                          {p.percentage}%
                        </text>
                        <text
                          x={p.x}
                          y={168}
                          textAnchor="middle"
                          className="fill-slate-500 text-[9px]"
                        >
                          {p.label.slice(0, 12)}
                        </text>
                      </g>
                    ))}
                  </>
                );
              })()}
            </svg>
          </div>
        )}
      </section>

      {/* Weak-Topic Mistake Review + Targeted Practice Launcher */}
      <section className="rounded-xl border border-rose-200/80 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-rose-600" />
            <span>{t.enhancements.mistakeReviewTitle}</span>
            <span className="font-mono text-xs font-normal text-slate-500 tabular-nums">
              ({mistakeReviewItems.length})
            </span>
          </h2>
          {mistakeReviewItems.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                <span>{t.enhancements.aiStudyPlanDays}:</span>
                <select
                  value={studyPlanDays}
                  onChange={(e) => setStudyPlanDays(Number(e.target.value))}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-mono"
                >
                  {[3, 5, 7].map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={studyPlanBusy}
                onClick={handleGenerateStudyPlan}
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-800 hover:bg-violet-100 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{studyPlanBusy ? '...' : t.enhancements.aiStudyPlanBtn}</span>
              </button>
            </div>
          )}
        </div>
        {studyPlanError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            {studyPlanError}
          </div>
        )}
        {studyPlan && (
          <div className="rounded-xl border border-violet-200 bg-violet-50/50 p-4 space-y-3 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-violet-950 flex items-center gap-1.5">
                  <Sparkles className="h-4 w-4 text-violet-700" />
                  <span>{t.enhancements.aiStudyPlanTitle}</span>
                </h3>
                <p className="mt-1 text-slate-700 leading-relaxed">{studyPlan.summary}</p>
              </div>
              <button
                type="button"
                onClick={() => setStudyPlan(null)}
                className="text-violet-700 hover:text-violet-950"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {studyPlan.priorityTopics.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-violet-900">
                  {t.enhancements.aiStudyPlanPriority}:
                </span>
                {studyPlan.priorityTopics.map((topic, i) => (
                  <span
                    key={i}
                    className="rounded border border-violet-200 bg-white px-2 py-0.5 text-[11px] font-medium text-violet-900"
                  >
                    {topic}
                  </span>
                ))}
              </div>
            )}
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
              {studyPlan.days.map((day) => (
                <div key={day.day} className="rounded-lg border border-violet-100 bg-white p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900">
                      {day.day}. {day.title}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500 tabular-nums shrink-0">
                      {day.estimatedMinutes}m
                    </span>
                  </div>
                  <p className="text-[11px] font-medium text-violet-800">{day.focusTopic}</p>
                  <ul className="list-disc ps-4 space-y-1 text-[11px] text-slate-700">
                    {day.tasks.map((task, idx) => (
                      <li key={idx}>{task}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            {studyPlan.examDayTip && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-950">
                <span className="font-bold">{t.enhancements.aiStudyPlanExamTip}: </span>
                <span>{studyPlan.examDayTip}</span>
              </div>
            )}
          </div>
        )}
        {mistakeReviewItems.length === 0 ? (
          <p className="py-4 text-center text-xs text-emerald-700 font-medium">
            {t.enhancements.mistakeReviewEmpty}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {mistakeReviewItems.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-indigo-800">
                    {item.subjectName} · {item.examTitle}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setPracticeSubjectId(item.subjectId);
                      setPracticeTag(item.tag);
                      setCurrentTab('practice');
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800 hover:bg-emerald-100 shrink-0"
                  >
                    <Target className="h-3 w-3" />
                    <span>{t.enhancements.practiceMissedBtn}</span>
                  </button>
                </div>
                <div className="font-medium text-slate-900 leading-relaxed">
                  <RichTextMath text={item.question.stem} />
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 pt-1">
                  <div className="rounded-lg border border-red-200 bg-red-50/70 px-2.5 py-1.5 text-red-900">
                    <span className="block text-[10px] font-bold uppercase text-red-700">
                      {t.enhancements.yourAnswerLabel}
                    </span>
                    <span className="break-words">{item.studentAnswerText}</span>
                  </div>
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1.5 text-emerald-900">
                    <span className="block text-[10px] font-bold uppercase text-emerald-700">
                      {t.enhancements.correctAnswerLabel}
                    </span>
                    <span className="break-words">{item.correctAnswerText}</span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={aiExplainBusyId === item.id}
                    onClick={() => handleAiExplainMistake(item)}
                    className="inline-flex items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-2.5 py-1 text-[11px] font-semibold text-violet-800 hover:bg-violet-100 disabled:opacity-50"
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>
                      {aiExplainBusyId === item.id
                        ? t.enhancements.aiExplaining
                        : t.enhancements.aiExplainBtn}
                    </span>
                  </button>
                </div>
                {aiExplainErrorMap[item.id] && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-800">
                    {aiExplainErrorMap[item.id]}
                  </div>
                )}
                {aiExplainMap[item.id] && (
                  <div className="rounded-lg border border-violet-200 bg-violet-50/70 p-3 space-y-1.5 text-[11px] text-slate-800">
                    {aiExplainMap[item.id].keyConcept && (
                      <div>
                        <span className="font-bold text-violet-900">
                          {t.enhancements.aiKeyConceptLabel}:{' '}
                        </span>
                        <span>{aiExplainMap[item.id].keyConcept}</span>
                      </div>
                    )}
                    <div className="leading-relaxed">
                      <RichTextMath text={aiExplainMap[item.id].explanation} />
                    </div>
                    {aiExplainMap[item.id].studyTip && (
                      <div className="rounded bg-white/80 px-2.5 py-1.5 border border-violet-100 text-violet-950">
                        <span className="font-bold">{t.enhancements.aiStudyTipLabel}: </span>
                        <span>{aiExplainMap[item.id].studyTip}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Completed Attempts & Results */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-slate-900">{t.student.completedResults}</h2>
          <div className="no-print flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setVerifyResult(null);
                setShowVerifyModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0"
            >
              <QrCode className="h-4 w-4" />
              <span>{t.enhancements.verifyCertificateBtn}</span>
            </button>
            <button
              type="button"
              disabled={releasedSubmissions.length === 0}
              onClick={() => setShowTranscriptModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>{t.enhancements.officialTranscriptBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-white px-3 py-1.5 text-xs font-medium text-sky-800 hover:bg-sky-50 whitespace-nowrap shrink-0"
            >
              <Printer className="h-4 w-4" />
              <span>{t.common.printPdf}</span>
            </button>
          </div>
        </div>
        <div className="overflow-x-auto rounded-xl border border-sky-200/80 bg-white">
          <table className="w-full text-start text-sm">
            <thead className="border-b border-sky-200/80 bg-sky-50/70 text-xs font-semibold text-sky-900">
              <tr>
                <th className="px-4 py-3 text-start">{t.nav.exams}</th>
                <th className="px-4 py-3 text-start">#</th>
                <th className="px-4 py-3 text-start">{t.common.status}</th>
                <th className="px-4 py-3 text-start">{t.teacher.totalScore}</th>
                <th className="px-4 py-3 text-end">{t.common.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {mySubmissions
                .filter((s) => s.status !== 'in_progress')
                .map((sub) => {
                  const exam = examMap.get(sub.examId);
                  const released = Boolean(exam?.resultsReleased);
                  return (
                    <tr key={sub.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-medium text-slate-900">
                        <div>
                          <span>{exam?.title || sub.examId}</span>
                          {exam?.assessmentType && (
                            <span className="ms-2 text-xs font-normal text-slate-500">
                              · {t.assessmentTypes[exam.assessmentType]}
                            </span>
                          )}
                        </div>
                        {released && sub.appeal && (
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span
                              className={`rounded px-2 py-0.5 font-semibold ${
                                sub.appeal.status === 'approved'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : sub.appeal.status === 'rejected'
                                    ? 'bg-red-100 text-red-800'
                                    : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {sub.appeal.status === 'approved'
                                ? t.wave2.appealApproved
                                : sub.appeal.status === 'rejected'
                                  ? t.wave2.appealRejected
                                  : t.wave2.appealPending}
                            </span>
                            {sub.appeal.teacherReply && (
                              <span className="text-slate-600">
                                {t.wave2.appealTeacherReply}: {sub.appeal.teacherReply}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-slate-600 tabular-nums">
                        #{sub.attemptNumber}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {!released ? (
                          <span className="inline-flex items-center gap-1 text-slate-500">
                            <Lock className="h-3.5 w-3.5" />
                            {t.student.resultsLocked}
                          </span>
                        ) : sub.status === 'pending_review' ? (
                          <span className="inline-flex items-center gap-1 font-medium text-amber-700">
                            <Clock className="h-3.5 w-3.5" />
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
                      <td className="px-4 py-3 text-xs font-mono tabular-nums text-slate-800">
                        {released ? (
                          <span>
                            {sub.totalScore} / {sub.maxPossibleScore} ({sub.percentage}%)
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-3 text-end">
                        {released ? (
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {!sub.appeal && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAppealTargetSub(sub);
                                  setAppealMessage('');
                                  setAppealError(null);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
                              >
                                <MessageSquareWarning className="h-3.5 w-3.5" />
                                <span>{t.wave2.requestAppealBtn}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setCertificateSubmission(sub)}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0"
                            >
                              <Award className="h-3.5 w-3.5" />
                              <span>{t.enhancements.examCertificateBtn}</span>
                            </button>
                            <button
                              onClick={() => setInspectSubmission(sub)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              <span>{t.student.viewFeedback}</span>
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              {mySubmissions.filter((s) => s.status !== 'in_progress').length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500">
                    {t.common.noData}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      </div>
      )}

      {/* UNTIMED SELF-PACED PRACTICE MODE */}
      {currentTab === 'practice' && (
        <section className="space-y-5">
          <div className="rounded-xl border border-emerald-200/80 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">{t.wave2.practiceTitle}</h2>
                <p className="text-xs text-slate-600 mt-0.5">{t.wave2.practiceDesc}</p>
              </div>
              {practiceQuestions.length > 0 && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-900 tabular-nums">
                  {t.wave2.practiceScoreLabel}:{' '}
                  <span dir="ltr" className="font-mono">
                    {practiceScore.earned} / {practiceScore.max}
                  </span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.analytics.subject}
                </label>
                <select
                  value={practiceSubjectId}
                  onChange={(e) => {
                    setPracticeSubjectId(e.target.value);
                    setPracticeTag('');
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                >
                  <option value="">{t.common.all}</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.wave2.blueprintTagsLabel}
                </label>
                <select
                  value={practiceTag}
                  onChange={(e) => setPracticeTag(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                >
                  <option value="">{t.common.all}</option>
                  {availablePracticeTags.map((tag) => (
                    <option key={tag} value={tag}>
                      {tag}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.nav.questionBank}
                </label>
                <select
                  value={practiceCount}
                  onChange={(e) => setPracticeCount(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono"
                >
                  <option value={5}>5</option>
                  <option value={10}>10</option>
                  <option value={15}>15</option>
                </select>
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  disabled={practiceBusy}
                  onClick={handleStartPractice}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{t.wave2.practiceStartBtn}</span>
                </button>
              </div>
            </div>

            {practiceNotice && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900">
                {practiceNotice}
              </div>
            )}
          </div>

          {activePracticeQuestion && (
            <div className="rounded-xl border border-sky-200 bg-white p-6 space-y-5">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3 text-xs text-slate-600">
                <span className="font-mono font-bold text-sky-800">
                  #{practiceIndex + 1} / {practiceQuestions.length} ·{' '}
                  {t.questionTypes[activePracticeQuestion.type]}
                </span>
                <span className="font-mono font-semibold tabular-nums">
                  {activePracticeQuestion.points} {t.common.points}
                </span>
              </div>

              <div className="text-base font-semibold text-slate-900 leading-relaxed">
                <RichTextMath text={activePracticeQuestion.stem} />
              </div>

              {activePracticeQuestion.imageUrl && (
                <DiagramImage
                  src={activePracticeQuestion.imageUrl}
                  alt={`P${practiceIndex + 1}`}
                  className="max-h-56 w-auto"
                />
              )}

              {(activePracticeQuestion.type === 'mcq_single' ||
                activePracticeQuestion.type === 'mcq_multi') &&
                activePracticeQuestion.options && (
                  <div className="space-y-2">
                    {activePracticeQuestion.options.map((opt) => {
                      const selected = (practiceAnswer.selectedOptionIds || []).includes(opt.id);
                      const isCorrectOpt = practiceCheckResult?.correctOptionIds?.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={Boolean(practiceCheckResult)}
                          onClick={() => {
                            if (activePracticeQuestion.type === 'mcq_single') {
                              setPracticeAnswer({
                                ...practiceAnswer,
                                selectedOptionIds: [opt.id],
                                updatedAt: new Date().toISOString(),
                              });
                            } else {
                              const prev = practiceAnswer.selectedOptionIds || [];
                              setPracticeAnswer({
                                ...practiceAnswer,
                                selectedOptionIds: selected
                                  ? prev.filter((id) => id !== opt.id)
                                  : [...prev, opt.id],
                                updatedAt: new Date().toISOString(),
                              });
                            }
                          }}
                          className={`flex w-full items-center justify-between gap-3 rounded-lg border px-4 py-3 text-start text-sm transition-colors ${
                            practiceCheckResult
                              ? isCorrectOpt
                                ? 'border-emerald-500 bg-emerald-50 text-emerald-950'
                                : selected
                                  ? 'border-red-400 bg-red-50 text-red-950'
                                  : 'border-slate-200 bg-white text-slate-700'
                              : selected
                                ? 'border-sky-600 bg-sky-50 text-sky-950 font-semibold'
                                : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-800'
                          }`}
                        >
                          <RichTextMath text={opt.text} />
                        </button>
                      );
                    })}
                  </div>
                )}

              {activePracticeQuestion.type === 'true_false' && (
                <div className="flex flex-wrap gap-3">
                  {[true, false].map((val) => {
                    const selected = practiceAnswer.booleanAnswer === val;
                    return (
                      <button
                        key={String(val)}
                        type="button"
                        disabled={Boolean(practiceCheckResult)}
                        onClick={() =>
                          setPracticeAnswer({
                            ...practiceAnswer,
                            booleanAnswer: val,
                            updatedAt: new Date().toISOString(),
                          })
                        }
                        className={`rounded-lg border px-5 py-2.5 text-sm font-semibold ${
                          practiceCheckResult && practiceCheckResult.correctBoolean === val
                            ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                            : selected
                              ? 'border-sky-600 bg-sky-50 text-sky-900'
                              : 'border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        {val ? 'True / ڕاست' : 'False / هەڵە'}
                      </button>
                    );
                  })}
                </div>
              )}

              {activePracticeQuestion.type === 'fill_blank' && (
                <input
                  type="text"
                  disabled={Boolean(practiceCheckResult)}
                  value={practiceAnswer.textAnswer || ''}
                  onChange={(e) =>
                    setPracticeAnswer({
                      ...practiceAnswer,
                      textAnswer: e.target.value,
                      updatedAt: new Date().toISOString(),
                    })
                  }
                  placeholder="..."
                  className="w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm focus:border-sky-600 focus:outline-none"
                />
              )}

              {activePracticeQuestion.type === 'matching' &&
                activePracticeQuestion.matchingPairs && (
                  <div className="space-y-2.5">
                    {activePracticeQuestion.matchingPairs.map((pair) => {
                      const chosen = practiceAnswer.matchingSelections?.[pair.id] || '';
                      return (
                        <div
                          key={pair.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 text-xs"
                        >
                          <span className="font-semibold text-slate-900">{pair.left}</span>
                          <select
                            disabled={Boolean(practiceCheckResult)}
                            value={chosen}
                            onChange={(e) =>
                              setPracticeAnswer({
                                ...practiceAnswer,
                                matchingSelections: {
                                  ...(practiceAnswer.matchingSelections || {}),
                                  [pair.id]: e.target.value,
                                },
                                updatedAt: new Date().toISOString(),
                              })
                            }
                            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                          >
                            <option value="">—</option>
                            {activePracticeQuestion.matchingPairs!.map((optPair) => (
                              <option key={optPair.id} value={optPair.right}>
                                {optPair.right}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                )}

              {practiceCheckResult && (
                <div
                  className={`rounded-xl border p-4 space-y-2 text-xs ${
                    practiceCheckResult.isCorrect
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                      : 'border-red-300 bg-red-50 text-red-950'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold text-sm">
                    <span>
                      {practiceCheckResult.isCorrect
                        ? t.wave2.practiceCorrect
                        : t.wave2.practiceIncorrect}
                    </span>
                    <span dir="ltr" className="font-mono">
                      +{practiceCheckResult.earned} / {practiceCheckResult.maxPoints}
                    </span>
                  </div>
                  {practiceCheckResult.acceptedAnswers &&
                    practiceCheckResult.acceptedAnswers.length > 0 && (
                      <div className="font-mono">
                        {practiceCheckResult.acceptedAnswers.join(' / ')}
                      </div>
                    )}
                  {practiceCheckResult.explanation && (
                    <div className="pt-1 border-t border-current/15 text-slate-800">
                      <RichTextMath text={practiceCheckResult.explanation} />
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
                {!practiceCheckResult ? (
                  <button
                    type="button"
                    disabled={practiceBusy}
                    onClick={handleCheckPractice}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
                  >
                    <Check className="h-4 w-4" />
                    <span>{t.wave2.practiceCheckBtn}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleNextPracticeQuestion}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    <span>
                      {practiceIndex + 1 < practiceQuestions.length
                        ? t.wave2.practiceNextBtn
                        : t.common.close}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* CLASS ANNOUNCEMENTS FEED */}
      {currentTab === 'notices' && (
        <section className="space-y-4">
          <h2 className="text-lg font-bold text-slate-900">{t.wave2.announcementsTitle}</h2>
          <div className="space-y-3">
            {sortedAnnouncements.map((ann) => {
              const subjName = ann.subjectId ? subjectMap.get(ann.subjectId)?.name : undefined;
              const stgName = ann.stageId ? stageMap.get(ann.stageId)?.name : undefined;
              const secName = ann.sectionId ? sectionMap.get(ann.sectionId)?.name : undefined;
              return (
                <article
                  key={ann.id}
                  className={`rounded-xl border p-5 space-y-2 ${
                    ann.pinned
                      ? 'border-amber-300 bg-amber-50/40'
                      : 'border-sky-200/80 bg-white'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {ann.pinned && <Pin className="h-4 w-4 text-amber-700 shrink-0" />}
                      <h3 className="text-sm font-bold text-slate-900">{ann.title}</h3>
                    </div>
                    <span dir="ltr" className="text-[11px] font-mono text-slate-500">
                      {new Date(ann.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
                    {ann.body}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-slate-500">
                    <span className="font-semibold text-slate-700">{ann.authorName}</span>
                    {subjName && (
                      <span className="rounded bg-sky-50 px-2 py-0.5 text-sky-800">{subjName}</span>
                    )}
                    {stgName && (
                      <span className="rounded bg-violet-50 px-2 py-0.5 text-violet-800">
                        {stgName}
                      </span>
                    )}
                    {secName && (
                      <span className="rounded bg-emerald-50 px-2 py-0.5 text-emerald-800">
                        {secName}
                      </span>
                    )}
                  </div>
                </article>
              );
            })}
            {sortedAnnouncements.length === 0 && (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                {t.wave2.noAnnouncements}
              </div>
            )}
          </div>
        </section>
      )}

      {/* GRADE APPEAL REQUEST MODAL */}
      {appealTargetSub && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {t.wave2.appealModalTitle}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {examMap.get(appealTargetSub.examId)?.title} · #{appealTargetSub.attemptNumber} (
                  {appealTargetSub.totalScore}/{appealTargetSub.maxPossibleScore})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAppealTargetSub(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitAppeal} className="space-y-4">
              <textarea
                rows={4}
                required
                value={appealMessage}
                onChange={(e) => setAppealMessage(e.target.value)}
                placeholder={t.wave2.appealPlaceholder}
                className="w-full rounded-lg border border-slate-200 p-3 text-sm focus:border-amber-600 focus:outline-none"
              />
              {appealError && (
                <p className="text-xs font-medium text-red-700">{appealError}</p>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAppealTargetSub(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={appealBusy || !appealMessage.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{t.wave2.appealSubmitBtn}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pre-Exam Security Briefing Modal */}
      {briefingExam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-5 w-5 text-blue-700 shrink-0" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    {t.student.securityBriefingTitle}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">{briefingExam.title}</p>
                </div>
              </div>
              <button
                onClick={() => setBriefingExam(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
              <p>01. {t.student.securityRule1}</p>
              <p>02. {t.student.securityRule2}</p>
              <p>03. {t.student.securityRule3}</p>
              <p>04. {t.student.securityRule4}</p>
              {briefingExam.requireFullscreen && (
                <p className="pt-1 font-medium text-violet-900 flex items-center gap-1.5">
                  <Maximize2 className="h-4 w-4 shrink-0" />
                  <span>{t.enhancements.fullscreenRequiredNotice}</span>
                </p>
              )}
            </div>

            {briefingExam.hasAccessPin && (
              <div className="space-y-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 p-4">
                <label className="block text-xs font-semibold text-indigo-950">
                  {t.enhancements.enterExamPinPrompt}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  autoFocus
                  value={examPinInput}
                  onChange={(e) => {
                    setExamPinInput(e.target.value);
                    setPinError(null);
                  }}
                  placeholder={t.enhancements.examPinPlaceholder}
                  className="w-full rounded-lg border border-indigo-300 bg-white px-3 py-2 font-mono text-sm tracking-widest focus:border-indigo-700 focus:outline-none"
                />
                {pinError && <p className="text-xs font-medium text-red-700">{pinError}</p>}
              </div>
            )}

            <div className="flex items-center justify-between text-xs text-slate-600 tabular-nums">
              <span>
                {t.teacher.duration}: {briefingExam.durationMinutes} {t.common.minutes}
              </span>
              <span>
                {t.teacher.maxViolations}: {briefingExam.maxViolations}
              </span>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setBriefingExam(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                {t.common.cancel}
              </button>
              <button
                onClick={() => {
                  if (briefingExam.hasAccessPin && !examPinInput.trim()) {
                    setPinError(t.enhancements.invalidExamPin);
                    return;
                  }
                  unlockAudioContext();
                  const target = briefingExam;
                  const pinVal = examPinInput.trim() || undefined;
                  setBriefingExam(null);
                  onStartExam(target, pinVal);
                }}
                className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
              >
                {t.student.agreeAndStart}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Detailed Graded Result Modal */}
      {inspectSubmission && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {examMap.get(inspectSubmission.examId)?.title}
                </h3>
                <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                  {t.teacher.totalScore}: {inspectSubmission.totalScore} /{' '}
                  {inspectSubmission.maxPossibleScore} ({inspectSubmission.percentage}%)
                </p>
              </div>
              <div className="no-print flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCertificateSubmission(inspectSubmission)}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                >
                  <Award className="h-3.5 w-3.5" />
                  <span>{t.enhancements.examCertificateBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>{t.common.printPdf}</span>
                </button>
                <button
                  onClick={() => setInspectSubmission(null)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto p-6 space-y-5">
              {inspectSubmission.orderedQuestionIds.map((qId, idx) => {
                const q = questionMap.get(qId);
                if (!q) return null;
                const ans = inspectSubmission.answers[qId];
                const exam = examMap.get(inspectSubmission.examId);
                const manual = isManualQuestion(q.type);
                const autoEval = !manual
                  ? evaluateAutoQuestion(q, ans, exam?.negativeMarkingPenalty || 0)
                  : null;
                const manualGrade = inspectSubmission.manualGrades[qId];

                return (
                  <div key={qId} className="rounded-lg border border-slate-200 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span>
                        #{idx + 1} · {t.questionTypes[q.type]}
                      </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {manual
                          ? `${manualGrade?.score ?? 0} / ${q.points}`
                          : `${autoEval?.earned ?? 0} / ${q.points}`}
                      </span>
                    </div>

                    <div className="text-sm font-medium text-slate-900">
                      <RichTextMath text={q.stem} />
                    </div>

                    {q.imageUrl && (
                      <DiagramImage
                        src={q.imageUrl}
                        alt={q.stem.slice(0, 40)}
                        className="max-h-48 w-auto"
                      />
                    )}

                    <div className="rounded-md bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
                      <div>
                        <span className="font-semibold">{t.examRoom.answered}: </span>
                        {q.type === 'mcq_single' || q.type === 'mcq_multi' ? (
                          (ans?.selectedOptionIds || [])
                            .map((oid) => q.options?.find((o) => o.id === oid)?.text || oid)
                            .map((txt, i) => (
                              <span key={i} className="inline-block me-2">
                                <RichTextMath text={txt} />
                              </span>
                            ))
                        ) : q.type === 'true_false' ? (
                          String(ans?.booleanAnswer ?? '—')
                        ) : q.type === 'matching' ? (
                          Object.entries(ans?.matchingSelections || {})
                            .map(([pairId, right]) => {
                              const left =
                                q.matchingPairs?.find((p) => p.id === pairId)?.left || pairId;
                              return `${left} → ${right}`;
                            })
                            .join(' | ') || '—'
                        ) : (
                          ans?.textAnswer || '—'
                        )}
                      </div>
                      {q.explanation && (
                        <div className="text-slate-600 pt-1 border-t border-slate-200">
                          <RichTextMath text={q.explanation} />
                        </div>
                      )}
                      {manualGrade?.feedback && (
                        <div className="text-blue-800 pt-1 border-t border-slate-200">
                          <span className="font-semibold">{t.teacher.teacherFeedback}: </span>
                          {manualGrade.feedback}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* PRINT PORTAL: OFFICIAL STUDENT GRADE TRANSCRIPT */}
      {showTranscriptModal &&
        createPortal(
          <div
            dir={dir}
            className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/75 p-4 print:static print:overflow-visible print:bg-white print:p-0"
          >
            <div className="mx-auto max-w-4xl rounded-xl border border-slate-200 bg-white shadow-xl print:max-w-none print:rounded-none print:border-0 print:shadow-none">
              <div className="no-print flex items-center justify-between border-b border-slate-200 bg-slate-50 px-6 py-4 rounded-t-xl">
                <h3 className="text-sm font-bold text-slate-900">
                  {t.enhancements.transcriptTitle}
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-800"
                  >
                    <Printer className="h-4 w-4" />
                    <span>{t.common.printPdf}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowTranscriptModal(false)}
                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:text-slate-800"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="p-8 space-y-6 print:p-4">
                {/* Official Letterhead */}
                <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
                  <div className="flex items-center gap-3">
                    {institutionSettings?.institutionLogoUrl && (
                      <img
                        src={institutionSettings.institutionLogoUrl}
                        alt=""
                        className="h-14 w-14 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-0.5"
                      />
                    )}
                    <div>
                      <p className="text-xs font-semibold text-indigo-800">{effectiveBrandName}</p>
                      <h1 className="text-xl font-bold text-slate-900 mt-1">
                        {t.enhancements.transcriptTitle}
                      </h1>
                      <p className="text-xs text-slate-500 mt-0.5">{effectiveBrandSubtitle}</p>
                    </div>
                  </div>
                  <div className="text-end text-xs text-slate-600 tabular-nums space-y-0.5">
                    <div>
                      {t.gradebookExport.dateLabel}:{' '}
                      <span dir="ltr" className="font-mono">
                        {new Date().toLocaleDateString()}
                      </span>
                    </div>
                    {currentUser.studentCode && (
                      <div dir="ltr" className="font-mono font-bold text-slate-900">
                        {currentUser.studentCode}
                      </div>
                    )}
                  </div>
                </div>

                {/* Student Identity */}
                <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-4">
                  <div>
                    <span className="text-slate-500 block">{t.roles.student}</span>
                    <span className="font-bold text-slate-900">{currentUser.fullName}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">{t.admin.departments}</span>
                    <span className="font-semibold text-slate-800">{myDept?.name || '—'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">{t.admin.stageLabel}</span>
                    <span className="font-semibold text-slate-800">{myStage?.name || '—'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">{t.admin.sectionLabel}</span>
                    <span className="font-semibold text-slate-800">{mySection?.name || '—'}</span>
                  </div>
                </div>

                {/* Released Grades Table */}
                <table className="w-full border-collapse border border-slate-300 text-xs">
                  <thead className="bg-slate-100 text-slate-800 font-semibold">
                    <tr>
                      <th className="border border-slate-300 px-3 py-2 text-start">
                        {t.analytics.subject}
                      </th>
                      <th className="border border-slate-300 px-3 py-2 text-start">
                        {t.analytics.examTitle}
                      </th>
                      <th className="border border-slate-300 px-3 py-2 text-end">
                        {t.teacher.totalScore}
                      </th>
                      <th className="border border-slate-300 px-3 py-2 text-end">%</th>
                      <th className="border border-slate-300 px-3 py-2 text-center">
                        {t.common.status}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {releasedSubmissions.map((sub) => {
                      const ex = examMap.get(sub.examId);
                      const subj = ex ? subjectMap.get(ex.subjectId) : undefined;
                      return (
                        <tr key={sub.id}>
                          <td className="border border-slate-300 px-3 py-2 font-medium">
                            {subj?.name || '—'}
                          </td>
                          <td className="border border-slate-300 px-3 py-2">
                            {ex?.title || sub.examId}
                          </td>
                          <td
                            dir="ltr"
                            className="border border-slate-300 px-3 py-2 text-end font-mono tabular-nums"
                          >
                            {sub.totalScore} / {sub.maxPossibleScore}
                          </td>
                          <td
                            dir="ltr"
                            className="border border-slate-300 px-3 py-2 text-end font-mono font-bold tabular-nums"
                          >
                            {sub.percentage}%
                          </td>
                          <td className="border border-slate-300 px-3 py-2 text-center font-semibold">
                            {sub.status === 'pending_review'
                              ? t.common.pendingReview
                              : sub.passed
                                ? t.common.passed
                                : t.common.failed}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                {/* Overall Summary + QR Verification + Seal */}
                <div className="flex flex-wrap items-end justify-between gap-6 pt-4 border-t border-slate-300">
                  <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-xs space-y-1">
                    <div className="font-bold text-indigo-950">
                      {t.enhancements.overallMastery}:{' '}
                      <span dir="ltr" className="font-mono">
                        {masteryStats?.overallAvg ?? 0}%
                      </span>
                    </div>
                    <div className="text-slate-700 tabular-nums">
                      {t.common.passed}: {masteryStats?.passedCount ?? 0} /{' '}
                      {masteryStats?.totalReleased ?? 0}
                    </div>
                  </div>
                  {releasedSubmissions[0] && (() => {
                    const refSub = releasedSubmissions[0];
                    const refCode =
                      refSub.verificationCode ||
                      computeSubmissionVerificationCode(
                        refSub.id,
                        refSub.studentId,
                        refSub.totalScore
                      );
                    const qrUri = buildQrSvgDataUri(
                      `${typeof window !== 'undefined' ? window.location.origin : ''}/?verify=${encodeURIComponent(refSub.id)}&code=${encodeURIComponent(refCode)}`,
                      112
                    );
                    return (
                      <div className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px]">
                        <img src={qrUri} alt="QR Verification" className="h-14 w-14 rounded bg-white p-0.5 border border-slate-200" />
                        <div className="space-y-0.5">
                          <div className="font-semibold text-emerald-800">
                            {t.enhancements.qrVerifiedLabel}
                          </div>
                          <div dir="ltr" className="font-mono text-slate-700 font-bold">
                            {refCode}
                          </div>
                          <div dir="ltr" className="font-mono text-[10px] text-slate-500">
                            {refSub.id}
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                  <div className="text-center space-y-6 text-xs text-slate-700">
                    <div className="font-semibold">{t.enhancements.officialSealText}</div>
                    <div className="w-48 border-b border-slate-500 pt-4" />
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* PRINT PORTAL: PER-EXAM SCORE CERTIFICATE / SLIP */}
      {certificateSubmission &&
        (() => {
          const ex = examMap.get(certificateSubmission.examId);
          const subj = ex ? subjectMap.get(ex.subjectId) : undefined;
          return createPortal(
            <div
              dir={dir}
              className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/75 p-4 print:static print:overflow-visible print:bg-white print:p-0"
            >
              <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white shadow-xl print:max-w-none print:rounded-none print:border-0 print:shadow-none">
                <div className="no-print flex items-center justify-between border-b border-slate-200 bg-slate-50 px-6 py-4 rounded-t-xl">
                  <h3 className="text-sm font-bold text-slate-900">
                    {t.enhancements.certificateTitle}
                  </h3>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      <Printer className="h-4 w-4" />
                      <span>{t.common.printPdf}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCertificateSubmission(null)}
                      className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:text-slate-800"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="p-8 space-y-6 print:p-6">
                  <div className="rounded-2xl border-4 border-double border-slate-800 p-6 space-y-6">
                    <div className="text-center space-y-1.5 border-b border-slate-200 pb-4">
                      {institutionSettings?.institutionLogoUrl && (
                        <img
                          src={institutionSettings.institutionLogoUrl}
                          alt=""
                          className="mx-auto h-14 w-14 rounded-lg border border-slate-200 bg-white object-contain p-0.5"
                        />
                      )}
                      <p className="text-xs font-bold uppercase tracking-wider text-sky-800">
                        {effectiveBrandName}
                      </p>
                      <h1 className="text-2xl font-bold text-slate-900">
                        {t.enhancements.certificateTitle}
                      </h1>
                      <p className="text-xs text-slate-500">
                        {subj?.name || '—'} · {ex?.title || certificateSubmission.examId}
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-4 text-xs">
                      <div>
                        <span className="text-slate-500 block">{t.roles.student}</span>
                        <span className="text-sm font-bold text-slate-900">
                          {currentUser.fullName}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">{t.gradebookExport.colStudentCode}</span>
                        <span dir="ltr" className="text-sm font-mono font-bold text-slate-900">
                          {currentUser.studentCode || `@${currentUser.username}`}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">{t.admin.departments}</span>
                        <span className="font-semibold text-slate-800">
                          {[myDept?.name, myStage?.name, mySection?.name]
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">
                          {t.gradebookExport.colSubmittedAt}
                        </span>
                        <span dir="ltr" className="font-mono text-slate-800">
                          {certificateSubmission.submittedAt
                            ? new Date(certificateSubmission.submittedAt).toLocaleString()
                            : '—'}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-center">
                      <div>
                        <div className="text-[11px] text-slate-500">{t.teacher.totalScore}</div>
                        <div dir="ltr" className="mt-1 font-mono text-lg font-bold text-slate-900">
                          {certificateSubmission.totalScore} /{' '}
                          {certificateSubmission.maxPossibleScore}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">%</div>
                        <div dir="ltr" className="mt-1 font-mono text-lg font-bold text-sky-800">
                          {certificateSubmission.percentage}%
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">{t.common.status}</div>
                        <div
                          className={`mt-1 text-base font-bold ${
                            certificateSubmission.passed ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {certificateSubmission.passed ? t.common.passed : t.common.failed}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-end justify-between gap-4 pt-4 text-xs text-slate-600">
                      <div>
                        {t.gradebookExport.dateLabel}:{' '}
                        <span dir="ltr" className="font-mono">
                          {new Date().toLocaleDateString()}
                        </span>
                      </div>
                      {(() => {
                        const code =
                          certificateSubmission.verificationCode ||
                          computeSubmissionVerificationCode(
                            certificateSubmission.id,
                            certificateSubmission.studentId,
                            certificateSubmission.totalScore
                          );
                        const qrUri = buildQrSvgDataUri(
                          `${typeof window !== 'undefined' ? window.location.origin : ''}/?verify=${encodeURIComponent(certificateSubmission.id)}&code=${encodeURIComponent(code)}`,
                          112
                        );
                        return (
                          <div className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                            <img
                              src={qrUri}
                              alt="QR"
                              className="h-14 w-14 rounded border border-slate-200 bg-white p-0.5"
                            />
                            <div className="space-y-0.5 text-[11px]">
                              <div className="font-bold text-emerald-800">
                                {t.enhancements.qrVerifiedLabel}
                              </div>
                              <div dir="ltr" className="font-mono font-bold text-slate-900">
                                {code}
                              </div>
                              <div dir="ltr" className="font-mono text-[10px] text-slate-500">
                                {certificateSubmission.id}
                              </div>
                            </div>
                          </div>
                        );
                      })()}
                      <div className="text-center space-y-5">
                        <div className="font-semibold text-slate-800">
                          {t.enhancements.officialSealText}
                        </div>
                        <div className="w-44 border-b border-slate-500" />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>,
            document.body
          );
        })()}

      {/* CERTIFICATE VERIFICATION LOOKUP MODAL */}
      {showVerifyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div className="flex items-center gap-2">
                <QrCode className="h-5 w-5 text-emerald-700" />
                <h3 className="text-sm font-bold text-slate-900">
                  {t.enhancements.verifyModalTitle}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowVerifyModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleRunVerifyLookup} className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {t.enhancements.verifySubmissionIdLabel}
                </label>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={verifySubId}
                  onChange={(e) => setVerifySubId(e.target.value)}
                  placeholder="sub-..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {t.enhancements.verifyCodeInputLabel}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={verifyCodeInput}
                  onChange={(e) => setVerifyCodeInput(e.target.value)}
                  placeholder="ZE-..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
                />
              </div>
              {verifyResult && (
                <div
                  className={`rounded-lg border p-3 space-y-1.5 ${
                    verifyResult.valid
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                      : 'border-red-200 bg-red-50 text-red-900'
                  }`}
                >
                  <p className="font-bold">
                    {verifyResult.valid
                      ? t.enhancements.verifyValidMsg
                      : t.enhancements.verifyInvalidMsg}
                  </p>
                  {verifyResult.valid && verifyResult.studentName && (
                    <div className="space-y-0.5 text-[11px]">
                      <div>
                        {t.roles.student}: <strong>{verifyResult.studentName}</strong>
                      </div>
                      <div>
                        {t.analytics.examTitle}: {verifyResult.examTitle} (
                        {verifyResult.subjectName || '—'})
                      </div>
                      <div dir="ltr" className="font-mono font-bold">
                        {verifyResult.totalScore} / {verifyResult.maxPossibleScore} (
                        {verifyResult.percentage}%)
                      </div>
                    </div>
                  )}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowVerifyModal(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 font-medium text-slate-700"
                >
                  {t.common.close}
                </button>
                <button
                  type="submit"
                  disabled={verifyBusy}
                  className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  {t.enhancements.verifyCheckBtn}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
