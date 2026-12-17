import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { INITIAL_SEED_DATA } from '../data/seedData.ts';
import { decryptVaultSecret, encryptVaultSecret } from '../lib/cryptoAuth.ts';
import type {
  AcademicYear,
  AuditLog,
  Department,
  Exam,
  Question,
  Subject,
  Submission,
  User,
} from '../types/schema.ts';
import type { UserWithVault } from './repository.ts';

let cachedClient: SupabaseClient | null = null;
let supabaseInitialized = false;
let supabaseInitPromise: Promise<void> | null = null;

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

function mapUserRow(row: Record<string, unknown>): UserWithVault {
  return {
    id: String(row.id),
    uid: (row.uid as string | null) ?? null,
    fullName: String(row.full_name),
    username: String(row.username),
    email: String(row.email),
    role: row.role as User['role'],
    isMainAdmin: Boolean(row.is_main_admin),
    departmentId: (row.department_id as string | null) ?? undefined,
    academicYearId: (row.academic_year_id as string | null) ?? undefined,
    assignedSubjectIds: (row.assigned_subject_ids as string[] | null) ?? undefined,
    studentCode: (row.student_code as string | null) ?? undefined,
    status: row.status as User['status'],
    passwordHash: (row.password_hash as string | null) ?? undefined,
    encryptedVaultPassword: (row.encrypted_vault_password as string | null) ?? null,
    createdAt: String(row.created_at),
  };
}

function mapQuestionRow(row: Record<string, unknown>): Question {
  return {
    id: String(row.id),
    subjectId: String(row.subject_id),
    authorId: String(row.author_id),
    type: row.type as Question['type'],
    difficulty: row.difficulty as Question['difficulty'],
    points: Number(row.points ?? 2),
    stem: String(row.stem),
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
    createdAt: String(row.created_at),
  };
}

function mapExamRow(row: Record<string, unknown>): Exam {
  return {
    id: String(row.id),
    title: String(row.title),
    description: String(row.description ?? ''),
    assessmentType: (row.assessment_type as Exam['assessmentType']) ?? 'exam',
    subjectId: String(row.subject_id),
    departmentId: String(row.department_id ?? ''),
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
    resultsReleased: Boolean(row.results_released),
    status: (row.status as Exam['status']) ?? 'published',
    createdAt: String(row.created_at),
  };
}

function mapSubmissionRow(row: Record<string, unknown>): Submission {
  return {
    id: String(row.id),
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
    if (
      error instanceof Error &&
      error.message.includes('service_role')
    ) {
      throw error;
    }
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sbGetAllUsers(): Promise<UserWithVault[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { data, error } = await sb
      .from('exam_users')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data || []).map((r) => mapUserRow(r as Record<string, unknown>));
  } catch (error) {
    console.error('Supabase getAllUsers failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sbFindUserById(id: string): Promise<UserWithVault | null> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { data, error } = await sb.from('exam_users').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    return data ? mapUserRow(data as Record<string, unknown>) : null;
  } catch (error) {
    console.error('Supabase findUserById failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sbFindUserByUsername(username: string): Promise<UserWithVault | null> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { data, error } = await sb
      .from('exam_users')
      .select('*')
      .eq('username', username.trim().toLowerCase())
      .maybeSingle();
    if (error) throw error;
    return data ? mapUserRow(data as Record<string, unknown>) : null;
  } catch (error) {
    console.error('Supabase findUserByUsername failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sbFindUserByFirebaseIdentity(
  uid: string,
  email?: string
): Promise<UserWithVault | null> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { data: byUid, error: uidErr } = await sb
      .from('exam_users')
      .select('*')
      .eq('uid', uid)
      .maybeSingle();
    if (uidErr) throw uidErr;
    if (byUid) return mapUserRow(byUid as Record<string, unknown>);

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
        return mapUserRow(updated as Record<string, unknown>);
      }
    }
    return null;
  } catch (error) {
    console.error('Supabase findUserByFirebaseIdentity failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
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
    return mapUserRow(data as Record<string, unknown>);
  } catch (error) {
    console.error('Supabase upsertUserRecord failed:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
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
    assignedSubjectIds: string[];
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
    if (patch.assignedSubjectIds !== undefined)
      updateValues.assigned_subject_ids = patch.assignedSubjectIds;
    if (patch.status !== undefined) updateValues.status = patch.status;
    if (patch.passwordHash !== undefined) updateValues.password_hash = patch.passwordHash;
    if (patch.plainPassword !== undefined) {
      updateValues.encrypted_vault_password = encryptVaultSecret(patch.plainPassword);
    }

    const { data, error } = await sb
      .from('exam_users')
      .update(updateValues)
      .eq('id', id)
      .select('*')
      .maybeSingle();
    if (error) throw error;
    return data ? mapUserRow(data as Record<string, unknown>) : null;
  } catch (error) {
    console.error('Supabase updateUserFields failed:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function sbGetAcademicStructure(): Promise<{
  academicYears: AcademicYear[];
  departments: Department[];
  subjects: Subject[];
}> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const [yearsRes, deptsRes, subsRes] = await Promise.all([
      sb.from('exam_academic_years').select('*').order('id', { ascending: false }),
      sb.from('exam_departments').select('*').order('name', { ascending: true }),
      sb.from('exam_subjects').select('*').order('name', { ascending: true }),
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
      departments: (deptsRes.data || []).map((r) => ({
        id: String(r.id),
        name: String(r.name),
        code: String(r.code),
        headName: String(r.head_name),
      })),
      subjects: (subsRes.data || []).map((r) => ({
        id: String(r.id),
        name: String(r.name),
        code: String(r.code),
        departmentId: String(r.department_id),
        academicYearId: String(r.academic_year_id),
      })),
    };
  } catch (error) {
    console.error('Supabase getAcademicStructure failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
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
    console.error('Supabase createAcademicYear failed:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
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
    console.error('Supabase activateAcademicYear failed:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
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
    return (await sbGetAcademicStructure()).departments;
  } catch (error) {
    console.error('Supabase createDepartment failed:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function sbCreateSubjectRecord(sub: Subject): Promise<Subject[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { error } = await sb.from('exam_subjects').insert({
      id: sub.id,
      name: sub.name,
      code: sub.code,
      department_id: sub.departmentId,
      academic_year_id: sub.academicYearId,
    });
    if (error) throw error;
    return (await sbGetAcademicStructure()).subjects;
  } catch (error) {
    console.error('Supabase createSubject failed:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function sbGetAllQuestions(): Promise<Question[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { data, error } = await sb
      .from('exam_questions')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data || []).map((r) => mapQuestionRow(r as Record<string, unknown>));
  } catch (error) {
    console.error('Supabase getAllQuestions failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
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
  } catch (error) {
    console.error('Supabase createQuestion failed:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function sbFindQuestionById(id: string): Promise<Question | null> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { data, error } = await sb.from('exam_questions').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    return data ? mapQuestionRow(data as Record<string, unknown>) : null;
  } catch (error) {
    console.error('Supabase findQuestion failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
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
    console.error('Supabase deleteQuestion failed:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function sbGetAllExams(): Promise<Exam[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { data, error } = await sb
      .from('exam_exams')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data || []).map((r) => mapExamRow(r as Record<string, unknown>));
  } catch (error) {
    console.error('Supabase getAllExams failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sbFindExamById(id: string): Promise<Exam | null> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { data, error } = await sb.from('exam_exams').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    return data ? mapExamRow(data as Record<string, unknown>) : null;
  } catch (error) {
    console.error('Supabase findExam failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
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
  } catch (error) {
    console.error('Supabase createExam failed:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function sbUpdateExamRelease(
  id: string,
  resultsReleased: boolean
): Promise<Exam | null> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { data, error } = await sb
      .from('exam_exams')
      .update({ results_released: resultsReleased })
      .eq('id', id)
      .select('*')
      .maybeSingle();
    if (error) throw error;
    return data ? mapExamRow(data as Record<string, unknown>) : null;
  } catch (error) {
    console.error('Supabase updateExamRelease failed:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function sbGetAllSubmissions(): Promise<Submission[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { data, error } = await sb
      .from('exam_submissions')
      .select('*')
      .order('started_at', { ascending: false });
    if (error) throw error;
    return (data || []).map((r) => mapSubmissionRow(r as Record<string, unknown>));
  } catch (error) {
    console.error('Supabase getAllSubmissions failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sbFindSubmissionById(id: string): Promise<Submission | null> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { data, error } = await sb.from('exam_submissions').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    return data ? mapSubmissionRow(data as Record<string, unknown>) : null;
  } catch (error) {
    console.error('Supabase findSubmission failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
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
    return mapSubmissionRow(data as Record<string, unknown>);
  } catch (error) {
    console.error('Supabase upsertSubmission failed:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function sbGetAuditLogs(limitCount = 500): Promise<AuditLog[]> {
  try {
    await ensureSupabaseInitialized();
    const sb = getSupabaseAdmin();
    const { data, error } = await sb
      .from('exam_audit_logs')
      .select('*')
      .order('timestamp', { ascending: false })
      .limit(limitCount);
    if (error) throw error;
    return (data || []).map((r) => mapAuditRow(r as Record<string, unknown>));
  } catch (error) {
    console.error('Supabase getAuditLogs failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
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
    console.error('Supabase appendAuditRecord failed:', error);
    throw new Error('Database write failed. Please try again later.', { cause: error });
  }
}

export async function sbLoadFullSystemSnapshot() {
  await ensureSupabaseInitialized();
  const [academic, allUsers, allQuestions, allExams, allSubmissions, logs] = await Promise.all([
    sbGetAcademicStructure(),
    sbGetAllUsers(),
    sbGetAllQuestions(),
    sbGetAllExams(),
    sbGetAllSubmissions(),
    sbGetAuditLogs(500),
  ]);
  return {
    ...academic,
    users: allUsers,
    questions: allQuestions,
    exams: allExams,
    submissions: allSubmissions,
    auditLogs: logs,
  };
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
