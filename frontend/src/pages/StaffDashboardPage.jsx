import React, { useState, useEffect, useCallback } from 'react';
import { 
  getClinics, 
  getDepartments, 
  getDepartmentQueue, 
  callNextPatient, 
  markPatientPresent, 
  startConsultation, 
  completeConsultation,
  checkHealth,
  parseApiError
} from '../services/api';
import { formatHospitalTime } from '../utils/datetime';
import { 
  Stethoscope, 
  Users, 
  CheckCircle2, 
  AlertCircle, 
  Loader2, 
  RefreshCw, 
  BellRing, 
  UserCheck, 
  Play, 
  Check, 
  ChevronRight,
  UserPlus,
  Activity
} from 'lucide-react';
import { Link } from 'react-router-dom';

const StaffDashboardPage = () => {
  // Facility Selector States
  const [clinics, setClinics] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [selectedClinicId, setSelectedClinicId] = useState('');
  const [selectedDepartmentId, setSelectedDepartmentId] = useState('');

  // Queue & Monitoring States
  const [queueData, setQueueData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState(null);
  const [errorMessage, setErrorMessage] = useState(null);
  const [healthStatus, setHealthStatus] = useState('checking'); // 'checking' | 'connected' | 'database_unavailable' | 'backend_unavailable'

  useEffect(() => {
    const verifySystem = async () => {
      const res = await checkHealth();
      setHealthStatus(res.overallStatus);
    };
    verifySystem();
  }, []);

  // 1. Load Clinics on Initial Mount
  useEffect(() => {
    const fetchClinics = async () => {
      try {
        const data = await getClinics();
        setClinics(data);
        if (data.length > 0) {
          setSelectedClinicId(data[0].id);
        } else {
          setLoading(false);
        }
      } catch (err) {
        const parsed = parseApiError(err, 'Failed to load hospital clinics.');
        setErrorMessage(parsed.message);
        setLoading(false);
      }
    };
    fetchClinics();
  }, []);

  // 2. Load Departments when Clinic changes
  useEffect(() => {
    if (!selectedClinicId) return;
    const fetchDepartments = async () => {
      try {
        const data = await getDepartments(selectedClinicId);
        setDepartments(data);
        if (data.length > 0) {
          setSelectedDepartmentId(data[0].id);
        } else {
          setSelectedDepartmentId('');
          setLoading(false);
        }
      } catch (err) {
        const parsed = parseApiError(err, 'Failed to load departments.');
        setErrorMessage(parsed.message);
      }
    };
    fetchDepartments();
  }, [selectedClinicId]);

  // 3. Fetch Department Queue Data
  const fetchQueue = useCallback(async (deptId) => {
    if (!deptId) return;
    setLoading(true);
    setErrorMessage(null);
    try {
      const data = await getDepartmentQueue(deptId);
      setQueueData(data);
    } catch (err) {
      const parsed = parseApiError(err, 'Failed to fetch department queue.');
      setErrorMessage(parsed.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedDepartmentId) {
      fetchQueue(selectedDepartmentId);
    }
  }, [selectedDepartmentId, fetchQueue]);

  // Auto-refresh every 15s
  useEffect(() => {
    if (!selectedDepartmentId) return;
    const interval = setInterval(() => {
      fetchQueue(selectedDepartmentId);
    }, 15000);
    return () => clearInterval(interval);
  }, [selectedDepartmentId, fetchQueue]);

  useEffect(() => {
    if (statusMessage) {
      const timer = setTimeout(() => setStatusMessage(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [statusMessage]);

  const handleCallNext = async () => {
    if (!selectedDepartmentId) return;
    setActionLoading(true);
    setErrorMessage(null);
    try {
      const result = await callNextPatient(selectedDepartmentId);
      if (result.has_patient) {
        setStatusMessage(`Successfully called token ${result.called_token.token_number} (${result.called_token.patient_name}).`);
      } else {
        setStatusMessage('No waiting patients in this department queue.');
      }
      await fetchQueue(selectedDepartmentId);
    } catch (err) {
      setErrorMessage(parseApiError(err, 'Failed to call next patient.').message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleMarkPresent = async (tokenId) => {
    if (!tokenId) return;
    setActionLoading(true);
    setErrorMessage(null);
    try {
      const result = await markPatientPresent(tokenId);
      setStatusMessage(`Patient ${result.patient_name} marked present (READY).`);
      await fetchQueue(selectedDepartmentId);
    } catch (err) {
      setErrorMessage(parseApiError(err, 'Failed to mark patient present.').message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleStartConsultation = async (tokenId) => {
    if (!tokenId) return;
    setActionLoading(true);
    setErrorMessage(null);
    try {
      const result = await startConsultation(tokenId);
      setStatusMessage(`Consultation started for ${result.patient_name} (${result.token_number}).`);
      await fetchQueue(selectedDepartmentId);
    } catch (err) {
      setErrorMessage(parseApiError(err, 'Failed to start consultation.').message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleCompleteConsultation = async (tokenId) => {
    if (!tokenId) return;
    setActionLoading(true);
    setErrorMessage(null);
    try {
      const result = await completeConsultation(tokenId);
      setStatusMessage(
        `Consultation completed for ${result.token_number} (Duration: ${result.consultation_duration_minutes} mins).`
      );
      await fetchQueue(selectedDepartmentId);
    } catch (err) {
      setErrorMessage(parseApiError(err, 'Failed to complete consultation.').message);
    } finally {
      setActionLoading(false);
    }
  };

  const renderHealthPill = () => {
    const config = {
      checking: {
        cls: 'bg-slate-100 text-slate-700 border-slate-200',
        dot: 'bg-slate-400 animate-pulse',
        text: 'Checking...',
      },
      connected: {
        cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        dot: 'bg-emerald-500 animate-pulse',
        text: 'System Ready',
      },
      database_unavailable: {
        cls: 'bg-amber-50 text-amber-800 border-amber-200',
        dot: 'bg-amber-500',
        text: 'Database Unavailable',
      },
      backend_unavailable: {
        cls: 'bg-rose-50 text-rose-800 border-rose-200',
        dot: 'bg-rose-500',
        text: 'Server Offline',
      },
    }[healthStatus] || {
      cls: 'bg-slate-100 text-slate-700 border-slate-200',
      dot: 'bg-slate-400',
      text: 'Checking...',
    };

    return (
      <Link
        to="/status"
        className={`inline-flex items-center space-x-1.5 px-3 py-1 rounded-full text-xs font-semibold border transition-opacity hover:opacity-85 ${config.cls}`}
        title="View system readiness monitor"
      >
        <span className={`h-2 w-2 rounded-full ${config.dot}`} />
        <Activity className="h-3.5 w-3.5 opacity-75" />
        <span>{config.text}</span>
      </Link>
    );
  };

  return (
    <div className="py-6 sm:py-8 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
      {/* Console Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-6 border-b border-slate-200">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-slate-100 text-slate-800 text-xs font-semibold uppercase tracking-wider">
              <Stethoscope className="h-3.5 w-3.5 text-teal-600" />
              <span>Hospital Outpatient Staff Portal</span>
            </div>
            {renderHealthPill()}
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            Clinical Queue Management Console
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Real-time outpatient coordination, patient turn dispatching, and consultation tracking.
          </p>
        </div>

        {/* Facility Dropdown Filters - 375px safe stacking */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3">
          <select
            value={selectedClinicId}
            onChange={(e) => setSelectedClinicId(e.target.value)}
            className="w-full sm:w-auto max-w-full px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm font-semibold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20"
          >
            {clinics.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={selectedDepartmentId}
            onChange={(e) => setSelectedDepartmentId(e.target.value)}
            disabled={departments.length === 0}
            className="w-full sm:w-auto max-w-full px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm font-semibold text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 disabled:bg-slate-100"
          >
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.code})
              </option>
            ))}
          </select>

          <button
            onClick={() => fetchQueue(selectedDepartmentId)}
            disabled={loading || actionLoading}
            className="w-full sm:w-auto px-3.5 py-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold flex items-center justify-center space-x-1.5 transition-colors"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Notifications Bar */}
      {statusMessage && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm flex items-center space-x-2.5">
          <CheckCircle2 className="h-5 w-5 text-emerald-600 flex-shrink-0" />
          <span className="font-semibold">{statusMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div role="alert" className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 text-xs sm:text-sm flex items-center space-x-2.5">
          <AlertCircle className="h-5 w-5 text-rose-600 flex-shrink-0" />
          <span className="font-semibold">{errorMessage}</span>
        </div>
      )}

      {/* Real-Time Queue Statistics Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
        <div className="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200 shadow-xs">
          <span className="text-[11px] sm:text-xs font-bold text-slate-500 uppercase tracking-wider block">
            Total Registered
          </span>
          <div className="text-2xl sm:text-3xl font-black text-slate-900 mt-1">
            {queueData?.total_registered ?? 0}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">Today&apos;s total patients</span>
        </div>

        <div className="p-4 sm:p-5 rounded-2xl bg-white border border-amber-200 shadow-xs bg-amber-50/20">
          <span className="text-[11px] sm:text-xs font-bold text-amber-800 uppercase tracking-wider block">
            Waiting in Queue
          </span>
          <div className="text-2xl sm:text-3xl font-black text-amber-700 mt-1">
            {queueData?.waiting_count ?? 0}
          </div>
          <span className="text-[11px] text-amber-600 font-medium mt-1 block">Awaiting call</span>
        </div>

        <div className="p-4 sm:p-5 rounded-2xl bg-white border border-blue-200 shadow-xs bg-blue-50/20">
          <span className="text-[11px] sm:text-xs font-bold text-blue-800 uppercase tracking-wider block">
            Called / Ready
          </span>
          <div className="text-2xl sm:text-3xl font-black text-blue-700 mt-1">
            {(queueData?.called_count ?? 0) + (queueData?.ready_count ?? 0)}
          </div>
          <span className="text-[11px] text-blue-600 font-medium mt-1 block">At consultation desk</span>
        </div>

        <div className="p-4 sm:p-5 rounded-2xl bg-white border border-teal-200 shadow-xs bg-teal-50/20">
          <span className="text-[11px] sm:text-xs font-bold text-teal-800 uppercase tracking-wider block">
            In Consultation
          </span>
          <div className="text-2xl sm:text-3xl font-black text-teal-700 mt-1">
            {queueData?.in_consultation_count ?? 0}
          </div>
          <span className="text-[11px] text-teal-600 font-medium mt-1 block">With doctor</span>
        </div>

        <div className="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200 shadow-xs col-span-2 sm:col-span-1">
          <span className="text-[11px] sm:text-xs font-bold text-slate-500 uppercase tracking-wider block">
            Completed
          </span>
          <div className="text-2xl sm:text-3xl font-black text-slate-800 mt-1">
            {queueData?.completed_count ?? 0}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">Finished visits</span>
        </div>
      </div>

      {/* Main Staff Operational Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-white p-5 sm:p-6 rounded-3xl border border-slate-200 shadow-xs space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Queue Turn Dispatcher</h2>
            <button
              onClick={handleCallNext}
              disabled={actionLoading || !queueData || queueData.waiting_count === 0}
              className="w-full py-3.5 sm:py-4 px-6 rounded-2xl text-sm sm:text-base font-black text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 disabled:cursor-not-allowed shadow-md shadow-teal-600/20 transition-all flex items-center justify-center space-x-2"
            >
              {actionLoading ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <>
                  <BellRing className="h-5 w-5" />
                  <span>Call Next Patient</span>
                </>
              )}
            </button>
            <p className="text-[11px] text-slate-400 text-center">
              Selects the next eligible waiting patient in sequence with concurrency safety.
            </p>
          </div>

          {/* Active Consultation Room */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 sm:px-6 py-4 bg-teal-50/60 border-b border-teal-100 flex items-center justify-between">
              <span className="text-xs uppercase font-extrabold text-teal-900 tracking-wider flex items-center space-x-1.5">
                <Stethoscope className="h-4 w-4 text-teal-700" />
                <span>Active Consultation Room</span>
              </span>
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse" />
            </div>

            <div className="p-5 sm:p-6">
              {queueData?.current_consultation ? (
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-teal-50/40 border border-teal-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-teal-800">In Room Now</span>
                      <span className="text-xs font-mono font-bold text-slate-600">
                        {queueData.current_consultation.patient_phone_masked}
                      </span>
                    </div>
                    <div className="text-3xl font-black text-slate-900">
                      {queueData.current_consultation.token_number}
                    </div>
                    <div className="text-sm font-bold text-slate-800">
                      {queueData.current_consultation.patient_name}
                    </div>
                  </div>

                  <button
                    onClick={() => handleCompleteConsultation(queueData.current_consultation.token_id)}
                    disabled={actionLoading}
                    className="w-full py-3 px-4 rounded-xl text-xs sm:text-sm font-bold text-white bg-slate-900 hover:bg-slate-800 shadow-xs transition-colors flex items-center justify-center space-x-2"
                  >
                    <Check className="h-4 w-4" />
                    <span>Complete Consultation</span>
                  </button>
                </div>
              ) : (
                <div className="text-center py-6 text-slate-400 text-xs space-y-1">
                  <Stethoscope className="h-8 w-8 text-slate-300 mx-auto" />
                  <p className="font-semibold text-slate-600">Doctor Room is Available</p>
                  <p>No active consultation currently in progress.</p>
                </div>
              )}
            </div>
          </div>

          {/* Called / Ready Patient Slot */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 sm:px-6 py-4 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
              <span className="text-xs uppercase font-extrabold text-slate-800 tracking-wider flex items-center space-x-1.5">
                <BellRing className="h-4 w-4 text-blue-600" />
                <span>Called / Ready Patient Slot</span>
              </span>
            </div>

            <div className="p-5 sm:p-6">
              {queueData?.current_called ? (
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-blue-50/50 border border-blue-200 space-y-1">
                    <span className="text-xs font-bold text-blue-800">Called — Waiting at Door</span>
                    <div className="text-3xl font-black text-slate-900">
                      {queueData.current_called.token_number}
                    </div>
                    <div className="text-sm font-bold text-slate-800">
                      {queueData.current_called.patient_name}
                    </div>
                  </div>

                  <button
                    onClick={() => handleMarkPresent(queueData.current_called.token_id)}
                    disabled={actionLoading}
                    className="w-full py-3 px-4 rounded-xl text-xs sm:text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 transition-colors flex items-center justify-center space-x-2"
                  >
                    <UserCheck className="h-4 w-4" />
                    <span>Mark Patient Present (READY)</span>
                  </button>
                </div>
              ) : queueData?.current_ready ? (
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-teal-50/50 border border-teal-200 space-y-1">
                    <span className="text-xs font-bold text-teal-800">Present &amp; Ready for Doctor</span>
                    <div className="text-3xl font-black text-slate-900">
                      {queueData.current_ready.token_number}
                    </div>
                    <div className="text-sm font-bold text-slate-800">
                      {queueData.current_ready.patient_name}
                    </div>
                  </div>

                  <button
                    onClick={() => handleStartConsultation(queueData.current_ready.token_id)}
                    disabled={actionLoading}
                    className="w-full py-3 px-4 rounded-xl text-xs sm:text-sm font-bold text-white bg-teal-600 hover:bg-teal-700 transition-colors flex items-center justify-center space-x-2"
                  >
                    <Play className="h-4 w-4" />
                    <span>Start Consultation</span>
                  </button>
                </div>
              ) : (
                <div className="text-center py-6 text-slate-400 text-xs space-y-1">
                  <Users className="h-8 w-8 text-slate-300 mx-auto" />
                  <p className="font-semibold text-slate-600">No Patient at Desk</p>
                  <p>Click &quot;Call Next Patient&quot; to bring the next person forward.</p>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Ordered Waiting Patients Queue */}
        <div className="lg:col-span-7">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-5 sm:px-6 py-5 border-b border-slate-100 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900">Waiting Patients Queue</h2>
                <p className="text-xs text-slate-500">
                  Patients registered and waiting in order of arrival.
                </p>
              </div>
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800 shrink-0">
                {queueData?.waiting_patients?.length ?? 0} in line
              </span>
            </div>

            {queueData?.waiting_patients && queueData.waiting_patients.length > 0 ? (
              <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
                {queueData.waiting_patients.map((p) => (
                  <div
                    key={p.token_id}
                    className="p-4 sm:px-6 hover:bg-slate-50 transition-colors flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center space-x-3 sm:space-x-3.5 min-w-0">
                      <div className="h-9 w-9 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs flex items-center justify-center shrink-0">
                        #{p.queue_position}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center space-x-2 flex-wrap">
                          <span className="font-black text-sm text-slate-900">{p.token_number}</span>
                          <span className="text-xs font-semibold text-slate-700 truncate">{p.patient_name}</span>
                        </div>
                        <div className="text-[11px] sm:text-xs text-slate-400 flex items-center flex-wrap gap-x-2 mt-0.5">
                          <span>{p.patient_phone_masked}</span>
                          <span>&bull;</span>
                          <span>
                            {formatHospitalTime(p.registration_time)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="text-xs font-bold text-slate-600 block">
                        {p.patients_ahead === 0 ? 'Next' : `${p.patients_ahead} ahead`}
                      </span>
                      <Link
                        to={`/track/${p.token_id}`}
                        target="_blank"
                        className="text-[11px] font-semibold text-teal-600 hover:text-teal-700 inline-flex items-center space-x-0.5 mt-0.5"
                      >
                        <span>View</span>
                        <ChevronRight className="h-3 w-3" />
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-10 sm:p-12 text-center text-slate-400 text-xs space-y-2">
                <CheckCircle2 className="h-10 w-10 text-emerald-500 mx-auto" />
                <p className="font-bold text-slate-700 text-sm">Queue is Currently Empty</p>
                <p>All registered patients for this department have been attended to.</p>
                <div className="pt-2">
                  <Link
                    to="/register"
                    className="inline-flex items-center space-x-1.5 px-4 py-2 rounded-xl text-xs font-bold text-teal-700 bg-teal-50 hover:bg-teal-100 transition-colors"
                  >
                    <UserPlus className="h-4 w-4" />
                    <span>Register Walk-in Patient</span>
                  </Link>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default StaffDashboardPage;
