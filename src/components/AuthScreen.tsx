import React, { useState } from 'react';
import { Eye, EyeOff, GraduationCap, KeyRound, Lock, ShieldCheck, Sparkles } from 'lucide-react';
import { LANGUAGES, TranslationDict } from '../i18n/translations';
import {
  apiClient,
  AuthStatusResponse,
  setAuthToken,
  setFirebaseAuthMode,
} from '../lib/apiClient';
import { logOutFirebase, signInWithGoogle } from '../lib/firebase';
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

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      const cred = await signInWithGoogle();
      const idToken = await cred.user.getIdToken();
      const res = await apiClient.syncGoogleAuth(idToken);
      setFirebaseAuthMode(true);
      onAuthenticated(res.user, res.generatedCredentials);
    } catch (err) {
      await logOutFirebase().catch(() => {});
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

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-slate-200" />
            <span className="mx-3 shrink-0 text-xs text-slate-400">{t.auth.orDivider}</span>
            <div className="flex-grow border-t border-slate-200" />
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={handleGoogleSignIn}
            className="w-full inline-flex items-center justify-center gap-2.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60"
          >
            <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
            <span>{t.auth.googleSignInBtn}</span>
          </button>
        </section>
      </main>
    </div>
  );
};
