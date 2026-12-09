import React from 'react';
import { 
  CheckCircle2, 
  AlertTriangle, 
  XCircle, 
  RefreshCw, 
  Server, 
  Database, 
  Cpu, 
  Clock,
  Loader2,
  Cloud
} from 'lucide-react';
import { formatHospitalDateTime } from '../utils/datetime';

const StatusIndicator = ({ healthData, loading, onRefresh }) => {
  const { overallStatus, backendOnline, databaseConnected, message, data } = healthData;

  const renderStatusBanner = () => {
    if (overallStatus === 'checking' || (loading && overallStatus !== 'connected' && overallStatus !== 'database_unavailable' && overallStatus !== 'backend_unavailable')) {
      return (
        <div className="flex items-start space-x-3 p-4 rounded-xl bg-slate-50 border border-slate-200 text-slate-800">
          <Loader2 className="h-6 w-6 text-teal-600 animate-spin flex-shrink-0 mt-0.5" />
          <div>
            <h3 className="font-semibold text-base">Checking System &amp; Database Readiness...</h3>
            <p className="text-sm text-slate-600 mt-0.5">
              Verifying FastAPI server availability and PostgreSQL database connectivity.
            </p>
          </div>
        </div>
      );
    }

    switch (overallStatus) {
      case 'connected':
        return (
          <div className="flex items-start space-x-3 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900">
            <CheckCircle2 className="h-6 w-6 text-emerald-600 flex-shrink-0 mt-0.5" />
            <div>
              <h3 className="font-semibold text-base">Connected &amp; Ready</h3>
              <p className="text-sm text-emerald-700 mt-0.5">
                {message || 'Readiness check verified: FastAPI backend and PostgreSQL database are connected and operational.'}
              </p>
            </div>
          </div>
        );

      case 'database_unavailable':
        return (
          <div className="flex items-start space-x-3 p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
            <AlertTriangle className="h-6 w-6 text-amber-600 flex-shrink-0 mt-0.5" />
            <div>
              <h3 className="font-semibold text-base">Database Unavailable</h3>
              <p className="text-sm text-amber-800 mt-0.5">
                {message || 'The FastAPI backend is online, but the PostgreSQL database is unreachable or unconfigured.'}
              </p>
              <p className="text-xs text-amber-800 mt-2 font-medium">
                Administrator Check: Verify <code className="font-mono bg-amber-100 px-1 rounded">DATABASE_URL</code> in <span className="font-mono">backend/.env</span> and confirm the database project is active.
              </p>
            </div>
          </div>
        );

      case 'backend_unavailable':
      default:
        return (
          <div className="flex items-start space-x-3 p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-900">
            <XCircle className="h-6 w-6 text-rose-600 flex-shrink-0 mt-0.5" />
            <div>
              <h3 className="font-semibold text-base">Backend Server Offline</h3>
              <p className="text-sm text-rose-700 mt-0.5">
                Cannot reach the API server. If running locally, ensure Uvicorn is running on the configured port.
              </p>
            </div>
          </div>
        );
    }
  };

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
      {/* Header */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
        <div className="flex items-center space-x-2">
          <Cpu className="h-5 w-5 text-teal-600 flex-shrink-0" />
          <h2 className="text-base sm:text-lg font-bold text-slate-900">System Readiness Monitor</h2>
        </div>
        <button
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 disabled:opacity-50 transition-colors"
          title="Verify /api/health and /api/ready"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{loading ? 'Checking...' : 'Refresh'}</span>
        </button>
      </div>

      <div className="p-5 sm:p-6 space-y-6">
        {renderStatusBanner()}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Backend Card */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 flex items-center space-x-4">
            <div className={`p-3 rounded-lg ${overallStatus === 'checking' ? 'bg-slate-100 text-slate-600' : backendOnline ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
              <Server className="h-6 w-6" />
            </div>
            <div>
              <p className="text-xs uppercase tracking-wider text-slate-500 font-semibold">Backend API Service</p>
              <div className="flex items-center space-x-2 mt-1">
                <span className={`inline-block h-2.5 w-2.5 rounded-full ${overallStatus === 'checking' ? 'bg-slate-400 animate-pulse' : backendOnline ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                <span className="text-sm font-bold text-slate-900">
                  {overallStatus === 'checking' ? 'Checking...' : backendOnline ? 'Online (Liveness OK)' : 'Offline / Unreachable'}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">Probes: /api/health &amp; /api/ready</p>
            </div>
          </div>

          {/* Database Card */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 flex items-center space-x-4">
            <div className={`p-3 rounded-lg ${overallStatus === 'checking' ? 'bg-slate-100 text-slate-600' : databaseConnected ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
              <Database className="h-6 w-6" />
            </div>
            <div>
              <p className="text-xs uppercase tracking-wider text-slate-500 font-semibold">PostgreSQL Database</p>
              <div className="flex items-center space-x-2 mt-1">
                <span className={`inline-block h-2.5 w-2.5 rounded-full ${overallStatus === 'checking' ? 'bg-slate-400 animate-pulse' : databaseConnected ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                <span className="text-sm font-bold text-slate-900">
                  {overallStatus === 'checking' ? 'Checking...' : databaseConnected ? 'Connected (Readiness Verified)' : 'Unavailable / Unverified'}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">Readiness check: /api/ready</p>
            </div>
          </div>
        </div>

        {data?.timestamp && (
          <div className="pt-4 border-t border-slate-100 text-xs text-slate-500 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center space-x-1.5">
              <Clock className="h-3.5 w-3.5 text-slate-400" />
              <span>Checked at: <span className="font-mono">{formatHospitalDateTime(data.timestamp)}</span></span>
            </div>
            <div className="flex items-center space-x-1.5">
              <Cloud className="h-3.5 w-3.5 text-teal-600" />
              <span>Environment: <span className="font-semibold text-slate-700">{data.environment}</span></span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default StatusIndicator;
