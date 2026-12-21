import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  GraduationCap,
  Printer,
  QrCode,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { LANGUAGES, TranslationDict } from '../i18n/translations';
import { apiClient } from '../lib/apiClient';
import { buildQrSvgDataUri } from '../lib/qrCode';
import { LanguageCode } from '../types/schema';

interface PublicVerifyPageProps {
  submissionId: string;
  initialCode?: string;
  lang: LanguageCode;
  onLangChange: (lang: LanguageCode) => void;
  t: TranslationDict;
  dir: 'rtl' | 'ltr';
  onBackToApp: () => void;
}

interface VerifyRecord {
  valid: boolean;
  verificationCode?: string;
  institutionName?: string;
  studentName?: string;
  studentCode?: string;
  examTitle?: string;
  subjectName?: string;
  totalScore?: number;
  maxPossibleScore?: number;
  percentage?: number;
  passed?: boolean;
  submittedAt?: string;
}

export const PublicVerifyPage: React.FC<PublicVerifyPageProps> = ({
  submissionId,
  initialCode = '',
  lang,
  onLangChange,
  t,
  dir,
  onBackToApp,
}) => {
  const [subInput, setSubInput] = useState(submissionId);
  const [codeInput, setCodeInput] = useState(initialCode);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<VerifyRecord | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const runVerification = async (targetSubId: string, targetCode?: string) => {
    if (!targetSubId.trim()) return;
    setLoading(true);
    setErrorMsg(null);
    setResult(null);
    try {
      const res = await apiClient.verifyCertificate(
        targetSubId.trim(),
        targetCode?.trim() || undefined
      );
      setResult(res);
    } catch (err) {
      setResult({ valid: false });
      setErrorMsg((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (submissionId.trim()) {
      runVerification(submissionId, initialCode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submissionId, initialCode]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runVerification(subInput, codeInput);
  };

  const verifyUrl =
    result?.valid && result.verificationCode && typeof window !== 'undefined'
      ? `${window.location.origin}/?verify=${encodeURIComponent(subInput.trim())}&code=${encodeURIComponent(result.verificationCode)}`
      : '';

  return (
    <div dir={dir} className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Bar */}
      <header className="no-print border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-bold text-slate-900">{t.brand}</div>
              <div className="truncate text-[11px] text-slate-500">
                {t.enhancements.verifyPublicTitle}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={lang}
              onChange={(e) => onLangChange(e.target.value as LanguageCode)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onBackToApp}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className={`h-3.5 w-3.5 ${dir === 'rtl' ? 'rotate-180' : ''}`} />
              <span>{t.enhancements.verifyBackToLogin}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-6 space-y-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm space-y-6 print:border-2 print:border-slate-800 print:shadow-none">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-5">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200">
                <QrCode className="h-6 w-6" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-slate-900">
                  {t.enhancements.verifyPublicTitle}
                </h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t.enhancements.verifyPublicSubtitle}
                </p>
              </div>
            </div>
            {result?.valid && (
              <button
                type="button"
                onClick={() => window.print()}
                className="no-print inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>{t.common.printPdf}</span>
              </button>
            )}
          </div>

          {/* Manual Verification Lookup Form */}
          <form onSubmit={handleSubmit} className="no-print grid grid-cols-1 gap-3 sm:grid-cols-3">
            <input
              type="text"
              required
              dir="ltr"
              value={subInput}
              onChange={(e) => setSubInput(e.target.value)}
              placeholder={t.enhancements.verifySubmissionIdLabel}
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono"
            />
            <input
              type="text"
              dir="ltr"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder={t.enhancements.verifyCodeInputLabel}
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono"
            />
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {loading && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
              <span>
                {loading ? t.enhancements.verifyChecking : t.enhancements.verifyCheckBtn}
              </span>
            </button>
          </form>

          {loading && (
            <div className="py-10 text-center text-sm text-slate-500">
              {t.enhancements.verifyChecking}
            </div>
          )}

          {!loading && result && (
            <div
              className={`rounded-xl border-2 p-6 space-y-5 ${
                result.valid
                  ? 'border-emerald-300 bg-emerald-50/60'
                  : 'border-red-300 bg-red-50/70'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  {result.valid ? (
                    <CheckCircle2 className="h-6 w-6 text-emerald-700 shrink-0" />
                  ) : (
                    <XCircle className="h-6 w-6 text-red-700 shrink-0" />
                  )}
                  <div>
                    <div
                      className={`text-sm font-bold ${
                        result.valid ? 'text-emerald-950' : 'text-red-950'
                      }`}
                    >
                      {result.valid
                        ? t.enhancements.verifyValidMsg
                        : t.enhancements.verifyInvalidMsg}
                    </div>
                    {!result.valid && errorMsg && (
                      <div className="text-xs text-red-800 mt-0.5">{errorMsg}</div>
                    )}
                  </div>
                </div>
                {result.valid && result.verificationCode && (
                  <span
                    dir="ltr"
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2.5 py-1 font-mono text-xs font-bold text-emerald-900"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
                    {result.verificationCode}
                  </span>
                )}
              </div>

              {result.valid && (
                <>
                  <div className="grid grid-cols-1 gap-4 rounded-xl border border-emerald-200 bg-white p-5 sm:grid-cols-2 text-xs">
                    <div>
                      <span className="text-slate-500 block">{t.brand}</span>
                      <span className="mt-0.5 block text-sm font-bold text-slate-900">
                        {result.institutionName || t.brand}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">{t.roles.student}</span>
                      <span className="mt-0.5 block text-sm font-bold text-slate-900">
                        {result.studentName}
                        {result.studentCode && (
                          <span dir="ltr" className="ms-2 font-mono text-xs text-slate-500">
                            ({result.studentCode})
                          </span>
                        )}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">{t.analytics.examTitle}</span>
                      <span className="mt-0.5 block font-semibold text-slate-900">
                        {result.examTitle}
                        {result.subjectName ? ` · ${result.subjectName}` : ''}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">
                        {t.gradebookExport.colSubmittedAt}
                      </span>
                      <span dir="ltr" className="mt-0.5 block font-mono text-slate-800">
                        {result.submittedAt
                          ? new Date(result.submittedAt).toLocaleString()
                          : '—'}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="grid grid-cols-3 gap-3 flex-1 min-w-[220px] rounded-xl border border-slate-200 bg-white p-4 text-center">
                      <div>
                        <div className="text-[11px] text-slate-500">{t.teacher.totalScore}</div>
                        <div dir="ltr" className="mt-1 font-mono text-base font-bold text-slate-900">
                          {result.totalScore} / {result.maxPossibleScore}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">%</div>
                        <div dir="ltr" className="mt-1 font-mono text-base font-bold text-sky-800">
                          {result.percentage}%
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">{t.common.status}</div>
                        <div
                          className={`mt-1 text-sm font-bold ${
                            result.passed ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {result.passed ? t.common.passed : t.common.failed}
                        </div>
                      </div>
                    </div>

                    {verifyUrl && (
                      <div className="rounded-xl border border-slate-200 bg-white p-2 shrink-0">
                        <img
                          src={buildQrSvgDataUri(verifyUrl, 96)}
                          alt="Verification QR Code"
                          className="h-24 w-24"
                        />
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
