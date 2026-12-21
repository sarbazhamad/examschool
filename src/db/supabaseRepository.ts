import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { INITIAL_SEED_DATA } from '../data/seedData.ts';
import { decryptVaultSecret, encryptVaultSecret } from '../lib/cryptoAuth.ts';
import { mergeInstitutionSettings } from '../lib/weightedGradebook.ts';
import type {
  AcademicStage,
  AcademicYear,
  Announcement,
  AttendanceRecord,
  AuditLog,
  ClassSection,
  Department,
  Exam,
  GradeAppeal,
  InstitutionLevel,
  InstitutionSettings,
  Question,
  Subject,
  Submission,
  User,
} from '../types/schema.ts';
import type { UserWithVault } from './repository.ts';

let cachedClient: SupabaseClient | null = null;
let supabaseInitialized = false;
let supabaseInitPromise: Promise<void> | null = null;

const META_RECORD_ID = '__sys_meta_structure__';

interface StructureMeta {
  stages: AcademicStage[];
  sections: ClassSection[];
  deptLevels: Record<string, InstitutionLevel | undefined>;
  subjectStages: Record<string, string | undefined>;
  questionTags: Record<string, string[] | undefined>;
  userPlacements: Record<
    string,
    {
      stageId?: string;
      sectionId?: string;
      assignedStageIds?: string[];
      assignedSectionIds?: string[];
    }
  >;
  examTargets: Record<
    string,
    {
      targetStageId?: string;
      targetSectionIds?: string[];
      accessPin?: string;
      requireFullscreen?: boolean;
      blueprintTags?: string[];
      curvePoints?: number;
    }
  >;
  submissionWarnings: Record<
    string,
    {
      id: string;
      message: string;
      sentAt: string;
      senderName: string;
    }[]
  >;
  submissionAppeals: Record<string, GradeAppeal>;
  submissionPaperFlags: Record<string, boolean>;
  institutionSettings?: InstitutionSettings;
  attendanceRecords: AttendanceRecord[];
  announcements: Announcement[];
  userAccommodations: Record<string, { extraTimePercent?: number; note?: string }>;
  questionPassages: Record<string, { passageTitle?: string; passage?: string }>;
  submissionRuntime: Record<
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

const EMPTY_META: StructureMeta = {
  stages: [],
  sections: [],
  deptLevels: {},
  subjectStages: {},
  questionTags: {},
  userPlacements: {},
  examTargets: {},
  submissionWarnings: {},
  submissionAppeals: {},
  submissionPaperFlags: {},
  institutionSettings: undefined,
  attendanceRecords: [],
  announcements: [],
  userAccommodations: {},
  questionPassages: {},
  submissionRuntime: {},
};

function normalizeSupabaseUrl(raw?: string): string {
  let val = (raw || '').trim();
  if (!val) return '';
  const dashboardMatch = val.match(/supabase\.com\/dashboard\/project\/([a-z0-9]+)/i);
  if (dashboardMatch) {
    return `https://${dashboardMatch[1]}.supabase.co`;
  }
  if (!/^https?:\/\//i.test(val)) {
    val = `https://${val}`;
  }
  try {
    const parsed = new URL(val);
    return parsed.origin;
  } catch {
    return val.replace(/\/+$/, '');
  }
}

function formatSupabaseError(error: unknown): string {
  if (error && typeof error === 'object') {
    const err = error as { code?: string; message?: string; details?: string; hint?: string };
    return JSON.stringify({
      code: err.code || null,
      message: err.message || String(error),
      details: err.details || null,
      hint: err.hint || null,
    });
  }
  return String(error);
}

function getSupabaseErrorCode(error: unknown): string | undefined {
  return error && typeof error === 'object' ? (error as { code?: string }).code : undefined;
}

function throwSupabaseReadError(context: string, error: unknown): never {
  console.error(context, formatSupabaseError(error));
  if (error instanceof Error && error.message.includes('service_role')) {
    throw error;
  }
  if (getSupabaseErrorCode(error) === '42501') {
    throw new Error(
      'Database permissions missing for service_role. Please run the GRANT SQL statement in Supabase SQL Editor.',
      { cause: error }
    );
  }
  throw new Error('Database query failed. Please try again later.', { cause: error });
}

function throwSupabaseWriteError(context: string, error: unknown): never {
  console.error(context, formatSupabaseError(error));
  if (error instanceof Error && error.message.includes('service_role')) {
    throw error;
  }
  if (getSupabaseErrorCode(error) === '42501') {
    throw new Error(
      'Database permissions missing for service_role. Please run the GRANT SQL statement in Supabase SQL Editor.',
      { cause: error }
    );
  }
  throw new Error('Database write failed. Please try again later.', { cause: error });
}

function buildDefaultAcademicYear(): AcademicYear {
  return {
    id: 'ay-default-2026',
    name: '2026 - 2027',
    isActive: true,
    startDate: '2026-09-01',
    endDate: '2027-06-30',
  };
}

async function ensureSupabaseActiveAcademicYearId(preferredId?: string): Promise<string> {
  const sb = getSupabaseAdmin();
  const { data: years, error } = await sb
    .from('exam_academic_years')
    .select('id, is_active')
    .order('id', { ascending: false });
  if (error) throw error;

  const list = years || [];
  if (preferredId && list.some((y) => String(y.id) === preferredId)) {
    return preferredId;
  }
  const active = list.find((y) => Boolean(y.is_active));
  if (active) return String(active.id);
  if (list.length > 0) return String(list[0].id);

  const def = buildDefaultAcademicYear();
  const { error: upsertErr } = await sb.from('exam_academic_years').upsert(
    {
      id: def.id,
      name: def.name,
      is_active: def.isActive,
      start_date: def.startDate,
      end_date: def.endDate,
    },
    { onConflict: 'id' }
  );
  if (upsertErr) throw upsertErr;
  return def.id;
}

export function isSupabaseConfigured(): boolean {
  const url = normalizeSupabaseUrl(process.env['SUPABASE_URL']);
  const secretKey = process.env['SUPABASE_SECRET_KEY']?.trim();
  return Boolean(url && secretKey && /^https?:\/\/[^/]+/i.test(url));
}

function getSupabaseAdmin(): SupabaseClient {
  if (cachedClient) return cachedClient;
  const url = normalizeSupabaseUrl(process.env['SUPABASE_URL']);
  const secretKey = process.env['SUPABASE_SECRET_KEY']?.trim();
  if (!url || !secretKey) {
    throw new Error('Supabase server credentials are not configured.');
  }
  cachedClient = createClient(url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  return cachedClient;
}

async function readStructureMeta(): Promise<StructureMeta> {
  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from('exam_audit_logs')
    .select('details')
    .eq('id', META_RECORD_ID)
    .maybeSingle();
  if (error) throw error;
  if (!data?.details) return { ...EMPTY_META };
  try {
    const parsed = JSON.parse(String(data.details)) as Partial<StructureMeta>;
    return {
      stages: Array.isArray(parsed.stages) ? parsed.stages : [],
      sections: Array.isArray(parsed.sections) ? parsed.sections : [],
      deptLevels: parsed.deptLevels && typeof parsed.deptLevels === 'object' ? parsed.deptLevels : {},
      subjectStages:
        parsed.subjectStages && typeof parsed.subjectStages === 'object'
          ? parsed.subjectStages
          : {},
      questionTags:
        parsed.questionTags && typeof parsed.questionTags === 'object'
          ? parsed.questionTags
          : {},
      userPlacements:
        parsed.userPlacements && typeof parsed.userPlacements === 'object'
          ? parsed.userPlacements
          : {},
      examTargets:
        parsed.examTargets && typeof parsed.examTargets === 'object' ? parsed.examTargets : {},
      submissionWarnings:
        parsed.submissionWarnings && typeof parsed.submissionWarnings === 'object'
          ? parsed.submissionWarnings
          : {},
      submissionAppeals:
        parsed.submissionAppeals && typeof parsed.submissionAppeals === 'object'
          ? parsed.submissionAppeals
          : {},
      submissionPaperFlags:
        parsed.submissionPaperFlags && typeof parsed.submissionPaperFlags === 'object'
          ? parsed.submissionPaperFlags
          : {},
      institutionSettings: parsed.institutionSettings
        ? mergeInstitutionSettings(parsed.institutionSettings)
        : undefined,
      attendanceRecords: Array.isArray(parsed.attendanceRecords) ? parsed.attendanceRecords : [],
      announcements: Array.isArray(parsed.announcements) ? parsed.announcements : [],
      userAccommodations:
        parsed.userAccommodations && typeof parsed.userAccommodations === 'object'
          ? parsed.userAccommodations
          : {},
      questionPassages:
        parsed.questionPassages && typeof parsed.questionPassages === 'object'
          ? parsed.questionPassages
          : {},
      submissionRuntime:
        parsed.submissionRuntime && typeof parsed.submissionRuntime === 'object'
          ? parsed.submissionRuntime
          : {},
    };
  } catch {
    return { ...EMPTY_META };
  }
}

async function writeStructureMeta(meta: StructureMeta): Promise<void> {
  const sb = getSupabaseAdmin();
  const { error } = await sb.from('exam_audit_logs').upsert(
    {
      id: META_RECORD_ID,
      timestamp: '1970-01-01T00:00:00.000Z',
      actor_id: 'system',
      actor_name: 'System',
      actor_role: 'admin',
      action: 'structure_meta',
      category: 'admin',
      target: 'academic_structure',
      details: JSON.stringify(meta),
    },
    { onConflict: 'id' }
  );
  if (error) throw error;
}

function mapUserRow(row: Record<string, unknown>, meta?: StructureMeta): UserWithVault {
  const id = String(row.id);
  const placement = meta?.userPlacements?.[id];
  const acc = meta?.userAccommodations?.[id];
  return {
    id,
    uid: (row.uid as string | null) ?? null,
    fullName: String(row.full_name),
    username: String(row.username),
    email: String(row.email),
    role: row.role as User['role'],
    isMainAdmin: Boolean(row.is_main_admin),
    departmentId: (row.department_id as string | null) ?? undefined,
    stageId: placement?.stageId ?? ((row.stage_id as string | null) ?? undefined),
    sectionId: placement?.sectionId ?? ((row.section_id as string | null) ?? undefined),
    academicYearId: (row.academic_year_id as string | null) ?? undefined,
    assignedSubjectIds: (row.assigned_subject_ids as string[] | null) ?? undefined,
    assignedStageIds:
      placement?.assignedStageIds ?? ((row.assigned_stage_ids as string[] | null) ?? undefined),
    assignedSectionIds:
      placement?.assignedSectionIds ?? ((row.assigned_section_ids as string[] | null) ?? undefined),
    studentCode: (row.student_code as string | null) ?? undefined,
    accommodationExtraPercent: acc?.extraTimePercent,
    accommodationNote: acc?.note,
    status: row.status as User['status'],
    passwordHash: (row.password_hash as string | null) ?? undefined,
    encryptedVaultPassword: (row.encrypted_vault_password as string | null) ?? null,
    createdAt: String(row.created_at),
  };
}

function mapQuestionRow(row: Record<string, unknown>, meta?: StructureMeta): Question {
  const id = String(row.id);
  const pas = meta?.questionPassages?.[id];
  return {
    id,
    subjectId: String(row.subject_id),
    authorId: String(row.author_id),
    type: row.type as Question['type'],
    difficulty: row.difficulty as Question['difficulty'],
    points: Number(row.points ?? 2),
    stem: String(row.stem),
    passageTitle: pas?.passageTitle,
    passage: pas?.passage,
    imageUrl: (row.image_url as string | null) ?? undefined,
    options: (row.options as Question['options'] | null) ?? undefined,
    correctOptionIds: (row.correct_option_ids as string[] | null) ?? undefined,
    correctBoolean:
      row.correct_boolean === null || row.correct_boolean === undefined
        ? undefined
        : Boolean(row.correct_boolean),
    acceptedAnswers: (row.accepted_answers as string[] | null) ?? undefined,
    matchingPairs: (row.matching_pairs as Question['matchingPairs'] | null) ?? undefined,
    rubric: (row.rubric as Question['rubric'] | null) ?? undefined,
    explanation: (row.explanation as string | null) ?? undefined,
    tags: meta?.questionTags?.[id] ?? ((row.tags as string[] | null) ?? undefined),
    createdAt: String(row.created_at),
  };
}

function mapExamRow(row: Record<string, unknown>, meta?: StructureMeta): Exam {
  const id = String(row.id);
  const target = meta?.examTargets?.[id];
  const accessPin = target?.accessPin ?? ((row.access_pin as string | null) ?? undefined);
  return {
    id,
    title: String(row.title),
    description: String(row.description ?? ''),
    assessmentType: (row.assessment_type as Exam['assessmentType']) ?? 'exam',
    subjectId: String(row.subject_id),
    departmentId: String(row.department_id ?? ''),
    targetStageId: target?.targetStageId ?? ((row.target_stage_id as string | null) ?? undefined),
    targetSectionIds:
      target?.targetSectionIds ?? ((row.target_section_ids as string[] | null) ?? []),
    academicYearId: String(row.academic_year_id ?? ''),
    teacherId: String(row.teacher_id),
    durationMinutes: Number(row.duration_minutes),
    passingScorePercent: Number(row.passing_score_percent ?? 50),
    attemptLimit: Number(row.attempt_limit ?? 1),
    negativeMarkingPenalty: Number(row.negative_marking_penalty ?? 0),
    availableFrom: String(row.available_from),
    availableUntil: String(row.available_until),
    maxViolations: Number(row.max_violations ?? 3),
    shuffleQuestions: Boolean(row.shuffle_questions),
    shuffleOptions: Boolean(row.shuffle_options),
    selectionMode: (row.selection_mode as Exam['selectionMode']) ?? 'fixed',
    questionIds: (row.question_ids as string[] | null) ?? [],
    poolConfig: (row.pool_config as Exam['poolConfig'] | null) ?? undefined,
    blueprintTags: target?.blueprintTags ?? undefined,
    curvePoints: Number(target?.curvePoints ?? 0),
    resultsReleased: Boolean(row.results_released),
    status: (row.status as Exam['status']) ?? 'published',
    accessPin,
    hasAccessPin: Boolean(accessPin),
    requireFullscreen: target?.requireFullscreen ?? Boolean(row.require_fullscreen),
    createdAt: String(row.created_at),
  };
}

function mapSubmissionRow(row: Record<string, unknown>, meta?: StructureMeta): Submission {
  const id = String(row.id);
  const rt = meta?.submissionRuntime?.[id];
  return {
    id,
    examId: String(row.exam_id),
    studentId: String(row.student_id),
    attemptNumber: Number(row.attempt_number),
    status: row.status as Submission['status'],
    startedAt: String(row.started_at),
    expiresAt: String(row.expires_at),
    submittedAt: (row.submitted_at as string | null) ?? undefined,
    lastSyncedAt: String(row.last_synced_at),
    orderedQuestionIds: (row.ordered_question_ids as string[] | null) ?? [],
    optionOrderMap: (row.option_order_map as Record<string, string[]> | null) ?? {},
    answers: (row.answers as Submission['answers'] | null) ?? {},
    flaggedQuestionIds: (row.flagged_question_ids as string[] | null) ?? [],
    violations: (row.violations as Submission['violations'] | null) ?? [],
    autoScore: Number(row.auto_score ?? 0),
    manualScore: Number(row.manual_score ?? 0),
    totalScore: Number(row.total_score ?? 0),
    maxPossibleScore: Number(row.max_possible_score ?? 0),
    percentage: Number(row.percentage ?? 0),
    passed: Boolean(row.passed),
    manualGrades: (row.manual_grades as Submission['manualGrades'] | null) ?? {},
    proctorWarnings:
      meta?.submissionWarnings?.[id] ??
      ((row.proctor_warnings as Submission['proctorWarnings'] | null) ?? []),
    appeal: meta?.submissionAppeals?.[id] ?? undefined,
    isPaperEntry: meta?.submissionPaperFlags?.[id] ?? false,
    isPaused: rt?.isPaused,
    pausedAt: rt?.pausedAt,
    totalPausedMs: rt?.totalPausedMs,
    accommodationAppliedPercent: rt?.accommodationAppliedPercent,
    verificationCode: rt?.verificationCode,
    autoSubmittedReason:
      (row.auto_submitted_reason as Submission['autoSubmittedReason'] | null) ?? undefined,
  };
}

function mapAuditRow(row: Record<string, unknown>): AuditLog {
  return {
    id: String(row.id),
    timestamp: String(row.timestamp),
    actorId: String(row.actor_id),
    actorName: String(row.actor_name),
    actorRole: row.actor_role as AuditLog['actorRole'],
    action: String(row.action),
    category: row.category as AuditLog['category'],
    target: String(row.target),
    details: String(row.details),
  };
}

export async function ensureSupabaseInitialized(): Promise<void> {
  if (supabaseInitialized) return;
  if (supabaseInitPromise) return supabaseInitPromise;

  supabaseInitPromise = (async () => {
    try {
      const sb = getSupabaseAdmin();
      const [
        usersCheck,
        yearsCheck,
        deptsCheck,
        subjectsCheck,
        questionsCheck,
        examsCheck,
        submissionsCheck,
        auditCheck,
      ] = await Promise.all([
        sb.from('exam_users').select('id').limit(1),
        sb.from('exam_academic_years').select('id').limit(1),
        sb.from('exam_departments').select('id').limit(1),
        sb.from('exam_subjects').select('id').limit(1),
        sb.from('exam_questions').select('id').limit(1),
        sb.from('exam_exams').select('id').limit(1),
        sb.from('exam_submissions').select('id').limit(1),
        sb.from('exam_audit_logs').select('id').limit(1),
      ]);

      for (const check of [
        usersCheck,
        yearsCheck,
        deptsCheck,
        subjectsCheck,
        questionsCheck,
        examsCheck,
        submissionsCheck,
        auditCheck,
      ]) {
        if (check.error) throw check.error;
      }

      if (!yearsCheck.data || yearsCheck.data.length === 0) {
        const defYear = buildDefaultAcademicYear();
        const { error: yearSeedErr } = await sb.from('exam_academic_years').upsert(
          {
            id: defYear.id,
            name: defYear.name,
            is_active: defYear.isActive,
            start_date: defYear.startDate,
            end_date: defYear.endDate,
          },
          { onConflict: 'id' }
        );
        if (yearSeedErr) throw yearSeedErr;
      }

      const existing = usersCheck.data;
      if (existing && existing.length > 0) {
        supabaseInitialized = true;
        return;
      }

      if (INITIAL_SEED_DATA.users.length > 0) {
        const { error: insertErr } = await sb.from('exam_users').upsert(
          INITIAL_SEED_DATA.users.map((u) => ({
            id: u.id,
            uid: null,
            full_name: u.fullName,
            username: u.username.toLowerCase(),
            email: u.email.toLowerCase(),
            role: u.role,
            is_main_admin: Boolean(u.isMainAdmin || u.id === 'usr-admin-1'),
            department_id: u.departmentId ?? null,
            academic_year_id: u.academicYearId ?? null,
            assigned_subject_ids: u.assignedSubjectIds ?? null,
            student_code: u.studentCode ?? null,
            status: u.status,
            password_hash: u.passwordHash ?? null,
            encrypted_vault_password: null,
            created_at: u.createdAt,
          })),
          { onConflict: 'id' }
        );
        if (insertErr) throw insertErr;
      }

      supabaseInitialized = true;
    } catch (error) {
      const detail = formatSupabaseError(error);
      console.error('Supabase initialization failed:', detail);
      const errCode =
        error && typeof error === 'object' ? (error as { code?: string }).code : undefined;
      if (errCode === '42501') {
        throw new Error(
          'Database permissions missing for service_role. Please run the GRANT SQL statement in Supabase SQL Editor.',
          { cause: error }
        );
      }
      throw new Error('Database initialization failed. Please try again later.', {
        cause: error,
      });
    } finally {
      supabaseInitPromise = null;
    }
  })();

  return supabaseInitPromise;
}

export async function sbHasConfiguredAdmin(): Promise<boolean> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { data, error } = await sb
      .from('exam_users')
      .select('id, password_hash, uid')
      .eq('role', 'admin');
    if (error) throw error;
    return (data || []).some((r) => Boolean(r.password_hash || r.uid));
  } catch (error) {
    const detail = formatSupabaseError(error);
    console.error('Supabase auth check failed:', detail);
    if (error instanceof Error && error.message.includes('service_role')) {
      throw error;
    }
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sbGetAllUsers(): Promise<UserWithVault[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const [usersRes, meta] = await Promise.all([
      sb.from('exam_users').select('*').order('created_at', { ascending: false }),
      readStructureMeta(),
    ]);
    if (usersRes.error) throw usersRes.error;
    return (usersRes.data || []).map((r) => mapUserRow(r as Record<string, unknown>, meta));
  } catch (error) {
    throwSupabaseReadError('Supabase getAllUsers failed:', error);
  }
}

export async function sbFindUserById(id: string): Promise<UserWithVault | null> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const [userRes, meta] = await Promise.all([
      sb.from('exam_users').select('*').eq('id', id).maybeSingle(),
      readStructureMeta(),
    ]);
    if (userRes.error) throw userRes.error;
    return userRes.data ? mapUserRow(userRes.data as Record<string, unknown>, meta) : null;
  } catch (error) {
    throwSupabaseReadError('Supabase findUserById failed:', error);
  }
}

export async function sbFindUserByUsername(username: string): Promise<UserWithVault | null> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const [userRes, meta] = await Promise.all([
      sb.from('exam_users').select('*').eq('username', username.trim().toLowerCase()).maybeSingle(),
      readStructureMeta(),
    ]);
    if (userRes.error) throw userRes.error;
    return userRes.data ? mapUserRow(userRes.data as Record<string, unknown>, meta) : null;
  } catch (error) {
    throwSupabaseReadError('Supabase findUserByUsername failed:', error);
  }
}

export async function sbFindUserByFirebaseIdentity(
  uid: string,
  email?: string
): Promise<UserWithVault | null> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const meta = await readStructureMeta();
    const { data: byUid, error: uidErr } = await sb
      .from('exam_users')
      .select('*')
      .eq('uid', uid)
      .maybeSingle();
    if (uidErr) throw uidErr;
    if (byUid) return mapUserRow(byUid as Record<string, unknown>, meta);

    if (email) {
      const cleanEmail = email.trim().toLowerCase();
      const { data: byEmail, error: emailErr } = await sb
        .from('exam_users')
        .select('*')
        .eq('email', cleanEmail)
        .maybeSingle();
      if (emailErr) throw emailErr;
      if (byEmail) {
        const { data: updated, error: updErr } = await sb
          .from('exam_users')
          .update({ uid })
          .eq('id', byEmail.id)
          .select('*')
          .single();
        if (updErr) throw updErr;
        return mapUserRow(updated as Record<string, unknown>, meta);
      }
    }
    return null;
  } catch (error) {
    throwSupabaseReadError('Supabase findUserByFirebaseIdentity failed:', error);
  }
}

export async function sbUpsertUserRecord(
  record: UserWithVault & { plainPassword?: string }
): Promise<UserWithVault> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const encryptedVault =
      record.plainPassword !== undefined
        ? encryptVaultSecret(record.plainPassword)
        : record.encryptedVaultPassword ?? null;

    const { data, error } = await sb
      .from('exam_users')
      .upsert(
        {
          id: record.id,
          uid: record.uid ?? null,
          full_name: record.fullName,
          username: record.username.toLowerCase(),
          email: record.email.toLowerCase(),
          role: record.role,
          is_main_admin: Boolean(record.isMainAdmin),
          department_id: record.departmentId ?? null,
          academic_year_id: record.academicYearId ?? null,
          assigned_subject_ids: record.assignedSubjectIds ?? null,
          student_code: record.studentCode ?? null,
          status: record.status,
          password_hash: record.passwordHash ?? null,
          encrypted_vault_password: encryptedVault,
          created_at: record.createdAt,
        },
        { onConflict: 'id' }
      )
      .select('*')
      .single();

    if (error) throw error;

    const meta = await readStructureMeta();
    let metaDirty = false;
    const hasExtraPlacement =
      record.stageId !== undefined ||
      record.sectionId !== undefined ||
      record.assignedStageIds !== undefined ||
      record.assignedSectionIds !== undefined;

    if (hasExtraPlacement) {
      meta.userPlacements[record.id] = {
        stageId: record.stageId,
        sectionId: record.sectionId,
        assignedStageIds: record.assignedStageIds,
        assignedSectionIds: record.assignedSectionIds,
      };
      metaDirty = true;
    }
    if (record.accommodationExtraPercent !== undefined || record.accommodationNote !== undefined) {
      meta.userAccommodations[record.id] = {
        extraTimePercent: record.accommodationExtraPercent,
        note: record.accommodationNote,
      };
      metaDirty = true;
    }
    if (metaDirty) {
      await writeStructureMeta(meta);
    }

    return mapUserRow(data as Record<string, unknown>, meta);
  } catch (error) {
    throwSupabaseWriteError('Supabase upsertUserRecord failed:', error);
  }
}

export async function sbUpdateUserFields(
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
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const updateValues: Record<string, unknown> = {};
    if (patch.uid !== undefined) updateValues.uid = patch.uid;
    if (patch.fullName !== undefined) updateValues.full_name = patch.fullName;
    if (patch.username !== undefined) updateValues.username = patch.username.toLowerCase();
    if (patch.email !== undefined) updateValues.email = patch.email.toLowerCase();
    if (patch.isMainAdmin !== undefined) updateValues.is_main_admin = patch.isMainAdmin;
    if (patch.departmentId !== undefined) updateValues.department_id = patch.departmentId;
    if (patch.assignedSubjectIds !== undefined)
      updateValues.assigned_subject_ids = patch.assignedSubjectIds;
    if (patch.status !== undefined) updateValues.status = patch.status;
    if (patch.passwordHash !== undefined) updateValues.password_hash = patch.passwordHash;
    if (patch.plainPassword !== undefined) {
      updateValues.encrypted_vault_password = encryptVaultSecret(patch.plainPassword);
    }

    let rowData: Record<string, unknown> | null = null;
    if (Object.keys(updateValues).length > 0) {
      const { data, error } = await sb
        .from('exam_users')
        .update(updateValues)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      rowData = data as Record<string, unknown> | null;
    } else {
      const { data, error } = await sb.from('exam_users').select('*').eq('id', id).maybeSingle();
      if (error) throw error;
      rowData = data as Record<string, unknown> | null;
    }

    if (!rowData) return null;

    const meta = await readStructureMeta();
    let metaDirty = false;
    const touchesPlacement =
      patch.stageId !== undefined ||
      patch.sectionId !== undefined ||
      patch.assignedStageIds !== undefined ||
      patch.assignedSectionIds !== undefined;
    if (touchesPlacement) {
      const curr = meta.userPlacements[id] || {};
      meta.userPlacements[id] = {
        stageId: patch.stageId !== undefined ? patch.stageId ?? undefined : curr.stageId,
        sectionId: patch.sectionId !== undefined ? patch.sectionId ?? undefined : curr.sectionId,
        assignedStageIds:
          patch.assignedStageIds !== undefined ? patch.assignedStageIds : curr.assignedStageIds,
        assignedSectionIds:
          patch.assignedSectionIds !== undefined
            ? patch.assignedSectionIds
            : curr.assignedSectionIds,
      };
      metaDirty = true;
    }
    if (patch.accommodationExtraPercent !== undefined || patch.accommodationNote !== undefined) {
      const curr = meta.userAccommodations[id] || {};
      const nextExtra =
        patch.accommodationExtraPercent !== undefined
          ? patch.accommodationExtraPercent ?? undefined
          : curr.extraTimePercent;
      const nextNote =
        patch.accommodationNote !== undefined
          ? patch.accommodationNote || undefined
          : curr.note;
      if (nextExtra || nextNote) {
        meta.userAccommodations[id] = { extraTimePercent: nextExtra, note: nextNote };
      } else {
        delete meta.userAccommodations[id];
      }
      metaDirty = true;
    }
    if (metaDirty) {
      await writeStructureMeta(meta);
    }

    return mapUserRow(rowData, meta);
  } catch (error) {
    throwSupabaseWriteError('Supabase updateUserFields failed:', error);
  }
}

export async function sbDeleteUserRecord(id: string): Promise<boolean> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { data, error } = await sb.from('exam_users').delete().eq('id', id).select('id');
    if (error) throw error;
    if (!data || data.length === 0) return false;
    const meta = await readStructureMeta();
    let dirty = false;
    if (id in meta.userPlacements) {
      delete meta.userPlacements[id];
      dirty = true;
    }
    if (id in meta.userAccommodations) {
      delete meta.userAccommodations[id];
      dirty = true;
    }
    if (dirty) {
      await writeStructureMeta(meta);
    }
    return true;
  } catch (error) {
    throwSupabaseWriteError('Supabase deleteUserRecord failed:', error);
  }
}

export async function sbGetAcademicStructure(): Promise<{
  academicYears: AcademicYear[];
  departments: Department[];
  stages: AcademicStage[];
  sections: ClassSection[];
  subjects: Subject[];
}> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const [yearsRes, deptsRes, subsRes, meta] = await Promise.all([
      sb.from('exam_academic_years').select('*').order('id', { ascending: false }),
      sb.from('exam_departments').select('*').order('name', { ascending: true }),
      sb.from('exam_subjects').select('*').order('name', { ascending: true }),
      readStructureMeta(),
    ]);
    if (yearsRes.error) throw yearsRes.error;
    if (deptsRes.error) throw deptsRes.error;
    if (subsRes.error) throw subsRes.error;

    return {
      academicYears: (yearsRes.data || []).map((r) => ({
        id: String(r.id),
        name: String(r.name),
        isActive: Boolean(r.is_active),
        startDate: String(r.start_date),
        endDate: String(r.end_date),
      })),
      departments: (deptsRes.data || []).map((r) => {
        const id = String(r.id);
        return {
          id,
          name: String(r.name),
          code: String(r.code),
          headName: String(r.head_name),
          institutionLevel:
            meta.deptLevels[id] ??
            ((r.institution_level as InstitutionLevel | null) ?? undefined),
        };
      }),
      stages: [...meta.stages].sort(
        (a, b) => (a.orderIndex ?? 1) - (b.orderIndex ?? 1) || a.name.localeCompare(b.name)
      ),
      sections: [...meta.sections].sort((a, b) => a.name.localeCompare(b.name)),
      subjects: (subsRes.data || []).map((r) => {
        const id = String(r.id);
        return {
          id,
          name: String(r.name),
          code: String(r.code),
          departmentId: String(r.department_id),
          stageId: meta.subjectStages[id] ?? ((r.stage_id as string | null) ?? undefined),
          academicYearId: String(r.academic_year_id),
        };
      }),
    };
  } catch (error) {
    throwSupabaseReadError('Supabase getAcademicStructure failed:', error);
  }
}

export async function sbCreateAcademicYearRecord(year: AcademicYear): Promise<AcademicYear[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    if (year.isActive) {
      await sb.from('exam_academic_years').update({ is_active: false }).neq('id', '');
    }
    const { error } = await sb.from('exam_academic_years').insert({
      id: year.id,
      name: year.name,
      is_active: year.isActive,
      start_date: year.startDate,
      end_date: year.endDate,
    });
    if (error) throw error;
    return (await sbGetAcademicStructure()).academicYears;
  } catch (error) {
    throwSupabaseWriteError('Supabase createAcademicYear failed:', error);
  }
}

export async function sbActivateAcademicYearRecord(id: string): Promise<AcademicYear[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    await sb.from('exam_academic_years').update({ is_active: false }).neq('id', '');
    const { error } = await sb
      .from('exam_academic_years')
      .update({ is_active: true })
      .eq('id', id);
    if (error) throw error;
    return (await sbGetAcademicStructure()).academicYears;
  } catch (error) {
    throwSupabaseWriteError('Supabase activateAcademicYear failed:', error);
  }
}

export async function sbCreateDepartmentRecord(dept: Department): Promise<Department[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { error } = await sb.from('exam_departments').insert({
      id: dept.id,
      name: dept.name,
      code: dept.code,
      head_name: dept.headName,
    });
    if (error) throw error;
    if (dept.institutionLevel) {
      const meta = await readStructureMeta();
      meta.deptLevels[dept.id] = dept.institutionLevel;
      await writeStructureMeta(meta);
    }
    return (await sbGetAcademicStructure()).departments;
  } catch (error) {
    throwSupabaseWriteError('Supabase createDepartment failed:', error);
  }
}

export async function sbUpdateDepartmentRecord(
  id: string,
  patch: Partial<{ name: string; code: string; headName: string; institutionLevel: InstitutionLevel | null }>
): Promise<Department[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const values: Record<string, unknown> = {};
    if (patch.name !== undefined) values.name = patch.name;
    if (patch.code !== undefined) values.code = patch.code;
    if (patch.headName !== undefined) values.head_name = patch.headName;
    if (Object.keys(values).length > 0) {
      const { error } = await sb.from('exam_departments').update(values).eq('id', id);
      if (error) throw error;
    }
    if (patch.institutionLevel !== undefined) {
      const meta = await readStructureMeta();
      if (patch.institutionLevel) {
        meta.deptLevels[id] = patch.institutionLevel;
      } else {
        delete meta.deptLevels[id];
      }
      await writeStructureMeta(meta);
    }
    return (await sbGetAcademicStructure()).departments;
  } catch (error) {
    throwSupabaseWriteError('Supabase updateDepartment failed:', error);
  }
}

export async function sbDeleteDepartmentRecord(id: string): Promise<{
  departments: Department[];
  stages: AcademicStage[];
  sections: ClassSection[];
  subjects: Subject[];
}> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const meta = await readStructureMeta();
    const { data: subs } = await sb
      .from('exam_subjects')
      .select('id')
      .eq('department_id', id);
    for (const s of subs || []) {
      delete meta.subjectStages[String(s.id)];
    }
    meta.sections = meta.sections.filter((sec) => sec.departmentId !== id);
    meta.stages = meta.stages.filter((st) => st.departmentId !== id);
    delete meta.deptLevels[id];
    await writeStructureMeta(meta);

    const { error: subDelErr } = await sb.from('exam_subjects').delete().eq('department_id', id);
    if (subDelErr) throw subDelErr;
    const { error: deptDelErr } = await sb.from('exam_departments').delete().eq('id', id);
    if (deptDelErr) throw deptDelErr;

    const academic = await sbGetAcademicStructure();
    return {
      departments: academic.departments,
      stages: academic.stages,
      sections: academic.sections,
      subjects: academic.subjects,
    };
  } catch (error) {
    throwSupabaseWriteError('Supabase deleteDepartment failed:', error);
  }
}

export async function sbCreateStageRecord(stage: AcademicStage): Promise<AcademicStage[]> {
  try {
    await ensureSupabaseInitialized();
    const meta = await readStructureMeta();
    meta.stages.push(stage);
    await writeStructureMeta(meta);
    return (await sbGetAcademicStructure()).stages;
  } catch (error) {
    throwSupabaseWriteError('Supabase createStage failed:', error);
  }
}

export async function sbUpdateStageRecord(
  id: string,
  patch: Partial<{ name: string; code: string; departmentId: string; orderIndex: number }>
): Promise<AcademicStage[]> {
  try {
    await ensureSupabaseInitialized();
    const meta = await readStructureMeta();
    meta.stages = meta.stages.map((st) => (st.id === id ? { ...st, ...patch } : st));
    await writeStructureMeta(meta);
    return (await sbGetAcademicStructure()).stages;
  } catch (error) {
    throwSupabaseWriteError('Supabase updateStage failed:', error);
  }
}

export async function sbDeleteStageRecord(id: string): Promise<{
  stages: AcademicStage[];
  sections: ClassSection[];
  subjects: Subject[];
}> {
  try {
    await ensureSupabaseInitialized();
    const meta = await readStructureMeta();
    meta.stages = meta.stages.filter((st) => st.id !== id);
    meta.sections = meta.sections.filter((sec) => sec.stageId !== id);
    for (const [subId, stId] of Object.entries(meta.subjectStages)) {
      if (stId === id) {
        delete meta.subjectStages[subId];
      }
    }
    await writeStructureMeta(meta);
    const academic = await sbGetAcademicStructure();
    return {
      stages: academic.stages,
      sections: academic.sections,
      subjects: academic.subjects,
    };
  } catch (error) {
    throwSupabaseWriteError('Supabase deleteStage failed:', error);
  }
}

export async function sbCreateSectionRecord(sec: ClassSection): Promise<ClassSection[]> {
  try {
    await ensureSupabaseInitialized();
    const meta = await readStructureMeta();
    meta.sections.push(sec);
    await writeStructureMeta(meta);
    return (await sbGetAcademicStructure()).sections;
  } catch (error) {
    throwSupabaseWriteError('Supabase createSection failed:', error);
  }
}

export async function sbUpdateSectionRecord(
  id: string,
  patch: Partial<{ name: string; code: string; departmentId: string; stageId: string }>
): Promise<ClassSection[]> {
  try {
    await ensureSupabaseInitialized();
    const meta = await readStructureMeta();
    meta.sections = meta.sections.map((sec) => (sec.id === id ? { ...sec, ...patch } : sec));
    await writeStructureMeta(meta);
    return (await sbGetAcademicStructure()).sections;
  } catch (error) {
    throwSupabaseWriteError('Supabase updateSection failed:', error);
  }
}

export async function sbDeleteSectionRecord(id: string): Promise<ClassSection[]> {
  try {
    await ensureSupabaseInitialized();
    const meta = await readStructureMeta();
    meta.sections = meta.sections.filter((sec) => sec.id !== id);
    await writeStructureMeta(meta);
    return (await sbGetAcademicStructure()).sections;
  } catch (error) {
    throwSupabaseWriteError('Supabase deleteSection failed:', error);
  }
}

export async function sbCreateSubjectRecord(sub: Subject): Promise<Subject[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const academicYearId = await ensureSupabaseActiveAcademicYearId(sub.academicYearId);
    const { error } = await sb.from('exam_subjects').upsert(
      {
        id: sub.id,
        name: sub.name,
        code: sub.code,
        department_id: sub.departmentId,
        academic_year_id: academicYearId,
      },
      { onConflict: 'id' }
    );
    if (error) throw error;
    if (sub.stageId) {
      const meta = await readStructureMeta();
      meta.subjectStages[sub.id] = sub.stageId;
      await writeStructureMeta(meta);
    }
    return (await sbGetAcademicStructure()).subjects;
  } catch (error) {
    throwSupabaseWriteError('Supabase createSubject failed:', error);
  }
}

export async function sbUpdateSubjectRecord(
  id: string,
  patch: Partial<{ name: string; code: string; departmentId: string; stageId: string | null }>
): Promise<Subject[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const values: Record<string, unknown> = {};
    if (patch.name !== undefined) values.name = patch.name;
    if (patch.code !== undefined) values.code = patch.code;
    if (patch.departmentId !== undefined) values.department_id = patch.departmentId;
    if (Object.keys(values).length > 0) {
      const { error } = await sb.from('exam_subjects').update(values).eq('id', id);
      if (error) throw error;
    }
    if (patch.stageId !== undefined) {
      const meta = await readStructureMeta();
      if (patch.stageId) {
        meta.subjectStages[id] = patch.stageId;
      } else {
        delete meta.subjectStages[id];
      }
      await writeStructureMeta(meta);
    }
    return (await sbGetAcademicStructure()).subjects;
  } catch (error) {
    throwSupabaseWriteError('Supabase updateSubject failed:', error);
  }
}

export async function sbDeleteSubjectRecord(id: string): Promise<Subject[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { error } = await sb.from('exam_subjects').delete().eq('id', id);
    if (error) throw error;
    const meta = await readStructureMeta();
    if (meta.subjectStages[id] !== undefined) {
      delete meta.subjectStages[id];
      await writeStructureMeta(meta);
    }
    return (await sbGetAcademicStructure()).subjects;
  } catch (error) {
    throwSupabaseWriteError('Supabase deleteSubject failed:', error);
  }
}

export async function sbGetAllQuestions(): Promise<Question[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const [res, meta] = await Promise.all([
      sb.from('exam_questions').select('*').order('created_at', { ascending: false }),
      readStructureMeta(),
    ]);
    if (res.error) throw res.error;
    return (res.data || []).map((r) => mapQuestionRow(r as Record<string, unknown>, meta));
  } catch (error) {
    throwSupabaseReadError('Supabase getAllQuestions failed:', error);
  }
}

export async function sbCreateQuestionRecord(q: Question): Promise<void> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { error } = await sb.from('exam_questions').insert({
      id: q.id,
      subject_id: q.subjectId,
      author_id: q.authorId,
      type: q.type,
      difficulty: q.difficulty,
      points: q.points,
      stem: q.stem,
      image_url: q.imageUrl ?? null,
      options: q.options ?? null,
      correct_option_ids: q.correctOptionIds ?? null,
      correct_boolean: q.correctBoolean ?? null,
      accepted_answers: q.acceptedAnswers ?? null,
      matching_pairs: q.matchingPairs ?? null,
      rubric: q.rubric ?? null,
      explanation: q.explanation ?? null,
      created_at: q.createdAt,
    });
    if (error) throw error;
    if ((q.tags && q.tags.length > 0) || q.passage || q.passageTitle) {
      const meta = await readStructureMeta();
      if (q.tags && q.tags.length > 0) meta.questionTags[q.id] = q.tags;
      if (q.passage || q.passageTitle) {
        meta.questionPassages[q.id] = {
          passageTitle: q.passageTitle || undefined,
          passage: q.passage || undefined,
        };
      }
      await writeStructureMeta(meta);
    }
  } catch (error) {
    throwSupabaseWriteError('Supabase createQuestion failed:', error);
  }
}

export async function sbUpdateQuestionRecord(
  id: string,
  patch: Partial<Question>
): Promise<Question | null> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const values: Record<string, unknown> = {};
    if (patch.subjectId !== undefined) values.subject_id = patch.subjectId;
    if (patch.type !== undefined) values.type = patch.type;
    if (patch.difficulty !== undefined) values.difficulty = patch.difficulty;
    if (patch.points !== undefined) values.points = patch.points;
    if (patch.stem !== undefined) values.stem = patch.stem;
    if (patch.imageUrl !== undefined) values.image_url = patch.imageUrl || null;
    if (patch.options !== undefined) values.options = patch.options ?? null;
    if (patch.correctOptionIds !== undefined)
      values.correct_option_ids = patch.correctOptionIds ?? null;
    if (patch.correctBoolean !== undefined) values.correct_boolean = patch.correctBoolean ?? null;
    if (patch.acceptedAnswers !== undefined) values.accepted_answers = patch.acceptedAnswers ?? null;
    if (patch.matchingPairs !== undefined) values.matching_pairs = patch.matchingPairs ?? null;
    if (patch.rubric !== undefined) values.rubric = patch.rubric ?? null;
    if (patch.explanation !== undefined) values.explanation = patch.explanation || null;

    let rowData: Record<string, unknown> | null = null;
    if (Object.keys(values).length > 0) {
      const { data, error } = await sb
        .from('exam_questions')
        .update(values)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      rowData = data as Record<string, unknown> | null;
    } else {
      const { data, error } = await sb.from('exam_questions').select('*').eq('id', id).maybeSingle();
      if (error) throw error;
      rowData = data as Record<string, unknown> | null;
    }
    if (!rowData) return null;

    const meta = await readStructureMeta();
    let metaDirty = false;
    if (patch.tags !== undefined) {
      if (patch.tags && patch.tags.length > 0) {
        meta.questionTags[id] = patch.tags;
      } else {
        delete meta.questionTags[id];
      }
      metaDirty = true;
    }
    if (patch.passage !== undefined || patch.passageTitle !== undefined) {
      const curr = meta.questionPassages[id] || {};
      const nextTitle =
        patch.passageTitle !== undefined ? patch.passageTitle || undefined : curr.passageTitle;
      const nextBody = patch.passage !== undefined ? patch.passage || undefined : curr.passage;
      if (nextTitle || nextBody) {
        meta.questionPassages[id] = { passageTitle: nextTitle, passage: nextBody };
      } else {
        delete meta.questionPassages[id];
      }
      metaDirty = true;
    }
    if (metaDirty) {
      await writeStructureMeta(meta);
    }
    return mapQuestionRow(rowData, meta);
  } catch (error) {
    throwSupabaseWriteError('Supabase updateQuestion failed:', error);
  }
}

export async function sbFindQuestionById(id: string): Promise<Question | null> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const [res, meta] = await Promise.all([
      sb.from('exam_questions').select('*').eq('id', id).maybeSingle(),
      readStructureMeta(),
    ]);
    if (res.error) throw res.error;
    return res.data ? mapQuestionRow(res.data as Record<string, unknown>, meta) : null;
  } catch (error) {
    throwSupabaseReadError('Supabase findQuestion failed:', error);
  }
}

export async function sbDeleteQuestionRecord(id: string): Promise<void> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { error } = await sb.from('exam_questions').delete().eq('id', id);
    if (error) throw error;

    const allExams = await sbGetAllExams();
    for (const ex of allExams) {
      if (ex.questionIds.includes(id)) {
        await sb
          .from('exam_exams')
          .update({ question_ids: ex.questionIds.filter((qid) => qid !== id) })
          .eq('id', ex.id);
      }
    }
  } catch (error) {
    throwSupabaseWriteError('Supabase deleteQuestion failed:', error);
  }
}

export async function sbGetAllExams(): Promise<Exam[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const [examsRes, meta] = await Promise.all([
      sb.from('exam_exams').select('*').order('created_at', { ascending: false }),
      readStructureMeta(),
    ]);
    if (examsRes.error) throw examsRes.error;
    return (examsRes.data || []).map((r) => mapExamRow(r as Record<string, unknown>, meta));
  } catch (error) {
    throwSupabaseReadError('Supabase getAllExams failed:', error);
  }
}

export async function sbFindExamById(id: string): Promise<Exam | null> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const [examRes, meta] = await Promise.all([
      sb.from('exam_exams').select('*').eq('id', id).maybeSingle(),
      readStructureMeta(),
    ]);
    if (examRes.error) throw examRes.error;
    return examRes.data ? mapExamRow(examRes.data as Record<string, unknown>, meta) : null;
  } catch (error) {
    throwSupabaseReadError('Supabase findExam failed:', error);
  }
}

export async function sbCreateExamRecord(e: Exam): Promise<void> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { error } = await sb.from('exam_exams').insert({
      id: e.id,
      title: e.title,
      description: e.description || '',
      assessment_type: e.assessmentType || 'exam',
      subject_id: e.subjectId,
      department_id: e.departmentId || '',
      academic_year_id: e.academicYearId || '',
      teacher_id: e.teacherId,
      duration_minutes: e.durationMinutes,
      passing_score_percent: e.passingScorePercent,
      attempt_limit: e.attemptLimit,
      negative_marking_penalty: e.negativeMarkingPenalty,
      available_from: e.availableFrom,
      available_until: e.availableUntil,
      max_violations: e.maxViolations,
      shuffle_questions: e.shuffleQuestions,
      shuffle_options: e.shuffleOptions,
      selection_mode: e.selectionMode,
      question_ids: e.questionIds || [],
      pool_config: e.poolConfig ?? null,
      results_released: e.resultsReleased,
      status: e.status,
      created_at: e.createdAt,
    });
    if (error) throw error;

    if (
      e.targetStageId ||
      (e.targetSectionIds && e.targetSectionIds.length > 0) ||
      e.accessPin ||
      e.requireFullscreen ||
      (e.blueprintTags && e.blueprintTags.length > 0) ||
      Number(e.curvePoints || 0) !== 0
    ) {
      const meta = await readStructureMeta();
      meta.examTargets[e.id] = {
        targetStageId: e.targetStageId,
        targetSectionIds: e.targetSectionIds || [],
        accessPin: e.accessPin || undefined,
        requireFullscreen: Boolean(e.requireFullscreen),
        blueprintTags: e.blueprintTags && e.blueprintTags.length > 0 ? e.blueprintTags : undefined,
        curvePoints: Number(e.curvePoints || 0),
      };
      await writeStructureMeta(meta);
    }
  } catch (error) {
    throwSupabaseWriteError('Supabase createExam failed:', error);
  }
}

export async function sbUpdateExamRecord(id: string, patch: Partial<Exam>): Promise<Exam | null> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const values: Record<string, unknown> = {};
    if (patch.title !== undefined) values.title = patch.title;
    if (patch.description !== undefined) values.description = patch.description;
    if (patch.assessmentType !== undefined) values.assessment_type = patch.assessmentType;
    if (patch.subjectId !== undefined) values.subject_id = patch.subjectId;
    if (patch.departmentId !== undefined) values.department_id = patch.departmentId;
    if (patch.durationMinutes !== undefined) values.duration_minutes = patch.durationMinutes;
    if (patch.passingScorePercent !== undefined)
      values.passing_score_percent = patch.passingScorePercent;
    if (patch.attemptLimit !== undefined) values.attempt_limit = patch.attemptLimit;
    if (patch.negativeMarkingPenalty !== undefined)
      values.negative_marking_penalty = patch.negativeMarkingPenalty;
    if (patch.availableFrom !== undefined) values.available_from = patch.availableFrom;
    if (patch.availableUntil !== undefined) values.available_until = patch.availableUntil;
    if (patch.maxViolations !== undefined) values.max_violations = patch.maxViolations;
    if (patch.shuffleQuestions !== undefined) values.shuffle_questions = patch.shuffleQuestions;
    if (patch.shuffleOptions !== undefined) values.shuffle_options = patch.shuffleOptions;
    if (patch.selectionMode !== undefined) values.selection_mode = patch.selectionMode;
    if (patch.questionIds !== undefined) values.question_ids = patch.questionIds;
    if (patch.poolConfig !== undefined) values.pool_config = patch.poolConfig ?? null;
    if (patch.resultsReleased !== undefined) values.results_released = patch.resultsReleased;
    if (patch.status !== undefined) values.status = patch.status;

    let rowData: Record<string, unknown> | null = null;
    if (Object.keys(values).length > 0) {
      const { data, error } = await sb
        .from('exam_exams')
        .update(values)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      rowData = data as Record<string, unknown> | null;
    } else {
      const { data, error } = await sb.from('exam_exams').select('*').eq('id', id).maybeSingle();
      if (error) throw error;
      rowData = data as Record<string, unknown> | null;
    }
    if (!rowData) return null;

    const meta = await readStructureMeta();
    const touchesMeta =
      patch.targetStageId !== undefined ||
      patch.targetSectionIds !== undefined ||
      patch.accessPin !== undefined ||
      patch.requireFullscreen !== undefined ||
      patch.blueprintTags !== undefined ||
      patch.curvePoints !== undefined;
    if (touchesMeta) {
      const curr = meta.examTargets[id] || {};
      meta.examTargets[id] = {
        targetStageId:
          patch.targetStageId !== undefined ? patch.targetStageId || undefined : curr.targetStageId,
        targetSectionIds:
          patch.targetSectionIds !== undefined ? patch.targetSectionIds : curr.targetSectionIds,
        accessPin: patch.accessPin !== undefined ? patch.accessPin || undefined : curr.accessPin,
        requireFullscreen:
          patch.requireFullscreen !== undefined ? patch.requireFullscreen : curr.requireFullscreen,
        blueprintTags:
          patch.blueprintTags !== undefined ? patch.blueprintTags : curr.blueprintTags,
        curvePoints:
          patch.curvePoints !== undefined ? Number(patch.curvePoints) : curr.curvePoints,
      };
      await writeStructureMeta(meta);
    }
    return mapExamRow(rowData, meta);
  } catch (error) {
    throwSupabaseWriteError('Supabase updateExam failed:', error);
  }
}

export async function sbUpdateExamRelease(
  id: string,
  resultsReleased: boolean
): Promise<Exam | null> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const [res, meta] = await Promise.all([
      sb
        .from('exam_exams')
        .update({ results_released: resultsReleased })
        .eq('id', id)
        .select('*')
        .maybeSingle(),
      readStructureMeta(),
    ]);
    if (res.error) throw res.error;
    return res.data ? mapExamRow(res.data as Record<string, unknown>, meta) : null;
  } catch (error) {
    throwSupabaseWriteError('Supabase updateExamRelease failed:', error);
  }
}

export async function sbGetAllSubmissions(): Promise<Submission[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const [res, meta] = await Promise.all([
      sb.from('exam_submissions').select('*').order('started_at', { ascending: false }),
      readStructureMeta(),
    ]);
    if (res.error) throw res.error;
    return (res.data || []).map((r) => mapSubmissionRow(r as Record<string, unknown>, meta));
  } catch (error) {
    throwSupabaseReadError('Supabase getAllSubmissions failed:', error);
  }
}

export async function sbFindSubmissionById(id: string): Promise<Submission | null> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const [res, meta] = await Promise.all([
      sb.from('exam_submissions').select('*').eq('id', id).maybeSingle(),
      readStructureMeta(),
    ]);
    if (res.error) throw res.error;
    return res.data ? mapSubmissionRow(res.data as Record<string, unknown>, meta) : null;
  } catch (error) {
    throwSupabaseReadError('Supabase findSubmission failed:', error);
  }
}

export async function sbUpsertSubmissionRecord(s: Submission): Promise<Submission> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { data, error } = await sb
      .from('exam_submissions')
      .upsert(
        {
          id: s.id,
          exam_id: s.examId,
          student_id: s.studentId,
          attempt_number: s.attemptNumber,
          status: s.status,
          started_at: s.startedAt,
          expires_at: s.expiresAt,
          submitted_at: s.submittedAt ?? null,
          last_synced_at: s.lastSyncedAt,
          ordered_question_ids: s.orderedQuestionIds || [],
          option_order_map: s.optionOrderMap || {},
          answers: s.answers || {},
          flagged_question_ids: s.flaggedQuestionIds || [],
          violations: s.violations || [],
          auto_score: s.autoScore,
          manual_score: s.manualScore,
          total_score: s.totalScore,
          max_possible_score: s.maxPossibleScore,
          percentage: s.percentage,
          passed: s.passed,
          manual_grades: s.manualGrades || {},
          auto_submitted_reason: s.autoSubmittedReason ?? null,
        },
        { onConflict: 'id' }
      )
      .select('*')
      .single();
    if (error) throw error;
    let meta = await readStructureMeta();
    let metaDirty = false;
    if (s.proctorWarnings && s.proctorWarnings.length > 0) {
      meta.submissionWarnings[s.id] = s.proctorWarnings;
      metaDirty = true;
    }
    if (s.appeal !== undefined) {
      meta.submissionAppeals[s.id] = s.appeal;
      metaDirty = true;
    }
    if (s.isPaperEntry) {
      meta.submissionPaperFlags[s.id] = true;
      metaDirty = true;
    }
    if (
      s.isPaused !== undefined ||
      s.pausedAt !== undefined ||
      s.totalPausedMs !== undefined ||
      s.accommodationAppliedPercent !== undefined ||
      s.verificationCode !== undefined
    ) {
      meta.submissionRuntime[s.id] = {
        isPaused: Boolean(s.isPaused),
        pausedAt: s.pausedAt,
        totalPausedMs: s.totalPausedMs,
        accommodationAppliedPercent: s.accommodationAppliedPercent,
        verificationCode: s.verificationCode,
      };
      metaDirty = true;
    }
    if (metaDirty) {
      await writeStructureMeta(meta);
    }
    return mapSubmissionRow(data as Record<string, unknown>, meta);
  } catch (error) {
    throwSupabaseWriteError('Supabase upsertSubmission failed:', error);
  }
}

export async function sbUpdateInstitutionSettingsRecord(
  patch: Partial<InstitutionSettings>
): Promise<InstitutionSettings> {
  try {
    await ensureSupabaseInitialized();
    const meta = await readStructureMeta();
    const next = mergeInstitutionSettings({ ...meta.institutionSettings, ...patch });
    meta.institutionSettings = next;
    await writeStructureMeta(meta);
    return next;
  } catch (error) {
    throwSupabaseWriteError('Supabase updateInstitutionSettings failed:', error);
  }
}

export async function sbSaveAttendanceBatchRecord(
  records: AttendanceRecord[]
): Promise<AttendanceRecord[]> {
  try {
    await ensureSupabaseInitialized();
    const meta = await readStructureMeta();
    const existing = [...(meta.attendanceRecords || [])];
    for (const rec of records) {
      const idx = existing.findIndex(
        (r) => r.subjectId === rec.subjectId && r.studentId === rec.studentId && r.date === rec.date
      );
      if (idx >= 0) existing[idx] = rec;
      else existing.push(rec);
    }
    meta.attendanceRecords = existing;
    await writeStructureMeta(meta);
    return existing;
  } catch (error) {
    throwSupabaseWriteError('Supabase saveAttendanceBatch failed:', error);
  }
}

export async function sbCreateAnnouncementRecord(item: Announcement): Promise<Announcement[]> {
  try {
    await ensureSupabaseInitialized();
    const meta = await readStructureMeta();
    meta.announcements = [item, ...(meta.announcements || [])].slice(0, 200);
    await writeStructureMeta(meta);
    return meta.announcements;
  } catch (error) {
    throwSupabaseWriteError('Supabase createAnnouncement failed:', error);
  }
}

export async function sbDeleteAnnouncementRecord(id: string): Promise<Announcement[]> {
  try {
    await ensureSupabaseInitialized();
    const meta = await readStructureMeta();
    meta.announcements = (meta.announcements || []).filter((a) => a.id !== id);
    await writeStructureMeta(meta);
    return meta.announcements;
  } catch (error) {
    throwSupabaseWriteError('Supabase deleteAnnouncement failed:', error);
  }
}

export async function sbGetAuditLogs(limitCount = 500): Promise<AuditLog[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { data, error } = await sb
      .from('exam_audit_logs')
      .select('*')
      .neq('id', META_RECORD_ID)
      .order('timestamp', { ascending: false })
      .limit(limitCount);
    if (error) throw error;
    return (data || []).map((r) => mapAuditRow(r as Record<string, unknown>));
  } catch (error) {
    throwSupabaseReadError('Supabase getAuditLogs failed:', error);
  }
}

export async function sbAppendAuditRecord(
  entry: Omit<AuditLog, 'id' | 'timestamp'>
): Promise<AuditLog> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const log: AuditLog = {
      ...entry,
      id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
    };
    const { error } = await sb.from('exam_audit_logs').insert({
      id: log.id,
      timestamp: log.timestamp,
      actor_id: log.actorId,
      actor_name: log.actorName,
      actor_role: log.actorRole,
      action: log.action,
      category: log.category,
      target: log.target,
      details: log.details,
    });
    if (error) throw error;
    return log;
  } catch (error) {
    throwSupabaseWriteError('Supabase appendAuditRecord failed:', error);
  }
}

export async function sbLoadFullSystemSnapshot() {
  await ensureSupabaseInitialized();
  const [academic, allUsers, allQuestions, allExams, allSubmissions, logs, meta] = await Promise.all([
    sbGetAcademicStructure(),
    sbGetAllUsers(),
    sbGetAllQuestions(),
    sbGetAllExams(),
    sbGetAllSubmissions(),
    sbGetAuditLogs(500),
    readStructureMeta(),
  ]);
  return {
    ...academic,
    users: allUsers,
    questions: allQuestions,
    exams: allExams,
    submissions: allSubmissions,
    auditLogs: logs,
    institutionSettings: meta.institutionSettings || mergeInstitutionSettings(null),
    attendanceRecords: meta.attendanceRecords || [],
    announcements: meta.announcements || [],
  };
}

export async function sbRestoreFullSystemSnapshot(snapshot: Partial<import('../types/schema.ts').SystemDatabase>): Promise<void> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const meta = await readStructureMeta();

    if (Array.isArray(snapshot.academicYears)) {
      for (const y of snapshot.academicYears) {
        const { error } = await sb.from('exam_academic_years').upsert(
          {
            id: y.id,
            name: y.name,
            is_active: Boolean(y.isActive),
            start_date: y.startDate,
            end_date: y.endDate,
          },
          { onConflict: 'id' }
        );
        if (error) throw error;
      }
    }
    if (Array.isArray(snapshot.departments)) {
      for (const d of snapshot.departments) {
        const { error } = await sb.from('exam_departments').upsert(
          { id: d.id, name: d.name, code: d.code, head_name: d.headName },
          { onConflict: 'id' }
        );
        if (error) throw error;
        if (d.institutionLevel) meta.deptLevels[d.id] = d.institutionLevel;
      }
    }
    if (Array.isArray(snapshot.stages)) {
      const stageMap = new Map(meta.stages.map((st) => [st.id, st]));
      for (const st of snapshot.stages) stageMap.set(st.id, st);
      meta.stages = Array.from(stageMap.values());
    }
    if (Array.isArray(snapshot.sections)) {
      const secMap = new Map(meta.sections.map((sec) => [sec.id, sec]));
      for (const sec of snapshot.sections) secMap.set(sec.id, sec);
      meta.sections = Array.from(secMap.values());
    }
    if (Array.isArray(snapshot.subjects)) {
      for (const sub of snapshot.subjects) {
        const { error } = await sb.from('exam_subjects').upsert(
          {
            id: sub.id,
            name: sub.name,
            code: sub.code,
            department_id: sub.departmentId,
            academic_year_id: sub.academicYearId,
          },
          { onConflict: 'id' }
        );
        if (error) throw error;
        if (sub.stageId) meta.subjectStages[sub.id] = sub.stageId;
      }
    }
    if (Array.isArray(snapshot.questions)) {
      for (const q of snapshot.questions) {
        const { error } = await sb.from('exam_questions').upsert(
          {
            id: q.id,
            subject_id: q.subjectId,
            author_id: q.authorId,
            type: q.type,
            difficulty: q.difficulty,
            points: q.points,
            stem: q.stem,
            image_url: q.imageUrl ?? null,
            options: q.options ?? null,
            correct_option_ids: q.correctOptionIds ?? null,
            correct_boolean: q.correctBoolean ?? null,
            accepted_answers: q.acceptedAnswers ?? null,
            matching_pairs: q.matchingPairs ?? null,
            rubric: q.rubric ?? null,
            explanation: q.explanation ?? null,
            created_at: q.createdAt,
          },
          { onConflict: 'id' }
        );
        if (error) throw error;
        if (q.tags && q.tags.length > 0) meta.questionTags[q.id] = q.tags;
        if (q.passage || q.passageTitle) {
          meta.questionPassages[q.id] = { passageTitle: q.passageTitle, passage: q.passage };
        }
      }
    }
    if (Array.isArray(snapshot.exams)) {
      for (const e of snapshot.exams) {
        const { error } = await sb.from('exam_exams').upsert(
          {
            id: e.id,
            title: e.title,
            description: e.description || '',
            assessment_type: e.assessmentType || 'exam',
            subject_id: e.subjectId,
            department_id: e.departmentId || '',
            academic_year_id: e.academicYearId || '',
            teacher_id: e.teacherId,
            duration_minutes: e.durationMinutes,
            passing_score_percent: e.passingScorePercent,
            attempt_limit: e.attemptLimit,
            negative_marking_penalty: e.negativeMarkingPenalty,
            available_from: e.availableFrom,
            available_until: e.availableUntil,
            max_violations: e.maxViolations,
            shuffle_questions: e.shuffleQuestions,
            shuffle_options: e.shuffleOptions,
            selection_mode: e.selectionMode,
            question_ids: e.questionIds || [],
            pool_config: e.poolConfig ?? null,
            results_released: e.resultsReleased,
            status: e.status,
            created_at: e.createdAt,
          },
          { onConflict: 'id' }
        );
        if (error) throw error;
        meta.examTargets[e.id] = {
          targetStageId: e.targetStageId,
          targetSectionIds: e.targetSectionIds || [],
          accessPin: e.accessPin,
          requireFullscreen: Boolean(e.requireFullscreen),
          blueprintTags: e.blueprintTags,
          curvePoints: Number(e.curvePoints || 0),
        };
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
    await writeStructureMeta(meta);
    if (Array.isArray(snapshot.submissions)) {
      for (const s of snapshot.submissions) {
        await sbUpsertSubmissionRecord(s);
      }
    }
  } catch (error) {
    throwSupabaseWriteError('Supabase restoreFullSystemSnapshot failed:', error);
  }
}

export function sbGetVaultSnapshotFromUsers(allUsers: UserWithVault[]): Record<string, string> {
  const snapshot: Record<string, string> = {};
  for (const u of allUsers) {
    if (u.encryptedVaultPassword) {
      const dec = decryptVaultSecret(u.encryptedVaultPassword);
      if (dec) snapshot[u.id] = dec;
    }
  }
  return snapshot;
}
