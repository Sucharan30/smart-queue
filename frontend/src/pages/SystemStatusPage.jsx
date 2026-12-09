import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import StatusIndicator from '../components/StatusIndicator';
import { checkHealth } from '../services/api';

const SystemStatusPage = () => {
  const [healthData, setHealthData] = useState({
    overallStatus: 'checking',
    backendOnline: false,
    databaseConnected: false,
    message: 'Checking system and database readiness...',
    data: null,
  });
  const [loading, setLoading] = useState(true);

  const verifyStatus = useCallback(async () => {
    setLoading(true);
    try {
      const result = await checkHealth();
      setHealthData(result);
    } catch {
      setHealthData({
        overallStatus: 'backend_unavailable',
        backendOnline: false,
        databaseConnected: false,
        message: 'Unable to reach backend API server.',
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
          className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-600 hover:text-teal-700 transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Staff Console</span>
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
