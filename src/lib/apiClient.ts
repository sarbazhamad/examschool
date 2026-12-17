import {
  AcademicYear,
  AuditLog,
  Department,
  Exam,
  GeneratedCredential,
  Question,
  Subject,
  Submission,
  SystemDatabase,
  User,
  UserRole,
} from '../types/schema';

import { auth } from './firebase';

export interface BootstrapResponse extends SystemDatabase {
  currentUser: User;
  passwordVault: Record<string, string>;
  serverTime: number;
}

export interface AuthStatusResponse {
  needsSetup: boolean;
}

// Held strictly in JS memory (never stored in localStorage/sessionStorage)
let authToken: string | null = null;
let useFirebaseToken = false;

export function setAuthToken(token: string | null): void {
  authToken = token;
  if (token) useFirebaseToken = false;
}

export function setFirebaseAuthMode(enabled: boolean): void {
  useFirebaseToken = enabled;
  if (enabled) authToken = null;
}

export function getAuthToken(): string | null {
  return authToken;
}

async function resolveBearerToken(): Promise<string | null> {
  if (useFirebaseToken) {
    await auth.authStateReady();
    if (auth.currentUser) {
      return auth.currentUser.getIdToken();
    }
  }
  return authToken;
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options?.headers as Record<string, string>) || {}),
  };
  const bearer = await resolveBearerToken();
  if (bearer && !headers['Authorization']) {
    headers['Authorization'] = `Bearer ${bearer}`;
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error((errBody as { error?: string }).error || `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export const apiClient = {
  authStatus: () => requestJson<AuthStatusResponse>('/api/auth/status'),
  setupAdmin: (payload: { username?: string; password?: string }) =>
    requestJson<{
      token: string;
      user: User;
      generatedCredentials: GeneratedCredential[];
    }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  syncGoogleAuth: (idToken: string) =>
    requestJson<{
      user: User;
      generatedCredentials?: GeneratedCredential[];
    }>('/api/auth/google', {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}` },
    }),
  login: (username: string, password: string) =>
    requestJson<{
      token: string;
      user: User;
      generatedCredentials?: GeneratedCredential[];
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  me: () => requestJson<{ user: User }>('/api/auth/me'),

  bootstrap: () => requestJson<BootstrapResponse>('/api/bootstrap'),

  createAcademicYear: (payload: Partial<AcademicYear>) =>
    requestJson<{ year: AcademicYear; academicYears: AcademicYear[]; auditLogs: AuditLog[] }>(
      '/api/admin/academic-years',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  activateAcademicYear: (id: string) =>
    requestJson<{ academicYears: AcademicYear[] }>(
      `/api/admin/academic-years/${id}/activate`,
      { method: 'PATCH' }
    ),

  createDepartment: (payload: Partial<Department>) =>
    requestJson<{ department: Department; departments: Department[]; auditLogs: AuditLog[] }>(
      '/api/admin/departments',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  createSubject: (payload: Partial<Subject>) =>
    requestJson<{ subject: Subject; subjects: Subject[]; auditLogs: AuditLog[] }>(
      '/api/admin/subjects',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  createUser: (payload: Partial<User> & { password?: string }) =>
    requestJson<{
      user: User;
      users: User[];
      passwordVault: Record<string, string>;
      generatedCredential: GeneratedCredential;
      auditLogs: AuditLog[];
    }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  regenerateUserCredentials: (id: string) =>
    requestJson<{
      credential: GeneratedCredential;
      users: User[];
      passwordVault: Record<string, string>;
      auditLogs: AuditLog[];
    }>(`/api/admin/users/${id}/regenerate-credentials`, {
      method: 'POST',
    }),

  regenerateAllCredentials: () =>
    requestJson<{
      generatedCredentials: GeneratedCredential[];
      users: User[];
      passwordVault: Record<string, string>;
      auditLogs: AuditLog[];
    }>('/api/admin/users/regenerate-all', {
      method: 'POST',
    }),

  updateUserCredentials: (id: string, payload: { username?: string; password?: string }) =>
    requestJson<{
      users: User[];
      passwordVault: Record<string, string>;
      auditLogs: AuditLog[];
    }>(`/api/admin/users/${id}/credentials`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  updateTeacherSubjects: (id: string, assignedSubjectIds: string[]) =>
    requestJson<{ users: User[]; auditLogs: AuditLog[] }>(
      `/api/admin/users/${id}/subjects`,
      { method: 'PATCH', body: JSON.stringify({ assignedSubjectIds }) }
    ),

  toggleUserStatus: (id: string) =>
    requestJson<{ users: User[]; auditLogs: AuditLog[] }>(`/api/admin/users/${id}/status`, {
      method: 'PATCH',
    }),

  bulkImportUsers: (payload: {
    rows: {
      fullName: string;
      email: string;
      role: User['role'];
      username?: string;
      password?: string;
      studentCode?: string;
      assignedSubjectIds?: string[];
    }[];
  }) =>
    requestJson<{
      added: number;
      generatedCredentials: GeneratedCredential[];
      users: User[];
      passwordVault: Record<string, string>;
      auditLogs: AuditLog[];
    }>('/api/admin/users/bulk', { method: 'POST', body: JSON.stringify(payload) }),

  createQuestion: (payload: Partial<Question>) =>
    requestJson<{ question: Question; questions: Question[]; auditLogs: AuditLog[] }>(
      '/api/questions',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  deleteQuestion: (id: string) =>
    requestJson<{ questions: Question[]; exams: Exam[] }>(`/api/questions/${id}`, {
      method: 'DELETE',
    }),

  createExam: (payload: Partial<Exam>) =>
    requestJson<{ exam: Exam; exams: Exam[]; auditLogs: AuditLog[] }>('/api/exams', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  toggleExamRelease: (id: string) =>
    requestJson<{ exam: Exam; exams: Exam[]; auditLogs: AuditLog[] }>(
      `/api/exams/${id}/release`,
      { method: 'PATCH' }
    ),

  startAttempt: (examId: string) =>
    requestJson<{
      submission: Submission;
      questions: Question[];
      serverTime: number;
      auditLogs?: AuditLog[];
    }>('/api/attempts/start', { method: 'POST', body: JSON.stringify({ examId }) }),

  syncAttempt: (
    submissionId: string,
    payload: {
      answers?: Submission['answers'];
      flaggedQuestionIds?: string[];
      violations?: Submission['violations'];
    }
  ) =>
    requestJson<{ submission: Submission; serverTime: number; auditLogs?: AuditLog[] }>(
      `/api/attempts/${submissionId}/sync`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  submitAttempt: (
    submissionId: string,
    payload: {
      answers: Submission['answers'];
      flaggedQuestionIds: string[];
      violations: Submission['violations'];
      reason?: Submission['autoSubmittedReason'];
    }
  ) =>
    requestJson<{
      submission: Submission;
      questions?: Question[];
      serverTime: number;
      auditLogs?: AuditLog[];
    }>(`/api/attempts/${submissionId}/submit`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  gradeSubmission: (
    submissionId: string,
    payload: { manualGrades: Submission['manualGrades'] }
  ) =>
    requestJson<{ submission: Submission; auditLogs: AuditLog[] }>(
      `/api/submissions/${submissionId}/grade`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),
};
