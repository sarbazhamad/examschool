import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Eye,
  Lock,
  Play,
  Printer,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { TranslationDict } from '../i18n/translations';
import { evaluateAutoQuestion, isManualQuestion } from '../lib/gradingEngine';
import { Exam, Question, Subject, Submission, User } from '../types/schema';
import { DiagramImage } from './DiagramImage';
import { RichTextMath } from './RichTextMath';

interface StudentDashboardProps {
  t: TranslationDict;
  currentUser: User;
  subjects: Subject[];
  exams: Exam[];
  questions: Question[];
  submissions: Submission[];
  onStartExam: (exam: Exam) => void;
}

export const StudentDashboard: React.FC<StudentDashboardProps> = ({
  t,
  currentUser,
  subjects,
  exams,
  questions,
  submissions,
  onStartExam,
}) => {
  const [briefingExam, setBriefingExam] = useState<Exam | null>(null);
  const [inspectSubmission, setInspectSubmission] = useState<Submission | null>(null);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const questionMap = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);
  const examMap = useMemo(() => new Map(exams.map((e) => [e.id, e])), [exams]);

  const mySubmissions = useMemo(
    () => submissions.filter((s) => s.studentId === currentUser.id),
    [submissions, currentUser.id]
  );

  const publishedExams = useMemo(
    () => exams.filter((e) => e.status === 'published'),
    [exams]
  );

  const nowMs = Date.now();

  return (
    <div className="space-y-8">
      {/* Upcoming / Active Exams */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">{t.student.upcomingActive}</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {publishedExams.map((exam) => {
            const subAttempts = mySubmissions.filter((s) => s.examId === exam.id);
            const activeAttempt = subAttempts.find((s) => s.status === 'in_progress');
            const attemptsUsed = subAttempts.length;
            const fromMs = new Date(exam.availableFrom).getTime();
            const untilMs = new Date(exam.availableUntil).getTime();
            const inWindow = nowMs >= fromMs && nowMs <= untilMs;
            const canStart = Boolean(activeAttempt) || (inWindow && attemptsUsed < exam.attemptLimit);
            const subject = subjectMap.get(exam.subjectId);

            return (
              <div
                key={exam.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 space-y-4"
              >
                <div className="space-y-2">
                  <p className="text-xs text-slate-500">
                    <span className="font-semibold text-blue-700">
                      {t.assessmentTypes[exam.assessmentType || 'exam']}
                    </span>{' '}
                    <span aria-hidden="true">·</span> {subject?.name || '—'}{' '}
                    <span aria-hidden="true">·</span>{' '}
                    <span className="tabular-nums">
                      {exam.durationMinutes} {t.common.minutes}
                    </span>{' '}
                    <span aria-hidden="true">·</span>{' '}
                    <span className="tabular-nums">
                      {t.teacher.passingScore}: {exam.passingScorePercent}%
                    </span>
                  </p>
                  <h3 className="text-base font-semibold text-slate-900">{exam.title}</h3>
                  <p className="text-sm text-slate-600 leading-relaxed">{exam.description}</p>
                  <p className="text-xs text-slate-500 tabular-nums pt-1">
                    <span>
                      {t.teacher.availableFrom}:{' '}
                      <span dir="ltr" className="font-mono">
                        {new Date(exam.availableFrom).toLocaleString()}
                      </span>
                    </span>{' '}
                    <span aria-hidden="true">·</span>{' '}
                    <span className="font-medium text-slate-700">
                      {t.auth.deadlineLabel}:{' '}
                      <span dir="ltr" className="font-mono">
                        {new Date(exam.availableUntil).toLocaleString()}
                      </span>
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                  <div className="text-xs text-slate-500 tabular-nums space-y-0.5">
                    <div>
                      {t.student.attemptsUsed}: {attemptsUsed} / {exam.attemptLimit}
                    </div>
                    {exam.negativeMarkingPenalty > 0 && (
                      <div className="text-amber-700">
                        {t.teacher.negativeMarking}: -{exam.negativeMarkingPenalty}
                      </div>
                    )}
                  </div>

                  {canStart ? (
                    <button
                      onClick={() => {
                        if (activeAttempt) {
                          onStartExam(exam);
                        } else {
                          setBriefingExam(exam);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
                    >
                      <Play className="h-4 w-4" />
                      <span>{activeAttempt ? t.student.resumeExam : t.student.startExam}</span>
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 tabular-nums">
                      <Clock className="h-3.5 w-3.5" />
                      {attemptsUsed >= exam.attemptLimit
                        ? t.student.attemptsExhausted
                        : nowMs < fromMs
                          ? `${t.teacher.availableFrom}: ${new Date(exam.availableFrom).toLocaleString()}`
                          : `${t.auth.deadlineLabel}: ${new Date(exam.availableUntil).toLocaleString()}`}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
          {publishedExams.length === 0 && (
            <div className="col-span-full rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              {t.common.noData}
            </div>
          )}
        </div>
      </section>

      {/* Completed Attempts & Results */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-slate-900">{t.student.completedResults}</h2>
          <button
            type="button"
            onClick={() => window.print()}
            className="no-print inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Printer className="h-4 w-4" />
            <span>{t.common.printPdf}</span>
          </button>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-start text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3 text-start">{t.nav.exams}</th>
                <th className="px-4 py-3 text-start">#</th>
                <th className="px-4 py-3 text-start">{t.common.status}</th>
                <th className="px-4 py-3 text-start">{t.teacher.totalScore}</th>
                <th className="px-4 py-3 text-end">{t.common.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {mySubmissions
                .filter((s) => s.status !== 'in_progress')
                .map((sub) => {
                  const exam = examMap.get(sub.examId);
                  const released = Boolean(exam?.resultsReleased);
                  return (
                    <tr key={sub.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-medium text-slate-900">
                        <span>{exam?.title || sub.examId}</span>
                        {exam?.assessmentType && (
                          <span className="ms-2 text-xs font-normal text-slate-500">
                            · {t.assessmentTypes[exam.assessmentType]}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-slate-600 tabular-nums">
                        #{sub.attemptNumber}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {!released ? (
                          <span className="inline-flex items-center gap-1 text-slate-500">
                            <Lock className="h-3.5 w-3.5" />
                            {t.student.resultsLocked}
                          </span>
                        ) : sub.status === 'pending_review' ? (
                          <span className="inline-flex items-center gap-1 font-medium text-amber-700">
                            <Clock className="h-3.5 w-3.5" />
                            {t.common.pendingReview}
                          </span>
                        ) : sub.passed ? (
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {t.common.passed}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-medium text-red-700">
                            <XCircle className="h-3.5 w-3.5" />
                            {t.common.failed}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono tabular-nums text-slate-800">
                        {released ? (
                          <span>
                            {sub.totalScore} / {sub.maxPossibleScore} ({sub.percentage}%)
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-3 text-end">
                        {released ? (
                          <button
                            onClick={() => setInspectSubmission(sub)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>{t.student.viewFeedback}</span>
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              {mySubmissions.filter((s) => s.status !== 'in_progress').length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500">
                    {t.common.noData}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Pre-Exam Security Briefing Modal */}
      {briefingExam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-5 w-5 text-blue-700 shrink-0" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    {t.student.securityBriefingTitle}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">{briefingExam.title}</p>
                </div>
              </div>
              <button
                onClick={() => setBriefingExam(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
              <p>01. {t.student.securityRule1}</p>
              <p>02. {t.student.securityRule2}</p>
              <p>03. {t.student.securityRule3}</p>
              <p>04. {t.student.securityRule4}</p>
            </div>

            <div className="flex items-center justify-between text-xs text-slate-600 tabular-nums">
              <span>
                {t.teacher.duration}: {briefingExam.durationMinutes} {t.common.minutes}
              </span>
              <span>
                {t.teacher.maxViolations}: {briefingExam.maxViolations}
              </span>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setBriefingExam(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                {t.common.cancel}
              </button>
              <button
                onClick={() => {
                  const target = briefingExam;
                  setBriefingExam(null);
                  onStartExam(target);
                }}
                className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
              >
                {t.student.agreeAndStart}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Detailed Graded Result Modal */}
      {inspectSubmission && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {examMap.get(inspectSubmission.examId)?.title}
                </h3>
                <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                  {t.teacher.totalScore}: {inspectSubmission.totalScore} /{' '}
                  {inspectSubmission.maxPossibleScore} ({inspectSubmission.percentage}%)
                </p>
              </div>
              <div className="no-print flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>{t.common.printPdf}</span>
                </button>
                <button
                  onClick={() => setInspectSubmission(null)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto p-6 space-y-5">
              {inspectSubmission.orderedQuestionIds.map((qId, idx) => {
                const q = questionMap.get(qId);
                if (!q) return null;
                const ans = inspectSubmission.answers[qId];
                const exam = examMap.get(inspectSubmission.examId);
                const manual = isManualQuestion(q.type);
                const autoEval = !manual
                  ? evaluateAutoQuestion(q, ans, exam?.negativeMarkingPenalty || 0)
                  : null;
                const manualGrade = inspectSubmission.manualGrades[qId];

                return (
                  <div key={qId} className="rounded-lg border border-slate-200 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span>
                        #{idx + 1} · {t.questionTypes[q.type]}
                      </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {manual
                          ? `${manualGrade?.score ?? 0} / ${q.points}`
                          : `${autoEval?.earned ?? 0} / ${q.points}`}
                      </span>
                    </div>

                    <div className="text-sm font-medium text-slate-900">
                      <RichTextMath text={q.stem} />
                    </div>

                    {q.imageUrl && (
                      <DiagramImage
                        src={q.imageUrl}
                        alt={q.stem.slice(0, 40)}
                        className="max-h-48 w-auto"
                      />
                    )}

                    <div className="rounded-md bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
                      <div>
                        <span className="font-semibold">{t.examRoom.answered}: </span>
                        {q.type === 'mcq_single' || q.type === 'mcq_multi' ? (
                          (ans?.selectedOptionIds || [])
                            .map((oid) => q.options?.find((o) => o.id === oid)?.text || oid)
                            .map((txt, i) => (
                              <span key={i} className="inline-block me-2">
                                <RichTextMath text={txt} />
                              </span>
                            ))
                        ) : q.type === 'true_false' ? (
                          String(ans?.booleanAnswer ?? '—')
                        ) : q.type === 'matching' ? (
                          Object.entries(ans?.matchingSelections || {})
                            .map(([pairId, right]) => {
                              const left =
                                q.matchingPairs?.find((p) => p.id === pairId)?.left || pairId;
                              return `${left} → ${right}`;
                            })
                            .join(' | ') || '—'
                        ) : (
                          ans?.textAnswer || '—'
                        )}
                      </div>
                      {q.explanation && (
                        <div className="text-slate-600 pt-1 border-t border-slate-200">
                          <RichTextMath text={q.explanation} />
                        </div>
                      )}
                      {manualGrade?.feedback && (
                        <div className="text-blue-800 pt-1 border-t border-slate-200">
                          <span className="font-semibold">{t.teacher.teacherFeedback}: </span>
                          {manualGrade.feedback}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
