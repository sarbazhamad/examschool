import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  BookOpen,
  Calculator,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cloud,
  CloudOff,
  Flag,
  Keyboard,
  LayoutGrid,
  List,
  Lock,
  Maximize2,
  PauseCircle,
  RefreshCw,
  Send,
  ShieldAlert,
  StickyNote,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { TranslationDict } from '../i18n/translations';
import { apiClient } from '../lib/apiClient';
import {
  playCriticalOneMinuteAlarm,
  playFiveMinuteChime,
  playSubtleTick,
  unlockAudioContext,
} from '../lib/audioAlert';
import { shuffleArray } from '../lib/gradingEngine';
import { connectProctorWebSocket, type ProctorConnectionMode } from '../lib/proctorSocket';
import {
  AuditLog,
  Exam,
  ProctorWarning,
  Question,
  StudentAnswer,
  Submission,
  ViolationEvent,
} from '../types/schema';
import { DiagramImage } from './DiagramImage';
import { RichTextMath } from './RichTextMath';
import { ScientificCalculator } from './ScientificCalculator';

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
  const [alarmToastMsg, setAlarmToastMsg] = useState<string | null>(null);
  const [warningDismissed, setWarningDismissed] = useState(false);
  const [expiresAtIso, setExpiresAtIso] = useState<string>(initialSubmission.expiresAt);
  const [liveOffsetMs, setLiveOffsetMs] = useState<number>(serverTimeOffsetMs);
  const [timeExtendedToast, setTimeExtendedToast] = useState<number | null>(null);
  const [activeProctorWarning, setActiveProctorWarning] = useState<ProctorWarning | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : true
  );
  const [isPaused, setIsPaused] = useState<boolean>(() => Boolean(initialSubmission.isPaused));
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [wsMode, setWsMode] = useState<ProctorConnectionMode>('disconnected');
  const [showCalculator, setShowCalculator] = useState<boolean>(false);
  const [showScratchpad, setShowScratchpad] = useState<boolean>(false);
  const [showA11yModal, setShowA11yModal] = useState<boolean>(false);
  const [highContrast, setHighContrast] = useState<boolean>(() => {
    try {
      return localStorage.getItem('zanst_exam_contrast') === 'true';
    } catch {
      return false;
    }
  });
  const [fontScale, setFontScale] = useState<'sm' | 'md' | 'lg' | 'xl'>(() => {
    try {
      const saved = localStorage.getItem('zanst_exam_font_size');
      if (saved === 'sm' || saved === 'md' || saved === 'lg' || saved === 'xl') return saved;
    } catch {
      // ignore
    }
    return 'md';
  });
  const scratchpadKey = `zanst_exam_scratchpad_${initialSubmission.id}`;
  const [scratchpadText, setScratchpadText] = useState<string>(() => {
    try {
      return localStorage.getItem(`zanst_exam_scratchpad_${initialSubmission.id}`) || '';
    } catch {
      return '';
    }
  });

  const answersRef = useRef(answers);
  const flaggedRef = useRef(flaggedIds);
  const violationsRef = useRef(violations);
  const expiresAtRef = useRef(expiresAtIso);
  const submittedDoneRef = useRef(false);
  const lastViolationMsRef = useRef(0);
  const fiveMinAlertTriggeredRef = useRef(false);
  const oneMinAlertTriggeredRef = useRef(false);
  const hasEnteredFullscreenRef = useRef(false);
  const seenWarningIdsRef = useRef<Set<string>>(
    new Set((initialSubmission.proctorWarnings || []).map((w) => w.id))
  );

  answersRef.current = answers;
  flaggedRef.current = flaggedIds;
  violationsRef.current = violations;
  expiresAtRef.current = expiresAtIso;

  useEffect(() => {
    setExpiresAtIso(initialSubmission.expiresAt);
    setIsPaused(Boolean(initialSubmission.isPaused));
  }, [initialSubmission.id, initialSubmission.expiresAt, initialSubmission.isPaused]);

  useEffect(() => {
    setLiveOffsetMs(serverTimeOffsetMs);
  }, [serverTimeOffsetMs]);

  // Persist scratchpad & accessibility preferences locally
  useEffect(() => {
    try {
      localStorage.setItem(scratchpadKey, scratchpadText);
    } catch {
      // ignore
    }
  }, [scratchpadKey, scratchpadText]);

  useEffect(() => {
    try {
      localStorage.setItem('zanst_exam_contrast', String(highContrast));
      localStorage.setItem('zanst_exam_font_size', fontScale);
    } catch {
      // ignore
    }
  }, [highContrast, fontScale]);

  // Unlock browser Web Audio on the student's first pointer or keyboard gesture
  useEffect(() => {
    const unlock = () => unlockAudioContext();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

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
      const updatedOffset = res.serverTime - Date.now();
      setLiveOffsetMs(updatedOffset);
      if (res.submission.status !== 'in_progress') {
        submittedDoneRef.current = true;
        localStorage.removeItem(draftKey);
        if (res.submission.autoSubmittedReason === 'teacher_forced') {
          setAutoSubmittedNotice(t.enhancements.teacherForcedNotice);
          setTimeout(() => onCompleted(res.submission, res.auditLogs), 1800);
        } else {
          onCompleted(res.submission, res.auditLogs);
        }
        return;
      }
      const incomingWarnings = res.submission.proctorWarnings || [];
      const freshWarnings = incomingWarnings.filter(
        (w) => !seenWarningIdsRef.current.has(w.id)
      );
      if (freshWarnings.length > 0) {
        freshWarnings.forEach((w) => seenWarningIdsRef.current.add(w.id));
        setActiveProctorWarning(freshWarnings[freshWarnings.length - 1]);
        if (soundEnabled) {
          playFiveMinuteChime();
        }
      }
      setIsPaused(Boolean(res.submission.isPaused));
      const nextExpiryMs = new Date(res.submission.expiresAt).getTime();
      const prevExpiryMs = new Date(expiresAtRef.current).getTime();
      if (!Number.isNaN(nextExpiryMs) && nextExpiryMs > prevExpiryMs + 1000) {
        const addedMinutes = Math.max(1, Math.round((nextExpiryMs - prevExpiryMs) / 60_000));
        expiresAtRef.current = res.submission.expiresAt;
        setExpiresAtIso(res.submission.expiresAt);
        setTimeExtendedToast(addedMinutes);
        const remAfterExt = Math.floor((nextExpiryMs - res.serverTime) / 1000);
        if (remAfterExt > 300) {
          fiveMinAlertTriggeredRef.current = false;
          oneMinAlertTriggeredRef.current = false;
          setWarningDismissed(false);
          setAlarmToastMsg(null);
        } else if (remAfterExt > 60) {
          oneMinAlertTriggeredRef.current = false;
          setWarningDismissed(false);
        }
      }
      setSyncState('synced');
    } catch {
      setSyncState('offline');
    }
  }, [initialSubmission.id, simulatedOffline, draftKey, onCompleted, soundEnabled, t.enhancements.teacherForcedNotice]);

  // Debounced sync when answers/flags/violations change
  useEffect(() => {
    persistLocal(answers, flaggedIds, violations);
    const timer = setTimeout(() => {
      syncNow();
    }, 450);
    return () => clearTimeout(timer);
  }, [answers, flaggedIds, violations, persistLocal, syncNow]);

  // Periodic heartbeat sync so live proctor warnings, forced submits, and extensions arrive fast
  useEffect(() => {
    const heartbeat = setInterval(() => {
      if (!submittedDoneRef.current && !simulatedOffline && navigator.onLine) {
        syncNow();
      }
    }, 8_000);
    return () => clearInterval(heartbeat);
  }, [simulatedOffline, syncNow]);

  // Re-sync immediately when coming back online
  useEffect(() => {
    const onOnline = () => {
      if (!simulatedOffline) syncNow();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [simulatedOffline, syncNow]);

  // Real-time WebSocket proctoring channel for instant pause, resume, warnings, extensions, force-submit
  useEffect(() => {
    const disconnect = connectProctorWebSocket(
      (event) => {
        if (event.type !== 'student:proctor_command') return;
        const cmdSub = event.submission;
        if (!cmdSub || cmdSub.id !== initialSubmission.id) return;

        if (event.command === 'pause') {
          setIsPaused(true);
          return;
        }
        if (event.command === 'resume') {
          setIsPaused(false);
          if (cmdSub.expiresAt) {
            expiresAtRef.current = cmdSub.expiresAt;
            setExpiresAtIso(cmdSub.expiresAt);
          }
          return;
        }
        if (event.command === 'warn') {
          const latestWarn = cmdSub.proctorWarnings?.[cmdSub.proctorWarnings.length - 1];
          const warnObj = latestWarn || (event.warningMessage
            ? {
                id: `w-live-${event.serverTime}`,
                message: event.warningMessage,
                sentAt: new Date(event.serverTime).toISOString(),
                senderName: 'Proctor',
              }
            : null);
          if (warnObj && !seenWarningIdsRef.current.has(warnObj.id)) {
            seenWarningIdsRef.current.add(warnObj.id);
            setActiveProctorWarning(warnObj);
            if (soundEnabled) playFiveMinuteChime();
          }
          return;
        }
        if (event.command === 'extend' && cmdSub.expiresAt) {
          const prevExpiryMs = new Date(expiresAtRef.current).getTime();
          const nextExpiryMs = new Date(cmdSub.expiresAt).getTime();
          expiresAtRef.current = cmdSub.expiresAt;
          setExpiresAtIso(cmdSub.expiresAt);
          const added =
            event.extraMinutes ||
            Math.max(1, Math.round((nextExpiryMs - prevExpiryMs) / 60_000));
          setTimeExtendedToast(added);
          const remAfterExt = Math.floor((nextExpiryMs - (Date.now() + liveOffsetMs)) / 1000);
          if (remAfterExt > 300) {
            fiveMinAlertTriggeredRef.current = false;
            oneMinAlertTriggeredRef.current = false;
            setWarningDismissed(false);
            setAlarmToastMsg(null);
          } else if (remAfterExt > 60) {
            oneMinAlertTriggeredRef.current = false;
            setWarningDismissed(false);
          }
          return;
        }
        if (event.command === 'force_submit') {
          if (!submittedDoneRef.current) {
            submittedDoneRef.current = true;
            localStorage.removeItem(draftKey);
            setAutoSubmittedNotice(
              cmdSub.autoSubmittedReason === 'max_violations'
                ? t.examRoom.autoSubmittedViolations
                : t.enhancements.teacherForcedNotice
            );
            setTimeout(() => onCompleted(cmdSub), 1600);
          }
        }
      },
      setWsConnected,
      setWsMode
    );
    return disconnect;
  }, [
    initialSubmission.id,
    draftKey,
    liveOffsetMs,
    onCompleted,
    soundEnabled,
    t.enhancements.teacherForcedNotice,
    t.examRoom.autoSubmittedViolations,
  ]);

  // Server-synchronized countdown timer (frozen while proctor-paused)
  const expiresAtMs = useMemo(() => new Date(expiresAtIso).getTime(), [expiresAtIso]);

  const computeRemaining = useCallback(() => {
    const approxServerNow = Date.now() + liveOffsetMs;
    return Math.max(0, Math.floor((expiresAtMs - approxServerNow) / 1000));
  }, [expiresAtMs, liveOffsetMs]);

  const [secondsLeft, setSecondsLeft] = useState<number>(() => computeRemaining());

  useEffect(() => {
    if (!isPaused) {
      setSecondsLeft(computeRemaining());
    }
  }, [computeRemaining, isPaused]);

  useEffect(() => {
    if (isPaused) return;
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
  }, [computeRemaining, handleFinalSubmit, isPaused]);

  // Final 5-minute & 1-minute audio/visual countdown warning alarm
  useEffect(() => {
    if (isPaused || submittedDoneRef.current || secondsLeft <= 0) {
      return;
    }
    if (secondsLeft > 300) {
      fiveMinAlertTriggeredRef.current = false;
      oneMinAlertTriggeredRef.current = false;
      return;
    }
    if (!fiveMinAlertTriggeredRef.current) {
      fiveMinAlertTriggeredRef.current = true;
      setWarningDismissed(false);
      if (secondsLeft <= 60) {
        oneMinAlertTriggeredRef.current = true;
        setAlarmToastMsg(t.examRoom.finalOneMinuteAlert);
        if (soundEnabled) {
          playCriticalOneMinuteAlarm();
        }
      } else {
        setAlarmToastMsg(t.examRoom.finalFiveMinutesAlert);
        if (soundEnabled) {
          playFiveMinuteChime();
        }
      }
      return;
    }
    if (secondsLeft <= 60 && !oneMinAlertTriggeredRef.current) {
      oneMinAlertTriggeredRef.current = true;
      setWarningDismissed(false);
      setAlarmToastMsg(t.examRoom.finalOneMinuteAlert);
      if (soundEnabled) {
        playCriticalOneMinuteAlarm();
      }
      return;
    }
    if (soundEnabled) {
      playSubtleTick(secondsLeft <= 60);
    }
  }, [
    isPaused,
    secondsLeft,
    soundEnabled,
    t.examRoom.finalFiveMinutesAlert,
    t.examRoom.finalOneMinuteAlert,
  ]);

  useEffect(() => {
    if (!alarmToastMsg) return;
    const hideTimer = setTimeout(() => setAlarmToastMsg(null), 6000);
    return () => clearTimeout(hideTimer);
  }, [alarmToastMsg]);

  useEffect(() => {
    if (timeExtendedToast === null) return;
    const hideTimer = setTimeout(() => setTimeExtendedToast(null), 6000);
    return () => clearTimeout(hideTimer);
  }, [timeExtendedToast]);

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
      playFiveMinuteChime();
    }
  };

  const handleTestChime = () => {
    unlockAudioContext();
    playFiveMinuteChime();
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

  // Strict Fullscreen Lock enforcement when configured by teacher
  const requestExamFullscreen = useCallback(() => {
    try {
      const el = document.documentElement;
      if (el.requestFullscreen) {
        el.requestFullscreen()
          .then(() => {
            hasEnteredFullscreenRef.current = true;
            setIsFullscreen(true);
          })
          .catch(() => {});
      }
    } catch {
      // ignore if browser blocks programmatic fullscreen without gesture
    }
  }, []);

  useEffect(() => {
    if (!exam.requireFullscreen) return;
    requestExamFullscreen();

    const onFsChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      if (active) {
        hasEnteredFullscreenRef.current = true;
      } else if (hasEnteredFullscreenRef.current && !submittedDoneRef.current) {
        recordViolation('fullscreen_exit', t.enhancements.fullscreenExitViolation);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, [
    exam.requireFullscreen,
    requestExamFullscreen,
    recordViolation,
    t.enhancements.fullscreenExitViolation,
  ]);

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
        return;
      }
      if (mod || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setShowA11yModal((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        setShowA11yModal(false);
        return;
      }
      if (e.key.toLowerCase() === 'c') {
        e.preventDefault();
        setShowCalculator((v) => !v);
        return;
      }

      const activeQ = orderedQuestions[currentIdx];
      if (!activeQ) return;

      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const goNext = dir === 'rtl' ? e.key === 'ArrowLeft' : e.key === 'ArrowRight';
        setCurrentIdx((idx) =>
          goNext ? Math.min(orderedQuestions.length - 1, idx + 1) : Math.max(0, idx - 1)
        );
        return;
      }
      if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFlaggedIds((prev) =>
          prev.includes(activeQ.id)
            ? prev.filter((id) => id !== activeQ.id)
            : [...prev, activeQ.id]
        );
        return;
      }
      if (
        ['1', '2', '3', '4'].includes(e.key) &&
        (activeQ.type === 'mcq_single' || activeQ.type === 'mcq_multi') &&
        activeQ.options
      ) {
        const optIdx = Number(e.key) - 1;
        const opt = activeQ.options[optIdx];
        if (!opt) return;
        e.preventDefault();
        setAnswers((prev) => {
          const cur = prev[activeQ.id]?.selectedOptionIds || [];
          const nextIds =
            activeQ.type === 'mcq_single'
              ? [opt.id]
              : cur.includes(opt.id)
                ? cur.filter((x) => x !== opt.id)
                : [...cur, opt.id];
          return {
            ...prev,
            [activeQ.id]: {
              ...(prev[activeQ.id] || {}),
              selectedOptionIds: nextIds,
              updatedAt: new Date().toISOString(),
            },
          };
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [triggerLockToast, orderedQuestions, currentIdx, dir]);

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

  const isFiveMinWarning = secondsLeft > 0 && secondsLeft <= 300;
  const isOneMinCritical = secondsLeft > 0 && secondsLeft <= 60;

  const timerColor = isOneMinCritical
    ? 'text-red-800 bg-red-50 border-red-300 ring-2 ring-red-400/40'
    : isFiveMinWarning
      ? 'text-amber-800 bg-amber-50 border-amber-300 ring-2 ring-amber-400/35'
      : 'text-slate-900 bg-slate-100 border-slate-200';

  const renderQuestionCard = (q: Question, idx: number) => {
    const ans = answers[q.id];
    const isFlagged = flaggedIds.includes(q.id);
    const orderedOptionIds =
      initialSubmission.optionOrderMap[q.id] || q.options?.map((o) => o.id) || [];
    const orderedOptions = orderedOptionIds
      .map((oid) => q.options?.find((o) => o.id === oid))
      .filter((o): o is NonNullable<typeof o> => Boolean(o));

    const hasPassage = Boolean(q.passage && q.passage.trim());

    const stemAndAnswers = (
      <div className="space-y-5">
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

        {hasPassage ? (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-slate-50 p-4 max-h-96 overflow-y-auto space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-800">
                <BookOpen className="h-3.5 w-3.5 shrink-0" />
                <span>{q.passageTitle?.trim() || t.enhancements.readingPassageTitle}</span>
              </div>
              <div className="exam-lockdown-prompt text-sm leading-relaxed text-slate-800 whitespace-pre-wrap">
                <RichTextMath text={q.passage || ''} />
              </div>
            </div>
            <div className="lg:col-span-7">{stemAndAnswers}</div>
          </div>
        ) : (
          stemAndAnswers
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
      className={`min-h-screen flex flex-col transition-colors ${
        highContrast
          ? 'bg-slate-950 text-white [&_header]:bg-slate-900 [&_header]:border-amber-400 [&_main_.bg-white]:bg-slate-900 [&_main_.bg-white]:text-white [&_main_.border-slate-200]:border-amber-400/70 [&_main_.text-slate-900]:text-white [&_main_.text-slate-700]:text-amber-100 [&_main_.text-slate-600]:text-amber-100 [&_main_.text-slate-500]:text-amber-200'
          : 'bg-slate-50 text-slate-900'
      } ${
        fontScale === 'sm'
          ? 'text-[13px]'
          : fontScale === 'lg'
            ? 'text-[17px]'
            : fontScale === 'xl'
              ? 'text-[19px]'
              : 'text-[15px]'
      }`}
    >
      {/* Persistent Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Lock className="h-4 w-4 text-blue-700 shrink-0" />
            <h1 className="truncate text-sm font-semibold text-slate-900 sm:text-base">
              {exam.title}
            </h1>
            {(initialSubmission.accommodationAppliedPercent ?? 0) > 0 && (
              <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 tabular-nums shrink-0">
                +{initialSubmission.accommodationAppliedPercent}% {t.enhancements.accommodationBadge}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
            {/* Built-in Scientific Calculator */}
            <button
              type="button"
              onClick={() => setShowCalculator((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                showCalculator
                  ? 'border-blue-300 bg-blue-50 text-blue-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Calculator className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t.enhancements.calculatorBtn}</span>
            </button>

            {/* Built-in Scratchpad */}
            <button
              type="button"
              onClick={() => setShowScratchpad((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                showScratchpad
                  ? 'border-amber-300 bg-amber-50 text-amber-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <StickyNote className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t.enhancements.scratchpadBtn}</span>
            </button>

            {/* Accessibility & Keyboard Shortcuts */}
            <button
              type="button"
              onClick={() => setShowA11yModal((v) => !v)}
              title={t.enhancements.accessibilityBtn}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                showA11yModal || highContrast || fontScale !== 'md'
                  ? 'border-violet-300 bg-violet-50 text-violet-900'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Keyboard className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">{t.enhancements.accessibilityBtn}</span>
            </button>

            {/* Real-time WS / Polling badge */}
            <span
              title={
                wsConnected
                  ? t.enhancements.wsLiveBadge
                  : wsMode === 'polling'
                    ? t.enhancements.wsPollingBadge
                    : t.enhancements.wsReconnectingBadge
              }
              className={`hidden md:inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium whitespace-nowrap shrink-0 ${
                wsConnected
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : wsMode === 'polling'
                    ? 'border-amber-200 bg-amber-50 text-amber-800'
                    : 'border-slate-200 bg-slate-50 text-slate-500'
              }`}
            >
              <Wifi className="h-3 w-3" />
              <span>
                {wsConnected
                  ? t.enhancements.wsLiveBadge
                  : wsMode === 'polling'
                    ? t.enhancements.wsPollingBadge
                    : t.enhancements.wsReconnectingBadge}
              </span>
            </span>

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

            {/* Optional Final 5-Min Timer Audio Toggle + Preview */}
            <div className="inline-flex items-center gap-1 shrink-0">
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
              {soundEnabled && (
                <button
                  type="button"
                  onClick={handleTestChime}
                  title={t.examRoom.testChimeBtn}
                  aria-label={t.examRoom.testChimeBtn}
                  className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-800 transition-colors"
                >
                  <BellRing className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Live Countdown */}
            <div
              dir="ltr"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-sm font-bold tabular-nums whitespace-nowrap shrink-0 transition-colors ${timerColor}`}
            >
              {isOneMinCritical ? (
                <AlertTriangle className="h-4 w-4 text-red-700 shrink-0" />
              ) : isFiveMinWarning ? (
                <BellRing className="h-4 w-4 text-amber-700 shrink-0" />
              ) : null}
              <span>{formatTimer(secondsLeft)}</span>
              {isFiveMinWarning && (
                <span className="hidden md:inline font-sans text-[11px] font-semibold">
                  · {isOneMinCritical ? t.examRoom.criticalAlarmBadge : t.examRoom.warningAlarmBadge}
                </span>
              )}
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

      {/* Milestone Audio/Visual Toast (visible even when scrolled) */}
      {alarmToastMsg && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 end-5 z-50 flex items-center gap-2.5 rounded-lg border px-4 py-2.5 text-xs font-semibold shadow-sm ${
            isOneMinCritical
              ? 'border-red-300 bg-red-50 text-red-900'
              : 'border-amber-300 bg-amber-50 text-amber-900'
          }`}
        >
          {isOneMinCritical ? (
            <AlertTriangle className="h-4 w-4 text-red-700 shrink-0" />
          ) : (
            <BellRing className="h-4 w-4 text-amber-700 shrink-0" />
          )}
          <span>{alarmToastMsg}</span>
          <span dir="ltr" className="font-mono font-bold tabular-nums">
            {formatTimer(secondsLeft)}
          </span>
        </div>
      )}

      {/* Teacher Time Extension Notification Toast */}
      {timeExtendedToast !== null && (
        <div className="fixed top-20 end-5 z-50 flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900 shadow-sm">
          <Clock className="h-4 w-4 text-emerald-700 shrink-0" />
          <span className="tabular-nums">
            +{timeExtendedToast} {t.common.minutes} · {t.examRoom.timeExtendedNotice}
          </span>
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
        {/* Strict Fullscreen Required Bar */}
        {exam.requireFullscreen && !isFullscreen && (
          <div className="lg:col-span-12 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-300 bg-violet-50 px-4 py-3 text-xs text-violet-950">
            <div className="flex items-center gap-2 font-semibold">
              <Maximize2 className="h-4 w-4 text-violet-700 shrink-0" />
              <span>{t.enhancements.fullscreenRequiredNotice}</span>
            </div>
            <button
              type="button"
              onClick={requestExamFullscreen}
              className="inline-flex items-center gap-1.5 rounded-lg bg-violet-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-800 whitespace-nowrap"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>{t.enhancements.reenterFullscreenBtn}</span>
            </button>
          </div>
        )}

        {/* Live Proctor Warning Banner */}
        {activeProctorWarning && (
          <div
            role="alert"
            className="lg:col-span-12 flex flex-wrap items-start justify-between gap-3 rounded-xl border-2 border-red-400 bg-red-50 px-4 py-3 text-red-950 shadow-sm"
          >
            <div className="flex items-start gap-3">
              <ShieldAlert className="h-5 w-5 text-red-700 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="text-xs font-bold uppercase tracking-wide text-red-800">
                  {t.enhancements.proctorWarningTitle}
                </p>
                <p className="text-sm font-semibold">{activeProctorWarning.message}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveProctorWarning(null)}
              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-800 hover:bg-red-100"
            >
              <X className="h-3.5 w-3.5" />
              <span>{t.examRoom.acknowledgeAlert}</span>
            </button>
          </div>
        )}

        {/* Persistent 5-Minute & Final-Minute Visual Countdown Warning Alarm Banner */}
        {isFiveMinWarning && !warningDismissed && (
          <div
            role="status"
            aria-live="polite"
            className={`lg:col-span-12 overflow-hidden rounded-xl border ${
              isOneMinCritical
                ? 'border-red-300 bg-red-50 text-red-950'
                : 'border-amber-300 bg-amber-50 text-amber-950'
            }`}
          >
            <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3 sm:items-center">
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                    isOneMinCritical
                      ? 'border-red-200 bg-red-100 text-red-700'
                      : 'border-amber-200 bg-amber-100 text-amber-700'
                  }`}
                >
                  {isOneMinCritical ? (
                    <AlertTriangle className="h-5 w-5" />
                  ) : (
                    <BellRing className="h-5 w-5" />
                  )}
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-bold">
                    {isOneMinCritical
                      ? t.examRoom.criticalAlarmBadge
                      : t.examRoom.warningAlarmBadge}
                  </p>
                  <p className="text-sm font-medium leading-snug">
                    {isOneMinCritical
                      ? t.examRoom.finalOneMinuteAlert
                      : t.examRoom.finalFiveMinutesAlert}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div
                  dir="ltr"
                  className={`rounded-lg border px-3 py-1.5 font-mono text-base font-bold tabular-nums ${
                    isOneMinCritical
                      ? 'border-red-300 bg-white text-red-800'
                      : 'border-amber-300 bg-white text-amber-900'
                  }`}
                >
                  {formatTimer(secondsLeft)}
                </div>
                <button
                  type="button"
                  onClick={toggleSound}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    isOneMinCritical
                      ? 'border-red-200 bg-white text-red-800 hover:bg-red-100/60'
                      : 'border-amber-200 bg-white text-amber-900 hover:bg-amber-100/60'
                  }`}
                >
                  {soundEnabled ? (
                    <Volume2 className="h-3.5 w-3.5" />
                  ) : (
                    <VolumeX className="h-3.5 w-3.5" />
                  )}
                  <span>{soundEnabled ? t.examRoom.soundAlertOn : t.examRoom.soundAlertOff}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setWarningDismissed(true)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    isOneMinCritical
                      ? 'border-red-200 bg-white text-red-800 hover:bg-red-100/60'
                      : 'border-amber-200 bg-white text-amber-900 hover:bg-amber-100/60'
                  }`}
                >
                  <X className="h-3.5 w-3.5" />
                  <span>{t.examRoom.acknowledgeAlert}</span>
                </button>
              </div>
            </div>
            {/* Visual 5-minute countdown progress bar */}
            <div
              className={`h-1.5 w-full ${
                isOneMinCritical ? 'bg-red-200/70' : 'bg-amber-200/70'
              }`}
            >
              <div
                className={`h-full transition-[width] duration-700 ${
                  isOneMinCritical ? 'bg-red-600' : 'bg-amber-600'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, (secondsLeft / 300) * 100))}%` }}
              />
            </div>
          </div>
        )}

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

      {/* Floating Built-in Scientific Calculator */}
      {showCalculator && (
        <ScientificCalculator
          title={t.enhancements.calculatorTitle}
          onClose={() => setShowCalculator(false)}
        />
      )}

      {/* Floating Persistent Scratchpad */}
      {showScratchpad && (
        <div className="fixed bottom-4 start-4 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-amber-300 bg-white shadow-xl overflow-hidden">
          <div className="flex items-center justify-between border-b border-amber-200 bg-amber-50 px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
              <StickyNote className="h-4 w-4 text-amber-700" />
              <span>{t.enhancements.scratchpadTitle}</span>
            </div>
            <button
              type="button"
              onClick={() => setShowScratchpad(false)}
              className="rounded p-1 text-amber-700 hover:bg-amber-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="p-3 space-y-1.5">
            <textarea
              rows={7}
              value={scratchpadText}
              onChange={(e) => setScratchpadText(e.target.value)}
              placeholder={t.enhancements.scratchpadPlaceholder}
              className="w-full rounded-lg border border-amber-200 bg-amber-50/30 p-2.5 text-xs leading-relaxed text-slate-900 focus:border-amber-500 focus:outline-none"
            />
            <p className="text-[11px] text-amber-800/80">{t.enhancements.scratchpadSavedHint}</p>
          </div>
        </div>
      )}

      {/* Proctor Pause Overlay */}
      {isPaused && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/80 backdrop-blur-xs p-4">
          <div className="max-w-md w-full rounded-2xl border border-amber-300 bg-white p-7 text-center space-y-4 shadow-2xl">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-700">
              <PauseCircle className="h-8 w-8" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">
              {t.enhancements.pausedOverlayTitle}
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              {t.enhancements.pausedOverlayDesc}
            </p>
            <div
              dir="ltr"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 font-mono text-base font-bold text-slate-800 tabular-nums"
            >
              <Clock className="h-4 w-4 text-amber-600" />
              <span>{formatTimer(secondsLeft)}</span>
            </div>
          </div>
        </div>
      )}
      {/* Accessibility & Keyboard Shortcuts Modal */}
      {showA11yModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Keyboard className="h-4 w-4 text-violet-700" />
                <span>{t.enhancements.accessibilityBtn}</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowA11yModal(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold text-slate-700">{t.enhancements.highContrastLabel}</span>
                <button
                  type="button"
                  onClick={() => setHighContrast((v) => !v)}
                  className={`rounded-lg border px-3 py-1.5 font-semibold transition-colors ${
                    highContrast
                      ? 'border-amber-400 bg-slate-900 text-amber-300'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {highContrast ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="space-y-1.5">
                <span className="block font-semibold text-slate-700">{t.enhancements.fontSizeLabel}</span>
                <div className="grid grid-cols-4 gap-2">
                  {(['sm', 'md', 'lg', 'xl'] as const).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setFontScale(sz)}
                      className={`rounded-lg border py-2 text-xs font-bold uppercase transition-colors ${
                        fontScale === sz
                          ? 'border-blue-600 bg-blue-50 text-blue-800'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>

              <div className="border-t border-slate-100 pt-3 space-y-2">
                <h4 className="font-bold text-slate-900">{t.enhancements.shortcutsTitle}</h4>
                <div className="grid grid-cols-2 gap-y-1.5 text-[11px] text-slate-600">
                  <span>{t.enhancements.shortcutNextPrev}</span>
                  <span dir="ltr" className="text-end font-mono font-semibold text-slate-900">← / →</span>
                  <span>{t.enhancements.shortcutFlag}</span>
                  <span dir="ltr" className="text-end font-mono font-semibold text-slate-900">F</span>
                  <span>{t.enhancements.shortcutOptions}</span>
                  <span dir="ltr" className="text-end font-mono font-semibold text-slate-900">1 – 4</span>
                  <span>{t.enhancements.shortcutCalc}</span>
                  <span dir="ltr" className="text-end font-mono font-semibold text-slate-900">C</span>
                  <span>{t.enhancements.shortcutHelp}</span>
                  <span dir="ltr" className="text-end font-mono font-semibold text-slate-900">?</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
