import {
  AcademicStage,
  AcademicYear,
  Announcement,
  AttendanceRecord,
  AttendanceStatus,
  AuditLog,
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
} from '../types/schema';

import { auth } from './firebase';

export interface BootstrapResponse extends SystemDatabase {
  currentUser: User;
  passwordVault: Record<string, string>;
  serverTime: number;
  departmentSubjects?: Subject[];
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

export async function resolveBearerToken(): Promise<string | null> {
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

  updateDepartment: (id: string, payload: Partial<Department>) =>
    requestJson<{ departments: Department[]; auditLogs: AuditLog[] }>(
      `/api/admin/departments/${id}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  deleteDepartment: (id: string) =>
    requestJson<{
      departments: Department[];
      stages: AcademicStage[];
      sections: ClassSection[];
      subjects: Subject[];
      auditLogs: AuditLog[];
    }>(`/api/admin/departments/${id}`, { method: 'DELETE' }),

  createStage: (payload: Partial<AcademicStage>) =>
    requestJson<{ stage: AcademicStage; stages: AcademicStage[]; auditLogs: AuditLog[] }>(
      '/api/admin/stages',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateStage: (id: string, payload: Partial<AcademicStage>) =>
    requestJson<{ stages: AcademicStage[]; auditLogs: AuditLog[] }>(
      `/api/admin/stages/${id}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  deleteStage: (id: string) =>
    requestJson<{
      stages: AcademicStage[];
      sections: ClassSection[];
      subjects: Subject[];
      auditLogs: AuditLog[];
    }>(`/api/admin/stages/${id}`, { method: 'DELETE' }),

  createSection: (payload: Partial<ClassSection>) =>
    requestJson<{ section: ClassSection; sections: ClassSection[]; auditLogs: AuditLog[] }>(
      '/api/admin/sections',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateSection: (id: string, payload: Partial<ClassSection>) =>
    requestJson<{ sections: ClassSection[]; auditLogs: AuditLog[] }>(
      `/api/admin/sections/${id}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  deleteSection: (id: string) =>
    requestJson<{ sections: ClassSection[]; auditLogs: AuditLog[] }>(
      `/api/admin/sections/${id}`,
      { method: 'DELETE' }
    ),

  createSubject: (payload: Partial<Subject>) =>
    requestJson<{
      subject: Subject;
      subjects: Subject[];
      academicYears?: AcademicYear[];
      auditLogs: AuditLog[];
    }>('/api/admin/subjects', { method: 'POST', body: JSON.stringify(payload) }),

  updateSubject: (id: string, payload: Partial<Subject>) =>
    requestJson<{ subjects: Subject[]; auditLogs: AuditLog[] }>(
      `/api/admin/subjects/${id}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  deleteSubject: (id: string) =>
    requestJson<{ subjects: Subject[]; auditLogs: AuditLog[] }>(
      `/api/admin/subjects/${id}`,
      { method: 'DELETE' }
    ),

  applyAcademicPreset: (level: InstitutionLevel) =>
    requestJson<{
      academicYears?: AcademicYear[];
      departments: Department[];
      stages: AcademicStage[];
      sections: ClassSection[];
      subjects: Subject[];
      auditLogs: AuditLog[];
    }>('/api/admin/academic/preset', {
      method: 'POST',
      body: JSON.stringify({ level }),
    }),

  bulkImportAcademic: (payload: {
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
  }) =>
    requestJson<{
      added: number;
      academicYears?: AcademicYear[];
      departments: Department[];
      stages: AcademicStage[];
      sections: ClassSection[];
      subjects: Subject[];
      auditLogs: AuditLog[];
    }>('/api/admin/academic/bulk', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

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

  updateUserAssignments: (
    id: string,
    payload: {
      departmentId?: string | null;
      stageId?: string | null;
      sectionId?: string | null;
      assignedSubjectIds?: string[];
      assignedStageIds?: string[];
      assignedSectionIds?: string[];
      accommodationExtraPercent?: number | null;
      accommodationNote?: string | null;
    }
  ) =>
    requestJson<{ users: User[]; auditLogs: AuditLog[] }>(
      `/api/admin/users/${id}/assignments`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  toggleUserStatus: (id: string) =>
    requestJson<{ users: User[]; auditLogs: AuditLog[] }>(`/api/admin/users/${id}/status`, {
      method: 'PATCH',
    }),

  deleteUser: (id: string) =>
    requestJson<{
      users: User[];
      passwordVault: Record<string, string>;
      auditLogs: AuditLog[];
    }>(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  bulkTransferUsers: (payload: {
    userIds: string[];
    departmentId?: string | null;
    stageId?: string | null;
    sectionId?: string | null;
    assignedStageIds?: string[];
    assignedSectionIds?: string[];
    mode?: 'replace' | 'add';
  }) =>
    requestJson<{
      transferredCount: number;
      users: User[];
      auditLogs: AuditLog[];
    }>('/api/admin/users/bulk-transfer', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  bulkImportUsers: (payload: {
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

  updateQuestion: (id: string, payload: Partial<Question>) =>
    requestJson<{ question: Question; questions: Question[]; auditLogs: AuditLog[] }>(
      `/api/questions/${id}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  bulkCreateQuestions: (payload: { subjectId: string; rows: Partial<Question>[] }) =>
    requestJson<{ added: number; questions: Question[]; auditLogs: AuditLog[] }>(
      '/api/questions/bulk',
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

  updateExam: (id: string, payload: Partial<Exam>) =>
    requestJson<{ exam: Exam; exams: Exam[]; auditLogs: AuditLog[] }>(`/api/exams/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  cloneExam: (id: string) =>
    requestJson<{ exam: Exam; exams: Exam[]; auditLogs: AuditLog[] }>(`/api/exams/${id}/clone`, {
      method: 'POST',
    }),

  applyExamCurve: (id: string, curvePoints: number) =>
    requestJson<{ exam: Exam; exams: Exam[]; submissions: Submission[]; auditLogs: AuditLog[] }>(
      `/api/exams/${id}/curve`,
      { method: 'POST', body: JSON.stringify({ curvePoints }) }
    ),

  savePaperExamScores: (
    examId: string,
    payload: {
      maxPossibleScore: number;
      entries: { studentId?: string; studentCode?: string; username?: string; score: number }[];
    }
  ) =>
    requestJson<{ savedCount: number; submissions: Submission[]; auditLogs: AuditLog[] }>(
      `/api/exams/${examId}/paper-scores`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  toggleExamRelease: (id: string) =>
    requestJson<{ exam: Exam; exams: Exam[]; auditLogs: AuditLog[] }>(
      `/api/exams/${id}/release`,
      { method: 'PATCH' }
    ),

  startAttempt: (examId: string, accessPin?: string) =>
    requestJson<{
      submission: Submission;
      questions: Question[];
      serverTime: number;
      auditLogs?: AuditLog[];
    }>('/api/attempts/start', {
      method: 'POST',
      body: JSON.stringify({ examId, accessPin }),
    }),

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

  extendSubmissionTime: (
    submissionId: string,
    payload: { extraMinutes: number; reason?: string }
  ) =>
    requestJson<{ submission: Submission; auditLogs: AuditLog[]; serverTime: number }>(
      `/api/submissions/${submissionId}/extend-time`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  forceSubmitAttempt: (submissionId: string) =>
    requestJson<{ submission: Submission; auditLogs: AuditLog[]; serverTime: number }>(
      `/api/submissions/${submissionId}/force-submit`,
      { method: 'POST' }
    ),

  reopenAttempt: (submissionId: string, extraMinutes = 15) =>
    requestJson<{ submission: Submission; auditLogs: AuditLog[]; serverTime: number }>(
      `/api/submissions/${submissionId}/reopen`,
      { method: 'POST', body: JSON.stringify({ extraMinutes }) }
    ),

  warnExaminee: (submissionId: string, message: string) =>
    requestJson<{ submission: Submission; auditLogs: AuditLog[]; serverTime: number }>(
      `/api/submissions/${submissionId}/warn`,
      { method: 'POST', body: JSON.stringify({ message }) }
    ),

  promoteStudents: (payload: {
    studentIds: string[];
    targetDepartmentId?: string;
    targetStageId?: string;
    targetSectionId?: string;
    action: 'promote' | 'graduate';
  }) =>
    requestJson<{ promotedCount: number; users: User[]; auditLogs: AuditLog[] }>(
      '/api/admin/students/promote',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  submitGradeAppeal: (submissionId: string, message: string) =>
    requestJson<{ submission: Submission }>(`/api/submissions/${submissionId}/appeal`, {
      method: 'POST',
      body: JSON.stringify({ message }),
    }),

  resolveGradeAppeal: (
    submissionId: string,
    payload: {
      decision: 'approved' | 'rejected';
      teacherReply?: string;
      adjustedTotalScore?: number;
    }
  ) =>
    requestJson<{ submission: Submission; auditLogs: AuditLog[] }>(
      `/api/submissions/${submissionId}/appeal`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  saveAttendance: (payload: {
    subjectId: string;
    stageId?: string;
    sectionId?: string;
    date: string;
    entries: { studentId: string; status: AttendanceStatus; note?: string }[];
  }) =>
    requestJson<{ attendanceRecords: AttendanceRecord[]; auditLogs: AuditLog[] }>(
      '/api/attendance',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  createAnnouncement: (payload: {
    title: string;
    body: string;
    departmentId?: string;
    stageId?: string;
    sectionId?: string;
    subjectId?: string;
    pinned?: boolean;
  }) =>
    requestJson<{ announcement: Announcement; announcements: Announcement[]; auditLogs: AuditLog[] }>(
      '/api/announcements',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  deleteAnnouncement: (id: string) =>
    requestJson<{ announcements: Announcement[]; auditLogs: AuditLog[] }>(
      `/api/announcements/${id}`,
      { method: 'DELETE' }
    ),

  startPractice: (payload: { subjectId?: string; tag?: string; count?: number }) =>
    requestJson<{ questions: Question[]; totalAvailable: number }>('/api/student/practice/start', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  checkPracticeAnswer: (questionId: string, answer: StudentAnswer) =>
    requestJson<{
      isCorrect: boolean;
      earned: number;
      maxPoints: number;
      explanation?: string;
      correctOptionIds?: string[];
      correctBoolean?: boolean;
      acceptedAnswers?: string[];
    }>('/api/student/practice/check', {
      method: 'POST',
      body: JSON.stringify({ questionId, answer }),
    }),

  updateInstitutionSettings: (payload: Partial<InstitutionSettings>) =>
    requestJson<{ institutionSettings: InstitutionSettings; auditLogs: AuditLog[] }>(
      '/api/admin/institution-settings',
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  pauseAttempt: (submissionId: string) =>
    requestJson<{ submission: Submission; auditLogs: AuditLog[]; serverTime: number }>(
      `/api/submissions/${submissionId}/pause`,
      { method: 'POST' }
    ),

  resumeAttempt: (submissionId: string) =>
    requestJson<{ submission: Submission; auditLogs: AuditLog[]; serverTime: number }>(
      `/api/submissions/${submissionId}/resume`,
      { method: 'POST' }
    ),

  batchGradeQuestion: (
    examId: string,
    payload: {
      questionId: string;
      entries: {
        submissionId: string;
        score: number;
        rubricScores?: Record<string, number>;
        feedback?: string;
      }[];
    }
  ) =>
    requestJson<{ updatedSubmissions: Submission[]; auditLogs: AuditLog[] }>(
      `/api/exams/${examId}/batch-grade`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  aiGenerateQuestions: (payload: {
    subjectId: string;
    topic: string;
    questionType: QuestionType;
    difficulty: DifficultyLevel;
    count: number;
    language: string;
    includePassage?: boolean;
  }) =>
    requestJson<{ drafts: Partial<Question>[] }>('/api/ai/generate-questions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  aiSuggestGrading: (payload: {
    questionStem: string;
    maxPoints: number;
    rubric?: RubricCriterion[];
    referenceNotes?: string;
    studentAnswer: string;
    language: string;
  }) =>
    requestJson<{
      suggestion: {
        suggestedScore: number;
        rubricScores: Record<string, number>;
        feedback: string;
      };
    }>('/api/ai/suggest-grading', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  aiExplainMistake: (payload: {
    subjectName: string;
    questionStem: string;
    studentAnswer: string;
    correctAnswer: string;
    existingExplanation?: string;
    language: string;
  }) =>
    requestJson<{
      explanation: {
        keyConcept: string;
        explanation: string;
        studyTip: string;
      };
    }>('/api/ai/explain-mistake', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  aiGenerateBlueprint: (payload: {
    subjectId: string;
    goalAndTopics: string;
    totalMarks: number;
    questionCount: number;
    language: string;
  }) =>
    requestJson<{
      blueprint: {
        suggestedTitle: string;
        durationMinutes: number;
        summary: string;
        questions: Partial<Question>[];
      };
    }>('/api/ai/generate-blueprint', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  aiStudyPlan: (payload: {
    weakTopics: { topic: string; subjectName: string; missCount: number }[];
    mistakeSnippets: string[];
    daysAvailable?: number;
    language: string;
  }) =>
    requestJson<{
      studyPlan: {
        summary: string;
        priorityTopics: string[];
        days: {
          day: number;
          title: string;
          focusTopic: string;
          tasks: string[];
          estimatedMinutes: number;
        }[];
        examDayTip: string;
      };
    }>('/api/ai/study-plan', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  aiGenerateDistractors: (payload: {
    subjectId?: string;
    questionStem: string;
    correctOption: string;
    existingOptions?: string[];
    count?: number;
    language: string;
  }) =>
    requestJson<{ distractors: string[] }>('/api/ai/generate-distractors', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  aiTranslateQuestion: (payload: {
    stem: string;
    passageTitle?: string;
    passage?: string;
    options?: { id: string; text: string }[];
    acceptedAnswers?: string[];
    matchingPairs?: { id: string; left: string; right: string }[];
    explanation?: string;
    targetLanguage: 'ckb' | 'kmr' | 'ar' | 'en';
  }) =>
    requestJson<{
      translated: {
        stem: string;
        passageTitle?: string;
        passage?: string;
        options?: { id: string; text: string }[];
        acceptedAnswers?: string[];
        matchingPairs?: { id: string; left: string; right: string }[];
        explanation?: string;
      };
    }>('/api/ai/translate-question', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  bulkWarnExaminees: (examId: string, message: string) =>
    requestJson<{
      updatedCount: number;
      submissions: Submission[];
      auditLogs: AuditLog[];
      serverTime: number;
    }>(`/api/exams/${encodeURIComponent(examId)}/proctor/bulk-warn`, {
      method: 'POST',
      body: JSON.stringify({ message }),
    }),

  bulkPauseExam: (examId: string) =>
    requestJson<{
      updatedCount: number;
      submissions: Submission[];
      auditLogs: AuditLog[];
      serverTime: number;
    }>(`/api/exams/${encodeURIComponent(examId)}/proctor/bulk-pause`, {
      method: 'POST',
    }),

  bulkResumeExam: (examId: string) =>
    requestJson<{
      updatedCount: number;
      submissions: Submission[];
      auditLogs: AuditLog[];
      serverTime: number;
    }>(`/api/exams/${encodeURIComponent(examId)}/proctor/bulk-resume`, {
      method: 'POST',
    }),

  bulkExtendExam: (examId: string, payload: { extraMinutes: number; reason?: string }) =>
    requestJson<{
      updatedCount: number;
      submissions: Submission[];
      auditLogs: AuditLog[];
      serverTime: number;
    }>(`/api/exams/${encodeURIComponent(examId)}/proctor/bulk-extend`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyCertificate: (submissionId: string, code?: string) =>
    requestJson<{
      valid: boolean;
      verificationCode: string;
      institutionName: string;
      studentName: string;
      studentCode?: string;
      examTitle: string;
      subjectName?: string;
      totalScore: number;
      maxPossibleScore: number;
      percentage: number;
      passed: boolean;
      submittedAt: string;
    }>(`/api/verify/${encodeURIComponent(submissionId)}${code ? `?code=${encodeURIComponent(code)}` : ''}`),

  downloadBackup: () =>
    requestJson<{
      format: string;
      exportedAt: string;
      exportedBy: string;
      data: Partial<SystemDatabase>;
    }>('/api/admin/backup'),

  restoreBackup: (payload: { data?: Partial<SystemDatabase> } & Partial<SystemDatabase>) =>
    requestJson<BootstrapResponse>('/api/admin/restore', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
