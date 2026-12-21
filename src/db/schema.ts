import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  text,
} from 'drizzle-orm/pg-core';
import type {
  AuditCategory,
  AssessmentType,
  DifficultyLevel,
  Exam,
  GradeAppeal,
  InstitutionLevel,
  ManualQuestionGrade,
  MatchingPair,
  PoolConfig,
  ProctorWarning,
  QuestionOption,
  QuestionType,
  RubricCriterion,
  StudentAnswer,
  Submission,
  SubmissionStatus,
  UserRole,
  ViolationEvent,
} from '../types/schema.ts';

export const academicYears = pgTable('academic_years', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  isActive: boolean('is_active').notNull().default(false),
  startDate: text('start_date').notNull(),
  endDate: text('end_date').notNull(),
});

export const departments = pgTable('departments', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  code: text('code').notNull(),
  headName: text('head_name').notNull(),
  institutionLevel: text('institution_level').$type<InstitutionLevel>(),
});

export const stages = pgTable('stages', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  code: text('code').notNull(),
  departmentId: text('department_id').notNull(),
  orderIndex: integer('order_index').notNull().default(1),
});

export const sections = pgTable('sections', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  code: text('code').notNull(),
  departmentId: text('department_id').notNull(),
  stageId: text('stage_id').notNull(),
});

export const subjects = pgTable('subjects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  code: text('code').notNull(),
  departmentId: text('department_id').notNull(),
  stageId: text('stage_id'),
  academicYearId: text('academic_year_id').notNull(),
});

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  uid: text('uid').unique(),
  fullName: text('full_name').notNull(),
  username: text('username').notNull().unique(),
  email: text('email').notNull().unique(),
  role: text('role').$type<UserRole>().notNull(),
  isMainAdmin: boolean('is_main_admin').notNull().default(false),
  departmentId: text('department_id'),
  stageId: text('stage_id'),
  sectionId: text('section_id'),
  academicYearId: text('academic_year_id'),
  assignedSubjectIds: jsonb('assigned_subject_ids').$type<string[]>(),
  assignedStageIds: jsonb('assigned_stage_ids').$type<string[]>(),
  assignedSectionIds: jsonb('assigned_section_ids').$type<string[]>(),
  studentCode: text('student_code'),
  status: text('status').$type<'active' | 'suspended'>().notNull().default('active'),
  passwordHash: text('password_hash'),
  encryptedVaultPassword: text('encrypted_vault_password'),
  createdAt: text('created_at').notNull(),
});

export const questions = pgTable('questions', {
  id: text('id').primaryKey(),
  subjectId: text('subject_id').notNull(),
  authorId: text('author_id').notNull(),
  type: text('type').$type<QuestionType>().notNull(),
  difficulty: text('difficulty').$type<DifficultyLevel>().notNull(),
  points: doublePrecision('points').notNull().default(2),
  stem: text('stem').notNull(),
  imageUrl: text('image_url'),
  options: jsonb('options').$type<QuestionOption[]>(),
  correctOptionIds: jsonb('correct_option_ids').$type<string[]>(),
  correctBoolean: boolean('correct_boolean'),
  acceptedAnswers: jsonb('accepted_answers').$type<string[]>(),
  matchingPairs: jsonb('matching_pairs').$type<MatchingPair[]>(),
  rubric: jsonb('rubric').$type<RubricCriterion[]>(),
  explanation: text('explanation'),
  tags: jsonb('tags').$type<string[]>(),
  createdAt: text('created_at').notNull(),
});

export const exams = pgTable('exams', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  assessmentType: text('assessment_type').$type<AssessmentType>().notNull().default('exam'),
  subjectId: text('subject_id').notNull(),
  departmentId: text('department_id').notNull().default(''),
  targetStageId: text('target_stage_id'),
  targetSectionIds: jsonb('target_section_ids').$type<string[]>().default([]),
  academicYearId: text('academic_year_id').notNull().default(''),
  teacherId: text('teacher_id').notNull(),
  durationMinutes: integer('duration_minutes').notNull(),
  passingScorePercent: doublePrecision('passing_score_percent').notNull().default(50),
  attemptLimit: integer('attempt_limit').notNull().default(1),
  negativeMarkingPenalty: doublePrecision('negative_marking_penalty').notNull().default(0),
  availableFrom: text('available_from').notNull(),
  availableUntil: text('available_until').notNull(),
  maxViolations: integer('max_violations').notNull().default(3),
  shuffleQuestions: boolean('shuffle_questions').notNull().default(false),
  shuffleOptions: boolean('shuffle_options').notNull().default(false),
  selectionMode: text('selection_mode').$type<Exam['selectionMode']>().notNull().default('fixed'),
  questionIds: jsonb('question_ids').$type<string[]>().notNull().default([]),
  poolConfig: jsonb('pool_config').$type<PoolConfig>(),
  blueprintTags: jsonb('blueprint_tags').$type<string[]>(),
  curvePoints: doublePrecision('curve_points').notNull().default(0),
  resultsReleased: boolean('results_released').notNull().default(false),
  status: text('status').$type<Exam['status']>().notNull().default('published'),
  accessPin: text('access_pin'),
  requireFullscreen: boolean('require_fullscreen').notNull().default(false),
  createdAt: text('created_at').notNull(),
});

export const submissions = pgTable('submissions', {
  id: text('id').primaryKey(),
  examId: text('exam_id').notNull(),
  studentId: text('student_id').notNull(),
  attemptNumber: integer('attempt_number').notNull(),
  status: text('status').$type<SubmissionStatus>().notNull(),
  startedAt: text('started_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  submittedAt: text('submitted_at'),
  lastSyncedAt: text('last_synced_at').notNull(),
  orderedQuestionIds: jsonb('ordered_question_ids').$type<string[]>().notNull().default([]),
  optionOrderMap: jsonb('option_order_map').$type<Record<string, string[]>>().notNull().default({}),
  answers: jsonb('answers').$type<Record<string, StudentAnswer>>().notNull().default({}),
  flaggedQuestionIds: jsonb('flagged_question_ids').$type<string[]>().notNull().default([]),
  violations: jsonb('violations').$type<ViolationEvent[]>().notNull().default([]),
  autoScore: doublePrecision('auto_score').notNull().default(0),
  manualScore: doublePrecision('manual_score').notNull().default(0),
  totalScore: doublePrecision('total_score').notNull().default(0),
  maxPossibleScore: doublePrecision('max_possible_score').notNull().default(0),
  percentage: doublePrecision('percentage').notNull().default(0),
  passed: boolean('passed').notNull().default(false),
  manualGrades: jsonb('manual_grades').$type<Record<string, ManualQuestionGrade>>().notNull().default({}),
  proctorWarnings: jsonb('proctor_warnings').$type<ProctorWarning[]>(),
  appeal: jsonb('appeal').$type<GradeAppeal>(),
  isPaperEntry: boolean('is_paper_entry').notNull().default(false),
  autoSubmittedReason: text('auto_submitted_reason').$type<Submission['autoSubmittedReason']>(),
});

export const appMeta = pgTable('app_meta', {
  id: text('id').primaryKey(),
  value: jsonb('value').$type<Record<string, unknown>>().notNull().default({}),
});

export const auditLogs = pgTable('audit_logs', {
  id: text('id').primaryKey(),
  timestamp: text('timestamp').notNull(),
  actorId: text('actor_id').notNull(),
  actorName: text('actor_name').notNull(),
  actorRole: text('actor_role').$type<UserRole>().notNull(),
  action: text('action').notNull(),
  category: text('category').$type<AuditCategory>().notNull(),
  target: text('target').notNull(),
  details: text('details').notNull(),
});

export const subjectsRelations = relations(subjects, ({ one }) => ({
  department: one(departments, {
    fields: [subjects.departmentId],
    references: [departments.id],
  }),
  academicYear: one(academicYears, {
    fields: [subjects.academicYearId],
    references: [academicYears.id],
  }),
}));

export const examsRelations = relations(exams, ({ one, many }) => ({
  subject: one(subjects, {
    fields: [exams.subjectId],
    references: [subjects.id],
  }),
  teacher: one(users, {
    fields: [exams.teacherId],
    references: [users.id],
  }),
  submissions: many(submissions),
}));

export const submissionsRelations = relations(submissions, ({ one }) => ({
  exam: one(exams, {
    fields: [submissions.examId],
    references: [exams.id],
  }),
  student: one(users, {
    fields: [submissions.studentId],
    references: [users.id],
  }),
}));
