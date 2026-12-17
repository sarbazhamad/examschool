import * as pgRepo from './repository.ts';
import * as sbRepo from './supabaseRepository.ts';
import type {
  AcademicYear,
  AuditLog,
  Department,
  Exam,
  Question,
  Subject,
  Submission,
} from '../types/schema.ts';

export type { UserWithVault } from './repository.ts';

const useSupabase = () => sbRepo.isSupabaseConfigured();

export const hasConfiguredAdmin = (): Promise<boolean> =>
  useSupabase() ? sbRepo.sbHasConfiguredAdmin() : pgRepo.hasConfiguredAdmin();

export const getAllUsers = () =>
  useSupabase() ? sbRepo.sbGetAllUsers() : pgRepo.getAllUsers();

export const findUserById = (id: string) =>
  useSupabase() ? sbRepo.sbFindUserById(id) : pgRepo.findUserById(id);

export const findUserByUsername = (username: string) =>
  useSupabase() ? sbRepo.sbFindUserByUsername(username) : pgRepo.findUserByUsername(username);

export const findUserByFirebaseIdentity = (uid: string, email?: string) =>
  useSupabase()
    ? sbRepo.sbFindUserByFirebaseIdentity(uid, email)
    : pgRepo.findUserByFirebaseIdentity(uid, email);

export const upsertUserRecord = (
  record: pgRepo.UserWithVault & { plainPassword?: string }
) => (useSupabase() ? sbRepo.sbUpsertUserRecord(record) : pgRepo.upsertUserRecord(record));

export const updateUserFields = (
  id: string,
  patch: Parameters<typeof pgRepo.updateUserFields>[1]
) => (useSupabase() ? sbRepo.sbUpdateUserFields(id, patch) : pgRepo.updateUserFields(id, patch));

export const getVaultSnapshotFromUsers = (allUsers: pgRepo.UserWithVault[]) =>
  useSupabase()
    ? Promise.resolve(sbRepo.sbGetVaultSnapshotFromUsers(allUsers))
    : pgRepo.getVaultSnapshotFromUsers(allUsers);

export const getAcademicStructure = () =>
  useSupabase() ? sbRepo.sbGetAcademicStructure() : pgRepo.getAcademicStructure();

export const createAcademicYearRecord = (year: AcademicYear) =>
  useSupabase()
    ? sbRepo.sbCreateAcademicYearRecord(year)
    : pgRepo.createAcademicYearRecord(year);

export const activateAcademicYearRecord = (id: string) =>
  useSupabase()
    ? sbRepo.sbActivateAcademicYearRecord(id)
    : pgRepo.activateAcademicYearRecord(id);

export const createDepartmentRecord = (dept: Department) =>
  useSupabase()
    ? sbRepo.sbCreateDepartmentRecord(dept)
    : pgRepo.createDepartmentRecord(dept);

export const createSubjectRecord = (sub: Subject) =>
  useSupabase() ? sbRepo.sbCreateSubjectRecord(sub) : pgRepo.createSubjectRecord(sub);

export const getAllQuestions = () =>
  useSupabase() ? sbRepo.sbGetAllQuestions() : pgRepo.getAllQuestions();

export const createQuestionRecord = (q: Question) =>
  useSupabase() ? sbRepo.sbCreateQuestionRecord(q) : pgRepo.createQuestionRecord(q);

export const findQuestionById = (id: string) =>
  useSupabase() ? sbRepo.sbFindQuestionById(id) : pgRepo.findQuestionById(id);

export const deleteQuestionRecord = (id: string) =>
  useSupabase() ? sbRepo.sbDeleteQuestionRecord(id) : pgRepo.deleteQuestionRecord(id);

export const getAllExams = () =>
  useSupabase() ? sbRepo.sbGetAllExams() : pgRepo.getAllExams();

export const findExamById = (id: string) =>
  useSupabase() ? sbRepo.sbFindExamById(id) : pgRepo.findExamById(id);

export const createExamRecord = (e: Exam) =>
  useSupabase() ? sbRepo.sbCreateExamRecord(e) : pgRepo.createExamRecord(e);

export const updateExamRelease = (id: string, resultsReleased: boolean) =>
  useSupabase()
    ? sbRepo.sbUpdateExamRelease(id, resultsReleased)
    : pgRepo.updateExamRelease(id, resultsReleased);

export const getAllSubmissions = () =>
  useSupabase() ? sbRepo.sbGetAllSubmissions() : pgRepo.getAllSubmissions();

export const findSubmissionById = (id: string) =>
  useSupabase() ? sbRepo.sbFindSubmissionById(id) : pgRepo.findSubmissionById(id);

export const upsertSubmissionRecord = (s: Submission) =>
  useSupabase() ? sbRepo.sbUpsertSubmissionRecord(s) : pgRepo.upsertSubmissionRecord(s);

export const getAuditLogs = (limitCount = 500) =>
  useSupabase() ? sbRepo.sbGetAuditLogs(limitCount) : pgRepo.getAuditLogs(limitCount);

export const appendAuditRecord = (entry: Omit<AuditLog, 'id' | 'timestamp'>) =>
  useSupabase() ? sbRepo.sbAppendAuditRecord(entry) : pgRepo.appendAuditRecord(entry);

export const loadFullSystemSnapshot = () =>
  useSupabase() ? sbRepo.sbLoadFullSystemSnapshot() : pgRepo.loadFullSystemSnapshot();
