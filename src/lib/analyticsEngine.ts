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
  QuestionType,
  Subject,
  Submission,
  User,
} from '../types/schema';
import { evaluateAutoQuestion, isManualQuestion } from './gradingEngine';
import {
  computeStudentSubjectWeightedGrade,
  mergeInstitutionSettings,
  resolveGradeBand,
} from './weightedGradebook';

export interface AnalyticsFilterOptions {
  departmentId: string;
  subjectId: string;
  examId: string;
  assessmentType: 'all' | AssessmentType;
}

export interface GradeBandMetric {
  id: string;
  label: string;
  gradeCode: string;
  min: number;
  max: number;
  count: number;
  percentOfTotal: number;
  isPassingBand: boolean;
}

export interface AnalyticsSummary {
  totalCompleted: number;
  inProgressCount: number;
  gradedCount: number;
  pendingReviewCount: number;
  passedCount: number;
  failedCount: number;
  passRate: number;
  meanScore: number;
  medianScore: number;
  stdDev: number;
  minScore: number;
  maxScore: number;
  avgCompletionMinutes: number;
  totalViolations: number;
  submissionsWithViolations: number;
  manualSubmissions: number;
  timeExpiredSubmissions: number;
  maxViolationsSubmissions: number;
  scopedExamsCount: number;
  scopedQuestionsCount: number;
}

export interface ExamPassMetric {
  exam: Exam;
  subjectName: string;
  departmentName: string;
  attemptsCount: number;
  passedCount: number;
  failedCount: number;
  pendingCount: number;
  passRate: number;
  meanScore: number;
  medianScore: number;
  avgMinutes: number;
  violationCount: number;
}

export interface SubjectPassMetric {
  subject: Subject;
  departmentName: string;
  examsCount: number;
  questionsCount: number;
  attemptsCount: number;
  passedCount: number;
  passRate: number;
  meanScore: number;
}

export type DifficultyCalibrationState =
  | 'aligned'
  | 'harder_than_tagged'
  | 'easier_than_tagged'
  | 'insufficient_data';

export interface DifficultyTierMetric {
  difficulty: DifficultyLevel;
  bankQuestionCount: number;
  evaluatedQuestionCount: number;
  totalAttempts: number;
  correctRate: number;
  missRate: number;
  avgScorePercent: number;
  calibration: DifficultyCalibrationState;
}

export interface QuestionDifficultyMetric {
  question: Question;
  subjectName: string;
  type: QuestionType;
  taggedDifficulty: DifficultyLevel;
  observedDifficulty: DifficultyLevel | 'no_data';
  attempts: number;
  unansweredCount: number;
  correctCount: number;
  missCount: number;
  facilityIndex: number; // % correct (0-100)
  missRate: number; // % missed (0-100)
  avgEarnedPoints: number;
  avgScorePercent: number;
  discriminationIndex: number | null; // Upper 27% vs Lower 27% (-1.00 to +1.00)
}

export interface ComprehensiveAnalyticsReport {
  summary: AnalyticsSummary;
  gradeDistribution: GradeBandMetric[];
  examBreakdown: ExamPassMetric[];
  subjectBreakdown: SubjectPassMetric[];
  difficultyTiers: DifficultyTierMetric[];
  questionMetrics: QuestionDifficultyMetric[];
}

function round1(val: number): number {
  return Number(val.toFixed(1));
}

function round2(val: number): number {
  return Number(val.toFixed(2));
}

function computeMedian(sortedValues: number[]): number {
  if (sortedValues.length === 0) return 0;
  const mid = Math.floor(sortedValues.length / 2);
  if (sortedValues.length % 2 === 0) {
    return round1((sortedValues[mid - 1] + sortedValues[mid]) / 2);
  }
  return round1(sortedValues[mid]);
}

function computeStdDev(values: number[], mean: number): number {
  if (values.length <= 1) return 0;
  const variance =
    values.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / values.length;
  return round1(Math.sqrt(variance));
}

function getCalibrationState(
  tagged: DifficultyLevel,
  correctRate: number,
  attempts: number
): DifficultyCalibrationState {
  if (attempts < 3) return 'insufficient_data';
  if (tagged === 'easy') {
    return correctRate < 50 ? 'harder_than_tagged' : 'aligned';
  }
  if (tagged === 'medium') {
    if (correctRate < 35) return 'harder_than_tagged';
    if (correctRate > 82) return 'easier_than_tagged';
    return 'aligned';
  }
  // hard
  return correctRate > 65 ? 'easier_than_tagged' : 'aligned';
}

function getObservedDifficulty(
  facilityIndex: number,
  attempts: number
): DifficultyLevel | 'no_data' {
  if (attempts === 0) return 'no_data';
  if (facilityIndex >= 75) return 'easy';
  if (facilityIndex >= 40) return 'medium';
  return 'hard';
}

export function computeComprehensiveAnalytics(params: {
  departments: Department[];
  subjects: Subject[];
  questions: Question[];
  exams: Exam[];
  submissions: Submission[];
  filters: AnalyticsFilterOptions;
}): ComprehensiveAnalyticsReport {
  const { departments, subjects, questions, exams, submissions, filters } = params;

  const deptMap = new Map(departments.map((d) => [d.id, d]));
  const subjectMap = new Map(subjects.map((s) => [s.id, s]));
  const questionMap = new Map(questions.map((q) => [q.id, q]));

  // Scope subjects
  const scopedSubjects = subjects.filter((s) => {
    if (filters.departmentId !== 'all' && s.departmentId !== filters.departmentId) {
      return false;
    }
    if (filters.subjectId !== 'all' && s.id !== filters.subjectId) {
      return false;
    }
    return true;
  });
  const scopedSubjectIds = new Set(scopedSubjects.map((s) => s.id));

  // Scope exams
  const scopedExams = exams.filter((ex) => {
    if (filters.departmentId !== 'all' && ex.departmentId !== filters.departmentId) {
      return false;
    }
    if (filters.subjectId !== 'all' && ex.subjectId !== filters.subjectId) {
      return false;
    }
    if (filters.assessmentType !== 'all' && ex.assessmentType !== filters.assessmentType) {
      return false;
    }
    if (filters.examId !== 'all' && ex.id !== filters.examId) {
      return false;
    }
    return true;
  });
  const scopedExamMap = new Map(scopedExams.map((ex) => [ex.id, ex]));

  // Scope questions
  const scopedQuestions = questions.filter((q) => {
    if (filters.examId !== 'all') {
      const targetExam = scopedExamMap.get(filters.examId);
      if (!targetExam) return false;
      if (targetExam.questionIds.length > 0) {
        return targetExam.questionIds.includes(q.id);
      }
      return q.subjectId === targetExam.subjectId;
    }
    if (filters.subjectId !== 'all') {
      return q.subjectId === filters.subjectId;
    }
    if (filters.departmentId !== 'all') {
      return scopedSubjectIds.has(q.subjectId);
    }
    return true;
  });

  // Scope submissions
  const scopedSubmissions = submissions.filter((s) => scopedExamMap.has(s.examId));
  const inProgressCount = scopedSubmissions.filter((s) => s.status === 'in_progress').length;
  const completedSubmissions = scopedSubmissions.filter((s) => s.status !== 'in_progress');

  const gradedSubs = completedSubmissions.filter((s) => s.status === 'graded');
  const pendingSubs = completedSubmissions.filter(
    (s) => s.status === 'pending_review' || s.status === 'submitted'
  );

  const totalCompleted = completedSubmissions.length;
  const passedCount = completedSubmissions.filter((s) => s.passed).length;
  const failedCount = totalCompleted - passedCount;
  const passRate = totalCompleted > 0 ? round1((passedCount / totalCompleted) * 100) : 0;

  const scores = completedSubmissions.map((s) => s.percentage).sort((a, b) => a - b);
  const meanScore =
    scores.length > 0 ? round1(scores.reduce((sum, v) => sum + v, 0) / scores.length) : 0;
  const medianScore = computeMedian(scores);
  const stdDev = computeStdDev(scores, meanScore);
  const minScore = scores.length > 0 ? round1(scores[0]) : 0;
  const maxScore = scores.length > 0 ? round1(scores[scores.length - 1]) : 0;

  const durations = completedSubmissions
    .map((s) => {
      if (!s.submittedAt) return 0;
      const mins = Math.round(
        (new Date(s.submittedAt).getTime() - new Date(s.startedAt).getTime()) / 60_000
      );
      return Math.max(1, mins);
    })
    .filter((d) => d > 0);
  const avgCompletionMinutes =
    durations.length > 0
      ? Math.round(durations.reduce((sum, d) => sum + d, 0) / durations.length)
      : 0;

  const totalViolations = completedSubmissions.reduce(
    (sum, s) => sum + s.violations.length,
    0
  );
  const submissionsWithViolations = completedSubmissions.filter(
    (s) => s.violations.length > 0
  ).length;

  let manualSubmissions = 0;
  let timeExpiredSubmissions = 0;
  let maxViolationsSubmissions = 0;
  for (const s of completedSubmissions) {
    if (s.autoSubmittedReason === 'time_expired') timeExpiredSubmissions++;
    else if (s.autoSubmittedReason === 'max_violations') maxViolationsSubmissions++;
    else manualSubmissions++;
  }

  // Grade Distribution (7 bands)
  const gradeDistribution: GradeBandMetric[] = [
    { id: 'f', label: '0–39%', gradeCode: 'F', min: 0, max: 39.99, count: 0, percentOfTotal: 0, isPassingBand: false },
    { id: 'd', label: '40–49%', gradeCode: 'D', min: 40, max: 49.99, count: 0, percentOfTotal: 0, isPassingBand: false },
    { id: 'c', label: '50–59%', gradeCode: 'C', min: 50, max: 59.99, count: 0, percentOfTotal: 0, isPassingBand: true },
    { id: 'c_plus', label: '60–69%', gradeCode: 'C+', min: 60, max: 69.99, count: 0, percentOfTotal: 0, isPassingBand: true },
    { id: 'b', label: '70–79%', gradeCode: 'B', min: 70, max: 79.99, count: 0, percentOfTotal: 0, isPassingBand: true },
    { id: 'b_plus', label: '80–89%', gradeCode: 'B+', min: 80, max: 89.99, count: 0, percentOfTotal: 0, isPassingBand: true },
    { id: 'a', label: '90–100%', gradeCode: 'A', min: 90, max: 100.1, count: 0, percentOfTotal: 0, isPassingBand: true },
  ];

  for (const s of completedSubmissions) {
    const pct = Math.max(0, Math.min(100, s.percentage));
    const band = gradeDistribution.find((b) => pct >= b.min && pct <= b.max);
    if (band) band.count++;
  }
  for (const band of gradeDistribution) {
    band.percentOfTotal =
      totalCompleted > 0 ? round1((band.count / totalCompleted) * 100) : 0;
  }

  // Per-Exam Breakdown
  const examBreakdown: ExamPassMetric[] = scopedExams
    .map((ex) => {
      const exSubs = completedSubmissions.filter((s) => s.examId === ex.id);
      const exScores = exSubs.map((s) => s.percentage).sort((a, b) => a - b);
      const exPassed = exSubs.filter((s) => s.passed).length;
      const exPending = exSubs.filter(
        (s) => s.status === 'pending_review' || s.status === 'submitted'
      ).length;
      const exDurations = exSubs
        .map((s) =>
          s.submittedAt
            ? Math.max(
                1,
                Math.round(
                  (new Date(s.submittedAt).getTime() - new Date(s.startedAt).getTime()) / 60_000
                )
              )
            : 0
        )
        .filter((d) => d > 0);
      const subject = subjectMap.get(ex.subjectId);
      const dept = deptMap.get(ex.departmentId);

      return {
        exam: ex,
        subjectName: subject?.name || '—',
        departmentName: dept?.name || '—',
        attemptsCount: exSubs.length,
        passedCount: exPassed,
        failedCount: exSubs.length - exPassed,
        pendingCount: exPending,
        passRate: exSubs.length > 0 ? round1((exPassed / exSubs.length) * 100) : 0,
        meanScore:
          exScores.length > 0
            ? round1(exScores.reduce((sum, v) => sum + v, 0) / exScores.length)
            : 0,
        medianScore: computeMedian(exScores),
        avgMinutes:
          exDurations.length > 0
            ? Math.round(exDurations.reduce((a, b) => a + b, 0) / exDurations.length)
            : 0,
        violationCount: exSubs.reduce((sum, s) => sum + s.violations.length, 0),
      };
    })
    .sort((a, b) => b.attemptsCount - a.attemptsCount || b.passRate - a.passRate);

  // Per-Subject Breakdown
  const subjectBreakdown: SubjectPassMetric[] = scopedSubjects
    .map((sub) => {
      const subExams = scopedExams.filter((ex) => ex.subjectId === sub.id);
      const subExamIds = new Set(subExams.map((ex) => ex.id));
      const subSubs = completedSubmissions.filter((s) => subExamIds.has(s.examId));
      const subPassed = subSubs.filter((s) => s.passed).length;
      const subQuestions = questions.filter((q) => q.subjectId === sub.id);
      const dept = deptMap.get(sub.departmentId);

      return {
        subject: sub,
        departmentName: dept?.name || '—',
        examsCount: subExams.length,
        questionsCount: subQuestions.length,
        attemptsCount: subSubs.length,
        passedCount: subPassed,
        passRate: subSubs.length > 0 ? round1((subPassed / subSubs.length) * 100) : 0,
        meanScore:
          subSubs.length > 0
            ? round1(
                subSubs.reduce((sum, s) => sum + s.percentage, 0) / subSubs.length
              )
            : 0,
      };
    })
    .filter((row) => row.examsCount > 0 || row.questionsCount > 0 || row.attemptsCount > 0)
    .sort((a, b) => b.attemptsCount - a.attemptsCount);

  // Per-Question Item & Discrimination Accumulation
  interface QuestionAccumulator {
    question: Question;
    attempts: number;
    unansweredCount: number;
    correctCount: number;
    earnedSum: number;
    observations: { studentScorePct: number; ratioEarned: number; isCorrect: boolean }[];
  }

  const qAccum = new Map<string, QuestionAccumulator>();

  // Seed with scoped questions so even unattempted bank questions can be tracked in tiers
  for (const q of scopedQuestions) {
    qAccum.set(q.id, {
      question: q,
      attempts: 0,
      unansweredCount: 0,
      correctCount: 0,
      earnedSum: 0,
      observations: [],
    });
  }

  for (const s of completedSubmissions) {
    const ex = scopedExamMap.get(s.examId);
    for (const qId of s.orderedQuestionIds) {
      const q = questionMap.get(qId);
      if (!q) continue;
      let acc = qAccum.get(qId);
      if (!acc) {
        acc = {
          question: q,
          attempts: 0,
          unansweredCount: 0,
          correctCount: 0,
          earnedSum: 0,
          observations: [],
        };
        qAccum.set(qId, acc);
      }

      acc.attempts++;
      const ans = s.answers[qId];

      if (isManualQuestion(q.type)) {
        const hasText = Boolean(ans?.textAnswer?.trim());
        if (!hasText) acc.unansweredCount++;
        const mg = s.manualGrades[qId];
        const earned = mg ? Math.max(0, mg.score) : 0;
        const isCorrect = mg ? earned >= q.points * 0.5 : false;
        if (isCorrect) acc.correctCount++;
        acc.earnedSum += earned;
        acc.observations.push({
          studentScorePct: s.percentage,
          ratioEarned: q.points > 0 ? Math.min(1, earned / q.points) : 0,
          isCorrect,
        });
      } else {
        const res = evaluateAutoQuestion(q, ans, ex?.negativeMarkingPenalty || 0);
        if (!res.isAttempted) acc.unansweredCount++;
        if (res.isCorrect) acc.correctCount++;
        const nonNegEarned = Math.max(0, res.earned);
        acc.earnedSum += nonNegEarned;
        acc.observations.push({
          studentScorePct: s.percentage,
          ratioEarned: q.points > 0 ? Math.min(1, nonNegEarned / q.points) : 0,
          isCorrect: res.isCorrect,
        });
      }
    }
  }

  const questionMetrics: QuestionDifficultyMetric[] = Array.from(qAccum.values())
    .filter((acc) => acc.attempts > 0)
    .map((acc) => {
      const { question, attempts, unansweredCount, correctCount, earnedSum, observations } = acc;
      const missCount = attempts - correctCount;
      const facilityIndex = Math.round((correctCount / attempts) * 100);
      const missRate = 100 - facilityIndex;
      const avgEarnedPoints = round2(earnedSum / attempts);
      const avgScorePercent =
        question.points > 0 ? round1((avgEarnedPoints / question.points) * 100) : 0;

      // Kelley 27% Discrimination Index when >= 4 attempts
      let discriminationIndex: number | null = null;
      if (observations.length >= 4) {
        const sorted = [...observations].sort(
          (a, b) => b.studentScorePct - a.studentScorePct
        );
        const groupSize = Math.max(1, Math.round(sorted.length * 0.27));
        const upper = sorted.slice(0, groupSize);
        const lower = sorted.slice(sorted.length - groupSize);
        const upperAvg =
          upper.reduce((sum, o) => sum + o.ratioEarned, 0) / upper.length;
        const lowerAvg =
          lower.reduce((sum, o) => sum + o.ratioEarned, 0) / lower.length;
        discriminationIndex = round2(upperAvg - lowerAvg);
      }

      return {
        question,
        subjectName: subjectMap.get(question.subjectId)?.name || '—',
        type: question.type,
        taggedDifficulty: question.difficulty,
        observedDifficulty: getObservedDifficulty(facilityIndex, attempts),
        attempts,
        unansweredCount,
        correctCount,
        missCount,
        facilityIndex,
        missRate,
        avgEarnedPoints,
        avgScorePercent,
        discriminationIndex,
      };
    })
    .sort((a, b) => b.missRate - a.missRate || b.attempts - a.attempts);

  // Difficulty Tier Calibration (easy / medium / hard)
  const tiers: DifficultyLevel[] = ['easy', 'medium', 'hard'];
  const difficultyTiers: DifficultyTierMetric[] = tiers.map((tier) => {
    const bankQuestions = Array.from(qAccum.values()).filter(
      (acc) => acc.question.difficulty === tier
    );
    const evaluated = bankQuestions.filter((acc) => acc.attempts > 0);
    const totalAttempts = evaluated.reduce((sum, acc) => sum + acc.attempts, 0);
    const totalCorrect = evaluated.reduce((sum, acc) => sum + acc.correctCount, 0);
    const totalEarned = evaluated.reduce((sum, acc) => sum + acc.earnedSum, 0);
    const totalPossible = evaluated.reduce(
      (sum, acc) => sum + acc.attempts * acc.question.points,
      0
    );

    const correctRate =
      totalAttempts > 0 ? round1((totalCorrect / totalAttempts) * 100) : 0;
    const missRate = totalAttempts > 0 ? round1(100 - correctRate) : 0;
    const avgScorePercent =
      totalPossible > 0 ? round1((totalEarned / totalPossible) * 100) : 0;

    return {
      difficulty: tier,
      bankQuestionCount: bankQuestions.length,
      evaluatedQuestionCount: evaluated.length,
      totalAttempts,
      correctRate,
      missRate,
      avgScorePercent,
      calibration: getCalibrationState(tier, correctRate, totalAttempts),
    };
  });

  return {
    summary: {
      totalCompleted,
      inProgressCount,
      gradedCount: gradedSubs.length,
      pendingReviewCount: pendingSubs.length,
      passedCount,
      failedCount,
      passRate,
      meanScore,
      medianScore,
      stdDev,
      minScore,
      maxScore,
      avgCompletionMinutes,
      totalViolations,
      submissionsWithViolations,
      manualSubmissions,
      timeExpiredSubmissions,
      maxViolationsSubmissions,
      scopedExamsCount: scopedExams.length,
      scopedQuestionsCount: scopedQuestions.length,
    },
    gradeDistribution,
    examBreakdown,
    subjectBreakdown,
    difficultyTiers,
      questionMetrics,
  };
}

export interface StudentAnalyticsRow {
  student: User;
  departmentName: string;
  stageName: string;
  sectionName: string;
  attemptsCount: number;
  passedCount: number;
  failedCount: number;
  pendingCount: number;
  passRate: number;
  meanScore: number | null;
  medianScore: number | null;
  bestScore: number | null;
  lowestScore: number | null;
  totalEarnedPoints: number;
  totalMaxPoints: number;
  weightedPercent: number | null;
  letterGrade: string;
  gpaPoints: number | null;
  attendanceRate: number | null;
  attendancePresent: number;
  attendanceLate: number;
  attendanceExcused: number;
  attendanceAbsent: number;
  attendanceTotal: number;
  totalViolations: number;
  lastSubmittedAt: string | null;
}

export interface InstitutionStudentAnalyticsSummary {
  totalStudents: number;
  activeStudents: number;
  studentsWithAttempts: number;
  totalCompletedAttempts: number;
  institutionMeanScore: number;
  institutionPassRate: number;
  avgGpa: number;
  avgAttendanceRate: number | null;
  totalViolations: number;
}

export interface InstitutionStudentAnalyticsReport {
  summary: InstitutionStudentAnalyticsSummary;
  rows: StudentAnalyticsRow[];
}

export function computeInstitutionStudentAnalytics(params: {
  users: User[];
  departments: Department[];
  stages?: AcademicStage[];
  sections?: ClassSection[];
  subjects: Subject[];
  exams: Exam[];
  submissions: Submission[];
  attendanceRecords?: AttendanceRecord[];
  institutionSettings?: InstitutionSettings;
  filters?: Partial<AnalyticsFilterOptions>;
}): InstitutionStudentAnalyticsReport {
  const {
    users,
    departments,
    stages = [],
    sections = [],
    subjects,
    exams,
    submissions,
    attendanceRecords = [],
    institutionSettings,
    filters,
  } = params;

  const deptFilter = filters?.departmentId && filters.departmentId !== 'all' ? filters.departmentId : null;
  const subjectFilter = filters?.subjectId && filters.subjectId !== 'all' ? filters.subjectId : null;
  const examFilter = filters?.examId && filters.examId !== 'all' ? filters.examId : null;
  const typeFilter = filters?.assessmentType && filters.assessmentType !== 'all' ? filters.assessmentType : null;

  const deptMap = new Map(departments.map((d) => [d.id, d]));
  const stageMap = new Map(stages.map((s) => [s.id, s]));
  const sectionMap = new Map(sections.map((s) => [s.id, s]));
  const settings = mergeInstitutionSettings(institutionSettings);

  const scopedExams = exams.filter((ex) => {
    if (deptFilter && ex.departmentId !== deptFilter) return false;
    if (subjectFilter && ex.subjectId !== subjectFilter) return false;
    if (examFilter && ex.id !== examFilter) return false;
    if (typeFilter && ex.assessmentType !== typeFilter) return false;
    return true;
  });
  const scopedExamIds = new Set(scopedExams.map((e) => e.id));

  const scopedStudents = users
    .filter((u) => {
      if (u.role !== 'student') return false;
      if (deptFilter && u.departmentId !== deptFilter) return false;
      return true;
    })
    .sort((a, b) => a.fullName.localeCompare(b.fullName));

  const completedByStudent = new Map<string, Submission[]>();
  for (const sub of submissions) {
    if (sub.status === 'in_progress') continue;
    if (!scopedExamIds.has(sub.examId)) continue;
    const list = completedByStudent.get(sub.studentId) || [];
    list.push(sub);
    completedByStudent.set(sub.studentId, list);
  }

  const scopedAttendance = attendanceRecords.filter((rec) => {
    if (subjectFilter && rec.subjectId !== subjectFilter) return false;
    return true;
  });
  const attendanceByStudent = new Map<string, AttendanceRecord[]>();
  for (const rec of scopedAttendance) {
    const list = attendanceByStudent.get(rec.studentId) || [];
    list.push(rec);
    attendanceByStudent.set(rec.studentId, list);
  }

  const rows: StudentAnalyticsRow[] = scopedStudents.map((stu) => {
    const stuSubs = completedByStudent.get(stu.id) || [];
    const stuAtt = attendanceByStudent.get(stu.id) || [];

    const gradedSubs = stuSubs.filter(
      (s) => s.status !== 'pending_review' && s.status !== 'submitted'
    );
    const pendingCount = stuSubs.length - gradedSubs.length;
    const passedCount = gradedSubs.filter((s) => s.passed).length;
    const failedCount = gradedSubs.filter((s) => !s.passed).length;
    const passRate =
      gradedSubs.length > 0 ? round1((passedCount / gradedSubs.length) * 100) : 0;

    const pcts = stuSubs.map((s) => s.percentage).sort((a, b) => a - b);
    const meanScore =
      pcts.length > 0
        ? round1(pcts.reduce((sum, p) => sum + p, 0) / pcts.length)
        : null;
    const medianScore = pcts.length > 0 ? computeMedian(pcts) : null;
    const bestScore = pcts.length > 0 ? round1(pcts[pcts.length - 1]) : null;
    const lowestScore = pcts.length > 0 ? round1(pcts[0]) : null;

    const totalEarnedPoints = round1(
      stuSubs.reduce((sum, s) => sum + (s.totalScore || 0), 0)
    );
    const totalMaxPoints = round1(
      stuSubs.reduce((sum, s) => sum + (s.maxPossibleScore || 0), 0)
    );

    const totalViolations = stuSubs.reduce(
      (sum, s) => sum + (s.violations?.length || 0),
      0
    );

    let lastSubmittedAt: string | null = null;
    for (const s of stuSubs) {
      if (!s.submittedAt) continue;
      if (!lastSubmittedAt || new Date(s.submittedAt).getTime() > new Date(lastSubmittedAt).getTime()) {
        lastSubmittedAt = s.submittedAt;
      }
    }

    const attPresent = stuAtt.filter((r) => r.status === 'present').length;
    const attLate = stuAtt.filter((r) => r.status === 'late').length;
    const attExcused = stuAtt.filter((r) => r.status === 'excused').length;
    const attAbsent = stuAtt.filter((r) => r.status === 'absent').length;
    const attTotal = stuAtt.length;
    const attendanceRate =
      attTotal > 0
        ? round1(((attPresent + attExcused + attLate * 0.75) / attTotal) * 100)
        : null;

    // Weighted GPA & Grade across student's active subjects in scope
    const relevantSubjectIds = new Set<string>();
    for (const s of stuSubs) {
      const ex = scopedExams.find((e) => e.id === s.examId);
      if (ex?.subjectId) relevantSubjectIds.add(ex.subjectId);
    }
    for (const r of stuAtt) {
      relevantSubjectIds.add(r.subjectId);
    }

    const subjectWeighteds: number[] = [];
    for (const subjId of relevantSubjectIds) {
      const subj = subjects.find((sj) => sj.id === subjId);
      if (!subj) continue;
      const wg = computeStudentSubjectWeightedGrade({
        studentId: stu.id,
        subjectId: subjId,
        exams: scopedExams,
        submissions: stuSubs,
        attendanceRecords: stuAtt,
        settings,
        releasedOnly: false,
      });
      if (wg.weightedPercent !== null) {
        subjectWeighteds.push(wg.weightedPercent);
      }
    }

    const weightedPercent =
      subjectWeighteds.length > 0
        ? round1(
            subjectWeighteds.reduce((sum, val) => sum + val, 0) /
              subjectWeighteds.length
          )
        : meanScore;

    const band =
      weightedPercent !== null
        ? resolveGradeBand(weightedPercent, settings.gradingScale)
        : null;

    return {
      student: stu,
      departmentName: stu.departmentId ? deptMap.get(stu.departmentId)?.name || '—' : '—',
      stageName: stu.stageId ? stageMap.get(stu.stageId)?.name || '—' : '—',
      sectionName: stu.sectionId ? sectionMap.get(stu.sectionId)?.name || '—' : '—',
      attemptsCount: stuSubs.length,
      passedCount,
      failedCount,
      pendingCount,
      passRate,
      meanScore,
      medianScore,
      bestScore,
      lowestScore,
      totalEarnedPoints,
      totalMaxPoints,
      weightedPercent,
      letterGrade: band ? band.label : '—',
      gpaPoints: band ? round2(band.gpaPoints) : null,
      attendanceRate,
      attendancePresent: attPresent,
      attendanceLate: attLate,
      attendanceExcused: attExcused,
      attendanceAbsent: attAbsent,
      attendanceTotal: attTotal,
      totalViolations,
      lastSubmittedAt,
    };
  });

  const assessedRows = rows.filter((r) => r.attemptsCount > 0 && r.meanScore !== null);
  const gpaRows = rows.filter((r) => r.gpaPoints !== null);
  const attRows = rows.filter((r) => r.attendanceRate !== null);

  const totalCompletedAttempts = rows.reduce((sum, r) => sum + r.attemptsCount, 0);
  const totalGraded = rows.reduce((sum, r) => sum + r.passedCount + r.failedCount, 0);
  const totalPassed = rows.reduce((sum, r) => sum + r.passedCount, 0);

  return {
    summary: {
      totalStudents: rows.length,
      activeStudents: rows.filter((r) => r.student.status === 'active').length,
      studentsWithAttempts: assessedRows.length,
      totalCompletedAttempts,
      institutionMeanScore:
        assessedRows.length > 0
          ? round1(
              assessedRows.reduce((sum, r) => sum + (r.meanScore || 0), 0) /
                assessedRows.length
            )
          : 0,
      institutionPassRate:
        totalGraded > 0 ? round1((totalPassed / totalGraded) * 100) : 0,
      avgGpa:
        gpaRows.length > 0
          ? round2(
              gpaRows.reduce((sum, r) => sum + (r.gpaPoints || 0), 0) / gpaRows.length
            )
          : 0,
      avgAttendanceRate:
        attRows.length > 0
          ? round1(
              attRows.reduce((sum, r) => sum + (r.attendanceRate || 0), 0) /
                attRows.length
            )
          : null,
      totalViolations: rows.reduce((sum, r) => sum + r.totalViolations, 0),
    },
    rows,
  };
}
