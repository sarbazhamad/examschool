import * as pgRepo from './repository.ts';
import * as sbRepo from './supabaseRepository.ts';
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

export const deleteUserRecord = (id: string): Promise<boolean> =>
  useSupabase() ? sbRepo.sbDeleteUserRecord(id) : pgRepo.deleteUserRecord(id);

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

export const updateDepartmentRecord = (
  id: string,
  patch: Partial<{ name: string; code: string; headName: string; institutionLevel: InstitutionLevel | null }>
) =>
  useSupabase()
    ? sbRepo.sbUpdateDepartmentRecord(id, patch)
    : pgRepo.updateDepartmentRecord(id, patch);

export const deleteDepartmentRecord = (id: string) =>
  useSupabase()
    ? sbRepo.sbDeleteDepartmentRecord(id)
    : pgRepo.deleteDepartmentRecord(id);

export const createStageRecord = (stage: AcademicStage) =>
  useSupabase() ? sbRepo.sbCreateStageRecord(stage) : pgRepo.createStageRecord(stage);

export const updateStageRecord = (
  id: string,
  patch: Partial<{ name: string; code: string; departmentId: string; orderIndex: number }>
) =>
  useSupabase() ? sbRepo.sbUpdateStageRecord(id, patch) : pgRepo.updateStageRecord(id, patch);

export const deleteStageRecord = (id: string) =>
  useSupabase() ? sbRepo.sbDeleteStageRecord(id) : pgRepo.deleteStageRecord(id);

export const createSectionRecord = (sec: ClassSection) =>
  useSupabase() ? sbRepo.sbCreateSectionRecord(sec) : pgRepo.createSectionRecord(sec);

export const updateSectionRecord = (
  id: string,
  patch: Partial<{ name: string; code: string; departmentId: string; stageId: string }>
) =>
  useSupabase() ? sbRepo.sbUpdateSectionRecord(id, patch) : pgRepo.updateSectionRecord(id, patch);

export const deleteSectionRecord = (id: string) =>
  useSupabase() ? sbRepo.sbDeleteSectionRecord(id) : pgRepo.deleteSectionRecord(id);

export const createSubjectRecord = (sub: Subject) =>
  useSupabase() ? sbRepo.sbCreateSubjectRecord(sub) : pgRepo.createSubjectRecord(sub);

export const updateSubjectRecord = (
  id: string,
  patch: Partial<{ name: string; code: string; departmentId: string; stageId: string | null }>
) =>
  useSupabase() ? sbRepo.sbUpdateSubjectRecord(id, patch) : pgRepo.updateSubjectRecord(id, patch);

export const deleteSubjectRecord = (id: string) =>
  useSupabase() ? sbRepo.sbDeleteSubjectRecord(id) : pgRepo.deleteSubjectRecord(id);

export const getAllQuestions = () =>
  useSupabase() ? sbRepo.sbGetAllQuestions() : pgRepo.getAllQuestions();

export const createQuestionRecord = (q: Question) =>
  useSupabase() ? sbRepo.sbCreateQuestionRecord(q) : pgRepo.createQuestionRecord(q);

export const updateQuestionRecord = (id: string, patch: Partial<Question>) =>
  useSupabase()
    ? sbRepo.sbUpdateQuestionRecord(id, patch)
    : pgRepo.updateQuestionRecord(id, patch);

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

export const updateExamRecord = (id: string, patch: Partial<Exam>) =>
  useSupabase() ? sbRepo.sbUpdateExamRecord(id, patch) : pgRepo.updateExamRecord(id, patch);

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

export const updateInstitutionSettingsRecord = (patch: Partial<InstitutionSettings>) =>
  useSupabase()
    ? sbRepo.sbUpdateInstitutionSettingsRecord(patch)
    : pgRepo.updateInstitutionSettingsRecord(patch);

export const saveAttendanceBatchRecord = (records: AttendanceRecord[]) =>
  useSupabase()
    ? sbRepo.sbSaveAttendanceBatchRecord(records)
    : pgRepo.saveAttendanceBatchRecord(records);

export const createAnnouncementRecord = (item: Announcement) =>
  useSupabase()
    ? sbRepo.sbCreateAnnouncementRecord(item)
    : pgRepo.createAnnouncementRecord(item);

export const deleteAnnouncementRecord = (id: string) =>
  useSupabase()
    ? sbRepo.sbDeleteAnnouncementRecord(id)
    : pgRepo.deleteAnnouncementRecord(id);

export const getAuditLogs = (limitCount = 500) =>
  useSupabase() ? sbRepo.sbGetAuditLogs(limitCount) : pgRepo.getAuditLogs(limitCount);

export const appendAuditRecord = (entry: Omit<AuditLog, 'id' | 'timestamp'>) =>
  useSupabase() ? sbRepo.sbAppendAuditRecord(entry) : pgRepo.appendAuditRecord(entry);

export const loadFullSystemSnapshot = () =>
  useSupabase() ? sbRepo.sbLoadFullSystemSnapshot() : pgRepo.loadFullSystemSnapshot();

export const restoreFullSystemSnapshot = (snapshot: Partial<import('../types/schema.ts').SystemDatabase>) =>
  useSupabase()
    ? sbRepo.sbRestoreFullSystemSnapshot(snapshot)
    : pgRepo.restoreFullSystemSnapshot(snapshot);
