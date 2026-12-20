import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import StatusIndicator from '../components/StatusIndicator';
import { getAdminSystemStatus, parseApiError } from '../services/api';
import { useI18n } from '../i18n/I18nContext';

const SystemStatusPage = () => {
  const { dict } = useI18n();
  const s = dict.systemStatus || {};

  const [healthData, setHealthData] = useState({
    overallStatus: 'checking',
    backendOnline: false,
    databaseConnected: false,
    message: s.checkingDesc || 'Checking system and database readiness...',
    data: null,
  });
  const [loading, setLoading] = useState(true);

  const verifyStatus = useCallback(async () => {
    setLoading(true);
    try {
      const diag = await getAdminSystemStatus();
      const dbOk = diag?.database_status === 'connected';
      setHealthData({
        overallStatus: dbOk ? 'connected' : 'database_unavailable',
        backendOnline: diag?.api_status === 'online',
        databaseConnected: dbOk,
        message: diag?.database_message || '',
        data: diag,
      });
    } catch (err) {
      const parsed = parseApiError(err);
      setHealthData({
        overallStatus: parsed.category === 'BACKEND_UNAVAILABLE' ? 'backend_unavailable' : 'database_unavailable',
        backendOnline: parsed.category !== 'BACKEND_UNAVAILABLE',
        databaseConnected: false,
        message: parsed.message,
        data: null,
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    verifyStatus();
  }, [verifyStatus]);

  return (
    <div className="py-10 max-w-3xl mx-auto px-4 sm:px-6 space-y-6">
      <div className="flex items-center justify-between">
        <Link
          to="/staff"
          className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{s.backToStaff || 'Back to Staff Console'}</span>
        </Link>
      </div>

      <StatusIndicator
        healthData={healthData}
        loading={loading}
        onRefresh={verifyStatus}
      />
    </div>
  );
};

export default SystemStatusPage;
