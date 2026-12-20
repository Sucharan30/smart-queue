import React from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RefreshCw,
  Server,
  Database,
  Shield,
  Clock,
  Loader2,
  Cloud,
} from 'lucide-react';
import { formatHospitalDateTime } from '../utils/datetime';
import { useI18n } from '../i18n/I18nContext';

const StatusIndicator = ({ healthData, loading, onRefresh }) => {
  const { dict } = useI18n();
  const s = dict.systemStatus || {};
  const { overallStatus, backendOnline, databaseConnected, message, data } = healthData;

  const renderStatusBanner = () => {
    if (
      overallStatus === 'checking' ||
      (loading &&
        overallStatus !== 'connected' &&
        overallStatus !== 'database_unavailable' &&
        overallStatus !== 'backend_unavailable')
    ) {
      return (
        <div className="flex items-start space-x-3 p-4 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100">
          <Loader2 className="h-5 w-5 text-teal-600 dark:text-teal-400 animate-spin flex-shrink-0 mt-0.5" />
          <div>
            <h3 className="font-semibold text-sm">{s.checkingTitle || 'Checking System & Database Readiness...'}</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              {s.checkingDesc || 'Verifying backend server readiness and database connectivity.'}
            </p>
          </div>
        </div>
      );
    }

    switch (overallStatus) {
      case 'connected':
        return (
          <div className="flex items-start space-x-3 p-4 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-100">
            <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400 flex-shrink-0 mt-0.5" />
            <div>
              <h3 className="font-semibold text-sm">{s.connectedTitle || 'Connected & Operational'}</h3>
              <p className="text-xs text-emerald-800 dark:text-emerald-200 mt-0.5">
                {message || s.connectedDesc}
              </p>
            </div>
          </div>
        );

      case 'database_unavailable':
        return (
          <div className="flex items-start space-x-3 p-4 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-100">
            <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
            <div>
              <h3 className="font-semibold text-sm">{s.dbDownTitle || 'Database Unavailable'}</h3>
              <p className="text-xs text-amber-800 dark:text-amber-200 mt-0.5">
                {message || s.dbDownDesc}
              </p>
            </div>
          </div>
        );

      case 'backend_unavailable':
      default:
        return (
          <div className="flex items-start space-x-3 p-4 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-100">
            <XCircle className="h-5 w-5 text-rose-600 dark:text-rose-400 flex-shrink-0 mt-0.5" />
            <div>
              <h3 className="font-semibold text-sm">{s.backendDownTitle || 'Backend Server Offline'}</h3>
              <p className="text-xs text-rose-700 dark:text-rose-200 mt-0.5">
                {s.backendDownDesc || 'Unable to reach the backend API service right now.'}
              </p>
            </div>
          </div>
        );
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl shadow-xs border border-slate-200 dark:border-slate-800 overflow-hidden">
      <div className="px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center space-x-2">
          <Shield className="h-5 w-5 text-teal-700 dark:text-teal-400 flex-shrink-0" />
          <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
            {s.title || 'Administrator System Diagnostics'}
          </h1>
        </div>
        <button
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-50 transition-colors"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{loading ? s.checkingBtn || 'Checking...' : s.refreshBtn || 'Refresh'}</span>
        </button>
      </div>

      <div className="p-5 sm:p-6 space-y-5">
        {renderStatusBanner()}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 flex items-center space-x-4">
            <div
              className={`p-2.5 rounded-lg ${
                overallStatus === 'checking'
                  ? 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                  : backendOnline
                  ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300'
              }`}
            >
              <Server className="h-5 w-5" />
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-semibold">
                {s.apiCardTitle || 'Backend API Service'}
              </p>
              <div className="flex items-center space-x-2 mt-1">
                <span
                  className={`inline-block h-2 w-2 rounded-full ${
                    overallStatus === 'checking'
                      ? 'bg-slate-400 animate-pulse'
                      : backendOnline
                      ? 'bg-emerald-500'
                      : 'bg-rose-500'
                  }`}
                />
                <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {overallStatus === 'checking'
                    ? s.checkingBtn || 'Checking...'
                    : backendOnline
                    ? s.apiOnline || 'Online'
                    : s.apiOffline || 'Offline'}
                </span>
              </div>
            </div>
          </div>

          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 flex items-center space-x-4">
            <div
              className={`p-2.5 rounded-lg ${
                overallStatus === 'checking'
                  ? 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                  : databaseConnected
                  ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300'
              }`}
            >
              <Database className="h-5 w-5" />
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-semibold">
                {s.dbCardTitle || 'Managed Database Readiness'}
              </p>
              <div className="flex items-center space-x-2 mt-1">
                <span
                  className={`inline-block h-2 w-2 rounded-full ${
                    overallStatus === 'checking'
                      ? 'bg-slate-400 animate-pulse'
                      : databaseConnected
                      ? 'bg-emerald-500'
                      : 'bg-amber-500'
                  }`}
                />
                <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {overallStatus === 'checking'
                    ? s.checkingBtn || 'Checking...'
                    : databaseConnected
                    ? s.dbConnected || 'Connected'
                    : s.dbUnavailable || 'Unavailable'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {data && (
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-3">
            {data.checked_at && (
              <div className="flex items-center space-x-1.5">
                <Clock className="h-3.5 w-3.5 text-slate-400" />
                <span>
                  {s.checkedAt || 'Checked at:'}{' '}
                  <span className="font-mono text-slate-700 dark:text-slate-200">
                    {formatHospitalDateTime(data.checked_at)}
                  </span>
                </span>
              </div>
            )}
            <div className="flex items-center space-x-3">
              {data.environment && (
                <div className="flex items-center space-x-1">
                  <Cloud className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                  <span>
                    {s.environmentLabel || 'Environment:'}{' '}
                    <span className="font-semibold text-slate-700 dark:text-slate-200">{data.environment}</span>
                  </span>
                </div>
              )}
              {data.database_dialect && (
                <span>
                  {s.backendLabel || 'Engine:'}{' '}
                  <span className="font-semibold text-slate-700 dark:text-slate-200">{data.database_dialect}</span>
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default StatusIndicator;
