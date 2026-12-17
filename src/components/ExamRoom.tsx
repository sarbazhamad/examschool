import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudOff,
  Flag,
  LayoutGrid,
  List,
  Lock,
  RefreshCw,
  Send,
  ShieldAlert,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import { TranslationDict } from '../i18n/translations';
import { apiClient } from '../lib/apiClient';
import {
  playFiveMinuteChime,
  playSubtleTick,
  unlockAudioContext,
} from '../lib/audioAlert';
import { shuffleArray } from '../lib/gradingEngine';
import {
  AuditLog,
  Exam,
  Question,
  StudentAnswer,
  Submission,
  ViolationEvent,
} from '../types/schema';
import { DiagramImage } from './DiagramImage';
import { RichTextMath } from './RichTextMath';

interface ExamRoomProps {
  t: TranslationDict;
  dir: 'rtl' | 'ltr';
  exam: Exam;
  initialSubmission: Submission;
  serverTimeOffsetMs: number;
  questions: Question[];
  onCompleted: (finalSubmission: Submission, auditLogs?: AuditLog[]) => void;
  onExit: () => void;
}

interface LocalDraft {
  answers: Record<string, StudentAnswer>;
  flaggedQuestionIds: string[];
  violations: ViolationEvent[];
  updatedAt: number;
}

export const ExamRoom: React.FC<ExamRoomProps> = ({
  t,
  dir,
  exam,
  initialSubmission,
  serverTimeOffsetMs,
  questions,
  onCompleted,
  onExit,
}) => {
  const draftKey = `zanst_exam_draft_${initialSubmission.id}`;

  // Restore from localStorage if newer than server state
  const restored = useMemo(() => {
    try {
      const raw = localStorage.getItem(draftKey);
      if (raw) {
        const parsed = JSON.parse(raw) as LocalDraft;
        return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return null;
  }, [draftKey]);

  const [answers, setAnswers] = useState<Record<string, StudentAnswer>>(
    () => ({ ...initialSubmission.answers, ...(restored?.answers || {}) })
  );
  const [flaggedIds, setFlaggedIds] = useState<string[]>(
    () => restored?.flaggedQuestionIds || initialSubmission.flaggedQuestionIds || []
  );
  const [violations, setViolations] = useState<ViolationEvent[]>(() => {
    const map = new Map<string, ViolationEvent>();
    for (const v of initialSubmission.violations || []) map.set(v.id, v);
    for (const v of restored?.violations || []) map.set(v.id, v);
    return Array.from(map.values());
  });

  const [currentIdx, setCurrentIdx] = useState(0);
  const [viewMode, setViewMode] = useState<'single' | 'all'>('single');
  const [syncState, setSyncState] = useState<'synced' | 'syncing' | 'offline'>('synced');
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const [showConfirmSubmit, setShowConfirmSubmit] = useState(false);
  const [violationModal, setViolationModal] = useState<ViolationEvent | null>(null);
  const [lockToast, setLockToast] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [autoSubmittedNotice, setAutoSubmittedNotice] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('zanst_exam_sound') !== 'false';
    } catch {
      return true;
    }
  });
  const [fiveMinNotice, setFiveMinNotice] = useState(false);

  const answersRef = useRef(answers);
  const flaggedRef = useRef(flaggedIds);
  const violationsRef = useRef(violations);
  const submittedDoneRef = useRef(false);
  const lastViolationMsRef = useRef(0);
  const fiveMinAlertTriggeredRef = useRef(false);

  answersRef.current = answers;
  flaggedRef.current = flaggedIds;
  violationsRef.current = violations;

  const questionMap = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);
  const orderedQuestions = useMemo(
    () =>
      initialSubmission.orderedQuestionIds
        .map((id) => questionMap.get(id))
        .filter((q): q is Question => Boolean(q)),
    [initialSubmission.orderedQuestionIds, questionMap]
  );

  // Stable shuffled right-side choices for matching questions
  const matchingChoicesMap = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const q of orderedQuestions) {
      if (q.type === 'matching' && q.matchingPairs) {
        map[q.id] = shuffleArray(q.matchingPairs.map((p) => p.right));
      }
    }
    return map;
  }, [orderedQuestions]);

  // Persist immediately to localStorage
  const persistLocal = useCallback(
    (
      nextAnswers: Record<string, StudentAnswer>,
      nextFlags: string[],
      nextViolations: ViolationEvent[]
    ) => {
      try {
        const draft: LocalDraft = {
          answers: nextAnswers,
          flaggedQuestionIds: nextFlags,
          violations: nextViolations,
          updatedAt: Date.now(),
        };
        localStorage.setItem(draftKey, JSON.stringify(draft));
      } catch {
        // ignore quota errors
      }
    },
    [draftKey]
  );

  const handleFinalSubmit = useCallback(
    async (reason: Submission['autoSubmittedReason'] = 'manual') => {
      if (submittedDoneRef.current) return;
      submittedDoneRef.current = true;
      setSubmitting(true);
      try {
        const res = await apiClient.submitAttempt(initialSubmission.id, {
          answers: answersRef.current,
          flaggedQuestionIds: flaggedRef.current,
          violations: violationsRef.current,
          reason,
        });
        localStorage.removeItem(draftKey);
        if (reason === 'time_expired') {
          setAutoSubmittedNotice(t.examRoom.autoSubmittedTime);
          setTimeout(() => onCompleted(res.submission, res.auditLogs), 1800);
        } else if (reason === 'max_violations') {
          setAutoSubmittedNotice(t.examRoom.autoSubmittedViolations);
          setTimeout(() => onCompleted(res.submission, res.auditLogs), 1800);
        } else {
          onCompleted(res.submission, res.auditLogs);
        }
      } catch {
        submittedDoneRef.current = false;
        setSubmitting(false);
        setSyncState('offline');
      }
    },
    [initialSubmission.id, draftKey, onCompleted, t.examRoom]
  );

  // Sync with backend
  const syncNow = useCallback(async () => {
    if (submittedDoneRef.current) return;
    if (simulatedOffline || !navigator.onLine) {
      setSyncState('offline');
      return;
    }
    setSyncState('syncing');
    try {
      const res = await apiClient.syncAttempt(initialSubmission.id, {
        answers: answersRef.current,
        flaggedQuestionIds: flaggedRef.current,
        violations: violationsRef.current,
      });
      if (res.submission.status !== 'in_progress') {
        submittedDoneRef.current = true;
        localStorage.removeItem(draftKey);
        onCompleted(res.submission, res.auditLogs);
        return;
      }
      setSyncState('synced');
    } catch {
      setSyncState('offline');
    }
  }, [initialSubmission.id, simulatedOffline, draftKey, onCompleted]);

  // Debounced sync when answers/flags/violations change
  useEffect(() => {
    persistLocal(answers, flaggedIds, violations);
    const timer = setTimeout(() => {
      syncNow();
    }, 450);
    return () => clearTimeout(timer);
  }, [answers, flaggedIds, violations, persistLocal, syncNow]);

  // Re-sync immediately when coming back online
  useEffect(() => {
    const onOnline = () => {
      if (!simulatedOffline) syncNow();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [simulatedOffline, syncNow]);

  // Server-synchronized countdown timer
  const expiresAtMs = useMemo(
    () => new Date(initialSubmission.expiresAt).getTime(),
    [initialSubmission.expiresAt]
  );

  const computeRemaining = useCallback(() => {
    const approxServerNow = Date.now() + serverTimeOffsetMs;
    return Math.max(0, Math.floor((expiresAtMs - approxServerNow) / 1000));
  }, [expiresAtMs, serverTimeOffsetMs]);

  const [secondsLeft, setSecondsLeft] = useState<number>(() => computeRemaining());

  useEffect(() => {
    if (computeRemaining() <= 0 && !submittedDoneRef.current) {
      handleFinalSubmit('time_expired');
      return;
    }
    const interval = setInterval(() => {
      const rem = computeRemaining();
      setSecondsLeft(rem);
      if (rem <= 0 && !submittedDoneRef.current) {
        clearInterval(interval);
        handleFinalSubmit('time_expired');
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [computeRemaining, handleFinalSubmit]);

  // Final 5-minute optional audio alert & subtle per-second tick
  useEffect(() => {
    if (submittedDoneRef.current || secondsLeft <= 0 || secondsLeft > 300) {
      return;
    }
    if (!fiveMinAlertTriggeredRef.current) {
      fiveMinAlertTriggeredRef.current = true;
      setFiveMinNotice(true);
      if (soundEnabled) {
        playFiveMinuteChime();
      }
      return;
    }
    if (soundEnabled) {
      playSubtleTick(secondsLeft <= 60);
    }
  }, [secondsLeft, soundEnabled]);

  useEffect(() => {
    if (!fiveMinNotice) return;
    const hideTimer = setTimeout(() => setFiveMinNotice(false), 4500);
    return () => clearTimeout(hideTimer);
  }, [fiveMinNotice]);

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    try {
      localStorage.setItem('zanst_exam_sound', String(next));
    } catch {
      // ignore
    }
    if (next) {
      unlockAudioContext();
      playSubtleTick(false);
    }
  };

  // Focus & Tab-Switch Anti-Cheat Detection
  const recordViolation = useCallback(
    (type: ViolationEvent['type'], detail: string) => {
      if (submittedDoneRef.current) return;
      const now = Date.now();
      if (now - lastViolationMsRef.current < 1500) return;
      lastViolationMsRef.current = now;

      const event: ViolationEvent = {
        id: `viol-${now}-${Math.random().toString(36).slice(2, 5)}`,
        type,
        timestamp: new Date(now).toISOString(),
        detail,
      };
      const next = [...violationsRef.current, event];
      violationsRef.current = next;
      setViolations(next);
      persistLocal(answersRef.current, flaggedRef.current, next);

      if (next.length >= exam.maxViolations) {
        handleFinalSubmit('max_violations');
      } else {
        setViolationModal(event);
      }
    },
    [exam.maxViolations, handleFinalSubmit, persistLocal]
  );

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        recordViolation('tab_switch', 'گۆڕینی تابی وێبگەڕ (Visibility hidden)');
      }
    };
    const onBlur = () => {
      recordViolation('window_blur', 'چوونەدەرەوە لە پەنجەرەی تاقیکردنەوە (Window blur)');
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
    };
  }, [recordViolation]);

  // Keyboard shortcut lockdown (Ctrl/Cmd + C/V/X)
  const triggerLockToast = useCallback(() => {
    setLockToast(t.examRoom.lockedActionToast);
    setTimeout(() => setLockToast(null), 2500);
  }, [t.examRoom.lockedActionToast]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && ['c', 'v', 'x', 'a'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        triggerLockToast();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [triggerLockToast]);

  // Answer Update Helpers
  const updateAnswer = (qId: string, patch: Partial<StudentAnswer>) => {
    setAnswers((prev) => ({
      ...prev,
      [qId]: {
        ...(prev[qId] || {}),
        ...patch,
        updatedAt: new Date().toISOString(),
      },
    }));
  };

  const toggleFlag = (qId: string) => {
    setFlaggedIds((prev) =>
      prev.includes(qId) ? prev.filter((id) => id !== qId) : [...prev, qId]
    );
  };

  const isQuestionAnswered = (q: Question): boolean => {
    const ans = answers[q.id];
    if (!ans) return false;
    if (q.type === 'mcq_single' || q.type === 'mcq_multi') {
      return (ans.selectedOptionIds || []).length > 0;
    }
    if (q.type === 'true_false') {
      return typeof ans.booleanAnswer === 'boolean';
    }
    if (q.type === 'matching') {
      return Object.values(ans.matchingSelections || {}).some(Boolean);
    }
    return Boolean(ans.textAnswer?.trim());
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const timerColor =
    secondsLeft <= 60
      ? 'text-red-700 bg-red-50 border-red-200'
      : secondsLeft <= 300
        ? 'text-amber-700 bg-amber-50 border-amber-200'
        : 'text-slate-900 bg-slate-100 border-slate-200';

  const renderQuestionCard = (q: Question, idx: number) => {
    const ans = answers[q.id];
    const isFlagged = flaggedIds.includes(q.id);
    const orderedOptionIds =
      initialSubmission.optionOrderMap[q.id] || q.options?.map((o) => o.id) || [];
    const orderedOptions = orderedOptionIds
      .map((oid) => q.options?.find((o) => o.id === oid))
      .filter((o): o is NonNullable<typeof o> => Boolean(o));

    return (
      <div
        key={q.id}
        className="rounded-xl border border-slate-200 bg-white p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="text-xs text-slate-500 tabular-nums">
            <span className="font-semibold text-slate-900">#{idx + 1}</span>{' '}
            <span aria-hidden="true">·</span> {t.questionTypes[q.type]}{' '}
            <span aria-hidden="true">·</span> {q.points} {t.common.points}
          </div>
          <button
            type="button"
            onClick={() => toggleFlag(q.id)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              isFlagged
                ? 'border-amber-300 bg-amber-50 text-amber-800'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Flag className="h-3.5 w-3.5" />
            <span>{isFlagged ? t.examRoom.unflag : t.examRoom.flagForReview}</span>
          </button>
        </div>

        {/* Question Stem (Lockdown: no text selection) */}
        <div className="exam-lockdown-prompt text-base font-medium leading-relaxed text-slate-900">
          <RichTextMath text={q.stem} />
        </div>

        {q.imageUrl && (
          <div className="exam-lockdown-prompt">
            <DiagramImage
              src={q.imageUrl}
              alt={`Question ${idx + 1}`}
              className="max-h-64 w-auto"
            />
          </div>
        )}

        {/* Answer Input by Question Type */}
        {(q.type === 'mcq_single' || q.type === 'mcq_multi') && (
          <div className="exam-lockdown-prompt space-y-2.5">
            {orderedOptions.map((opt) => {
              const selected = (ans?.selectedOptionIds || []).includes(opt.id);
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    if (q.type === 'mcq_single') {
                      updateAnswer(q.id, { selectedOptionIds: [opt.id] });
                    } else {
                      const curr = ans?.selectedOptionIds || [];
                      updateAnswer(q.id, {
                        selectedOptionIds: selected
                          ? curr.filter((id) => id !== opt.id)
                          : [...curr, opt.id],
                      });
                    }
                  }}
                  className={`flex w-full items-center gap-3 rounded-lg border px-4 py-3 text-start text-sm transition-colors ${
                    selected
                      ? 'border-blue-700 bg-blue-50/70 text-slate-900 font-medium'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center border ${
                      q.type === 'mcq_single' ? 'rounded-full' : 'rounded'
                    } ${
                      selected
                        ? 'border-blue-700 bg-blue-700 text-white'
                        : 'border-slate-300 bg-white'
                    }`}
                  >
                    {selected && <Check className="h-3.5 w-3.5" />}
                  </span>
                  <span className="flex-1">
                    <RichTextMath text={opt.text} />
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {q.type === 'true_false' && (
          <div className="exam-lockdown-prompt grid grid-cols-2 gap-3">
            {[
              { val: true, label: dir === 'rtl' ? 'ڕاست (True)' : 'True' },
              { val: false, label: dir === 'rtl' ? 'هەڵە (False)' : 'False' },
            ].map((item) => {
              const selected = ans?.booleanAnswer === item.val;
              return (
                <button
                  key={String(item.val)}
                  type="button"
                  onClick={() => updateAnswer(q.id, { booleanAnswer: item.val })}
                  className={`rounded-lg border px-4 py-3 text-sm font-medium transition-colors ${
                    selected
                      ? 'border-blue-700 bg-blue-50 text-blue-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        )}

        {q.type === 'fill_blank' && (
          <input
            type="text"
            value={ans?.textAnswer || ''}
            onChange={(e) => updateAnswer(q.id, { textAnswer: e.target.value })}
            placeholder={t.examRoom.answerPlaceholder}
            className="w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm focus:border-blue-700 focus:outline-none"
          />
        )}

        {q.type === 'matching' && q.matchingPairs && (
          <div className="space-y-2.5">
            {q.matchingPairs.map((pair) => {
              const currentMatch = ans?.matchingSelections?.[pair.id] || '';
              const choices = matchingChoicesMap[q.id] || q.matchingPairs!.map((p) => p.right);
              return (
                <div
                  key={pair.id}
                  className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2 sm:items-center"
                >
                  <div className="exam-lockdown-prompt text-sm font-medium text-slate-900">
                    {pair.left}
                  </div>
                  <select
                    value={currentMatch}
                    onChange={(e) =>
                      updateAnswer(q.id, {
                        matchingSelections: {
                          ...(ans?.matchingSelections || {}),
                          [pair.id]: e.target.value,
                        },
                      })
                    }
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-700 focus:outline-none"
                  >
                    <option value="">{t.examRoom.selectMatch}</option>
                    {choices.map((ch) => (
                      <option key={ch} value={ch}>
                        {ch}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        )}

        {(q.type === 'short_answer' || q.type === 'long_essay') && (
          <textarea
            rows={q.type === 'long_essay' ? 7 : 4}
            value={ans?.textAnswer || ''}
            onChange={(e) => updateAnswer(q.id, { textAnswer: e.target.value })}
            placeholder={t.examRoom.answerPlaceholder}
            className="w-full rounded-lg border border-slate-300 bg-white p-4 text-sm leading-relaxed focus:border-blue-700 focus:outline-none"
          />
        )}
      </div>
    );
  };

  const activeQuestion = orderedQuestions[currentIdx];

  return (
    <div
      onContextMenu={(e) => {
        e.preventDefault();
        triggerLockToast();
      }}
      onCopy={(e) => {
        e.preventDefault();
        triggerLockToast();
      }}
      onCut={(e) => {
        e.preventDefault();
        triggerLockToast();
      }}
      onPaste={(e) => {
        e.preventDefault();
        triggerLockToast();
      }}
      className="min-h-screen bg-slate-50 text-slate-900 flex flex-col"
    >
      {/* Persistent Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Lock className="h-4 w-4 text-blue-700 shrink-0" />
            <h1 className="truncate text-sm font-semibold text-slate-900 sm:text-base">
              {exam.title}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            {/* Sync & Offline Status */}
            <button
              type="button"
              onClick={() => setSimulatedOffline((v) => !v)}
              title={t.examRoom.simulateOffline}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                syncState === 'offline' || simulatedOffline
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {syncState === 'offline' || simulatedOffline ? (
                <>
                  <CloudOff className="h-3.5 w-3.5" />
                  <span>{t.examRoom.offlineSaved}</span>
                </>
              ) : syncState === 'syncing' ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  <span>{t.examRoom.syncing}</span>
                </>
              ) : (
                <>
                  <Cloud className="h-3.5 w-3.5 text-emerald-600" />
                  <span>{t.examRoom.synced}</span>
                </>
              )}
            </button>

            {/* Violation Counter */}
            <div
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium tabular-nums whitespace-nowrap shrink-0 ${
                violations.length > 0
                  ? 'border-red-200 bg-red-50 text-red-700'
                  : 'border-slate-200 bg-white text-slate-600'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              <span>
                {t.examRoom.violations}: {violations.length} / {exam.maxViolations}
              </span>
            </div>

            {/* Optional Final 5-Min Timer Audio Toggle */}
            <button
              type="button"
              onClick={toggleSound}
              aria-pressed={soundEnabled}
              title={soundEnabled ? t.examRoom.soundAlertOn : t.examRoom.soundAlertOff}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                soundEnabled
                  ? secondsLeft <= 300
                    ? 'border-amber-200 bg-amber-50 text-amber-800'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  : 'border-slate-200 bg-slate-50 text-slate-400 hover:text-slate-600'
              }`}
            >
              {soundEnabled ? (
                <Volume2 className="h-3.5 w-3.5" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {soundEnabled ? t.examRoom.soundAlertOn : t.examRoom.soundAlertOff}
              </span>
            </button>

            {/* Live Countdown */}
            <div
              dir="ltr"
              className={`rounded-lg border px-3 py-1.5 font-mono text-sm font-bold tabular-nums whitespace-nowrap shrink-0 ${timerColor}`}
            >
              {formatTimer(secondsLeft)}
            </div>

            {/* Submit Button */}
            <button
              type="button"
              onClick={() => setShowConfirmSubmit(true)}
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0 sm:text-sm"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{t.examRoom.finishExam}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Final 5-Minute Alert Toast */}
      {fiveMinNotice && (
        <div className="fixed bottom-5 end-5 z-50 flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-900 shadow-sm">
          <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
          <span>{t.examRoom.finalFiveMinutesAlert}</span>
        </div>
      )}

      {/* Lockdown Warning Toast */}
      {lockToast && (
        <div className="fixed bottom-5 start-5 z-50 flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900 shadow-sm">
          <Lock className="h-4 w-4 text-amber-700 shrink-0" />
          <span>{lockToast}</span>
        </div>
      )}

      {/* Auto-Submit Banner */}
      {autoSubmittedNotice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4">
          <div className="max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center space-y-3">
            <AlertTriangle className="mx-auto h-8 w-8 text-amber-600" />
            <p className="text-base font-semibold text-slate-900">{autoSubmittedNotice}</p>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 gap-6 p-4 sm:p-6 lg:grid-cols-12">
        {/* Question Viewport */}
        <div className="lg:col-span-8 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
              <button
                type="button"
                onClick={() => setViewMode('single')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  viewMode === 'single'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>{t.examRoom.singleView}</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('all')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  viewMode === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                <span>{t.examRoom.allView}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setSimulatedOffline((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800"
            >
              <WifiOff className="h-3.5 w-3.5" />
              <span>
                {simulatedOffline ? t.examRoom.offlineSaved : t.examRoom.simulateOffline}
              </span>
            </button>
          </div>

          {viewMode === 'single' && activeQuestion ? (
            <div className="space-y-4">
              {renderQuestionCard(activeQuestion, currentIdx)}
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  disabled={currentIdx === 0}
                  onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  {dir === 'rtl' ? (
                    <ChevronRight className="h-4 w-4" />
                  ) : (
                    <ChevronLeft className="h-4 w-4" />
                  )}
                  <span>{t.common.previous}</span>
                </button>
                <button
                  type="button"
                  disabled={currentIdx === orderedQuestions.length - 1}
                  onClick={() =>
                    setCurrentIdx((i) => Math.min(orderedQuestions.length - 1, i + 1))
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <span>{t.common.next}</span>
                  {dir === 'rtl' ? (
                    <ChevronLeft className="h-4 w-4" />
                  ) : (
                    <ChevronRight className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {orderedQuestions.map((q, idx) => renderQuestionCard(q, idx))}
            </div>
          )}
        </div>

        {/* Visual Question Navigator Grid */}
        <aside className="lg:col-span-4">
          <div className="sticky top-20 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">
              {t.examRoom.questionNavigator}
            </h2>

            <div className="grid grid-cols-5 gap-2">
              {orderedQuestions.map((q, idx) => {
                const answered = isQuestionAnswered(q);
                const flagged = flaggedIds.includes(q.id);
                const isCurrent = viewMode === 'single' && currentIdx === idx;
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => {
                      setViewMode('single');
                      setCurrentIdx(idx);
                    }}
                    className={`relative flex h-11 items-center justify-center rounded-lg border font-mono text-sm font-semibold tabular-nums transition-colors ${
                      isCurrent
                        ? 'border-blue-700 ring-2 ring-blue-700/20 bg-blue-50 text-blue-800'
                        : flagged
                          ? 'border-amber-300 bg-amber-50 text-amber-900'
                          : answered
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {idx + 1}
                    {flagged && (
                      <Flag className="absolute top-1 end-1 h-2.5 w-2.5 text-amber-600" />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded border border-emerald-300 bg-emerald-50" />
                <span>{t.examRoom.answered}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded border border-slate-200 bg-white" />
                <span>{t.examRoom.unanswered}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded border border-amber-300 bg-amber-50" />
                <span>{t.examRoom.flagged}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded border border-blue-700 bg-blue-50" />
                <span>{t.examRoom.current}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={onExit}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              {t.common.back}
            </button>
          </div>
        </aside>
      </main>

      {/* Violation Warning Modal */}
      {violationModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4">
          <div className="w-full max-w-md rounded-xl border border-red-200 bg-white p-6 space-y-4">
            <div className="flex items-center gap-2.5 text-red-700">
              <ShieldAlert className="h-6 w-6 shrink-0" />
              <h3 className="text-base font-semibold">{t.examRoom.violationWarningTitle}</h3>
            </div>
            <p className="text-sm text-slate-700 leading-relaxed">
              {t.examRoom.violationWarningBody}
            </p>
            <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800 tabular-nums">
              {t.examRoom.violations}: {violations.length} / {exam.maxViolations} ·{' '}
              <span dir="ltr" className="font-mono">
                {new Date(violationModal.timestamp).toLocaleTimeString()}
              </span>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setViolationModal(null)}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
              >
                {t.common.confirm}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Submit Modal */}
      {showConfirmSubmit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {t.examRoom.confirmSubmitTitle}
              </h3>
              <button
                onClick={() => setShowConfirmSubmit(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-sm text-slate-600">{t.examRoom.confirmSubmitBody}</p>
            <div className="text-xs text-slate-500 tabular-nums">
              {t.examRoom.answered}:{' '}
              {orderedQuestions.filter((q) => isQuestionAnswered(q)).length} /{' '}
              {orderedQuestions.length}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowConfirmSubmit(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setShowConfirmSubmit(false);
                  handleFinalSubmit('manual');
                }}
                className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
              >
                {t.common.submit}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
