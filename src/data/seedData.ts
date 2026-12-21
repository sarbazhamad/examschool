import { SystemDatabase } from '../types/schema';

export const INITIAL_SEED_DATA: SystemDatabase = {
  academicYears: [],
  departments: [],
  stages: [],
  sections: [],
  subjects: [],
  users: [
    {
      id: 'usr-admin-1',
      fullName: 'ئەدمینی سەرەکی',
      username: 'admin',
      email: 'admin@zanst.edu.krd',
      role: 'admin',
      isMainAdmin: true,
      status: 'active',
      createdAt: new Date().toISOString(),
    },
  ],
  questions: [],
  exams: [],
  submissions: [],
  auditLogs: [],
};
