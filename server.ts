import 'dotenv/config';
import express from 'express';
import path from 'path';
import {
  activateAcademicYearRecord,
  appendAuditRecord,
  createAcademicYearRecord,
  createDepartmentRecord,
  createExamRecord,
  createQuestionRecord,
  createSubjectRecord,
  deleteQuestionRecord,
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
  updateExamRelease,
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
  finalizeSubmissionScores,
  selectQuestionsForAttempt,
} from './src/lib/gradingEngine.ts';
import {
  requireAuth,
  requireFirebaseToken,
  type AuthRequest,
} from './src/middleware/auth.ts';
import type {
  AcademicYear,
  Department,
  Exam,
  GeneratedCredential,
  Question,
  Subject,
  Submission,
  User,
} from './src/types/schema.ts';

const PORT = Number(process.env['PORT'] || 3000);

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

async function enforceServerExpirations(): Promise<void> {
  const [allSubmissions, allExams, allQuestions] = await Promise.all([
    getAllSubmissions(),
    getAllExams(),
    getAllQuestions(),
  ]);
  const nowMs = Date.now();
  for (const sub of allSubmissions) {
    if (sub.status === 'in_progress' && nowMs >= new Date(sub.expiresAt).getTime()) {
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
        await upsertSubmissionRecord(finalized);
      }
    }
  }
}

async function buildScopedBootstrap(user: UserWithVault) {
  const snapshot = await loadFullSystemSnapshot();

  if (isMainAdmin(user)) {
    return {
      academicYears: snapshot.academicYears,
      departments: snapshot.departments,
      subjects: snapshot.subjects,
      users: snapshot.users.map(sanitizeUser),
      passwordVault: await getVaultSnapshotFromUsers(snapshot.users),
      questions: snapshot.questions,
      exams: snapshot.exams,
      submissions: snapshot.submissions,
      auditLogs: snapshot.auditLogs,
    };
  }

  if (user.role === 'admin') {
    return {
      academicYears: snapshot.academicYears,
      departments: snapshot.departments,
      subjects: snapshot.subjects,
      users: [sanitizeUser(user)],
      passwordVault: {},
      questions: [],
      exams: [],
      submissions: [],
      auditLogs: snapshot.auditLogs,
    };
  }

  if (user.role === 'teacher') {
    const assigned = new Set(user.assignedSubjectIds || []);
    const mySubjects = snapshot.subjects.filter((s) => assigned.has(s.id));
    const myQuestions = snapshot.questions.filter((q) => assigned.has(q.subjectId));
    const myExams = snapshot.exams.filter(
      (e) => assigned.has(e.subjectId) || e.teacherId === user.id
    );
    const myExamIds = new Set(myExams.map((e) => e.id));
    const mySubmissions = snapshot.submissions.filter((s) => myExamIds.has(s.examId));
    const submitterIds = new Set(mySubmissions.map((s) => s.studentId));
    const visibleUsers = snapshot.users
      .filter((u) => u.id === user.id || (u.role === 'student' && submitterIds.has(u.id)))
      .map(sanitizeUser);

    return {
      academicYears: snapshot.academicYears,
      departments: snapshot.departments,
      subjects: mySubjects,
      users: visibleUsers,
      passwordVault: {},
      questions: myQuestions,
      exams: myExams,
      submissions: mySubmissions,
      auditLogs: [],
    };
  }

  const mySubmissions = snapshot.submissions.filter((s) => s.studentId === user.id);
  const myExams = snapshot.exams.filter(
    (e) =>
      e.status === 'published' &&
      (!user.departmentId || !e.departmentId || e.departmentId === user.departmentId)
  );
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

  return {
    academicYears: snapshot.academicYears,
    departments: snapshot.departments,
    subjects: snapshot.subjects,
    users: [sanitizeUser(user)],
    passwordVault: {},
    questions: scopedQuestions,
    exams: myExams,
    submissions: mySubmissions,
    auditLogs: [],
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
    res.json({ ok: true, serverTime: Date.now() });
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

  // Google Sign-In Verification & Atomic User Link (Firebase Auth)
  app.post('/api/auth/google', requireFirebaseToken, async (req: AuthRequest, res) => {
    try {
      const decoded = req.user!;
      const uid = decoded.uid;
      const email = (decoded.email ?? '').trim().toLowerCase();
      if (!email) {
        res.status(400).json({ error: 'Google account email is required' });
        return;
      }

      let appUser = await findUserByFirebaseIdentity(uid, email);
      let generatedCredentials: GeneratedCredential[] | undefined;

      if (!appUser) {
        const configured = await hasConfiguredAdmin();
        if (!configured) {
          const allUsers = await getAllUsers();
          const adminStub = allUsers.find((u) => u.role === 'admin');
          const used = new Set(allUsers.map((u) => u.username.toLowerCase()));
          const cleanUsername =
            adminStub && isValidEnglishUsername(adminStub.username)
              ? adminStub.username
              : generateEnglishUsername('admin', used);
          const autoPass = generateEnglishPassword(10);
          const saved = await upsertUserRecord({
            id: adminStub?.id || 'usr-admin-1',
            uid,
            fullName: decoded.name || adminStub?.fullName || 'ئەدمینی سەرەکی',
            username: cleanUsername,
            email,
            role: 'admin',
            isMainAdmin: true,
            status: 'active',
            passwordHash: hashPassword(autoPass),
            plainPassword: autoPass,
            createdAt: adminStub?.createdAt || new Date().toISOString(),
          });
          appUser = saved;
          generatedCredentials = [
            {
              fullName: saved.fullName,
              role: saved.role,
              username: saved.username,
              password: autoPass,
              email: saved.email,
            },
          ];
        } else {
          res.status(403).json({
            error:
              'This Google email is not registered yet. Ask the Main Admin to add your email, or sign in with your username and password.',
          });
          return;
        }
      }

      if (appUser.status !== 'active') {
        res.status(403).json({ error: 'Account is suspended' });
        return;
      }

      await appendAuditRecord({
        actorId: appUser.id,
        actorName: appUser.fullName,
        actorRole: appUser.role,
        action: 'چوونەژوورەوە بە Google',
        category: 'auth',
        target: appUser.email,
        details: `Authenticated via Firebase Google Auth (${appUser.role})`,
      });

      res.json({
        user: sanitizeUser(appUser),
        generatedCredentials,
      });
    } catch (error) {
      handleRouteError(res, 'Google auth sync error', error);
    }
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
      const { name, code, headName } = req.body as Partial<Department>;
      if (!name?.trim() || !code?.trim()) {
        res.status(400).json({ error: 'Department name and code are required' });
        return;
      }
      const dept: Department = {
        id: `dept-${Date.now()}`,
        name: name.trim(),
        code: code.trim().toUpperCase(),
        headName: headName?.trim() || '—',
      };
      const allDepts = await createDepartmentRecord(dept);
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'زیادکردنی بەش',
        category: 'admin',
        target: dept.name,
        details: `Department ${dept.code} added.`,
      });
      const logs = await getAuditLogs(500);
      res.json({ department: dept, departments: allDepts, auditLogs: logs });
    } catch (error) {
      handleRouteError(res, 'Create department error', error);
    }
  });

  app.post('/api/admin/subjects', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = req.authUser!;
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Admin access required' });
        return;
      }
      const { name, code, departmentId, academicYearId } = req.body as Partial<Subject>;
      if (!name?.trim() || !code?.trim() || !departmentId) {
        res.status(400).json({ error: 'Subject name, code, and department are required' });
        return;
      }
      const academic = await getAcademicStructure();
      const resolvedYearId =
        academicYearId ||
        academic.academicYears.find((y) => y.isActive)?.id ||
        academic.academicYears[0]?.id ||
        '';
      const subject: Subject = {
        id: `sub-${Date.now()}`,
        name: name.trim(),
        code: code.trim().toUpperCase(),
        departmentId,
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
      res.json({ subject, subjects: allSubjects, auditLogs: logs });
    } catch (error) {
      handleRouteError(res, 'Create subject error', error);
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
        academicYearId,
        studentCode,
        assignedSubjectIds,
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

      const newUser = await upsertUserRecord({
        id: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        fullName: fullName.trim(),
        username: cleanUsername,
        email: email.trim().toLowerCase(),
        role,
        isMainAdmin: false,
        departmentId,
        academicYearId,
        assignedSubjectIds: role === 'teacher' ? assignedSubjectIds || [] : undefined,
        studentCode: role === 'student' ? studentCode?.trim() || undefined : undefined,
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
      const { assignedSubjectIds } = req.body as { assignedSubjectIds: string[] };
      const user = await findUserById(id);
      if (!user || user.role !== 'teacher') {
        res.status(404).json({ error: 'Teacher not found' });
        return;
      }
      const cleanIds = Array.isArray(assignedSubjectIds) ? assignedSubjectIds : [];
      await updateUserFields(id, { assignedSubjectIds: cleanIds });
      await appendAuditRecord({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: 'admin',
        action: 'دیاریکردنی وانەکانی مامۆستا',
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
          assignedSubjectIds?: string[];
        }[];
      };
      if (!Array.isArray(rows) || rows.length === 0) {
        res.status(400).json({ error: 'No valid CSV rows provided' });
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
          departmentId: defaultDept,
          academicYearId: activeYear,
          assignedSubjectIds: role === 'teacher' ? r.assignedSubjectIds || [] : undefined,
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
        action: 'هاوردەکردنی بەکۆمەڵ (CSV)',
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

      const question: Question = {
        id: `q-${Date.now()}`,
        subjectId: body.subjectId,
        authorId: actor.id,
        type: body.type,
        difficulty: body.difficulty || 'medium',
        points: Number(body.points) > 0 ? Number(body.points) : 2,
        stem: body.stem.trim(),
        imageUrl: body.imageUrl?.trim() || undefined,
        options: body.options,
        correctOptionIds: body.correctOptionIds,
        correctBoolean: body.correctBoolean,
        acceptedAnswers: body.acceptedAnswers,
        matchingPairs: body.matchingPairs,
        rubric: body.rubric,
        explanation: body.explanation?.trim() || undefined,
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
      const exam: Exam = {
        id: `exam-${Date.now()}`,
        title: body.title.trim(),
        description: body.description?.trim() || '',
        assessmentType: body.assessmentType || 'exam',
        subjectId: body.subjectId,
        departmentId: body.departmentId || subject?.departmentId || academic.departments[0]?.id || '',
        academicYearId:
          body.academicYearId || subject?.academicYearId || academic.academicYears[0]?.id || '',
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
        resultsReleased: Boolean(body.resultsReleased),
        status: body.status || 'published',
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
        details: `${exam.durationMinutes} min · Deadline ${exam.availableUntil}`,
      });
      const scoped = await buildScopedBootstrap(actor);
      res.json({ exam, exams: scoped.exams, auditLogs: scoped.auditLogs });
    } catch (error) {
      handleRouteError(res, 'Create exam error', error);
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
      const { examId } = req.body as { examId: string };
      const [exam, allSubmissions, allQuestions] = await Promise.all([
        findExamById(examId),
        getAllSubmissions(),
        getAllQuestions(),
      ]);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found' });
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

      const expiresAtMs = Math.min(nowMs + exam.durationMinutes * 60_000, untilMs);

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
      };

      await upsertSubmissionRecord(submission);
      await appendAuditRecord({
        actorId: student.id,
        actorName: student.fullName,
        actorRole: student.role,
        action: 'دەستپێکردنی تاقیکردنەوە',
        category: 'exam',
        target: exam.title,
        details: `Attempt #${submission.attemptNumber} started`,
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
      if (answers) sub.answers = { ...sub.answers, ...answers };
      if (Array.isArray(flaggedQuestionIds)) sub.flaggedQuestionIds = flaggedQuestionIds;
      if (Array.isArray(violations) && violations.length > 0) {
        const existingIds = new Set(sub.violations.map((v) => v.id));
        for (const v of violations) {
          if (!existingIds.has(v.id)) {
            sub.violations.push(v);
            existingIds.add(v.id);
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

      const isTimeExpired = nowMs >= new Date(sub.expiresAt).getTime();
      const isMaxViolations = sub.violations.length >= exam.maxViolations;

      if (isTimeExpired || isMaxViolations) {
        const allQuestions = await getAllQuestions();
        const finalized = finalizeSubmissionScores(
          {
            ...sub,
            submittedAt: new Date(nowMs).toISOString(),
            autoSubmittedReason: isMaxViolations ? 'max_violations' : 'time_expired',
          },
          exam,
          allQuestions
        );
        await upsertSubmissionRecord(finalized);
        res.json({ submission: finalized, serverTime: Date.now() });
        return;
      }

      await upsertSubmissionRecord(sub);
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
          submittedAt: nowIso,
          lastSyncedAt: nowIso,
          autoSubmittedReason: reason || 'manual',
        },
        exam,
        allQuestions
      );
      await upsertSubmissionRecord(finalized);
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ZanstExam server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
