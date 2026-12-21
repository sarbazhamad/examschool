import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileText, Printer, X } from 'lucide-react';
import { TranslationDict } from '../i18n/translations';
import { Exam, InstitutionSettings, PrintSettings, Question, Subject } from '../types/schema';
import { DiagramImage } from './DiagramImage';
import { RichTextMath } from './RichTextMath';

interface PaperExamPrintModalProps {
  t: TranslationDict;
  dir: 'rtl' | 'ltr';
  exam: Exam;
  subject?: Subject;
  questions: Question[];
  printSettings: PrintSettings;
  institutionSettings?: InstitutionSettings;
  onPrintSettingsChange?: (next: PrintSettings) => void;
  onClose: () => void;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededShuffle<T>(items: T[], seedStr: string): T[] {
  const arr = [...items];
  let seed = hashSeed(seedStr) || 1;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const VERSION_LABELS = ['A', 'B', 'C', 'D'];
const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

export const PaperExamPrintModal: React.FC<PaperExamPrintModalProps> = ({
  t,
  dir,
  exam,
  subject,
  questions,
  printSettings,
  institutionSettings,
  onPrintSettingsChange,
  onClose,
}) => {
  const [institutionHeader, setInstitutionHeader] = useState(
    institutionSettings?.institutionName?.trim() || t.brand
  );
  const [versionsCount, setVersionsCount] = useState<number>(2);
  const [includeAnswerKey, setIncludeAnswerKey] = useState<boolean>(true);
  const [includeBubbleSheet, setIncludeBubbleSheet] = useState<boolean>(true);
  const [paperSize, setPaperSize] = useState(printSettings.paperSize);
  const [orientation, setOrientation] = useState(printSettings.orientation);

  useEffect(() => {
    document.body.setAttribute('data-print-portal', 'true');
    return () => {
      document.body.removeAttribute('data-print-portal');
    };
  }, []);

  const examQuestions = useMemo(() => {
    const qMap = new Map(questions.map((q) => [q.id, q]));
    if (exam.selectionMode === 'fixed' && exam.questionIds.length > 0) {
      const fixed = exam.questionIds
        .map((id) => qMap.get(id))
        .filter((q): q is Question => Boolean(q));
      if (fixed.length > 0) return fixed;
    }
    const pool = questions.filter((q) => q.subjectId === exam.subjectId);
    if (exam.selectionMode === 'pool_by_difficulty' && exam.poolConfig) {
      const easy = seededShuffle(
        pool.filter((q) => q.difficulty === 'easy'),
        `${exam.id}-easy`
      ).slice(0, exam.poolConfig.easy);
      const medium = seededShuffle(
        pool.filter((q) => q.difficulty === 'medium'),
        `${exam.id}-med`
      ).slice(0, exam.poolConfig.medium);
      const hard = seededShuffle(
        pool.filter((q) => q.difficulty === 'hard'),
        `${exam.id}-hard`
      ).slice(0, exam.poolConfig.hard);
      const combined = [...easy, ...medium, ...hard];
      if (combined.length > 0) return combined;
    }
    return pool;
  }, [exam, questions]);

  const booklets = useMemo(() => {
    const count = Math.min(4, Math.max(1, versionsCount));
    return Array.from({ length: count }, (_, vIdx) => {
      const code = VERSION_LABELS[vIdx];
      const orderedQuestions =
        vIdx === 0 && !exam.shuffleQuestions
          ? examQuestions
          : seededShuffle(examQuestions, `${exam.id}-v-${code}`);

      const items = orderedQuestions.map((q) => {
        const opts = q.options
          ? vIdx === 0 && !exam.shuffleOptions
            ? q.options
            : seededShuffle(q.options, `${exam.id}-${q.id}-v-${code}`)
          : undefined;
        return { question: q, options: opts };
      });
      return { code, items };
    });
  }, [versionsCount, examQuestions, exam.id, exam.shuffleQuestions, exam.shuffleOptions]);

  const totalPoints = useMemo(
    () => examQuestions.reduce((acc, q) => acc + (q.points || 0), 0),
    [examQuestions]
  );

  const handlePrint = () => {
    onPrintSettingsChange?.({ paperSize, orientation });
    setTimeout(() => window.print(), 100);
  };

  const getAnswerKeyLabel = (q: Question, orderedOpts?: Question['options']) => {
    if ((q.type === 'mcq_single' || q.type === 'mcq_multi') && orderedOpts) {
      const matched = orderedOpts
        .map((opt, idx) =>
          q.correctOptionIds?.includes(opt.id) ? OPTION_LETTERS[idx] || String(idx + 1) : null
        )
        .filter(Boolean);
      return matched.join(', ') || '—';
    }
    if (q.type === 'true_false') {
      return q.correctBoolean ? 'True / ڕاست' : 'False / هەڵە';
    }
    if (q.type === 'fill_blank') {
      return (q.acceptedAnswers || []).join(' / ') || '—';
    }
    if (q.type === 'matching' && q.matchingPairs) {
      return q.matchingPairs.map((p) => `${p.left}→${p.right}`).join(' ; ');
    }
    return t.teacher.rubricTitle;
  };

  return createPortal(
    <div
      dir={dir}
      className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/75 p-4 print:static print:overflow-visible print:bg-white print:p-0"
    >
      <div className="mx-auto max-w-5xl rounded-xl border border-slate-200 bg-white shadow-xl print:max-w-none print:rounded-none print:border-0 print:shadow-none">
        {/* Interactive Modal Controls (Hidden in Print) */}
        <div className="no-print border-b border-slate-200 bg-slate-50 p-5 space-y-4 rounded-t-xl">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700">
                <FileText className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {t.enhancements.paperExamTitle}
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  {t.enhancements.paperExamSubtitle}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t.enhancements.institutionHeaderLabel}
              </label>
              <input
                type="text"
                value={institutionHeader}
                onChange={(e) => setInstitutionHeader(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-sky-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t.enhancements.versionsCountLabel}
              </label>
              <select
                value={versionsCount}
                onChange={(e) => setVersionsCount(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                {[1, 2, 3, 4].map((v) => (
                  <option key={v} value={v}>
                    {v} ({VERSION_LABELS.slice(0, v).join(' / ')})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.print.paperSize}
                </label>
                <select
                  value={paperSize}
                  onChange={(e) => setPaperSize(e.target.value as PrintSettings['paperSize'])}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs"
                >
                  <option value="A4">A4</option>
                  <option value="A5">A5</option>
                  <option value="A3">A3</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.print.orientation}
                </label>
                <select
                  value={orientation}
                  onChange={(e) =>
                    setOrientation(e.target.value as PrintSettings['orientation'])
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs"
                >
                  <option value="portrait">{t.print.portrait}</option>
                  <option value="landscape">{t.print.landscape}</option>
                </select>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeBubbleSheet}
                  onChange={(e) => setIncludeBubbleSheet(e.target.checked)}
                />
                <span>{t.enhancements.includeBubbleSheet}</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeAnswerKey}
                  onChange={(e) => setIncludeAnswerKey(e.target.checked)}
                />
                <span>{t.enhancements.includeAnswerKey}</span>
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                onClick={handlePrint}
                disabled={examQuestions.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-50"
              >
                <Printer className="h-4 w-4" />
                <span>{t.enhancements.printBookletsBtn}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Printable Exam Booklets Preview & Print Output */}
        <div className="p-6 space-y-10 print:p-0 print:space-y-0">
          {examQuestions.length === 0 ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-center text-sm text-amber-800">
              {t.common.noData}
            </div>
          ) : (
            booklets.map((booklet, bIdx) => (
              <div
                key={booklet.code}
                className={`space-y-6 ${bIdx > 0 ? 'print-page-break pt-8 border-t-2 border-dashed border-slate-300 print:border-t-0 print:pt-0' : ''}`}
              >
                {/* Booklet Header */}
                <div className="rounded-xl border-2 border-slate-800 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-300 pb-3">
                    <div className="flex items-center gap-3">
                      {institutionSettings?.institutionLogoUrl && (
                        <img
                          src={institutionSettings.institutionLogoUrl}
                          alt=""
                          className="h-12 w-12 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-0.5"
                        />
                      )}
                      <div>
                        <p className="text-xs font-semibold text-slate-600">{institutionHeader}</p>
                        <h1 className="text-lg font-bold text-slate-900 mt-0.5">{exam.title}</h1>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {subject?.name || '—'} · {t.teacher.duration}: {exam.durationMinutes}{' '}
                          {t.common.minutes} · {t.common.points}: {totalPoints}
                        </p>
                      </div>
                    </div>
                    <div className="rounded-lg border-2 border-slate-900 bg-slate-900 px-4 py-2 text-center text-white">
                      <div className="text-[10px] uppercase tracking-wider opacity-85">
                        {t.enhancements.versionLabel}
                      </div>
                      <div className="text-xl font-black font-mono" dir="ltr">
                        {booklet.code}
                      </div>
                    </div>
                  </div>
                  <div className="text-xs font-medium text-slate-800 pt-1">
                    {t.enhancements.studentInfoLines}
                  </div>
                </div>

                {/* Questions List */}
                <div className="space-y-4">
                  {booklet.items.map((item, qIdx) => {
                    const q = item.question;
                    return (
                      <div
                        key={q.id}
                        className="print-badge-card rounded-lg border border-slate-200 p-4 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="text-sm font-semibold text-slate-900 leading-relaxed flex-1">
                            <span className="font-mono me-2">Q{qIdx + 1}.</span>
                            <RichTextMath text={q.stem} />
                          </div>
                          <span className="text-xs font-mono text-slate-600 shrink-0 tabular-nums">
                            [{q.points} {t.common.points}]
                          </span>
                        </div>

                        {q.imageUrl && (
                          <DiagramImage
                            src={q.imageUrl}
                            alt={`Q${qIdx + 1}`}
                            className="max-h-40 w-auto"
                          />
                        )}

                        {item.options && item.options.length > 0 && (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1">
                            {item.options.map((opt, oIdx) => (
                              <div
                                key={opt.id}
                                className="flex items-start gap-2 text-xs text-slate-800"
                              >
                                <span
                                  dir="ltr"
                                  className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-slate-400 font-mono text-[11px] font-bold"
                                >
                                  {OPTION_LETTERS[oIdx] || oIdx + 1}
                                </span>
                                <span className="pt-0.5">
                                  <RichTextMath text={opt.text} />
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {q.type === 'true_false' && (
                          <div className="flex items-center gap-6 text-xs text-slate-800 pt-1">
                            <span className="inline-flex items-center gap-1.5">
                              <span className="inline-block h-4 w-4 rounded-full border border-slate-500" />
                              True / ڕاست
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <span className="inline-block h-4 w-4 rounded-full border border-slate-500" />
                              False / هەڵە
                            </span>
                          </div>
                        )}

                        {(q.type === 'fill_blank' ||
                          q.type === 'short_answer' ||
                          q.type === 'long_essay') && (
                          <div
                            className={`border-b border-dashed border-slate-400 ${
                              q.type === 'long_essay' ? 'h-20' : 'h-8'
                            }`}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* OMR Bubble Grid */}
                {includeBubbleSheet && (
                  <div className="print-badge-card rounded-xl border-2 border-slate-700 p-4 space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-300 pb-2">
                      <h3 className="text-xs font-bold text-slate-900">
                        {t.enhancements.includeBubbleSheet} — {t.enhancements.versionLabel}{' '}
                        {booklet.code}
                      </h3>
                      <span className="text-[11px] text-slate-600">{exam.title}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {booklet.items.map((item, idx) => (
                        <div
                          key={item.question.id}
                          dir="ltr"
                          className="flex items-center justify-between gap-2 rounded border border-slate-200 px-2.5 py-1.5 text-xs font-mono"
                        >
                          <span className="font-bold text-slate-700">#{idx + 1}</span>
                          <div className="flex items-center gap-1">
                            {(item.options || [{ id: 't' }, { id: 'f' }]).slice(0, 4).map((_, oi) => (
                              <span
                                key={oi}
                                className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-slate-600 text-[9px] font-bold"
                              >
                                {OPTION_LETTERS[oi]}
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Teacher Answer Key Sheet */}
                {includeAnswerKey && (
                  <div className="print-page-break rounded-xl border border-emerald-700 bg-emerald-50/40 p-4 space-y-3 print:bg-white">
                    <div className="flex items-center justify-between border-b border-emerald-300 pb-2">
                      <h3 className="text-sm font-bold text-emerald-950">
                        {t.enhancements.answerKeyTitle} — {exam.title} ({t.enhancements.versionLabel}{' '}
                        {booklet.code})
                      </h3>
                      <span className="text-xs font-mono text-emerald-800" dir="ltr">
                        {totalPoints} pts
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs">
                      {booklet.items.map((item, idx) => (
                        <div
                          key={item.question.id}
                          className="flex items-center justify-between gap-2 rounded border border-emerald-200 bg-white px-2.5 py-1.5"
                        >
                          <span className="font-mono font-bold text-slate-700">#{idx + 1}</span>
                          <span className="font-mono font-bold text-emerald-800" dir="ltr">
                            {getAnswerKeyLabel(item.question, item.options)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
