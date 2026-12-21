import { asc, desc, eq, inArray, sql } from 'drizzle-orm';
import fs from 'fs';
import { INITIAL_SEED_DATA } from '../data/seedData.ts';
import type {
  AcademicStage,
  AcademicYear,
  Announcement,
  AttendanceRecord,
  AuditLog,
  ClassSection,
  Department,
  Exam,
  InstitutionLevel,
  InstitutionSettings,
  Question,
  Subject,
  Submission,
  SystemDatabase,
  User,
} from '../types/schema.ts';
import { decryptVaultSecret, encryptVaultSecret } from '../lib/cryptoAuth.ts';
import { mergeInstitutionSettings } from '../lib/weightedGradebook.ts';
import { db } from './index.ts';
import {
  academicYears,
  appMeta,
  auditLogs,
  departments,
  exams,
  questions,
  sections,
  stages,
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

function mapDepartmentRow(row: typeof departments.$inferSelect): Department {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    headName: row.headName,
    institutionLevel: row.institutionLevel ?? undefined,
  };
}

function mapStageRow(row: typeof stages.$inferSelect): AcademicStage {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    departmentId: row.departmentId,
    orderIndex: row.orderIndex,
  };
}

function mapSectionRow(row: typeof sections.$inferSelect): ClassSection {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    departmentId: row.departmentId,
    stageId: row.stageId,
  };
}

function mapSubjectRow(row: typeof subjects.$inferSelect): Subject {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    departmentId: row.departmentId,
    stageId: row.stageId ?? undefined,
    academicYearId: row.academicYearId,
  };
}

function mapUserRow(row: typeof users.$inferSelect, meta?: PgWave2Meta): UserWithVault {
  const acc = meta?.userAccommodations?.[row.id];
  return {
    id: row.id,
    uid: row.uid,
    fullName: row.fullName,
    username: row.username,
    email: row.email,
    role: row.role,
    isMainAdmin: row.isMainAdmin,
    departmentId: row.departmentId ?? undefined,
    stageId: row.stageId ?? undefined,
    sectionId: row.sectionId ?? undefined,
    academicYearId: row.academicYearId ?? undefined,
    assignedSubjectIds: row.assignedSubjectIds ?? undefined,
    assignedStageIds: row.assignedStageIds ?? undefined,
    assignedSectionIds: row.assignedSectionIds ?? undefined,
    studentCode: row.studentCode ?? undefined,
    accommodationExtraPercent: acc?.extraTimePercent,
    accommodationNote: acc?.note,
    status: row.status,
    passwordHash: row.passwordHash ?? undefined,
    encryptedVaultPassword: row.encryptedVaultPassword,
    createdAt: row.createdAt,
  };
}

function mapQuestionRow(row: typeof questions.$inferSelect, meta?: PgWave2Meta): Question {
  const pas = meta?.questionPassages?.[row.id];
  return {
    id: row.id,
    subjectId: row.subjectId,
    authorId: row.authorId,
    type: row.type,
    difficulty: row.difficulty,
    points: row.points,
    stem: row.stem,
    passageTitle: pas?.passageTitle,
    passage: pas?.passage,
    imageUrl: row.imageUrl ?? undefined,
    options: row.options ?? undefined,
    correctOptionIds: row.correctOptionIds ?? undefined,
    correctBoolean: row.correctBoolean ?? undefined,
    acceptedAnswers: row.acceptedAnswers ?? undefined,
    matchingPairs: row.matchingPairs ?? undefined,
    rubric: row.rubric ?? undefined,
    explanation: row.explanation ?? undefined,
    tags: row.tags ?? undefined,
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
    targetStageId: row.targetStageId ?? undefined,
    targetSectionIds: row.targetSectionIds ?? [],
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
    blueprintTags: row.blueprintTags ?? undefined,
    curvePoints: Number(row.curvePoints ?? 0),
    resultsReleased: row.resultsReleased,
    status: row.status,
    accessPin: row.accessPin ?? undefined,
    hasAccessPin: Boolean(row.accessPin),
    requireFullscreen: Boolean(row.requireFullscreen),
    createdAt: row.createdAt,
  };
}

function mapSubmissionRow(row: typeof submissions.$inferSelect, meta?: PgWave2Meta): Submission {
  const rt = meta?.submissionRuntime?.[row.id];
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
    proctorWarnings: row.proctorWarnings ?? [],
    appeal: row.appeal ?? undefined,
    isPaperEntry: Boolean(row.isPaperEntry),
    isPaused: rt?.isPaused,
    pausedAt: rt?.pausedAt,
    totalPausedMs: rt?.totalPausedMs,
    accommodationAppliedPercent: rt?.accommodationAppliedPercent,
    verificationCode: rt?.verificationCode,
    autoSubmittedReason: row.autoSubmittedReason ?? undefined,
  };
}

async function ensurePgSchemaExtensions(): Promise<void> {
  await db.execute(
    sql.raw(`
      CREATE TABLE IF NOT EXISTS stages (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        code TEXT NOT NULL,
        department_id TEXT NOT NULL,
        order_index INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS sections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        code TEXT NOT NULL,
        department_id TEXT NOT NULL,
        stage_id TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS app_meta (
        id TEXT PRIMARY KEY,
        value JSONB NOT NULL DEFAULT '{}'::jsonb
      );
      ALTER TABLE departments ADD COLUMN IF NOT EXISTS institution_level TEXT;
      ALTER TABLE subjects ADD COLUMN IF NOT EXISTS stage_id TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS stage_id TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS section_id TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS assigned_stage_ids JSONB;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS assigned_section_ids JSONB;
      ALTER TABLE questions ADD COLUMN IF NOT EXISTS tags JSONB;
      ALTER TABLE exams ADD COLUMN IF NOT EXISTS target_stage_id TEXT;
      ALTER TABLE exams ADD COLUMN IF NOT EXISTS target_section_ids JSONB DEFAULT '[]'::jsonb;
      ALTER TABLE exams ADD COLUMN IF NOT EXISTS access_pin TEXT;
      ALTER TABLE exams ADD COLUMN IF NOT EXISTS require_fullscreen BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE exams ADD COLUMN IF NOT EXISTS blueprint_tags JSONB;
      ALTER TABLE exams ADD COLUMN IF NOT EXISTS curve_points DOUBLE PRECISION NOT NULL DEFAULT 0;
      ALTER TABLE submissions ADD COLUMN IF NOT EXISTS proctor_warnings JSONB DEFAULT '[]'::jsonb;
      ALTER TABLE submissions ADD COLUMN IF NOT EXISTS appeal JSONB;
      ALTER TABLE submissions ADD COLUMN IF NOT EXISTS is_paper_entry BOOLEAN NOT NULL DEFAULT FALSE;
    `)
  );
}

export async function ensureDatabaseInitialized(): Promise<void> {
  if (initialized) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      await ensurePgSchemaExtensions();

      const existingYears = await db.select({ id: academicYears.id }).from(academicYears).limit(1);
      if (existingYears.length === 0) {
        await db
          .insert(academicYears)
          .values({
            id: 'ay-default-2026',
            name: '2026 - 2027',
            isActive: true,
            startDate: '2026-09-01',
            endDate: '2027-06-30',
          })
          .onConflictDoNothing();
      }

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
        await db
          .insert(departments)
          .values(
            source.departments.map((d) => ({
              ...d,
              institutionLevel: d.institutionLevel ?? null,
            }))
          )
          .onConflictDoNothing();
      }
      if (Array.isArray(source.stages) && source.stages.length > 0) {
        await db
          .insert(stages)
          .values(
            source.stages.map((s) => ({
              id: s.id,
              name: s.name,
              code: s.code,
              departmentId: s.departmentId,
              orderIndex: s.orderIndex ?? 1,
            }))
          )
          .onConflictDoNothing();
      }
      if (Array.isArray(source.sections) && source.sections.length > 0) {
        await db.insert(sections).values(source.sections).onConflictDoNothing();
      }
      if (source.subjects.length > 0) {
        await db
          .insert(subjects)
          .values(
            source.subjects.map((s) => ({
              ...s,
              stageId: s.stageId ?? null,
            }))
          )
          .onConflictDoNothing();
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
                stageId: u.stageId ?? null,
                sectionId: u.sectionId ?? null,
                academicYearId: u.academicYearId ?? null,
                assignedSubjectIds: u.assignedSubjectIds ?? null,
                assignedStageIds: u.assignedStageIds ?? null,
                assignedSectionIds: u.assignedSectionIds ?? null,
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
              targetStageId: e.targetStageId ?? null,
              targetSectionIds: e.targetSectionIds ?? [],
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
    const [rows, meta] = await Promise.all([
      db.select().from(users).orderBy(desc(users.createdAt)),
      readWave2Meta(),
    ]);
    return rows.map((r) => mapUserRow(r, meta));
  } catch (error) {
    console.error('Failed loading users:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findUserById(id: string): Promise<UserWithVault | null> {
  try {
    await ensureDatabaseInitialized();
    const [rows, meta] = await Promise.all([
      db.select().from(users).where(eq(users.id, id)).limit(1),
      readWave2Meta(),
    ]);
    return rows[0] ? mapUserRow(rows[0], meta) : null;
  } catch (error) {
    console.error('Failed finding user by ID:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findUserByUsername(username: string): Promise<UserWithVault | null> {
  try {
    await ensureDatabaseInitialized();
    const clean = username.trim().toLowerCase();
    const [rows, meta] = await Promise.all([
      db.select().from(users).where(eq(users.username, clean)).limit(1),
      readWave2Meta(),
    ]);
    return rows[0] ? mapUserRow(rows[0], meta) : null;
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
    const meta = await readWave2Meta();
    const byUid = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (byUid[0]) return mapUserRow(byUid[0], meta);

    if (email) {
      const cleanEmail = email.trim().toLowerCase();
      const byEmail = await db.select().from(users).where(eq(users.email, cleanEmail)).limit(1);
      if (byEmail[0]) {
        const [updated] = await db
          .update(users)
          .set({ uid })
          .where(eq(users.id, byEmail[0].id))
          .returning();
        return updated ? mapUserRow(updated, meta) : mapUserRow(byEmail[0], meta);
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
        stageId: record.stageId ?? null,
        sectionId: record.sectionId ?? null,
        academicYearId: record.academicYearId ?? null,
        assignedSubjectIds: record.assignedSubjectIds ?? null,
        assignedStageIds: record.assignedStageIds ?? null,
        assignedSectionIds: record.assignedSectionIds ?? null,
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
          stageId: record.stageId ?? null,
          sectionId: record.sectionId ?? null,
          academicYearId: record.academicYearId ?? null,
          assignedSubjectIds: record.assignedSubjectIds ?? null,
          assignedStageIds: record.assignedStageIds ?? null,
          assignedSectionIds: record.assignedSectionIds ?? null,
          studentCode: record.studentCode ?? null,
          status: record.status,
          passwordHash: record.passwordHash ?? null,
          encryptedVaultPassword: encryptedVault,
        },
      })
      .returning();

    const meta = await readWave2Meta();
    if (record.accommodationExtraPercent !== undefined || record.accommodationNote !== undefined) {
      meta.userAccommodations = {
        ...(meta.userAccommodations || {}),
        [record.id]: {
          extraTimePercent: record.accommodationExtraPercent,
          note: record.accommodationNote,
        },
      };
      await writeWave2Meta(meta);
    }
    return mapUserRow(saved, meta);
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
    departmentId: string | null;
    stageId: string | null;
    sectionId: string | null;
    assignedSubjectIds: string[];
    assignedStageIds: string[];
    assignedSectionIds: string[];
    accommodationExtraPercent: number | null;
    accommodationNote: string | null;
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
    if (patch.departmentId !== undefined) updateValues.departmentId = patch.departmentId;
    if (patch.stageId !== undefined) updateValues.stageId = patch.stageId;
    if (patch.sectionId !== undefined) updateValues.sectionId = patch.sectionId;
    if (patch.assignedSubjectIds !== undefined)
      updateValues.assignedSubjectIds = patch.assignedSubjectIds;
    if (patch.assignedStageIds !== undefined)
      updateValues.assignedStageIds = patch.assignedStageIds;
    if (patch.assignedSectionIds !== undefined)
      updateValues.assignedSectionIds = patch.assignedSectionIds;
    if (patch.status !== undefined) updateValues.status = patch.status;
    if (patch.passwordHash !== undefined) updateValues.passwordHash = patch.passwordHash;
    if (patch.plainPassword !== undefined) {
      updateValues.encryptedVaultPassword = encryptVaultSecret(patch.plainPassword);
    }

    let updatedRow: typeof users.$inferSelect | undefined;
    if (Object.keys(updateValues).length > 0) {
      const [row] = await db
        .update(users)
        .set(updateValues)
        .where(eq(users.id, id))
        .returning();
      updatedRow = row;
    } else {
      const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      updatedRow = row;
    }
    if (!updatedRow) return null;

    const meta = await readWave2Meta();
    if (patch.accommodationExtraPercent !== undefined || patch.accommodationNote !== undefined) {
      const nextMap = { ...(meta.userAccommodations || {}) };
      const curr = nextMap[id] || {};
      const nextExtra =
        patch.accommodationExtraPercent !== undefined
          ? patch.accommodationExtraPercent ?? undefined
          : curr.extraTimePercent;
      const nextNote =
        patch.accommodationNote !== undefined
          ? patch.accommodationNote || undefined
          : curr.note;
      if (nextExtra || nextNote) {
        nextMap[id] = { extraTimePercent: nextExtra, note: nextNote };
      } else {
        delete nextMap[id];
      }
      meta.userAccommodations = nextMap;
      await writeWave2Meta(meta);
    }
    return mapUserRow(updatedRow, meta);
  } catch (error) {
    console.error('Failed updating user:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function deleteUserRecord(id: string): Promise<boolean> {
  try {
    await ensureDatabaseInitialized();
    const deleted = await db.delete(users).where(eq(users.id, id)).returning({ id: users.id });
    if (deleted.length === 0) return false;
    const meta = await readWave2Meta();
    if (meta.userAccommodations && id in meta.userAccommodations) {
      delete meta.userAccommodations[id];
      await writeWave2Meta(meta);
    }
    return true;
  } catch (error) {
    console.error('Failed deleting user:', error);
    throw new Error('Database delete failed. Please try again later.', { cause: error });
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
  stages: AcademicStage[];
  sections: ClassSection[];
  subjects: Subject[];
}> {
  try {
    await ensureDatabaseInitialized();
    const [yearsRows, deptRows, stageRows, sectionRows, subRows] = await Promise.all([
      db.select().from(academicYears).orderBy(desc(academicYears.id)),
      db.select().from(departments).orderBy(asc(departments.name)),
      db.select().from(stages).orderBy(asc(stages.orderIndex), asc(stages.name)),
      db.select().from(sections).orderBy(asc(sections.name)),
      db.select().from(subjects).orderBy(asc(subjects.name)),
    ]);
    return {
      academicYears: yearsRows,
      departments: deptRows.map(mapDepartmentRow),
      stages: stageRows.map(mapStageRow),
      sections: sectionRows.map(mapSectionRow),
      subjects: subRows.map(mapSubjectRow),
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
    await db.insert(departments).values({
      ...dept,
      institutionLevel: dept.institutionLevel ?? null,
    });
    const rows = await db.select().from(departments).orderBy(asc(departments.name));
    return rows.map(mapDepartmentRow);
  } catch (error) {
    console.error('Failed creating department:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function updateDepartmentRecord(
  id: string,
  patch: Partial<{ name: string; code: string; headName: string; institutionLevel: InstitutionLevel | null }>
): Promise<Department[]> {
  try {
    await ensureDatabaseInitialized();
    const values: Record<string, unknown> = {};
    if (patch.name !== undefined) values.name = patch.name;
    if (patch.code !== undefined) values.code = patch.code;
    if (patch.headName !== undefined) values.headName = patch.headName;
    if (patch.institutionLevel !== undefined) values.institutionLevel = patch.institutionLevel;
    await db.update(departments).set(values).where(eq(departments.id, id));
    const rows = await db.select().from(departments).orderBy(asc(departments.name));
    return rows.map(mapDepartmentRow);
  } catch (error) {
    console.error('Failed updating department:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function deleteDepartmentRecord(id: string): Promise<{
  departments: Department[];
  stages: AcademicStage[];
  sections: ClassSection[];
  subjects: Subject[];
}> {
  try {
    await ensureDatabaseInitialized();
    await db.delete(sections).where(eq(sections.departmentId, id));
    await db.delete(stages).where(eq(stages.departmentId, id));
    await db.delete(subjects).where(eq(subjects.departmentId, id));
    await db.delete(departments).where(eq(departments.id, id));
    const academic = await getAcademicStructure();
    return {
      departments: academic.departments,
      stages: academic.stages,
      sections: academic.sections,
      subjects: academic.subjects,
    };
  } catch (error) {
    console.error('Failed deleting department:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function createStageRecord(stage: AcademicStage): Promise<AcademicStage[]> {
  try {
    await ensureDatabaseInitialized();
    await db.insert(stages).values({
      id: stage.id,
      name: stage.name,
      code: stage.code,
      departmentId: stage.departmentId,
      orderIndex: stage.orderIndex ?? 1,
    });
    const rows = await db.select().from(stages).orderBy(asc(stages.orderIndex), asc(stages.name));
    return rows.map(mapStageRow);
  } catch (error) {
    console.error('Failed creating stage:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function updateStageRecord(
  id: string,
  patch: Partial<{ name: string; code: string; departmentId: string; orderIndex: number }>
): Promise<AcademicStage[]> {
  try {
    await ensureDatabaseInitialized();
    await db.update(stages).set(patch).where(eq(stages.id, id));
    const rows = await db.select().from(stages).orderBy(asc(stages.orderIndex), asc(stages.name));
    return rows.map(mapStageRow);
  } catch (error) {
    console.error('Failed updating stage:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function deleteStageRecord(id: string): Promise<{
  stages: AcademicStage[];
  sections: ClassSection[];
  subjects: Subject[];
}> {
  try {
    await ensureDatabaseInitialized();
    await db.delete(sections).where(eq(sections.stageId, id));
    await db.update(subjects).set({ stageId: null }).where(eq(subjects.stageId, id));
    await db.delete(stages).where(eq(stages.id, id));
    const academic = await getAcademicStructure();
    return {
      stages: academic.stages,
      sections: academic.sections,
      subjects: academic.subjects,
    };
  } catch (error) {
    console.error('Failed deleting stage:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function createSectionRecord(sec: ClassSection): Promise<ClassSection[]> {
  try {
    await ensureDatabaseInitialized();
    await db.insert(sections).values(sec);
    const rows = await db.select().from(sections).orderBy(asc(sections.name));
    return rows.map(mapSectionRow);
  } catch (error) {
    console.error('Failed creating section:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function updateSectionRecord(
  id: string,
  patch: Partial<{ name: string; code: string; departmentId: string; stageId: string }>
): Promise<ClassSection[]> {
  try {
    await ensureDatabaseInitialized();
    await db.update(sections).set(patch).where(eq(sections.id, id));
    const rows = await db.select().from(sections).orderBy(asc(sections.name));
    return rows.map(mapSectionRow);
  } catch (error) {
    console.error('Failed updating section:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function deleteSectionRecord(id: string): Promise<ClassSection[]> {
  try {
    await ensureDatabaseInitialized();
    await db.delete(sections).where(eq(sections.id, id));
    const rows = await db.select().from(sections).orderBy(asc(sections.name));
    return rows.map(mapSectionRow);
  } catch (error) {
    console.error('Failed deleting section:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function createSubjectRecord(sub: Subject): Promise<Subject[]> {
  try {
    await ensureDatabaseInitialized();
    let resolvedYearId = sub.academicYearId;
    if (!resolvedYearId) {
      const existingYears = await db.select().from(academicYears).orderBy(desc(academicYears.id));
      const active = existingYears.find((y) => y.isActive) || existingYears[0];
      if (active) {
        resolvedYearId = active.id;
      } else {
        const defYear: AcademicYear = {
          id: 'ay-default-2026',
          name: '2026 - 2027',
          isActive: true,
          startDate: '2026-09-01',
          endDate: '2027-06-30',
        };
        await db.insert(academicYears).values(defYear).onConflictDoNothing();
        resolvedYearId = defYear.id;
      }
    }
    await db.insert(subjects).values({
      ...sub,
      academicYearId: resolvedYearId,
      stageId: sub.stageId ?? null,
    });
    const rows = await db.select().from(subjects).orderBy(asc(subjects.name));
    return rows.map(mapSubjectRow);
  } catch (error) {
    console.error('Failed creating subject:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function updateSubjectRecord(
  id: string,
  patch: Partial<{ name: string; code: string; departmentId: string; stageId: string | null }>
): Promise<Subject[]> {
  try {
    await ensureDatabaseInitialized();
    await db.update(subjects).set(patch).where(eq(subjects.id, id));
    const rows = await db.select().from(subjects).orderBy(asc(subjects.name));
    return rows.map(mapSubjectRow);
  } catch (error) {
    console.error('Failed updating subject:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function deleteSubjectRecord(id: string): Promise<Subject[]> {
  try {
    await ensureDatabaseInitialized();
    await db.delete(subjects).where(eq(subjects.id, id));
    const rows = await db.select().from(subjects).orderBy(asc(subjects.name));
    return rows.map(mapSubjectRow);
  } catch (error) {
    console.error('Failed deleting subject:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function getAllQuestions(): Promise<Question[]> {
  try {
    await ensureDatabaseInitialized();
    const [rows, meta] = await Promise.all([
      db.select().from(questions).orderBy(desc(questions.createdAt)),
      readWave2Meta(),
    ]);
    return rows.map((r) => mapQuestionRow(r, meta));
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
      tags: q.tags ?? null,
      createdAt: q.createdAt,
    });
    if (q.passage || q.passageTitle) {
      const meta = await readWave2Meta();
      meta.questionPassages = {
        ...(meta.questionPassages || {}),
        [q.id]: {
          passageTitle: q.passageTitle || undefined,
          passage: q.passage || undefined,
        },
      };
      await writeWave2Meta(meta);
    }
  } catch (error) {
    console.error('Failed creating question:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function updateQuestionRecord(
  id: string,
  patch: Partial<Question>
): Promise<Question | null> {
  try {
    await ensureDatabaseInitialized();
    const values: Record<string, unknown> = {};
    if (patch.subjectId !== undefined) values.subjectId = patch.subjectId;
    if (patch.type !== undefined) values.type = patch.type;
    if (patch.difficulty !== undefined) values.difficulty = patch.difficulty;
    if (patch.points !== undefined) values.points = patch.points;
    if (patch.stem !== undefined) values.stem = patch.stem;
    if (patch.imageUrl !== undefined) values.imageUrl = patch.imageUrl || null;
    if (patch.options !== undefined) values.options = patch.options ?? null;
    if (patch.correctOptionIds !== undefined) values.correctOptionIds = patch.correctOptionIds ?? null;
    if (patch.correctBoolean !== undefined) values.correctBoolean = patch.correctBoolean ?? null;
    if (patch.acceptedAnswers !== undefined) values.acceptedAnswers = patch.acceptedAnswers ?? null;
    if (patch.matchingPairs !== undefined) values.matchingPairs = patch.matchingPairs ?? null;
    if (patch.rubric !== undefined) values.rubric = patch.rubric ?? null;
    if (patch.explanation !== undefined) values.explanation = patch.explanation || null;
    if (patch.tags !== undefined) values.tags = patch.tags && patch.tags.length > 0 ? patch.tags : null;

    let rowData: typeof questions.$inferSelect | undefined;
    if (Object.keys(values).length > 0) {
      const [updated] = await db
        .update(questions)
        .set(values)
        .where(eq(questions.id, id))
        .returning();
      rowData = updated;
    } else {
      const [found] = await db.select().from(questions).where(eq(questions.id, id)).limit(1);
      rowData = found;
    }
    if (!rowData) return null;

    const meta = await readWave2Meta();
    if (patch.passage !== undefined || patch.passageTitle !== undefined) {
      const nextPassages = { ...(meta.questionPassages || {}) };
      const curr = nextPassages[id] || {};
      const nextTitle =
        patch.passageTitle !== undefined ? patch.passageTitle || undefined : curr.passageTitle;
      const nextBody = patch.passage !== undefined ? patch.passage || undefined : curr.passage;
      if (nextTitle || nextBody) {
        nextPassages[id] = { passageTitle: nextTitle, passage: nextBody };
      } else {
        delete nextPassages[id];
      }
      meta.questionPassages = nextPassages;
      await writeWave2Meta(meta);
    }
    return mapQuestionRow(rowData, meta);
  } catch (error) {
    console.error('Failed updating question:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function findQuestionById(id: string): Promise<Question | null> {
  try {
    await ensureDatabaseInitialized();
    const [rows, meta] = await Promise.all([
      db.select().from(questions).where(eq(questions.id, id)).limit(1),
      readWave2Meta(),
    ]);
    return rows[0] ? mapQuestionRow(rows[0], meta) : null;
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
      targetStageId: e.targetStageId ?? null,
      targetSectionIds: e.targetSectionIds ?? [],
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
      blueprintTags: e.blueprintTags ?? null,
      curvePoints: Number(e.curvePoints ?? 0),
      resultsReleased: e.resultsReleased,
      status: e.status,
      accessPin: e.accessPin ?? null,
      requireFullscreen: Boolean(e.requireFullscreen),
      createdAt: e.createdAt,
    });
  } catch (error) {
    console.error('Failed creating exam:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function updateExamRecord(id: string, patch: Partial<Exam>): Promise<Exam | null> {
  try {
    await ensureDatabaseInitialized();
    const values: Record<string, unknown> = {};
    if (patch.title !== undefined) values.title = patch.title;
    if (patch.description !== undefined) values.description = patch.description;
    if (patch.assessmentType !== undefined) values.assessmentType = patch.assessmentType;
    if (patch.subjectId !== undefined) values.subjectId = patch.subjectId;
    if (patch.departmentId !== undefined) values.departmentId = patch.departmentId;
    if (patch.targetStageId !== undefined) values.targetStageId = patch.targetStageId || null;
    if (patch.targetSectionIds !== undefined) values.targetSectionIds = patch.targetSectionIds;
    if (patch.durationMinutes !== undefined) values.durationMinutes = patch.durationMinutes;
    if (patch.passingScorePercent !== undefined)
      values.passingScorePercent = patch.passingScorePercent;
    if (patch.attemptLimit !== undefined) values.attemptLimit = patch.attemptLimit;
    if (patch.negativeMarkingPenalty !== undefined)
      values.negativeMarkingPenalty = patch.negativeMarkingPenalty;
    if (patch.availableFrom !== undefined) values.availableFrom = patch.availableFrom;
    if (patch.availableUntil !== undefined) values.availableUntil = patch.availableUntil;
    if (patch.maxViolations !== undefined) values.maxViolations = patch.maxViolations;
    if (patch.shuffleQuestions !== undefined) values.shuffleQuestions = patch.shuffleQuestions;
    if (patch.shuffleOptions !== undefined) values.shuffleOptions = patch.shuffleOptions;
    if (patch.selectionMode !== undefined) values.selectionMode = patch.selectionMode;
    if (patch.questionIds !== undefined) values.questionIds = patch.questionIds;
    if (patch.poolConfig !== undefined) values.poolConfig = patch.poolConfig ?? null;
    if (patch.blueprintTags !== undefined) values.blueprintTags = patch.blueprintTags ?? null;
    if (patch.curvePoints !== undefined) values.curvePoints = Number(patch.curvePoints);
    if (patch.resultsReleased !== undefined) values.resultsReleased = patch.resultsReleased;
    if (patch.status !== undefined) values.status = patch.status;
    if (patch.accessPin !== undefined) values.accessPin = patch.accessPin || null;
    if (patch.requireFullscreen !== undefined) values.requireFullscreen = patch.requireFullscreen;

    const [updated] = await db.update(exams).set(values).where(eq(exams.id, id)).returning();
    return updated ? mapExamRow(updated) : null;
  } catch (error) {
    console.error('Failed updating exam:', error);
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
    const [rows, meta] = await Promise.all([
      db.select().from(submissions).orderBy(desc(submissions.startedAt)),
      readWave2Meta(),
    ]);
    return rows.map((r) => mapSubmissionRow(r, meta));
  } catch (error) {
    console.error('Failed loading submissions:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findSubmissionById(id: string): Promise<Submission | null> {
  try {
    await ensureDatabaseInitialized();
    const [rows, meta] = await Promise.all([
      db.select().from(submissions).where(eq(submissions.id, id)).limit(1),
      readWave2Meta(),
    ]);
    return rows[0] ? mapSubmissionRow(rows[0], meta) : null;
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
        proctorWarnings: s.proctorWarnings || [],
        appeal: s.appeal ?? null,
        isPaperEntry: Boolean(s.isPaperEntry),
        autoSubmittedReason: s.autoSubmittedReason ?? null,
      })
      .onConflictDoUpdate({
        target: submissions.id,
        set: {
          status: s.status,
          expiresAt: s.expiresAt,
          submittedAt: s.submittedAt ?? null,
          lastSyncedAt: s.lastSyncedAt,
          orderedQuestionIds: s.orderedQuestionIds || [],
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
          proctorWarnings: s.proctorWarnings || [],
          appeal: s.appeal ?? null,
          isPaperEntry: Boolean(s.isPaperEntry),
          autoSubmittedReason: s.autoSubmittedReason ?? null,
        },
      })
      .returning();
    const meta = await readWave2Meta();
    const hasRuntime =
      s.isPaused !== undefined ||
      s.pausedAt !== undefined ||
      s.totalPausedMs !== undefined ||
      s.accommodationAppliedPercent !== undefined ||
      s.verificationCode !== undefined;
    if (hasRuntime) {
      meta.submissionRuntime = {
        ...(meta.submissionRuntime || {}),
        [s.id]: {
          isPaused: Boolean(s.isPaused),
          pausedAt: s.pausedAt,
          totalPausedMs: s.totalPausedMs,
          accommodationAppliedPercent: s.accommodationAppliedPercent,
          verificationCode: s.verificationCode,
        },
      };
      await writeWave2Meta(meta);
    }
    return mapSubmissionRow(saved, meta);
  } catch (error) {
    console.error('Failed saving submission:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

const WAVE2_META_ID = 'wave2_meta';

interface PgWave2Meta {
  institutionSettings?: InstitutionSettings;
  attendanceRecords?: AttendanceRecord[];
  announcements?: Announcement[];
  userAccommodations?: Record<string, { extraTimePercent?: number; note?: string }>;
  questionPassages?: Record<string, { passageTitle?: string; passage?: string }>;
  submissionRuntime?: Record<
    string,
    {
      isPaused?: boolean;
      pausedAt?: string;
      totalPausedMs?: number;
      accommodationAppliedPercent?: number;
      verificationCode?: string;
    }
  >;
}

async function readWave2Meta(): Promise<PgWave2Meta> {
  await ensureDatabaseInitialized();
  const rows = await db.select().from(appMeta).where(eq(appMeta.id, WAVE2_META_ID)).limit(1);
  const val = (rows[0]?.value || {}) as PgWave2Meta;
  return {
    institutionSettings: mergeInstitutionSettings(val.institutionSettings),
    attendanceRecords: Array.isArray(val.attendanceRecords) ? val.attendanceRecords : [],
    announcements: Array.isArray(val.announcements) ? val.announcements : [],
    userAccommodations:
      val.userAccommodations && typeof val.userAccommodations === 'object'
        ? val.userAccommodations
        : {},
    questionPassages:
      val.questionPassages && typeof val.questionPassages === 'object' ? val.questionPassages : {},
    submissionRuntime:
      val.submissionRuntime && typeof val.submissionRuntime === 'object' ? val.submissionRuntime : {},
  };
}

async function writeWave2Meta(meta: PgWave2Meta): Promise<void> {
  await db
    .insert(appMeta)
    .values({
      id: WAVE2_META_ID,
      value: meta as unknown as Record<string, unknown>,
    })
    .onConflictDoUpdate({
      target: appMeta.id,
      set: {
        value: meta as unknown as Record<string, unknown>,
      },
    });
}

export async function updateInstitutionSettingsRecord(
  patch: Partial<InstitutionSettings>
): Promise<InstitutionSettings> {
  try {
    const meta = await readWave2Meta();
    const next = mergeInstitutionSettings({ ...meta.institutionSettings, ...patch });
    await writeWave2Meta({ ...meta, institutionSettings: next });
    return next;
  } catch (error) {
    console.error('Failed updating institution settings:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function saveAttendanceBatchRecord(
  records: AttendanceRecord[]
): Promise<AttendanceRecord[]> {
  try {
    const meta = await readWave2Meta();
    const existing = [...(meta.attendanceRecords || [])];
    for (const rec of records) {
      const idx = existing.findIndex(
        (r) => r.subjectId === rec.subjectId && r.studentId === rec.studentId && r.date === rec.date
      );
      if (idx >= 0) {
        existing[idx] = rec;
      } else {
        existing.push(rec);
      }
    }
    await writeWave2Meta({ ...meta, attendanceRecords: existing });
    return existing;
  } catch (error) {
    console.error('Failed saving attendance batch:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function createAnnouncementRecord(item: Announcement): Promise<Announcement[]> {
  try {
    const meta = await readWave2Meta();
    const next = [item, ...(meta.announcements || [])].slice(0, 200);
    await writeWave2Meta({ ...meta, announcements: next });
    return next;
  } catch (error) {
    console.error('Failed creating announcement:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function deleteAnnouncementRecord(id: string): Promise<Announcement[]> {
  try {
    const meta = await readWave2Meta();
    const next = (meta.announcements || []).filter((a) => a.id !== id);
    await writeWave2Meta({ ...meta, announcements: next });
    return next;
  } catch (error) {
    console.error('Failed deleting announcement:', error);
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
  stages: AcademicStage[];
  sections: ClassSection[];
  subjects: Subject[];
  users: UserWithVault[];
  questions: Question[];
  exams: Exam[];
  submissions: Submission[];
  auditLogs: AuditLog[];
  institutionSettings: InstitutionSettings;
  attendanceRecords: AttendanceRecord[];
  announcements: Announcement[];
}> {
  try {
    await ensureDatabaseInitialized();
    const [academic, allUsers, allQuestions, allExams, allSubmissions, logs, wave2] =
      await Promise.all([
        getAcademicStructure(),
        getAllUsers(),
        getAllQuestions(),
        getAllExams(),
        getAllSubmissions(),
        getAuditLogs(500),
        readWave2Meta(),
      ]);
    return {
      ...academic,
      users: allUsers.map((u) => {
        const acc = wave2.userAccommodations?.[u.id];
        return acc
          ? { ...u, accommodationExtraPercent: acc.extraTimePercent, accommodationNote: acc.note }
          : u;
      }),
      questions: allQuestions.map((q) => {
        const pas = wave2.questionPassages?.[q.id];
        return pas ? { ...q, passageTitle: pas.passageTitle, passage: pas.passage } : q;
      }),
      exams: allExams,
      submissions: allSubmissions.map((s) => {
        const rt = wave2.submissionRuntime?.[s.id];
        return rt
          ? {
              ...s,
              isPaused: rt.isPaused,
              pausedAt: rt.pausedAt,
              totalPausedMs: rt.totalPausedMs,
              accommodationAppliedPercent: rt.accommodationAppliedPercent,
              verificationCode: rt.verificationCode,
            }
          : s;
      }),
      auditLogs: logs,
      institutionSettings: wave2.institutionSettings || mergeInstitutionSettings(null),
      attendanceRecords: wave2.attendanceRecords || [],
      announcements: wave2.announcements || [],
    };
  } catch (error) {
    console.error('Failed loading system snapshot:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function restoreFullSystemSnapshot(snapshot: Partial<SystemDatabase>): Promise<void> {
  try {
    await ensureDatabaseInitialized();
    const meta = await readWave2Meta();
    if (Array.isArray(snapshot.academicYears)) {
      for (const y of snapshot.academicYears) {
        await db
          .insert(academicYears)
          .values({
            id: y.id,
            name: y.name,
            isActive: Boolean(y.isActive),
            startDate: y.startDate,
            endDate: y.endDate,
          })
          .onConflictDoUpdate({
            target: academicYears.id,
            set: {
              name: y.name,
              isActive: Boolean(y.isActive),
              startDate: y.startDate,
              endDate: y.endDate,
            },
          });
      }
    }
    if (Array.isArray(snapshot.departments)) {
      for (const d of snapshot.departments) {
        await db
          .insert(departments)
          .values({
            id: d.id,
            name: d.name,
            code: d.code,
            headName: d.headName,
            institutionLevel: d.institutionLevel ?? null,
          })
          .onConflictDoUpdate({
            target: departments.id,
            set: {
              name: d.name,
              code: d.code,
              headName: d.headName,
              institutionLevel: d.institutionLevel ?? null,
            },
          });
      }
    }
    if (Array.isArray(snapshot.stages)) {
      for (const st of snapshot.stages) {
        await db
          .insert(stages)
          .values({
            id: st.id,
            name: st.name,
            code: st.code,
            departmentId: st.departmentId,
            orderIndex: st.orderIndex ?? 1,
          })
          .onConflictDoUpdate({
            target: stages.id,
            set: {
              name: st.name,
              code: st.code,
              departmentId: st.departmentId,
              orderIndex: st.orderIndex ?? 1,
            },
          });
      }
    }
    if (Array.isArray(snapshot.sections)) {
      for (const sec of snapshot.sections) {
        await db
          .insert(sections)
          .values({
            id: sec.id,
            name: sec.name,
            code: sec.code,
            departmentId: sec.departmentId,
            stageId: sec.stageId,
          })
          .onConflictDoUpdate({
            target: sections.id,
            set: {
              name: sec.name,
              code: sec.code,
              departmentId: sec.departmentId,
              stageId: sec.stageId,
            },
          });
      }
    }
    if (Array.isArray(snapshot.subjects)) {
      for (const sub of snapshot.subjects) {
        await db
          .insert(subjects)
          .values({
            id: sub.id,
            name: sub.name,
            code: sub.code,
            departmentId: sub.departmentId,
            stageId: sub.stageId ?? null,
            academicYearId: sub.academicYearId,
          })
          .onConflictDoUpdate({
            target: subjects.id,
            set: {
              name: sub.name,
              code: sub.code,
              departmentId: sub.departmentId,
              stageId: sub.stageId ?? null,
              academicYearId: sub.academicYearId,
            },
          });
      }
    }
    if (Array.isArray(snapshot.questions)) {
      for (const q of snapshot.questions) {
        await db
          .insert(questions)
          .values({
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
            tags: q.tags ?? null,
            createdAt: q.createdAt,
          })
          .onConflictDoUpdate({
            target: questions.id,
            set: {
              subjectId: q.subjectId,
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
              tags: q.tags ?? null,
            },
          });
        if (q.passage || q.passageTitle) {
          meta.questionPassages = {
            ...(meta.questionPassages || {}),
            [q.id]: { passageTitle: q.passageTitle, passage: q.passage },
          };
        }
      }
    }
    if (Array.isArray(snapshot.exams)) {
      for (const e of snapshot.exams) {
        await db
          .insert(exams)
          .values({
            id: e.id,
            title: e.title,
            description: e.description || '',
            assessmentType: e.assessmentType || 'exam',
            subjectId: e.subjectId,
            departmentId: e.departmentId || '',
            targetStageId: e.targetStageId ?? null,
            targetSectionIds: e.targetSectionIds ?? [],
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
            blueprintTags: e.blueprintTags ?? null,
            curvePoints: Number(e.curvePoints ?? 0),
            resultsReleased: e.resultsReleased,
            status: e.status,
            accessPin: e.accessPin ?? null,
            requireFullscreen: Boolean(e.requireFullscreen),
            createdAt: e.createdAt,
          })
          .onConflictDoUpdate({
            target: exams.id,
            set: {
              title: e.title,
              description: e.description || '',
              assessmentType: e.assessmentType || 'exam',
              subjectId: e.subjectId,
              departmentId: e.departmentId || '',
              targetStageId: e.targetStageId ?? null,
              targetSectionIds: e.targetSectionIds ?? [],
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
              blueprintTags: e.blueprintTags ?? null,
              curvePoints: Number(e.curvePoints ?? 0),
              resultsReleased: e.resultsReleased,
              status: e.status,
              accessPin: e.accessPin ?? null,
              requireFullscreen: Boolean(e.requireFullscreen),
            },
          });
      }
    }
    if (Array.isArray(snapshot.submissions)) {
      for (const s of snapshot.submissions) {
        await upsertSubmissionRecord(s);
      }
    }
    if (snapshot.institutionSettings) {
      meta.institutionSettings = mergeInstitutionSettings(snapshot.institutionSettings);
    }
    if (Array.isArray(snapshot.attendanceRecords)) {
      meta.attendanceRecords = snapshot.attendanceRecords;
    }
    if (Array.isArray(snapshot.announcements)) {
      meta.announcements = snapshot.announcements;
    }
    await writeWave2Meta(meta);
  } catch (error) {
    console.error('Failed restoring full system snapshot:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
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
