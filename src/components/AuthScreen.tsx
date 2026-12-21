import React, { useState } from 'react';
import { Eye, EyeOff, GraduationCap, KeyRound, Lock, ShieldCheck, Sparkles } from 'lucide-react';
import { LANGUAGES, TranslationDict } from '../i18n/translations';
import {
  apiClient,
  AuthStatusResponse,
  setAuthToken,
} from '../lib/apiClient';
import {
  generateEnglishPassword,
  isValidEnglishPassword,
  isValidEnglishUsername,
} from '../lib/credentialValidation';
import { GeneratedCredential, LanguageCode, User } from '../types/schema';

interface AuthScreenProps {
  t: TranslationDict;
  lang: LanguageCode;
  onLangChange: (lang: LanguageCode) => void;
  authStatus: AuthStatusResponse;
  onAuthenticated: (user: User, initialCredentials?: GeneratedCredential[]) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  t,
  lang,
  onLangChange,
  authStatus,
  onAuthenticated,
}) => {
  const [username, setUsername] = useState(authStatus.needsSetup ? 'admin' : '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(authStatus.needsSetup);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleAutoFillAdmin = () => {
    const suffix = Math.floor(10 + Math.random() * 89);
    setUsername((prev) => (prev.trim() ? prev.trim().toLowerCase() : `admin_${suffix}`));
    setPassword(generateEnglishPassword(10));
    setShowPassword(true);
    setErrorMsg(null);
  };

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (username.trim() && !isValidEnglishUsername(username)) {
      setErrorMsg(t.admin.englishOnlyHint);
      return;
    }
    if (password && !isValidEnglishPassword(password)) {
      setErrorMsg(t.admin.englishOnlyHint);
      return;
    }
    setBusy(true);
    try {
      const res = await apiClient.setupAdmin({
        username: username.trim().toLowerCase() || undefined,
        password: password || undefined,
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.generatedCredentials);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!isValidEnglishUsername(username) || !isValidEnglishPassword(password)) {
      setErrorMsg(t.admin.englishOnlyHint);
      return;
    }
    setBusy(true);
    try {
      const res = await apiClient.login(username.trim().toLowerCase(), password);
      setAuthToken(res.token);
      onAuthenticated(res.user, res.generatedCredentials);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="inline-flex items-center gap-2 text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            <GraduationCap className="h-5 w-5 text-blue-700" />
            <span>{t.brand}</span>
          </div>
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {LANGUAGES.map((l) => (
              <button
                key={l.code}
                type="button"
                onClick={() => onLangChange(l.code)}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  lang === l.code
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-lg flex-1 items-center justify-center p-4 sm:p-6">
        <section className="w-full rounded-xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-blue-700">
              {authStatus.needsSetup ? (
                <ShieldCheck className="h-4 w-4" />
              ) : (
                <Lock className="h-4 w-4" />
              )}
              <span>{t.brandSubtitle}</span>
            </div>
            <h1 className="text-xl font-bold text-slate-900">
              {authStatus.needsSetup ? t.auth.firstRunTitle : t.auth.signInTitle}
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              {authStatus.needsSetup ? t.auth.firstRunDesc : t.auth.signInSubtitle}
            </p>
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
              {errorMsg}
            </div>
          )}

          <form
            onSubmit={authStatus.needsSetup ? handleSetupSubmit : handleLoginSubmit}
            className="space-y-4"
          >
            {authStatus.needsSetup && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/60 px-3.5 py-2.5">
                <span className="text-xs text-slate-700 leading-relaxed">
                  {t.auth.firstRunAutoNote}
                </span>
                <button
                  type="button"
                  onClick={handleAutoFillAdmin}
                  className="inline-flex items-center gap-1 rounded-md border border-blue-300 bg-white px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 whitespace-nowrap shrink-0"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{t.admin.autoGenerateCreds}</span>
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                {t.auth.username}
              </label>
              <input
                type="text"
                required={!authStatus.needsSetup}
                dir="ltr"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={authStatus.needsSetup ? 'admin (or leave empty to auto-generate)' : 'username'}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm focus:border-blue-700 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                {t.auth.password}
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required={!authStatus.needsSetup}
                  dir="ltr"
                  autoComplete={authStatus.needsSetup ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    authStatus.needsSetup
                      ? 'Leave blank to auto-generate or enter English password'
                      : 'English ASCII password'
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 pe-10 font-mono text-sm focus:border-blue-700 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  className="absolute inset-y-0 end-0 flex items-center px-3 text-slate-400 hover:text-slate-700"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="text-[11px] text-slate-500">{t.admin.englishOnlyHint}</p>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
            >
              <KeyRound className="h-4 w-4" />
              <span>
                {authStatus.needsSetup ? t.auth.completeSetupBtn : t.auth.signInBtn}
              </span>
            </button>
          </form>

          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
            <ShieldCheck className="h-4 w-4 shrink-0 text-blue-700" />
            <span>{t.auth.adminOnlyLoginNote}</span>
          </div>
        </section>
      </main>
    </div>
  );
};
