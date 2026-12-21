import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { GraduationCap, LogOut, RefreshCw } from 'lucide-react';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthScreen } from './components/AuthScreen';
import { ExamRoom } from './components/ExamRoom';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PrintControlsBar } from './components/PrintControlsBar';
import { PublicVerifyPage } from './components/PublicVerifyPage';
import { PWAInstallButton } from './components/PWAInstallButton';
import { StudentDashboard } from './components/StudentDashboard';
import { TeacherDashboard } from './components/TeacherDashboard';
import { LANGUAGES, translations } from './i18n/translations';
import {
  apiClient,
  AuthStatusResponse,
  setAuthToken,
  setFirebaseAuthMode,
} from './lib/apiClient';
import { logOutFirebase } from './lib/firebase';
import {
  Exam,
  GeneratedCredential,
  LanguageCode,
  PrintSettings,
  Question,
  Subject,
  Submission,
  SystemDatabase,
  User,
} from './types/schema';

export default function App() {
  const [lang, setLang] = useState<LanguageCode>(() => {
    const saved = localStorage.getItem('zanst_lang') as LanguageCode | null;
    return saved === 'ar' || saved === 'en' || saved === 'ckb' || saved === 'kmr'
      ? saved
      : 'ckb';
  });

  const [printSettings, setPrintSettings] = useState<PrintSettings>(() => {
    try {
      const raw = localStorage.getItem('zanst_print_settings');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PrintSettings>;
        if (
          (parsed.paperSize === 'A3' || parsed.paperSize === 'A4' || parsed.paperSize === 'A5') &&
          (parsed.orientation === 'portrait' || parsed.orientation === 'landscape')
        ) {
          return { paperSize: parsed.paperSize, orientation: parsed.orientation };
        }
      }
    } catch {
      // ignore invalid storage
    }
    return { paperSize: 'A4', orientation: 'portrait' };
  });

  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authenticatedUser, setAuthenticatedUser] = useState<User | null>(null);
  const [initialGeneratedCreds, setInitialGeneratedCreds] = useState<
    GeneratedCredential[] | null
  >(null);

  const [db, setDb] = useState<SystemDatabase | null>(null);
  const [departmentSubjects, setDepartmentSubjects] = useState<Subject[]>([]);
  const [passwordVault, setPasswordVault] = useState<Record<string, string>>({});
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [adminTab, setAdminTab] = useState('overview');
  const [teacherTab, setTeacherTab] = useState('overview');
  const [studentTab, setStudentTab] = useState<'myExams' | 'results' | 'practice' | 'notices'>(
    'myExams'
  );
  const [publicVerifyParams, setPublicVerifyParams] = useState<{
    submissionId: string;
    code: string;
  } | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const verifyId = params.get('verify')?.trim();
    if (!verifyId) return null;
    return {
      submissionId: verifyId,
      code: params.get('code')?.trim() || '',
    };
  });

  // Active exam session state (persisted in sessionStorage for refresh resilience)
  const [activeExamSession, setActiveExamSession] = useState<{
    exam: Exam;
    submission: Submission;
  } | null>(null);

  const t = translations[lang];
  const dir = LANGUAGES.find((l) => l.code === lang)?.dir || 'rtl';

  useEffect(() => {
    document.documentElement.dir = dir;
    document.documentElement.lang = lang;
    localStorage.setItem('zanst_lang', lang);
  }, [dir, lang]);

  useEffect(() => {
    localStorage.setItem('zanst_print_settings', JSON.stringify(printSettings));
    let styleEl = document.getElementById('zanst-dynamic-page-style') as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'zanst-dynamic-page-style';
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = `@media print { @page { size: ${printSettings.paperSize} ${printSettings.orientation}; margin: 10mm; } }`;
  }, [printSettings]);

  const fetchAuthStatus = useCallback(async () => {
    setAuthLoading(true);
    setErrorMsg(null);
    try {
      const status = await apiClient.authStatus();
      setAuthStatus(status);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAuthStatus();
  }, [fetchAuthStatus]);

  const handleSignOut = useCallback(() => {
    setAuthToken(null);
    setFirebaseAuthMode(false);
    logOutFirebase().catch(() => {});
    sessionStorage.removeItem('zanst_active_attempt_id');
    setActiveExamSession(null);
    setAuthenticatedUser(null);
    setInitialGeneratedCreds(null);
    setPasswordVault({});
    setDepartmentSubjects([]);
    setDb(null);
    setAdminTab('overview');
    setTeacherTab('overview');
    setStudentTab('myExams');
    fetchAuthStatus();
  }, [fetchAuthStatus]);

  const loadBootstrap = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await apiClient.bootstrap();
      setServerOffsetMs(data.serverTime - Date.now());
      setAuthenticatedUser(data.currentUser);
      setPasswordVault(data.passwordVault || {});
      setDepartmentSubjects(data.departmentSubjects || data.subjects || []);
      setDb({
        academicYears: data.academicYears,
        departments: data.departments,
        stages: data.stages || [],
        sections: data.sections || [],
        subjects: data.subjects,
        users: data.users,
        questions: data.questions,
        exams: data.exams,
        submissions: data.submissions,
        auditLogs: data.auditLogs,
        institutionSettings: data.institutionSettings,
        attendanceRecords: data.attendanceRecords || [],
        announcements: data.announcements || [],
      });

      // Restore active exam session if student refreshed mid-exam
      const savedAttemptId = sessionStorage.getItem('zanst_active_attempt_id');
      if (savedAttemptId) {
        const activeSub = data.submissions.find(
          (s) => s.id === savedAttemptId && s.status === 'in_progress'
        );
        const activeEx = activeSub
          ? data.exams.find((e) => e.id === activeSub.examId)
          : undefined;
        if (activeSub && activeEx) {
          setActiveExamSession({ exam: activeEx, submission: activeSub });
        } else {
          sessionStorage.removeItem('zanst_active_attempt_id');
        }
      }
    } catch (err) {
      const message = (err as Error).message;
      setErrorMsg(message);
      if (message.toLowerCase().includes('auth') || message.includes('401')) {
        handleSignOut();
      }
    } finally {
      setLoading(false);
    }
  }, [handleSignOut]);

  const refreshBootstrapSilently = useCallback(async () => {
    try {
      const data = await apiClient.bootstrap();
      setServerOffsetMs(data.serverTime - Date.now());
      setAuthenticatedUser(data.currentUser);
      setPasswordVault(data.passwordVault || {});
      setDepartmentSubjects(data.departmentSubjects || data.subjects || []);
      setDb({
        academicYears: data.academicYears,
        departments: data.departments,
        stages: data.stages || [],
        sections: data.sections || [],
        subjects: data.subjects,
        users: data.users,
        questions: data.questions,
        exams: data.exams,
        submissions: data.submissions,
        auditLogs: data.auditLogs,
        institutionSettings: data.institutionSettings,
        attendanceRecords: data.attendanceRecords || [],
        announcements: data.announcements || [],
      });
    } catch {
      // silent background poll; keep existing state intact
    }
  }, []);

  useEffect(() => {
    if (authenticatedUser) {
      loadBootstrap();
    }
  }, [authenticatedUser?.id, loadBootstrap]);

  const currentUser = useMemo(() => {
    if (!authenticatedUser) return null;
    if (!db) return authenticatedUser;
    return db.users.find((u) => u.id === authenticatedUser.id) || authenticatedUser;
  }, [authenticatedUser, db]);

  const handleStartExam = async (exam: Exam, accessPin?: string) => {
    if (!currentUser) return;
    setErrorMsg(null);
    try {
      const res = await apiClient.startAttempt(exam.id, accessPin);
      setServerOffsetMs(res.serverTime - Date.now());
      sessionStorage.setItem('zanst_active_attempt_id', res.submission.id);
      setDb((prev) => {
        if (!prev) return prev;
        const exists = prev.submissions.some((s) => s.id === res.submission.id);
        const questionMap = new Map<string, Question>(prev.questions.map((q) => [q.id, q]));
        for (const q of res.questions || []) {
          questionMap.set(q.id, q);
        }
        return {
          ...prev,
          questions: Array.from(questionMap.values()),
          submissions: exists
            ? prev.submissions.map((s) => (s.id === res.submission.id ? res.submission : s))
            : [res.submission, ...prev.submissions],
          auditLogs: res.auditLogs || prev.auditLogs,
        };
      });
      setActiveExamSession({ exam, submission: res.submission });
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  if (publicVerifyParams) {
    return (
      <PublicVerifyPage
        submissionId={publicVerifyParams.submissionId}
        initialCode={publicVerifyParams.code}
        lang={lang}
        onLangChange={setLang}
        t={t}
        dir={dir}
        onBackToApp={() => {
          if (typeof window !== 'undefined') {
            window.history.replaceState({}, '', window.location.pathname);
          }
          setPublicVerifyParams(null);
        }}
      />
    );
  }

  if (authLoading || (authenticatedUser && loading && !db)) {
    return (
      <div className="min-h-screen bg-slate-50 p-6">
        <div className="mx-auto max-w-6xl space-y-6 animate-pulse">
          <div className="h-14 rounded-xl bg-slate-200/80" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div className="h-24 rounded-xl bg-slate-200/70" />
            <div className="h-24 rounded-xl bg-slate-200/70" />
            <div className="h-24 rounded-xl bg-slate-200/70" />
            <div className="h-24 rounded-xl bg-slate-200/70" />
          </div>
          <div className="h-64 rounded-xl bg-slate-200/70" />
        </div>
      </div>
    );
  }

  if (!authenticatedUser) {
    if (!authStatus) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
          <div className="max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center space-y-4">
            <p className="text-sm font-medium text-red-700">
              {errorMsg || 'Failed to connect to authentication server'}
            </p>
            <button
              onClick={fetchAuthStatus}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
            >
              <RefreshCw className="h-4 w-4" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      );
    }

    return (
      <AuthScreen
        t={t}
        lang={lang}
        onLangChange={setLang}
        authStatus={authStatus}
        onAuthenticated={(user, initialCreds) => {
          if (initialCreds && initialCreds.length > 0) {
            setInitialGeneratedCreds(initialCreds);
            setAdminTab('admins');
          }
          setAuthenticatedUser(user);
        }}
      />
    );
  }

  if (!db || !currentUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center space-y-4">
          <p className="text-sm font-medium text-red-700">{errorMsg || 'Failed to load data'}</p>
          <div className="flex items-center justify-center gap-2">
            <button
              onClick={loadBootstrap}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
            >
              <RefreshCw className="h-4 w-4" />
              <span>Retry</span>
            </button>
            <button
              onClick={handleSignOut}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <LogOut className="h-4 w-4" />
              <span>{t.auth.signOutBtn}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const activeRole = currentUser.role;
  const isMainAdmin =
    activeRole === 'admin' &&
    Boolean(currentUser.isMainAdmin || currentUser.id === 'usr-admin-1');

  // Distraction-Free Active Exam Room
  if (activeExamSession) {
    return (
      <ExamRoom
        t={t}
        dir={dir}
        exam={activeExamSession.exam}
        initialSubmission={activeExamSession.submission}
        serverTimeOffsetMs={serverOffsetMs}
        questions={db.questions}
        onCompleted={(finalSub, auditLogs) => {
          sessionStorage.removeItem('zanst_active_attempt_id');
          setActiveExamSession(null);
          setDb((prev) =>
            prev
              ? {
                  ...prev,
                  submissions: prev.submissions.map((s) =>
                    s.id === finalSub.id ? finalSub : s
                  ),
                  auditLogs: auditLogs || prev.auditLogs,
                }
              : prev
          );
          loadBootstrap();
        }}
        onExit={() => {
          sessionStorage.removeItem('zanst_active_attempt_id');
          setActiveExamSession(null);
          loadBootstrap();
        }}
      />
    );
  }

  const navItems =
    activeRole === 'admin'
      ? [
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
        ]
      : activeRole === 'teacher'
        ? [
            { id: 'overview', label: t.nav.overview },
            { id: 'analytics', label: t.nav.analytics },
            { id: 'questionBank', label: t.nav.questionBank },
            { id: 'exams', label: t.nav.exams },
            { id: 'proctoring', label: t.nav.proctoring },
            { id: 'grading', label: t.nav.grading },
            { id: 'attendance', label: t.wave2.attendanceNav },
            { id: 'announcements', label: t.wave2.announcementsNav },
          ]
        : [
            { id: 'myExams', label: t.nav.myExams },
            { id: 'results', label: t.nav.results },
            { id: 'practice', label: t.wave2.practiceNav },
            { id: 'notices', label: t.wave2.announcementsNav },
          ];

  const activeDepartmentName = db.departments.find((d) => d.id === currentUser.departmentId)?.name;
  const activeStageName = (db.stages || []).find((st) => st.id === currentUser.stageId)?.name;
  const activeSectionName = (db.sections || []).find((sc) => sc.id === currentUser.sectionId)?.name;

  const effectiveBrandName = db.institutionSettings?.institutionName?.trim() || t.brand;
  const effectiveBrandSubtitle =
    db.institutionSettings?.institutionSubtitle?.trim() || t.brandSubtitle;

  return (
    <div className="min-h-screen bg-[#F4F8FF] text-slate-900">
      {/* 3-Zone Top Bar Contract */}
      <header className="no-print border-b border-sky-200/80 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="#top"
            onClick={(e) => e.preventDefault()}
            className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            {db.institutionSettings?.institutionLogoUrl ? (
              <img
                src={db.institutionSettings.institutionLogoUrl}
                alt=""
                className="h-8 w-8 rounded-lg border border-sky-200 bg-white object-contain p-0.5"
              />
            ) : (
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sky-700">
                <GraduationCap className="h-5 w-5" />
              </span>
            )}
            <span>{effectiveBrandName}</span>
          </a>

          {/* Zone 2: Concise single-line navigation links */}
          <nav className="hidden md:flex items-center gap-1.5 text-sm font-medium text-slate-600 overflow-x-auto">
            {navItems.map((item) => {
              const isActive =
                (activeRole === 'admin' && adminTab === item.id) ||
                (activeRole === 'teacher' && teacherTab === item.id) ||
                (activeRole === 'student' && studentTab === item.id);
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    if (activeRole === 'admin') setAdminTab(item.id);
                    if (activeRole === 'teacher') setTeacherTab(item.id);
                    if (activeRole === 'student')
                      setStudentTab(item.id as 'myExams' | 'results' | 'practice' | 'notices');
                  }}
                  className={`whitespace-nowrap shrink-0 rounded-lg px-3 py-1.5 transition-colors ${
                    isActive
                      ? 'border border-sky-200 bg-sky-50 text-sky-800 font-semibold'
                      : 'hover:bg-sky-50/50 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: PWA Install & Sign Out Primary Action */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton
              label={t.enhancements.installAppBtn}
              modalTitle={t.enhancements.installAppTitle}
              iosSteps={t.enhancements.installAppIosSteps}
              closeLabel={t.common.close}
            />
            <button
              onClick={handleSignOut}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-700 whitespace-nowrap shrink-0 transition-colors"
            >
              <LogOut className="h-4 w-4" />
              <span>{t.auth.signOutBtn}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-6 pb-20 md:pb-6 sm:px-6 space-y-6">
        {/* Authenticated Account Info & Language Switcher */}
        <section className="no-print flex flex-col gap-4 rounded-xl border border-sky-200/80 bg-gradient-to-l from-sky-50/80 via-white to-indigo-50/70 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-base font-bold text-slate-900">{effectiveBrandSubtitle}</h1>
            <p className="text-xs text-slate-600 mt-1">
              {t.activeProfile}:{' '}
              <span className="font-semibold text-slate-900">{currentUser.fullName}</span>{' '}
              <span aria-hidden="true">·</span>{' '}
              <span dir="ltr" className="font-mono text-sky-800 font-medium">
                @{currentUser.username}
              </span>{' '}
              <span aria-hidden="true">·</span>{' '}
              <span className="font-medium text-indigo-800">
                {isMainAdmin ? t.roles.mainAdmin : t.roles[currentUser.role]}
              </span>
              {currentUser.studentCode ? ` · ${currentUser.studentCode}` : ''}
              {activeDepartmentName ? ` · ${activeDepartmentName}` : ''}
              {activeStageName ? ` · ${activeStageName}` : ''}
              {activeSectionName ? ` · ${activeSectionName}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <PrintControlsBar
              t={t}
              settings={printSettings}
              onChange={setPrintSettings}
            />
            {/* Localization Switcher (Kurdish Sorani / Badini / Arabic / English) */}
            <div className="flex items-center gap-1 rounded-lg border border-sky-200/80 bg-white/80 p-1">
              {LANGUAGES.map((l) => (
                <button
                  key={l.code}
                  onClick={() => setLang(l.code)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    lang === l.code
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-sky-50 hover:text-slate-900'
                  }`}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {errorMsg && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {errorMsg}
          </div>
        )}

        {/* Role-Based Dashboard View */}
        {activeRole === 'admin' && (
          <AdminDashboard
            t={t}
            dir={dir}
            printSettings={printSettings}
            currentUser={currentUser}
            activeTab={adminTab}
            onTabChange={setAdminTab}
            academicYears={db.academicYears}
            departments={db.departments}
            stages={db.stages || []}
            sections={db.sections || []}
            subjects={db.subjects}
            users={db.users}
            questions={db.questions}
            exams={db.exams}
            submissions={db.submissions}
            passwordVault={passwordVault}
            initialGeneratedCredentials={initialGeneratedCreds}
            onClearInitialGeneratedCredentials={() => setInitialGeneratedCreds(null)}
            auditLogs={db.auditLogs}
            institutionSettings={db.institutionSettings}
            attendanceRecords={db.attendanceRecords || []}
            announcements={db.announcements || []}
            onDataUpdate={(patch) => {
              if (patch.passwordVault) {
                setPasswordVault(patch.passwordVault);
              }
              const { passwordVault: _omit, ...dbPatch } = patch;
              setDb((prev) => (prev ? { ...prev, ...dbPatch } : prev));
            }}
          />
        )}

        {activeRole === 'teacher' && (
          <TeacherDashboard
            t={t}
            dir={dir}
            printSettings={printSettings}
            onPrintSettingsChange={setPrintSettings}
            currentUser={currentUser}
            activeTab={teacherTab}
            onTabChange={setTeacherTab}
            departments={db.departments}
            stages={db.stages || []}
            sections={db.sections || []}
            subjects={db.subjects}
            departmentSubjects={departmentSubjects}
            users={db.users}
            questions={db.questions}
            exams={db.exams}
            submissions={db.submissions}
            institutionSettings={db.institutionSettings}
            attendanceRecords={db.attendanceRecords || []}
            announcements={db.announcements || []}
            serverTimeOffsetMs={serverOffsetMs}
            onRefreshLive={refreshBootstrapSilently}
            onDataUpdate={(patch) => setDb((prev) => (prev ? { ...prev, ...patch } : prev))}
          />
        )}

        {activeRole === 'student' && (
          <StudentDashboard
            t={t}
            dir={dir}
            activeTab={studentTab}
            onTabChange={(next) =>
              setStudentTab(next as 'myExams' | 'results' | 'practice' | 'notices')
            }
            currentUser={currentUser}
            departments={db.departments}
            stages={db.stages || []}
            sections={db.sections || []}
            subjects={db.subjects}
            exams={db.exams}
            questions={db.questions}
            submissions={db.submissions}
            attendanceRecords={db.attendanceRecords || []}
            announcements={db.announcements || []}
            institutionSettings={db.institutionSettings}
            onStartExam={handleStartExam}
            onDataUpdate={(patch) => setDb((prev) => (prev ? { ...prev, ...patch } : prev))}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden no-print fixed bottom-0 inset-x-0 z-40 border-t border-sky-200 bg-white/95 backdrop-blur-xs"
      >
        <div className="flex items-center gap-1 overflow-x-auto px-2 py-2">
          {navItems.map((item) => {
            const isActive =
              (activeRole === 'admin' && adminTab === item.id) ||
              (activeRole === 'teacher' && teacherTab === item.id) ||
              (activeRole === 'student' && studentTab === item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (activeRole === 'admin') setAdminTab(item.id);
                  if (activeRole === 'teacher') setTeacherTab(item.id);
                  if (activeRole === 'student')
                    setStudentTab(item.id as 'myExams' | 'results' | 'practice' | 'notices');
                }}
                className={`whitespace-nowrap shrink-0 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                  isActive
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-sky-50 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </nav>

      <OfflineIndicator message={t.enhancements.offlineNotice} />
    </div>
  );
}
