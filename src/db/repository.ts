import { asc, desc, eq, inArray, sql } from 'drizzle-orm';
import fs from 'fs';
import { INITIAL_SEED_DATA } from '../data/seedData.ts';
import type {
  AcademicYear,
  AuditLog,
  Department,
  Exam,
  Question,
  Subject,
  Submission,
  SystemDatabase,
  User,
} from '../types/schema.ts';
import { decryptVaultSecret, encryptVaultSecret } from '../lib/cryptoAuth.ts';
import { db } from './index.ts';
import {
  academicYears,
  auditLogs,
  departments,
  exams,
  questions,
  subjects,
  submissions,
  users,
} from './schema.ts';

const LEGACY_DB_PATH = '/tmp/zanst_exam_db_v3.json';
const LEGACY_VAULT_PATH = '/tmp/zanst_credential_vault_v3.enc.json';

export interface UserWithVault extends User {
  uid?: string | null;
  encryptedVaultPassword?: string | null;
}

let initialized = false;
let initPromise: Promise<void> | null = null;

function mapUserRow(row: typeof users.$inferSelect): UserWithVault {
  return {
    id: row.id,
    uid: row.uid,
    fullName: row.fullName,
    username: row.username,
    email: row.email,
    role: row.role,
    isMainAdmin: row.isMainAdmin,
    departmentId: row.departmentId ?? undefined,
    academicYearId: row.academicYearId ?? undefined,
    assignedSubjectIds: row.assignedSubjectIds ?? undefined,
    studentCode: row.studentCode ?? undefined,
    status: row.status,
    passwordHash: row.passwordHash ?? undefined,
    encryptedVaultPassword: row.encryptedVaultPassword,
    createdAt: row.createdAt,
  };
}

function mapQuestionRow(row: typeof questions.$inferSelect): Question {
  return {
    id: row.id,
    subjectId: row.subjectId,
    authorId: row.authorId,
    type: row.type,
    difficulty: row.difficulty,
    points: row.points,
    stem: row.stem,
    imageUrl: row.imageUrl ?? undefined,
    options: row.options ?? undefined,
    correctOptionIds: row.correctOptionIds ?? undefined,
    correctBoolean: row.correctBoolean ?? undefined,
    acceptedAnswers: row.acceptedAnswers ?? undefined,
    matchingPairs: row.matchingPairs ?? undefined,
    rubric: row.rubric ?? undefined,
    explanation: row.explanation ?? undefined,
    createdAt: row.createdAt,
  };
}

function mapExamRow(row: typeof exams.$inferSelect): Exam {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    assessmentType: row.assessmentType,
    subjectId: row.subjectId,
    departmentId: row.departmentId,
    academicYearId: row.academicYearId,
    teacherId: row.teacherId,
    durationMinutes: row.durationMinutes,
    passingScorePercent: row.passingScorePercent,
    attemptLimit: row.attemptLimit,
    negativeMarkingPenalty: row.negativeMarkingPenalty,
    availableFrom: row.availableFrom,
    availableUntil: row.availableUntil,
    maxViolations: row.maxViolations,
    shuffleQuestions: row.shuffleQuestions,
    shuffleOptions: row.shuffleOptions,
    selectionMode: row.selectionMode,
    questionIds: row.questionIds ?? [],
    poolConfig: row.poolConfig ?? undefined,
    resultsReleased: row.resultsReleased,
    status: row.status,
    createdAt: row.createdAt,
  };
}

function mapSubmissionRow(row: typeof submissions.$inferSelect): Submission {
  return {
    id: row.id,
    examId: row.examId,
    studentId: row.studentId,
    attemptNumber: row.attemptNumber,
    status: row.status,
    startedAt: row.startedAt,
    expiresAt: row.expiresAt,
    submittedAt: row.submittedAt ?? undefined,
    lastSyncedAt: row.lastSyncedAt,
    orderedQuestionIds: row.orderedQuestionIds ?? [],
    optionOrderMap: row.optionOrderMap ?? {},
    answers: row.answers ?? {},
    flaggedQuestionIds: row.flaggedQuestionIds ?? [],
    violations: row.violations ?? [],
    autoScore: row.autoScore,
    manualScore: row.manualScore,
    totalScore: row.totalScore,
    maxPossibleScore: row.maxPossibleScore,
    percentage: row.percentage,
    passed: row.passed,
    manualGrades: row.manualGrades ?? {},
    autoSubmittedReason: row.autoSubmittedReason ?? undefined,
  };
}

export async function ensureDatabaseInitialized(): Promise<void> {
  if (initialized) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const existing = await db.select({ id: users.id }).from(users).limit(1);
      if (existing.length > 0) {
        initialized = true;
        return;
      }

      let source: SystemDatabase = INITIAL_SEED_DATA;
      let legacyVault: Record<string, string> = {};

      if (fs.existsSync(LEGACY_DB_PATH)) {
        try {
          const raw = JSON.parse(fs.readFileSync(LEGACY_DB_PATH, 'utf-8')) as SystemDatabase;
          if (raw && Array.isArray(raw.users) && raw.users.length > 0) {
            source = raw;
          }
        } catch {
          // keep seed fallback
        }
      }

      if (fs.existsSync(LEGACY_VAULT_PATH)) {
        try {
          legacyVault = JSON.parse(
            fs.readFileSync(LEGACY_VAULT_PATH, 'utf-8')
          ) as Record<string, string>;
        } catch {
          // ignore invalid vault
        }
      }

      if (source.academicYears.length > 0) {
        await db.insert(academicYears).values(source.academicYears).onConflictDoNothing();
      }
      if (source.departments.length > 0) {
        await db.insert(departments).values(source.departments).onConflictDoNothing();
      }
      if (source.subjects.length > 0) {
        await db.insert(subjects).values(source.subjects).onConflictDoNothing();
      }
      if (source.users.length > 0) {
        await db
          .insert(users)
          .values(
            source.users.map((u) => {
              const plain = legacyVault[u.id] ? decryptVaultSecret(legacyVault[u.id]) : null;
              return {
                id: u.id,
                uid: null,
                fullName: u.fullName,
                username: u.username.toLowerCase(),
                email: u.email.toLowerCase(),
                role: u.role,
                isMainAdmin: Boolean(u.isMainAdmin || u.id === 'usr-admin-1'),
                departmentId: u.departmentId ?? null,
                academicYearId: u.academicYearId ?? null,
                assignedSubjectIds: u.assignedSubjectIds ?? null,
                studentCode: u.studentCode ?? null,
                status: u.status,
                passwordHash: u.passwordHash ?? null,
                encryptedVaultPassword: plain ? encryptVaultSecret(plain) : legacyVault[u.id] ?? null,
                createdAt: u.createdAt,
              };
            })
          )
          .onConflictDoNothing();
      }
      if (source.questions.length > 0) {
        await db
          .insert(questions)
          .values(
            source.questions.map((q) => ({
              id: q.id,
              subjectId: q.subjectId,
              authorId: q.authorId,
              type: q.type,
              difficulty: q.difficulty,
              points: q.points,
              stem: q.stem,
              imageUrl: q.imageUrl ?? null,
              options: q.options ?? null,
              correctOptionIds: q.correctOptionIds ?? null,
              correctBoolean: q.correctBoolean ?? null,
              acceptedAnswers: q.acceptedAnswers ?? null,
              matchingPairs: q.matchingPairs ?? null,
              rubric: q.rubric ?? null,
              explanation: q.explanation ?? null,
              createdAt: q.createdAt,
            }))
          )
          .onConflictDoNothing();
      }
      if (source.exams.length > 0) {
        await db
          .insert(exams)
          .values(
            source.exams.map((e) => ({
              id: e.id,
              title: e.title,
              description: e.description || '',
              assessmentType: e.assessmentType || 'exam',
              subjectId: e.subjectId,
              departmentId: e.departmentId || '',
              academicYearId: e.academicYearId || '',
              teacherId: e.teacherId,
              durationMinutes: e.durationMinutes,
              passingScorePercent: e.passingScorePercent,
              attemptLimit: e.attemptLimit,
              negativeMarkingPenalty: e.negativeMarkingPenalty,
              availableFrom: e.availableFrom,
              availableUntil: e.availableUntil,
              maxViolations: e.maxViolations,
              shuffleQuestions: e.shuffleQuestions,
              shuffleOptions: e.shuffleOptions,
              selectionMode: e.selectionMode,
              questionIds: e.questionIds || [],
              poolConfig: e.poolConfig ?? null,
              resultsReleased: e.resultsReleased,
              status: e.status,
              createdAt: e.createdAt,
            }))
          )
          .onConflictDoNothing();
      }
      if (source.submissions.length > 0) {
        await db
          .insert(submissions)
          .values(
            source.submissions.map((s) => ({
              id: s.id,
              examId: s.examId,
              studentId: s.studentId,
              attemptNumber: s.attemptNumber,
              status: s.status,
              startedAt: s.startedAt,
              expiresAt: s.expiresAt,
              submittedAt: s.submittedAt ?? null,
              lastSyncedAt: s.lastSyncedAt,
              orderedQuestionIds: s.orderedQuestionIds || [],
              optionOrderMap: s.optionOrderMap || {},
              answers: s.answers || {},
              flaggedQuestionIds: s.flaggedQuestionIds || [],
              violations: s.violations || [],
              autoScore: s.autoScore,
              manualScore: s.manualScore,
              totalScore: s.totalScore,
              maxPossibleScore: s.maxPossibleScore,
              percentage: s.percentage,
              passed: s.passed,
              manualGrades: s.manualGrades || {},
              autoSubmittedReason: s.autoSubmittedReason ?? null,
            }))
          )
          .onConflictDoNothing();
      }
      if (source.auditLogs.length > 0) {
        await db.insert(auditLogs).values(source.auditLogs).onConflictDoNothing();
      }

      initialized = true;
    } catch (error) {
      console.error('Database initialization failed:', error);
      throw new Error('Database initialization failed. Please try again later.', { cause: error });
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

export async function hasConfiguredAdmin(): Promise<boolean> {
  try {
    await ensureDatabaseInitialized();
    const rows = await db
      .select({
        id: users.id,
        passwordHash: users.passwordHash,
        uid: users.uid,
      })
      .from(users)
      .where(eq(users.role, 'admin'));
    return rows.some((r) => Boolean(r.passwordHash || r.uid));
  } catch (error) {
    console.error('Failed checking auth configuration:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getAllUsers(): Promise<UserWithVault[]> {
  try {
    await ensureDatabaseInitialized();
    const rows = await db.select().from(users).orderBy(desc(users.createdAt));
    return rows.map(mapUserRow);
  } catch (error) {
    console.error('Failed loading users:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findUserById(id: string): Promise<UserWithVault | null> {
  try {
    await ensureDatabaseInitialized();
    const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
    return rows[0] ? mapUserRow(rows[0]) : null;
  } catch (error) {
    console.error('Failed finding user by ID:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findUserByUsername(username: string): Promise<UserWithVault | null> {
  try {
    await ensureDatabaseInitialized();
    const clean = username.trim().toLowerCase();
    const rows = await db.select().from(users).where(eq(users.username, clean)).limit(1);
    return rows[0] ? mapUserRow(rows[0]) : null;
  } catch (error) {
    console.error('Failed finding user by username:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findUserByFirebaseIdentity(
  uid: string,
  email?: string
): Promise<UserWithVault | null> {
  try {
    await ensureDatabaseInitialized();
    const byUid = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (byUid[0]) return mapUserRow(byUid[0]);

    if (email) {
      const cleanEmail = email.trim().toLowerCase();
      const byEmail = await db.select().from(users).where(eq(users.email, cleanEmail)).limit(1);
      if (byEmail[0]) {
        const [updated] = await db
          .update(users)
          .set({ uid })
          .where(eq(users.id, byEmail[0].id))
          .returning();
        return updated ? mapUserRow(updated) : mapUserRow(byEmail[0]);
      }
    }
    return null;
  } catch (error) {
    console.error('Failed finding user by Firebase identity:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertUserRecord(
  record: UserWithVault & { plainPassword?: string }
): Promise<UserWithVault> {
  try {
    await ensureDatabaseInitialized();
    const encryptedVault =
      record.plainPassword !== undefined
        ? encryptVaultSecret(record.plainPassword)
        : record.encryptedVaultPassword ?? null;

    const [saved] = await db
      .insert(users)
      .values({
        id: record.id,
        uid: record.uid ?? null,
        fullName: record.fullName,
        username: record.username.toLowerCase(),
        email: record.email.toLowerCase(),
        role: record.role,
        isMainAdmin: Boolean(record.isMainAdmin),
        departmentId: record.departmentId ?? null,
        academicYearId: record.academicYearId ?? null,
        assignedSubjectIds: record.assignedSubjectIds ?? null,
        studentCode: record.studentCode ?? null,
        status: record.status,
        passwordHash: record.passwordHash ?? null,
        encryptedVaultPassword: encryptedVault,
        createdAt: record.createdAt,
      })
      .onConflictDoUpdate({
        target: users.id,
        set: {
          uid: record.uid ?? null,
          fullName: record.fullName,
          username: record.username.toLowerCase(),
          email: record.email.toLowerCase(),
          role: record.role,
          isMainAdmin: Boolean(record.isMainAdmin),
          departmentId: record.departmentId ?? null,
          academicYearId: record.academicYearId ?? null,
          assignedSubjectIds: record.assignedSubjectIds ?? null,
          studentCode: record.studentCode ?? null,
          status: record.status,
          passwordHash: record.passwordHash ?? null,
          encryptedVaultPassword: encryptedVault,
        },
      })
      .returning();

    return mapUserRow(saved);
  } catch (error) {
    console.error('Failed upserting user:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function updateUserFields(
  id: string,
  patch: Partial<{
    uid: string | null;
    fullName: string;
    username: string;
    email: string;
    isMainAdmin: boolean;
    assignedSubjectIds: string[];
    status: 'active' | 'suspended';
    passwordHash: string;
    plainPassword: string;
  }>
): Promise<UserWithVault | null> {
  try {
    await ensureDatabaseInitialized();
    const updateValues: Record<string, unknown> = {};
    if (patch.uid !== undefined) updateValues.uid = patch.uid;
    if (patch.fullName !== undefined) updateValues.fullName = patch.fullName;
    if (patch.username !== undefined) updateValues.username = patch.username.toLowerCase();
    if (patch.email !== undefined) updateValues.email = patch.email.toLowerCase();
    if (patch.isMainAdmin !== undefined) updateValues.isMainAdmin = patch.isMainAdmin;
    if (patch.assignedSubjectIds !== undefined)
      updateValues.assignedSubjectIds = patch.assignedSubjectIds;
    if (patch.status !== undefined) updateValues.status = patch.status;
    if (patch.passwordHash !== undefined) updateValues.passwordHash = patch.passwordHash;
    if (patch.plainPassword !== undefined) {
      updateValues.encryptedVaultPassword = encryptVaultSecret(patch.plainPassword);
    }

    const [updated] = await db
      .update(users)
      .set(updateValues)
      .where(eq(users.id, id))
      .returning();
    return updated ? mapUserRow(updated) : null;
  } catch (error) {
    console.error('Failed updating user:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function getVaultSnapshotFromUsers(allUsers: UserWithVault[]): Promise<Record<string, string>> {
  const snapshot: Record<string, string> = {};
  for (const u of allUsers) {
    if (u.encryptedVaultPassword) {
      const dec = decryptVaultSecret(u.encryptedVaultPassword);
      if (dec) snapshot[u.id] = dec;
    }
  }
  return snapshot;
}

export async function getAcademicStructure(): Promise<{
  academicYears: AcademicYear[];
  departments: Department[];
  subjects: Subject[];
}> {
  try {
    await ensureDatabaseInitialized();
    const [yearsRows, deptRows, subRows] = await Promise.all([
      db.select().from(academicYears).orderBy(desc(academicYears.id)),
      db.select().from(departments).orderBy(asc(departments.name)),
      db.select().from(subjects).orderBy(asc(subjects.name)),
    ]);
    return {
      academicYears: yearsRows,
      departments: deptRows,
      subjects: subRows,
    };
  } catch (error) {
    console.error('Failed loading academic structure:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createAcademicYearRecord(year: AcademicYear): Promise<AcademicYear[]> {
  try {
    await ensureDatabaseInitialized();
    if (year.isActive) {
      await db.update(academicYears).set({ isActive: false });
    }
    await db.insert(academicYears).values(year);
    return db.select().from(academicYears).orderBy(desc(academicYears.id));
  } catch (error) {
    console.error('Failed creating academic year:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function activateAcademicYearRecord(id: string): Promise<AcademicYear[]> {
  try {
    await ensureDatabaseInitialized();
    await db.update(academicYears).set({ isActive: false });
    await db.update(academicYears).set({ isActive: true }).where(eq(academicYears.id, id));
    return db.select().from(academicYears).orderBy(desc(academicYears.id));
  } catch (error) {
    console.error('Failed activating academic year:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function createDepartmentRecord(dept: Department): Promise<Department[]> {
  try {
    await ensureDatabaseInitialized();
    await db.insert(departments).values(dept);
    return db.select().from(departments).orderBy(asc(departments.name));
  } catch (error) {
    console.error('Failed creating department:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function createSubjectRecord(sub: Subject): Promise<Subject[]> {
  try {
    await ensureDatabaseInitialized();
    await db.insert(subjects).values(sub);
    return db.select().from(subjects).orderBy(asc(subjects.name));
  } catch (error) {
    console.error('Failed creating subject:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function getAllQuestions(): Promise<Question[]> {
  try {
    await ensureDatabaseInitialized();
    const rows = await db.select().from(questions).orderBy(desc(questions.createdAt));
    return rows.map(mapQuestionRow);
  } catch (error) {
    console.error('Failed loading questions:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createQuestionRecord(q: Question): Promise<void> {
  try {
    await ensureDatabaseInitialized();
    await db.insert(questions).values({
      id: q.id,
      subjectId: q.subjectId,
      authorId: q.authorId,
      type: q.type,
      difficulty: q.difficulty,
      points: q.points,
      stem: q.stem,
      imageUrl: q.imageUrl ?? null,
      options: q.options ?? null,
      correctOptionIds: q.correctOptionIds ?? null,
      correctBoolean: q.correctBoolean ?? null,
      acceptedAnswers: q.acceptedAnswers ?? null,
      matchingPairs: q.matchingPairs ?? null,
      rubric: q.rubric ?? null,
      explanation: q.explanation ?? null,
      createdAt: q.createdAt,
    });
  } catch (error) {
    console.error('Failed creating question:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function findQuestionById(id: string): Promise<Question | null> {
  try {
    await ensureDatabaseInitialized();
    const rows = await db.select().from(questions).where(eq(questions.id, id)).limit(1);
    return rows[0] ? mapQuestionRow(rows[0]) : null;
  } catch (error) {
    console.error('Failed finding question:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function deleteQuestionRecord(id: string): Promise<void> {
  try {
    await ensureDatabaseInitialized();
    await db.delete(questions).where(eq(questions.id, id));
    const affectedExams = await db.select().from(exams);
    for (const ex of affectedExams) {
      if ((ex.questionIds || []).includes(id)) {
        await db
          .update(exams)
          .set({ questionIds: (ex.questionIds || []).filter((qid) => qid !== id) })
          .where(eq(exams.id, ex.id));
      }
    }
  } catch (error) {
    console.error('Failed deleting question:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function getAllExams(): Promise<Exam[]> {
  try {
    await ensureDatabaseInitialized();
    const rows = await db.select().from(exams).orderBy(desc(exams.createdAt));
    return rows.map(mapExamRow);
  } catch (error) {
    console.error('Failed loading exams:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findExamById(id: string): Promise<Exam | null> {
  try {
    await ensureDatabaseInitialized();
    const rows = await db.select().from(exams).where(eq(exams.id, id)).limit(1);
    return rows[0] ? mapExamRow(rows[0]) : null;
  } catch (error) {
    console.error('Failed finding exam:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createExamRecord(e: Exam): Promise<void> {
  try {
    await ensureDatabaseInitialized();
    await db.insert(exams).values({
      id: e.id,
      title: e.title,
      description: e.description || '',
      assessmentType: e.assessmentType || 'exam',
      subjectId: e.subjectId,
      departmentId: e.departmentId || '',
      academicYearId: e.academicYearId || '',
      teacherId: e.teacherId,
      durationMinutes: e.durationMinutes,
      passingScorePercent: e.passingScorePercent,
      attemptLimit: e.attemptLimit,
      negativeMarkingPenalty: e.negativeMarkingPenalty,
      availableFrom: e.availableFrom,
      availableUntil: e.availableUntil,
      maxViolations: e.maxViolations,
      shuffleQuestions: e.shuffleQuestions,
      shuffleOptions: e.shuffleOptions,
      selectionMode: e.selectionMode,
      questionIds: e.questionIds || [],
      poolConfig: e.poolConfig ?? null,
      resultsReleased: e.resultsReleased,
      status: e.status,
      createdAt: e.createdAt,
    });
  } catch (error) {
    console.error('Failed creating exam:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function updateExamRelease(id: string, resultsReleased: boolean): Promise<Exam | null> {
  try {
    await ensureDatabaseInitialized();
    const [updated] = await db
      .update(exams)
      .set({ resultsReleased })
      .where(eq(exams.id, id))
      .returning();
    return updated ? mapExamRow(updated) : null;
  } catch (error) {
    console.error('Failed updating exam release:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function getAllSubmissions(): Promise<Submission[]> {
  try {
    await ensureDatabaseInitialized();
    const rows = await db.select().from(submissions).orderBy(desc(submissions.startedAt));
    return rows.map(mapSubmissionRow);
  } catch (error) {
    console.error('Failed loading submissions:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findSubmissionById(id: string): Promise<Submission | null> {
  try {
    await ensureDatabaseInitialized();
    const rows = await db.select().from(submissions).where(eq(submissions.id, id)).limit(1);
    return rows[0] ? mapSubmissionRow(rows[0]) : null;
  } catch (error) {
    console.error('Failed finding submission:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertSubmissionRecord(s: Submission): Promise<Submission> {
  try {
    await ensureDatabaseInitialized();
    const [saved] = await db
      .insert(submissions)
      .values({
        id: s.id,
        examId: s.examId,
        studentId: s.studentId,
        attemptNumber: s.attemptNumber,
        status: s.status,
        startedAt: s.startedAt,
        expiresAt: s.expiresAt,
        submittedAt: s.submittedAt ?? null,
        lastSyncedAt: s.lastSyncedAt,
        orderedQuestionIds: s.orderedQuestionIds || [],
        optionOrderMap: s.optionOrderMap || {},
        answers: s.answers || {},
        flaggedQuestionIds: s.flaggedQuestionIds || [],
        violations: s.violations || [],
        autoScore: s.autoScore,
        manualScore: s.manualScore,
        totalScore: s.totalScore,
        maxPossibleScore: s.maxPossibleScore,
        percentage: s.percentage,
        passed: s.passed,
        manualGrades: s.manualGrades || {},
        autoSubmittedReason: s.autoSubmittedReason ?? null,
      })
      .onConflictDoUpdate({
        target: submissions.id,
        set: {
          status: s.status,
          submittedAt: s.submittedAt ?? null,
          lastSyncedAt: s.lastSyncedAt,
          answers: s.answers || {},
          flaggedQuestionIds: s.flaggedQuestionIds || [],
          violations: s.violations || [],
          autoScore: s.autoScore,
          manualScore: s.manualScore,
          totalScore: s.totalScore,
          maxPossibleScore: s.maxPossibleScore,
          percentage: s.percentage,
          passed: s.passed,
          manualGrades: s.manualGrades || {},
          autoSubmittedReason: s.autoSubmittedReason ?? null,
        },
      })
      .returning();
    return mapSubmissionRow(saved);
  } catch (error) {
    console.error('Failed saving submission:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function getAuditLogs(limitCount = 500): Promise<AuditLog[]> {
  try {
    await ensureDatabaseInitialized();
    return await db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.timestamp))
      .limit(limitCount);
  } catch (error) {
    console.error('Failed loading audit logs:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function appendAuditRecord(
  entry: Omit<AuditLog, 'id' | 'timestamp'>
): Promise<AuditLog> {
  try {
    await ensureDatabaseInitialized();
    const log: AuditLog = {
      ...entry,
      id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
    };
    await db.insert(auditLogs).values(log);

    // Keep latest 500 logs
    const oldRows = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .orderBy(desc(auditLogs.timestamp))
      .offset(500);
    if (oldRows.length > 0) {
      await db.delete(auditLogs).where(
        inArray(
          auditLogs.id,
          oldRows.map((r) => r.id)
        )
      );
    }
    return log;
  } catch (error) {
    console.error('Failed appending audit log:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function loadFullSystemSnapshot(): Promise<{
  academicYears: AcademicYear[];
  departments: Department[];
  subjects: Subject[];
  users: UserWithVault[];
  questions: Question[];
  exams: Exam[];
  submissions: Submission[];
  auditLogs: AuditLog[];
}> {
  try {
    await ensureDatabaseInitialized();
    const [academic, allUsers, allQuestions, allExams, allSubmissions, logs] =
      await Promise.all([
        getAcademicStructure(),
        getAllUsers(),
        getAllQuestions(),
        getAllExams(),
        getAllSubmissions(),
        getAuditLogs(500),
      ]);
    return {
      ...academic,
      users: allUsers,
      questions: allQuestions,
      exams: allExams,
      submissions: allSubmissions,
      auditLogs: logs,
    };
  } catch (error) {
    console.error('Failed loading system snapshot:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function countUsers(): Promise<number> {
  try {
    await ensureDatabaseInitialized();
    const res = await db.select({ count: sql<number>`count(*)::int` }).from(users);
    return res[0]?.count ?? 0;
  } catch (error) {
    console.error('Failed counting users:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
