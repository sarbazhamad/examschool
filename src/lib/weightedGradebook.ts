import type {
  AttendanceRecord,
  Exam,
  GradingScaleBand,
  InstitutionSettings,
  Submission,
} from '../types/schema.ts';

export const DEFAULT_GRADING_SCALE: GradingScaleBand[] = [
  { label: 'A', minPercent: 90, gpaPoints: 4.0 },
  { label: 'B', minPercent: 80, gpaPoints: 3.0 },
  { label: 'C', minPercent: 70, gpaPoints: 2.0 },
  { label: 'D', minPercent: 60, gpaPoints: 1.0 },
  { label: 'E', minPercent: 50, gpaPoints: 0.5 },
  { label: 'F', minPercent: 0, gpaPoints: 0.0 },
];

export const DEFAULT_INSTITUTION_SETTINGS: InstitutionSettings = {
  institutionName: '',
  institutionSubtitle: '',
  institutionLogoUrl: '',
  gradingScale: DEFAULT_GRADING_SCALE,
  defaultWeights: {
    exam: 60,
    quiz: 20,
    assignment: 10,
    attendance: 10,
  },
};

export function mergeInstitutionSettings(
  incoming?: Partial<InstitutionSettings> | null
): InstitutionSettings {
  const scale =
    Array.isArray(incoming?.gradingScale) && incoming!.gradingScale.length > 0
      ? [...incoming!.gradingScale]
          .map((b) => ({
            label: String(b.label || '').trim() || 'A',
            minPercent: Number(b.minPercent) || 0,
            gpaPoints: Number(b.gpaPoints) || 0,
          }))
          .sort((a, b) => b.minPercent - a.minPercent)
      : DEFAULT_GRADING_SCALE;

  const dw = incoming?.defaultWeights;
  const weights = {
    exam: Math.max(0, Number(dw?.exam ?? DEFAULT_INSTITUTION_SETTINGS.defaultWeights.exam)),
    quiz: Math.max(0, Number(dw?.quiz ?? DEFAULT_INSTITUTION_SETTINGS.defaultWeights.quiz)),
    assignment: Math.max(
      0,
      Number(dw?.assignment ?? DEFAULT_INSTITUTION_SETTINGS.defaultWeights.assignment)
    ),
    attendance: Math.max(
      0,
      Number(dw?.attendance ?? DEFAULT_INSTITUTION_SETTINGS.defaultWeights.attendance)
    ),
  };

  return {
    institutionName: incoming?.institutionName?.trim() || '',
    institutionSubtitle: incoming?.institutionSubtitle?.trim() || '',
    institutionLogoUrl: incoming?.institutionLogoUrl?.trim() || '',
    gradingScale: scale,
    defaultWeights: weights,
  };
}

export function resolveGradeBand(
  percent: number,
  scale: GradingScaleBand[] = DEFAULT_GRADING_SCALE
): GradingScaleBand {
  const sorted = [...scale].sort((a, b) => b.minPercent - a.minPercent);
  for (const band of sorted) {
    if (percent >= band.minPercent) return band;
  }
  return sorted[sorted.length - 1] || { label: 'F', minPercent: 0, gpaPoints: 0 };
}

export interface WeightedSubjectSummary {
  subjectId: string;
  examAvg: number | null;
  quizAvg: number | null;
  assignmentAvg: number | null;
  attendanceRate: number | null;
  attendanceCounts: {
    present: number;
    late: number;
    excused: number;
    absent: number;
    total: number;
  };
  weightedPercent: number | null;
  letterGrade: string;
  gpaPoints: number;
  submissionCount: number;
}

export function computeStudentSubjectWeightedGrade(params: {
  studentId: string;
  subjectId: string;
  exams: Exam[];
  submissions: Submission[];
  attendanceRecords: AttendanceRecord[];
  settings?: InstitutionSettings;
  releasedOnly?: boolean;
}): WeightedSubjectSummary {
  const settings = mergeInstitutionSettings(params.settings);
  const subjectExams = params.exams.filter((e) => e.subjectId === params.subjectId);
  const examById = new Map(subjectExams.map((e) => [e.id, e]));

  // Pick best attempt per exam for the student
  const bestByExam = new Map<string, Submission>();
  for (const sub of params.submissions) {
    if (sub.studentId !== params.studentId || sub.status === 'in_progress') continue;
    const exam = examById.get(sub.examId);
    if (!exam) continue;
    if (params.releasedOnly && !exam.resultsReleased) continue;
    const prev = bestByExam.get(exam.id);
    if (!prev || sub.percentage > prev.percentage) {
      bestByExam.set(exam.id, sub);
    }
  }

  const buckets: Record<'exam' | 'quiz' | 'assignment', number[]> = {
    exam: [],
    quiz: [],
    assignment: [],
  };

  for (const [examId, sub] of bestByExam.entries()) {
    const ex = examById.get(examId);
    if (!ex) continue;
    buckets[ex.assessmentType || 'exam'].push(sub.percentage);
  }

  const avgOf = (arr: number[]): number | null =>
    arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1)) : null;

  const examAvg = avgOf(buckets.exam);
  const quizAvg = avgOf(buckets.quiz);
  const assignmentAvg = avgOf(buckets.assignment);

  const attRows = params.attendanceRecords.filter(
    (r) => r.studentId === params.studentId && r.subjectId === params.subjectId
  );
  const counts = {
    present: attRows.filter((r) => r.status === 'present').length,
    late: attRows.filter((r) => r.status === 'late').length,
    excused: attRows.filter((r) => r.status === 'excused').length,
    absent: attRows.filter((r) => r.status === 'absent').length,
    total: attRows.length,
  };
  const attendanceRate =
    counts.total > 0
      ? Number(
          (((counts.present + counts.excused + counts.late * 0.75) / counts.total) * 100).toFixed(1)
        )
      : null;

  const activeComponents: { val: number; weight: number }[] = [];
  if (examAvg !== null && settings.defaultWeights.exam > 0) {
    activeComponents.push({ val: examAvg, weight: settings.defaultWeights.exam });
  }
  if (quizAvg !== null && settings.defaultWeights.quiz > 0) {
    activeComponents.push({ val: quizAvg, weight: settings.defaultWeights.quiz });
  }
  if (assignmentAvg !== null && settings.defaultWeights.assignment > 0) {
    activeComponents.push({ val: assignmentAvg, weight: settings.defaultWeights.assignment });
  }
  if (attendanceRate !== null && settings.defaultWeights.attendance > 0) {
    activeComponents.push({ val: attendanceRate, weight: settings.defaultWeights.attendance });
  }

  const weightSum = activeComponents.reduce((sum, item) => sum + item.weight, 0);
  const weightedPercent =
    weightSum > 0
      ? Number(
          (
            activeComponents.reduce((sum, item) => sum + item.val * item.weight, 0) / weightSum
          ).toFixed(1)
        )
      : null;

  const band =
    weightedPercent !== null
      ? resolveGradeBand(weightedPercent, settings.gradingScale)
      : { label: '-', minPercent: 0, gpaPoints: 0 };

  return {
    subjectId: params.subjectId,
    examAvg,
    quizAvg,
    assignmentAvg,
    attendanceRate,
    attendanceCounts: counts,
    weightedPercent,
    letterGrade: band.label,
    gpaPoints: weightedPercent !== null ? band.gpaPoints : 0,
    submissionCount: bestByExam.size,
  };
}
