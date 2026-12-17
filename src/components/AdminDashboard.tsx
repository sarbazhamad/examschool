import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  KeyRound,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Table as TableIcon,
  Upload,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { TranslationDict } from '../i18n/translations';
import { apiClient } from '../lib/apiClient';
import {
  generateEnglishPassword,
  isValidEnglishPassword,
  isValidEnglishUsername,
} from '../lib/credentialValidation';
import {
  BadgeExportOptions,
  CredentialBadgeRecord,
  exportBadgesPdf,
  exportBadgesSheetPng,
  exportCredentialsExcel,
  exportCredentialsWord,
  exportSingleBadgePng,
} from '../lib/exportUtils';
import {
  AcademicYear,
  AuditCategory,
  AuditLog,
  Department,
  GeneratedCredential,
  PrintSettings,
  Subject,
  User,
  UserRole,
} from '../types/schema';

interface AdminDashboardProps {
  t: TranslationDict;
  dir: 'rtl' | 'ltr';
  printSettings: PrintSettings;
  currentUser: User;
  activeTab: string;
  onTabChange: (tab: string) => void;
  academicYears: AcademicYear[];
  departments: Department[];
  subjects: Subject[];
  users: User[];
  passwordVault: Record<string, string>;
  initialGeneratedCredentials?: GeneratedCredential[] | null;
  onClearInitialGeneratedCredentials?: () => void;
  auditLogs: AuditLog[];
  onDataUpdate: (patch: {
    academicYears?: AcademicYear[];
    departments?: Department[];
    subjects?: Subject[];
    users?: User[];
    passwordVault?: Record<string, string>;
    auditLogs?: AuditLog[];
  }) => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  t,
  dir,
  printSettings,
  currentUser,
  activeTab,
  onTabChange,
  academicYears,
  departments,
  subjects,
  users,
  passwordVault,
  initialGeneratedCredentials,
  onClearInitialGeneratedCredentials,
  auditLogs,
  onDataUpdate,
}) => {
  const isMainAdmin =
    currentUser.role === 'admin' &&
    Boolean(currentUser.isMainAdmin || currentUser.id === 'usr-admin-1');

  const [userSearch, setUserSearch] = useState('');
  const [roleViewMode, setRoleViewMode] = useState<'table' | 'badges'>('table');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditCategory, setAuditCategory] = useState<'all' | AuditCategory>('all');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Password visibility & clipboard tracking (Main Admin only)
  const [revealedUserIds, setRevealedUserIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Modals (role-locked to whichever section the admin opened from)
  const [addModalRole, setAddModalRole] = useState<UserRole | null>(null);
  const [autoCreateCreds, setAutoCreateCreds] = useState(true);
  const [bulkModalRole, setBulkModalRole] = useState<UserRole | null>(null);
  const [generatedCredsModal, setGeneratedCredsModal] = useState<GeneratedCredential[] | null>(
    null
  );
  const [editingCredUser, setEditingCredUser] = useState<User | null>(null);
  const [credForm, setCredForm] = useState({ username: '', password: '' });
  const [editingTeacherSubjects, setEditingTeacherSubjects] = useState<User | null>(null);
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<string[]>([]);

  useEffect(() => {
    if (isMainAdmin && initialGeneratedCredentials && initialGeneratedCredentials.length > 0) {
      setGeneratedCredsModal(initialGeneratedCredentials);
      onClearInitialGeneratedCredentials?.();
    }
  }, [isMainAdmin, initialGeneratedCredentials, onClearInitialGeneratedCredentials]);

  const [newUserForm, setNewUserForm] = useState({
    fullName: '',
    username: '',
    password: '',
    email: '',
    departmentId: departments[0]?.id || '',
    studentCode: '',
    assignedSubjectIds: [] as string[],
  });
  const [csvText, setCsvText] = useState('');

  // Academic inline forms
  const [yearName, setYearName] = useState('');
  const [deptForm, setDeptForm] = useState({ name: '', code: '', headName: '' });
  const [subForm, setSubForm] = useState({
    name: '',
    code: '',
    departmentId: departments[0]?.id || '',
    academicYearId: academicYears.find((y) => y.isActive)?.id || academicYears[0]?.id || '',
  });

  useEffect(() => {
    if (departments.length > 0) {
      if (!departments.some((d) => d.id === subForm.departmentId)) {
        setSubForm((p) => ({ ...p, departmentId: departments[0].id }));
      }
      if (!departments.some((d) => d.id === newUserForm.departmentId)) {
        setNewUserForm((p) => ({ ...p, departmentId: departments[0].id }));
      }
    }
  }, [departments, subForm.departmentId, newUserForm.departmentId]);

  useEffect(() => {
    if (academicYears.length > 0 && !academicYears.some((y) => y.id === subForm.academicYearId)) {
      const preferred = academicYears.find((y) => y.isActive)?.id || academicYears[0].id;
      setSubForm((p) => ({ ...p, academicYearId: preferred }));
    }
  }, [academicYears, subForm.academicYearId]);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const deptNameById = (id?: string) => departments.find((d) => d.id === id)?.name || '—';

  const activeSectionRole: UserRole | null =
    activeTab === 'admins'
      ? 'admin'
      : activeTab === 'teachers'
        ? 'teacher'
        : activeTab === 'students'
          ? 'student'
          : null;

  const sectionUsers = useMemo(() => {
    if (!isMainAdmin || !activeSectionRole) return [];
    return users.filter((u) => {
      if (u.role !== activeSectionRole) return false;
      if (userSearch.trim()) {
        const q = userSearch.trim().toLowerCase();
        return (
          u.fullName.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          (u.studentCode || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [isMainAdmin, users, activeSectionRole, userSearch]);

  const filteredAudit = useMemo(() => {
    return auditLogs.filter((log) => {
      if (auditCategory !== 'all' && log.category !== auditCategory) return false;
      if (auditSearch.trim()) {
        const q = auditSearch.trim().toLowerCase();
        return (
          log.actorName.toLowerCase().includes(q) ||
          log.action.toLowerCase().includes(q) ||
          log.target.toLowerCase().includes(q) ||
          log.details.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [auditLogs, auditCategory, auditSearch]);

  const adminCount = useMemo(() => users.filter((u) => u.role === 'admin').length, [users]);
  const teacherCount = useMemo(() => users.filter((u) => u.role === 'teacher').length, [users]);
  const studentCount = useMemo(() => users.filter((u) => u.role === 'student').length, [users]);

  const buildBadgeRecordFromUser = (u: User): CredentialBadgeRecord => {
    const isUserMain = Boolean(u.isMainAdmin || u.id === 'usr-admin-1');
    return {
      id: u.id,
      fullName: u.fullName,
      role: u.role,
      roleLabel: isUserMain ? t.roles.mainAdmin : t.roles[u.role],
      username: u.username,
      password: passwordVault[u.id] || `[${t.admin.encryptedHidden}]`,
      email: u.email,
      departmentName: u.departmentId ? deptNameById(u.departmentId) : undefined,
      studentCode: u.studentCode,
      subjectsText:
        u.role === 'teacher' && (u.assignedSubjectIds || []).length > 0
          ? (u.assignedSubjectIds || []).map((sid) => subjectMap.get(sid)?.name || sid).join(' · ')
          : undefined,
    };
  };

  const buildBadgeRecordsFromGenerated = (
    creds: GeneratedCredential[]
  ): CredentialBadgeRecord[] =>
    creds.map((c, idx) => ({
      id: `gen-${idx}-${c.username}`,
      fullName: c.fullName,
      role: c.role,
      roleLabel: t.roles[c.role],
      username: c.username,
      password: c.password,
      email: c.email,
      studentCode: c.studentCode,
    }));

  const getBadgeExportOptions = (sectionRole?: UserRole | null): BadgeExportOptions => ({
    brandName: t.brand,
    brandSubtitle: t.brandSubtitle,
    dir,
    paperSize: printSettings.paperSize,
    orientation: printSettings.orientation,
    usernameLabel: t.auth.username,
    passwordLabel: t.auth.password,
    title:
      sectionRole === 'admin'
        ? `${t.admin.badgesTitle} — ${t.nav.admins}`
        : sectionRole === 'teacher'
          ? `${t.admin.badgesTitle} — ${t.nav.teachers}`
          : sectionRole === 'student'
            ? `${t.admin.badgesTitle} — ${t.nav.students}`
            : t.admin.badgesTitle,
    filenamePrefix: sectionRole ? `zanst-${sectionRole}-badges` : 'zanst-badges',
  });

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      setTimeout(() => setCopiedId((curr) => (curr === key ? null : curr)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleAddYear = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!yearName.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.createAcademicYear({
        name: yearName.trim(),
        isActive: false,
      });
      onDataUpdate({ academicYears: res.academicYears, auditLogs: res.auditLogs });
      setYearName('');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleActivateYear = async (id: string) => {
    setBusy(true);
    try {
      const res = await apiClient.activateAcademicYear(id);
      onDataUpdate({ academicYears: res.academicYears });
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleAddDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deptForm.name.trim() || !deptForm.code.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.createDepartment(deptForm);
      onDataUpdate({ departments: res.departments, auditLogs: res.auditLogs });
      setDeptForm({ name: '', code: '', headName: '' });
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleAddSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subForm.name.trim() || !subForm.code.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.createSubject({
        ...subForm,
        departmentId: subForm.departmentId || departments[0]?.id,
        academicYearId: subForm.academicYearId || academicYears[0]?.id || '',
      });
      onDataUpdate({ subjects: res.subjects, auditLogs: res.auditLogs });
      setSubForm((prev) => ({ ...prev, name: '', code: '' }));
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addModalRole) return;
    setErrorMsg(null);
    if (!autoCreateCreds) {
      if (
        !isValidEnglishUsername(newUserForm.username) ||
        !isValidEnglishPassword(newUserForm.password)
      ) {
        setErrorMsg(t.admin.englishOnlyHint);
        return;
      }
    }
    setBusy(true);
    try {
      const res = await apiClient.createUser({
        fullName: newUserForm.fullName,
        username: autoCreateCreds ? undefined : newUserForm.username.trim().toLowerCase(),
        password: autoCreateCreds ? undefined : newUserForm.password,
        email: newUserForm.email,
        role: addModalRole,
        departmentId: newUserForm.departmentId || undefined,
        academicYearId: academicYears.find((y) => y.isActive)?.id,
        studentCode: addModalRole === 'student' ? newUserForm.studentCode : undefined,
        assignedSubjectIds:
          addModalRole === 'teacher' ? newUserForm.assignedSubjectIds : undefined,
      });
      onDataUpdate({
        users: res.users,
        passwordVault: res.passwordVault,
        auditLogs: res.auditLogs,
      });
      setGeneratedCredsModal([res.generatedCredential]);
      setAddModalRole(null);
      setNewUserForm({
        fullName: '',
        username: '',
        password: '',
        email: '',
        departmentId: departments[0]?.id || '',
        studentCode: '',
        assignedSubjectIds: [],
      });
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerateUserCreds = async (u: User) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.regenerateUserCredentials(u.id);
      onDataUpdate({
        users: res.users,
        passwordVault: res.passwordVault,
        auditLogs: res.auditLogs,
      });
      setRevealedUserIds((p) => ({ ...p, [u.id]: true }));
      setGeneratedCredsModal([res.credential]);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerateAllCreds = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.regenerateAllCredentials();
      onDataUpdate({
        users: res.users,
        passwordVault: res.passwordVault,
        auditLogs: res.auditLogs,
      });
      if (res.generatedCredentials.length > 0) {
        setGeneratedCredsModal(res.generatedCredentials);
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCredUser) return;
    if (
      !isValidEnglishUsername(credForm.username) ||
      (credForm.password && !isValidEnglishPassword(credForm.password))
    ) {
      setErrorMsg(t.admin.englishOnlyHint);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.updateUserCredentials(editingCredUser.id, {
        username: credForm.username.trim().toLowerCase(),
        password: credForm.password || undefined,
      });
      onDataUpdate({
        users: res.users,
        passwordVault: res.passwordVault,
        auditLogs: res.auditLogs,
      });
      if (credForm.password) {
        setGeneratedCredsModal([
          {
            fullName: editingCredUser.fullName,
            role: editingCredUser.role,
            username: credForm.username.trim().toLowerCase(),
            password: credForm.password,
            email: editingCredUser.email,
            studentCode: editingCredUser.studentCode,
          },
        ]);
      }
      setEditingCredUser(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTeacherSubjects = async () => {
    if (!editingTeacherSubjects) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.updateTeacherSubjects(
        editingTeacherSubjects.id,
        selectedSubjectIds
      );
      onDataUpdate({ users: res.users, auditLogs: res.auditLogs });
      setEditingTeacherSubjects(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleUserStatus = async (id: string) => {
    setBusy(true);
    try {
      const res = await apiClient.toggleUserStatus(id);
      onDataUpdate({ users: res.users, auditLogs: res.auditLogs });
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleBulkImport = async () => {
    if (!bulkModalRole) return;
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const rows = lines
      .map((line) => {
        const parts = line.split(',').map((s) => (s || '').trim());
        const [fullName, email, col3, col4, col5, col6] = parts;
        const explicitRole =
          col3 === 'admin' || col3 === 'teacher' || col3 === 'student' ? col3 : null;
        // Strict section role unless a full legacy 4+ col row explicitly specifies a role
        const role: UserRole = explicitRole || bulkModalRole;
        const has6 = parts.length >= 5 && explicitRole !== null;
        const username = has6 ? col4 : undefined;
        const password = has6 ? col5 : undefined;
        const studentCode =
          role === 'student'
            ? has6
              ? col6
              : explicitRole
                ? col4
                : col3
            : undefined;
        return { fullName, email, role, username, password, studentCode };
      })
      .filter((r) => r.fullName && r.email && r.email.includes('@'));

    if (rows.length === 0) {
      setErrorMsg('No valid CSV rows found.');
      return;
    }

    for (const r of rows) {
      if (r.username && !isValidEnglishUsername(r.username)) {
        setErrorMsg(`${t.admin.englishOnlyHint} (${r.username})`);
        return;
      }
      if (r.password && !isValidEnglishPassword(r.password)) {
        setErrorMsg(`${t.admin.englishOnlyHint} (${r.fullName})`);
        return;
      }
    }

    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.bulkImportUsers({ rows });
      onDataUpdate({
        users: res.users,
        passwordVault: res.passwordVault,
        auditLogs: res.auditLogs,
      });
      setBulkModalRole(null);
      setCsvText('');
      if (res.generatedCredentials.length > 0) {
        setGeneratedCredsModal(res.generatedCredentials);
      }
      setSuccessMsg(`${t.admin.importSuccess} (${res.added})`);
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCsvFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const handlePrintBadges = () => {
    if (roleViewMode !== 'badges') {
      setRoleViewMode('badges');
      setTimeout(() => window.print(), 120);
    } else {
      window.print();
    }
  };

  const tabs = [
    { id: 'overview', label: t.nav.overview },
    { id: 'academic', label: t.nav.academic },
    ...(isMainAdmin
      ? [
          { id: 'admins', label: t.nav.admins },
          { id: 'teachers', label: t.nav.teachers },
          { id: 'students', label: t.nav.students },
        ]
      : []),
    { id: 'audit', label: t.nav.audit },
  ];

  const sectionAddButtonLabel =
    activeSectionRole === 'admin'
      ? t.admin.addAdmin
      : activeSectionRole === 'teacher'
        ? t.admin.addTeacher
        : t.admin.addStudent;

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div className="no-print flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <span>{errorMsg}</span>
          <button onClick={() => setErrorMsg(null)} className="text-red-600 hover:text-red-900">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {successMsg && (
        <div className="no-print flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="no-print flex flex-wrap items-center gap-1 border-b border-slate-200 pb-3">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => {
              setUserSearch('');
              onTabChange(tab.id);
            }}
            className={`whitespace-nowrap shrink-0 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              activeTab === tab.id
                ? 'bg-blue-700 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {isMainAdmin ? (
              <>
                <button
                  type="button"
                  onClick={() => onTabChange('admins')}
                  className="rounded-xl border border-slate-200 bg-white p-5 text-start hover:border-blue-300 transition-colors"
                >
                  <p className="text-xs font-medium text-slate-500">{t.nav.admins}</p>
                  <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                    {adminCount}
                  </p>
                  <p className="mt-1 text-xs text-blue-700 font-medium">{t.admin.addAdmin} →</p>
                </button>
                <button
                  type="button"
                  onClick={() => onTabChange('teachers')}
                  className="rounded-xl border border-slate-200 bg-white p-5 text-start hover:border-blue-300 transition-colors"
                >
                  <p className="text-xs font-medium text-slate-500">{t.nav.teachers}</p>
                  <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                    {teacherCount}
                  </p>
                  <p className="mt-1 text-xs text-blue-700 font-medium">{t.admin.addTeacher} →</p>
                </button>
                <button
                  type="button"
                  onClick={() => onTabChange('students')}
                  className="rounded-xl border border-slate-200 bg-white p-5 text-start hover:border-blue-300 transition-colors"
                >
                  <p className="text-xs font-medium text-slate-500">{t.nav.students}</p>
                  <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                    {studentCount}
                  </p>
                  <p className="mt-1 text-xs text-blue-700 font-medium">{t.admin.addStudent} →</p>
                </button>
              </>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium text-slate-500">{t.roles.admin}</p>
                <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">—</p>
                <p className="mt-1 text-xs text-slate-500">{currentUser.fullName}</p>
              </div>
            )}
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs font-medium text-slate-500">
                {t.admin.departmentsCount} / {t.admin.subjectsCount}
              </p>
              <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {departments.length} / {subjects.length}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {academicYears.find((y) => y.isActive)?.name || '—'}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h2 className="text-base font-semibold text-slate-900">{t.admin.auditTrail}</h2>
              <div className="no-print flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>{t.print.printBtn}</span>
                </button>
                <button
                  onClick={() => onTabChange('audit')}
                  className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0"
                >
                  {t.common.view}
                </button>
              </div>
            </div>
            <div className="divide-y divide-slate-100">
              {auditLogs.slice(0, 6).map((log) => (
                <div
                  key={log.id}
                  className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
                      {log.category === 'security' && (
                        <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0" />
                      )}
                      <span>{log.action}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-600 font-normal">{log.target}</span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {log.actorName} ({t.roles[log.actorRole]}) — {log.details}
                    </p>
                  </div>
                  <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0" dir="ltr">
                    {new Date(log.timestamp).toLocaleString()}
                  </span>
                </div>
              ))}
              {auditLogs.length === 0 && (
                <div className="px-5 py-8 text-center text-sm text-slate-400">
                  {t.common.noData}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ACADEMIC STRUCTURE */}
      {activeTab === 'academic' && (
        <div className="space-y-4">
          <div className="no-print flex justify-end">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Printer className="h-4 w-4" />
              <span>{t.common.printPdf}</span>
            </button>
          </div>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Academic Years */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">{t.admin.academicYears}</h2>
              <form onSubmit={handleAddYear} className="no-print flex gap-2">
                <input
                  type="text"
                  value={yearName}
                  onChange={(e) => setYearName(e.target.value)}
                  placeholder="٢٠٢٦ - ٢٠٢٧"
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-700 px-3 py-2 text-sm font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-4 w-4" />
                  <span>{t.common.create}</span>
                </button>
              </form>
              <div className="divide-y divide-slate-100">
                {academicYears.map((y) => (
                  <div key={y.id} className="flex items-center justify-between py-3">
                    <div>
                      <p className="text-sm font-medium text-slate-900">{y.name}</p>
                      <p className="text-xs text-slate-500 tabular-nums" dir="ltr">
                        {y.startDate} → {y.endDate}
                      </p>
                    </div>
                    {y.isActive ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {t.common.active}
                      </span>
                    ) : (
                      <button
                        onClick={() => handleActivateYear(y.id)}
                        className="no-print rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        {t.common.confirm}
                      </button>
                    )}
                  </div>
                ))}
                {academicYears.length === 0 && (
                  <p className="py-4 text-center text-xs text-slate-400">{t.common.noData}</p>
                )}
              </div>
            </section>

            {/* Departments */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">{t.admin.departments}</h2>
              <form onSubmit={handleAddDept} className="no-print space-y-2">
                <input
                  type="text"
                  value={deptForm.name}
                  onChange={(e) => setDeptForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder={t.admin.departments}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={deptForm.code}
                    onChange={(e) => setDeptForm((p) => ({ ...p, code: e.target.value }))}
                    placeholder="Code (e.g. BIO)"
                    dir="ltr"
                    className="w-28 rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={deptForm.headName}
                    onChange={(e) => setDeptForm((p) => ({ ...p, headName: e.target.value }))}
                    placeholder="سەرۆکی بەش"
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full inline-flex items-center justify-center gap-1 rounded-lg bg-blue-700 px-3 py-2 text-sm font-medium text-white hover:bg-blue-800"
                >
                  <Plus className="h-4 w-4" />
                  <span>{t.admin.addDepartment}</span>
                </button>
              </form>
              <div className="divide-y divide-slate-100">
                {departments.map((d) => (
                  <div key={d.id} className="py-3">
                    <p className="text-sm font-medium text-slate-900">
                      {d.name} <span className="text-slate-400">·</span>{' '}
                      <span className="font-mono text-xs text-slate-600">{d.code}</span>
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">{d.headName}</p>
                  </div>
                ))}
                {departments.length === 0 && (
                  <p className="py-4 text-center text-xs text-slate-400">{t.common.noData}</p>
                )}
              </div>
            </section>

            {/* Subjects */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">{t.admin.subjects}</h2>
              <form onSubmit={handleAddSubject} className="no-print space-y-2">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={subForm.name}
                    onChange={(e) => setSubForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder={t.admin.subjects}
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={subForm.code}
                    onChange={(e) => setSubForm((p) => ({ ...p, code: e.target.value }))}
                    placeholder="CHEM-101"
                    dir="ltr"
                    className="w-28 rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <select
                  value={subForm.departmentId}
                  onChange={(e) => setSubForm((p) => ({ ...p, departmentId: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                >
                  {departments.length === 0 && <option value="">—</option>}
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={busy || departments.length === 0}
                  className="w-full inline-flex items-center justify-center gap-1 rounded-lg bg-blue-700 px-3 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" />
                  <span>{t.admin.addSubject}</span>
                </button>
              </form>
              <div className="divide-y divide-slate-100">
                {subjects.map((s) => (
                  <div key={s.id} className="py-3">
                    <p className="text-sm font-medium text-slate-900">
                      {s.name} <span className="text-slate-400">·</span>{' '}
                      <span className="font-mono text-xs text-slate-600">{s.code}</span>
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">{deptNameById(s.departmentId)}</p>
                  </div>
                ))}
                {subjects.length === 0 && (
                  <p className="py-4 text-center text-xs text-slate-400">{t.common.noData}</p>
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ROLE-SPECIFIC SECTIONS (ADMINS / TEACHERS / STUDENTS — MAIN ADMIN ONLY) */}
      {activeSectionRole && !isMainAdmin && (
        <div className="flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          <Lock className="h-5 w-5 shrink-0" />
          <span>{t.admin.mainAdminOnlyNotice}</span>
        </div>
      )}

      {activeSectionRole && isMainAdmin && (
        <div className="space-y-4">
          {/* Main Admin Exclusivity Notice + View Switcher */}
          <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs text-blue-900">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-blue-700 shrink-0" />
              <span>{t.admin.mainAdminOnlyNotice}</span>
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-white p-1 border border-blue-200">
              <button
                type="button"
                onClick={() => setRoleViewMode('table')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  roleViewMode === 'table'
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <TableIcon className="h-3.5 w-3.5" />
                <span>{t.admin.tableView}</span>
              </button>
              <button
                type="button"
                onClick={() => setRoleViewMode('badges')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  roleViewMode === 'badges'
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <CreditCard className="h-3.5 w-3.5" />
                <span>{t.admin.badgesView}</span>
              </button>
            </div>
          </div>

          {/* Search + Multi-Format Export + Role-Locked Add Toolbar */}
          <div className="no-print flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 start-3 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder={t.common.search}
                className="w-full sm:w-64 rounded-lg border border-slate-200 bg-white py-2 ps-9 pe-3 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={sectionUsers.length === 0}
                onClick={() =>
                  exportCredentialsWord(
                    sectionUsers.map(buildBadgeRecordFromUser),
                    getBadgeExportOptions(activeSectionRole)
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <FileText className="h-4 w-4 text-blue-700" />
                <span>{t.common.exportWord}</span>
              </button>

              <button
                type="button"
                disabled={sectionUsers.length === 0}
                onClick={() =>
                  exportCredentialsExcel(
                    sectionUsers.map(buildBadgeRecordFromUser),
                    `zanst-${activeSectionRole}-credentials.xls`
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
                <span>{t.common.exportExcel}</span>
              </button>

              <button
                type="button"
                disabled={sectionUsers.length === 0}
                onClick={() =>
                  exportBadgesPdf(
                    sectionUsers.map(buildBadgeRecordFromUser),
                    getBadgeExportOptions(activeSectionRole)
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Download className="h-4 w-4 text-red-700" />
                <span>{t.common.exportPdf}</span>
              </button>

              <button
                type="button"
                disabled={sectionUsers.length === 0}
                onClick={() =>
                  exportBadgesSheetPng(
                    sectionUsers.map(buildBadgeRecordFromUser),
                    getBadgeExportOptions(activeSectionRole)
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <ImageIcon className="h-4 w-4 text-violet-700" />
                <span>{t.common.exportImage}</span>
              </button>

              <button
                type="button"
                disabled={sectionUsers.length === 0}
                onClick={handlePrintBadges}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Printer className="h-4 w-4 text-slate-700" />
                <span>{t.admin.printBadges}</span>
              </button>

              <button
                type="button"
                onClick={handleRegenerateAllCreds}
                disabled={busy || users.length <= 1}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-4 w-4" />
                <span>{t.admin.regenerateAllCreds}</span>
              </button>

              <button
                type="button"
                onClick={() => setBulkModalRole(activeSectionRole)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Upload className="h-4 w-4" />
                <span>{t.common.importCsv}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setAutoCreateCreds(true);
                  setNewUserForm((p) => ({
                    ...p,
                    departmentId: departments[0]?.id || '',
                    assignedSubjectIds: [],
                    studentCode: '',
                  }));
                  setAddModalRole(activeSectionRole);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>{sectionAddButtonLabel}</span>
              </button>
            </div>
          </div>

          {/* VIEW MODE 1: TABLE VIEW */}
          {roleViewMode === 'table' && (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-start text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-3 text-start">{t.roles[activeSectionRole]}</th>
                    <th className="px-4 py-3 text-start">{t.auth.username}</th>
                    <th className="px-4 py-3 text-start">{t.auth.password}</th>
                    <th className="px-4 py-3 text-start">
                      {t.admin.departments} / {t.admin.subjects}
                    </th>
                    <th className="px-4 py-3 text-start">{t.common.status}</th>
                    <th className="no-print px-4 py-3 text-end">{t.common.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sectionUsers.map((u) => {
                    const vaultPassword = passwordVault[u.id];
                    const isRevealed = Boolean(revealedUserIds[u.id]);
                    const isUserMain = Boolean(u.isMainAdmin || u.id === 'usr-admin-1');

                    return (
                      <tr key={u.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-medium text-slate-900">
                          <div className="flex items-center gap-2">
                            <span>{u.fullName}</span>
                            {isUserMain && (
                              <span className="text-[11px] font-semibold text-blue-700">
                                ({t.roles.mainAdmin})
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-mono text-slate-500" dir="ltr">
                            {u.email}
                            {u.studentCode ? ` · ${u.studentCode}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-blue-700" dir="ltr">
                          <div className="inline-flex items-center gap-1.5">
                            <span>@{u.username}</span>
                            <button
                              type="button"
                              onClick={() => handleCopyText(`u-${u.id}`, u.username)}
                              className="no-print text-slate-400 hover:text-slate-700"
                              title="Copy username"
                            >
                              {copiedId === `u-${u.id}` ? (
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs" dir="ltr">
                          {vaultPassword ? (
                            <div className="inline-flex items-center gap-1.5">
                              <span className="font-semibold text-slate-900">
                                {isRevealed ? vaultPassword : '••••••••••'}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setRevealedUserIds((p) => ({ ...p, [u.id]: !p[u.id] }))
                                }
                                className="no-print text-slate-400 hover:text-slate-700"
                                title="Show/Hide password"
                              >
                                {isRevealed ? (
                                  <EyeOff className="h-3.5 w-3.5" />
                                ) : (
                                  <Eye className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCopyText(`p-${u.id}`, vaultPassword)}
                                className="no-print text-slate-400 hover:text-slate-700"
                                title="Copy password"
                              >
                                {copiedId === `p-${u.id}` ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          ) : (
                            <span className="text-slate-400">{t.admin.encryptedHidden}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          <div>{deptNameById(u.departmentId)}</div>
                          {u.role === 'teacher' && (
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {(u.assignedSubjectIds || [])
                                .map((sid) => subjectMap.get(sid)?.name || sid)
                                .join(' · ') || '—'}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {u.status === 'active' ? (
                            <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                              <UserCheck className="h-3.5 w-3.5" />
                              {t.common.active}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-medium text-red-700">
                              <UserX className="h-3.5 w-3.5" />
                              {t.common.suspended}
                            </span>
                          )}
                        </td>
                        <td className="no-print px-4 py-3 text-end">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {u.role === 'teacher' && (
                              <button
                                onClick={() => {
                                  setEditingTeacherSubjects(u);
                                  setSelectedSubjectIds(u.assignedSubjectIds || []);
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                              >
                                <BookOpen className="h-3.5 w-3.5" />
                                <span>{t.admin.assignedSubjects}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                exportSingleBadgePng(
                                  buildBadgeRecordFromUser(u),
                                  getBadgeExportOptions(activeSectionRole)
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-violet-700 hover:bg-violet-50 whitespace-nowrap shrink-0"
                            >
                              <CreditCard className="h-3.5 w-3.5" />
                              <span>PNG</span>
                            </button>
                            <button
                              onClick={() => handleRegenerateUserCreds(u)}
                              disabled={busy}
                              className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50/70 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100 whitespace-nowrap shrink-0"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              <span>{t.admin.regeneratePassword}</span>
                            </button>
                            <button
                              onClick={() => {
                                setEditingCredUser(u);
                                setCredForm({
                                  username: u.username,
                                  password: generateEnglishPassword(10),
                                });
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                              <span>{t.common.edit}</span>
                            </button>
                            <button
                              onClick={() => handleToggleUserStatus(u.id)}
                              disabled={busy || u.id === currentUser.id || isUserMain}
                              className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
                            >
                              {u.status === 'active' ? t.common.suspended : t.common.active}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {sectionUsers.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">
                        {t.common.noData}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* VIEW MODE 2: PRINTABLE CREDENTIAL BADGE CARDS */}
          {roleViewMode === 'badges' && (
            <div className="space-y-4">
              <div className="hidden print:block text-sm font-bold text-slate-900 pb-2 border-b border-slate-300">
                {t.brand} — {t.admin.badgesTitle} ({t.nav[`${activeSectionRole}s` as 'admins' | 'teachers' | 'students']})
              </div>
              <div
                className={`grid grid-cols-1 gap-4 ${
                  printSettings.orientation === 'landscape'
                    ? 'sm:grid-cols-2 lg:grid-cols-3 print:grid-cols-3'
                    : 'sm:grid-cols-2 print:grid-cols-2'
                }`}
              >
                {sectionUsers.map((u) => {
                  const rec = buildBadgeRecordFromUser(u);
                  const headerBg =
                    u.role === 'admin'
                      ? 'bg-slate-800'
                      : u.role === 'teacher'
                        ? 'bg-teal-700'
                        : 'bg-blue-700';

                  return (
                    <article
                      key={u.id}
                      className="print-badge-card overflow-hidden rounded-xl border-2 border-slate-300 bg-white flex flex-col justify-between"
                    >
                      <div
                        className={`${headerBg} px-4 py-2.5 text-white flex items-center justify-between gap-2`}
                      >
                        <span className="text-xs font-bold">{t.brand}</span>
                        <span className="text-xs font-semibold">{rec.roleLabel}</span>
                      </div>

                      <div className="p-4 space-y-3">
                        <div>
                          <h3 className="text-base font-bold text-slate-900">{rec.fullName}</h3>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {[rec.departmentName, rec.studentCode, rec.subjectsText]
                              .filter(Boolean)
                              .join(' · ') || rec.email}
                          </p>
                        </div>

                        <div className="rounded-lg border border-slate-200 bg-slate-50 divide-y divide-slate-200 text-xs">
                          <div className="flex items-center justify-between gap-2 px-3 py-2">
                            <span className="text-slate-500">{t.auth.username}</span>
                            <span
                              dir="ltr"
                              className="font-mono font-bold text-blue-700 text-sm"
                            >
                              @{rec.username}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 px-3 py-2">
                            <span className="text-slate-500">{t.auth.password}</span>
                            <span
                              dir="ltr"
                              className={`font-mono font-bold text-sm ${
                                passwordVault[u.id] ? 'text-slate-900' : 'text-amber-700'
                              }`}
                            >
                              {rec.password}
                            </span>
                          </div>
                        </div>

                        <div className="no-print flex flex-wrap items-center justify-end gap-2 pt-1">
                          {!passwordVault[u.id] && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleRegenerateUserCreds(u)}
                              className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              <span>{t.admin.regeneratePassword}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              exportSingleBadgePng(rec, getBadgeExportOptions(activeSectionRole))
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <ImageIcon className="h-3.5 w-3.5 text-violet-700" />
                            <span>{t.admin.downloadBadgeImage}</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
                {sectionUsers.length === 0 && (
                  <div className="col-span-full rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                    {t.common.noData}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* AUDIT LOGS */}
      {activeTab === 'audit' && (
        <div className="space-y-4">
          <div className="no-print flex flex-wrap items-center justify-between gap-3">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 start-3 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder={t.common.search}
                className="rounded-lg border border-slate-200 bg-white py-2 ps-9 pe-3 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(['all', 'auth', 'admin', 'exam', 'security', 'grading'] as const).map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setAuditCategory(cat)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      auditCategory === cat
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {cat === 'all' ? t.common.all : cat.toUpperCase()}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Printer className="h-4 w-4" />
                <span>{t.common.printPdf}</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-start text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-start">{t.admin.timestamp}</th>
                  <th className="px-4 py-3 text-start">{t.admin.actor}</th>
                  <th className="px-4 py-3 text-start">{t.admin.action}</th>
                  <th className="px-4 py-3 text-start">{t.admin.target}</th>
                  <th className="px-4 py-3 text-start">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAudit.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums" dir="ltr">
                      {new Date(log.timestamp).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium text-slate-900">
                      {log.actorName}{' '}
                      <span className="font-normal text-slate-500">
                        · {t.roles[log.actorRole]}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs font-medium text-slate-800">
                      {log.category === 'security' ? (
                        <span className="inline-flex items-center gap-1 text-red-700">
                          <ShieldAlert className="h-3.5 w-3.5" />
                          {log.action}
                        </span>
                      ) : (
                        log.action
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">{log.target}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{log.details}</td>
                  </tr>
                ))}
                {filteredAudit.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500">
                      {t.common.noData}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Role-Locked Add User Modal */}
      {addModalRole && isMainAdmin && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[92vh] w-full max-w-lg flex-col rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h3 className="text-base font-semibold text-slate-900">
                {addModalRole === 'admin'
                  ? t.admin.addAdmin
                  : addModalRole === 'teacher'
                    ? t.admin.addTeacher
                    : t.admin.addStudent}
              </h3>
              <button
                onClick={() => setAddModalRole(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreateUser} className="overflow-y-auto p-6 space-y-3.5">
              <input
                type="text"
                required
                value={newUserForm.fullName}
                onChange={(e) => setNewUserForm((p) => ({ ...p, fullName: e.target.value }))}
                placeholder="ناوی تەواو"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
              <input
                type="email"
                required
                dir="ltr"
                value={newUserForm.email}
                onChange={(e) => setNewUserForm((p) => ({ ...p, email: e.target.value }))}
                placeholder="email@zanst.edu.krd"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />

              <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoCreateCreds}
                    onChange={(e) => setAutoCreateCreds(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-700"
                  />
                  <Sparkles className="h-3.5 w-3.5 text-blue-700 shrink-0" />
                  <span>{t.admin.autoCreateByApp}</span>
                </label>

                {!autoCreateCreds && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">
                        {t.admin.usernameLabel}
                      </label>
                      <input
                        type="text"
                        required
                        dir="ltr"
                        value={newUserForm.username}
                        onChange={(e) =>
                          setNewUserForm((p) => ({ ...p, username: e.target.value }))
                        }
                        placeholder="username_en"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">
                        {t.admin.passwordLabel}
                      </label>
                      <input
                        type="text"
                        required
                        dir="ltr"
                        value={newUserForm.password}
                        onChange={(e) =>
                          setNewUserForm((p) => ({ ...p, password: e.target.value }))
                        }
                        placeholder="Pass@2026"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs"
                      />
                    </div>
                  </div>
                )}
              </div>

              {departments.length > 0 && (
                <select
                  value={newUserForm.departmentId}
                  onChange={(e) =>
                    setNewUserForm((p) => ({ ...p, departmentId: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              )}

              {addModalRole === 'student' && (
                <input
                  type="text"
                  dir="ltr"
                  value={newUserForm.studentCode}
                  onChange={(e) =>
                    setNewUserForm((p) => ({ ...p, studentCode: e.target.value }))
                  }
                  placeholder="STD-101"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono"
                />
              )}

              {addModalRole === 'teacher' && subjects.length > 0 && (
                <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                  <p className="text-xs font-semibold text-slate-700">
                    {t.admin.assignedSubjects}
                  </p>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {subjects.map((sub) => {
                      const checked = newUserForm.assignedSubjectIds.includes(sub.id);
                      return (
                        <label
                          key={sub.id}
                          className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setNewUserForm((p) => ({
                                ...p,
                                assignedSubjectIds: checked
                                  ? p.assignedSubjectIds.filter((id) => id !== sub.id)
                                  : [...p.assignedSubjectIds, sub.id],
                              }))
                            }
                          />
                          <span>{sub.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddModalRole(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
                >
                  {t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit / Reset Credentials Modal */}
      {editingCredUser && isMainAdmin && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {t.admin.resetPassword} — {editingCredUser.fullName}
              </h3>
              <button
                onClick={() => setEditingCredUser(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveCredentials} className="space-y-3">
              <div>
                <label className="block text-xs text-slate-600 mb-1">
                  {t.admin.usernameLabel}
                </label>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={credForm.username}
                  onChange={(e) => setCredForm((p) => ({ ...p, username: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">
                  {t.admin.passwordLabel}
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    dir="ltr"
                    value={credForm.password}
                    onChange={(e) => setCredForm((p) => ({ ...p, password: e.target.value }))}
                    placeholder="New English password"
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setCredForm((p) => ({ ...p, password: generateEnglishPassword(10) }))
                    }
                    className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-blue-700 hover:bg-blue-50 whitespace-nowrap shrink-0"
                  >
                    {t.admin.autoGenerateCreds}
                  </button>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingCredUser(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
                >
                  {t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Teacher Assigned Subjects Modal */}
      {editingTeacherSubjects && isMainAdmin && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {t.admin.assignedSubjects} — {editingTeacherSubjects.fullName}
              </h3>
              <button
                onClick={() => setEditingTeacherSubjects(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {subjects.map((sub) => {
                const checked = selectedSubjectIds.includes(sub.id);
                return (
                  <label
                    key={sub.id}
                    className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2.5 text-sm cursor-pointer hover:bg-slate-50"
                  >
                    <span>{sub.name}</span>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedSubjectIds((prev) =>
                          checked ? prev.filter((id) => id !== sub.id) : [...prev, sub.id]
                        )
                      }
                    />
                  </label>
                );
              })}
              {subjects.length === 0 && (
                <p className="py-4 text-center text-xs text-slate-400">{t.common.noData}</p>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingTeacherSubjects(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveTeacherSubjects}
                className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
              >
                {t.common.save}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Role-Locked Bulk CSV Import Modal */}
      {bulkModalRole && isMainAdmin && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {t.admin.bulkImportTitle} ({t.roles[bulkModalRole]})
              </h3>
              <button
                onClick={() => setBulkModalRole(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">{t.admin.bulkImportHint}</p>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleCsvFileUpload}
              className="block w-full text-xs text-slate-600 file:me-3 file:rounded-lg file:border file:border-slate-200 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-700"
            />
            <textarea
              rows={6}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              dir="ltr"
              placeholder={
                bulkModalRole === 'student'
                  ? 'Full Name,email@domain.com,STD-101'
                  : 'Full Name,email@domain.com'
              }
              className="w-full rounded-lg border border-slate-200 p-3 font-mono text-xs focus:border-blue-600 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBulkModalRole(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                onClick={handleBulkImport}
                disabled={busy}
                className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
              >
                {t.common.importCsv}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Generated Credentials & Badge Export Modal (Main Admin Only) */}
      {generatedCredsModal && isMainAdmin && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex max-h-[88vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {t.admin.generatedCredsTitle}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{t.admin.generatedCredsNote}</p>
              </div>
              <button
                onClick={() => setGeneratedCredsModal(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="overflow-y-auto p-6">
              <table className="w-full text-start text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2 text-start">{t.admin.actor}</th>
                    <th className="px-3 py-2 text-start">{t.switchRole}</th>
                    <th className="px-3 py-2 text-start">{t.auth.username}</th>
                    <th className="px-3 py-2 text-start">{t.auth.password}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {generatedCredsModal.map((c, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-medium text-slate-900">{c.fullName}</td>
                      <td className="px-3 py-2 text-slate-600">{t.roles[c.role]}</td>
                      <td className="px-3 py-2 font-mono font-semibold text-blue-700" dir="ltr">
                        {c.username}
                      </td>
                      <td className="px-3 py-2 font-mono font-semibold text-slate-900" dir="ltr">
                        {c.password}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-6 py-4">
              <button
                type="button"
                onClick={() =>
                  exportCredentialsWord(
                    buildBadgeRecordsFromGenerated(generatedCredsModal),
                    getBadgeExportOptions(activeSectionRole)
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <FileText className="h-4 w-4 text-blue-700" />
                <span>{t.common.exportWord}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  exportCredentialsExcel(
                    buildBadgeRecordsFromGenerated(generatedCredsModal),
                    'zanst-credentials.xls'
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
                <span>{t.common.exportExcel}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  exportBadgesPdf(
                    buildBadgeRecordsFromGenerated(generatedCredsModal),
                    getBadgeExportOptions(activeSectionRole)
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-4 w-4 text-red-700" />
                <span>{t.common.exportPdf}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  exportBadgesSheetPng(
                    buildBadgeRecordsFromGenerated(generatedCredsModal),
                    getBadgeExportOptions(activeSectionRole)
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <ImageIcon className="h-4 w-4 text-violet-700" />
                <span>{t.common.exportImage}</span>
              </button>
              <button
                type="button"
                onClick={() => setGeneratedCredsModal(null)}
                className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800"
              >
                {t.common.close}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
