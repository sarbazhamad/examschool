import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { WebSocket, WebSocketServer } from 'ws';
import {
  activateAcademicYearRecord,
  appendAuditRecord,
  createAcademicYearRecord,
  createAnnouncementRecord,
  createDepartmentRecord,
  createExamRecord,
  createQuestionRecord,
  createSectionRecord,
  createStageRecord,
  createSubjectRecord,
  deleteAnnouncementRecord,
  deleteDepartmentRecord,
  deleteQuestionRecord,
  deleteSectionRecord,
  deleteStageRecord,
  deleteSubjectRecord,
  deleteUserRecord,
  findExamById,
  findQuestionById,
  findSubmissionById,
  findUserByFirebaseIdentity,
  findUserById,
  findUserByUsername,
  getAcademicStructure,
  getAllExams,
  getAllQuestions,
  getAllSubmissions,
  getAllUsers,
  getAuditLogs,
  getVaultSnapshotFromUsers,
  hasConfiguredAdmin,
  loadFullSystemSnapshot,
  restoreFullSystemSnapshot,
  saveAttendanceBatchRecord,
  updateDepartmentRecord,
  updateExamRecord,
  updateExamRelease,
  updateInstitutionSettingsRecord,
  updateQuestionRecord,
  updateSectionRecord,
  updateStageRecord,
  updateSubjectRecord,
  updateUserFields,
  upsertSubmissionRecord,
  upsertUserRecord,
  type UserWithVault,
} from './src/db/store.ts';
import {
  hashPassword,
  signSessionToken,
  timingSafeTextEqual,
  verifyPassword,
} from './src/lib/cryptoAuth.ts';
import {
  generateEnglishPassword,
  generateEnglishUsername,
  isValidEnglishPassword,
  isValidEnglishUsername,
} from './src/lib/credentialValidation.ts';
import {
  explainMistakeWithAI,
  generateDraftQuestionsWithAI,
  generateExamBlueprintWithAI,
  generateMcqDistractorsWithAI,
  generateStudyPlanWithAI,
  suggestManualGradingWithAI,
  translateQuestionWithAI,
} from './src/lib/gemini.ts';
import {
  evaluateAutoQuestion,
  finalizeSubmissionScores,
  selectQuestionsForAttempt,
  shuffleArray,
} from './src/lib/gradingEngine.ts';
import { computeSubmissionVerificationCode } from './src/lib/qrCode.ts';
import {
  authenticateBearerToken,
  requireAuth,
  requireFirebaseToken,
  type AuthRequest,
} from './src/middleware/auth.ts';
import type {
  AcademicStage,
  AcademicYear,
  Announcement,
  AttendanceRecord,
  AttendanceStatus,
  ClassSection,
  Department,
  DifficultyLevel,
  Exam,
  GeneratedCredential,
  InstitutionLevel,
  InstitutionSettings,
  Question,
  QuestionType,
  RubricCriterion,
  StudentAnswer,
  Subject,
  Submission,
  SystemDatabase,
  User,
} from './src/types/schema.ts';

const PORT = Number(process.env['PORT'] || 3000);

interface ProctorSocketClient {
  ws: WebSocket;
  userId: string;
  role: User['role'];
  assignedSubjectIds: string[];
  departmentId?: string;
}

const proctorClients = new Set<ProctorSocketClient>();

function broadcastProctorUpdate(exam: Exam, submission: Submission, eventKind: string): void {
  const payload = JSON.stringify({
    type: 'proctor:submission_update',
    eventKind,
    submission,
    serverTime: Date.now(),
  });
  for (const client of proctorClients) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    if (client.role === 'admin') {
      client.ws.send(payload);
    } else if (
      client.role === 'teacher' &&
      (client.assignedSubjectIds.includes(exam.subjectId) || exam.teacherId === client.userId)
    ) {
      client.ws.send(payload);
    }
  }
}

function sendStudentRealtimeCommand(
  studentId: string,
  command: 'warn' | 'extend' | 'pause' | 'resume' | 'force_submit' | 'reopen',
  submission: Submission,
  extra?: Record<string, unknown>
): void {
  const payload = JSON.stringify({
    type: 'student:proctor_command',
    command,
    submission,
    serverTime: Date.now(),
    ...(extra || {}),
  });
  for (const client of proctorClients) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    if (client.userId === studentId) {
      client.ws.send(payload);
    }
  }
}

function sanitizeUser(user: UserWithVault): User {
  const {
    passwordHash: _omitHash,
    encryptedVaultPassword: _omitVault,
    uid: _omitUid,
    ...rest
  } = user;
  return rest;
}

function isMainAdmin(user: User): boolean {
  return user.role === 'admin' && Boolean(user.isMainAdmin || user.id === 'usr-admin-1');
}

function sanitizeQuestionForStudent(
  q: Question,
  allowSolution: boolean
): Question {
  if (allowSolution) return q;
  return {
    ...q,
    correctOptionIds: undefined,
    correctBoolean: undefined,
    acceptedAnswers: undefined,
    explanation: undefined,
  };
}

function sanitizeExamForStudent(exam: Exam): Exam {
  const { accessPin: _omitPin, ...rest } = exam;
  return {
    ...rest,
    hasAccessPin: Boolean(exam.accessPin),
  };
}

async function ensureActiveAcademicYearId(
  academicYears: AcademicYear[],
  preferredId?: string
): Promise<{ yearId: string; academicYears: AcademicYear[] }> {
  if (preferredId && academicYears.some((y) => y.id === preferredId)) {
    return { yearId: preferredId, academicYears };
  }
  const existing = academicYears.find((y) => y.isActive) || academicYears[0];
  if (existing) {
    return { yearId: existing.id, academicYears };
  }
  const defYear: AcademicYear = {
    id: 'ay-default-2026',
    name: '2026 - 2027',
    isActive: true,
    startDate: '2026-09-01',
    endDate: '2027-06-30',
  };
  const updatedYears = await createAcademicYearRecord(defYear);
  const resolved = updatedYears.find((y) => y.isActive)?.id || updatedYears[0]?.id || defYear.id;
  return { yearId: resolved, academicYears: updatedYears };
}

async function enforceServerExpirations(): Promise<void> {
  const [allSubmissions, allExams, allQuestions] = await Promise.all([
    getAllSubmissions(),
    getAllExams(),
    getAllQuestions(),
  ]);
  const nowMs = Date.now();
  for (const sub of allSubmissions) {
    if (sub.status === 'in_progress' && !sub.isPaused && nowMs >= new Date(sub.expiresAt).getTime()) {
      const exam = allExams.find((e) => e.id === sub.examId);
      if (exam) {
        const finalized = finalizeSubmissionScores(
          {
            ...sub,
            submittedAt: sub.expiresAt,
            lastSyncedAt: new Date().toISOString(),
            autoSubmittedReason: 'time_expired',
          },
          exam,
          allQuestions
        );
        finalized.verificationCode = computeSubmissionVerificationCode(
          finalized.id,
          finalized.studentId,
          finalized.totalScore
        );
        await upsertSubmissionRecord(finalized);
      }
    }
  }
}

function doesExamTargetStudent(exam: Exam, student: User): boolean {
  if (student.departmentId && exam.departmentId && exam.departmentId !== student.departmentId) {
    return false;
  }
  if (exam.targetStageId && student.stageId !== exam.targetStageId) {
    return false;
  }
  if (exam.targetSectionIds && exam.targetSectionIds.length > 0) {
    if (!student.sectionId || !exam.targetSectionIds.includes(student.sectionId)) {
      return false;
    }
  }
  return true;
}

async function buildScopedBootstrap(user: UserWithVault) {
  const snapshot = await loadFullSystemSnapshot();

  if (isMainAdmin(user)) {
    return {
      academicYears: snapshot.academicYears,
      departments: snapshot.departments,
      stages: snapshot.stages,
      sections: snapshot.sections,
      subjects: snapshot.subjects,
      departmentSubjects: snapshot.subjects,
      users: snapshot.users.map(sanitizeUser),
      passwordVault: await getVaultSnapshotFromUsers(snapshot.users),
      questions: snapshot.questions,
      exams: snapshot.exams,
      submissions: snapshot.submissions,
      auditLogs: snapshot.auditLogs,
      institutionSettings: snapshot.institutionSettings,
      attendanceRecords: snapshot.attendanceRecords,
      announcements: snapshot.announcements,
    };
  }

  if (user.role === 'admin') {
    return {
      academicYears: snapshot.academicYears,
      departments: snapshot.departments,
      stages: snapshot.stages,
      sections: snapshot.sections,
      subjects: snapshot.subjects,
      departmentSubjects: snapshot.subjects,
      users: [sanitizeUser(user)],
      passwordVault: {},
      questions: snapshot.questions,
      exams: snapshot.exams,
      submissions: snapshot.submissions,
      auditLogs: snapshot.auditLogs,
      institutionSettings: snapshot.institutionSettings,
      attendanceRecords: snapshot.attendanceRecords,
      announcements: snapshot.announcements,
    };
  }

  if (user.role === 'teacher') {
    const assigned = new Set(user.assignedSubjectIds || []);
    const mySubjects = snapshot.subjects.filter((s) => assigned.has(s.id));
    const deptIds = new Set(mySubjects.map((s) => s.departmentId));
    if (user.departmentId) deptIds.add(user.departmentId);

    const departmentSubjects = snapshot.subjects.filter(
      (s) => assigned.has(s.id) || deptIds.has(s.departmentId)
    );
    const deptSubjectIds = new Set(departmentSubjects.map((s) => s.id));
    const myQuestions = snapshot.questions.filter(
      (q) => assigned.has(q.subjectId) || deptSubjectIds.has(q.subjectId)
    );
    const myExams = snapshot.exams.filter(
      (e) => assigned.has(e.subjectId) || e.teacherId === user.id
    );
    const myExamIds = new Set(myExams.map((e) => e.id));
    const mySubmissions = snapshot.submissions.filter((s) => myExamIds.has(s.examId));
    const submitterIds = new Set(mySubmissions.map((s) => s.studentId));
    const myStageIds = new Set(
      mySubjects.map((s) => s.stageId).filter((id): id is string => Boolean(id))
    );
    for (const st of user.assignedStageIds || []) myStageIds.add(st);

    const visibleUsers = snapshot.users
      .filter((u) => {
        if (u.id === user.id) return true;
        if (u.role !== 'student') return false;
        if (submitterIds.has(u.id)) return true;
        if (u.departmentId && deptIds.has(u.departmentId)) {
          if (myStageIds.size === 0 || !u.stageId || myStageIds.has(u.stageId)) {
            return true;
          }
        }
        return false;
      })
      .map(sanitizeUser);

    const scopedAttendance = snapshot.attendanceRecords.filter((r) => assigned.has(r.subjectId));
    const scopedAnnouncements = snapshot.announcements.filter(
      (a) =>
        a.authorId === user.id ||
        !a.departmentId ||
        deptIds.has(a.departmentId)
    );

    return {
      academicYears: snapshot.academicYears,
      departments: snapshot.departments,
      stages: snapshot.stages,
      sections: snapshot.sections,
      subjects: mySubjects,
      departmentSubjects,
      users: visibleUsers,
      passwordVault: {},
      questions: myQuestions,
      exams: myExams,
      submissions: mySubmissions,
      auditLogs: [],
      institutionSettings: snapshot.institutionSettings,
      attendanceRecords: scopedAttendance,
      announcements: scopedAnnouncements,
    };
  }

  const mySubmissions = snapshot.submissions.filter((s) => s.studentId === user.id);
  const myExams = snapshot.exams
    .filter((e) => e.status === 'published' && doesExamTargetStudent(e, user))
    .map(sanitizeExamForStudent);
  const releasedQIds = new Set<string>();
  const activeQIds = new Set<string>();
  for (const s of mySubmissions) {
    const ex = snapshot.exams.find((e) => e.id === s.examId);
    const isReleased = Boolean(ex?.resultsReleased && s.status !== 'in_progress');
    for (const qId of s.orderedQuestionIds) {
      if (isReleased) releasedQIds.add(qId);
      else activeQIds.add(qId);
    }
  }

  const scopedQuestions = snapshot.questions
    .filter((q) => releasedQIds.has(q.id) || activeQIds.has(q.id))
    .map((q) => sanitizeQuestionForStudent(q, releasedQIds.has(q.id)));

  const myAttendance = snapshot.attendanceRecords.filter((r) => r.studentId === user.id);
  const myAnnouncements = snapshot.announcements.filter((a) => {
    if (a.departmentId && user.departmentId && a.departmentId !== user.departmentId) return false;
    if (a.stageId && user.stageId && a.stageId !== user.stageId) return false;
    if (a.sectionId && user.sectionId && a.sectionId !== user.sectionId) return false;
    return true;
  });

  return {
    academicYears: snapshot.academicYears,
    departments: snapshot.departments,
    stages: snapshot.stages,
    sections: snapshot.sections,
    subjects: snapshot.subjects,
    departmentSubjects: snapshot.subjects,
    users: [sanitizeUser(user)],
    passwordVault: {},
    questions: scopedQuestions,
    exams: myExams,
    submissions: mySubmissions,
    auditLogs: [],
    institutionSettings: snapshot.institutionSettings,
    attendanceRecords: myAttendance,
    announcements: myAnnouncements,
  };
}

function handleRouteError(res: express.Response, context: string, error: unknown): void {
  console.error(`${context}:`, error);
  const message =
    error instanceof Error ? error.message : 'Server error. Please try again later.';
  res.status(500).json({ error: message });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    const hasSupabase = Boolean(
      process.env['SUPABASE_URL']?.trim() &&
        (process.env['SUPABASE_SERVICE_ROLE_KEY']?.trim() || process.env['SUPABASE_ANON_KEY']?.trim())
    );
    const hasGeminiKey = Boolean(process.env['GEMINI_API_KEY']?.trim());
    res.json({
      ok: true,
      serverTime: Date.now(),
      uptimeSec: Math.round(process.uptime()),
      storageMode: hasSupabase ? 'supabase' : 'local_pg_or_memory',
      hasSupabase,
      hasGeminiKey,
      wsClients: proctorClients.size,
      nodeEnv: process.env['NODE_ENV'] || 'development',
    });
  });

  app.get('/api/auth/status', async (_req, res) => {
    try {
      const configured = await hasConfiguredAdmin();
      res.json({ needsSetup: !configured });
    } catch (error) {
      handleRouteError(res, 'Auth status error', error);
    }
  });

  // First-Run Main Admin Setup (username + password)
  app.post('/api/auth/setup', async (req, res) => {
    try {
      if (await hasConfiguredAdmin()) {
        res.status(403).json({ error: 'System is already initialized' });
        return;
      }
      const { username, password } = req.body as {
        username?: string;
        password?: string;
      };

      const allUsers = await getAllUsers();
      const adminUser = allUsers.find((u) => u.role === 'admin');
      if (!adminUser) {
        res.status(500).json({ error: 'Main admin record missing' });
        return;
      }

      const otherUsernames = new Set(
        allUsers.filter((u) => u.id !== adminUser.id).map((u) => u.username.toLowerCase())
      );
      const cleanUsername = username?.trim()
        ? username.trim().toLowerCase()
        : generateEnglishUsername('admin', otherUsernames);
      const chosenPassword =
        password && password.length > 0 ? password : generateEnglishPassword(10);

      if (!isValidEnglishUsername(cleanUsername) || !isValidEnglishPassword(chosenPassword)) {
        res.status(400).json({
          error: 'Username and password must contain English ASCII characters only.',
        });
        return;
      }

      const updatedAdmin = await updateUserFields(adminUser.id, {
        isMainAdmin: true,
        username: cleanUsername,
        passwordHash: hashPassword(chosenPassword),
        plainPassword: chosenPassword,
      });

      const finalAdmin = updatedAdmin || adminUser;
      const generatedCredentials: GeneratedCredential[] = [
        {
          fullName: finalAdmin.fullName,
          role: finalAdmin.role,
          username: finalAdmin.username,
          password: chosenPassword,
          email: finalAdmin.email,
        },
      ];

      await appendAuditRecord({
        actorId: finalAdmin.id,
        actorName: finalAdmin.fullName,
        actorRole: 'admin',
        action: 'ڕێکخستنی ئەدمینی سەرەکی',
        category: 'auth',
        target: finalAdmin.username,
        details: 'Main admin initialized in PostgreSQL database.',
      });

      const token = signSessionToken(finalAdmin.id);
      res.json({
        token,
        user: sanitizeUser(finalAdmin),
        generatedCredentials,
      });
    } catch (error) {
      handleRouteError(res, 'Setup error', error);
    }
  });

  // Email / Google Sign-In disabled: only admin-created username & password accounts may sign in
  app.post('/api/auth/google', (_req, res) => {
    res.status(403).json({
      error: 'Email/Google sign-in is disabled. Please sign in with the username and password issued by the administrator.',
    });
  });

  // Login with English username & password
  app.post('/api/auth/login', async (req, res) => {
    try {
      const { username, password } = req.body as { username: string; password: string };
      const cleanUser = (username || '').trim().toLowerCase();
      if (!isValidEnglishUsername(cleanUser) || !isValidEnglishPassword(password || '')) {
        res.status(400).json({
          error: 'Username and password must use English characters only.',
        });
        return;
      }

      const user = await findUserByUsername(cleanUser);
      if (!user || user.status !== 'active') {
        res.status(401).json({ error: 'Invalid username or password' });
        return;
      }

      let valid = false;
      const envPass = process.env['ADMIN_PASSCODE']?.trim();
      if (isMainAdmin(user) && envPass) {
        valid =
          timingSafeTextEqual(password, envPass) || verifyPassword(password, user.passwordHash);
      } else {
        valid = verifyPassword(password, user.passwordHash);
      }

      if (!valid) {
        await appendAuditRecord({
          actorId: user.id,
          actorName: user.fullName,
          actorRole: user.role,
          action: 'هەوڵی چوونەژوورەوەی سەرنەکەوتوو',
          category: 'auth',
          target: user.username,
          details: 'Incorrect password attempt.',
        });
        res.status(401).json({ error: 'Invalid username or password' });
        return;
      }

      if (isMainAdmin(user) && !user.encryptedVaultPassword) {
        await updateUserFields(user.id, { plainPassword: password });
      }

      await appendAuditRecord({
        actorId: user.id,
        actorName: user.fullName,
        actorRole: user.role,
        action: 'چوونەژوورەوە بۆ سیستەم',
        category: 'auth',
        target: user.username,
        details: `Authenticated as ${user.role}`,
      });

      const token = signSessionToken(user.id);
      res.json({ token, user: sanitizeUser(user) });
    } catch (error) {
      handleRouteError(res, 'Login error', error);
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
    res.json({ user: sanitizeUser(req.authUser!) });
  });

  app.get('/api/bootstrap', requireAuth, async (req: AuthRequest, res) => {
    try {
      await enforceServerExpirations();
      const scoped = await buildScopedBootstrap(req.authUser!);
      res.json({
        ...scoped,
        currentUser: sanitizeUser(req.authUser!),
        serverTime: Date.now(),
      });
    } catch (error) {
      handleRouteError(res, 'Bootstrap error', error);
    }
  });

  // --- Admin: Academic Structure ---
  app.post('/api/admin/academic-years', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required' });
        return;
      }
      const { name, startDate, endDate, isActive } = req.body as Partial<AcademicYear>;
      if (!name?.trim()) {
        res.status(400).json({ error: 'Name is required' });
        return;
      }
      const year: AcademicYear = {
        id: `ay-${Date.now()}`,
        name: name.trim(),
        startDate: startDate || '2026-09-01',
        endDate: endDate || '2027-06-30',
        isActive: Boolean(isActive),
      };
      const allYears = await createAcademicYearRecord(year);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'زیادکردنی ساڵی خوێندن',
        category: 'admin',
        target: year.name,
        details: `Academic year ${year.name} created.`,
      });
      const logs = await getAuditLogs(500);
      res.json({ year, academicYears: allYears, auditLogs: logs });
    } catch (error) {
      handleRouteError(res, 'Create academic year error', error);
    }
  });

  app.patch('/api/admin/academic-years/:id/activate', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required' });
        return;
      }
      const { id } = req.params;
      const allYears = await activateAcademicYearRecord(id);
      res.json({ academicYears: allYears });
    } catch (error) {
      handleRouteError(res, 'Activate academic year error', error);
    }
  });

  app.post('/api/admin/departments', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required' });
        return;
      }
      const { name, code, headName, institutionLevel } = req.body as Partial<Department>;
      if (!name?.trim() || !code?.trim()) {
        res.status(400).json({ error: 'Department name and code are required' });
        return;
      }
      const dept: Department = {
        id: `dept-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: name.trim(),
        code: code.trim().toUpperCase(),
        headName: headName?.trim() || '—',
        institutionLevel: institutionLevel || undefined,
      };
      const allDepts = await createDepartmentRecord(dept);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'زیادکردنی بەش',
        category: 'admin',
        target: dept.name,
        details: `Department ${dept.code} (${dept.institutionLevel || 'general'}) added.`,
      });
      const logs = await getAuditLogs(500);
      res.json({ department: dept, departments: allDepts, auditLogs: logs });
    } catch (error) {
      handleRouteError(res, 'Create department error', error);
    }
  });

  app.patch('/api/admin/departments/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required' });
        return;
      }
      const { id } = req.params;
      const { name, code, headName, institutionLevel } = req.body as Partial<Department>;
      const patch: Parameters<typeof updateDepartmentRecord>[1] = {};
      if (name !== undefined && name.trim()) patch.name = name.trim();
      if (code !== undefined && code.trim()) patch.code = code.trim().toUpperCase();
      if (headName !== undefined) patch.headName = headName.trim() || '—';
      if (institutionLevel !== undefined) patch.institutionLevel = institutionLevel || null;

      const allDepts = await updateDepartmentRecord(id, patch);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'دەستکاریکردنی بەش',
        category: 'admin',
        target: patch.name || id,
        details: `Department updated.`,
      });
      res.json({ departments: allDepts, auditLogs: await getAuditLogs(500) });
    } catch (error) {
      handleRouteError(res, 'Update department error', error);
    }
  });

  app.delete('/api/admin/departments/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required' });
        return;
      }
      const { id } = req.params;
      const updated = await deleteDepartmentRecord(id);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'سڕینەوەی بەش',
        category: 'admin',
        target: id,
        details: `Department and child stages/sections/subjects removed.`,
      });
      res.json({ ...updated, auditLogs: await getAuditLogs(500) });
    } catch (error) {
      handleRouteError(res, 'Delete department error', error);
    }
  });

  // --- Admin: Stages / Grades ---
  app.post('/api/admin/stages', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required' });
        return;
      }
      const { name, code, departmentId, orderIndex } = req.body as Partial<AcademicStage>;
      if (!name?.trim() || !departmentId) {
        res.status(400).json({ error: 'Stage name and department are required' });
        return;
      }
      const stage: AcademicStage = {
        id: `stg-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: name.trim(),
        code: (code?.trim() || name.trim().slice(0, 6)).toUpperCase(),
        departmentId,
        orderIndex: Number(orderIndex) > 0 ? Number(orderIndex) : 1,
      };
      const allStages = await createStageRecord(stage);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'زیادکردنی قۆناغ / پۆل',
        category: 'admin',
        target: stage.name,
        details: `Stage ${stage.code} created.`,
      });
      res.json({ stage, stages: allStages, auditLogs: await getAuditLogs(500) });
    } catch (error) {
      handleRouteError(res, 'Create stage error', error);
    }
  });

  app.patch('/api/admin/stages/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required' });
        return;
      }
      const { id } = req.params;
      const { name, code, departmentId, orderIndex } = req.body as Partial<AcademicStage>;
      const patch: Partial<AcademicStage> = {};
      if (name !== undefined && name.trim()) patch.name = name.trim();
      if (code !== undefined && code.trim()) patch.code = code.trim().toUpperCase();
      if (departmentId !== undefined) patch.departmentId = departmentId;
      if (orderIndex !== undefined) patch.orderIndex = Number(orderIndex);

      const allStages = await updateStageRecord(id, patch);
      res.json({ stages: allStages, auditLogs: await getAuditLogs(500) });
    } catch (error) {
      handleRouteError(res, 'Update stage error', error);
    }
  });

  app.delete('/api/admin/stages/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required' });
        return;
      }
      const { id } = req.params;
      const updated = await deleteStageRecord(id);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'سڕینەوەی قۆناغ',
        category: 'admin',
        target: id,
        details: `Stage deleted.`,
      });
      res.json({ ...updated, auditLogs: await getAuditLogs(500) });
    } catch (error) {
      handleRouteError(res, 'Delete stage error', error);
    }
  });

  // --- Admin: Class Sections / Divisions (هۆبەکان) ---
  app.post('/api/admin/sections', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required' });
        return;
      }
      const { name, code, departmentId, stageId } = req.body as Partial<ClassSection>;
      if (!name?.trim() || !departmentId || !stageId) {
        res.status(400).json({ error: 'Section name, department, and stage are required' });
        return;
      }
      const section: ClassSection = {
        id: `sec-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: name.trim(),
        code: (code?.trim() || name.trim().slice(0, 6)).toUpperCase(),
        departmentId,
        stageId,
      };
      const allSections = await createSectionRecord(section);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'زیادکردنی هۆبە',
        category: 'admin',
        target: section.name,
        details: `Section ${section.code} created.`,
      });
      res.json({ section, sections: allSections, auditLogs: await getAuditLogs(500) });
    } catch (error) {
      handleRouteError(res, 'Create section error', error);
    }
  });

  app.patch('/api/admin/sections/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required' });
        return;
      }
      const { id } = req.params;
      const { name, code, departmentId, stageId } = req.body as Partial<ClassSection>;
      const patch: Partial<ClassSection> = {};
      if (name !== undefined && name.trim()) patch.name = name.trim();
      if (code !== undefined && code.trim()) patch.code = code.trim().toUpperCase();
      if (departmentId !== undefined) patch.departmentId = departmentId;
      if (stageId !== undefined) patch.stageId = stageId;

      const allSections = await updateSectionRecord(id, patch);
      res.json({ sections: allSections, auditLogs: await getAuditLogs(500) });
    } catch (error) {
      handleRouteError(res, 'Update section error', error);
    }
  });

  app.delete('/api/admin/sections/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required' });
        return;
      }
      const { id } = req.params;
      const allSections = await deleteSectionRecord(id);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'سڕینەوەی هۆبە',
        category: 'admin',
        target: id,
        details: `Section deleted.`,
      });
      res.json({ sections: allSections, auditLogs: await getAuditLogs(500) });
    } catch (error) {
      handleRouteError(res, 'Delete section error', error);
    }
  });

  app.post('/api/admin/subjects', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required' });
        return;
      }
      const { name, code, departmentId, stageId, academicYearId } = req.body as Partial<Subject>;
      if (!name?.trim() || !code?.trim() || !departmentId) {
        res.status(400).json({ error: 'Subject name, code, and department are required' });
        return;
      }
      const academic = await getAcademicStructure();
      const { yearId: resolvedYearId, academicYears: updatedYears } =
        await ensureActiveAcademicYearId(academic.academicYears, academicYearId);
      const subject: Subject = {
        id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: name.trim(),
        code: code.trim().toUpperCase(),
        departmentId,
        stageId: stageId || undefined,
        academicYearId: resolvedYearId,
      };
      const allSubjects = await createSubjectRecord(subject);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'زیادکردنی وانە',
        category: 'admin',
        target: subject.name,
        details: `Subject ${subject.code} created.`,
      });
      const logs = await getAuditLogs(500);
      res.json({ subject, subjects: allSubjects, academicYears: updatedYears, auditLogs: logs });
    } catch (error) {
      handleRouteError(res, 'Create subject error', error);
    }
  });

  app.patch('/api/admin/subjects/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required' });
        return;
      }
      const { id } = req.params;
      const { name, code, departmentId, stageId } = req.body as Partial<Subject>;
      const patch: Parameters<typeof updateSubjectRecord>[1] = {};
      if (name !== undefined && name.trim()) patch.name = name.trim();
      if (code !== undefined && code.trim()) patch.code = code.trim().toUpperCase();
      if (departmentId !== undefined) patch.departmentId = departmentId;
      if (stageId !== undefined) patch.stageId = stageId || null;

      const allSubjects = await updateSubjectRecord(id, patch);
      res.json({ subjects: allSubjects, auditLogs: await getAuditLogs(500) });
    } catch (error) {
      handleRouteError(res, 'Update subject error', error);
    }
  });

  app.delete('/api/admin/subjects/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required' });
        return;
      }
      const { id } = req.params;
      const allSubjects = await deleteSubjectRecord(id);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'سڕینەوەی وانە',
        category: 'admin',
        target: id,
        details: `Subject deleted.`,
      });
      res.json({ subjects: allSubjects, auditLogs: await getAuditLogs(500) });
    } catch (error) {
      handleRouteError(res, 'Delete subject error', error);
    }
  });

  // --- Admin: Quick Starter Preset for Basic / High School / Institute / University ---
  app.post('/api/admin/academic/preset', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required' });
        return;
      }
      const { level } = req.body as { level?: InstitutionLevel };
      const academic = await getAcademicStructure();
      const { yearId } = await ensureActiveAcademicYearId(academic.academicYears);

      const presets: Record<
        InstitutionLevel,
        {
          departments: { name: string; code: string; headName: string; stages: string[]; sections: string[]; subjects: string[] }[];
        }
      > = {
        basic: {
          departments: [
            {
              name: 'خوێندنی بنەڕەتی (١ - ٩)',
              code: 'BASIC',
              headName: 'بەڕێوەبەرایەتی بنەڕەتی',
              stages: ['پۆلی ٧ بنەڕەتی', 'پۆلی ٨ بنەڕەتی', 'پۆلی ٩ بنەڕەتی'],
              sections: ['ئ', 'ب', 'ج'],
              subjects: ['بیرکاری', 'زانست', 'زمانی کوردی', 'ئینگلیزی'],
            },
          ],
        },
        high_school: {
          departments: [
            {
              name: 'لقی زانستی (ئامادەیی)',
              code: 'SCI',
              headName: 'سەرپەرشتی زانستی',
              stages: ['پۆلی ١٠ زانستی', 'پۆلی ١١ زانستی', 'پۆلی ١٢ زانستی'],
              sections: ['ئ', 'ب', 'ج'],
              subjects: ['فیزیا', 'کیمیا', 'زیندەزانی', 'بیرکاری'],
            },
            {
              name: 'لقی وێژەیی (ئامادەیی)',
              code: 'LIT',
              headName: 'سەرپەرشتی وێژەیی',
              stages: ['پۆلی ١٠ وێژەیی', 'پۆلی ١١ وێژەیی', 'پۆلی ١٢ وێژەیی'],
              sections: ['ئ', 'ب'],
              subjects: ['مێژوو', 'جوگرافیا', 'فەلسەفە'],
            },
          ],
        },
        institute: {
          departments: [
            {
              name: 'بەشی تەکنەلۆجیای زانیاری (پەیمانگا)',
              code: 'INST-IT',
              headName: 'سەرۆکی بەش',
              stages: ['قۆناغی یەکەم', 'قۆناغی دووەم'],
              sections: ['گرووپ A', 'گرووپ B'],
              subjects: ['بنەمای پرۆگرامسازی', 'تۆڕەکان', 'داتابەیس'],
            },
          ],
        },
        university: {
          departments: [
            {
              name: 'کۆلێژی زانست — کۆمپیوتەر',
              code: 'UNI-CS',
              headName: 'سەرۆکی بەش',
              stages: ['قۆناغی ١', 'قۆناغی ٢', 'قۆناغی ٣', 'قۆناغی ٤'],
              sections: ['بەیانیان A', 'بەیانیان B', 'ئێواران'],
              subjects: ['پێکهاتەی داتا', 'ژیری دەستکرد', 'ئەندازیاری نەرمەکاڵا'],
            },
          ],
        },
      };

      const selectedPreset = level ? presets[level] : null;
      if (!selectedPreset || !level) {
        res.status(400).json({ error: 'Valid institution level is required' });
        return;
      }

      const existingDepts = [...academic.departments];
      const existingStages = [...academic.stages];
      const existingSections = [...academic.sections];
      const existingSubjects = [...academic.subjects];

      for (const d of selectedPreset.departments) {
        let dept = existingDepts.find(
          (item) =>
            item.code.toLowerCase() === d.code.toLowerCase() ||
            item.name.toLowerCase() === d.name.toLowerCase()
        );
        if (!dept) {
          dept = {
            id: `dept-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            name: d.name,
            code: d.code,
            headName: d.headName,
            institutionLevel: level,
          };
          await createDepartmentRecord(dept);
          existingDepts.push(dept);
        }

        for (let idx = 0; idx < d.stages.length; idx++) {
          const stName = d.stages[idx];
          let st = existingStages.find(
            (item) => item.departmentId === dept!.id && item.name === stName
          );
          if (!st) {
            st = {
              id: `stg-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
              name: stName,
              code: `${dept.code}-S${idx + 1}`,
              departmentId: dept.id,
              orderIndex: idx + 1,
            };
            await createStageRecord(st);
            existingStages.push(st);
          }

          for (const secName of d.sections) {
            const existsSec = existingSections.some(
              (item) => item.stageId === st!.id && item.name === secName
            );
            if (!existsSec) {
              const sec: ClassSection = {
                id: `sec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                name: secName,
                code: secName.replace(/\s+/g, '').slice(0, 6).toUpperCase() || 'SEC',
                departmentId: dept.id,
                stageId: st.id,
              };
              await createSectionRecord(sec);
              existingSections.push(sec);
            }
          }
        }

        for (let sIdx = 0; sIdx < d.subjects.length; sIdx++) {
          const subName = d.subjects[sIdx];
          const existsSub = existingSubjects.some(
            (item) => item.departmentId === dept!.id && item.name === subName
          );
          if (!existsSub) {
            const sub: Subject = {
              id: `sub-${Date.now()}-${sIdx}-${Math.random().toString(36).slice(2, 5)}`,
              name: subName,
              code: `${dept.code}-${101 + sIdx}`,
              departmentId: dept.id,
              academicYearId: yearId,
            };
            await createSubjectRecord(sub);
            existingSubjects.push(sub);
          }
        }
      }

      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'ئامادەکردنی پێکهاتەی دامەزراوە',
        category: 'admin',
        target: level,
        details: `Applied starter structure preset (${level}).`,
      });

      const refreshed = await getAcademicStructure();
      res.json({
        academicYears: refreshed.academicYears,
        departments: refreshed.departments,
        stages: refreshed.stages,
        sections: refreshed.sections,
        subjects: refreshed.subjects,
        auditLogs: await getAuditLogs(500),
      });
    } catch (error) {
      handleRouteError(res, 'Apply academic preset error', error);
    }
  });

  // --- Admin: Bulk Import Academic Structure from Excel / Word ---
  app.post('/api/admin/academic/bulk', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required' });
        return;
      }
      const { rows } = req.body as {
        rows: {
          department?: string;
          departmentCode?: string;
          institutionLevel?: InstitutionLevel;
          headName?: string;
          stage?: string;
          stageCode?: string;
          section?: string;
          sectionCode?: string;
          subject?: string;
          subjectCode?: string;
        }[];
      };

      if (!Array.isArray(rows) || rows.length === 0) {
        res.status(400).json({ error: 'No academic rows provided' });
        return;
      }

      const academic = await getAcademicStructure();
      const { yearId } = await ensureActiveAcademicYearId(academic.academicYears);
      const depts = [...academic.departments];
      const stgs = [...academic.stages];
      const secs = [...academic.sections];
      const subs = [...academic.subjects];
      let addedCount = 0;

      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const deptName = r.department?.trim();
        let dept = deptName
          ? depts.find(
              (d) =>
                d.name.toLowerCase() === deptName.toLowerCase() ||
                d.code.toLowerCase() === (r.departmentCode || deptName).toLowerCase()
            )
          : depts[0];

        if (!dept && deptName) {
          dept = {
            id: `dept-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
            name: deptName,
            code: (r.departmentCode?.trim() || deptName.slice(0, 6)).toUpperCase(),
            headName: r.headName?.trim() || '—',
            institutionLevel: r.institutionLevel || undefined,
          };
          await createDepartmentRecord(dept);
          depts.push(dept);
          addedCount++;
        }

        if (!dept) continue;

        const stageName = r.stage?.trim();
        let stage = stageName
          ? stgs.find(
              (st) =>
                st.departmentId === dept!.id &&
                (st.name.toLowerCase() === stageName.toLowerCase() ||
                  st.code.toLowerCase() === (r.stageCode || stageName).toLowerCase())
            )
          : undefined;

        if (!stage && stageName) {
          stage = {
            id: `stg-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
            name: stageName,
            code: (r.stageCode?.trim() || `STG-${stgs.length + 1}`).toUpperCase(),
            departmentId: dept.id,
            orderIndex: stgs.filter((st) => st.departmentId === dept!.id).length + 1,
          };
          await createStageRecord(stage);
          stgs.push(stage);
          addedCount++;
        }

        const sectionName = r.section?.trim();
        if (sectionName && stage) {
          const existsSec = secs.some(
            (sc) =>
              sc.stageId === stage!.id &&
              sc.name.toLowerCase() === sectionName.toLowerCase()
          );
          if (!existsSec) {
            const newSec: ClassSection = {
              id: `sec-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
              name: sectionName,
              code: (r.sectionCode?.trim() || sectionName.slice(0, 6)).toUpperCase(),
              departmentId: dept.id,
              stageId: stage.id,
            };
            await createSectionRecord(newSec);
            secs.push(newSec);
            addedCount++;
          }
        }

        const subjectName = r.subject?.trim();
        if (subjectName) {
          const existsSub = subs.some(
            (sb) =>
              sb.departmentId === dept!.id &&
              sb.name.toLowerCase() === subjectName.toLowerCase() &&
              (!stage || !sb.stageId || sb.stageId === stage.id)
          );
          if (!existsSub) {
            const newSub: Subject = {
              id: `sub-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
              name: subjectName,
              code: (
                r.subjectCode?.trim() || `${dept.code}-${subs.length + 101}`
              ).toUpperCase(),
              departmentId: dept.id,
              stageId: stage?.id,
              academicYearId: yearId,
            };
            await createSubjectRecord(newSub);
            subs.push(newSub);
            addedCount++;
          }
        }
      }

      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'هاوردەکردنی بەکۆمەڵی پێکهاتەی خوێندن',
        category: 'admin',
        target: `${addedCount} بڕگە`,
        details: `Bulk imported ${addedCount} academic structure items from file.`,
      });

      const refreshed = await getAcademicStructure();
      res.json({
        added: addedCount,
        academicYears: refreshed.academicYears,
        departments: refreshed.departments,
        stages: refreshed.stages,
        sections: refreshed.sections,
        subjects: refreshed.subjects,
        auditLogs: await getAuditLogs(500),
      });
    } catch (error) {
      handleRouteError(res, 'Bulk import academic structure error', error);
    }
  });

  // --- Main Admin Only: Users, Auto-Generated English Credentials & Teacher Subject Assignment ---
  app.post('/api/admin/users', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (!isMainAdmin(actor)) {
        res.status(403).json({ error: 'Only the Main Admin can manage or view all users' });
        return;
      }
      const {
        fullName,
        username,
        password,
        email,
        role,
        departmentId,
        stageId,
        sectionId,
        academicYearId,
        studentCode,
        accommodationExtraPercent,
        accommodationNote,
        assignedSubjectIds,
        assignedStageIds,
        assignedSectionIds,
      } = req.body as Partial<User> & { password?: string };

      if (!fullName?.trim() || !email?.trim() || !role) {
        res.status(400).json({ error: 'Full name, email, and role are required' });
        return;
      }

      const existingUsers = await getAllUsers();
      if (existingUsers.some((u) => u.email.toLowerCase() === email.trim().toLowerCase())) {
        res.status(409).json({ error: 'Email already exists' });
        return;
      }

      const existingUsernames = new Set(existingUsers.map((u) => u.username.toLowerCase()));
      let cleanUsername = (username || '').trim().toLowerCase();
      if (!cleanUsername) {
        const prefix = email.trim().split('@')[0] || role;
        cleanUsername = generateEnglishUsername(prefix, existingUsernames);
      } else {
        if (!isValidEnglishUsername(cleanUsername)) {
          res.status(400).json({ error: 'Username must use English ASCII characters only.' });
          return;
        }
        if (existingUsernames.has(cleanUsername)) {
          res.status(409).json({ error: 'Username already exists' });
          return;
        }
      }

      const rawPassword =
        password && password.length > 0 ? password : generateEnglishPassword(10);
      if (!isValidEnglishPassword(rawPassword)) {
        res.status(400).json({ error: 'Password must use English ASCII characters only.' });
        return;
      }

      const safeExtra =
        role === 'student' && Number(accommodationExtraPercent) > 0
          ? Math.min(200, Math.max(0, Number(accommodationExtraPercent)))
          : undefined;

      const newUser = await upsertUserRecord({
        id: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        fullName: fullName.trim(),
        username: cleanUsername,
        email: email.trim().toLowerCase(),
        role,
        isMainAdmin: false,
        departmentId,
        stageId: role === 'student' ? stageId || undefined : undefined,
        sectionId: role === 'student' ? sectionId || undefined : undefined,
        academicYearId,
        assignedSubjectIds: role === 'teacher' ? assignedSubjectIds || [] : undefined,
        assignedStageIds: role === 'teacher' ? assignedStageIds || [] : undefined,
        assignedSectionIds: role === 'teacher' ? assignedSectionIds || [] : undefined,
        studentCode: role === 'student' ? studentCode?.trim() || undefined : undefined,
        accommodationExtraPercent: safeExtra,
        accommodationNote:
          role === 'student' && accommodationNote?.trim() ? accommodationNote.trim() : undefined,
        status: 'active',
        passwordHash: hashPassword(rawPassword),
        plainPassword: rawPassword,
        createdAt: new Date().toISOString(),
      });

      const generatedCredential: GeneratedCredential = {
        fullName: newUser.fullName,
        role: newUser.role,
        username: newUser.username,
        password: rawPassword,
        email: newUser.email,
        studentCode: newUser.studentCode,
      };

      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'دروستکردنی هەژمار',
        category: 'admin',
        target: `${newUser.fullName} (@${newUser.username})`,
        details: `Role: ${newUser.role}`,
      });

      const [updatedUsers, logs] = await Promise.all([getAllUsers(), getAuditLogs(500)]);
      res.json({
        user: sanitizeUser(newUser),
        users: updatedUsers.map(sanitizeUser),
        passwordVault: await getVaultSnapshotFromUsers(updatedUsers),
        generatedCredential,
        auditLogs: logs,
      });
    } catch (error) {
      handleRouteError(res, 'Create user error', error);
    }
  });

  app.post('/api/admin/users/:id/regenerate-credentials', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (!isMainAdmin(actor)) {
        res.status(403).json({ error: 'Only the Main Admin can manage or view all users' });
        return;
      }
      const { id } = req.params;
      const user = await findUserById(id);
      if (!user) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      const newPassword = generateEnglishPassword(10);
      await updateUserFields(id, {
        passwordHash: hashPassword(newPassword),
        plainPassword: newPassword,
      });

      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'دروستکردنەوەی خۆکاری پاسۆرد',
        category: 'admin',
        target: `${user.fullName} (@${user.username})`,
        details: 'Password auto-regenerated by Main Admin.',
      });

      const [updatedUsers, logs] = await Promise.all([getAllUsers(), getAuditLogs(500)]);
      res.json({
        credential: {
          fullName: user.fullName,
          role: user.role,
          username: user.username,
          password: newPassword,
          email: user.email,
          studentCode: user.studentCode,
        } satisfies GeneratedCredential,
        users: updatedUsers.map(sanitizeUser),
        passwordVault: await getVaultSnapshotFromUsers(updatedUsers),
        auditLogs: logs,
      });
    } catch (error) {
      handleRouteError(res, 'Regenerate credentials error', error);
    }
  });

  app.post('/api/admin/users/regenerate-all', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (!isMainAdmin(actor)) {
        res.status(403).json({ error: 'Only the Main Admin can manage or view all users' });
        return;
      }
      const allUsers = await getAllUsers();
      const generatedCredentials: GeneratedCredential[] = [];
      for (const u of allUsers) {
        if (isMainAdmin(u) || u.status !== 'active') continue;
        const newPassword = generateEnglishPassword(10);
        await updateUserFields(u.id, {
          passwordHash: hashPassword(newPassword),
          plainPassword: newPassword,
        });
        generatedCredentials.push({
          fullName: u.fullName,
          role: u.role,
          username: u.username,
          password: newPassword,
          email: u.email,
          studentCode: u.studentCode,
        });
      }
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'دروستکردنی پاسۆرد بۆ هەمووان',
        category: 'admin',
        target: `${generatedCredentials.length} هەژمار`,
        details: `Auto-generated fresh English passwords for ${generatedCredentials.length} users.`,
      });
      const [updatedUsers, logs] = await Promise.all([getAllUsers(), getAuditLogs(500)]);
      res.json({
        generatedCredentials,
        users: updatedUsers.map(sanitizeUser),
        passwordVault: await getVaultSnapshotFromUsers(updatedUsers),
        auditLogs: logs,
      });
    } catch (error) {
      handleRouteError(res, 'Regenerate all credentials error', error);
    }
  });

  app.patch('/api/admin/users/:id/credentials', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (!isMainAdmin(actor)) {
        res.status(403).json({ error: 'Only the Main Admin can manage or view all users' });
        return;
      }
      const { id } = req.params;
      const { username, password } = req.body as { username?: string; password?: string };
      const allUsers = await getAllUsers();
      const user = allUsers.find((u) => u.id === id);
      if (!user) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      const patch: Parameters<typeof updateUserFields>[1] = {};
      if (username !== undefined) {
        const clean = username.trim().toLowerCase();
        if (!isValidEnglishUsername(clean)) {
          res.status(400).json({ error: 'Username must use English characters only.' });
          return;
        }
        if (allUsers.some((u) => u.id !== id && u.username.toLowerCase() === clean)) {
          res.status(409).json({ error: 'Username already taken' });
          return;
        }
        patch.username = clean;
      }
      if (password !== undefined && password !== '') {
        if (!isValidEnglishPassword(password)) {
          res.status(400).json({ error: 'Password must use English ASCII characters only.' });
          return;
        }
        patch.passwordHash = hashPassword(password);
        patch.plainPassword = password;
      }

      const updated = await updateUserFields(id, patch);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'نوێکردنەوەی یوسەر و پاسۆرد',
        category: 'admin',
        target: `${user.fullName} (@${updated?.username || user.username})`,
        details: 'Credentials updated by Main Admin.',
      });
      const [updatedUsers, logs] = await Promise.all([getAllUsers(), getAuditLogs(500)]);
      res.json({
        users: updatedUsers.map(sanitizeUser),
        passwordVault: await getVaultSnapshotFromUsers(updatedUsers),
        auditLogs: logs,
      });
    } catch (error) {
      handleRouteError(res, 'Update user credentials error', error);
    }
  });

  app.patch('/api/admin/users/:id/subjects', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (!isMainAdmin(actor)) {
        res.status(403).json({ error: 'Only the Main Admin can manage or view all users' });
        return;
      }
      const { id } = req.params;
      const { assignedSubjectIds, assignedStageIds, assignedSectionIds } = req.body as {
        assignedSubjectIds: string[];
        assignedStageIds?: string[];
        assignedSectionIds?: string[];
      };
      const user = await findUserById(id);
      if (!user || user.role !== 'teacher') {
        res.status(404).json({ error: 'Teacher not found' });
        return;
      }
      const cleanIds = Array.isArray(assignedSubjectIds) ? assignedSubjectIds : [];
      await updateUserFields(id, {
        assignedSubjectIds: cleanIds,
        ...(assignedStageIds !== undefined ? { assignedStageIds } : {}),
        ...(assignedSectionIds !== undefined ? { assignedSectionIds } : {}),
      });
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'دیاریکردنی پۆل و هۆبە و وانەی مامۆستا',
        category: 'admin',
        target: user.fullName,
        details: `${cleanIds.length} subjects assigned`,
      });
      const [updatedUsers, logs] = await Promise.all([getAllUsers(), getAuditLogs(500)]);
      res.json({ users: updatedUsers.map(sanitizeUser), auditLogs: logs });
    } catch (error) {
      handleRouteError(res, 'Assign teacher subjects error', error);
    }
  });

  app.patch('/api/admin/users/:id/assignments', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (!isMainAdmin(actor)) {
        res.status(403).json({ error: 'Only the Main Admin can manage or view all users' });
        return;
      }
      const { id } = req.params;
      const {
        departmentId,
        stageId,
        sectionId,
        assignedSubjectIds,
        assignedStageIds,
        assignedSectionIds,
        accommodationExtraPercent,
        accommodationNote,
      } = req.body as {
        departmentId?: string | null;
        stageId?: string | null;
        sectionId?: string | null;
        assignedSubjectIds?: string[];
        assignedStageIds?: string[];
        assignedSectionIds?: string[];
        accommodationExtraPercent?: number | null;
        accommodationNote?: string | null;
      };
      const user = await findUserById(id);
      if (!user) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      await updateUserFields(id, {
        ...(departmentId !== undefined ? { departmentId } : {}),
        ...(stageId !== undefined ? { stageId } : {}),
        ...(sectionId !== undefined ? { sectionId } : {}),
        ...(assignedSubjectIds !== undefined ? { assignedSubjectIds } : {}),
        ...(assignedStageIds !== undefined ? { assignedStageIds } : {}),
        ...(assignedSectionIds !== undefined ? { assignedSectionIds } : {}),
        ...(accommodationExtraPercent !== undefined
          ? {
              accommodationExtraPercent:
                accommodationExtraPercent === null
                  ? null
                  : Math.min(200, Math.max(0, Number(accommodationExtraPercent) || 0)),
            }
          : {}),
        ...(accommodationNote !== undefined ? { accommodationNote } : {}),
      });
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'نوێکردنەوەی بەش و قۆناغ و هۆبە',
        category: 'admin',
        target: user.fullName,
        details: `Updated academic placement/assignments (${user.role}).`,
      });
      const [updatedUsers, logs] = await Promise.all([getAllUsers(), getAuditLogs(500)]);
      res.json({ users: updatedUsers.map(sanitizeUser), auditLogs: logs });
    } catch (error) {
      handleRouteError(res, 'Update user assignments error', error);
    }
  });

  app.patch('/api/admin/users/:id/status', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (!isMainAdmin(actor)) {
        res.status(403).json({ error: 'Only the Main Admin can manage or view all users' });
        return;
      }
      const { id } = req.params;
      const user = await findUserById(id);
      if (!user) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      if (isMainAdmin(user)) {
        res.status(400).json({ error: 'Cannot suspend Main Admin' });
        return;
      }
      const nextStatus = user.status === 'active' ? 'suspended' : 'active';
      await updateUserFields(id, { status: nextStatus });
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'گۆڕینی دۆخی هەژمار',
        category: 'admin',
        target: user.fullName,
        details: `Status changed to ${nextStatus}`,
      });
      const [updatedUsers, logs] = await Promise.all([getAllUsers(), getAuditLogs(500)]);
      res.json({ users: updatedUsers.map(sanitizeUser), auditLogs: logs });
    } catch (error) {
      handleRouteError(res, 'Toggle user status error', error);
    }
  });

  app.delete('/api/admin/users/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (!isMainAdmin(actor)) {
        res.status(403).json({ error: 'Only the Main Admin can delete users' });
        return;
      }
      const { id } = req.params;
      if (id === actor.id) {
        res.status(400).json({ error: 'Cannot delete your own active account' });
        return;
      }
      const user = await findUserById(id);
      if (!user) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      if (isMainAdmin(user)) {
        res.status(400).json({ error: 'Cannot delete the Main Admin account' });
        return;
      }
      await deleteUserRecord(id);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'سڕینەوەی هەژمار',
        category: 'admin',
        target: `${user.fullName} (@${user.username})`,
        details: `Deleted ${user.role} account`,
      });
      const [updatedUsers, logs] = await Promise.all([getAllUsers(), getAuditLogs(500)]);
      res.json({
        users: updatedUsers.map(sanitizeUser),
        passwordVault: await getVaultSnapshotFromUsers(updatedUsers),
        auditLogs: logs,
      });
    } catch (error) {
      handleRouteError(res, 'Delete user error', error);
    }
  });

  app.post('/api/admin/users/bulk-transfer', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (!isMainAdmin(actor)) {
        res.status(403).json({ error: 'Only the Main Admin can transfer users' });
        return;
      }
      const {
        userIds,
        departmentId,
        stageId,
        sectionId,
        assignedStageIds,
        assignedSectionIds,
        mode,
      } = req.body as {
        userIds?: string[];
        departmentId?: string | null;
        stageId?: string | null;
        sectionId?: string | null;
        assignedStageIds?: string[];
        assignedSectionIds?: string[];
        mode?: 'replace' | 'add';
      };
      if (!Array.isArray(userIds) || userIds.length === 0) {
        res.status(400).json({ error: 'Select at least one user to transfer' });
        return;
      }
      const transferMode = mode === 'add' ? 'add' : 'replace';
      let transferredCount = 0;
      for (const uid of userIds) {
        const user = await findUserById(uid);
        if (!user || (user.role !== 'student' && user.role !== 'teacher')) continue;
        if (user.role === 'student') {
          await updateUserFields(uid, {
            ...(departmentId !== undefined ? { departmentId } : {}),
            ...(stageId !== undefined ? { stageId } : {}),
            ...(sectionId !== undefined ? { sectionId } : {}),
          });
        } else {
          const nextStageIds =
            assignedStageIds !== undefined
              ? transferMode === 'add'
                ? Array.from(new Set([...(user.assignedStageIds || []), ...assignedStageIds]))
                : assignedStageIds
              : undefined;
          const nextSectionIds =
            assignedSectionIds !== undefined
              ? transferMode === 'add'
                ? Array.from(new Set([...(user.assignedSectionIds || []), ...assignedSectionIds]))
                : assignedSectionIds
              : undefined;
          await updateUserFields(uid, {
            ...(departmentId !== undefined ? { departmentId } : {}),
            ...(nextStageIds !== undefined ? { assignedStageIds: nextStageIds } : {}),
            ...(nextSectionIds !== undefined ? { assignedSectionIds: nextSectionIds } : {}),
          });
        }
        transferredCount += 1;
      }
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'گواستنەوەی بەکۆمەڵ لە نێوان پۆل و هۆبە',
        category: 'admin',
        target: `${transferredCount} هەژمار`,
        details: `Transferred ${transferredCount} users (${transferMode}).`,
      });
      const [updatedUsers, logs] = await Promise.all([getAllUsers(), getAuditLogs(500)]);
      res.json({
        transferredCount,
        users: updatedUsers.map(sanitizeUser),
        auditLogs: logs,
      });
    } catch (error) {
      handleRouteError(res, 'Bulk transfer users error', error);
    }
  });

  app.post('/api/admin/users/bulk', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (!isMainAdmin(actor)) {
        res.status(403).json({ error: 'Only the Main Admin can manage or view all users' });
        return;
      }
      const { rows } = req.body as {
        rows: {
          fullName: string;
          email: string;
          role: User['role'];
          username?: string;
          password?: string;
          studentCode?: string;
          departmentId?: string;
          department?: string;
          stageId?: string;
          stage?: string;
          sectionId?: string;
          section?: string;
          assignedSubjectIds?: string[];
          assignedStageIds?: string[];
          assignedSectionIds?: string[];
        }[];
      };
      if (!Array.isArray(rows) || rows.length === 0) {
        res.status(400).json({ error: 'No valid rows provided' });
        return;
      }

      const [existingUsers, academic] = await Promise.all([
        getAllUsers(),
        getAcademicStructure(),
      ]);

      let added = 0;
      const generatedCredentials: GeneratedCredential[] = [];
      const existingEmails = new Set(existingUsers.map((u) => u.email.toLowerCase()));
      const existingUsernames = new Set(existingUsers.map((u) => u.username.toLowerCase()));
      const defaultDept = academic.departments[0]?.id;
      const activeYear =
        academic.academicYears.find((y) => y.isActive)?.id || academic.academicYears[0]?.id;

      for (const r of rows) {
        const email = (r.email || '').trim().toLowerCase();
        const fullName = (r.fullName || '').trim();
        if (!email || !fullName || existingEmails.has(email)) continue;

        const role: User['role'] =
          r.role === 'admin' || r.role === 'teacher' || r.role === 'student' ? r.role : 'student';

        let username = (r.username || '').trim().toLowerCase();
        if (!username || !isValidEnglishUsername(username) || existingUsernames.has(username)) {
          const emailPrefix = email.split('@')[0] || role;
          username = generateEnglishUsername(emailPrefix, existingUsernames);
        }

        const rawPassword =
          r.password && isValidEnglishPassword(r.password)
            ? r.password
            : generateEnglishPassword(10);

        // Resolve Department, Stage, Section by ID or Name/Code
        const resolvedDeptId =
          r.departmentId ||
          (r.department
            ? academic.departments.find(
                (d) =>
                  d.name.toLowerCase() === r.department!.trim().toLowerCase() ||
                  d.code.toLowerCase() === r.department!.trim().toLowerCase()
              )?.id
            : undefined) ||
          defaultDept;

        const resolvedStageId =
          r.stageId ||
          (r.stage
            ? academic.stages.find(
                (st) =>
                  (!resolvedDeptId || st.departmentId === resolvedDeptId) &&
                  (st.name.toLowerCase() === r.stage!.trim().toLowerCase() ||
                    st.code.toLowerCase() === r.stage!.trim().toLowerCase())
              )?.id
            : undefined);

        const resolvedSectionId =
          r.sectionId ||
          (r.section
            ? academic.sections.find(
                (sc) =>
                  (!resolvedStageId || sc.stageId === resolvedStageId) &&
                  (!resolvedDeptId || sc.departmentId === resolvedDeptId) &&
                  (sc.name.toLowerCase() === r.section!.trim().toLowerCase() ||
                    sc.code.toLowerCase() === r.section!.trim().toLowerCase())
              )?.id
            : undefined);

        existingEmails.add(email);
        existingUsernames.add(username);

        const newUserId = `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        await upsertUserRecord({
          id: newUserId,
          fullName,
          username,
          email,
          role,
          isMainAdmin: false,
          departmentId: resolvedDeptId,
          stageId: role === 'student' ? resolvedStageId : undefined,
          sectionId: role === 'student' ? resolvedSectionId : undefined,
          academicYearId: activeYear,
          assignedSubjectIds: role === 'teacher' ? r.assignedSubjectIds || [] : undefined,
          assignedStageIds:
            role === 'teacher'
              ? r.assignedStageIds || (resolvedStageId ? [resolvedStageId] : [])
              : undefined,
          assignedSectionIds:
            role === 'teacher'
              ? r.assignedSectionIds || (resolvedSectionId ? [resolvedSectionId] : [])
              : undefined,
          studentCode: role === 'student' ? r.studentCode?.trim() || undefined : undefined,
          status: 'active',
          passwordHash: hashPassword(rawPassword),
          plainPassword: rawPassword,
          createdAt: new Date().toISOString(),
        });

        generatedCredentials.push({
          fullName,
          role,
          username,
          password: rawPassword,
          email,
          studentCode: r.studentCode?.trim() || undefined,
        });
        added++;
      }

      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'هاوردەکردنی بەکۆمەڵ (Excel/Word/CSV)',
        category: 'admin',
        target: `${added} هەژمار`,
        details: `Bulk imported ${added} accounts with auto-generated English credentials.`,
      });

      const [updatedUsers, logs] = await Promise.all([getAllUsers(), getAuditLogs(500)]);
      res.json({
        added,
        generatedCredentials,
        users: updatedUsers.map(sanitizeUser),
        passwordVault: await getVaultSnapshotFromUsers(updatedUsers),
        auditLogs: logs,
      });
    } catch (error) {
      handleRouteError(res, 'Bulk user import error', error);
    }
  });

  // --- Teacher: Subject-Scoped Questions ---
  app.post('/api/questions', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const body = req.body as Partial<Question>;
      if (!body.stem?.trim() || !body.subjectId || !body.type) {
        res.status(400).json({ error: 'Question stem, subject, and type are required' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(body.subjectId)
      ) {
        res.status(403).json({ error: 'You are not assigned to this subject' });
        return;
      }

      const cleanTags = Array.isArray(body.tags)
        ? body.tags.map((tag) => String(tag).trim()).filter(Boolean)
        : undefined;

      const question: Question = {
        id: `q-${Date.now()}`,
        subjectId: body.subjectId,
        authorId: actor.id,
        type: body.type,
        difficulty: body.difficulty || 'medium',
        points: Number(body.points) > 0 ? Number(body.points) : 2,
        stem: body.stem.trim(),
        passageTitle: body.passageTitle?.trim() || undefined,
        passage: body.passage?.trim() || undefined,
        imageUrl: body.imageUrl?.trim() || undefined,
        options: body.options,
        correctOptionIds: body.correctOptionIds,
        correctBoolean: body.correctBoolean,
        acceptedAnswers: body.acceptedAnswers,
        matchingPairs: body.matchingPairs,
        rubric: body.rubric,
        explanation: body.explanation?.trim() || undefined,
        tags: cleanTags && cleanTags.length > 0 ? cleanTags : undefined,
        createdAt: new Date().toISOString(),
      };
      await createQuestionRecord(question);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'زیادکردنی پرسیار بۆ بانک',
        category: 'exam',
        target: question.type,
        details: question.stem.slice(0, 80),
      });
      const scoped = await buildScopedBootstrap(actor);
      res.json({ question, questions: scoped.questions, auditLogs: scoped.auditLogs });
    } catch (error) {
      handleRouteError(res, 'Create question error', error);
    }
  });

  app.post('/api/questions/bulk', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { subjectId, rows } = req.body as {
        subjectId?: string;
        rows?: Partial<Question>[];
      };
      if (!subjectId || !Array.isArray(rows) || rows.length === 0) {
        res.status(400).json({ error: 'Subject and question rows are required' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(subjectId)
      ) {
        res.status(403).json({ error: 'You are not assigned to this subject' });
        return;
      }

      let added = 0;
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (!r?.stem?.trim() || !r.type) continue;
        const cleanTags = Array.isArray(r.tags)
          ? r.tags.map((tag) => String(tag).trim()).filter(Boolean)
          : undefined;
        const q: Question = {
          id: `q-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
          subjectId,
          authorId: actor.id,
          type: r.type,
          difficulty: r.difficulty || 'medium',
          points: Number(r.points) > 0 ? Number(r.points) : 2,
          stem: r.stem.trim(),
          passageTitle: r.passageTitle?.trim() || undefined,
          passage: r.passage?.trim() || undefined,
          options: r.options,
          correctOptionIds: r.correctOptionIds,
          correctBoolean: r.correctBoolean,
          acceptedAnswers: r.acceptedAnswers,
          matchingPairs: r.matchingPairs,
          rubric: r.rubric,
          explanation: r.explanation?.trim() || undefined,
          tags: cleanTags && cleanTags.length > 0 ? cleanTags : undefined,
          createdAt: new Date().toISOString(),
        };
        await createQuestionRecord(q);
        added++;
      }

      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'هاوردەکردنی بەکۆمەڵی پرسیار',
        category: 'exam',
        target: `${added} پرسیار`,
        details: `Bulk imported ${added} questions into subject ${subjectId}.`,
      });
      const scoped = await buildScopedBootstrap(actor);
      res.json({ added, questions: scoped.questions, auditLogs: scoped.auditLogs });
    } catch (error) {
      handleRouteError(res, 'Bulk import questions error', error);
    }
  });

  app.patch('/api/questions/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { id } = req.params;
      const existing = await findQuestionById(id);
      if (!existing) {
        res.status(404).json({ error: 'Question not found' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(existing.subjectId) &&
        existing.authorId !== actor.id
      ) {
        res.status(403).json({ error: 'You are not assigned to this question or subject' });
        return;
      }

      const body = req.body as Partial<Question>;
      const cleanTags = Array.isArray(body.tags)
        ? body.tags.map((tag) => String(tag).trim()).filter(Boolean)
        : existing.tags;

      const updated = await updateQuestionRecord(id, {
        subjectId: body.subjectId || existing.subjectId,
        type: body.type || existing.type,
        difficulty: body.difficulty || existing.difficulty,
        points: Number(body.points) > 0 ? Number(body.points) : existing.points,
        stem: body.stem?.trim() ? body.stem.trim() : existing.stem,
        passageTitle:
          body.passageTitle !== undefined ? body.passageTitle.trim() : existing.passageTitle,
        passage: body.passage !== undefined ? body.passage.trim() : existing.passage,
        imageUrl: body.imageUrl !== undefined ? body.imageUrl.trim() : existing.imageUrl,
        options: body.options !== undefined ? body.options : existing.options,
        correctOptionIds:
          body.correctOptionIds !== undefined ? body.correctOptionIds : existing.correctOptionIds,
        correctBoolean:
          body.correctBoolean !== undefined ? body.correctBoolean : existing.correctBoolean,
        acceptedAnswers:
          body.acceptedAnswers !== undefined ? body.acceptedAnswers : existing.acceptedAnswers,
        matchingPairs:
          body.matchingPairs !== undefined ? body.matchingPairs : existing.matchingPairs,
        rubric: body.rubric !== undefined ? body.rubric : existing.rubric,
        explanation:
          body.explanation !== undefined ? body.explanation.trim() : existing.explanation,
        tags: cleanTags,
      });

      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'دەستکاریکردنی پرسیار',
        category: 'exam',
        target: updated?.type || existing.type,
        details: (updated?.stem || existing.stem).slice(0, 80),
      });
      const scoped = await buildScopedBootstrap(actor);
      res.json({ question: updated || existing, questions: scoped.questions, auditLogs: scoped.auditLogs });
    } catch (error) {
      handleRouteError(res, 'Update question error', error);
    }
  });

  app.delete('/api/questions/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { id } = req.params;
      const q = await findQuestionById(id);
      if (!q) {
        res.status(404).json({ error: 'Question not found' });
        return;
      }
      if (actor.role === 'teacher' && !(actor.assignedSubjectIds || []).includes(q.subjectId)) {
        res.status(403).json({ error: 'You are not assigned to this subject' });
        return;
      }
      await deleteQuestionRecord(id);
      const scoped = await buildScopedBootstrap(actor);
      res.json({ questions: scoped.questions, exams: scoped.exams });
    } catch (error) {
      handleRouteError(res, 'Delete question error', error);
    }
  });

  // --- Teacher: Subject-Scoped Exams, Quizzes & Assignments ---
  app.post('/api/exams', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const body = req.body as Partial<Exam>;
      if (!body.title?.trim() || !body.subjectId || !body.durationMinutes) {
        res.status(400).json({ error: 'Exam title, subject, and duration are required' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(body.subjectId)
      ) {
        res.status(403).json({ error: 'You can only create assessments for your assigned subjects' });
        return;
      }

      const fromDate = body.availableFrom
        ? new Date(body.availableFrom)
        : new Date(Date.now() - 3600_000);
      const untilDate = body.availableUntil
        ? new Date(body.availableUntil)
        : new Date(Date.now() + 7 * 86400_000);
      if (untilDate.getTime() <= fromDate.getTime()) {
        res.status(400).json({ error: 'Deadline must be after start date/time' });
        return;
      }

      const academic = await getAcademicStructure();
      const subject = academic.subjects.find((s) => s.id === body.subjectId);
      const targetStageId = body.targetStageId?.trim() || subject?.stageId || undefined;
      const targetSectionIds = Array.isArray(body.targetSectionIds)
        ? body.targetSectionIds.filter(Boolean)
        : [];
      const { yearId: examYearId } = await ensureActiveAcademicYearId(
        academic.academicYears,
        body.academicYearId || subject?.academicYearId
      );

      const exam: Exam = {
        id: `exam-${Date.now()}`,
        title: body.title.trim(),
        description: body.description?.trim() || '',
        assessmentType: body.assessmentType || 'exam',
        subjectId: body.subjectId,
        departmentId: body.departmentId || subject?.departmentId || academic.departments[0]?.id || '',
        targetStageId,
        targetSectionIds,
        academicYearId: examYearId,
        teacherId: actor.id,
        durationMinutes: Number(body.durationMinutes),
        passingScorePercent: Number(body.passingScorePercent ?? 50),
        attemptLimit: Number(body.attemptLimit ?? 1),
        negativeMarkingPenalty: Number(body.negativeMarkingPenalty ?? 0),
        availableFrom: fromDate.toISOString(),
        availableUntil: untilDate.toISOString(),
        maxViolations: Number(body.maxViolations ?? 3),
        shuffleQuestions: Boolean(body.shuffleQuestions),
        shuffleOptions: Boolean(body.shuffleOptions),
        selectionMode: body.selectionMode || 'fixed',
        questionIds: body.questionIds || [],
        poolConfig: body.poolConfig,
        blueprintTags: Array.isArray(body.blueprintTags)
          ? body.blueprintTags.map((t) => String(t).trim()).filter(Boolean)
          : undefined,
        curvePoints: 0,
        resultsReleased: Boolean(body.resultsReleased),
        status: body.status || 'published',
        accessPin: body.accessPin?.trim() || undefined,
        hasAccessPin: Boolean(body.accessPin?.trim()),
        requireFullscreen: Boolean(body.requireFullscreen),
        createdAt: new Date().toISOString(),
      };
      await createExamRecord(exam);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: `دروستکردنی ${exam.assessmentType}`,
        category: 'exam',
        target: exam.title,
        details: `${exam.durationMinutes} min · Stage: ${targetStageId || 'All'} · Sections: ${targetSectionIds.length > 0 ? targetSectionIds.length : 'Whole Stage'}`,
      });
      const scoped = await buildScopedBootstrap(actor);
      res.json({ exam, exams: scoped.exams, auditLogs: scoped.auditLogs });
    } catch (error) {
      handleRouteError(res, 'Create exam error', error);
    }
  });

  app.patch('/api/exams/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { id } = req.params;
      const existing = await findExamById(id);
      if (!existing) {
        res.status(404).json({ error: 'Exam not found' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(existing.subjectId) &&
        existing.teacherId !== actor.id
      ) {
        res.status(403).json({ error: 'Not authorized to edit this assessment' });
        return;
      }

      const body = req.body as Partial<Exam>;
      const nextFrom = body.availableFrom ? new Date(body.availableFrom) : new Date(existing.availableFrom);
      const nextUntil = body.availableUntil ? new Date(body.availableUntil) : new Date(existing.availableUntil);
      if (nextUntil.getTime() <= nextFrom.getTime()) {
        res.status(400).json({ error: 'Deadline must be after start date/time' });
        return;
      }

      const academic = await getAcademicStructure();
      const nextSubjectId = body.subjectId || existing.subjectId;
      const subject = academic.subjects.find((s) => s.id === nextSubjectId);

      const updated = await updateExamRecord(id, {
        title: body.title?.trim() || existing.title,
        description: body.description !== undefined ? body.description.trim() : existing.description,
        assessmentType: body.assessmentType || existing.assessmentType,
        subjectId: nextSubjectId,
        departmentId: subject?.departmentId || existing.departmentId,
        targetStageId:
          body.targetStageId !== undefined ? body.targetStageId || undefined : existing.targetStageId,
        targetSectionIds:
          body.targetSectionIds !== undefined ? body.targetSectionIds : existing.targetSectionIds,
        durationMinutes:
          body.durationMinutes !== undefined
            ? Number(body.durationMinutes)
            : existing.durationMinutes,
        passingScorePercent:
          body.passingScorePercent !== undefined
            ? Number(body.passingScorePercent)
            : existing.passingScorePercent,
        attemptLimit:
          body.attemptLimit !== undefined ? Number(body.attemptLimit) : existing.attemptLimit,
        negativeMarkingPenalty:
          body.negativeMarkingPenalty !== undefined
            ? Number(body.negativeMarkingPenalty)
            : existing.negativeMarkingPenalty,
        availableFrom: nextFrom.toISOString(),
        availableUntil: nextUntil.toISOString(),
        maxViolations:
          body.maxViolations !== undefined ? Number(body.maxViolations) : existing.maxViolations,
        shuffleQuestions:
          body.shuffleQuestions !== undefined
            ? Boolean(body.shuffleQuestions)
            : existing.shuffleQuestions,
        shuffleOptions:
          body.shuffleOptions !== undefined ? Boolean(body.shuffleOptions) : existing.shuffleOptions,
        selectionMode: body.selectionMode || existing.selectionMode,
        questionIds: body.questionIds !== undefined ? body.questionIds : existing.questionIds,
        poolConfig: body.poolConfig !== undefined ? body.poolConfig : existing.poolConfig,
        blueprintTags:
          body.blueprintTags !== undefined
            ? body.blueprintTags.map((t) => String(t).trim()).filter(Boolean)
            : existing.blueprintTags,
        status: body.status || existing.status,
        accessPin: body.accessPin !== undefined ? body.accessPin.trim() || undefined : existing.accessPin,
        requireFullscreen:
          body.requireFullscreen !== undefined
            ? Boolean(body.requireFullscreen)
            : existing.requireFullscreen,
      });

      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'نوێکردنەوەی تاقیکردنەوە',
        category: 'exam',
        target: updated?.title || existing.title,
        details: `status=${updated?.status || existing.status}`,
      });
      const scoped = await buildScopedBootstrap(actor);
      res.json({ exam: updated || existing, exams: scoped.exams, auditLogs: scoped.auditLogs });
    } catch (error) {
      handleRouteError(res, 'Update exam error', error);
    }
  });

  app.post('/api/exams/:id/clone', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { id } = req.params;
      const source = await findExamById(id);
      if (!source) {
        res.status(404).json({ error: 'Exam not found' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(source.subjectId) &&
        source.teacherId !== actor.id
      ) {
        res.status(403).json({ error: 'Not authorized to clone this assessment' });
        return;
      }

      const cloned: Exam = {
        ...source,
        id: `exam-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        title: `${source.title} (Copy)`,
        teacherId: actor.id,
        curvePoints: 0,
        resultsReleased: false,
        status: 'draft',
        createdAt: new Date().toISOString(),
      };
      await createExamRecord(cloned);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'کۆپیکردنی تاقیکردنەوە',
        category: 'exam',
        target: cloned.title,
        details: `Cloned from ${source.title}`,
      });
      const scoped = await buildScopedBootstrap(actor);
      res.json({ exam: cloned, exams: scoped.exams, auditLogs: scoped.auditLogs });
    } catch (error) {
      handleRouteError(res, 'Clone exam error', error);
    }
  });

  app.post('/api/exams/:id/curve', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { id } = req.params;
      const { curvePoints } = req.body as { curvePoints?: number };
      const points = Number(curvePoints);
      if (!Number.isFinite(points) || points < -50 || points > 100) {
        res.status(400).json({ error: 'Curve adjustment must be between -50 and +100' });
        return;
      }
      const exam = await findExamById(id);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(exam.subjectId) &&
        exam.teacherId !== actor.id
      ) {
        res.status(403).json({ error: 'Not authorized for this subject' });
        return;
      }

      const updatedExam = (await updateExamRecord(id, { curvePoints: points })) || {
        ...exam,
        curvePoints: points,
      };
      const [allSubs, allQuestions] = await Promise.all([
        getAllSubmissions(),
        getAllQuestions(),
      ]);
      const targets = allSubs.filter((s) => s.examId === id && s.status !== 'in_progress');
      for (const sub of targets) {
        const recalculated = finalizeSubmissionScores(sub, updatedExam, allQuestions);
        await upsertSubmissionRecord(recalculated);
      }

      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'جێبەجێکردنی کێرڤی نمرە',
        category: 'grading',
        target: exam.title,
        details: `Curve ${points >= 0 ? `+${points}` : points} pts applied across ${targets.length} submissions`,
      });
      const scoped = await buildScopedBootstrap(actor);
      res.json({
        exam: updatedExam,
        exams: scoped.exams,
        submissions: scoped.submissions,
        auditLogs: scoped.auditLogs,
      });
    } catch (error) {
      handleRouteError(res, 'Apply curve error', error);
    }
  });

  app.post('/api/exams/:id/paper-scores', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { id } = req.params;
      const { maxPossibleScore, entries } = req.body as {
        maxPossibleScore?: number;
        entries?: {
          studentId?: string;
          studentCode?: string;
          username?: string;
          score: number;
        }[];
      };
      const maxPts = Number(maxPossibleScore);
      if (!Number.isFinite(maxPts) || maxPts <= 0 || !Array.isArray(entries) || entries.length === 0) {
        res.status(400).json({ error: 'Valid maxPossibleScore and student score entries are required' });
        return;
      }

      const exam = await findExamById(id);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(exam.subjectId) &&
        exam.teacherId !== actor.id
      ) {
        res.status(403).json({ error: 'Not authorized for this subject' });
        return;
      }

      const [allUsers, allSubs, allQuestions] = await Promise.all([
        getAllUsers(),
        getAllSubmissions(),
        getAllQuestions(),
      ]);
      const students = allUsers.filter((u) => u.role === 'student');
      const nowIso = new Date().toISOString();
      let savedCount = 0;

      for (const entry of entries) {
        const rawScore = Number(entry.score);
        if (!Number.isFinite(rawScore) || rawScore < 0) continue;

        const student =
          (entry.studentId && students.find((u) => u.id === entry.studentId)) ||
          (entry.studentCode &&
            students.find(
              (u) => (u.studentCode || '').toLowerCase() === entry.studentCode!.trim().toLowerCase()
            )) ||
          (entry.username &&
            students.find((u) => u.username.toLowerCase() === entry.username!.trim().toLowerCase()));

        if (!student) continue;

        const existingPaperSub = allSubs.find(
          (s) => s.examId === id && s.studentId === student.id && s.isPaperEntry
        );
        const attemptCount = allSubs.filter(
          (s) => s.examId === id && s.studentId === student.id
        ).length;

        const clamped = Math.min(maxPts, Math.max(0, Number(rawScore.toFixed(2))));
        const baseSub: Submission = existingPaperSub
          ? {
              ...existingPaperSub,
              manualScore: clamped,
              autoScore: 0,
              maxPossibleScore: maxPts,
              lastSyncedAt: nowIso,
              submittedAt: nowIso,
              isPaperEntry: true,
            }
          : {
              id: `subm-paper-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              examId: id,
              studentId: student.id,
              attemptNumber: attemptCount + 1,
              status: 'graded',
              startedAt: nowIso,
              expiresAt: nowIso,
              submittedAt: nowIso,
              lastSyncedAt: nowIso,
              orderedQuestionIds: [],
              optionOrderMap: {},
              answers: {},
              flaggedQuestionIds: [],
              violations: [],
              autoScore: 0,
              manualScore: clamped,
              totalScore: clamped,
              maxPossibleScore: maxPts,
              percentage: 0,
              passed: false,
              manualGrades: {},
              isPaperEntry: true,
              autoSubmittedReason: 'manual',
            };

        const finalized = finalizeSubmissionScores(baseSub, exam, allQuestions);
        await upsertSubmissionRecord(finalized);
        savedCount++;
      }

      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'تۆمارکردنی نمرەی کاغەزی/OMR',
        category: 'grading',
        target: exam.title,
        details: `Recorded ${savedCount} paper/OMR scores (Max ${maxPts})`,
      });
      const scoped = await buildScopedBootstrap(actor);
      res.json({
        savedCount,
        submissions: scoped.submissions,
        auditLogs: scoped.auditLogs,
      });
    } catch (error) {
      handleRouteError(res, 'Paper score entry error', error);
    }
  });

  app.patch('/api/exams/:id/release', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { id } = req.params;
      const exam = await findExamById(id);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(exam.subjectId) &&
        exam.teacherId !== actor.id
      ) {
        res.status(403).json({ error: 'Not authorized for this subject' });
        return;
      }
      const updated = await updateExamRelease(id, !exam.resultsReleased);
      const nextReleased = updated ? updated.resultsReleased : !exam.resultsReleased;
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: nextReleased ? 'بڵاوکردنەوەی ئەنجامەکان' : 'شاردنەوەی ئەنجامەکان',
        category: 'grading',
        target: exam.title,
        details: `resultsReleased=${nextReleased}`,
      });
      const scoped = await buildScopedBootstrap(actor);
      res.json({ exam: updated || exam, exams: scoped.exams, auditLogs: scoped.auditLogs });
    } catch (error) {
      handleRouteError(res, 'Release exam error', error);
    }
  });

  // --- Student Attempt Lifecycle & Server-Synchronized Timer ---
  app.post('/api/attempts/start', requireAuth, async (req: AuthRequest, res) => {
    try {
      const student = req.authUser!;
      await enforceServerExpirations();
      const { examId, accessPin } = req.body as { examId: string; accessPin?: string };
      const [exam, allSubmissions, allQuestions] = await Promise.all([
        findExamById(examId),
        getAllSubmissions(),
        getAllQuestions(),
      ]);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found' });
        return;
      }
      if (exam.status !== 'published') {
        res.status(403).json({ error: 'This assessment is not currently published' });
        return;
      }
      if (student.role === 'student' && !doesExamTargetStudent(exam, student)) {
        res.status(403).json({ error: 'This exam is not assigned to your stage or section' });
        return;
      }

      const active = allSubmissions.find(
        (s) => s.examId === examId && s.studentId === student.id && s.status === 'in_progress'
      );
      if (active) {
        const attemptQuestions = allQuestions
          .filter((q) => active.orderedQuestionIds.includes(q.id))
          .map((q) => sanitizeQuestionForStudent(q, false));
        res.json({ submission: active, questions: attemptQuestions, serverTime: Date.now() });
        return;
      }

      if (exam.accessPin && !timingSafeTextEqual(String(accessPin || '').trim(), exam.accessPin)) {
        res.status(403).json({ error: 'Invalid or missing exam access PIN' });
        return;
      }

      const existingAttempts = allSubmissions.filter(
        (s) => s.examId === examId && s.studentId === student.id
      );
      if (existingAttempts.length >= exam.attemptLimit) {
        res.status(403).json({ error: 'Attempt limit reached' });
        return;
      }

      const nowMs = Date.now();
      const fromMs = new Date(exam.availableFrom).getTime();
      const untilMs = new Date(exam.availableUntil).getTime();
      if (nowMs < fromMs || nowMs > untilMs) {
        res.status(403).json({ error: 'Exam is outside its scheduled availability window' });
        return;
      }

      const { orderedQuestionIds, optionOrderMap } = selectQuestionsForAttempt(exam, allQuestions);
      const maxPossibleScore = orderedQuestionIds.reduce((sum, qId) => {
        const q = allQuestions.find((item) => item.id === qId);
        return sum + (q ? q.points : 0);
      }, 0);

      const extraPercent = Math.max(0, Number(student.accommodationExtraPercent || 0));
      const effectiveDurationMinutes = Math.round(exam.durationMinutes * (1 + extraPercent / 100));
      const expiresAtMs = Math.min(nowMs + effectiveDurationMinutes * 60_000, untilMs);

      const submission: Submission = {
        id: `subm-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        examId,
        studentId: student.id,
        attemptNumber: existingAttempts.length + 1,
        status: 'in_progress',
        startedAt: new Date(nowMs).toISOString(),
        expiresAt: new Date(expiresAtMs).toISOString(),
        lastSyncedAt: new Date(nowMs).toISOString(),
        orderedQuestionIds,
        optionOrderMap,
        answers: {},
        flaggedQuestionIds: [],
        violations: [],
        autoScore: 0,
        manualScore: 0,
        totalScore: 0,
        maxPossibleScore,
        percentage: 0,
        passed: false,
        manualGrades: {},
        accommodationAppliedPercent: extraPercent > 0 ? extraPercent : undefined,
      };

      await upsertSubmissionRecord(submission);
      broadcastProctorUpdate(exam, submission, 'started');
      await appendAuditRecord({
        actorId: student.id,
        actorName: student.fullName,
        actorRole: student.role,
        action: 'دەستپێکردنی تاقیکردنەوە',
        category: 'exam',
        target: exam.title,
        details: `Attempt #${submission.attemptNumber} started${extraPercent > 0 ? ` (+${extraPercent}% accommodation)` : ''}`,
      });

      const attemptQuestions = allQuestions
        .filter((q) => orderedQuestionIds.includes(q.id))
        .map((q) => sanitizeQuestionForStudent(q, false));

      res.json({
        submission,
        questions: attemptQuestions,
        serverTime: Date.now(),
        auditLogs: await getAuditLogs(500),
      });
    } catch (error) {
      handleRouteError(res, 'Start attempt error', error);
    }
  });

  app.patch('/api/attempts/:id/sync', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      const { id } = req.params;
      const { answers, flaggedQuestionIds, violations } = req.body as Partial<Submission>;
      const sub = await findSubmissionById(id);
      if (!sub) {
        res.status(404).json({ error: 'Submission not found' });
        return;
      }
      if (sub.studentId !== actor.id) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      const exam = await findExamById(sub.examId);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found' });
        return;
      }
      if (sub.status !== 'in_progress') {
        res.json({ submission: sub, serverTime: Date.now() });
        return;
      }

      const nowMs = Date.now();
      if (!sub.isPaused && answers) {
        sub.answers = { ...sub.answers, ...answers };
      }
      if (!sub.isPaused && Array.isArray(flaggedQuestionIds)) {
        sub.flaggedQuestionIds = flaggedQuestionIds;
      }
      let newViolationsAdded = 0;
      if (Array.isArray(violations) && violations.length > 0) {
        const existingIds = new Set(sub.violations.map((v) => v.id));
        for (const v of violations) {
          if (!existingIds.has(v.id)) {
            sub.violations.push(v);
            existingIds.add(v.id);
            newViolationsAdded++;
            await appendAuditRecord({
              actorId: actor.id,
              actorName: actor.fullName,
              actorRole: actor.role,
              action: `سەرپێچی ئەمنی (${v.type})`,
              category: 'security',
              target: exam.title,
              details: v.detail,
            });
          }
        }
      }
      sub.lastSyncedAt = new Date(nowMs).toISOString();

      const isTimeExpired = !sub.isPaused && nowMs >= new Date(sub.expiresAt).getTime();
      const isMaxViolations = sub.violations.length >= exam.maxViolations;

      // Auto-flag & live warning escalation on repeated violations before auto-submit
      let autoWarningText: string | null = null;
      if (!isMaxViolations && newViolationsAdded > 0) {
        const vCount = sub.violations.length;
        const isFinalWarning = exam.maxViolations >= 2 && vCount === exam.maxViolations - 1;
        if (isFinalWarning || vCount >= 2) {
          autoWarningText = isFinalWarning
            ? `Final warning: ${vCount}/${exam.maxViolations} security violations recorded. One more violation will automatically submit your exam.`
            : `Security alert: ${vCount}/${exam.maxViolations} violations detected (repeated focus/fullscreen exits). Please remain in the exam window.`;
          sub.proctorWarnings = [
            ...(sub.proctorWarnings || []),
            {
              id: `autowarn-${nowMs}-${Math.random().toString(36).slice(2, 5)}`,
              message: autoWarningText,
              sentAt: new Date(nowMs).toISOString(),
              senderName: 'Exam Integrity Guard',
            },
          ];
        }
      }

      if (isTimeExpired || isMaxViolations) {
        const allQuestions = await getAllQuestions();
        const finalized = finalizeSubmissionScores(
          {
            ...sub,
            isPaused: false,
            pausedAt: undefined,
            submittedAt: new Date(nowMs).toISOString(),
            autoSubmittedReason: isMaxViolations ? 'max_violations' : 'time_expired',
          },
          exam,
          allQuestions
        );
        finalized.verificationCode = computeSubmissionVerificationCode(
          finalized.id,
          finalized.studentId,
          finalized.totalScore
        );
        await upsertSubmissionRecord(finalized);
        sendStudentRealtimeCommand(sub.studentId, 'force_submit', finalized);
        broadcastProctorUpdate(exam, finalized, 'auto_submitted');
        res.json({ submission: finalized, serverTime: Date.now() });
        return;
      }

      await upsertSubmissionRecord(sub);
      if (autoWarningText) {
        sendStudentRealtimeCommand(sub.studentId, 'warn', sub, {
          warningMessage: autoWarningText,
        });
      }
      broadcastProctorUpdate(exam, sub, autoWarningText ? 'auto_flagged' : 'synced');
      res.json({ submission: sub, serverTime: Date.now() });
    } catch (error) {
      handleRouteError(res, 'Sync attempt error', error);
    }
  });

  app.post('/api/attempts/:id/submit', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      const { id } = req.params;
      const { answers, flaggedQuestionIds, violations, reason } = req.body as Partial<Submission> & {
        reason?: Submission['autoSubmittedReason'];
      };
      const sub = await findSubmissionById(id);
      if (!sub) {
        res.status(404).json({ error: 'Submission not found' });
        return;
      }
      if (sub.studentId !== actor.id) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      const [exam, allQuestions] = await Promise.all([
        findExamById(sub.examId),
        getAllQuestions(),
      ]);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found' });
        return;
      }

      if (sub.status !== 'in_progress') {
        res.json({ submission: sub, serverTime: Date.now() });
        return;
      }

      if (answers) sub.answers = { ...sub.answers, ...answers };
      if (Array.isArray(flaggedQuestionIds)) sub.flaggedQuestionIds = flaggedQuestionIds;
      if (Array.isArray(violations)) {
        const existingIds = new Set(sub.violations.map((v) => v.id));
        for (const v of violations) {
          if (!existingIds.has(v.id)) sub.violations.push(v);
        }
      }

      const nowIso = new Date().toISOString();
      const finalized = finalizeSubmissionScores(
        {
          ...sub,
          isPaused: false,
          pausedAt: undefined,
          submittedAt: nowIso,
          lastSyncedAt: nowIso,
          autoSubmittedReason: reason || 'manual',
        },
        exam,
        allQuestions
      );
      finalized.verificationCode = computeSubmissionVerificationCode(
        finalized.id,
        finalized.studentId,
        finalized.totalScore
      );
      await upsertSubmissionRecord(finalized);
      broadcastProctorUpdate(exam, finalized, 'submitted');
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'ناردنی تاقیکردنەوە',
        category: 'exam',
        target: exam.title,
        details: `Auto score: ${finalized.autoScore}/${finalized.maxPossibleScore} (${finalized.autoSubmittedReason})`,
      });
      const releasedQuestions = exam.resultsReleased
        ? allQuestions.filter((q) => finalized.orderedQuestionIds.includes(q.id))
        : undefined;
      res.json({ submission: finalized, questions: releasedQuestions, serverTime: Date.now() });
    } catch (error) {
      handleRouteError(res, 'Submit attempt error', error);
    }
  });

  // --- Teacher Manual Essay Grading ---
  app.post('/api/submissions/:id/grade', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { id } = req.params;
      const { manualGrades } = req.body as {
        manualGrades: Submission['manualGrades'];
      };
      const sub = await findSubmissionById(id);
      if (!sub) {
        res.status(404).json({ error: 'Submission not found' });
        return;
      }
      const [exam, allQuestions] = await Promise.all([
        findExamById(sub.examId),
        getAllQuestions(),
      ]);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(exam.subjectId) &&
        exam.teacherId !== actor.id
      ) {
        res.status(403).json({ error: 'Not authorized to grade this subject' });
        return;
      }

      sub.manualGrades = { ...sub.manualGrades, ...manualGrades };
      const finalized = finalizeSubmissionScores(sub, exam, allQuestions);
      finalized.verificationCode = computeSubmissionVerificationCode(
        finalized.id,
        finalized.studentId,
        finalized.totalScore
      );
      await upsertSubmissionRecord(finalized);
      const student = await findUserById(sub.studentId);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'نمرەدانانی دەستی',
        category: 'grading',
        target: `${student?.fullName || sub.studentId} — ${exam.title}`,
        details: `Total updated to ${finalized.totalScore}/${finalized.maxPossibleScore}`,
      });
      res.json({ submission: finalized, auditLogs: await getAuditLogs(500) });
    } catch (error) {
      handleRouteError(res, 'Grade submission error', error);
    }
  });

  // --- Teacher Batch Question Grading Grid ---
  app.post('/api/exams/:examId/batch-grade', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { examId } = req.params;
      const { questionId, entries } = req.body as {
        questionId?: string;
        entries?: {
          submissionId: string;
          score: number;
          rubricScores?: Record<string, number>;
          feedback?: string;
        }[];
      };
      if (!questionId || !Array.isArray(entries) || entries.length === 0) {
        res.status(400).json({ error: 'questionId and entries are required' });
        return;
      }
      const [exam, allQuestions, allSubmissions] = await Promise.all([
        findExamById(examId),
        getAllQuestions(),
        getAllSubmissions(),
      ]);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(exam.subjectId) &&
        exam.teacherId !== actor.id
      ) {
        res.status(403).json({ error: 'Not authorized to grade this subject' });
        return;
      }
      const q = allQuestions.find((item) => item.id === questionId);
      const maxPts = q ? q.points : 100;
      const nowIso = new Date().toISOString();
      const updatedSubmissions: Submission[] = [];

      for (const entry of entries) {
        const sub = allSubmissions.find((s) => s.id === entry.submissionId && s.examId === examId);
        if (!sub) continue;
        const clampedScore = Math.max(0, Math.min(maxPts, Number(entry.score) || 0));
        sub.manualGrades = {
          ...(sub.manualGrades || {}),
          [questionId]: {
            score: clampedScore,
            rubricScores: entry.rubricScores,
            feedback: (entry.feedback || '').trim(),
            gradedBy: actor.id,
            gradedAt: nowIso,
          },
        };
        const finalized = finalizeSubmissionScores(sub, exam, allQuestions);
        finalized.verificationCode = computeSubmissionVerificationCode(
          finalized.id,
          finalized.studentId,
          finalized.totalScore
        );
        const saved = await upsertSubmissionRecord(finalized);
        updatedSubmissions.push(saved);
      }

      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'نمرەدانانی بەکۆمەڵ بۆ پرسیار',
        category: 'grading',
        target: `${exam.title}`,
        details: `Batch graded question ${questionId} across ${updatedSubmissions.length} submissions`,
      });
      res.json({ updatedSubmissions, auditLogs: await getAuditLogs(500) });
    } catch (error) {
      handleRouteError(res, 'Batch grade error', error);
    }
  });

  // --- Teacher Proctoring: Individual Student Time Extension ---
  app.post('/api/submissions/:id/extend-time', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }

      const { id } = req.params;
      const { extraMinutes, reason } = req.body as {
        extraMinutes?: number;
        reason?: string;
      };

      const minutes = Number(extraMinutes);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) {
        res.status(400).json({ error: 'Extra time must be an integer between 1 and 180 minutes' });
        return;
      }

      const sub = await findSubmissionById(id);
      if (!sub) {
        res.status(404).json({ error: 'Submission not found' });
        return;
      }

      const exam = await findExamById(sub.examId);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found' });
        return;
      }

      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(exam.subjectId) &&
        exam.teacherId !== actor.id
      ) {
        res.status(403).json({ error: 'Not authorized to proctor this subject' });
        return;
      }

      if (sub.status !== 'in_progress') {
        res.status(400).json({ error: 'Only active in-progress attempts can be extended' });
        return;
      }

      const nowMs = Date.now();
      const baseExpiryMs = Math.max(nowMs, new Date(sub.expiresAt).getTime());
      const nextExpiresAt = new Date(baseExpiryMs + minutes * 60_000).toISOString();

      const updated = await upsertSubmissionRecord({
        ...sub,
        expiresAt: nextExpiresAt,
        lastSyncedAt: new Date(nowMs).toISOString(),
      });
      sendStudentRealtimeCommand(sub.studentId, 'extend', updated, { extraMinutes: minutes });
      broadcastProctorUpdate(exam, updated, 'extended');

      const student = await findUserById(sub.studentId);
      const trimmedReason = typeof reason === 'string' ? reason.trim().slice(0, 120) : '';
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'درێژکردنەوەی کاتی تاقیکردنەوە',
        category: 'exam',
        target: `${student?.fullName || sub.studentId} — ${exam.title}`,
        details: `+${minutes} min (until ${nextExpiresAt})${trimmedReason ? ` · ${trimmedReason}` : ''}`,
      });

      res.json({
        submission: updated,
        auditLogs: await getAuditLogs(500),
        serverTime: Date.now(),
      });
    } catch (error) {
      handleRouteError(res, 'Extend time error', error);
    }
  });

  // --- Teacher Proctoring: Force-Submit Active Attempt ---
  app.post('/api/submissions/:id/force-submit', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { id } = req.params;
      const sub = await findSubmissionById(id);
      if (!sub) {
        res.status(404).json({ error: 'Submission not found' });
        return;
      }
      const [exam, allQuestions] = await Promise.all([
        findExamById(sub.examId),
        getAllQuestions(),
      ]);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(exam.subjectId) &&
        exam.teacherId !== actor.id
      ) {
        res.status(403).json({ error: 'Not authorized to proctor this subject' });
        return;
      }
      if (sub.status !== 'in_progress') {
        res.status(400).json({ error: 'Only active in-progress attempts can be force-submitted' });
        return;
      }

      const nowIso = new Date().toISOString();
      const finalized = finalizeSubmissionScores(
        {
          ...sub,
          isPaused: false,
          pausedAt: undefined,
          submittedAt: nowIso,
          lastSyncedAt: nowIso,
          autoSubmittedReason: 'teacher_forced',
        },
        exam,
        allQuestions
      );
      finalized.verificationCode = computeSubmissionVerificationCode(
        finalized.id,
        finalized.studentId,
        finalized.totalScore
      );
      await upsertSubmissionRecord(finalized);
      sendStudentRealtimeCommand(sub.studentId, 'force_submit', finalized);
      broadcastProctorUpdate(exam, finalized, 'force_submitted');
      const student = await findUserById(sub.studentId);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'ناردنی زۆرەملێی تاقیکردنەوە',
        category: 'security',
        target: `${student?.fullName || sub.studentId} — ${exam.title}`,
        details: `Proctor force-submitted attempt #${sub.attemptNumber}.`,
      });
      res.json({
        submission: finalized,
        auditLogs: await getAuditLogs(500),
        serverTime: Date.now(),
      });
    } catch (error) {
      handleRouteError(res, 'Force-submit attempt error', error);
    }
  });

  // --- Teacher Proctoring: Instant Pause / Resume Active Attempt ---
  app.post('/api/submissions/:id/pause', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { id } = req.params;
      const sub = await findSubmissionById(id);
      if (!sub) {
        res.status(404).json({ error: 'Submission not found' });
        return;
      }
      const exam = await findExamById(sub.examId);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(exam.subjectId) &&
        exam.teacherId !== actor.id
      ) {
        res.status(403).json({ error: 'Not authorized to proctor this subject' });
        return;
      }
      if (sub.status !== 'in_progress') {
        res.status(400).json({ error: 'Only active in-progress attempts can be paused' });
        return;
      }
      if (sub.isPaused) {
        res.json({ submission: sub, auditLogs: await getAuditLogs(500), serverTime: Date.now() });
        return;
      }

      const nowIso = new Date().toISOString();
      const updated = await upsertSubmissionRecord({
        ...sub,
        isPaused: true,
        pausedAt: nowIso,
        lastSyncedAt: nowIso,
      });
      sendStudentRealtimeCommand(sub.studentId, 'pause', updated);
      broadcastProctorUpdate(exam, updated, 'paused');

      const student = await findUserById(sub.studentId);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'وەستاندنی کاتی تاقیکردنەوە',
        category: 'security',
        target: `${student?.fullName || sub.studentId} — ${exam.title}`,
        details: `Paused live attempt #${sub.attemptNumber}.`,
      });
      res.json({
        submission: updated,
        auditLogs: await getAuditLogs(500),
        serverTime: Date.now(),
      });
    } catch (error) {
      handleRouteError(res, 'Pause attempt error', error);
    }
  });

  app.post('/api/submissions/:id/resume', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { id } = req.params;
      const sub = await findSubmissionById(id);
      if (!sub) {
        res.status(404).json({ error: 'Submission not found' });
        return;
      }
      const exam = await findExamById(sub.examId);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(exam.subjectId) &&
        exam.teacherId !== actor.id
      ) {
        res.status(403).json({ error: 'Not authorized to proctor this subject' });
        return;
      }
      if (sub.status !== 'in_progress') {
        res.status(400).json({ error: 'Attempt is not active' });
        return;
      }

      const nowMs = Date.now();
      const pausedAtMs = sub.pausedAt ? new Date(sub.pausedAt).getTime() : nowMs;
      const pausedDeltaMs = Math.max(0, nowMs - pausedAtMs);
      const nextExpiresAt = new Date(new Date(sub.expiresAt).getTime() + pausedDeltaMs).toISOString();

      const updated = await upsertSubmissionRecord({
        ...sub,
        isPaused: false,
        pausedAt: undefined,
        totalPausedMs: (sub.totalPausedMs || 0) + pausedDeltaMs,
        expiresAt: nextExpiresAt,
        lastSyncedAt: new Date(nowMs).toISOString(),
      });
      sendStudentRealtimeCommand(sub.studentId, 'resume', updated);
      broadcastProctorUpdate(exam, updated, 'resumed');

      const student = await findUserById(sub.studentId);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'دەستپێکردنەوەی تاقیکردنەوە',
        category: 'security',
        target: `${student?.fullName || sub.studentId} — ${exam.title}`,
        details: `Resumed live attempt #${sub.attemptNumber} (+${Math.round(pausedDeltaMs / 1000)}s shifted).`,
      });
      res.json({
        submission: updated,
        auditLogs: await getAuditLogs(500),
        serverTime: Date.now(),
      });
    } catch (error) {
      handleRouteError(res, 'Resume attempt error', error);
    }
  });

  // --- Teacher Proctoring: Reopen / Unlock Submitted Attempt ---
  app.post('/api/submissions/:id/reopen', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { id } = req.params;
      const { extraMinutes } = req.body as { extraMinutes?: number };
      const minutes =
        Number.isInteger(Number(extraMinutes)) && Number(extraMinutes) >= 1 && Number(extraMinutes) <= 180
          ? Number(extraMinutes)
          : 15;

      const sub = await findSubmissionById(id);
      if (!sub) {
        res.status(404).json({ error: 'Submission not found' });
        return;
      }
      const exam = await findExamById(sub.examId);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(exam.subjectId) &&
        exam.teacherId !== actor.id
      ) {
        res.status(403).json({ error: 'Not authorized to proctor this subject' });
        return;
      }
      if (sub.status === 'in_progress') {
        res.status(400).json({ error: 'Attempt is already active' });
        return;
      }

      const nowMs = Date.now();
      const baseMs = Math.max(nowMs, new Date(sub.expiresAt).getTime());
      const nextExpiresAt = new Date(baseMs + minutes * 60_000).toISOString();
      const updated = await upsertSubmissionRecord({
        ...sub,
        status: 'in_progress',
        isPaused: false,
        pausedAt: undefined,
        submittedAt: undefined,
        autoSubmittedReason: undefined,
        expiresAt: nextExpiresAt,
        lastSyncedAt: new Date(nowMs).toISOString(),
      });
      broadcastProctorUpdate(exam, updated, 'reopened');

      const student = await findUserById(sub.studentId);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'کردنەوەی هەوڵی تاقیکردنەوە',
        category: 'security',
        target: `${student?.fullName || sub.studentId} — ${exam.title}`,
        details: `Reopened attempt #${sub.attemptNumber} (+${minutes} min).`,
      });
      res.json({
        submission: updated,
        auditLogs: await getAuditLogs(500),
        serverTime: Date.now(),
      });
    } catch (error) {
      handleRouteError(res, 'Reopen attempt error', error);
    }
  });

  // --- Teacher Proctoring: Send Live Warning to Examinee ---
  app.post('/api/submissions/:id/warn', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { id } = req.params;
      const { message } = req.body as { message?: string };
      const cleanMessage = typeof message === 'string' ? message.trim().slice(0, 240) : '';
      if (!cleanMessage) {
        res.status(400).json({ error: 'Warning message is required' });
        return;
      }
      const sub = await findSubmissionById(id);
      if (!sub) {
        res.status(404).json({ error: 'Submission not found' });
        return;
      }
      const exam = await findExamById(sub.examId);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(exam.subjectId) &&
        exam.teacherId !== actor.id
      ) {
        res.status(403).json({ error: 'Not authorized to proctor this subject' });
        return;
      }
      const nextWarnings = [
        ...(sub.proctorWarnings || []),
        {
          id: `warn-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          message: cleanMessage,
          sentAt: new Date().toISOString(),
          senderName: actor.fullName,
        },
      ];
      const updated = await upsertSubmissionRecord({
        ...sub,
        proctorWarnings: nextWarnings,
      });
      sendStudentRealtimeCommand(sub.studentId, 'warn', updated, { warningMessage: cleanMessage });
      broadcastProctorUpdate(exam, updated, 'warned');

      const student = await findUserById(sub.studentId);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'ئاگادارکردنەوەی ڕاستەوخۆی چاودێر',
        category: 'security',
        target: `${student?.fullName || sub.studentId} — ${exam.title}`,
        details: cleanMessage,
      });
      res.json({
        submission: updated,
        auditLogs: await getAuditLogs(500),
        serverTime: Date.now(),
      });
    } catch (error) {
      handleRouteError(res, 'Warn student error', error);
    }
  });

  // --- Teacher Proctoring: Bulk Actions for an Exam ---
  async function loadExamForBulkProctor(
    req: AuthRequest,
    res: express.Response
  ): Promise<{ actor: UserWithVault; exam: Exam; activeSubs: Submission[] } | null> {
    const actor = req.authUser!;
    if (actor.role !== 'teacher' && actor.role !== 'admin') {
      res.status(403).json({ error: 'Teacher or Admin role required' });
      return null;
    }
    const { examId } = req.params;
    const exam = await findExamById(examId);
    if (!exam) {
      res.status(404).json({ error: 'Exam not found' });
      return null;
    }
    if (
      actor.role === 'teacher' &&
      !(actor.assignedSubjectIds || []).includes(exam.subjectId) &&
      exam.teacherId !== actor.id
    ) {
      res.status(403).json({ error: 'Not authorized to proctor this subject' });
      return null;
    }
    const allSubs = await getAllSubmissions();
    const activeSubs = allSubs.filter(
      (s) => s.examId === exam.id && s.status === 'in_progress'
    );
    return { actor, exam, activeSubs };
  }

  app.post('/api/exams/:examId/proctor/bulk-warn', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await loadExamForBulkProctor(req, res);
      if (!ctx) return;
      const { actor, exam, activeSubs } = ctx;
      const { message } = req.body as { message?: string };
      const cleanMessage = typeof message === 'string' ? message.trim().slice(0, 240) : '';
      if (!cleanMessage) {
        res.status(400).json({ error: 'Announcement/warning message is required' });
        return;
      }
      const updatedSubmissions: Submission[] = [];
      const sentAt = new Date().toISOString();
      for (const sub of activeSubs) {
        const nextWarnings = [
          ...(sub.proctorWarnings || []),
          {
            id: `warn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            message: cleanMessage,
            sentAt,
            senderName: actor.fullName,
          },
        ];
        const updated = await upsertSubmissionRecord({
          ...sub,
          proctorWarnings: nextWarnings,
        });
        sendStudentRealtimeCommand(sub.studentId, 'warn', updated, {
          warningMessage: cleanMessage,
        });
        broadcastProctorUpdate(exam, updated, 'warned');
        updatedSubmissions.push(updated);
      }
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'ئاگادارکردنەوەی بەکۆمەڵی چاودێر',
        category: 'security',
        target: `${exam.title} (${updatedSubmissions.length})`,
        details: cleanMessage,
      });
      res.json({
        updatedCount: updatedSubmissions.length,
        submissions: updatedSubmissions,
        auditLogs: await getAuditLogs(500),
        serverTime: Date.now(),
      });
    } catch (error) {
      handleRouteError(res, 'Bulk warn error', error);
    }
  });

  app.post('/api/exams/:examId/proctor/bulk-pause', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await loadExamForBulkProctor(req, res);
      if (!ctx) return;
      const { actor, exam, activeSubs } = ctx;
      const nowIso = new Date().toISOString();
      const updatedSubmissions: Submission[] = [];
      for (const sub of activeSubs) {
        if (sub.isPaused) continue;
        const updated = await upsertSubmissionRecord({
          ...sub,
          isPaused: true,
          pausedAt: nowIso,
          lastSyncedAt: nowIso,
        });
        sendStudentRealtimeCommand(sub.studentId, 'pause', updated);
        broadcastProctorUpdate(exam, updated, 'paused');
        updatedSubmissions.push(updated);
      }
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'وەستاندنی بەکۆمەڵی تاقیکردنەوە',
        category: 'security',
        target: `${exam.title} (${updatedSubmissions.length})`,
        details: `Bulk paused ${updatedSubmissions.length} active attempts.`,
      });
      res.json({
        updatedCount: updatedSubmissions.length,
        submissions: updatedSubmissions,
        auditLogs: await getAuditLogs(500),
        serverTime: Date.now(),
      });
    } catch (error) {
      handleRouteError(res, 'Bulk pause error', error);
    }
  });

  app.post('/api/exams/:examId/proctor/bulk-resume', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await loadExamForBulkProctor(req, res);
      if (!ctx) return;
      const { actor, exam, activeSubs } = ctx;
      const nowMs = Date.now();
      const updatedSubmissions: Submission[] = [];
      for (const sub of activeSubs) {
        if (!sub.isPaused) continue;
        const pausedAtMs = sub.pausedAt ? new Date(sub.pausedAt).getTime() : nowMs;
        const pausedDeltaMs = Math.max(0, nowMs - pausedAtMs);
        const nextExpiresAt = new Date(
          new Date(sub.expiresAt).getTime() + pausedDeltaMs
        ).toISOString();
        const updated = await upsertSubmissionRecord({
          ...sub,
          isPaused: false,
          pausedAt: undefined,
          totalPausedMs: (sub.totalPausedMs || 0) + pausedDeltaMs,
          expiresAt: nextExpiresAt,
          lastSyncedAt: new Date(nowMs).toISOString(),
        });
        sendStudentRealtimeCommand(sub.studentId, 'resume', updated);
        broadcastProctorUpdate(exam, updated, 'resumed');
        updatedSubmissions.push(updated);
      }
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'دەستپێکردنەوەی بەکۆمەڵی تاقیکردنەوە',
        category: 'security',
        target: `${exam.title} (${updatedSubmissions.length})`,
        details: `Bulk resumed ${updatedSubmissions.length} paused attempts.`,
      });
      res.json({
        updatedCount: updatedSubmissions.length,
        submissions: updatedSubmissions,
        auditLogs: await getAuditLogs(500),
        serverTime: Date.now(),
      });
    } catch (error) {
      handleRouteError(res, 'Bulk resume error', error);
    }
  });

  app.post('/api/exams/:examId/proctor/bulk-extend', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = await loadExamForBulkProctor(req, res);
      if (!ctx) return;
      const { actor, exam, activeSubs } = ctx;
      const { extraMinutes, reason } = req.body as {
        extraMinutes?: number;
        reason?: string;
      };
      const minutes = Number(extraMinutes);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) {
        res.status(400).json({ error: 'Extra time must be an integer between 1 and 180 minutes' });
        return;
      }
      const nowMs = Date.now();
      const updatedSubmissions: Submission[] = [];
      for (const sub of activeSubs) {
        const baseExpiryMs = Math.max(nowMs, new Date(sub.expiresAt).getTime());
        const nextExpiresAt = new Date(baseExpiryMs + minutes * 60_000).toISOString();
        const updated = await upsertSubmissionRecord({
          ...sub,
          expiresAt: nextExpiresAt,
          lastSyncedAt: new Date(nowMs).toISOString(),
        });
        sendStudentRealtimeCommand(sub.studentId, 'extend', updated, { extraMinutes: minutes });
        broadcastProctorUpdate(exam, updated, 'extended');
        updatedSubmissions.push(updated);
      }
      const trimmedReason = typeof reason === 'string' ? reason.trim().slice(0, 120) : '';
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'درێژکردنەوەی بەکۆمەڵی کات',
        category: 'exam',
        target: `${exam.title} (${updatedSubmissions.length})`,
        details: `+${minutes} min to ${updatedSubmissions.length} active examinees${trimmedReason ? ` · ${trimmedReason}` : ''}`,
      });
      res.json({
        updatedCount: updatedSubmissions.length,
        submissions: updatedSubmissions,
        auditLogs: await getAuditLogs(500),
        serverTime: Date.now(),
      });
    } catch (error) {
      handleRouteError(res, 'Bulk extend error', error);
    }
  });

  // --- Main Admin: End-of-Year Student Promotion Across Academic Stages ---
  app.post('/api/admin/students/promote', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (!isMainAdmin(actor)) {
        res.status(403).json({ error: 'Only the Main Admin can promote students' });
        return;
      }
      const {
        studentIds,
        targetDepartmentId,
        targetStageId,
        targetSectionId,
        action,
      } = req.body as {
        studentIds?: string[];
        targetDepartmentId?: string;
        targetStageId?: string;
        targetSectionId?: string;
        action?: 'promote' | 'graduate';
      };

      if (!Array.isArray(studentIds) || studentIds.length === 0) {
        res.status(400).json({ error: 'Select at least one student to promote' });
        return;
      }
      if (action !== 'graduate' && !targetStageId) {
        res.status(400).json({ error: 'Target stage is required for promotion' });
        return;
      }

      const idSet = new Set(studentIds);
      const allUsers = await getAllUsers();
      const targets = allUsers.filter((u) => u.role === 'student' && idSet.has(u.id));
      let promotedCount = 0;

      for (const stu of targets) {
        if (action === 'graduate') {
          await updateUserFields(stu.id, {
            stageId: null,
            sectionId: null,
            status: 'suspended',
          });
        } else {
          await updateUserFields(stu.id, {
            departmentId: targetDepartmentId || stu.departmentId || null,
            stageId: targetStageId || null,
            sectionId: targetSectionId ? targetSectionId : null,
            status: 'active',
          });
        }
        promotedCount++;
      }

      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: action === 'graduate' ? 'دەرچوونی خوێندکاران' : 'بەرزکردنەوەی قۆناغی خوێندکاران',
        category: 'admin',
        target: `${promotedCount} خوێندکار`,
        details:
          action === 'graduate'
            ? `Graduated/archived ${promotedCount} students.`
            : `Promoted ${promotedCount} students to stage ${targetStageId}.`,
      });

      const [updatedUsers, logs] = await Promise.all([getAllUsers(), getAuditLogs(500)]);
      res.json({
        promotedCount,
        users: updatedUsers.map(sanitizeUser),
        auditLogs: logs,
      });
    } catch (error) {
      handleRouteError(res, 'Promote students error', error);
    }
  });

  // --- Wave 2: Grade Recheck / Appeals ---
  app.post('/api/submissions/:id/appeal', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      const { id } = req.params;
      const { message } = req.body as { message?: string };
      const cleanMessage = typeof message === 'string' ? message.trim().slice(0, 600) : '';
      if (!cleanMessage) {
        res.status(400).json({ error: 'Appeal explanation is required' });
        return;
      }
      const sub = await findSubmissionById(id);
      if (!sub) {
        res.status(404).json({ error: 'Submission not found' });
        return;
      }
      if (sub.studentId !== actor.id) {
        res.status(403).json({ error: 'You can only appeal your own submission' });
        return;
      }
      const exam = await findExamById(sub.examId);
      if (!exam || !exam.resultsReleased || sub.status === 'in_progress') {
        res.status(400).json({ error: 'Appeals are only allowed on released submissions' });
        return;
      }

      const updated = await upsertSubmissionRecord({
        ...sub,
        appeal: {
          id: `apl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          studentMessage: cleanMessage,
          submittedAt: new Date().toISOString(),
          status: 'pending',
        },
      });
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'داواکاری پێداچوونەوەی نمرە',
        category: 'grading',
        target: exam.title,
        details: cleanMessage.slice(0, 120),
      });
      res.json({ submission: updated });
    } catch (error) {
      handleRouteError(res, 'Submit appeal error', error);
    }
  });

  app.patch('/api/submissions/:id/appeal', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { id } = req.params;
      const { decision, teacherReply, adjustedTotalScore } = req.body as {
        decision?: 'approved' | 'rejected';
        teacherReply?: string;
        adjustedTotalScore?: number;
      };
      if (decision !== 'approved' && decision !== 'rejected') {
        res.status(400).json({ error: 'Decision must be approved or rejected' });
        return;
      }
      const sub = await findSubmissionById(id);
      if (!sub || !sub.appeal) {
        res.status(404).json({ error: 'Submission appeal not found' });
        return;
      }
      const [exam, allQuestions] = await Promise.all([
        findExamById(sub.examId),
        getAllQuestions(),
      ]);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(exam.subjectId) &&
        exam.teacherId !== actor.id
      ) {
        res.status(403).json({ error: 'Not authorized for this subject' });
        return;
      }

      const nextScore =
        decision === 'approved' &&
        adjustedTotalScore !== undefined &&
        Number.isFinite(Number(adjustedTotalScore))
          ? Math.max(
              0,
              sub.maxPossibleScore > 0
                ? Math.min(sub.maxPossibleScore, Number(adjustedTotalScore))
                : Number(adjustedTotalScore)
            )
          : undefined;

      const updatedBase: Submission = {
        ...sub,
        appeal: {
          ...sub.appeal,
          status: decision,
          teacherReply: typeof teacherReply === 'string' ? teacherReply.trim().slice(0, 500) : '',
          adjustedTotalScore: nextScore,
          resolvedBy: actor.fullName,
          resolvedAt: new Date().toISOString(),
        },
      };
      const finalized = finalizeSubmissionScores(updatedBase, exam, allQuestions);
      await upsertSubmissionRecord(finalized);
      const student = await findUserById(sub.studentId);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: decision === 'approved' ? 'پەسەندکردنی پێداچوونەوەی نمرە' : 'ڕەتکردنەوەی پێداچوونەوە',
        category: 'grading',
        target: `${student?.fullName || sub.studentId} — ${exam.title}`,
        details: `Decision=${decision}${nextScore !== undefined ? ` · NewScore=${finalized.totalScore}` : ''}`,
      });
      res.json({ submission: finalized, auditLogs: await getAuditLogs(500) });
    } catch (error) {
      handleRouteError(res, 'Resolve appeal error', error);
    }
  });

  // --- Wave 2: Section Attendance Tracker ---
  app.post('/api/attendance', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { subjectId, stageId, sectionId, date, entries } = req.body as {
        subjectId?: string;
        stageId?: string;
        sectionId?: string;
        date?: string;
        entries?: { studentId: string; status: AttendanceStatus; note?: string }[];
      };
      if (!subjectId || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Array.isArray(entries)) {
        res.status(400).json({ error: 'Valid subjectId, YYYY-MM-DD date, and entries are required' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        !(actor.assignedSubjectIds || []).includes(subjectId)
      ) {
        res.status(403).json({ error: 'You are not assigned to this subject' });
        return;
      }
      const allowedStatuses = new Set<AttendanceStatus>(['present', 'late', 'excused', 'absent']);
      const nowIso = new Date().toISOString();
      const batch: AttendanceRecord[] = entries
        .filter((e) => e.studentId && allowedStatuses.has(e.status))
        .map((e) => ({
          id: `att-${subjectId}-${e.studentId}-${date}`,
          subjectId,
          stageId: stageId || undefined,
          sectionId: sectionId || undefined,
          studentId: e.studentId,
          date,
          status: e.status,
          note: typeof e.note === 'string' ? e.note.trim().slice(0, 160) : undefined,
          recordedBy: actor.id,
          updatedAt: nowIso,
        }));

      await saveAttendanceBatchRecord(batch);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'تۆمارکردنی ئامادەبوون',
        category: 'admin',
        target: `${subjectId} · ${date}`,
        details: `Recorded attendance for ${batch.length} students`,
      });
      const scoped = await buildScopedBootstrap(actor);
      res.json({ attendanceRecords: scoped.attendanceRecords, auditLogs: scoped.auditLogs });
    } catch (error) {
      handleRouteError(res, 'Save attendance error', error);
    }
  });

  // --- Wave 2: Class Announcements ---
  app.post('/api/announcements', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { title, body, departmentId, stageId, sectionId, subjectId, pinned } = req.body as {
        title?: string;
        body?: string;
        departmentId?: string;
        stageId?: string;
        sectionId?: string;
        subjectId?: string;
        pinned?: boolean;
      };
      if (!title?.trim() || !body?.trim()) {
        res.status(400).json({ error: 'Announcement title and body are required' });
        return;
      }
      if (
        actor.role === 'teacher' &&
        subjectId &&
        !(actor.assignedSubjectIds || []).includes(subjectId)
      ) {
        res.status(403).json({ error: 'Not authorized for this subject' });
        return;
      }

      const item: Announcement = {
        id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        title: title.trim().slice(0, 140),
        body: body.trim().slice(0, 1500),
        authorId: actor.id,
        authorName: actor.fullName,
        authorRole: actor.role,
        departmentId: departmentId || actor.departmentId || undefined,
        stageId: stageId || undefined,
        sectionId: sectionId || undefined,
        subjectId: subjectId || undefined,
        pinned: Boolean(pinned),
        createdAt: new Date().toISOString(),
      };
      await createAnnouncementRecord(item);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'بڵاوکردنەوەی ئاگادارکردنەوە',
        category: 'admin',
        target: item.title,
        details: `Scope: dept=${item.departmentId || 'All'} stage=${item.stageId || 'All'}`,
      });
      const scoped = await buildScopedBootstrap(actor);
      res.json({ announcement: item, announcements: scoped.announcements, auditLogs: scoped.auditLogs });
    } catch (error) {
      handleRouteError(res, 'Create announcement error', error);
    }
  });

  app.delete('/api/announcements/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { id } = req.params;
      const snapshot = await loadFullSystemSnapshot();
      const target = snapshot.announcements.find((a) => a.id === id);
      if (!target) {
        res.status(404).json({ error: 'Announcement not found' });
        return;
      }
      if (actor.role === 'teacher' && target.authorId !== actor.id) {
        res.status(403).json({ error: 'You can only delete announcements you posted' });
        return;
      }
      await deleteAnnouncementRecord(id);
      const scoped = await buildScopedBootstrap(actor);
      res.json({ announcements: scoped.announcements, auditLogs: scoped.auditLogs });
    } catch (error) {
      handleRouteError(res, 'Delete announcement error', error);
    }
  });

  // --- Wave 2: Student Untimed Self-Practice Mode ---
  app.post('/api/student/practice/start', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      const { subjectId, tag, count } = req.body as {
        subjectId?: string;
        tag?: string;
        count?: number;
      };
      const limitCount = Math.min(25, Math.max(1, Number(count) || 10));
      const [allExams, allQuestions] = await Promise.all([getAllExams(), getAllQuestions()]);

      // Practice only pulls from released assessments eligible for the student (never unreleased exam keys!)
      const releasedSubjectQuestions = new Set<string>();
      for (const ex of allExams) {
        if (!ex.resultsReleased) continue;
        if (actor.role === 'student' && !doesExamTargetStudent(ex, actor)) continue;
        if (ex.questionIds && ex.questionIds.length > 0) {
          for (const qId of ex.questionIds) releasedSubjectQuestions.add(qId);
        } else {
          for (const q of allQuestions) {
            if (q.subjectId === ex.subjectId) releasedSubjectQuestions.add(q.id);
          }
        }
      }

      const pool = allQuestions.filter((q) => {
        if (actor.role === 'student' && !releasedSubjectQuestions.has(q.id)) return false;
        if (q.type === 'short_answer' || q.type === 'long_essay') return false;
        if (subjectId && q.subjectId !== subjectId) return false;
        if (tag && !(q.tags || []).some((t) => t.toLowerCase() === tag.trim().toLowerCase())) {
          return false;
        }
        return true;
      });

      const picked = shuffleArray(pool)
        .slice(0, limitCount)
        .map((q) => sanitizeQuestionForStudent(q, false));

      res.json({ questions: picked, totalAvailable: pool.length });
    } catch (error) {
      handleRouteError(res, 'Practice start error', error);
    }
  });

  app.post('/api/student/practice/check', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      const { questionId, answer } = req.body as {
        questionId?: string;
        answer?: StudentAnswer;
      };
      if (!questionId) {
        res.status(400).json({ error: 'questionId is required' });
        return;
      }
      const [q, allExams] = await Promise.all([findQuestionById(questionId), getAllExams()]);
      if (!q) {
        res.status(404).json({ error: 'Question not found' });
        return;
      }
      if (actor.role === 'student') {
        const isInReleasedExam = allExams.some(
          (ex) =>
            ex.resultsReleased &&
            doesExamTargetStudent(ex, actor) &&
            (ex.questionIds.includes(q.id) || (ex.questionIds.length === 0 && ex.subjectId === q.subjectId))
        );
        if (!isInReleasedExam) {
          res.status(403).json({ error: 'Question is not released for practice yet' });
          return;
        }
      }
      const result = evaluateAutoQuestion(q, answer, 0);
      res.json({
        isCorrect: result.isCorrect,
        earned: result.earned,
        maxPoints: q.points,
        explanation: q.explanation,
        correctOptionIds: q.correctOptionIds,
        correctBoolean: q.correctBoolean,
        acceptedAnswers: q.acceptedAnswers,
      });
    } catch (error) {
      handleRouteError(res, 'Practice check error', error);
    }
  });

  // --- Wave 2: Main Admin Institution Settings (Branding, Grading Scale & Weights) ---
  app.patch('/api/admin/institution-settings', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (!isMainAdmin(actor)) {
        res.status(403).json({ error: 'Only the Main Admin can update institution settings' });
        return;
      }
      const body = req.body as Partial<InstitutionSettings>;
      if (body.institutionLogoUrl) {
        const logo = body.institutionLogoUrl.trim();
        const isSafeLogo =
          /^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,/i.test(logo) ||
          /^https?:\/\//i.test(logo);
        if (!isSafeLogo || logo.length > 600_000) {
          res.status(400).json({ error: 'Logo must be a valid image URL or base64 image under 500KB' });
          return;
        }
      }

      const updated = await updateInstitutionSettingsRecord(body);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'نوێکردنەوەی ڕێکخستنی دامەزراوە و نمرە',
        category: 'admin',
        target: updated.institutionName || 'Institution Settings',
        details: `Weights=${updated.defaultWeights.exam}/${updated.defaultWeights.quiz}/${updated.defaultWeights.assignment}/${updated.defaultWeights.attendance}`,
      });
      res.json({ institutionSettings: updated, auditLogs: await getAuditLogs(500) });
    } catch (error) {
      handleRouteError(res, 'Update institution settings error', error);
    }
  });

  // --- Teacher AI Assistant: Draft Questions & Rubric Grading Suggestions ---
  app.post('/api/ai/generate-questions', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { subjectId, topic, questionType, difficulty, count, language, includePassage } =
        req.body as {
          subjectId?: string;
          topic?: string;
          questionType?: QuestionType;
          difficulty?: DifficultyLevel;
          count?: number;
          language?: string;
          includePassage?: boolean;
        };
      if (!topic?.trim() || !questionType) {
        res.status(400).json({ error: 'Topic and question type are required' });
        return;
      }
      const academic = await getAcademicStructure();
      const subject = academic.subjects.find((s) => s.id === subjectId);
      const drafts = await generateDraftQuestionsWithAI({
        subjectName: subject?.name || 'General Subject',
        topic: topic.trim(),
        questionType,
        difficulty: difficulty || 'medium',
        count: Number(count) || 3,
        language: language || 'ckb',
        includePassage: Boolean(includePassage),
      });
      res.json({ drafts });
    } catch (error) {
      handleRouteError(res, 'AI generate questions error', error);
    }
  });

  app.post('/api/ai/suggest-grading', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { questionStem, maxPoints, rubric, referenceNotes, studentAnswer, language } =
        req.body as {
          questionStem?: string;
          maxPoints?: number;
          rubric?: RubricCriterion[];
          referenceNotes?: string;
          studentAnswer?: string;
          language?: string;
        };
      if (!questionStem?.trim()) {
        res.status(400).json({ error: 'questionStem is required' });
        return;
      }
      const suggestion = await suggestManualGradingWithAI({
        questionStem: questionStem.trim(),
        maxPoints: Number(maxPoints) > 0 ? Number(maxPoints) : 10,
        rubric,
        referenceNotes,
        studentAnswer: studentAnswer || '',
        language: language || 'ckb',
      });
      res.json({ suggestion });
    } catch (error) {
      handleRouteError(res, 'AI suggest grading error', error);
    }
  });

  app.post('/api/ai/explain-mistake', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { subjectName, questionStem, studentAnswer, correctAnswer, existingExplanation, language } =
        req.body as {
          subjectName?: string;
          questionStem?: string;
          studentAnswer?: string;
          correctAnswer?: string;
          existingExplanation?: string;
          language?: string;
        };
      if (!questionStem?.trim()) {
        res.status(400).json({ error: 'questionStem is required' });
        return;
      }
      const explanation = await explainMistakeWithAI({
        subjectName: subjectName || 'General Subject',
        questionStem: questionStem.trim(),
        studentAnswer: studentAnswer || '',
        correctAnswer: correctAnswer || '',
        existingExplanation,
        language: language || 'ckb',
      });
      res.json({ explanation });
    } catch (error) {
      handleRouteError(res, 'AI explain mistake error', error);
    }
  });

  app.post('/api/ai/generate-blueprint', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { subjectId, goalAndTopics, totalMarks, questionCount, language } = req.body as {
        subjectId?: string;
        goalAndTopics?: string;
        totalMarks?: number;
        questionCount?: number;
        language?: string;
      };
      if (!goalAndTopics?.trim()) {
        res.status(400).json({ error: 'goalAndTopics is required' });
        return;
      }
      const academic = await getAcademicStructure();
      const subject = academic.subjects.find((s) => s.id === subjectId);
      const blueprint = await generateExamBlueprintWithAI({
        subjectName: subject?.name || 'General Subject',
        goalAndTopics: goalAndTopics.trim(),
        totalMarks: Number(totalMarks) || 40,
        questionCount: Number(questionCount) || 6,
        language: language || 'ckb',
      });
      res.json({ blueprint });
    } catch (error) {
      handleRouteError(res, 'AI generate blueprint error', error);
    }
  });

  app.post('/api/ai/study-plan', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { weakTopics, mistakeSnippets, daysAvailable, language } = req.body as {
        weakTopics?: { topic: string; subjectName: string; missCount: number }[];
        mistakeSnippets?: string[];
        daysAvailable?: number;
        language?: string;
      };
      const studyPlan = await generateStudyPlanWithAI({
        weakTopics: Array.isArray(weakTopics) ? weakTopics : [],
        mistakeSnippets: Array.isArray(mistakeSnippets) ? mistakeSnippets : [],
        daysAvailable: Number(daysAvailable) || 5,
        language: language || 'ckb',
      });
      res.json({ studyPlan });
    } catch (error) {
      handleRouteError(res, 'AI study plan error', error);
    }
  });

  app.post('/api/ai/generate-distractors', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const { subjectId, questionStem, correctOption, existingOptions, count, language } =
        req.body as {
          subjectId?: string;
          questionStem?: string;
          correctOption?: string;
          existingOptions?: string[];
          count?: number;
          language?: string;
        };
      if (!questionStem?.trim() || !correctOption?.trim()) {
        res.status(400).json({ error: 'Question stem and correct option are required' });
        return;
      }
      const academic = await getAcademicStructure();
      const subject = academic.subjects.find((s) => s.id === subjectId);
      const distractors = await generateMcqDistractorsWithAI({
        subjectName: subject?.name || 'General Subject',
        questionStem: questionStem.trim(),
        correctOption: correctOption.trim(),
        existingOptions: Array.isArray(existingOptions) ? existingOptions : undefined,
        count: Number(count) || 3,
        language: language || 'ckb',
      });
      res.json({ distractors });
    } catch (error) {
      handleRouteError(res, 'AI generate distractors error', error);
    }
  });

  app.post('/api/ai/translate-question', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'teacher' && actor.role !== 'admin') {
        res.status(403).json({ error: 'Teacher or Admin role required' });
        return;
      }
      const {
        stem,
        passageTitle,
        passage,
        options,
        acceptedAnswers,
        matchingPairs,
        explanation,
        targetLanguage,
      } = req.body as {
        stem?: string;
        passageTitle?: string;
        passage?: string;
        options?: { id: string; text: string }[];
        acceptedAnswers?: string[];
        matchingPairs?: { id: string; left: string; right: string }[];
        explanation?: string;
        targetLanguage?: 'ckb' | 'kmr' | 'ar' | 'en';
      };
      if (!stem?.trim()) {
        res.status(400).json({ error: 'Question stem is required' });
        return;
      }
      const safeLang: 'ckb' | 'kmr' | 'ar' | 'en' =
        targetLanguage === 'ckb' ||
        targetLanguage === 'kmr' ||
        targetLanguage === 'ar' ||
        targetLanguage === 'en'
          ? targetLanguage
          : 'en';
      const translated = await translateQuestionWithAI({
        stem: stem.trim(),
        passageTitle,
        passage,
        options,
        acceptedAnswers,
        matchingPairs,
        explanation,
        targetLanguage: safeLang,
      });
      res.json({ translated });
    } catch (error) {
      handleRouteError(res, 'AI translate question error', error);
    }
  });

  // --- Official QR Certificate & Transcript Verification ---
  app.get('/api/verify/:submissionId', async (req, res) => {
    try {
      const { submissionId } = req.params;
      const code = String(req.query['code'] || '').trim().toUpperCase();
      const sub = await findSubmissionById(submissionId);
      if (!sub || sub.status === 'in_progress') {
        res.status(404).json({ valid: false, error: 'Record not found or incomplete' });
        return;
      }
      const expectedCode =
        sub.verificationCode ||
        computeSubmissionVerificationCode(sub.id, sub.studentId, sub.totalScore);
      if (code && code !== expectedCode) {
        res.status(403).json({ valid: false, error: 'Verification code mismatch' });
        return;
      }
      const [exam, student, academic, snapshot] = await Promise.all([
        findExamById(sub.examId),
        findUserById(sub.studentId),
        getAcademicStructure(),
        loadFullSystemSnapshot(),
      ]);
      const subject = exam ? academic.subjects.find((s) => s.id === exam.subjectId) : undefined;
      res.json({
        valid: true,
        verificationCode: expectedCode,
        institutionName: snapshot.institutionSettings?.institutionName || 'ZanstExam',
        studentName: student?.fullName || sub.studentId,
        studentCode: student?.studentCode,
        examTitle: exam?.title || sub.examId,
        subjectName: subject?.name,
        totalScore: sub.totalScore,
        maxPossibleScore: sub.maxPossibleScore,
        percentage: sub.percentage,
        passed: sub.passed,
        submittedAt: sub.submittedAt || sub.lastSyncedAt,
      });
    } catch (error) {
      handleRouteError(res, 'Verify credential error', error);
    }
  });

  // --- Main Admin Only: Full JSON Database Backup & Restore ---
  app.get('/api/admin/backup', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (!isMainAdmin(actor)) {
        res.status(403).json({ error: 'Only the Main Admin can export system backups' });
        return;
      }
      const snapshot = await loadFullSystemSnapshot();
      const backupPayload = {
        format: 'zanstexam-backup-v1',
        exportedAt: new Date().toISOString(),
        exportedBy: actor.username,
        data: {
          ...snapshot,
          users: snapshot.users.map(sanitizeUser),
        },
      };
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'هەناردەکردنی باکئەپی سیستەم',
        category: 'admin',
        target: 'JSON Snapshot',
        details: `Exported ${snapshot.departments.length} depts, ${snapshot.users.length} users, ${snapshot.questions.length} questions, ${snapshot.exams.length} exams`,
      });
      res.json(backupPayload);
    } catch (error) {
      handleRouteError(res, 'Backup export error', error);
    }
  });

  app.post('/api/admin/restore', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (!isMainAdmin(actor)) {
        res.status(403).json({ error: 'Only the Main Admin can restore backups' });
        return;
      }
      const body = req.body as { data?: Partial<SystemDatabase> } & Partial<SystemDatabase>;
      const payload = (body.data && typeof body.data === 'object' ? body.data : body) as Partial<SystemDatabase>;
      if (
        !Array.isArray(payload.departments) &&
        !Array.isArray(payload.questions) &&
        !Array.isArray(payload.exams)
      ) {
        res.status(400).json({ error: 'Invalid backup JSON payload' });
        return;
      }

      await restoreFullSystemSnapshot(payload);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'گەڕاندنەوەی باکئەپی سیستەم',
        category: 'admin',
        target: 'JSON Snapshot Restore',
        details: `Restored ${payload.departments?.length || 0} depts, ${payload.questions?.length || 0} questions, ${payload.exams?.length || 0} exams`,
      });
      const scoped = await buildScopedBootstrap(actor);
      res.json({ ...scoped, serverTime: Date.now() });
    } catch (error) {
      handleRouteError(res, 'Backup restore error', error);
    }
  });

  // --- Vite / Static Serving ---
  if (process.env['NODE_ENV'] !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', async (request, socket, head) => {
    try {
      const parsedUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
      if (parsedUrl.pathname !== '/ws/proctoring') {
        return;
      }
      const token = parsedUrl.searchParams.get('token') || '';
      const authUser = await authenticateBearerToken(token);
      if (!authUser) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        const client: ProctorSocketClient = {
          ws,
          userId: authUser.id,
          role: authUser.role,
          assignedSubjectIds: authUser.assignedSubjectIds || [],
          departmentId: authUser.departmentId,
        };
        proctorClients.add(client);
        ws.send(
          JSON.stringify({
            type: 'ws:connected',
            userId: authUser.id,
            role: authUser.role,
            serverTime: Date.now(),
          })
        );
        ws.on('message', (raw) => {
          try {
            const msg = JSON.parse(String(raw)) as { type?: string };
            if (msg.type === 'ping') {
              ws.send(JSON.stringify({ type: 'pong', serverTime: Date.now() }));
            }
          } catch {
            // ignore malformed ws frames
          }
        });
        ws.on('close', () => {
          proctorClients.delete(client);
        });
        ws.on('error', () => {
          proctorClients.delete(client);
        });
      });
    } catch {
      socket.destroy();
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    const hasGemini = Boolean(process.env['GEMINI_API_KEY']?.trim());
    const hasSupabase = Boolean(
      process.env['SUPABASE_URL']?.trim() &&
        (process.env['SUPABASE_SERVICE_ROLE_KEY']?.trim() || process.env['SUPABASE_ANON_KEY']?.trim())
    );
    const hasDatabaseUrl = Boolean(process.env['DATABASE_URL']?.trim());
    console.log(
      `[ZanstExam] Ready on http://0.0.0.0:${PORT} | env=${process.env['NODE_ENV'] || 'development'} | ` +
        `storage=${hasSupabase ? 'supabase' : hasDatabaseUrl ? 'postgres' : 'memory'} | ` +
        `gemini=${hasGemini ? 'configured' : 'missing'}`
    );
    if (!hasGemini) {
      console.warn('[ZanstExam] GEMINI_API_KEY is not set; AI assistant endpoints will return an error until configured.');
    }
  });
}

startServer();
