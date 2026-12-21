import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  CheckCircle2,
  Clock,
  Download,
  Lock,
  MessageSquareWarning,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  StopCircle,
  Volume2,
  VolumeX,
  Wifi,
  X,
} from 'lucide-react';
import { TranslationDict } from '../i18n/translations';
import { apiClient } from '../lib/apiClient';
import { playFiveMinuteChime, unlockAudioContext } from '../lib/audioAlert';
import { exportViolationsCsv, exportViolationsExcel } from '../lib/exportUtils';
import { connectProctorWebSocket, type ProctorConnectionMode } from '../lib/proctorSocket';
import { AuditLog, Exam, Subject, Submission, User } from '../types/schema';

interface TeacherProctoringPanelProps {
  t: TranslationDict;
  exams: Exam[];
  subjects: Subject[];
  users: User[];
  submissions: Submission[];
  serverTimeOffsetMs: number;
  initialExamFilter?: string;
  onRefreshLive: () => Promise<void>;
  onSubmissionExtended: (submission: Submission, auditLogs: AuditLog[]) => void;
}

function isAnswerProvided(ans: Submission['answers'][string] | undefined): boolean {
  if (!ans) return false;
  if (ans.selectedOptionIds && ans.selectedOptionIds.length > 0) return true;
  if (typeof ans.booleanAnswer === 'boolean') return true;
  if (ans.textAnswer && ans.textAnswer.trim().length > 0) return true;
  if (ans.matchingSelections && Object.values(ans.matchingSelections).some(Boolean)) {
    return true;
  }
  return false;
}

function formatRemaining(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const remSec = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(remSec).padStart(2, '0')}`;
}

export const TeacherProctoringPanel: React.FC<TeacherProctoringPanelProps> = ({
  t,
  exams,
  subjects,
  users,
  submissions,
  serverTimeOffsetMs,
  initialExamFilter = 'all',
  onRefreshLive,
  onSubmissionExtended,
}) => {
  const [examFilter, setExamFilter] = useState<string>(initialExamFilter);
  const [searchQuery, setSearchQuery] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [refreshing, setRefreshing] = useState(false);
  const [busySubId, setBusySubId] = useState<string | null>(null);
  const [customMinutesMap, setCustomMinutesMap] = useState<Record<string, string>>({});
  const [warnTargetId, setWarnTargetId] = useState<string | null>(null);
  const [warnMessage, setWarnMessage] = useState('');
  const [confirmForceId, setConfirmForceId] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [wsMode, setWsMode] = useState<ProctorConnectionMode>('disconnected');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkWarnOpen, setBulkWarnOpen] = useState(false);
  const [bulkWarnText, setBulkWarnText] = useState('');
  const [bulkExtendMins, setBulkExtendMins] = useState('5');
  const [proctorSoundEnabled, setProctorSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('zanst_proctor_sound') === 'true';
    } catch {
      return false;
    }
  });
  const fiveMinChimedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setExamFilter(initialExamFilter);
  }, [initialExamFilter]);

  // 1-second local clock tick for live remaining countdowns
  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  // Real-time WebSocket proctoring push updates with polling fallback mode
  useEffect(() => {
    const disconnect = connectProctorWebSocket(
      (event) => {
        if (event.type === 'proctor:submission_update') {
          onSubmissionExtended(event.submission, []);
        }
      },
      setWsConnected,
      setWsMode
    );
    return disconnect;
  }, [onSubmissionExtended]);

  // Fallback HTTP poll every 10 seconds while proctoring tab is open
  useEffect(() => {
    const poll = setInterval(() => {
      onRefreshLive().catch(() => {});
    }, 10_000);
    return () => clearInterval(poll);
  }, [onRefreshLive]);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const examMap = useMemo(() => new Map(exams.map((e) => [e.id, e])), [exams]);
  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);

  const activeSubmissions = useMemo(
    () => submissions.filter((s) => s.status === 'in_progress'),
    [submissions]
  );

  const matchesFilter = (s: Submission) => {
    if (examFilter !== 'all' && s.examId !== examFilter) return false;
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const stu = userMap.get(s.studentId);
      const ex = examMap.get(s.examId);
      const matchStudent =
        (stu?.fullName || '').toLowerCase().includes(q) ||
        (stu?.username || '').toLowerCase().includes(q) ||
        (stu?.studentCode || '').toLowerCase().includes(q);
      const matchExam = (ex?.title || '').toLowerCase().includes(q);
      if (!matchStudent && !matchExam) return false;
    }
    return true;
  };

  const filteredActive = useMemo(
    () =>
      activeSubmissions
        .filter(matchesFilter)
        .sort((a, b) => new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime()),
    [activeSubmissions, examFilter, searchQuery, userMap, examMap]
  );

  const recentClosed = useMemo(
    () =>
      submissions
        .filter((s) => s.status !== 'in_progress')
        .filter(matchesFilter)
        .sort(
          (a, b) =>
            new Date(b.submittedAt || b.startedAt).getTime() -
            new Date(a.submittedAt || a.startedAt).getTime()
        )
        .slice(0, 12),
    [submissions, examFilter, searchQuery, userMap, examMap]
  );

  const timelineEvents = useMemo(() => {
    interface FeedItem {
      id: string;
      kind: 'violation' | 'warning' | 'forced';
      timestamp: string;
      studentName: string;
      examTitle: string;
      detail: string;
    }
    const items: FeedItem[] = [];
    for (const s of submissions) {
      if (examFilter !== 'all' && s.examId !== examFilter) continue;
      const stu = userMap.get(s.studentId);
      const ex = examMap.get(s.examId);
      const studentName = stu?.fullName || s.studentId;
      const examTitle = ex?.title || s.examId;

      for (const v of s.violations || []) {
        items.push({
          id: `${s.id}-${v.id}`,
          kind: 'violation',
          timestamp: v.timestamp,
          studentName,
          examTitle,
          detail:
            v.type === 'fullscreen_exit'
              ? t.enhancements.fullscreenExitViolation
              : v.detail,
        });
      }
      for (const w of s.proctorWarnings || []) {
        items.push({
          id: `${s.id}-${w.id}`,
          kind: 'warning',
          timestamp: w.sentAt,
          studentName,
          examTitle,
          detail: w.message,
        });
      }
      if (s.autoSubmittedReason === 'teacher_forced' && s.submittedAt) {
        items.push({
          id: `${s.id}-forced`,
          kind: 'forced',
          timestamp: s.submittedAt,
          studentName,
          examTitle,
          detail: t.enhancements.forceSubmittedMsg,
        });
      }
    }
    return items
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 20);
  }, [submissions, examFilter, userMap, examMap, t.enhancements]);

  const kpiStats = useMemo(() => {
    const serverNow = nowMs + serverTimeOffsetMs;
    let flagged = 0;
    let expiringSoon = 0;
    for (const s of filteredActive) {
      if (s.violations.length > 0) flagged++;
      const secLeft = Math.floor((new Date(s.expiresAt).getTime() - serverNow) / 1000);
      if (secLeft > 0 && secLeft <= 300) expiringSoon++;
    }
    return {
      totalActive: filteredActive.length,
      flagged,
      expiringSoon,
    };
  }, [filteredActive, nowMs, serverTimeOffsetMs]);

  // Optional 5-minute countdown chime for live proctoring sessions
  useEffect(() => {
    const serverNow = nowMs + serverTimeOffsetMs;
    const triggeredNames: string[] = [];
    for (const s of activeSubmissions) {
      if (s.isPaused) continue;
      const secLeft = Math.floor((new Date(s.expiresAt).getTime() - serverNow) / 1000);
      if (secLeft > 300) {
        fiveMinChimedIdsRef.current.delete(s.id);
        continue;
      }
      if (secLeft > 0 && secLeft <= 300 && !fiveMinChimedIdsRef.current.has(s.id)) {
        fiveMinChimedIdsRef.current.add(s.id);
        const stuName = userMap.get(s.studentId)?.fullName || s.studentId;
        triggeredNames.push(stuName);
      }
    }
    if (proctorSoundEnabled && triggeredNames.length > 0) {
      playFiveMinuteChime();
      const label =
        triggeredNames.length === 1
          ? triggeredNames[0]
          : `${triggeredNames[0]} (+${triggeredNames.length - 1})`;
      setNoticeMsg(`${t.examRoom.finalFiveMinutesAlert} · ${label}`);
      setTimeout(() => setNoticeMsg(null), 6000);
    }
  }, [activeSubmissions, nowMs, serverTimeOffsetMs, proctorSoundEnabled, userMap, t.examRoom.finalFiveMinutesAlert]);

  const handleToggleProctorSound = () => {
    const next = !proctorSoundEnabled;
    setProctorSoundEnabled(next);
    try {
      localStorage.setItem('zanst_proctor_sound', String(next));
    } catch {
      // ignore storage errors
    }
    if (next) {
      unlockAudioContext();
      playFiveMinuteChime();
    }
  };

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshLive();
    } finally {
      setRefreshing(false);
    }
  };

  const showToast = (msg: string) => {
    setNoticeMsg(msg);
    setTimeout(() => setNoticeMsg(null), 5000);
  };

  const handleGrantMinutes = async (sub: Submission, minutes: number) => {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) {
      setErrorMsg('1–180');
      return;
    }
    setBusySubId(sub.id);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await apiClient.extendSubmissionTime(sub.id, { extraMinutes: minutes });
      onSubmissionExtended(res.submission, res.auditLogs);
      const stu = userMap.get(sub.studentId);
      setCustomMinutesMap((prev) => ({ ...prev, [sub.id]: '' }));
      showToast(
        `${t.proctoring.grantedSuccess}: +${minutes} ${t.common.minutes} · ${
          stu?.fullName || sub.studentId
        }`
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusySubId(null);
    }
  };

  const handleSendWarning = async (sub: Submission) => {
    const trimmed = warnMessage.trim();
    if (!trimmed) return;
    setBusySubId(sub.id);
    setErrorMsg(null);
    try {
      const res = await apiClient.warnExaminee(sub.id, trimmed);
      onSubmissionExtended(res.submission, res.auditLogs);
      setWarnTargetId(null);
      setWarnMessage('');
      showToast(`${t.enhancements.warningSentMsg} · ${userMap.get(sub.studentId)?.fullName || ''}`);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusySubId(null);
    }
  };

  const handleForceSubmit = async (sub: Submission) => {
    setBusySubId(sub.id);
    setErrorMsg(null);
    try {
      const res = await apiClient.forceSubmitAttempt(sub.id);
      onSubmissionExtended(res.submission, res.auditLogs);
      setConfirmForceId(null);
      showToast(
        `${t.enhancements.forceSubmittedMsg} · ${userMap.get(sub.studentId)?.fullName || ''}`
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusySubId(null);
    }
  };

  const handleReopenAttempt = async (sub: Submission) => {
    setBusySubId(sub.id);
    setErrorMsg(null);
    try {
      const res = await apiClient.reopenAttempt(sub.id, 15);
      onSubmissionExtended(res.submission, res.auditLogs);
      showToast(`${t.enhancements.reopenedMsg} · ${userMap.get(sub.studentId)?.fullName || ''}`);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusySubId(null);
    }
  };

  const handleTogglePause = async (sub: Submission) => {
    setBusySubId(sub.id);
    setErrorMsg(null);
    try {
      const res = sub.isPaused
        ? await apiClient.resumeAttempt(sub.id)
        : await apiClient.pauseAttempt(sub.id);
      onSubmissionExtended(res.submission, res.auditLogs);
      const name = userMap.get(sub.studentId)?.fullName || '';
      showToast(
        `${sub.isPaused ? t.enhancements.resumedToast : t.enhancements.pausedToast} · ${name}`
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusySubId(null);
    }
  };

  const handleBulkWarn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (examFilter === 'all' || !bulkWarnText.trim()) return;
    setBulkBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.bulkWarnExaminees(examFilter, bulkWarnText.trim());
      for (const s of res.submissions) {
        onSubmissionExtended(s, res.auditLogs);
      }
      setBulkWarnText('');
      setBulkWarnOpen(false);
      showToast(`${t.enhancements.bulkUpdatedToast}: ${res.updatedCount}`);
      await onRefreshLive();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkPause = async () => {
    if (examFilter === 'all') return;
    setBulkBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.bulkPauseExam(examFilter);
      for (const s of res.submissions) {
        onSubmissionExtended(s, res.auditLogs);
      }
      showToast(`${t.enhancements.bulkUpdatedToast}: ${res.updatedCount}`);
      await onRefreshLive();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkResume = async () => {
    if (examFilter === 'all') return;
    setBulkBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.bulkResumeExam(examFilter);
      for (const s of res.submissions) {
        onSubmissionExtended(s, res.auditLogs);
      }
      showToast(`${t.enhancements.bulkUpdatedToast}: ${res.updatedCount}`);
      await onRefreshLive();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkExtend = async (minutes: number) => {
    if (examFilter === 'all' || !Number.isInteger(minutes) || minutes < 1 || minutes > 180) return;
    setBulkBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.bulkExtendExam(examFilter, { extraMinutes: minutes });
      for (const s of res.submissions) {
        onSubmissionExtended(s, res.auditLogs);
      }
      showToast(`${t.enhancements.bulkUpdatedToast}: +${minutes}m (${res.updatedCount})`);
      await onRefreshLive();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBulkBusy(false);
    }
  };

  const violationsScope = useMemo(
    () => (examFilter === 'all' ? submissions : submissions.filter((s) => s.examId === examFilter)),
    [submissions, examFilter]
  );

  const approxServerNow = nowMs + serverTimeOffsetMs;

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-red-600">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {noticeMsg && (
        <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{noticeMsg}</span>
          </div>
          <button type="button" onClick={() => setNoticeMsg(null)} className="text-emerald-700">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Header & Controls */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">{t.proctoring.title}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t.proctoring.subtitle} · {t.proctoring.liveSyncHint}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={handleToggleProctorSound}
                aria-pressed={proctorSoundEnabled}
                title={proctorSoundEnabled ? t.examRoom.soundAlertOn : t.examRoom.soundAlertOff}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
                  proctorSoundEnabled
                    ? 'border-amber-200 bg-amber-50 text-amber-800'
                    : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-700'
                }`}
              >
                {proctorSoundEnabled ? (
                  <Volume2 className="h-3.5 w-3.5" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5" />
                )}
                <span>{proctorSoundEnabled ? t.examRoom.soundAlertOn : t.examRoom.soundAlertOff}</span>
              </button>
              {proctorSoundEnabled && (
                <button
                  type="button"
                  onClick={() => {
                    unlockAudioContext();
                    playFiveMinuteChime();
                  }}
                  title={t.examRoom.testChimeBtn}
                  aria-label={t.examRoom.testChimeBtn}
                  className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-500 hover:bg-slate-50 hover:text-slate-800 transition-colors"
                >
                  <Bell className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium whitespace-nowrap ${
                wsConnected
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : wsMode === 'polling'
                    ? 'border-amber-200 bg-amber-50 text-amber-800'
                    : 'border-slate-200 bg-slate-50 text-slate-500'
              }`}
            >
              <Wifi className="h-3.5 w-3.5" />
              <span>
                {wsConnected
                  ? t.enhancements.wsLiveBadge
                  : wsMode === 'polling'
                    ? t.enhancements.wsPollingBadge
                    : t.enhancements.wsReconnectingBadge}
              </span>
            </span>
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{t.proctoring.refreshLive}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 start-3 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.common.search}
              className="w-full rounded-lg border border-slate-200 bg-white py-2 ps-9 pe-3 text-xs focus:border-blue-600 focus:outline-none"
            />
          </div>
          <select
            value={examFilter}
            onChange={(e) => setExamFilter(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">{t.common.all}</option>
            {exams.map((ex) => {
              const count = activeSubmissions.filter((s) => s.examId === ex.id).length;
              return (
                <option key={ex.id} value={ex.id}>
                  {ex.title} ({count})
                </option>
              );
            })}
          </select>
        </div>

        {/* Bulk Controls & Violation Log Export */}
        <div className="flex flex-col gap-2.5 border-t border-slate-100 pt-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              {t.enhancements.bulkControlsTitle}
            </span>
            {examFilter === 'all' ? (
              <span className="text-xs text-slate-400">{t.enhancements.bulkSelectExamHint}</span>
            ) : (
              <>
                <button
                  type="button"
                  disabled={bulkBusy || filteredActive.length === 0}
                  onClick={() => setBulkWarnOpen((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-40 whitespace-nowrap"
                >
                  <MessageSquareWarning className="h-3.5 w-3.5" />
                  <span>{t.enhancements.bulkWarnBtn}</span>
                </button>
                <button
                  type="button"
                  disabled={bulkBusy || filteredActive.length === 0}
                  onClick={handleBulkPause}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-200 disabled:opacity-40 whitespace-nowrap"
                >
                  <Pause className="h-3.5 w-3.5" />
                  <span>{t.enhancements.bulkPauseAllBtn}</span>
                </button>
                <button
                  type="button"
                  disabled={bulkBusy || filteredActive.length === 0}
                  onClick={handleBulkResume}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-40 whitespace-nowrap"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{t.enhancements.bulkResumeAllBtn}</span>
                </button>
                <div className="inline-flex items-center gap-1">
                  {[5, 10].map((m) => (
                    <button
                      key={m}
                      type="button"
                      disabled={bulkBusy || filteredActive.length === 0}
                      onClick={() => handleBulkExtend(m)}
                      className="rounded-lg border border-blue-200 bg-blue-50 px-2 py-1.5 font-mono text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-40 whitespace-nowrap"
                    >
                      +{m}m
                    </button>
                  ))}
                  <input
                    type="number"
                    min={1}
                    max={180}
                    dir="ltr"
                    value={bulkExtendMins}
                    onChange={(e) => setBulkExtendMins(e.target.value)}
                    className="w-14 rounded-lg border border-slate-200 px-2 py-1 text-xs font-mono tabular-nums"
                  />
                  <button
                    type="button"
                    disabled={bulkBusy || filteredActive.length === 0}
                    onClick={() => {
                      const parsed = Number.parseInt(bulkExtendMins, 10);
                      if (Number.isInteger(parsed)) handleBulkExtend(parsed);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{t.enhancements.bulkExtendAllBtn}</span>
                  </button>
                </div>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => exportViolationsCsv(violationsScope, exams, users)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{t.enhancements.exportViolationsCsv}</span>
            </button>
            <button
              type="button"
              onClick={() => exportViolationsExcel(violationsScope, exams, users)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{t.enhancements.exportViolationsExcel}</span>
            </button>
          </div>
        </div>

        {bulkWarnOpen && examFilter !== 'all' && (
          <form onSubmit={handleBulkWarn} className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/70 p-2.5">
            <Bell className="h-4 w-4 text-amber-700 shrink-0" />
            <input
              type="text"
              autoFocus
              value={bulkWarnText}
              onChange={(e) => setBulkWarnText(e.target.value)}
              placeholder={t.enhancements.bulkWarnPlaceholder}
              className="min-w-0 flex-1 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs focus:border-amber-600 focus:outline-none"
            />
            <button
              type="submit"
              disabled={bulkBusy || !bulkWarnText.trim()}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{t.enhancements.sendWarningBtn}</span>
            </button>
          </form>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">{t.proctoring.activeExaminees}</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {kpiStats.totalActive}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">{t.proctoring.expiringSoon}</p>
          <p
            className={`mt-2 text-2xl font-bold tabular-nums ${
              kpiStats.expiringSoon > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {kpiStats.expiringSoon}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">{t.proctoring.flaggedAttempts}</p>
          <p
            className={`mt-2 text-2xl font-bold tabular-nums ${
              kpiStats.flagged > 0 ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {kpiStats.flagged}
          </p>
        </div>
      </div>

      {/* Active Examinees Proctoring Table */}
      {filteredActive.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center space-y-3">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
            <Clock className="h-5 w-5" />
          </div>
          <h3 className="text-sm font-semibold text-slate-900">
            {t.proctoring.noActiveStudentsTitle}
          </h3>
          <p className="mx-auto max-w-lg text-xs text-slate-500 leading-relaxed">
            {t.proctoring.noActiveStudentsDesc}
          </p>
          <button
            type="button"
            onClick={handleManualRefresh}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{t.proctoring.refreshLive}</span>
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-start text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3 text-start">{t.roles.student}</th>
                <th className="px-4 py-3 text-start">{t.nav.exams}</th>
                <th className="px-4 py-3 text-end">{t.proctoring.answeredProgress}</th>
                <th className="px-4 py-3 text-end">{t.examRoom.violations}</th>
                <th className="px-4 py-3 text-end">{t.proctoring.timeRemaining}</th>
                <th className="px-4 py-3 text-end">{t.proctoring.grantExtraTime}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredActive.map((sub) => {
                const stu = userMap.get(sub.studentId);
                const ex = examMap.get(sub.examId);
                const subject = ex ? subjectMap.get(ex.subjectId) : undefined;
                const answeredCount = sub.orderedQuestionIds.filter((qId) =>
                  isAnswerProvided(sub.answers[qId])
                ).length;
                const totalQ = sub.orderedQuestionIds.length;
                const expiresMs = new Date(sub.expiresAt).getTime();
                const secLeft = Math.max(0, Math.floor((expiresMs - approxServerNow) / 1000));
                const isBusy = busySubId === sub.id;
                const customVal = customMinutesMap[sub.id] ?? '';

                return (
                  <React.Fragment key={sub.id}>
                    <tr className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-slate-900">
                            {stu?.fullName || sub.studentId}
                          </span>
                          {(sub.accommodationAppliedPercent ?? 0) > 0 && (
                            <span className="inline-flex items-center rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 tabular-nums">
                              +{sub.accommodationAppliedPercent}%
                            </span>
                          )}
                          {sub.isPaused && (
                            <span className="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              {t.enhancements.pausedBadge}
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-mono text-slate-500" dir="ltr">
                          {stu?.username ? `@${stu.username}` : sub.studentId}
                          {stu?.studentCode ? ` · ${stu.studentCode}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-xs font-semibold text-slate-900">
                          {ex?.title || sub.examId}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {subject?.name || '—'} · #{sub.attemptNumber}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-end font-mono text-xs tabular-nums text-slate-700">
                        {answeredCount} / {totalQ}
                      </td>
                      <td className="px-4 py-3 text-end font-mono text-xs tabular-nums">
                        <div className="inline-flex flex-col items-end gap-0.5">
                          <span
                            className={`inline-flex items-center gap-1 ${
                              sub.violations.length > 0
                                ? 'font-semibold text-red-700'
                                : 'text-slate-500'
                            }`}
                          >
                            {sub.violations.length > 0 && (
                              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                            )}
                            {sub.violations.length} / {ex?.maxViolations ?? 3}
                          </span>
                          {sub.violations.length >= 2 && (
                            <span
                              className={`inline-flex items-center rounded border px-1.5 py-0.5 font-sans text-[10px] font-semibold ${
                                (ex?.maxViolations ?? 3) >= 2 &&
                                sub.violations.length === (ex?.maxViolations ?? 3) - 1
                                  ? 'border-red-300 bg-red-100 text-red-900'
                                  : 'border-amber-300 bg-amber-50 text-amber-800'
                              }`}
                            >
                              {(ex?.maxViolations ?? 3) >= 2 &&
                              sub.violations.length === (ex?.maxViolations ?? 3) - 1
                                ? t.enhancements.escalatedWarningBadge
                                : t.enhancements.autoFlaggedBadge}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-end tabular-nums">
                        {sub.isPaused ? (
                          <div className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900">
                            <Pause className="h-3 w-3" />
                            <span>{t.enhancements.pausedBadge}</span>
                          </div>
                        ) : (
                          <>
                            <div
                              dir="ltr"
                              className={`font-mono text-sm font-bold ${
                                secLeft <= 60
                                  ? 'text-red-700'
                                  : secLeft <= 300
                                    ? 'text-amber-700'
                                    : 'text-slate-900'
                              }`}
                            >
                              {formatRemaining(secLeft)}
                            </div>
                            <div dir="ltr" className="font-mono text-[11px] text-slate-500">
                              {t.proctoring.expiresAt} {new Date(sub.expiresAt).toLocaleTimeString()}
                            </div>
                          </>
                        )}
                      </td>
                      <td className="px-4 py-3 text-end">
                        <div className="flex flex-col items-end gap-1.5">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {[5, 10, 15].map((mins) => (
                              <button
                                key={mins}
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleGrantMinutes(sub, mins)}
                                className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 font-mono text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-40 whitespace-nowrap shrink-0"
                              >
                                +{mins}m
                              </button>
                            ))}
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                const parsed = Number.parseInt(customVal, 10);
                                if (Number.isInteger(parsed)) {
                                  handleGrantMinutes(sub, parsed);
                                }
                              }}
                              className="inline-flex items-center gap-1"
                            >
                              <input
                                type="number"
                                min={1}
                                max={180}
                                dir="ltr"
                                value={customVal}
                                onChange={(e) =>
                                  setCustomMinutesMap((prev) => ({
                                    ...prev,
                                    [sub.id]: e.target.value,
                                  }))
                                }
                                placeholder={t.proctoring.customMinutes}
                                className="w-16 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-mono tabular-nums focus:border-blue-600 focus:outline-none"
                              />
                              <button
                                type="submit"
                                disabled={isBusy || !customVal.trim()}
                                className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
                              >
                                <Plus className="h-3 w-3" />
                                <span>{t.proctoring.grantBtn}</span>
                              </button>
                            </form>
                          </div>

                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleTogglePause(sub)}
                              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-40 whitespace-nowrap ${
                                sub.isPaused
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                  : 'border-slate-300 bg-slate-100 text-slate-800 hover:bg-slate-200'
                              }`}
                            >
                              {sub.isPaused ? (
                                <>
                                  <Play className="h-3.5 w-3.5" />
                                  <span>{t.enhancements.resumeStudentBtn}</span>
                                </>
                              ) : (
                                <>
                                  <Pause className="h-3.5 w-3.5" />
                                  <span>{t.enhancements.pauseStudentBtn}</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setWarnTargetId(warnTargetId === sub.id ? null : sub.id);
                                setWarnMessage('');
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-40 whitespace-nowrap"
                            >
                              <MessageSquareWarning className="h-3.5 w-3.5" />
                              <span>{t.enhancements.warnStudentBtn}</span>
                            </button>

                            {confirmForceId === sub.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleForceSubmit(sub)}
                                  className="inline-flex items-center gap-1 rounded-md bg-red-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-800"
                                >
                                  <StopCircle className="h-3.5 w-3.5" />
                                  <span>{t.common.confirm}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmForceId(null)}
                                  className="rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-600"
                                >
                                  {t.common.cancel}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmForceId(sub.id)}
                                className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-40 whitespace-nowrap"
                              >
                                <StopCircle className="h-3.5 w-3.5" />
                                <span>{t.enhancements.forceSubmitBtn}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                    {warnTargetId === sub.id && (
                      <tr className="bg-amber-50/50">
                        <td colSpan={6} className="px-4 py-2.5">
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleSendWarning(sub);
                            }}
                            className="flex flex-wrap items-center gap-2"
                          >
                            <Bell className="h-4 w-4 text-amber-700 shrink-0" />
                            <input
                              type="text"
                              autoFocus
                              value={warnMessage}
                              onChange={(e) => setWarnMessage(e.target.value)}
                              placeholder={t.enhancements.warnPlaceholder}
                              className="min-w-0 flex-1 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs focus:border-amber-600 focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={isBusy || !warnMessage.trim()}
                              className="inline-flex items-center gap-1 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
                            >
                              <Send className="h-3.5 w-3.5" />
                              <span>{t.enhancements.sendWarningBtn}</span>
                            </button>
                          </form>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Lower Split: Live Activity Timeline + Recently Closed Attempts (Reopen) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Live Violations & Activity Timeline */}
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 bg-slate-50/60">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Activity className="h-4 w-4 text-rose-600" />
              <span>{t.enhancements.liveTimelineTitle}</span>
            </h3>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {timelineEvents.length}
            </span>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
            {timelineEvents.map((ev) => (
              <div key={ev.id} className="flex items-start justify-between gap-3 px-4 py-3 text-xs">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-block h-2 w-2 rounded-full ${
                        ev.kind === 'violation'
                          ? 'bg-red-600'
                          : ev.kind === 'forced'
                            ? 'bg-slate-800'
                            : 'bg-amber-500'
                      }`}
                    />
                    <span className="font-semibold text-slate-900">{ev.studentName}</span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-600 truncate">{ev.examTitle}</span>
                  </div>
                  <p className="text-slate-700 ps-3.5">{ev.detail}</p>
                </div>
                <span dir="ltr" className="font-mono text-[11px] text-slate-500 shrink-0 tabular-nums">
                  {new Date(ev.timestamp).toLocaleTimeString()}
                </span>
              </div>
            ))}
            {timelineEvents.length === 0 && (
              <div className="px-4 py-8 text-center text-xs text-slate-400">
                {t.common.noData}
              </div>
            )}
          </div>
        </div>

        {/* Recently Closed / Submitted Attempts with Reopen (+15m) */}
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 bg-slate-50/60">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Lock className="h-4 w-4 text-indigo-600" />
              <span>{t.enhancements.recentClosedAttempts}</span>
            </h3>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {recentClosed.length}
            </span>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
            {recentClosed.map((sub) => {
              const stu = userMap.get(sub.studentId);
              const ex = examMap.get(sub.examId);
              const isBusy = busySubId === sub.id;
              return (
                <div
                  key={sub.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">
                      {stu?.fullName || sub.studentId}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate tabular-nums">
                      {ex?.title || sub.examId} · #{sub.attemptNumber} · {sub.percentage}%
                      {sub.autoSubmittedReason ? ` · ${sub.autoSubmittedReason}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleReopenAttempt(sub)}
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-medium text-indigo-800 hover:bg-indigo-100 disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{t.enhancements.reopenAttemptBtn}</span>
                  </button>
                </div>
              );
            })}
            {recentClosed.length === 0 && (
              <div className="px-4 py-8 text-center text-xs text-slate-400">
                {t.common.noData}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
