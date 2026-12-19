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
import { parseApiError } from '../services/api';

const StaffLoginPage = () => {
  const { login, isAuthenticated, sessionExpiredMessage, clearSessionExpiredMessage } = useAuth();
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
      setErrorMsg('Please enter both your staff username and password.');
      return;
    }

    setSubmitting(true);
    try {
      await login(cleanedUser, password);
      navigate(destination, { replace: true });
    } catch (err) {
      const parsed = parseApiError(err, 'Invalid username or password.');
      setErrorMsg(parsed.message);
    } finally {
      setSubmitting(false);
    }
  };

  const activeAlert = errorMsg || sessionExpiredMessage;

  return (
    <div className="py-10 sm:py-16 max-w-md mx-auto px-4 sm:px-6 space-y-6">
      <div>
        <Link
          to="/"
          className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-600 hover:text-teal-700"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Home</span>
        </Link>
      </div>

      <div className="bg-white rounded-3xl border border-slate-200 shadow-lg overflow-hidden">
        <div className="bg-slate-900 px-6 sm:px-8 py-6 text-white flex items-center space-x-3.5">
          <div className="h-11 w-11 rounded-2xl bg-teal-600 text-white flex items-center justify-center shrink-0">
            <Stethoscope className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-black tracking-tight">Hospital Staff Portal</h1>
            <p className="text-xs text-slate-300 mt-0.5">
              Authorized clinical &amp; reception access only
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 sm:p-8 space-y-5" noValidate>
          {activeAlert && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start space-x-2.5"
            >
              <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
              <span className="leading-relaxed font-medium">{activeAlert}</span>
            </div>
          )}

          <div>
            <label htmlFor="staff-username" className="block text-xs font-semibold text-slate-700 mb-1">
              Staff Username
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                <User className="h-4 w-4" />
              </div>
              <input
                id="staff-username"
                type="text"
                autoComplete="username"
                placeholder="Enter your staff ID"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600"
              />
            </div>
          </div>

          <div>
            <label htmlFor="staff-password" className="block text-xs font-semibold text-slate-700 mb-1">
              Password
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                <Lock className="h-4 w-4" />
              </div>
              <input
                id="staff-password"
                type="password"
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3.5 px-5 rounded-xl font-bold text-sm text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 shadow-sm transition-colors flex items-center justify-center space-x-2"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Signing In...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="h-4 w-4" />
                <span>Sign In to Clinical Console</span>
              </>
            )}
          </button>

          <p className="text-[11px] text-slate-400 text-center leading-relaxed">
            Role-based permissions (Receptionist, Nurse, Hospital Admin) are verified server-side on every operation.
          </p>
        </form>
      </div>
    </div>
  );
};

export default StaffLoginPage;
