import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowUpRight,
  BookOpen,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Database,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Table as TableIcon,
  Trash2,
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
import { computeInstitutionStudentAnalytics } from '../lib/analyticsEngine';
import {
  BadgeExportOptions,
  CredentialBadgeRecord,
  exportBadgesPdf,
  exportBadgesSheetPng,
  exportCredentialsExcel,
  exportCredentialsWord,
  exportSingleBadgePng,
  exportStudentAnalyticsCsv,
  exportStudentAnalyticsExcel,
} from '../lib/exportUtils';
import {
  downloadAcademicTemplateExcel,
  downloadAcademicTemplateWord,
  downloadUsersTemplateExcel,
  downloadUsersTemplateWord,
  extractMatrixFromFile,
  parseAcademicMatrix,
  ParsedAcademicRow,
  ParsedBulkUserRow,
  parseUsersMatrix,
} from '../lib/spreadsheetImport';
import {
  DEFAULT_INSTITUTION_SETTINGS,
  mergeInstitutionSettings,
} from '../lib/weightedGradebook';
import {
  AcademicStage,
  AcademicYear,
  Announcement,
  AttendanceRecord,
  AuditCategory,
  AuditLog,
  ClassSection,
  Department,
  Exam,
  GeneratedCredential,
  GradingScaleBand,
  InstitutionLevel,
  InstitutionSettings,
  PrintSettings,
  Question,
  Subject,
  Submission,
  SystemDatabase,
  User,
  UserRole,
} from '../types/schema';
import { AnalyticsReportPanel } from './AnalyticsReportPanel';

interface AdminDashboardProps {
  t: TranslationDict;
  dir: 'rtl' | 'ltr';
  printSettings: PrintSettings;
  currentUser: User;
  activeTab: string;
  onTabChange: (tab: string) => void;
  academicYears: AcademicYear[];
  departments: Department[];
  stages: AcademicStage[];
  sections: ClassSection[];
  subjects: Subject[];
  users: User[];
  questions: Question[];
  exams: Exam[];
  submissions: Submission[];
  passwordVault: Record<string, string>;
  initialGeneratedCredentials?: GeneratedCredential[] | null;
  onClearInitialGeneratedCredentials?: () => void;
  auditLogs: AuditLog[];
  institutionSettings?: InstitutionSettings;
  attendanceRecords?: AttendanceRecord[];
  announcements?: Announcement[];
  onDataUpdate: (patch: {
    academicYears?: AcademicYear[];
    departments?: Department[];
    stages?: AcademicStage[];
    sections?: ClassSection[];
    subjects?: Subject[];
    users?: User[];
    questions?: Question[];
    exams?: Exam[];
    submissions?: Submission[];
    attendanceRecords?: AttendanceRecord[];
    passwordVault?: Record<string, string>;
    auditLogs?: AuditLog[];
    institutionSettings?: InstitutionSettings;
    announcements?: Announcement[];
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
  stages,
  sections,
  subjects,
  users,
  questions,
  exams,
  submissions,
  passwordVault,
  initialGeneratedCredentials,
  onClearInitialGeneratedCredentials,
  auditLogs,
  institutionSettings,
  attendanceRecords = [],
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

  // Unified Teacher Scope / Student Placement modal
  const [editingPlacementUser, setEditingPlacementUser] = useState<User | null>(null);
  const [placementForm, setPlacementForm] = useState({
    departmentId: '',
    stageId: '',
    sectionId: '',
    assignedSubjectIds: [] as string[],
    assignedStageIds: [] as string[],
    assignedSectionIds: [] as string[],
    accommodationExtraPercent: 0,
    accommodationNote: '',
  });

  // Delete & Bulk Transfer state (Main Admin only)
  const [deleteTargetUser, setDeleteTargetUser] = useState<User | null>(null);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferForm, setTransferForm] = useState({
    departmentId: '',
    stageId: '',
    sectionId: '',
    assignedStageIds: [] as string[],
    assignedSectionIds: [] as string[],
    mode: 'replace' as 'replace' | 'add',
  });

  // Bulk Academic Excel/Word modal
  const [showAcademicBulkModal, setShowAcademicBulkModal] = useState(false);
  const [academicBulkRows, setAcademicBulkRows] = useState<ParsedAcademicRow[]>([]);
  const [academicBulkFilename, setAcademicBulkFilename] = useState('');

  // Bulk Users Excel/Word/CSV state
  const [bulkFileRows, setBulkFileRows] = useState<ParsedBulkUserRow[] | null>(null);
  const [bulkFileName, setBulkFileName] = useState('');
  const [bulkFallbackDeptId, setBulkFallbackDeptId] = useState(departments[0]?.id || '');
  const [bulkFallbackStageId, setBulkFallbackStageId] = useState('');
  const [bulkFallbackSectionId, setBulkFallbackSectionId] = useState('');

  // End-of-Year Student Stage Promotion Wizard
  const [showPromoteModal, setShowPromoteModal] = useState(false);
  const [promoSourceDeptId, setPromoSourceDeptId] = useState(departments[0]?.id || '');
  const [promoSourceStageId, setPromoSourceStageId] = useState('');
  const [promoPassedOnly, setPromoPassedOnly] = useState(false);
  const [promoMinAvg, setPromoMinAvg] = useState(0);
  const [promoTargetYearName, setPromoTargetYearName] = useState('');
  const [promoSelectedIds, setPromoSelectedIds] = useState<string[]>([]);
  const [promoAction, setPromoAction] = useState<'promote' | 'graduate'>('promote');
  const [promoTargetDeptId, setPromoTargetDeptId] = useState(departments[0]?.id || '');
  const [promoTargetStageId, setPromoTargetStageId] = useState('');
  const [promoTargetSectionId, setPromoTargetSectionId] = useState('');

  // Full JSON Database Backup & Restore state (Main Admin only)
  const [backupBusy, setBackupBusy] = useState(false);
  const [pendingRestorePayload, setPendingRestorePayload] = useState<{
    filename: string;
    payload: { data?: Partial<SystemDatabase> } & Partial<SystemDatabase>;
    deptCount: number;
    userCount: number;
    questionCount: number;
    examCount: number;
  } | null>(null);

  // Institution Branding, Grading Scale & Weights state (Main Admin only)
  const [settingsForm, setSettingsForm] = useState<InstitutionSettings>(() =>
    mergeInstitutionSettings(institutionSettings || DEFAULT_INSTITUTION_SETTINGS)
  );

  useEffect(() => {
    setSettingsForm(mergeInstitutionSettings(institutionSettings || DEFAULT_INSTITUTION_SETTINGS));
  }, [institutionSettings]);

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
    stageId: stages.find((st) => st.departmentId === (departments[0]?.id || ''))?.id || '',
    sectionId: '',
    studentCode: '',
    assignedSubjectIds: [] as string[],
    assignedStageIds: [] as string[],
    assignedSectionIds: [] as string[],
    accommodationExtraPercent: 0,
    accommodationNote: '',
  });
  const [csvText, setCsvText] = useState('');

  // Academic inline forms
  const [yearName, setYearName] = useState('');
  const [deptForm, setDeptForm] = useState({
    name: '',
    code: '',
    headName: '',
    institutionLevel: 'university' as InstitutionLevel,
  });
  const [stageForm, setStageForm] = useState({
    name: '',
    code: '',
    departmentId: departments[0]?.id || '',
    orderIndex: 1,
  });
  const [sectionForm, setSectionForm] = useState({
    name: '',
    code: '',
    departmentId: departments[0]?.id || '',
    stageId: stages.find((st) => st.departmentId === (departments[0]?.id || ''))?.id || '',
  });
  const [subForm, setSubForm] = useState({
    name: '',
    code: '',
    departmentId: departments[0]?.id || '',
    stageId: '',
    academicYearId: academicYears.find((y) => y.isActive)?.id || academicYears[0]?.id || '',
  });

  // Inline editing states for academic structure
  const [editingDept, setEditingDept] = useState<{
    id: string;
    name: string;
    code: string;
    headName: string;
    institutionLevel: InstitutionLevel;
  } | null>(null);
  const [editingStage, setEditingStage] = useState<{
    id: string;
    name: string;
    code: string;
    departmentId: string;
    orderIndex: number;
  } | null>(null);
  const [editingSection, setEditingSection] = useState<{
    id: string;
    name: string;
    code: string;
    departmentId: string;
    stageId: string;
  } | null>(null);
  const [editingSubject, setEditingSubject] = useState<{
    id: string;
    name: string;
    code: string;
    departmentId: string;
    stageId: string;
  } | null>(null);

  useEffect(() => {
    if (departments.length > 0) {
      const firstDept = departments[0].id;
      if (!departments.some((d) => d.id === subForm.departmentId)) {
        setSubForm((p) => ({ ...p, departmentId: firstDept }));
      }
      if (!departments.some((d) => d.id === newUserForm.departmentId)) {
        setNewUserForm((p) => ({ ...p, departmentId: firstDept }));
      }
      if (!departments.some((d) => d.id === stageForm.departmentId)) {
        setStageForm((p) => ({ ...p, departmentId: firstDept }));
      }
      if (!departments.some((d) => d.id === sectionForm.departmentId)) {
        const matchedStage = stages.find((st) => st.departmentId === firstDept)?.id || '';
        setSectionForm((p) => ({ ...p, departmentId: firstDept, stageId: matchedStage }));
      }
      if (!departments.some((d) => d.id === bulkFallbackDeptId)) {
        setBulkFallbackDeptId(firstDept);
      }
    }
  }, [
    departments,
    stages,
    subForm.departmentId,
    newUserForm.departmentId,
    stageForm.departmentId,
    sectionForm.departmentId,
    bulkFallbackDeptId,
  ]);

  useEffect(() => {
    const validStages = stages.filter((st) => st.departmentId === sectionForm.departmentId);
    if (validStages.length > 0 && !validStages.some((st) => st.id === sectionForm.stageId)) {
      setSectionForm((p) => ({ ...p, stageId: validStages[0].id }));
    }
  }, [stages, sectionForm.departmentId, sectionForm.stageId]);

  useEffect(() => {
    if (academicYears.length > 0 && !academicYears.some((y) => y.id === subForm.academicYearId)) {
      const preferred = academicYears.find((y) => y.isActive)?.id || academicYears[0].id;
      setSubForm((p) => ({ ...p, academicYearId: preferred }));
    }
  }, [academicYears, subForm.academicYearId]);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const stageMap = useMemo(() => new Map(stages.map((s) => [s.id, s])), [stages]);
  const sectionMap = useMemo(() => new Map(sections.map((s) => [s.id, s])), [sections]);
  const deptNameById = (id?: string) => departments.find((d) => d.id === id)?.name || '—';
  const stageNameById = (id?: string) => stages.find((s) => s.id === id)?.name || '';
  const sectionNameById = (id?: string) => sections.find((s) => s.id === id)?.name || '';

  const scheduleWithClashes = useMemo(() => {
    const published = exams
      .filter((e) => e.status === 'published')
      .slice()
      .sort((a, b) => new Date(a.availableFrom).getTime() - new Date(b.availableFrom).getTime());

    const clashIds = new Set<string>();
    for (let i = 0; i < published.length; i++) {
      for (let j = i + 1; j < published.length; j++) {
        const a = published[i];
        const b = published[j];
        if (a.departmentId !== b.departmentId) continue;
        const stageOverlap =
          !a.targetStageId || !b.targetStageId || a.targetStageId === b.targetStageId;
        if (!stageOverlap) continue;
        const secA = a.targetSectionIds || [];
        const secB = b.targetSectionIds || [];
        const sectionOverlap =
          secA.length === 0 || secB.length === 0 || secA.some((sid) => secB.includes(sid));
        if (!sectionOverlap) continue;
        const aStart = new Date(a.availableFrom).getTime();
        const aEnd = new Date(a.availableUntil).getTime();
        const bStart = new Date(b.availableFrom).getTime();
        const bEnd = new Date(b.availableUntil).getTime();
        if (aStart < bEnd && bStart < aEnd) {
          clashIds.add(a.id);
          clashIds.add(b.id);
        }
      }
    }
    return { published, clashIds };
  }, [exams]);

  const studentAverageMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const u of users) {
      if (u.role !== 'student') continue;
      const subs = submissions.filter((s) => s.studentId === u.id && s.status !== 'in_progress');
      if (subs.length === 0) continue;
      const avg = subs.reduce((sum, s) => sum + (s.percentage || 0), 0) / subs.length;
      map.set(u.id, Math.round(avg * 10) / 10);
    }
    return map;
  }, [users, submissions]);

  const promotionCandidates = useMemo(() => {
    return users.filter((u) => {
      if (u.role !== 'student' || u.status !== 'active') return false;
      if (promoSourceDeptId && u.departmentId !== promoSourceDeptId) return false;
      if (promoSourceStageId && u.stageId !== promoSourceStageId) return false;
      const subs = submissions.filter((s) => s.studentId === u.id && s.status !== 'in_progress');
      if (promoPassedOnly && subs.length > 0 && !subs.some((s) => s.passed)) {
        return false;
      }
      if (promoMinAvg > 0) {
        const avg = studentAverageMap.get(u.id);
        if (avg === undefined || avg < promoMinAvg) return false;
      }
      return true;
    });
  }, [users, promoSourceDeptId, promoSourceStageId, promoPassedOnly, promoMinAvg, submissions, studentAverageMap]);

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

  useEffect(() => {
    setSelectedUserIds([]);
  }, [activeSectionRole]);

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
    const stuPlacement =
      u.role === 'student'
        ? [stageNameById(u.stageId), sectionNameById(u.sectionId)].filter(Boolean).join(' · ')
        : '';
    const deptCombined = [u.departmentId ? deptNameById(u.departmentId) : '', stuPlacement]
      .filter(Boolean)
      .join(' · ');

    return {
      id: u.id,
      fullName: u.fullName,
      role: u.role,
      roleLabel: isUserMain ? t.roles.mainAdmin : t.roles[u.role],
      username: u.username,
      password: passwordVault[u.id] || `[${t.admin.encryptedHidden}]`,
      email: u.email,
      departmentName: deptCombined || undefined,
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

  const effectiveBrandName = institutionSettings?.institutionName?.trim() || t.brand;
  const effectiveBrandSubtitle =
    institutionSettings?.institutionSubtitle?.trim() || t.brandSubtitle;

  const institutionStudentAnalytics = useMemo(
    () =>
      computeInstitutionStudentAnalytics({
        users,
        departments,
        stages,
        sections,
        subjects,
        exams,
        submissions,
        attendanceRecords,
        institutionSettings,
      }),
    [
      users,
      departments,
      stages,
      sections,
      subjects,
      exams,
      submissions,
      attendanceRecords,
      institutionSettings,
    ]
  );

  const getBadgeExportOptions = (sectionRole?: UserRole | null): BadgeExportOptions => ({
    brandName: effectiveBrandName,
    brandSubtitle: effectiveBrandSubtitle,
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

  const handleLogoFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Please select an image file (PNG, JPG, WebP, or SVG).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const rawUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawUrl) return;
      if (file.type === 'image/svg+xml' && rawUrl.length <= 200_000) {
        setSettingsForm((prev) => ({ ...prev, institutionLogoUrl: rawUrl }));
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxDim = 240;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, w, h);
        const compressed = canvas.toDataURL('image/png');
        setSettingsForm((prev) => ({ ...prev, institutionLogoUrl: compressed }));
      };
      img.onerror = () => {
        setErrorMsg('Could not read the selected image.');
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleSaveInstitutionSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      const cleanScale: GradingScaleBand[] = settingsForm.gradingScale
        .map((band) => ({
          label: band.label.trim() || 'A',
          minPercent: Math.max(0, Math.min(100, Number(band.minPercent) || 0)),
          gpaPoints: Math.max(0, Math.min(10, Number(band.gpaPoints) || 0)),
        }))
        .sort((a, b) => b.minPercent - a.minPercent);
      const res = await apiClient.updateInstitutionSettings({
        institutionName: settingsForm.institutionName?.trim() || '',
        institutionSubtitle: settingsForm.institutionSubtitle?.trim() || '',
        institutionLogoUrl: settingsForm.institutionLogoUrl?.trim() || '',
        gradingScale: cleanScale,
        defaultWeights: {
          exam: Math.max(0, Number(settingsForm.defaultWeights.exam) || 0),
          quiz: Math.max(0, Number(settingsForm.defaultWeights.quiz) || 0),
          assignment: Math.max(0, Number(settingsForm.defaultWeights.assignment) || 0),
          attendance: Math.max(0, Number(settingsForm.defaultWeights.attendance) || 0),
        },
      });
      onDataUpdate({
        institutionSettings: res.institutionSettings,
        auditLogs: res.auditLogs,
      });
      setSuccessMsg(t.wave2.settingsSaved);
      setTimeout(() => setSuccessMsg(null), 3500);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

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
      setDeptForm({ name: '', code: '', headName: '', institutionLevel: deptForm.institutionLevel });
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditDept = async () => {
    if (!editingDept || !editingDept.name.trim() || !editingDept.code.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.updateDepartment(editingDept.id, {
        name: editingDept.name.trim(),
        code: editingDept.code.trim(),
        headName: editingDept.headName.trim(),
        institutionLevel: editingDept.institutionLevel,
      });
      onDataUpdate({ departments: res.departments, auditLogs: res.auditLogs });
      setEditingDept(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDept = async (id: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.deleteDepartment(id);
      onDataUpdate({
        departments: res.departments,
        stages: res.stages,
        sections: res.sections,
        subjects: res.subjects,
        auditLogs: res.auditLogs,
      });
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleAddStage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stageForm.name.trim() || !stageForm.departmentId) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.createStage({
        name: stageForm.name.trim(),
        code: stageForm.code.trim() || undefined,
        departmentId: stageForm.departmentId,
        orderIndex: Number(stageForm.orderIndex) || 1,
      });
      onDataUpdate({ stages: res.stages, auditLogs: res.auditLogs });
      setStageForm((p) => ({ ...p, name: '', code: '', orderIndex: p.orderIndex + 1 }));
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditStage = async () => {
    if (!editingStage || !editingStage.name.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.updateStage(editingStage.id, {
        name: editingStage.name.trim(),
        code: editingStage.code.trim(),
        departmentId: editingStage.departmentId,
        orderIndex: Number(editingStage.orderIndex) || 1,
      });
      onDataUpdate({ stages: res.stages, auditLogs: res.auditLogs });
      setEditingStage(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteStage = async (id: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.deleteStage(id);
      onDataUpdate({
        stages: res.stages,
        sections: res.sections,
        subjects: res.subjects,
        auditLogs: res.auditLogs,
      });
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleAddSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sectionForm.name.trim() || !sectionForm.departmentId || !sectionForm.stageId) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.createSection({
        name: sectionForm.name.trim(),
        code: sectionForm.code.trim() || undefined,
        departmentId: sectionForm.departmentId,
        stageId: sectionForm.stageId,
      });
      onDataUpdate({ sections: res.sections, auditLogs: res.auditLogs });
      setSectionForm((p) => ({ ...p, name: '', code: '' }));
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditSection = async () => {
    if (!editingSection || !editingSection.name.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.updateSection(editingSection.id, {
        name: editingSection.name.trim(),
        code: editingSection.code.trim(),
        departmentId: editingSection.departmentId,
        stageId: editingSection.stageId,
      });
      onDataUpdate({ sections: res.sections, auditLogs: res.auditLogs });
      setEditingSection(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSection = async (id: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.deleteSection(id);
      onDataUpdate({ sections: res.sections, auditLogs: res.auditLogs });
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
        name: subForm.name.trim(),
        code: subForm.code.trim(),
        departmentId: subForm.departmentId || departments[0]?.id,
        stageId: subForm.stageId || undefined,
        academicYearId: subForm.academicYearId || academicYears[0]?.id || '',
      });
      onDataUpdate({
        subjects: res.subjects,
        ...(res.academicYears ? { academicYears: res.academicYears } : {}),
        auditLogs: res.auditLogs,
      });
      setSubForm((prev) => ({ ...prev, name: '', code: '' }));
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditSubject = async () => {
    if (!editingSubject || !editingSubject.name.trim() || !editingSubject.code.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.updateSubject(editingSubject.id, {
        name: editingSubject.name.trim(),
        code: editingSubject.code.trim(),
        departmentId: editingSubject.departmentId,
        stageId: editingSubject.stageId || undefined,
      });
      onDataUpdate({ subjects: res.subjects, auditLogs: res.auditLogs });
      setEditingSubject(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSubject = async (id: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.deleteSubject(id);
      onDataUpdate({ subjects: res.subjects, auditLogs: res.auditLogs });
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleApplyPreset = async (level: InstitutionLevel) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.applyAcademicPreset(level);
      onDataUpdate({
        ...(res.academicYears ? { academicYears: res.academicYears } : {}),
        departments: res.departments,
        stages: res.stages,
        sections: res.sections,
        subjects: res.subjects,
        auditLogs: res.auditLogs,
      });
      setSuccessMsg(`${t.admin.levels[level]} ✓`);
      setTimeout(() => setSuccessMsg(null), 3500);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleAcademicFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    try {
      const matrix = await extractMatrixFromFile(file);
      const parsed = parseAcademicMatrix(matrix);
      setAcademicBulkRows(parsed);
      setAcademicBulkFilename(file.name);
      if (parsed.length === 0) {
        setErrorMsg(t.common.noData);
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleAcademicBulkSubmit = async () => {
    if (academicBulkRows.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.bulkImportAcademic({ rows: academicBulkRows });
      onDataUpdate({
        ...(res.academicYears ? { academicYears: res.academicYears } : {}),
        departments: res.departments,
        stages: res.stages,
        sections: res.sections,
        subjects: res.subjects,
        auditLogs: res.auditLogs,
      });
      setShowAcademicBulkModal(false);
      setAcademicBulkRows([]);
      setAcademicBulkFilename('');
      setSuccessMsg(`${t.admin.importSuccess} (${res.added})`);
      setTimeout(() => setSuccessMsg(null), 4000);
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
        stageId: addModalRole === 'student' ? newUserForm.stageId || undefined : undefined,
        sectionId: addModalRole === 'student' ? newUserForm.sectionId || undefined : undefined,
        academicYearId: academicYears.find((y) => y.isActive)?.id,
        studentCode: addModalRole === 'student' ? newUserForm.studentCode : undefined,
        assignedSubjectIds:
          addModalRole === 'teacher' ? newUserForm.assignedSubjectIds : undefined,
        assignedStageIds:
          addModalRole === 'teacher' ? newUserForm.assignedStageIds : undefined,
        assignedSectionIds:
          addModalRole === 'teacher' ? newUserForm.assignedSectionIds : undefined,
        accommodationExtraPercent:
          addModalRole === 'student' && newUserForm.accommodationExtraPercent > 0
            ? newUserForm.accommodationExtraPercent
            : undefined,
        accommodationNote:
          addModalRole === 'student' && newUserForm.accommodationNote.trim()
            ? newUserForm.accommodationNote.trim()
            : undefined,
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
        stageId: stages.find((st) => st.departmentId === (departments[0]?.id || ''))?.id || '',
        sectionId: '',
        studentCode: '',
        assignedSubjectIds: [],
        assignedStageIds: [],
        assignedSectionIds: [],
        accommodationExtraPercent: 0,
        accommodationNote: '',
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

  const openPromotionWizard = () => {
    const firstDept = departments[0]?.id || '';
    const deptStages = stages
      .filter((st) => st.departmentId === firstDept)
      .sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0));
    setPromoSourceDeptId(firstDept);
    setPromoSourceStageId(deptStages[0]?.id || '');
    setPromoTargetDeptId(firstDept);
    setPromoTargetStageId(deptStages[1]?.id || deptStages[0]?.id || '');
    setPromoTargetSectionId('');
    setPromoPassedOnly(false);
    setPromoMinAvg(0);
    setPromoTargetYearName('');
    setPromoAction('promote');
    setPromoSelectedIds([]);
    setShowPromoteModal(true);
  };

  const handleRunPromotion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (promoSelectedIds.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      if (promoTargetYearName.trim()) {
        const existingYear = academicYears.find(
          (y) => y.name.trim().toLowerCase() === promoTargetYearName.trim().toLowerCase()
        );
        if (existingYear) {
          const actRes = await apiClient.activateAcademicYear(existingYear.id);
          onDataUpdate({ academicYears: actRes.academicYears });
        } else {
          const createRes = await apiClient.createAcademicYear({
            name: promoTargetYearName.trim(),
            startDate: new Date().toISOString().slice(0, 10),
            endDate: new Date(Date.now() + 300 * 86400_000).toISOString().slice(0, 10),
            isActive: true,
          });
          onDataUpdate({ academicYears: createRes.academicYears });
        }
      }
      const res = await apiClient.promoteStudents({
        studentIds: promoSelectedIds,
        targetDepartmentId: promoAction === 'promote' ? promoTargetDeptId || undefined : undefined,
        targetStageId: promoAction === 'promote' ? promoTargetStageId || undefined : undefined,
        targetSectionId: promoAction === 'promote' ? promoTargetSectionId || undefined : undefined,
        action: promoAction,
      });
      onDataUpdate({ users: res.users, auditLogs: res.auditLogs });
      setShowPromoteModal(false);
      setSuccessMsg(`${t.enhancements.rolloverDoneMsg}: ${res.promotedCount}`);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleExportFullBackup = async () => {
    setBackupBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const backup = await apiClient.downloadBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `zanstexam-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBackupBusy(false);
    }
  };

  const handlePickRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { data?: Partial<SystemDatabase> } & Partial<SystemDatabase>;
      const inner = (parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed) as Partial<SystemDatabase>;
      if (
        !Array.isArray(inner.departments) &&
        !Array.isArray(inner.questions) &&
        !Array.isArray(inner.exams)
      ) {
        throw new Error('Invalid backup JSON file');
      }
      setPendingRestorePayload({
        filename: file.name,
        payload: parsed,
        deptCount: inner.departments?.length || 0,
        userCount: inner.users?.length || 0,
        questionCount: inner.questions?.length || 0,
        examCount: inner.exams?.length || 0,
      });
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleConfirmRestoreBackup = async () => {
    if (!pendingRestorePayload) return;
    setBackupBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiClient.restoreBackup(pendingRestorePayload.payload);
      onDataUpdate({
        academicYears: res.academicYears,
        departments: res.departments,
        stages: res.stages,
        sections: res.sections,
        subjects: res.subjects,
        users: res.users,
        questions: res.questions,
        exams: res.exams,
        submissions: res.submissions,
        auditLogs: res.auditLogs,
        institutionSettings: res.institutionSettings,
        attendanceRecords: res.attendanceRecords,
        announcements: res.announcements,
        passwordVault: res.passwordVault,
      });
      setPendingRestorePayload(null);
      setSuccessMsg(t.enhancements.restoreSuccessMsg);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBackupBusy(false);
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

  const handleSaveUserPlacement = async () => {
    if (!editingPlacementUser) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.updateUserAssignments(editingPlacementUser.id, {
        departmentId: placementForm.departmentId || null,
        stageId:
          editingPlacementUser.role === 'student' ? placementForm.stageId || null : null,
        sectionId:
          editingPlacementUser.role === 'student' ? placementForm.sectionId || null : null,
        assignedSubjectIds:
          editingPlacementUser.role === 'teacher' ? placementForm.assignedSubjectIds : undefined,
        assignedStageIds:
          editingPlacementUser.role === 'teacher' ? placementForm.assignedStageIds : undefined,
        assignedSectionIds:
          editingPlacementUser.role === 'teacher' ? placementForm.assignedSectionIds : undefined,
        accommodationExtraPercent:
          editingPlacementUser.role === 'student'
            ? Number(placementForm.accommodationExtraPercent) || 0
            : undefined,
        accommodationNote:
          editingPlacementUser.role === 'student'
            ? placementForm.accommodationNote.trim() || null
            : undefined,
      });
      onDataUpdate({ users: res.users, auditLogs: res.auditLogs });
      setEditingPlacementUser(null);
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

  const handleConfirmDeleteUser = async () => {
    if (!deleteTargetUser) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.deleteUser(deleteTargetUser.id);
      onDataUpdate({
        users: res.users,
        passwordVault: res.passwordVault,
        auditLogs: res.auditLogs,
      });
      setSelectedUserIds((prev) => prev.filter((id) => id !== deleteTargetUser.id));
      setSuccessMsg(`${t.enhancements.deleteUserBtn}: ${deleteTargetUser.fullName} ✓`);
      setTimeout(() => setSuccessMsg(null), 3500);
      setDeleteTargetUser(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openBulkTransferModal = () => {
    if (selectedUserIds.length === 0) return;
    const firstUser = users.find((u) => u.id === selectedUserIds[0]);
    const defaultDept = firstUser?.departmentId || departments[0]?.id || '';
    const defaultStage = firstUser?.stageId || '';
    const defaultSection = firstUser?.sectionId || '';
    setTransferForm({
      departmentId: defaultDept,
      stageId: defaultStage,
      sectionId: defaultSection,
      assignedStageIds: [],
      assignedSectionIds: [],
      mode: 'replace',
    });
    setShowTransferModal(true);
  };

  const handleConfirmBulkTransfer = async () => {
    if (selectedUserIds.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const isTeacherTab = activeSectionRole === 'teacher';
      const res = await apiClient.bulkTransferUsers({
        userIds: selectedUserIds,
        departmentId: transferForm.departmentId || null,
        stageId: !isTeacherTab ? transferForm.stageId || null : null,
        sectionId: !isTeacherTab ? transferForm.sectionId || null : null,
        assignedStageIds: isTeacherTab ? transferForm.assignedStageIds : undefined,
        assignedSectionIds: isTeacherTab ? transferForm.assignedSectionIds : undefined,
        mode: isTeacherTab ? transferForm.mode : 'replace',
      });
      onDataUpdate({ users: res.users, auditLogs: res.auditLogs });
      setShowTransferModal(false);
      setSelectedUserIds([]);
      setSuccessMsg(`${t.enhancements.transferSuccessToast} ${res.transferredCount}`);
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const parsedTextBulkRows = useMemo(() => {
    if (!bulkModalRole || !csvText.trim()) return [];
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const matrix = lines.map((line) => {
      if (line.includes('\t')) return line.split('\t').map((c) => c.trim());
      if (line.includes(';')) return line.split(';').map((c) => c.trim());
      return line.split(',').map((c) => c.trim());
    });
    return parseUsersMatrix(matrix, bulkModalRole);
  }, [csvText, bulkModalRole]);

  const effectiveBulkUserRows = bulkFileRows || parsedTextBulkRows;

  const handleBulkImport = async () => {
    if (!bulkModalRole) return;
    if (effectiveBulkUserRows.length === 0) {
      setErrorMsg('No valid rows found.');
      return;
    }

    for (const r of effectiveBulkUserRows) {
      if (r.username && !isValidEnglishUsername(r.username)) {
        setErrorMsg(`${t.admin.englishOnlyHint} (${r.username})`);
        return;
      }
      if (r.password && !isValidEnglishPassword(r.password)) {
        setErrorMsg(`${t.admin.englishOnlyHint} (${r.fullName})`);
        return;
      }
    }

    const enrichedRows = effectiveBulkUserRows.map((r) => ({
      ...r,
      departmentId: !r.department && bulkFallbackDeptId ? bulkFallbackDeptId : undefined,
      stageId:
        !r.stage && r.role === 'student' && bulkFallbackStageId
          ? bulkFallbackStageId
          : undefined,
      sectionId:
        !r.section && r.role === 'student' && bulkFallbackSectionId
          ? bulkFallbackSectionId
          : undefined,
      assignedStageIds:
        !r.stage && r.role === 'teacher' && bulkFallbackStageId
          ? [bulkFallbackStageId]
          : undefined,
      assignedSectionIds:
        !r.section && r.role === 'teacher' && bulkFallbackSectionId
          ? [bulkFallbackSectionId]
          : undefined,
    }));

    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.bulkImportUsers({ rows: enrichedRows });
      onDataUpdate({
        users: res.users,
        passwordVault: res.passwordVault,
        auditLogs: res.auditLogs,
      });
      setBulkModalRole(null);
      setCsvText('');
      setBulkFileRows(null);
      setBulkFileName('');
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

  const handleBulkUserFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !bulkModalRole) return;
    setErrorMsg(null);
    try {
      const matrix = await extractMatrixFromFile(file);
      const parsed = parseUsersMatrix(matrix, bulkModalRole);
      setBulkFileRows(parsed);
      setBulkFileName(file.name);
      if (parsed.length === 0) {
        setErrorMsg(t.common.noData);
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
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
    { id: 'analytics', label: t.nav.analytics },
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
      <div className="no-print flex flex-wrap items-center gap-1.5 border-b border-sky-200/80 pb-3">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => {
              setUserSearch('');
              onTabChange(tab.id);
            }}
            className={`whitespace-nowrap shrink-0 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              activeTab === tab.id
                ? 'bg-sky-600 text-white shadow-xs'
                : 'border border-sky-100 bg-white text-slate-700 hover:border-sky-300 hover:bg-sky-50/70'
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
                  className="rounded-xl border border-sky-200 bg-sky-50/75 p-5 text-start hover:border-sky-300 transition-colors"
                >
                  <p className="text-xs font-semibold text-sky-800">{t.nav.admins}</p>
                  <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                    {adminCount}
                  </p>
                  <p className="mt-1 text-xs text-sky-700 font-medium">{t.admin.addAdmin} →</p>
                </button>
                <button
                  type="button"
                  onClick={() => onTabChange('teachers')}
                  className="rounded-xl border border-emerald-200 bg-emerald-50/75 p-5 text-start hover:border-emerald-300 transition-colors"
                >
                  <p className="text-xs font-semibold text-emerald-800">{t.nav.teachers}</p>
                  <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                    {teacherCount}
                  </p>
                  <p className="mt-1 text-xs text-emerald-700 font-medium">{t.admin.addTeacher} →</p>
                </button>
                <button
                  type="button"
                  onClick={() => onTabChange('students')}
                  className="rounded-xl border border-violet-200 bg-violet-50/75 p-5 text-start hover:border-violet-300 transition-colors"
                >
                  <p className="text-xs font-semibold text-violet-800">{t.nav.students}</p>
                  <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                    {studentCount}
                  </p>
                  <p className="mt-1 text-xs text-violet-700 font-medium">{t.admin.addStudent} →</p>
                </button>
              </>
            ) : (
              <div className="rounded-xl border border-sky-200 bg-sky-50/75 p-5">
                <p className="text-xs font-semibold text-sky-800">{t.roles.admin}</p>
                <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">—</p>
                <p className="mt-1 text-xs text-slate-600">{currentUser.fullName}</p>
              </div>
            )}
            <button
              type="button"
              onClick={() => onTabChange('academic')}
              className="rounded-xl border border-amber-200 bg-amber-50/75 p-5 text-start hover:border-amber-300 transition-colors"
            >
              <p className="text-xs font-semibold text-amber-800">
                {t.admin.departmentsCount} / {t.admin.stages} / {t.admin.sections}
              </p>
              <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {departments.length} / {stages.length} / {sections.length}
              </p>
              <p className="mt-1 text-xs text-amber-800 font-medium">
                {subjects.length} {t.admin.subjects} · {academicYears.find((y) => y.isActive)?.name || '—'}
              </p>
            </button>
          </div>

          {/* Direct Institution-Wide Student Analytics Export Strip */}
          <div className="no-print flex flex-col gap-4 rounded-xl border border-indigo-200/80 bg-gradient-to-l from-indigo-50/75 via-white to-sky-50/70 p-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-indigo-950">
                {t.analytics.studentAnalyticsTitle}
              </h2>
              <p className="text-xs text-slate-600">
                {t.analytics.studentAnalyticsSubtitle}
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-slate-700 tabular-nums">
                <span>
                  {t.analytics.studentsAssessed}:{' '}
                  <strong className="font-mono text-slate-900">
                    {institutionStudentAnalytics.summary.studentsWithAttempts} /{' '}
                    {institutionStudentAnalytics.summary.totalStudents}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {t.analytics.institutionMean}:{' '}
                  <strong className="font-mono text-sky-800">
                    {institutionStudentAnalytics.summary.institutionMeanScore}%
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {t.analytics.avgGpa}:{' '}
                  <strong className="font-mono text-indigo-800">
                    {institutionStudentAnalytics.summary.avgGpa.toFixed(2)}
                  </strong>
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={institutionStudentAnalytics.rows.length === 0}
                onClick={() =>
                  exportStudentAnalyticsCsv(institutionStudentAnalytics, {
                    title: t.analytics.studentAnalyticsTitle,
                    brandName: effectiveBrandName,
                    scopeLabel: t.common.all,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3.5 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-50 disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{t.analytics.exportStudentCsv}</span>
              </button>
              <button
                type="button"
                disabled={institutionStudentAnalytics.rows.length === 0}
                onClick={() =>
                  exportStudentAnalyticsExcel(institutionStudentAnalytics, {
                    title: t.analytics.studentAnalyticsTitle,
                    brandName: effectiveBrandName,
                    scopeLabel: t.common.all,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>{t.analytics.exportStudentExcel}</span>
              </button>
              <button
                type="button"
                onClick={() => onTabChange('analytics')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <span>{t.nav.analytics}</span>
              </button>
            </div>
          </div>

          {/* Exam Schedule & Overlap / Clash Detector */}
          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
              <div className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-sky-700 shrink-0" />
                <h2 className="text-base font-semibold text-slate-900">
                  {t.enhancements.scheduleTitle}
                </h2>
              </div>
              {scheduleWithClashes.clashIds.size > 0 && (
                <span className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">
                  {t.enhancements.clashWarning} ({scheduleWithClashes.clashIds.size})
                </span>
              )}
            </div>
            <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
              {scheduleWithClashes.published.map((ex) => {
                const isClash = scheduleWithClashes.clashIds.has(ex.id);
                const subj = subjectMap.get(ex.subjectId);
                return (
                  <div
                    key={ex.id}
                    className={`flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-center sm:justify-between ${
                      isClash ? 'bg-amber-50/40' : ''
                    }`}
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                        <span>{ex.title}</span>
                        {isClash && (
                          <span className="rounded border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                            {t.enhancements.clashWarning}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600">
                        {[
                          subj?.name,
                          deptNameById(ex.departmentId),
                          ex.targetStageId ? stageNameById(ex.targetStageId) : null,
                          (ex.targetSectionIds || [])
                            .map((scid) => sectionNameById(scid))
                            .filter(Boolean)
                            .join('، ') || null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    <div dir="ltr" className="text-xs font-mono text-slate-600 tabular-nums shrink-0">
                      {new Date(ex.availableFrom).toLocaleString()} →{' '}
                      {new Date(ex.availableUntil).toLocaleString()}
                    </div>
                  </div>
                );
              })}
              {scheduleWithClashes.published.length === 0 && (
                <div className="px-5 py-8 text-center text-sm text-slate-400">
                  {t.common.noData}
                </div>
              )}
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

      {/* ANALYTICS & STATISTICAL REPORT */}
      {activeTab === 'analytics' && (
        <AnalyticsReportPanel
          t={t}
          scope="admin"
          departments={departments}
          stages={stages}
          sections={sections}
          subjects={subjects}
          questions={questions}
          exams={exams}
          submissions={submissions}
          users={users}
          attendanceRecords={attendanceRecords}
          institutionSettings={institutionSettings}
        />
      )}

      {/* ACADEMIC STRUCTURE */}
      {activeTab === 'academic' && (
        <div className="space-y-5">
          {/* Quick Presets + Excel/Word Bulk Import Bar */}
          <div className="no-print flex flex-col gap-3 rounded-xl border border-sky-200 bg-gradient-to-l from-sky-50/80 via-white to-indigo-50/70 p-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-sky-900 flex items-center gap-1.5">
                <GraduationCap className="h-4 w-4 text-sky-700 shrink-0" />
                <span>{t.admin.presetHint}</span>
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {(['basic', 'high_school', 'institute', 'university'] as InstitutionLevel[]).map(
                  (lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      disabled={busy}
                      onClick={() => handleApplyPreset(lvl)}
                      className="rounded-lg border border-sky-200 bg-white px-3 py-1.5 text-xs font-medium text-sky-800 hover:bg-sky-50 hover:border-sky-300 disabled:opacity-50 whitespace-nowrap"
                    >
                      + {t.admin.levels[lvl]}
                    </button>
                  )
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setAcademicBulkRows([]);
                  setAcademicBulkFilename('');
                  setShowAcademicBulkModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-700 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-4 w-4" />
                <span>{t.admin.bulkAcademicTitle}</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-sky-50 whitespace-nowrap"
              >
                <Printer className="h-4 w-4" />
                <span>{t.common.printPdf}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 xl:grid-cols-3">
            {/* 1. Academic Years (Sky) */}
            <section className="overflow-hidden rounded-xl border border-sky-200 bg-white flex flex-col">
              <div className="border-b border-sky-200 bg-sky-50/80 px-5 py-3.5">
                <h2 className="text-base font-bold text-sky-950">{t.admin.academicYears}</h2>
              </div>
              <div className="p-5 space-y-4">
                <form onSubmit={handleAddYear} className="no-print flex gap-2">
                  <input
                    type="text"
                    value={yearName}
                    onChange={(e) => setYearName(e.target.value)}
                    placeholder="٢٠٢٦ - ٢٠٢٧"
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-sky-600 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-2 text-sm font-medium text-white hover:bg-sky-700 whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{t.common.create}</span>
                  </button>
                </form>
                <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                  {academicYears.map((y) => (
                    <div key={y.id} className="flex items-center justify-between py-2.5">
                      <div>
                        <p className="text-sm font-medium text-slate-900">{y.name}</p>
                        <p className="text-xs text-slate-500 tabular-nums" dir="ltr">
                          {y.startDate} → {y.endDate}
                        </p>
                      </div>
                      {y.isActive ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {t.common.active}
                        </span>
                      ) : (
                        <button
                          onClick={() => handleActivateYear(y.id)}
                          className="no-print rounded-md border border-sky-200 px-2.5 py-1 text-xs font-medium text-sky-800 hover:bg-sky-50 whitespace-nowrap shrink-0"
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
              </div>
            </section>

            {/* 2. Departments / Branches (Indigo) */}
            <section className="overflow-hidden rounded-xl border border-indigo-200 bg-white flex flex-col">
              <div className="border-b border-indigo-200 bg-indigo-50/80 px-5 py-3.5 flex items-center justify-between">
                <h2 className="text-base font-bold text-indigo-950 flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-indigo-700" />
                  <span>{t.admin.departments}</span>
                </h2>
                <span className="text-xs font-bold text-indigo-800 tabular-nums">
                  {departments.length}
                </span>
              </div>
              <div className="p-5 space-y-4">
                <form onSubmit={handleAddDept} className="no-print space-y-2">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={deptForm.name}
                      onChange={(e) => setDeptForm((p) => ({ ...p, name: e.target.value }))}
                      placeholder={t.admin.departments}
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-600 focus:outline-none"
                    />
                    <select
                      value={deptForm.institutionLevel}
                      onChange={(e) =>
                        setDeptForm((p) => ({
                          ...p,
                          institutionLevel: e.target.value as InstitutionLevel,
                        }))
                      }
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800"
                    >
                      {(['basic', 'high_school', 'institute', 'university'] as InstitutionLevel[]).map(
                        (lvl) => (
                          <option key={lvl} value={lvl}>
                            {t.admin.levels[lvl]}
                          </option>
                        )
                      )}
                    </select>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={deptForm.code}
                      onChange={(e) => setDeptForm((p) => ({ ...p, code: e.target.value }))}
                      placeholder="Code (SCI)"
                      dir="ltr"
                      className="w-24 rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono focus:border-indigo-600 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={deptForm.headName}
                      onChange={(e) => setDeptForm((p) => ({ ...p, headName: e.target.value }))}
                      placeholder="سەرۆکی بەش / بەرپرس"
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-600 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{t.admin.addDepartment}</span>
                  </button>
                </form>
                <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                  {departments.map((d) => (
                    <div key={d.id} className="py-2.5">
                      {editingDept?.id === d.id ? (
                        <div className="space-y-2 rounded-lg bg-indigo-50/60 p-2.5">
                          <input
                            type="text"
                            value={editingDept.name}
                            onChange={(e) =>
                              setEditingDept((p) => (p ? { ...p, name: e.target.value } : p))
                            }
                            className="w-full rounded border border-indigo-200 bg-white px-2.5 py-1.5 text-xs"
                          />
                          <div className="flex gap-2">
                            <input
                              type="text"
                              dir="ltr"
                              value={editingDept.code}
                              onChange={(e) =>
                                setEditingDept((p) => (p ? { ...p, code: e.target.value } : p))
                              }
                              className="w-20 rounded border border-indigo-200 bg-white px-2 py-1 text-xs font-mono"
                            />
                            <select
                              value={editingDept.institutionLevel}
                              onChange={(e) =>
                                setEditingDept((p) =>
                                  p
                                    ? {
                                        ...p,
                                        institutionLevel: e.target.value as InstitutionLevel,
                                      }
                                    : p
                                )
                              }
                              className="min-w-0 flex-1 rounded border border-indigo-200 bg-white px-2 py-1 text-xs"
                            >
                              {(
                                ['basic', 'high_school', 'institute', 'university'] as InstitutionLevel[]
                              ).map((lvl) => (
                                <option key={lvl} value={lvl}>
                                  {t.admin.levels[lvl]}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingDept(null)}
                              className="rounded border border-slate-200 bg-white px-2.5 py-1 text-xs"
                            >
                              {t.common.cancel}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={handleSaveEditDept}
                              className="rounded bg-indigo-600 px-2.5 py-1 text-xs text-white"
                            >
                              {t.common.save}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-medium text-slate-900">
                              {d.name} <span className="text-slate-400">·</span>{' '}
                              <span className="font-mono text-xs text-indigo-700">{d.code}</span>
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {d.institutionLevel ? t.admin.levels[d.institutionLevel] : ''}
                              {d.institutionLevel && d.headName ? ' · ' : ''}
                              {d.headName}
                            </p>
                          </div>
                          <div className="no-print flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingDept({
                                  id: d.id,
                                  name: d.name,
                                  code: d.code,
                                  headName: d.headName || '',
                                  institutionLevel: d.institutionLevel || 'university',
                                })
                              }
                              className="rounded p-1 text-slate-400 hover:bg-indigo-50 hover:text-indigo-700"
                              title={t.common.edit}
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleDeleteDept(d.id)}
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                              title={t.common.delete}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                  {departments.length === 0 && (
                    <p className="py-4 text-center text-xs text-slate-400">{t.common.noData}</p>
                  )}
                </div>
              </div>
            </section>

            {/* 3. Academic Stages / Grades (Violet) */}
            <section className="overflow-hidden rounded-xl border border-violet-200 bg-white flex flex-col">
              <div className="border-b border-violet-200 bg-violet-50/80 px-5 py-3.5 flex items-center justify-between">
                <h2 className="text-base font-bold text-violet-950 flex items-center gap-2">
                  <Layers className="h-4 w-4 text-violet-700" />
                  <span>{t.admin.stages}</span>
                </h2>
                <span className="text-xs font-bold text-violet-800 tabular-nums">
                  {stages.length}
                </span>
              </div>
              <div className="p-5 space-y-4">
                <form onSubmit={handleAddStage} className="no-print space-y-2">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={stageForm.name}
                      onChange={(e) => setStageForm((p) => ({ ...p, name: e.target.value }))}
                      placeholder={t.admin.stageLabel}
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-violet-600 focus:outline-none"
                    />
                    <input
                      type="text"
                      dir="ltr"
                      value={stageForm.code}
                      onChange={(e) => setStageForm((p) => ({ ...p, code: e.target.value }))}
                      placeholder="G12"
                      className="w-20 rounded-lg border border-slate-200 px-2.5 py-2 text-sm font-mono focus:border-violet-600 focus:outline-none"
                    />
                  </div>
                  <select
                    value={stageForm.departmentId}
                    onChange={(e) =>
                      setStageForm((p) => ({ ...p, departmentId: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-violet-600 focus:outline-none"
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
                    className="w-full inline-flex items-center justify-center gap-1 rounded-lg bg-violet-600 px-3 py-2 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{t.admin.addStage}</span>
                  </button>
                </form>
                <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                  {stages.map((st) => (
                    <div key={st.id} className="py-2.5">
                      {editingStage?.id === st.id ? (
                        <div className="space-y-2 rounded-lg bg-violet-50/60 p-2.5">
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={editingStage.name}
                              onChange={(e) =>
                                setEditingStage((p) => (p ? { ...p, name: e.target.value } : p))
                              }
                              className="min-w-0 flex-1 rounded border border-violet-200 bg-white px-2.5 py-1.5 text-xs"
                            />
                            <input
                              type="text"
                              dir="ltr"
                              value={editingStage.code}
                              onChange={(e) =>
                                setEditingStage((p) => (p ? { ...p, code: e.target.value } : p))
                              }
                              className="w-16 rounded border border-violet-200 bg-white px-2 py-1 text-xs font-mono"
                            />
                          </div>
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingStage(null)}
                              className="rounded border border-slate-200 bg-white px-2.5 py-1 text-xs"
                            >
                              {t.common.cancel}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={handleSaveEditStage}
                              className="rounded bg-violet-600 px-2.5 py-1 text-xs text-white"
                            >
                              {t.common.save}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-medium text-slate-900">
                              {st.name} <span className="text-slate-400">·</span>{' '}
                              <span className="font-mono text-xs text-violet-700">{st.code}</span>
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {deptNameById(st.departmentId)}
                            </p>
                          </div>
                          <div className="no-print flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingStage({
                                  id: st.id,
                                  name: st.name,
                                  code: st.code,
                                  departmentId: st.departmentId,
                                  orderIndex: st.orderIndex || 1,
                                })
                              }
                              className="rounded p-1 text-slate-400 hover:bg-violet-50 hover:text-violet-700"
                              title={t.common.edit}
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleDeleteStage(st.id)}
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                              title={t.common.delete}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                  {stages.length === 0 && (
                    <p className="py-4 text-center text-xs text-slate-400">{t.common.noData}</p>
                  )}
                </div>
              </div>
            </section>

            {/* 4. Class Sections (Emerald) */}
            <section className="overflow-hidden rounded-xl border border-emerald-200 bg-white flex flex-col">
              <div className="border-b border-emerald-200 bg-emerald-50/80 px-5 py-3.5 flex items-center justify-between">
                <h2 className="text-base font-bold text-emerald-950">{t.admin.sections}</h2>
                <span className="text-xs font-bold text-emerald-800 tabular-nums">
                  {sections.length}
                </span>
              </div>
              <div className="p-5 space-y-4">
                <form onSubmit={handleAddSection} className="no-print space-y-2">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={sectionForm.name}
                      onChange={(e) => setSectionForm((p) => ({ ...p, name: e.target.value }))}
                      placeholder={t.admin.sectionLabel}
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                    />
                    <input
                      type="text"
                      dir="ltr"
                      value={sectionForm.code}
                      onChange={(e) => setSectionForm((p) => ({ ...p, code: e.target.value }))}
                      placeholder="A"
                      className="w-20 rounded-lg border border-slate-200 px-2.5 py-2 text-sm font-mono focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={sectionForm.departmentId}
                      onChange={(e) => {
                        const nextDeptId = e.target.value;
                        const firstStage =
                          stages.find((st) => st.departmentId === nextDeptId)?.id || '';
                        setSectionForm((p) => ({
                          ...p,
                          departmentId: nextDeptId,
                          stageId: firstStage,
                        }));
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs focus:border-emerald-600 focus:outline-none"
                    >
                      {departments.length === 0 && <option value="">—</option>}
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={sectionForm.stageId}
                      onChange={(e) =>
                        setSectionForm((p) => ({ ...p, stageId: e.target.value }))
                      }
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs focus:border-emerald-600 focus:outline-none"
                    >
                      {stages.filter((st) => st.departmentId === sectionForm.departmentId)
                        .length === 0 && <option value="">—</option>}
                      {stages
                        .filter((st) => st.departmentId === sectionForm.departmentId)
                        .map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <button
                    type="submit"
                    disabled={busy || !sectionForm.stageId}
                    className="w-full inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{t.admin.addSection}</span>
                  </button>
                </form>
                <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                  {sections.map((sc) => (
                    <div key={sc.id} className="py-2.5">
                      {editingSection?.id === sc.id ? (
                        <div className="space-y-2 rounded-lg bg-emerald-50/60 p-2.5">
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={editingSection.name}
                              onChange={(e) =>
                                setEditingSection((p) => (p ? { ...p, name: e.target.value } : p))
                              }
                              className="min-w-0 flex-1 rounded border border-emerald-200 bg-white px-2.5 py-1.5 text-xs"
                            />
                            <input
                              type="text"
                              dir="ltr"
                              value={editingSection.code}
                              onChange={(e) =>
                                setEditingSection((p) => (p ? { ...p, code: e.target.value } : p))
                              }
                              className="w-16 rounded border border-emerald-200 bg-white px-2 py-1 text-xs font-mono"
                            />
                          </div>
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingSection(null)}
                              className="rounded border border-slate-200 bg-white px-2.5 py-1 text-xs"
                            >
                              {t.common.cancel}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={handleSaveEditSection}
                              className="rounded bg-emerald-600 px-2.5 py-1 text-xs text-white"
                            >
                              {t.common.save}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-medium text-slate-900">
                              {sc.name} <span className="text-slate-400">·</span>{' '}
                              <span className="font-mono text-xs text-emerald-700">{sc.code}</span>
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {deptNameById(sc.departmentId)} · {stageNameById(sc.stageId) || '—'}
                            </p>
                          </div>
                          <div className="no-print flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingSection({
                                  id: sc.id,
                                  name: sc.name,
                                  code: sc.code,
                                  departmentId: sc.departmentId,
                                  stageId: sc.stageId,
                                })
                              }
                              className="rounded p-1 text-slate-400 hover:bg-emerald-50 hover:text-emerald-700"
                              title={t.common.edit}
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleDeleteSection(sc.id)}
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                              title={t.common.delete}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                  {sections.length === 0 && (
                    <p className="py-4 text-center text-xs text-slate-400">{t.common.noData}</p>
                  )}
                </div>
              </div>
            </section>

            {/* 5. Subjects (Amber) */}
            <section className="overflow-hidden rounded-xl border border-amber-200 bg-white flex flex-col lg:col-span-2 xl:col-span-2">
              <div className="border-b border-amber-200 bg-amber-50/80 px-5 py-3.5 flex items-center justify-between">
                <h2 className="text-base font-bold text-amber-950">{t.admin.subjects}</h2>
                <span className="text-xs font-bold text-amber-800 tabular-nums">
                  {subjects.length}
                </span>
              </div>
              <div className="p-5 space-y-4">
                <form
                  onSubmit={handleAddSubject}
                  className="no-print grid grid-cols-1 gap-2 sm:grid-cols-5"
                >
                  <input
                    type="text"
                    value={subForm.name}
                    onChange={(e) => setSubForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder={t.admin.subjects}
                    className="sm:col-span-2 rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-amber-600 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={subForm.code}
                    onChange={(e) => setSubForm((p) => ({ ...p, code: e.target.value }))}
                    placeholder="PHY-12"
                    dir="ltr"
                    className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono focus:border-amber-600 focus:outline-none"
                  />
                  <select
                    value={subForm.departmentId}
                    onChange={(e) =>
                      setSubForm((p) => ({
                        ...p,
                        departmentId: e.target.value,
                        stageId: '',
                      }))
                    }
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs focus:border-amber-600 focus:outline-none"
                  >
                    {departments.length === 0 && <option value="">—</option>}
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={subForm.stageId}
                    onChange={(e) => setSubForm((p) => ({ ...p, stageId: e.target.value }))}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs focus:border-amber-600 focus:outline-none"
                  >
                    <option value="">{t.admin.optionalAllStages}</option>
                    {stages
                      .filter((st) => !subForm.departmentId || st.departmentId === subForm.departmentId)
                      .map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name}
                        </option>
                      ))}
                  </select>
                  <button
                    type="submit"
                    disabled={busy || departments.length === 0}
                    className="sm:col-span-5 inline-flex items-center justify-center gap-1 rounded-lg bg-amber-600 px-3 py-2 text-sm font-medium text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{t.admin.addSubject}</span>
                  </button>
                </form>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 max-h-72 overflow-y-auto">
                  {subjects.map((s) => (
                    <div
                      key={s.id}
                      className="rounded-lg border border-amber-100 bg-amber-50/35 px-3.5 py-2.5"
                    >
                      {editingSubject?.id === s.id ? (
                        <div className="space-y-2">
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={editingSubject.name}
                              onChange={(e) =>
                                setEditingSubject((p) => (p ? { ...p, name: e.target.value } : p))
                              }
                              className="min-w-0 flex-1 rounded border border-amber-200 bg-white px-2 py-1 text-xs"
                            />
                            <input
                              type="text"
                              dir="ltr"
                              value={editingSubject.code}
                              onChange={(e) =>
                                setEditingSubject((p) => (p ? { ...p, code: e.target.value } : p))
                              }
                              className="w-20 rounded border border-amber-200 bg-white px-2 py-1 text-xs font-mono"
                            />
                          </div>
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingSubject(null)}
                              className="rounded border border-slate-200 bg-white px-2 py-1 text-xs"
                            >
                              {t.common.cancel}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={handleSaveEditSubject}
                              className="rounded bg-amber-600 px-2 py-1 text-xs text-white"
                            >
                              {t.common.save}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-medium text-slate-900">
                              {s.name} <span className="text-slate-400">·</span>{' '}
                              <span className="font-mono text-xs text-amber-800">{s.code}</span>
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {deptNameById(s.departmentId)}
                              {s.stageId ? ` · ${stageNameById(s.stageId)}` : ''}
                            </p>
                          </div>
                          <div className="no-print flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingSubject({
                                  id: s.id,
                                  name: s.name,
                                  code: s.code,
                                  departmentId: s.departmentId,
                                  stageId: s.stageId || '',
                                })
                              }
                              className="rounded p-1 text-slate-400 hover:bg-amber-100 hover:text-amber-800"
                              title={t.common.edit}
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleDeleteSubject(s.id)}
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                              title={t.common.delete}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                  {subjects.length === 0 && (
                    <p className="col-span-full py-4 text-center text-xs text-slate-400">
                      {t.common.noData}
                    </p>
                  )}
                </div>
              </div>
            </section>
          </div>

          {/* Institution Branding, Grading Scale & Weights (Main Admin Only) */}
          {isMainAdmin && (
            <section className="no-print overflow-hidden rounded-xl border border-indigo-200/80 bg-white">
              <div className="border-b border-indigo-100 bg-gradient-to-l from-indigo-50/80 via-white to-sky-50/80 px-5 py-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-indigo-700 shrink-0" />
                  <h2 className="text-sm font-bold text-indigo-950">{t.wave2.brandingTitle}</h2>
                </div>
              </div>

              <form onSubmit={handleSaveInstitutionSettings} className="p-5 space-y-6">
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                  <div className="lg:col-span-4">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {t.wave2.institutionNameLabel}
                    </label>
                    <input
                      type="text"
                      value={settingsForm.institutionName || ''}
                      onChange={(e) =>
                        setSettingsForm((prev) => ({ ...prev, institutionName: e.target.value }))
                      }
                      placeholder={t.brand}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-600 focus:outline-none"
                    />
                  </div>
                  <div className="lg:col-span-4">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {t.wave2.institutionSubtitleLabel}
                    </label>
                    <input
                      type="text"
                      value={settingsForm.institutionSubtitle || ''}
                      onChange={(e) =>
                        setSettingsForm((prev) => ({
                          ...prev,
                          institutionSubtitle: e.target.value,
                        }))
                      }
                      placeholder={t.brandSubtitle}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-600 focus:outline-none"
                    />
                  </div>
                  <div className="lg:col-span-4">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {t.wave2.institutionLogoLabel}
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      {settingsForm.institutionLogoUrl && (
                        <img
                          src={settingsForm.institutionLogoUrl}
                          alt=""
                          className="h-10 w-10 rounded-lg border border-slate-200 bg-white object-contain p-0.5 shrink-0"
                        />
                      )}
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-100">
                        <Upload className="h-3.5 w-3.5" />
                        <span>{t.wave2.uploadLogoBtn}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/svg+xml"
                          onChange={handleLogoFileUpload}
                          className="hidden"
                        />
                      </label>
                      {settingsForm.institutionLogoUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setSettingsForm((prev) => ({ ...prev, institutionLogoUrl: '' }))
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                        >
                          <Trash2 className="h-3.5 w-3.5 text-red-600" />
                          <span>{t.wave2.clearLogoBtn}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Grading Scale + Default Weights */}
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 border-t border-slate-100 pt-5">
                  <div className="lg:col-span-7 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold text-slate-800">
                        {t.wave2.gradingScaleTitle}
                      </h3>
                      <button
                        type="button"
                        onClick={() =>
                          setSettingsForm((prev) => ({
                            ...prev,
                            gradingScale: [
                              ...prev.gradingScale,
                              { label: 'B+', minPercent: 85, gpaPoints: 3.5 },
                            ],
                          }))
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <Plus className="h-3 w-3" />
                        <span>{t.common.create}</span>
                      </button>
                    </div>
                    <div className="overflow-x-auto rounded-lg border border-slate-200">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                          <tr>
                            <th className="px-3 py-2 text-start">{t.wave2.letterGrade}</th>
                            <th className="px-3 py-2 text-start">Min %</th>
                            <th className="px-3 py-2 text-start">{t.wave2.gpaLabel}</th>
                            <th className="px-3 py-2 text-end">{t.common.actions}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {settingsForm.gradingScale.map((band, idx) => (
                            <tr key={idx}>
                              <td className="px-3 py-1.5">
                                <input
                                  type="text"
                                  dir="ltr"
                                  value={band.label}
                                  onChange={(e) =>
                                    setSettingsForm((prev) => ({
                                      ...prev,
                                      gradingScale: prev.gradingScale.map((b, i) =>
                                        i === idx ? { ...b, label: e.target.value } : b
                                      ),
                                    }))
                                  }
                                  className="w-20 rounded border border-slate-200 px-2 py-1 font-mono font-bold"
                                />
                              </td>
                              <td className="px-3 py-1.5">
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  dir="ltr"
                                  value={band.minPercent}
                                  onChange={(e) =>
                                    setSettingsForm((prev) => ({
                                      ...prev,
                                      gradingScale: prev.gradingScale.map((b, i) =>
                                        i === idx
                                          ? { ...b, minPercent: Number(e.target.value) }
                                          : b
                                      ),
                                    }))
                                  }
                                  className="w-20 rounded border border-slate-200 px-2 py-1 font-mono"
                                />
                              </td>
                              <td className="px-3 py-1.5">
                                <input
                                  type="number"
                                  min={0}
                                  max={10}
                                  step={0.1}
                                  dir="ltr"
                                  value={band.gpaPoints}
                                  onChange={(e) =>
                                    setSettingsForm((prev) => ({
                                      ...prev,
                                      gradingScale: prev.gradingScale.map((b, i) =>
                                        i === idx
                                          ? { ...b, gpaPoints: Number(e.target.value) }
                                          : b
                                      ),
                                    }))
                                  }
                                  className="w-20 rounded border border-slate-200 px-2 py-1 font-mono"
                                />
                              </td>
                              <td className="px-3 py-1.5 text-end">
                                {settingsForm.gradingScale.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSettingsForm((prev) => ({
                                        ...prev,
                                        gradingScale: prev.gradingScale.filter((_, i) => i !== idx),
                                      }))
                                    }
                                    className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="lg:col-span-5 space-y-3">
                    <h3 className="text-xs font-bold text-slate-800">{t.wave2.weightsTitle}</h3>
                    <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          {t.assessmentTypes.exam}
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          dir="ltr"
                          value={settingsForm.defaultWeights.exam}
                          onChange={(e) =>
                            setSettingsForm((prev) => ({
                              ...prev,
                              defaultWeights: {
                                ...prev.defaultWeights,
                                exam: Number(e.target.value),
                              },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          {t.assessmentTypes.quiz}
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          dir="ltr"
                          value={settingsForm.defaultWeights.quiz}
                          onChange={(e) =>
                            setSettingsForm((prev) => ({
                              ...prev,
                              defaultWeights: {
                                ...prev.defaultWeights,
                                quiz: Number(e.target.value),
                              },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          {t.assessmentTypes.assignment}
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          dir="ltr"
                          value={settingsForm.defaultWeights.assignment}
                          onChange={(e) =>
                            setSettingsForm((prev) => ({
                              ...prev,
                              defaultWeights: {
                                ...prev.defaultWeights,
                                assignment: Number(e.target.value),
                              },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          {t.wave2.attendanceNav}
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          dir="ltr"
                          value={settingsForm.defaultWeights.attendance}
                          onChange={(e) =>
                            setSettingsForm((prev) => ({
                              ...prev,
                              defaultWeights: {
                                ...prev.defaultWeights,
                                attendance: Number(e.target.value),
                              },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-sm"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end pt-1">
                      <button
                        type="submit"
                        disabled={busy}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                      >
                        <Check className="h-4 w-4" />
                        <span>{t.wave2.saveSettingsBtn}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </form>
            </section>
          )}

          {/* Full Database JSON Backup & Restore (Main Admin Only) */}
          {isMainAdmin && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                <div className="flex items-start gap-2.5">
                  <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
                    <Database className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      {t.enhancements.backupTitle}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {t.enhancements.backupDesc}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={handleExportFullBackup}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{t.enhancements.downloadBackupBtn}</span>
                  </button>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{t.enhancements.restoreBackupBtn}</span>
                    <input
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={handlePickRestoreFile}
                    />
                  </label>
                </div>
              </div>

              {pendingRestorePayload && (
                <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 space-y-3 text-xs">
                  <div className="flex items-center gap-2 font-bold text-amber-950">
                    <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" />
                    <span>{t.enhancements.restoreWarning}</span>
                  </div>
                  <div className="flex flex-wrap gap-3 text-slate-700 font-mono">
                    <span dir="ltr">{pendingRestorePayload.filename}</span>
                    <span>
                      {t.admin.departments}: {pendingRestorePayload.deptCount}
                    </span>
                    <span>
                      {t.admin.totalUsers}: {pendingRestorePayload.userCount}
                    </span>
                    <span>
                      {t.nav.questionBank}: {pendingRestorePayload.questionCount}
                    </span>
                    <span>
                      {t.nav.exams}: {pendingRestorePayload.examCount}
                    </span>
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setPendingRestorePayload(null)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                    >
                      {t.common.cancel}
                    </button>
                    <button
                      type="button"
                      disabled={backupBusy}
                      onClick={handleConfirmRestoreBackup}
                      className="rounded-lg bg-amber-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
                    >
                      {t.enhancements.restoreConfirmBtn}
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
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

              {activeSectionRole === 'student' && (
                <button
                  type="button"
                  onClick={openPromotionWizard}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs font-semibold text-violet-800 hover:bg-violet-100 whitespace-nowrap shrink-0"
                >
                  <ArrowUpRight className="h-4 w-4" />
                  <span>{t.enhancements.promoteStudentsTitle}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setBulkFileRows(null);
                  setBulkFileName('');
                  setCsvText('');
                  setBulkFallbackDeptId(departments[0]?.id || '');
                  setBulkFallbackStageId('');
                  setBulkFallbackSectionId('');
                  setBulkModalRole(activeSectionRole);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0"
              >
                <Upload className="h-4 w-4" />
                <span>Excel / Word / CSV</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const firstDept = departments[0]?.id || '';
                  const firstStage = stages.find((st) => st.departmentId === firstDept)?.id || '';
                  setAutoCreateCreds(true);
                  setNewUserForm((p) => ({
                    ...p,
                    departmentId: firstDept,
                    stageId: firstStage,
                    sectionId: '',
                    assignedSubjectIds: [],
                    assignedStageIds: [],
                    assignedSectionIds: [],
                    studentCode: '',
                  }));
                  setAddModalRole(activeSectionRole);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-sky-700 whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>{sectionAddButtonLabel}</span>
              </button>
            </div>
          </div>

          {/* VIEW MODE 1: TABLE VIEW */}
          {roleViewMode === 'table' && (
            <div className="space-y-3">
              {selectedUserIds.length > 0 &&
                (activeSectionRole === 'teacher' || activeSectionRole === 'student') && (
                  <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/90 px-4 py-2.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-indigo-950">
                      <span className="inline-flex h-6 min-w-[24px] items-center justify-center rounded-md bg-indigo-600 px-1.5 text-[11px] font-bold text-white tabular-nums">
                        {selectedUserIds.length}
                      </span>
                      <span>{t.enhancements.transferSelectedCount}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={openBulkTransferModal}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                      >
                        <ArrowLeftRight className="h-3.5 w-3.5" />
                        <span>{t.enhancements.transferUsersBtn}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedUserIds([])}
                        className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-medium text-indigo-800 hover:bg-indigo-100"
                      >
                        {t.common.cancel}
                      </button>
                    </div>
                  </div>
                )}
              <div className="overflow-x-auto rounded-xl border border-sky-200/80 bg-white">
                <table className="w-full text-start text-sm">
                  <thead className="border-b border-sky-200/80 bg-sky-50/70 text-xs font-semibold text-sky-900">
                    <tr>
                      {(activeSectionRole === 'teacher' || activeSectionRole === 'student') && (
                        <th className="no-print w-10 px-3 py-3 text-center">
                          <input
                            type="checkbox"
                            checked={
                              sectionUsers.length > 0 &&
                              sectionUsers.every((su) => selectedUserIds.includes(su.id))
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedUserIds(sectionUsers.map((su) => su.id));
                              } else {
                                setSelectedUserIds([]);
                              }
                            }}
                            className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                          />
                        </th>
                      )}
                      <th className="px-4 py-3 text-start">{t.roles[activeSectionRole]}</th>
                      <th className="px-4 py-3 text-start">{t.auth.username}</th>
                      <th className="px-4 py-3 text-start">{t.auth.password}</th>
                      <th className="px-4 py-3 text-start">
                        {t.admin.departments} / {t.admin.stageLabel} / {t.admin.sectionLabel}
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
                      const isSelected = selectedUserIds.includes(u.id);

                      return (
                        <tr
                          key={u.id}
                          className={
                            isSelected ? 'bg-indigo-50/50 hover:bg-indigo-50/80' : 'hover:bg-slate-50/70'
                          }
                        >
                          {(activeSectionRole === 'teacher' || activeSectionRole === 'student') && (
                            <td className="no-print px-3 py-3 text-center">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedUserIds((prev) =>
                                      prev.includes(u.id) ? prev : [...prev, u.id]
                                    );
                                  } else {
                                    setSelectedUserIds((prev) => prev.filter((id) => id !== u.id));
                                  }
                                }}
                                className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                              />
                            </td>
                          )}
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
                        <td className="px-4 py-3 text-xs text-slate-600 space-y-0.5">
                          <div className="font-medium text-slate-800">
                            {deptNameById(u.departmentId)}
                          </div>
                          {u.role === 'student' && (u.stageId || u.sectionId) && (
                            <div className="text-[11px] text-indigo-700 font-medium">
                              {[stageNameById(u.stageId), sectionNameById(u.sectionId)]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          )}
                          {u.role === 'student' && (u.accommodationExtraPercent ?? 0) > 0 && (
                            <div
                              title={u.accommodationNote || ''}
                              className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 tabular-nums"
                            >
                              <span>+{u.accommodationExtraPercent}%</span>
                              {u.accommodationNote && (
                                <span className="truncate max-w-[140px]">
                                  · {u.accommodationNote}
                                </span>
                              )}
                            </div>
                          )}
                          {u.role === 'teacher' && (
                            <>
                              {((u.assignedStageIds || []).length > 0 ||
                                (u.assignedSectionIds || []).length > 0) && (
                                <div className="text-[11px] text-violet-700">
                                  {(u.assignedStageIds || [])
                                    .map((sid) => stageNameById(sid))
                                    .filter(Boolean)
                                    .join('، ')}
                                  {(u.assignedSectionIds || []).length > 0
                                    ? ` (${(u.assignedSectionIds || [])
                                        .map((scid) => sectionNameById(scid))
                                        .filter(Boolean)
                                        .join('، ')})`
                                    : ''}
                                </div>
                              )}
                              <div className="text-[11px] text-slate-500">
                                {(u.assignedSubjectIds || [])
                                  .map((sid) => subjectMap.get(sid)?.name || sid)
                                  .join(' · ') || '—'}
                              </div>
                            </>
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
                            {(u.role === 'teacher' || u.role === 'student') && (
                              <button
                                onClick={() => {
                                  setEditingPlacementUser(u);
                                  setPlacementForm({
                                    departmentId: u.departmentId || departments[0]?.id || '',
                                    stageId: u.stageId || '',
                                    sectionId: u.sectionId || '',
                                    assignedSubjectIds: u.assignedSubjectIds || [],
                                    assignedStageIds: u.assignedStageIds || [],
                                    assignedSectionIds: u.assignedSectionIds || [],
                                    accommodationExtraPercent: u.accommodationExtraPercent || 0,
                                    accommodationNote: u.accommodationNote || '',
                                  });
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50/70 px-2.5 py-1 text-xs font-medium text-indigo-800 hover:bg-indigo-100 whitespace-nowrap shrink-0"
                              >
                                {u.role === 'teacher' ? (
                                  <BookOpen className="h-3.5 w-3.5" />
                                ) : (
                                  <Layers className="h-3.5 w-3.5" />
                                )}
                                <span>
                                  {u.role === 'teacher'
                                    ? t.admin.assignTeacherScope
                                    : t.admin.assignStudentPlacement}
                                </span>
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
                            {u.id !== currentUser.id && !isUserMain && (
                              <button
                                type="button"
                                onClick={() => setDeleteTargetUser(u)}
                                disabled={busy}
                                className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50/80 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-40 whitespace-nowrap shrink-0"
                                title={t.enhancements.deleteUserBtn}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>{t.enhancements.deleteUserBtn}</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {sectionUsers.length === 0 && (
                    <tr>
                      <td
                        colSpan={
                          activeSectionRole === 'teacher' || activeSectionRole === 'student' ? 7 : 6
                        }
                        className="px-4 py-8 text-center text-sm text-slate-500"
                      >
                        {t.common.noData}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            </div>
          )}

          {/* VIEW MODE 2: PRINTABLE CREDENTIAL BADGE CARDS */}
          {roleViewMode === 'badges' && (
            <div className="space-y-4">
              <div className="hidden print:block text-sm font-bold text-slate-900 pb-2 border-b border-slate-300">
                {effectiveBrandName} — {t.admin.badgesTitle} ({t.nav[`${activeSectionRole}s` as 'admins' | 'teachers' | 'students']})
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
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold">
                          {institutionSettings?.institutionLogoUrl && (
                            <img
                              src={institutionSettings.institutionLogoUrl}
                              alt=""
                              className="h-5 w-5 rounded bg-white object-contain p-0.5"
                            />
                          )}
                          <span>{effectiveBrandName}</span>
                        </span>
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
                  onChange={(e) => {
                    const nextDeptId = e.target.value;
                    const firstStage =
                      stages.find((st) => st.departmentId === nextDeptId)?.id || '';
                    setNewUserForm((p) => ({
                      ...p,
                      departmentId: nextDeptId,
                      stageId: firstStage,
                      sectionId: '',
                    }));
                  }}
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
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <select
                      value={newUserForm.stageId}
                      onChange={(e) =>
                        setNewUserForm((p) => ({ ...p, stageId: e.target.value, sectionId: '' }))
                      }
                      className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                    >
                      <option value="">{t.admin.stageLabel} —</option>
                      {stages
                        .filter(
                          (st) =>
                            !newUserForm.departmentId || st.departmentId === newUserForm.departmentId
                        )
                        .map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.name}
                          </option>
                        ))}
                    </select>
                    <select
                      value={newUserForm.sectionId}
                      onChange={(e) =>
                        setNewUserForm((p) => ({ ...p, sectionId: e.target.value }))
                      }
                      className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                    >
                      <option value="">{t.admin.sectionLabel} —</option>
                      {sections
                        .filter((sc) =>
                          newUserForm.stageId
                            ? sc.stageId === newUserForm.stageId
                            : !newUserForm.departmentId || sc.departmentId === newUserForm.departmentId
                        )
                        .map((sc) => (
                          <option key={sc.id} value={sc.id}>
                            {sc.name}
                          </option>
                        ))}
                    </select>
                  </div>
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
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-emerald-950 mb-1">
                        {t.enhancements.accommodationLabel}
                      </label>
                      <select
                        value={newUserForm.accommodationExtraPercent}
                        onChange={(e) =>
                          setNewUserForm((p) => ({
                            ...p,
                            accommodationExtraPercent: Number(e.target.value),
                          }))
                        }
                        className="w-full rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs font-mono"
                      >
                        <option value={0}>{t.enhancements.accommodationNone}</option>
                        <option value={15}>+15%</option>
                        <option value={25}>+25%</option>
                        <option value={50}>+50%</option>
                        <option value={100}>+100%</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-emerald-950 mb-1">
                        {t.enhancements.accommodationNoteLabel}
                      </label>
                      <input
                        type="text"
                        value={newUserForm.accommodationNote}
                        onChange={(e) =>
                          setNewUserForm((p) => ({ ...p, accommodationNote: e.target.value }))
                        }
                        className="w-full rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                </div>
              )}

              {addModalRole === 'teacher' && (
                <div className="space-y-3">
                  {stages.length > 0 && (
                    <div className="space-y-2 rounded-lg border border-violet-200 bg-violet-50/40 p-3">
                      <p className="text-xs font-semibold text-violet-900">
                        {t.admin.assignedStages}
                      </p>
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 max-h-28 overflow-y-auto">
                        {stages.map((st) => {
                          const checked = newUserForm.assignedStageIds.includes(st.id);
                          return (
                            <label
                              key={st.id}
                              className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setNewUserForm((p) => ({
                                    ...p,
                                    assignedStageIds: checked
                                      ? p.assignedStageIds.filter((id) => id !== st.id)
                                      : [...p.assignedStageIds, st.id],
                                  }))
                                }
                              />
                              <span>
                                {st.name} ({deptNameById(st.departmentId)})
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {sections.length > 0 && (
                    <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3">
                      <p className="text-xs font-semibold text-emerald-900">
                        {t.admin.assignedSections}
                      </p>
                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 max-h-28 overflow-y-auto">
                        {sections.map((sc) => {
                          const checked = newUserForm.assignedSectionIds.includes(sc.id);
                          return (
                            <label
                              key={sc.id}
                              className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setNewUserForm((p) => ({
                                    ...p,
                                    assignedSectionIds: checked
                                      ? p.assignedSectionIds.filter((id) => id !== sc.id)
                                      : [...p.assignedSectionIds, sc.id],
                                  }))
                                }
                              />
                              <span className="truncate">
                                {sc.name} ({stageNameById(sc.stageId)})
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {subjects.length > 0 && (
                    <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/40 p-3">
                      <p className="text-xs font-semibold text-amber-900">
                        {t.admin.assignedSubjects}
                      </p>
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 max-h-28 overflow-y-auto">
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
                  className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700"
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

      {/* Teacher Scope & Student Placement Modal */}
      {editingPlacementUser && isMainAdmin && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-xl flex-col rounded-xl border border-indigo-200 bg-white">
            <div className="flex items-center justify-between border-b border-indigo-100 bg-indigo-50/70 px-6 py-4">
              <h3 className="text-base font-bold text-indigo-950">
                {editingPlacementUser.role === 'teacher'
                  ? t.admin.assignTeacherScope
                  : t.admin.assignStudentPlacement}{' '}
                — {editingPlacementUser.fullName}
              </h3>
              <button
                onClick={() => setEditingPlacementUser(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="overflow-y-auto p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.admin.departments}
                </label>
                <select
                  value={placementForm.departmentId}
                  onChange={(e) => {
                    const nextDept = e.target.value;
                    setPlacementForm((p) => ({
                      ...p,
                      departmentId: nextDept,
                      stageId:
                        editingPlacementUser.role === 'student'
                          ? stages.find((st) => st.departmentId === nextDept)?.id || ''
                          : p.stageId,
                      sectionId: editingPlacementUser.role === 'student' ? '' : p.sectionId,
                    }));
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  <option value="">—</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>

              {editingPlacementUser.role === 'student' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {t.admin.stageLabel}
                    </label>
                    <select
                      value={placementForm.stageId}
                      onChange={(e) =>
                        setPlacementForm((p) => ({ ...p, stageId: e.target.value, sectionId: '' }))
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                    >
                      <option value="">—</option>
                      {stages
                        .filter(
                          (st) =>
                            !placementForm.departmentId ||
                            st.departmentId === placementForm.departmentId
                        )
                        .map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {t.admin.sectionLabel}
                    </label>
                    <select
                      value={placementForm.sectionId}
                      onChange={(e) =>
                        setPlacementForm((p) => ({ ...p, sectionId: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                    >
                      <option value="">—</option>
                      {sections
                        .filter((sc) =>
                          placementForm.stageId
                            ? sc.stageId === placementForm.stageId
                            : !placementForm.departmentId ||
                              sc.departmentId === placementForm.departmentId
                        )
                        .map((sc) => (
                          <option key={sc.id} value={sc.id}>
                            {sc.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2 grid grid-cols-1 gap-3 sm:grid-cols-2 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 mt-1">
                    <div>
                      <label className="block text-[11px] font-semibold text-emerald-950 mb-1">
                        {t.enhancements.accommodationLabel}
                      </label>
                      <select
                        value={placementForm.accommodationExtraPercent}
                        onChange={(e) =>
                          setPlacementForm((p) => ({
                            ...p,
                            accommodationExtraPercent: Number(e.target.value),
                          }))
                        }
                        className="w-full rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs font-mono"
                      >
                        <option value={0}>{t.enhancements.accommodationNone}</option>
                        <option value={15}>+15%</option>
                        <option value={25}>+25%</option>
                        <option value={50}>+50%</option>
                        <option value={100}>+100%</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-emerald-950 mb-1">
                        {t.enhancements.accommodationNoteLabel}
                      </label>
                      <input
                        type="text"
                        value={placementForm.accommodationNote}
                        onChange={(e) =>
                          setPlacementForm((p) => ({ ...p, accommodationNote: e.target.value }))
                        }
                        className="w-full rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                </div>
              )}

              {editingPlacementUser.role === 'teacher' && (
                <div className="space-y-4">
                  <div className="rounded-lg border border-violet-200 bg-violet-50/40 p-3 space-y-2">
                    <p className="text-xs font-semibold text-violet-900">
                      {t.admin.assignedStages}
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 max-h-36 overflow-y-auto">
                      {stages.map((st) => {
                        const checked = placementForm.assignedStageIds.includes(st.id);
                        return (
                          <label
                            key={st.id}
                            className="flex items-center gap-2 rounded border border-violet-100 bg-white px-2.5 py-1.5 text-xs cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setPlacementForm((p) => ({
                                  ...p,
                                  assignedStageIds: checked
                                    ? p.assignedStageIds.filter((id) => id !== st.id)
                                    : [...p.assignedStageIds, st.id],
                                }))
                              }
                            />
                            <span>
                              {st.name} · {deptNameById(st.departmentId)}
                            </span>
                          </label>
                        );
                      })}
                      {stages.length === 0 && (
                        <p className="text-xs text-slate-400">{t.common.noData}</p>
                      )}
                    </div>
                  </div>

                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 space-y-2">
                    <p className="text-xs font-semibold text-emerald-900">
                      {t.admin.assignedSections}
                    </p>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 max-h-36 overflow-y-auto">
                      {sections.map((sc) => {
                        const checked = placementForm.assignedSectionIds.includes(sc.id);
                        return (
                          <label
                            key={sc.id}
                            className="flex items-center gap-2 rounded border border-emerald-100 bg-white px-2.5 py-1.5 text-xs cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setPlacementForm((p) => ({
                                  ...p,
                                  assignedSectionIds: checked
                                    ? p.assignedSectionIds.filter((id) => id !== sc.id)
                                    : [...p.assignedSectionIds, sc.id],
                                }))
                              }
                            />
                            <span className="truncate">
                              {sc.name} ({stageNameById(sc.stageId)})
                            </span>
                          </label>
                        );
                      })}
                      {sections.length === 0 && (
                        <p className="text-xs text-slate-400">{t.common.noData}</p>
                      )}
                    </div>
                  </div>

                  <div className="rounded-lg border border-amber-200 bg-amber-50/40 p-3 space-y-2">
                    <p className="text-xs font-semibold text-amber-900">
                      {t.admin.assignedSubjects}
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 max-h-40 overflow-y-auto">
                      {subjects.map((sub) => {
                        const checked = placementForm.assignedSubjectIds.includes(sub.id);
                        return (
                          <label
                            key={sub.id}
                            className="flex items-center gap-2 rounded border border-amber-100 bg-white px-2.5 py-1.5 text-xs cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setPlacementForm((p) => ({
                                  ...p,
                                  assignedSubjectIds: checked
                                    ? p.assignedSubjectIds.filter((id) => id !== sub.id)
                                    : [...p.assignedSubjectIds, sub.id],
                                }))
                              }
                            />
                            <span>
                              {sub.name} ({sub.code})
                            </span>
                          </label>
                        );
                      })}
                      {subjects.length === 0 && (
                        <p className="text-xs text-slate-400">{t.common.noData}</p>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
              <button
                type="button"
                onClick={() => setEditingPlacementUser(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveUserPlacement}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
              >
                {t.common.save}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete User Modal */}
      {deleteTargetUser && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-red-200 bg-white shadow-xl overflow-hidden">
            <div className="flex items-start justify-between gap-3 border-b border-red-100 bg-red-50/80 px-6 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-100 text-red-700 shrink-0">
                  <Trash2 className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-red-950">
                    {t.enhancements.deleteUserTitle}
                  </h3>
                  <p className="text-xs font-medium text-red-800 mt-0.5">
                    {deleteTargetUser.fullName}{' '}
                    <span className="font-mono" dir="ltr">
                      (@{deleteTargetUser.username})
                    </span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTargetUser(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                {t.enhancements.deleteUserDesc}
              </p>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDeleteTargetUser(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleConfirmDeleteUser}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{busy ? '...' : t.enhancements.deleteUserBtn}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Transfer Users Between Stages/Sections Modal */}
      {showTransferModal && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-2xl border border-indigo-200 bg-white shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-indigo-100 bg-indigo-50/80 px-6 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shrink-0">
                  <ArrowLeftRight className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-indigo-950">
                    {t.enhancements.transferUsersTitle}
                  </h3>
                  <p className="text-[11px] font-medium text-indigo-700 tabular-nums">
                    {selectedUserIds.length} {t.enhancements.transferSelectedCount}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowTransferModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="overflow-y-auto p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.admin.departments}
                </label>
                <select
                  value={transferForm.departmentId}
                  onChange={(e) =>
                    setTransferForm((p) => ({
                      ...p,
                      departmentId: e.target.value,
                      stageId: '',
                      sectionId: '',
                      assignedStageIds: [],
                      assignedSectionIds: [],
                    }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  <option value="">—</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.code})
                    </option>
                  ))}
                </select>
              </div>

              {activeSectionRole === 'student' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {t.admin.stageLabel}
                    </label>
                    <select
                      value={transferForm.stageId}
                      onChange={(e) =>
                        setTransferForm((p) => ({ ...p, stageId: e.target.value, sectionId: '' }))
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                    >
                      <option value="">—</option>
                      {stages
                        .filter(
                          (st) =>
                            !transferForm.departmentId || st.departmentId === transferForm.departmentId
                        )
                        .map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {t.admin.sectionLabel}
                    </label>
                    <select
                      value={transferForm.sectionId}
                      onChange={(e) =>
                        setTransferForm((p) => ({ ...p, sectionId: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                    >
                      <option value="">—</option>
                      {sections
                        .filter(
                          (sc) => !transferForm.stageId || sc.stageId === transferForm.stageId
                        )
                        .map((sc) => (
                          <option key={sc.id} value={sc.id}>
                            {sc.name}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>
              )}

              {activeSectionRole === 'teacher' && (
                <div className="space-y-4">
                  <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-1">
                    <button
                      type="button"
                      onClick={() => setTransferForm((p) => ({ ...p, mode: 'replace' }))}
                      className={`flex-1 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                        transferForm.mode === 'replace'
                          ? 'bg-white text-indigo-800 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {t.enhancements.transferModeReplace}
                    </button>
                    <button
                      type="button"
                      onClick={() => setTransferForm((p) => ({ ...p, mode: 'add' }))}
                      className={`flex-1 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                        transferForm.mode === 'add'
                          ? 'bg-white text-indigo-800 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {t.enhancements.transferModeAdd}
                    </button>
                  </div>

                  <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3 space-y-2">
                    <p className="text-xs font-semibold text-indigo-900">{t.admin.stageLabel}</p>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 max-h-36 overflow-y-auto">
                      {stages
                        .filter(
                          (st) =>
                            !transferForm.departmentId || st.departmentId === transferForm.departmentId
                        )
                        .map((st) => {
                          const checked = transferForm.assignedStageIds.includes(st.id);
                          return (
                            <label
                              key={st.id}
                              className="flex items-center gap-2 rounded border border-indigo-100 bg-white px-2.5 py-1.5 text-xs cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setTransferForm((p) => ({
                                    ...p,
                                    assignedStageIds: checked
                                      ? p.assignedStageIds.filter((id) => id !== st.id)
                                      : [...p.assignedStageIds, st.id],
                                  }))
                                }
                              />
                              <span>{st.name}</span>
                            </label>
                          );
                        })}
                    </div>
                  </div>

                  <div className="rounded-lg border border-violet-200 bg-violet-50/40 p-3 space-y-2">
                    <p className="text-xs font-semibold text-violet-900">{t.admin.sectionLabel}</p>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 max-h-36 overflow-y-auto">
                      {sections
                        .filter(
                          (sc) =>
                            transferForm.assignedStageIds.length === 0 ||
                            transferForm.assignedStageIds.includes(sc.stageId)
                        )
                        .map((sc) => {
                          const checked = transferForm.assignedSectionIds.includes(sc.id);
                          return (
                            <label
                              key={sc.id}
                              className="flex items-center gap-2 rounded border border-violet-100 bg-white px-2.5 py-1.5 text-xs cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setTransferForm((p) => ({
                                    ...p,
                                    assignedSectionIds: checked
                                      ? p.assignedSectionIds.filter((id) => id !== sc.id)
                                      : [...p.assignedSectionIds, sc.id],
                                  }))
                                }
                              />
                              <span>
                                {sc.name} ({stageNameById(sc.stageId)})
                              </span>
                            </label>
                          );
                        })}
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
              <button
                type="button"
                onClick={() => setShowTransferModal(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmBulkTransfer}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                <span>{busy ? '...' : t.enhancements.transferUsersBtn}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Academic Import Modal (Excel & Word) */}
      {showAcademicBulkModal && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-emerald-200 bg-white">
            <div className="flex items-center justify-between border-b border-emerald-100 bg-emerald-50/70 px-6 py-4">
              <h3 className="text-base font-bold text-emerald-950">{t.admin.bulkAcademicTitle}</h3>
              <button
                onClick={() => setShowAcademicBulkModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="overflow-y-auto p-6 space-y-4">
              <p className="text-xs text-slate-600">{t.admin.bulkAcademicHint}</p>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={downloadAcademicTemplateExcel}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>{t.admin.downloadExcelTemplate}</span>
                </button>
                <button
                  type="button"
                  onClick={downloadAcademicTemplateWord}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-medium text-sky-800 hover:bg-sky-100"
                >
                  <FileText className="h-4 w-4" />
                  <span>{t.admin.downloadWordTemplate}</span>
                </button>
              </div>

              <label className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-emerald-200 bg-emerald-50/30 p-5 text-center cursor-pointer hover:bg-emerald-50/60">
                <Upload className="h-6 w-6 text-emerald-600" />
                <span className="text-xs font-semibold text-emerald-900">
                  {academicBulkFilename || t.admin.bulkFilePrompt}
                </span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv,.docx,.doc,.txt"
                  onChange={handleAcademicFileUpload}
                  className="hidden"
                />
              </label>

              {academicBulkRows.length > 0 && (
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-start text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-2 text-start">{t.admin.departments}</th>
                        <th className="px-3 py-2 text-start">{t.admin.stageLabel}</th>
                        <th className="px-3 py-2 text-start">{t.admin.sectionLabel}</th>
                        <th className="px-3 py-2 text-start">{t.admin.subjects}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {academicBulkRows.slice(0, 15).map((r, i) => (
                        <tr key={i}>
                          <td className="px-3 py-2 font-medium text-slate-900">
                            {r.department || '—'}
                          </td>
                          <td className="px-3 py-2 text-slate-700">{r.stage || '—'}</td>
                          <td className="px-3 py-2 text-slate-700">{r.section || '—'}</td>
                          <td className="px-3 py-2 text-slate-700">{r.subject || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
              <button
                type="button"
                onClick={() => setShowAcademicBulkModal(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                disabled={busy || academicBulkRows.length === 0}
                onClick={handleAcademicBulkSubmit}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-40"
              >
                {t.common.save} ({academicBulkRows.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Role-Locked Bulk Excel / Word / CSV Import Modal */}
      {bulkModalRole && isMainAdmin && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-xl border border-sky-200 bg-white">
            <div className="flex items-center justify-between border-b border-sky-100 bg-sky-50/70 px-6 py-4">
              <h3 className="text-base font-bold text-sky-950">
                {t.admin.bulkImportTitle} ({t.roles[bulkModalRole]})
              </h3>
              <button
                onClick={() => setBulkModalRole(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="overflow-y-auto p-6 space-y-4">
              <p className="text-xs text-slate-600">{t.admin.bulkUsersHint}</p>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadUsersTemplateExcel(bulkModalRole)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>{t.admin.downloadExcelTemplate}</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadUsersTemplateWord(bulkModalRole)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-medium text-sky-800 hover:bg-sky-100"
                >
                  <FileText className="h-4 w-4" />
                  <span>{t.admin.downloadWordTemplate}</span>
                </button>
              </div>

              <label className="flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-sky-200 bg-sky-50/30 p-4 text-center cursor-pointer hover:bg-sky-50/60">
                <Upload className="h-5 w-5 text-sky-600" />
                <span className="text-xs font-semibold text-sky-900">
                  {bulkFileName || t.admin.bulkFilePrompt}
                </span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv,.docx,.doc,.txt"
                  onChange={handleBulkUserFileUpload}
                  className="hidden"
                />
              </label>

              {/* Fallback Placement Selectors */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 space-y-2">
                <p className="text-[11px] font-semibold text-slate-700">
                  {t.admin.fallbackPlacement}
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <select
                    value={bulkFallbackDeptId}
                    onChange={(e) => {
                      setBulkFallbackDeptId(e.target.value);
                      setBulkFallbackStageId('');
                      setBulkFallbackSectionId('');
                    }}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">{t.admin.departments} —</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={bulkFallbackStageId}
                    onChange={(e) => {
                      setBulkFallbackStageId(e.target.value);
                      setBulkFallbackSectionId('');
                    }}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">{t.admin.stageLabel} —</option>
                    {stages
                      .filter((st) => !bulkFallbackDeptId || st.departmentId === bulkFallbackDeptId)
                      .map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name}
                        </option>
                      ))}
                  </select>
                  <select
                    value={bulkFallbackSectionId}
                    onChange={(e) => setBulkFallbackSectionId(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">{t.admin.sectionLabel} —</option>
                    {sections
                      .filter((sc) =>
                        bulkFallbackStageId
                          ? sc.stageId === bulkFallbackStageId
                          : !bulkFallbackDeptId || sc.departmentId === bulkFallbackDeptId
                      )
                      .map((sc) => (
                        <option key={sc.id} value={sc.id}>
                          {sc.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <textarea
                rows={4}
                value={csvText}
                onChange={(e) => {
                  setBulkFileRows(null);
                  setBulkFileName('');
                  setCsvText(e.target.value);
                }}
                dir="ltr"
                placeholder={
                  bulkModalRole === 'student'
                    ? 'Full Name,email@domain.com,STD-101,Department,Stage,Section'
                    : 'Full Name,email@domain.com,,Department,Stage,Section'
                }
                className="w-full rounded-lg border border-slate-200 p-3 font-mono text-xs focus:border-sky-600 focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 px-6 py-4">
              <span className="text-xs font-semibold text-sky-800 tabular-nums">
                {effectiveBulkUserRows.length} {t.roles[bulkModalRole]}
              </span>
              <div className="flex gap-2">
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
                  disabled={busy || effectiveBulkUserRows.length === 0}
                  className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-40"
                >
                  {t.common.save} ({effectiveBulkUserRows.length})
                </button>
              </div>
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

      {/* MODAL: END-OF-YEAR STUDENT STAGE PROMOTION WIZARD */}
      {showPromoteModal && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {t.enhancements.rolloverWizardTitle}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t.enhancements.rolloverWizardDesc}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPromoteModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleRunPromotion} className="overflow-y-auto p-6 space-y-5">
              {/* Source Filter */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t.admin.departments}
                  </label>
                  <select
                    value={promoSourceDeptId}
                    onChange={(e) => {
                      const nextDept = e.target.value;
                      setPromoSourceDeptId(nextDept);
                      setPromoSourceStageId('');
                      setPromoSelectedIds([]);
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    <option value="">{t.common.all}</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t.enhancements.sourceStageLabel}
                  </label>
                  <select
                    value={promoSourceStageId}
                    onChange={(e) => {
                      setPromoSourceStageId(e.target.value);
                      setPromoSelectedIds([]);
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    <option value="">{t.common.all}</option>
                    {stages
                      .filter((st) => !promoSourceDeptId || st.departmentId === promoSourceDeptId)
                      .map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 items-end text-xs">
                <label className="flex items-center gap-2 text-slate-700 cursor-pointer pb-2">
                  <input
                    type="checkbox"
                    checked={promoPassedOnly}
                    onChange={(e) => setPromoPassedOnly(e.target.checked)}
                  />
                  <span>{t.enhancements.passedOnlyFilter}</span>
                </label>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {t.enhancements.rolloverMinAvgLabel}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    dir="ltr"
                    value={promoMinAvg}
                    onChange={(e) => {
                      setPromoMinAvg(Math.max(0, Math.min(100, Number(e.target.value) || 0)));
                      setPromoSelectedIds([]);
                    }}
                    className="w-full rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {t.enhancements.rolloverTargetYearLabel}
                  </label>
                  <input
                    type="text"
                    value={promoTargetYearName}
                    onChange={(e) => setPromoTargetYearName(e.target.value)}
                    placeholder="2026–2027"
                    className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-violet-900">
                  <span>{t.enhancements.rolloverPreviewCount}:</span>
                  <span className="rounded bg-violet-100 px-2 py-0.5 font-mono tabular-nums">
                    {promotionCandidates.length}
                  </span>
                </span>

                <button
                  type="button"
                  onClick={() => {
                    const allIds = promotionCandidates.map((s) => s.id);
                    const allSelected =
                      allIds.length > 0 && allIds.every((id) => promoSelectedIds.includes(id));
                    setPromoSelectedIds(allSelected ? [] : allIds);
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 font-medium text-slate-700 hover:bg-slate-100"
                >
                  {t.enhancements.selectAllStudents} ({promotionCandidates.length})
                </button>
              </div>

              {/* Candidate Students List */}
              <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                {promotionCandidates.map((stu) => {
                  const checked = promoSelectedIds.includes(stu.id);
                  const avg = studentAverageMap.get(stu.id);
                  return (
                    <label
                      key={stu.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs cursor-pointer hover:bg-slate-50"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setPromoSelectedIds((prev) =>
                              checked ? prev.filter((id) => id !== stu.id) : [...prev, stu.id]
                            )
                          }
                        />
                        <span className="font-semibold text-slate-900 truncate">
                          {stu.fullName}
                        </span>
                        {stu.studentCode && (
                          <span dir="ltr" className="font-mono text-slate-500">
                            {stu.studentCode}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {avg !== undefined && (
                          <span
                            dir="ltr"
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                              avg >= 50
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : 'bg-red-50 text-red-800 border border-red-200'
                            }`}
                          >
                            {avg}%
                          </span>
                        )}
                        <span className="text-[11px] text-slate-500">
                          {[stageNameById(stu.stageId), sectionNameById(stu.sectionId)]
                            .filter(Boolean)
                            .join(' · ') || deptNameById(stu.departmentId)}
                        </span>
                      </div>
                    </label>
                  );
                })}
                {promotionCandidates.length === 0 && (
                  <div className="p-6 text-center text-xs text-slate-400">{t.common.noData}</div>
                )}
              </div>

              {/* Action Selection */}
              <div className="rounded-xl border border-violet-200 bg-violet-50/40 p-4 space-y-4">
                <div className="flex flex-wrap gap-3 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setPromoAction('promote')}
                    className={`rounded-lg px-3.5 py-2 transition-colors ${
                      promoAction === 'promote'
                        ? 'bg-violet-700 text-white'
                        : 'border border-violet-200 bg-white text-violet-900'
                    }`}
                  >
                    {t.enhancements.promoteAction}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPromoAction('graduate')}
                    className={`rounded-lg px-3.5 py-2 transition-colors ${
                      promoAction === 'graduate'
                        ? 'bg-slate-800 text-white'
                        : 'border border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    {t.enhancements.graduateAction}
                  </button>
                </div>

                {promoAction === 'promote' && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        {t.admin.departments}
                      </label>
                      <select
                        value={promoTargetDeptId}
                        onChange={(e) => {
                          setPromoTargetDeptId(e.target.value);
                          setPromoTargetStageId('');
                          setPromoTargetSectionId('');
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
                      >
                        {departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        {t.enhancements.targetStageLabel}
                      </label>
                      <select
                        value={promoTargetStageId}
                        onChange={(e) => {
                          setPromoTargetStageId(e.target.value);
                          setPromoTargetSectionId('');
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
                      >
                        <option value="">—</option>
                        {stages
                          .filter((st) => !promoTargetDeptId || st.departmentId === promoTargetDeptId)
                          .map((st) => (
                            <option key={st.id} value={st.id}>
                              {st.name}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        {t.enhancements.targetSectionLabel}
                      </label>
                      <select
                        value={promoTargetSectionId}
                        onChange={(e) => setPromoTargetSectionId(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
                      >
                        <option value="">—</option>
                        {sections
                          .filter((sc) =>
                            promoTargetStageId
                              ? sc.stageId === promoTargetStageId
                              : !promoTargetDeptId || sc.departmentId === promoTargetDeptId
                          )
                          .map((sc) => (
                            <option key={sc.id} value={sc.id}>
                              {sc.name}
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setShowPromoteModal(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy || promoSelectedIds.length === 0}
                  className="rounded-lg bg-violet-700 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-800 disabled:opacity-50"
                >
                  {t.enhancements.promoteBtn} ({promoSelectedIds.length})
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
