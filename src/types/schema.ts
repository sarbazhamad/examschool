export type LanguageCode = 'ckb' | 'kmr' | 'ar' | 'en';

export type PaperSize = 'A3' | 'A4' | 'A5';
export type PrintOrientation = 'portrait' | 'landscape';

export interface PrintSettings {
  paperSize: PaperSize;
  orientation: PrintOrientation;
}

export type UserRole = 'admin' | 'teacher' | 'student';

export type DifficultyLevel = 'easy' | 'medium' | 'hard';

export type AssessmentType = 'exam' | 'quiz' | 'assignment';

export type QuestionType =
  | 'mcq_single'
  | 'mcq_multi'
  | 'true_false'
  | 'fill_blank'
  | 'matching'
  | 'short_answer'
  | 'long_essay';

export type SubmissionStatus =
  | 'in_progress'
  | 'submitted'
  | 'pending_review'
  | 'graded';

export type AuditCategory = 'auth' | 'admin' | 'exam' | 'security' | 'grading';

export interface AcademicYear {
  id: string;
  name: string;
  isActive: boolean;
  startDate: string;
  endDate: string;
}

export interface Department {
  id: string;
  name: string;
  code: string;
  headName: string;
}

export interface Subject {
  id: string;
  name: string;
  code: string;
  departmentId: string;
  academicYearId: string;
}

export interface User {
  id: string;
  fullName: string;
  username: string;
  email: string;
  role: UserRole;
  isMainAdmin?: boolean;
  departmentId?: string;
  academicYearId?: string;
  assignedSubjectIds?: string[];
  studentCode?: string;
  status: 'active' | 'suspended';
  passwordHash?: string;
  createdAt: string;
}

export interface GeneratedCredential {
  fullName: string;
  role: UserRole;
  username: string;
  password: string;
  email: string;
  studentCode?: string;
}

export interface QuestionOption {
  id: string;
  text: string;
}

export interface MatchingPair {
  id: string;
  left: string;
  right: string;
}

export interface RubricCriterion {
  id: string;
  title: string;
  maxPoints: number;
  description: string;
}

export interface Question {
  id: string;
  subjectId: string;
  authorId: string;
  type: QuestionType;
  difficulty: DifficultyLevel;
  points: number;
  stem: string;
  imageUrl?: string;
  options?: QuestionOption[];
  correctOptionIds?: string[];
  correctBoolean?: boolean;
  acceptedAnswers?: string[];
  matchingPairs?: MatchingPair[];
  rubric?: RubricCriterion[];
  explanation?: string;
  createdAt: string;
}

export interface PoolConfig {
  easy: number;
  medium: number;
  hard: number;
}

export interface Exam {
  id: string;
  title: string;
  description: string;
  assessmentType: AssessmentType;
  subjectId: string;
  departmentId: string;
  academicYearId: string;
  teacherId: string;
  durationMinutes: number;
  passingScorePercent: number;
  attemptLimit: number;
  negativeMarkingPenalty: number;
  availableFrom: string;
  availableUntil: string;
  maxViolations: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  selectionMode: 'fixed' | 'pool_by_difficulty';
  questionIds: string[];
  poolConfig?: PoolConfig;
  resultsReleased: boolean;
  status: 'draft' | 'published' | 'archived';
  createdAt: string;
}

export interface StudentAnswer {
  selectedOptionIds?: string[];
  booleanAnswer?: boolean;
  textAnswer?: string;
  matchingSelections?: Record<string, string>;
  updatedAt: string;
}

export interface ViolationEvent {
  id: string;
  type: 'tab_switch' | 'window_blur' | 'context_menu' | 'clipboard_shortcut';
  timestamp: string;
  detail: string;
}

export interface ManualQuestionGrade {
  score: number;
  rubricScores?: Record<string, number>;
  feedback: string;
  gradedBy: string;
  gradedAt: string;
}

export interface Submission {
  id: string;
  examId: string;
  studentId: string;
  attemptNumber: number;
  status: SubmissionStatus;
  startedAt: string;
  expiresAt: string;
  submittedAt?: string;
  lastSyncedAt: string;
  orderedQuestionIds: string[];
  optionOrderMap: Record<string, string[]>;
  answers: Record<string, StudentAnswer>;
  flaggedQuestionIds: string[];
  violations: ViolationEvent[];
  autoScore: number;
  manualScore: number;
  totalScore: number;
  maxPossibleScore: number;
  percentage: number;
  passed: boolean;
  manualGrades: Record<string, ManualQuestionGrade>;
  autoSubmittedReason?: 'time_expired' | 'max_violations' | 'manual';
}

export interface AuditLog {
  id: string;
  timestamp: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  category: AuditCategory;
  target: string;
  details: string;
}

export interface SystemDatabase {
  academicYears: AcademicYear[];
  departments: Department[];
  subjects: Subject[];
  users: User[];
  questions: Question[];
  exams: Exam[];
  submissions: Submission[];
  auditLogs: AuditLog[];
}
