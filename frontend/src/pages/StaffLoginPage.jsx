import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import {
  ShieldCheck,
  Lock,
  User,
  Loader2,
  AlertCircle,
  ArrowLeft,
  Stethoscope,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';
import { parseApiError } from '../services/api';

const StaffLoginPage = () => {
  const { login, isAuthenticated, sessionExpiredMessage, clearSessionExpiredMessage } = useAuth();
  const { dict } = useI18n();
  const s = dict.staffLogin || {};
  const navigate = useNavigate();
  const location = useLocation();
  const destination = location.state?.from?.pathname || '/staff';

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);

  useEffect(() => {
    if (isAuthenticated) {
      navigate(destination, { replace: true });
    }
  }, [isAuthenticated, navigate, destination]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);
    clearSessionExpiredMessage();

    const cleanedUser = username.trim();
    if (!cleanedUser || !password) {
      setErrorMsg(s.missingFieldsError || 'Please enter both your staff username and password.');
      return;
    }

    setSubmitting(true);
    try {
      await login(cleanedUser, password);
      navigate(destination, { replace: true });
    } catch (err) {
      const parsed = parseApiError(err, s.failedLoginError || 'Invalid username or password.');
      setErrorMsg(parsed.message);
    } finally {
      setSubmitting(false);
    }
  };

  const activeAlert = errorMsg || sessionExpiredMessage;

  return (
    <div className="py-10 sm:py-16 max-w-md mx-auto px-4 sm:px-6 space-y-5">
      <div>
        <Link
          to="/"
          className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{s.backHome || 'Back to Home'}</span>
        </Link>
      </div>

      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
        <div className="bg-slate-900 dark:bg-slate-950 border-b border-slate-800 px-6 py-5 text-white flex items-center space-x-3.5">
          <div className="h-10 w-10 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
            <Stethoscope className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight">{s.title || 'Hospital Staff Portal'}</h1>
            <p className="text-xs text-slate-300 mt-0.5">
              {s.subtitle || 'Authorized clinical & reception access only'}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5" noValidate>
          {activeAlert && (
            <div
              role="alert"
              className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex items-start space-x-2.5"
            >
              <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <span className="leading-relaxed font-medium">{activeAlert}</span>
            </div>
          )}

          <div>
            <label htmlFor="staff-username" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              {s.usernameLabel || 'Staff Username'}
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400 dark:text-slate-500">
                <User className="h-4 w-4" />
              </div>
              <input
                id="staff-username"
                type="text"
                autoComplete="username"
                placeholder={s.usernamePlaceholder || 'Enter your staff ID'}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full pl-9 pr-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-500/25 focus:border-teal-600 dark:focus:border-teal-400"
              />
            </div>
          </div>

          <div>
            <label htmlFor="staff-password" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              {s.passwordLabel || 'Password'}
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400 dark:text-slate-500">
                <Lock className="h-4 w-4" />
              </div>
              <input
                id="staff-password"
                type="password"
                autoComplete="current-password"
                placeholder={s.passwordPlaceholder || 'Enter your password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full pl-9 pr-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-500/25 focus:border-teal-600 dark:focus:border-teal-400"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 px-5 rounded-lg font-semibold text-sm text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:opacity-50 transition-colors flex items-center justify-center space-x-2"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{s.signingInBtn || 'Signing In...'}</span>
              </>
            ) : (
              <>
                <ShieldCheck className="h-4 w-4" />
                <span>{s.signInBtn || 'Sign In to Clinical Console'}</span>
              </>
            )}
          </button>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center leading-relaxed">
            {s.securityNote || 'Role-based permissions (Receptionist, Nurse, Hospital Admin) are verified server-side on every operation.'}
          </p>
        </form>
      </div>
    </div>
  );
};

export default StaffLoginPage;
