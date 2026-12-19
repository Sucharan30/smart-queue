import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  getClinics,
  getDepartments,
  getDepartmentQueue,
  callNextPatient,
  markPatientPresent,
  startConsultation,
  completeConsultation,
  markPatientMissed,
  reenterMissedToken,
  cancelQueueToken,
  assignEmergencyPriority,
  removeEmergencyPriority,
  pauseDepartmentQueue,
  resumeDepartmentQueue,
  updateDoctorAvailability,
  getOperationalSettings,
  updateOperationalSettings,
  getFailedNotifications,
  retryFailedNotification,
  getAuditLogs,
  getStaffUsers,
  createStaffUser,
  updateStaffUser,
  parseApiError,
} from '../services/api';
import { useAuth } from '../context/AuthContext';
import { formatHospitalTime, formatHospitalDateTime } from '../utils/datetime';
import { extractCalledAndReadyLists, getStaffQueueDisplayState } from '../utils/queueDisplay';
import WhatsAppFeedPanel from '../components/WhatsAppFeedPanel';
import {
  Stethoscope,
  RefreshCw,
  UserCheck,
  Play,
  CheckCircle2,
  Loader2,
  AlertCircle,
  AlertTriangle,
  Users,
  Clock,
  Activity,
  PhoneCall,
  X,
  LogOut,
  PauseCircle,
  PlayCircle,
  Siren,
  UserX,
  RotateCcw,
  Ban,
  Settings,
  Shield,
  MessageSquare,
  Search,
  UserPlus,
  FileText,
} from 'lucide-react';

const StaffDashboardPage = () => {
  const { user, logout } = useAuth();
  const userRole = user?.role || '';
  const isClinical = userRole === 'NURSE' || userRole === 'ADMIN';
  const isAdmin = userRole === 'ADMIN';

  const [clinics, setClinics] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [selectedClinicId, setSelectedClinicId] = useState('');
  const [selectedDepartmentId, setSelectedDepartmentId] = useState('');

  const [queueData, setQueueData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);

  // Bug 3: sticky action error stays visible across background 15s polling
  const [actionError, setActionError] = useState(null);
  // Bug 8: distinguishes fetch error vs loading vs truly empty queue
  const [fetchError, setFetchError] = useState(null);
  const [statusMessage, setStatusMessage] = useState(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState(null);

  // Dashboard navigation & filtering
  const [activeTab, setActiveTab] = useState('waiting'); // waiting | missed | cancelled | notifications | admin
  const [searchTerm, setSearchTerm] = useState('');

  // Modal / inline prompt states
  const [promptModal, setPromptModal] = useState(null);
  // { type: 'emergency'|'cancel'|'miss_override'|'pause', token, title, label, placeholder }
  const [promptReason, setPromptReason] = useState('');

  // Doctor availability controls
  const [doctorStatusForm, setDoctorStatusForm] = useState({
    status: 'AVAILABLE',
    delayMinutes: 15,
    reason: '',
  });
  const [selectedDoctorId, setSelectedDoctorId] = useState('');

  // Failed notifications & Admin tabs data
  const [failedNotifications, setFailedNotifications] = useState([]);
  const [opSettings, setOpSettings] = useState({
    grace_period_minutes: 5,
    approaching_threshold: 2,
    default_consultation_minutes: 10,
    simulate_whatsapp_failure: false,
  });
  const [auditLogs, setAuditLogs] = useState([]);
  const [staffUsersList, setStaffUsersList] = useState([]);
  const [newStaffForm, setNewStaffForm] = useState({
    username: '',
    full_name: '',
    role: 'RECEPTIONIST',
    password: '',
  });

  // Synthetic WhatsApp preview modal state
  const [inspectWhatsappTokenId, setInspectWhatsappTokenId] = useState(null);

  const pollingLockRef = useRef(false);

  useEffect(() => {
    const loadClinics = async () => {
      setLoading(true);
      setFetchError(null);
      try {
        const data = await getClinics();
        setClinics(data);
        if (data.length > 0) {
          setSelectedClinicId(data[0].id);
        } else {
          setLoading(false);
        }
      } catch (err) {
        setFetchError(parseApiError(err, 'Failed to load hospital clinics.'));
        setLoading(false);
      }
    };
    loadClinics();
  }, []);

  useEffect(() => {
    if (!selectedClinicId) return;
    const loadDepts = async () => {
      try {
        const data = await getDepartments(selectedClinicId);
        setDepartments(data);
        if (data.length > 0) {
          setSelectedDepartmentId(data[0].id);
        } else {
          setLoading(false);
        }
      } catch (err) {
        setFetchError(parseApiError(err, 'Failed to load hospital departments.'));
        setLoading(false);
      }
    };
    loadDepts();
  }, [selectedClinicId]);

  const fetchQueue = useCallback(
    async ({ silent = false } = {}) => {
      if (!selectedDepartmentId) return;
      if (silent && pollingLockRef.current) return;

      pollingLockRef.current = true;
      if (!silent) {
        setLoading(true);
      }
      try {
        const data = await getDepartmentQueue(selectedDepartmentId);
        setQueueData(data);
        setFetchError(null);
        setLastRefreshedAt(new Date().toISOString());

        if (data.doctors?.length > 0 && !selectedDoctorId) {
          const doc = data.doctors[0];
          setSelectedDoctorId(doc.id);
          setDoctorStatusForm({
            status: doc.availability_status || 'AVAILABLE',
            delayMinutes: doc.estimated_delay_minutes || 15,
            reason: doc.availability_reason || '',
          });
        }
      } catch (err) {
        setFetchError(parseApiError(err, 'Unable to load queue data.'));
      } finally {
        pollingLockRef.current = false;
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [selectedDepartmentId, selectedDoctorId]
  );

  const loadAuxData = useCallback(async () => {
    if (!selectedDepartmentId) return;
    try {
      const [settingsRes, failedRes] = await Promise.all([
        getOperationalSettings({ department_id: selectedDepartmentId }),
        getFailedNotifications(),
      ]);
      setOpSettings(settingsRes);
      setFailedNotifications(failedRes);
      if (isAdmin) {
        const [auditRes, usersRes] = await Promise.all([
          getAuditLogs({ page: 1, page_size: 20 }),
          getStaffUsers(),
        ]);
        setAuditLogs(auditRes.items || []);
        setStaffUsersList(usersRes || []);
      }
    } catch {
      // Auxiliary panels fail gracefully without disrupting queue console
    }
  }, [selectedDepartmentId, isAdmin]);

  useEffect(() => {
    if (!selectedDepartmentId) return undefined;
    fetchQueue({ silent: false });
    loadAuxData();
    const interval = setInterval(() => fetchQueue({ silent: true }), 15000);
    return () => clearInterval(interval);
  }, [selectedDepartmentId, fetchQueue, loadAuxData]);

  const runAction = async (actionFn, successFallback) => {
    setActionLoading(true);
    setActionError(null);
    setStatusMessage(null);
    try {
      const res = await actionFn();
      setStatusMessage(res?.message || successFallback);
      await fetchQueue({ silent: false });
      await loadAuxData();
      return true;
    } catch (err) {
      const parsed = parseApiError(err, 'Queue action could not be completed.');
      setActionError({ message: parsed.message });
      return false;
    } finally {
      setActionLoading(false);
    }
  };

  const handleMarkMissedClick = async (token) => {
    setActionLoading(true);
    setActionError(null);
    setStatusMessage(null);
    try {
      const res = await markPatientMissed(token.token_id, {});
      setStatusMessage(res.message);
      await fetchQueue({ silent: false });
    } catch (err) {
      const parsed = parseApiError(err, 'Could not mark token missed.');
      if (parsed.status === 409) {
        // Grace period not expired yet -> offer audited override dialog cleanly
        setPromptReason('');
        setPromptModal({
          type: 'miss_override',
          token,
          title: `Grace Period Override — ${token.token_number}`,
          subtitle: parsed.message,
          label: 'Audit reason for marking patient MISSED before grace expiry',
          placeholder: 'e.g. Patient informed reception counter they departed clinic',
        });
      } else {
        setActionError({ message: parsed.message });
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handlePromptSubmit = async (e) => {
    e.preventDefault();
    if (!promptModal) return;
    const reason = promptReason.trim();
    if (reason.length < 3) {
      setActionError({ message: 'Please enter a valid reason (at least 3 characters).' });
      return;
    }

    let ok = false;
    if (promptModal.type === 'emergency') {
      ok = await runAction(
        () => assignEmergencyPriority(promptModal.token.token_id, reason),
        `Emergency priority assigned to ${promptModal.token.token_number}.`
      );
    } else if (promptModal.type === 'cancel') {
      ok = await runAction(
        () => cancelQueueToken(promptModal.token.token_id, reason),
        `Token ${promptModal.token.token_number} cancelled.`
      );
    } else if (promptModal.type === 'miss_override') {
      ok = await runAction(
        () => markPatientMissed(promptModal.token.token_id, { reason, force_override: true }),
        `Token ${promptModal.token.token_number} marked MISSED.`
      );
    } else if (promptModal.type === 'pause') {
      ok = await runAction(
        () => pauseDepartmentQueue(selectedDepartmentId, reason),
        'Department queue paused.'
      );
    }

    if (ok) {
      setPromptModal(null);
      setPromptReason('');
    }
  };

  const handleDoctorStatusSave = async (e) => {
    e.preventDefault();
    if (!selectedDoctorId) return;
    const payload = {
      availability_status: doctorStatusForm.status,
      estimated_delay_minutes:
        doctorStatusForm.status === 'DELAYED' ? Number(doctorStatusForm.delayMinutes) || 15 : null,
      reason: doctorStatusForm.reason.trim() || null,
    };
    await runAction(
      () => updateDoctorAvailability(selectedDoctorId, payload),
      `Doctor availability updated to ${doctorStatusForm.status}.`
    );
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    await runAction(
      () =>
        updateOperationalSettings({
          clinic_id: selectedClinicId || null,
          department_id: selectedDepartmentId || null,
          grace_period_minutes: Number(opSettings.grace_period_minutes),
          approaching_threshold: Number(opSettings.approaching_threshold),
          default_consultation_minutes: Number(opSettings.default_consultation_minutes),
          simulate_whatsapp_failure: Boolean(opSettings.simulate_whatsapp_failure),
        }),
      'Operational queue settings updated cleanly.'
    );
  };

  const handleCreateStaff = async (e) => {
    e.preventDefault();
    const ok = await runAction(
      () =>
        createStaffUser({
          ...newStaffForm,
          clinic_id: selectedClinicId || null,
          department_id: selectedDepartmentId || null,
        }),
      `Staff account '${newStaffForm.username}' created cleanly.`
    );
    if (ok) {
      setNewStaffForm({ username: '', full_name: '', role: 'RECEPTIONIST', password: '' });
    }
  };

  const displayState = getStaffQueueDisplayState({ loading, fetchError, queueData });
  const { calledList, readyList } = extractCalledAndReadyLists(queueData);
  const hasActiveConsultation = Boolean(queueData?.current_consultation);
  const activeDoctor =
    queueData?.doctors?.find((d) => d.id === selectedDoctorId) || queueData?.doctors?.[0] || null;
  const doctorBlocked =
    activeDoctor &&
    (activeDoctor.availability_status === 'UNAVAILABLE' ||
      activeDoctor.availability_status === 'ON_BREAK');

  const queryLower = searchTerm.trim().toLowerCase();
  const filterBySearch = (list = []) => {
    if (!queryLower) return list;
    return list.filter(
      (item) =>
        item.token_number.toLowerCase().includes(queryLower) ||
        item.patient_name.toLowerCase().includes(queryLower)
    );
  };

  const filteredWaiting = filterBySearch(queueData?.waiting_patients || []);
  const filteredMissed = filterBySearch(queueData?.missed_patients || []);
  const filteredCancelled = filterBySearch(queueData?.cancelled_patients || []);

  const renderInlineActionError = () => {
    if (!actionError) return null;
    return (
      <div
        role="alert"
        className="p-3.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs flex items-start justify-between gap-2 shadow-xs"
      >
        <div className="flex items-start space-x-2">
          <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
          <span className="font-semibold leading-relaxed">{actionError.message}</span>
        </div>
        <button
          type="button"
          onClick={() => setActionError(null)}
          aria-label="Dismiss error"
          className="text-rose-500 hover:text-rose-800 p-0.5 rounded shrink-0"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  };

  return (
    <div className="py-8 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
      {/* Staff Console Header + Logged-in User Identity */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xs">
        <div className="flex items-center space-x-3.5">
          <div className="h-12 w-12 rounded-2xl bg-slate-900 text-white flex items-center justify-center shadow-xs shrink-0">
            <Stethoscope className="h-6 w-6 text-teal-400" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg sm:text-2xl font-black text-slate-900 tracking-tight">
                Hospital Clinical Queue Console
              </h1>
              {user && (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-teal-100 text-teal-900 border border-teal-300">
                  {user.full_name} &bull; {user.role}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Operating Date: <strong>{queueData?.token_date || 'Today'}</strong> &bull; Grace Window:{' '}
              <strong>{queueData?.grace_period_minutes ?? opSettings.grace_period_minutes} mins</strong>
            </p>
          </div>
        </div>

        {/* Selectors & Session Controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={selectedClinicId}
            onChange={(e) => setSelectedClinicId(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20"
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
            className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20"
          >
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.code})
              </option>
            ))}
          </select>

          <button
            onClick={() => {
              fetchQueue({ silent: false });
              loadAuxData();
            }}
            disabled={loading}
            className="px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 transition-colors flex items-center space-x-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>

          <button
            onClick={logout}
            className="px-3.5 py-2 rounded-xl text-xs font-bold bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 transition-colors flex items-center space-x-1.5"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      {/* Fetch Warning */}
      {fetchError && queueData && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs sm:text-sm flex items-center justify-between gap-3"
        >
          <div className="flex items-center space-x-2.5">
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0" />
            <span>
              Live refresh failed: {fetchError.message}. Showing last verified snapshot.
            </span>
          </div>
          <button
            type="button"
            onClick={() => fetchQueue({ silent: false })}
            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white border border-amber-300 hover:bg-amber-100 shrink-0"
          >
            Retry Sync
          </button>
        </div>
      )}

      {statusMessage && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm font-medium flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
            <span>{statusMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-xs text-emerald-700 hover:underline font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      {displayState === 'loading' && (
        <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center space-y-3 shadow-xs">
          <Loader2 className="h-9 w-9 text-teal-600 animate-spin mx-auto" />
          <p className="text-sm font-semibold text-slate-700">Loading active department queue...</p>
        </div>
      )}

      {displayState === 'error' && (
        <div
          role="alert"
          className="bg-white rounded-3xl border-2 border-rose-200 p-10 text-center space-y-4 shadow-xs"
        >
          <AlertCircle className="h-10 w-10 text-rose-500 mx-auto" />
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900">Unable to Load Department Queue</h2>
            <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto">
              {fetchError?.message || 'Queue data is temporarily unavailable.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => fetchQueue({ silent: false })}
            className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-teal-600 hover:bg-teal-700 inline-flex items-center space-x-2"
          >
            <RefreshCw className="h-4 w-4" />
            <span>Retry Queue Sync</span>
          </button>
        </div>
      )}

      {queueData && (
        <>
          {/* Department Pause Alert Banner */}
          {queueData.is_queue_paused && (
            <div className="p-4 rounded-2xl bg-amber-100 border-2 border-amber-300 text-amber-950 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center space-x-3">
                <PauseCircle className="h-6 w-6 text-amber-700 shrink-0" />
                <div>
                  <p className="text-sm font-black">Department Queue is Paused</p>
                  <p className="text-xs text-amber-900">{queueData.pause_reason}</p>
                </div>
              </div>
              {isClinical && (
                <button
                  type="button"
                  onClick={() =>
                    runAction(() => resumeDepartmentQueue(selectedDepartmentId), 'Queue resumed.')
                  }
                  disabled={actionLoading}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-teal-600 hover:bg-teal-700 flex items-center space-x-1.5"
                >
                  <PlayCircle className="h-4 w-4" />
                  <span>Resume Queue</span>
                </button>
              )}
            </div>
          )}

          {/* Queue Metrics Row */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 sm:gap-4">
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-1">
              <span className="text-xs font-semibold text-slate-500 block">Waiting</span>
              <span className="text-2xl sm:text-3xl font-black text-slate-900">
                {queueData.waiting_count ?? 0}
              </span>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-1">
              <span className="text-xs font-semibold text-slate-500 block">Called / Ready</span>
              <span className="text-2xl sm:text-3xl font-black text-amber-600">
                {(queueData.called_count ?? 0) + (queueData.ready_count ?? 0)}
              </span>
              <span className="text-[11px] text-slate-400 block">
                {queueData.called_count ?? 0} called &bull; {queueData.ready_count ?? 0} ready
              </span>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-1">
              <span className="text-xs font-semibold text-slate-500 block">In Consultation</span>
              <span className="text-2xl sm:text-3xl font-black text-emerald-600">
                {queueData.in_consultation_count ?? 0}
              </span>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-1">
              <span className="text-xs font-semibold text-slate-500 block">Completed</span>
              <span className="text-2xl sm:text-3xl font-black text-slate-700">
                {queueData.completed_count ?? 0}
              </span>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-1 col-span-2 md:col-span-1">
              <span className="text-xs font-semibold text-slate-500 block">Missed / Cancelled</span>
              <span className="text-2xl sm:text-3xl font-black text-rose-600">
                {(queueData.missed_count ?? 0) + (queueData.cancelled_count ?? 0)}
              </span>
              <span className="text-[11px] text-slate-400 block">
                {queueData.missed_count ?? 0} missed &bull; {queueData.cancelled_count ?? 0} cancelled
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* LEFT COLUMN: Desk Actions, Doctor Availability, Ongoing Consult, Ready & Called Desks */}
            <div className="lg:col-span-5 space-y-5">
              <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 space-y-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs uppercase tracking-wider font-bold text-slate-500 flex items-center space-x-2">
                    <Activity className="h-4 w-4 text-teal-600" />
                    <span>Desk Control Actions</span>
                  </h2>

                  {isClinical && !queueData.is_queue_paused && (
                    <button
                      type="button"
                      onClick={() => {
                        setPromptReason('');
                        setPromptModal({
                          type: 'pause',
                          title: 'Pause Department Queue',
                          subtitle: 'Calling next patients will be paused cleanly without losing waiting positions.',
                          label: 'Pause reason',
                          placeholder: 'e.g. Scheduled sanitization / emergency room cover',
                        });
                      }}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 flex items-center space-x-1"
                    >
                      <PauseCircle className="h-3.5 w-3.5" />
                      <span>Pause Queue</span>
                    </button>
                  )}
                </div>

                <button
                  onClick={() =>
                    runAction(
                      () => callNextPatient(selectedDepartmentId),
                      'Next eligible patient called cleanly.'
                    )
                  }
                  disabled={
                    actionLoading ||
                    (queueData.waiting_count ?? 0) === 0 ||
                    queueData.is_queue_paused
                  }
                  className="w-full py-3.5 px-5 rounded-2xl font-bold text-sm text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 disabled:cursor-not-allowed shadow-md shadow-teal-600/20 transition-all flex items-center justify-center space-x-2"
                >
                  {actionLoading ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <PhoneCall className="h-5 w-5" />
                  )}
                  <span>
                    {queueData.is_queue_paused
                      ? 'Queue Paused — Resume First'
                      : 'Call Next Eligible Patient'}
                  </span>
                </button>

                {renderInlineActionError()}

                {/* Active Consultation Card */}
                <div className="border-t border-slate-100 pt-4 space-y-4">
                  {queueData.current_consultation ? (
                    <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-emerald-800 uppercase tracking-wider">
                          Ongoing Consultation
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-200 text-emerald-900">
                          {queueData.current_consultation.token_number}
                        </span>
                      </div>
                      <div className="text-sm font-bold text-slate-900">
                        {queueData.current_consultation.patient_name}{' '}
                        <span className="text-xs font-mono font-normal text-slate-500">
                          ({queueData.current_consultation.patient_phone_masked})
                        </span>
                      </div>
                      {isClinical && (
                        <button
                          onClick={() =>
                            runAction(
                              () =>
                                completeConsultation(queueData.current_consultation.token_id),
                              `Consultation completed for ${queueData.current_consultation.token_number}.`
                            )
                          }
                          disabled={actionLoading}
                          className="w-full py-2.5 px-4 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white transition-colors flex items-center justify-center space-x-2"
                        >
                          <CheckCircle2 className="h-4 w-4 text-teal-400" />
                          <span>Complete Consultation</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-500 text-center">
                      Consultation room is idle. Ready for next checked-in patient.
                    </div>
                  )}

                  {/* Ready Desk (FIFO) */}
                  {readyList.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-teal-800 uppercase tracking-wider">
                          Checked-In &amp; Ready ({readyList.length})
                        </span>
                        {hasActiveConsultation && (
                          <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                            Complete ongoing consult first
                          </span>
                        )}
                      </div>

                      {readyList.map((readyToken, idx) => (
                        <div
                          key={readyToken.token_id}
                          className="p-4 rounded-2xl bg-teal-50 border border-teal-200 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-teal-800 flex items-center space-x-1.5">
                              <span>{idx === 0 ? 'Next Eligible' : `Ready #${idx + 1}`}</span>
                              {readyToken.priority_level > 0 && (
                                <span className="px-1.5 py-0.5 rounded text-[10px] bg-rose-600 text-white font-bold">
                                  EMERGENCY
                                </span>
                              )}
                            </span>
                            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-teal-200 text-teal-900">
                              {readyToken.token_number}
                            </span>
                          </div>
                          <div className="text-sm font-bold text-slate-900">
                            {readyToken.patient_name}{' '}
                            <span className="text-xs font-mono font-normal text-slate-500">
                              ({readyToken.patient_phone_masked})
                            </span>
                          </div>
                          {isClinical && (
                            <button
                              onClick={() =>
                                runAction(
                                  () => startConsultation(readyToken.token_id),
                                  `Consultation started for ${readyToken.token_number}.`
                                )
                              }
                              disabled={actionLoading || hasActiveConsultation || doctorBlocked}
                              className="w-full py-2.5 px-4 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:text-slate-600 text-white transition-colors flex items-center justify-center space-x-2"
                            >
                              <Play className="h-4 w-4" />
                              <span>
                                {doctorBlocked
                                  ? `Doctor ${activeDoctor.availability_status}`
                                  : hasActiveConsultation
                                  ? `Doctor Busy (${queueData.current_consultation.token_number})`
                                  : 'Start Consultation'}
                              </span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Called Patients Desk (All remain visible - Bug 1 Fix) */}
                  {calledList.length > 0 && (
                    <div className="space-y-2.5">
                      <span className="text-xs font-bold text-amber-800 uppercase tracking-wider block">
                        Called Patients Awaiting Arrival ({calledList.length})
                      </span>

                      {calledList.map((calledToken) => (
                        <div
                          key={calledToken.token_id}
                          className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-amber-900 flex items-center space-x-1.5">
                              <span>Called</span>
                              {calledToken.priority_level > 0 && (
                                <span className="px-1.5 py-0.5 rounded text-[10px] bg-rose-600 text-white font-bold">
                                  EMERGENCY
                                </span>
                              )}
                            </span>
                            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-200 text-amber-950">
                              {calledToken.token_number}
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <div className="text-sm font-bold text-slate-900">
                              {calledToken.patient_name}
                            </div>
                            {calledToken.called_at && (
                              <span className="text-[11px] text-amber-800 font-medium">
                                Called {formatHospitalTime(calledToken.called_at)}
                              </span>
                            )}
                          </div>

                          {calledToken.grace_expires_at && (
                            <p className="text-[11px] text-amber-900">
                              Grace deadline: {formatHospitalTime(calledToken.grace_expires_at)}
                            </p>
                          )}

                          <div className="grid grid-cols-2 gap-2">
                            <button
                              onClick={() =>
                                runAction(
                                  () => markPatientPresent(calledToken.token_id),
                                  `Patient ${calledToken.token_number} marked READY.`
                                )
                              }
                              disabled={actionLoading}
                              className="py-2 px-3 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white transition-colors flex items-center justify-center space-x-1.5"
                            >
                              <UserCheck className="h-3.5 w-3.5" />
                              <span>Mark Present</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleMarkMissedClick(calledToken)}
                              disabled={actionLoading}
                              className="py-2 px-3 rounded-xl text-xs font-bold bg-white hover:bg-rose-50 text-rose-700 border border-rose-300 transition-colors flex items-center justify-center space-x-1.5"
                            >
                              <UserX className="h-3.5 w-3.5" />
                              <span>Mark Missed</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Doctor Availability Status Control Panel (NURSE/ADMIN edit, RECEPTIONIST read-only) */}
              {activeDoctor && (
                <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 space-y-4 shadow-xs">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs uppercase tracking-wider font-bold text-slate-500">
                      Doctor Availability
                    </h3>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                        activeDoctor.availability_status === 'AVAILABLE'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : activeDoctor.availability_status === 'DELAYED'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-rose-50 text-rose-800 border-rose-200'
                      }`}
                    >
                      {activeDoctor.availability_status}
                    </span>
                  </div>

                  <p className="text-sm font-bold text-slate-900">{activeDoctor.name}</p>

                  {isClinical && (
                    <form onSubmit={handleDoctorStatusSave} className="space-y-3">
                      <div className="grid grid-cols-2 gap-2">
                        <select
                          value={doctorStatusForm.status}
                          onChange={(e) =>
                            setDoctorStatusForm((prev) => ({ ...prev, status: e.target.value }))
                          }
                          className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 bg-white"
                        >
                          <option value="AVAILABLE">AVAILABLE</option>
                          <option value="DELAYED">DELAYED</option>
                          <option value="ON_BREAK">ON_BREAK</option>
                          <option value="UNAVAILABLE">UNAVAILABLE</option>
                        </select>

                        {doctorStatusForm.status === 'DELAYED' && (
                          <input
                            type="number"
                            min={1}
                            max={240}
                            value={doctorStatusForm.delayMinutes}
                            onChange={(e) =>
                              setDoctorStatusForm((prev) => ({
                                ...prev,
                                delayMinutes: e.target.value,
                              }))
                            }
                            placeholder="Delay mins"
                            className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-800"
                          />
                        )}
                      </div>

                      <input
                        type="text"
                        placeholder="Optional status reason (visible to team & logs)"
                        value={doctorStatusForm.reason}
                        onChange={(e) =>
                          setDoctorStatusForm((prev) => ({ ...prev, reason: e.target.value }))
                        }
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs text-slate-800"
                      />

                      <button
                        type="submit"
                        disabled={actionLoading}
                        className="w-full py-2 px-4 rounded-xl text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 transition-colors"
                      >
                        Update Doctor Status
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>

            {/* RIGHT COLUMN: Multi-Tab Queue, Missed, Cancelled, Notifications & Admin Workspace */}
            <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
              {/* Tabs + Search */}
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 space-y-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setActiveTab('waiting')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                      activeTab === 'waiting'
                        ? 'bg-teal-600 text-white'
                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    Waiting ({queueData.waiting_patients?.length || 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('missed')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                      activeTab === 'missed'
                        ? 'bg-teal-600 text-white'
                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    Missed ({queueData.missed_patients?.length || 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('cancelled')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                      activeTab === 'cancelled'
                        ? 'bg-teal-600 text-white'
                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    Cancelled ({queueData.cancelled_patients?.length || 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('notifications')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                      activeTab === 'notifications'
                        ? 'bg-teal-600 text-white'
                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    Failed Alerts ({failedNotifications.length})
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('admin')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors flex items-center space-x-1 ${
                        activeTab === 'admin'
                          ? 'bg-slate-900 text-white'
                          : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <Shield className="h-3.5 w-3.5" />
                      <span>Admin &amp; Audit</span>
                    </button>
                  )}
                </div>

                {(activeTab === 'waiting' || activeTab === 'missed' || activeTab === 'cancelled') && (
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Filter by token number (e.g. GM-004) or patient name..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="w-full pl-8 pr-4 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                    />
                  </div>
                )}
              </div>

              {/* TAB 1: WAITING QUEUE */}
              {activeTab === 'waiting' && (
                <div>
                  {filteredWaiting.length > 0 ? (
                    <div className="divide-y divide-slate-100">
                      {filteredWaiting.map((item) => (
                        <div
                          key={item.token_id}
                          className={`p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50 transition-colors ${
                            item.priority_level > 0 ? 'bg-rose-50/40' : ''
                          }`}
                        >
                          <div className="flex items-start space-x-3.5">
                            <div
                              className={`h-11 w-11 rounded-xl flex items-center justify-center font-black text-sm shrink-0 ${
                                item.priority_level > 0
                                  ? 'bg-rose-600 text-white'
                                  : 'bg-teal-50 border border-teal-200 text-teal-800'
                              }`}
                            >
                              #{item.queue_position}
                            </div>
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-black text-slate-900 text-base">
                                  {item.token_number}
                                </span>
                                {item.priority_level > 0 && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                                    EMERGENCY PRIORITY
                                  </span>
                                )}
                                {item.reentered_at && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                                    LATE RE-ENTRY
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-700 font-medium mt-0.5">
                                {item.patient_name}{' '}
                                <span className="text-slate-400 font-mono">
                                  ({item.patient_phone_masked})
                                </span>
                              </div>
                              {item.priority_reason && (
                                <p className="text-[11px] text-rose-700 mt-0.5">
                                  Priority note: {item.priority_reason}
                                </p>
                              )}
                              <div className="text-[11px] text-slate-400 mt-0.5">
                                Est: ~{item.estimated_waiting_minutes} mins &bull; Reg:{' '}
                                {formatHospitalTime(item.registration_time)}
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setInspectWhatsappTokenId(item.token_id)}
                              className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 flex items-center space-x-1"
                              title="View Simulated WhatsApp Messages"
                            >
                              <MessageSquare className="h-3.5 w-3.5" />
                              <span>Alerts</span>
                            </button>

                            {isClinical &&
                              (item.priority_level > 0 ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    runAction(
                                      () => removeEmergencyPriority(item.token_id),
                                      `Emergency removed from ${item.token_number}.`
                                    )
                                  }
                                  disabled={actionLoading}
                                  className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300"
                                >
                                  Clear Priority
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPromptReason('');
                                    setPromptModal({
                                      type: 'emergency',
                                      token: item,
                                      title: `Assign Emergency Priority — ${item.token_number}`,
                                      subtitle:
                                        'Elevates waiting token ahead of routine queue without disrupting ongoing consultation.',
                                      label: 'Authorised staff urgency reason',
                                      placeholder: 'e.g. Triage nurse flagged acute breathing distress',
                                    });
                                  }}
                                  disabled={actionLoading}
                                  className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 flex items-center space-x-1"
                                >
                                  <Siren className="h-3.5 w-3.5" />
                                  <span>Emergency</span>
                                </button>
                              ))}

                            <button
                              type="button"
                              onClick={() => {
                                setPromptReason('');
                                setPromptModal({
                                  type: 'cancel',
                                  token: item,
                                  title: `Cancel Token — ${item.token_number}`,
                                  subtitle: 'Removes patient from active waiting queue while keeping full audit history.',
                                  label: 'Cancellation reason',
                                  placeholder: 'e.g. Patient withdrew before consultation',
                                });
                              }}
                              disabled={actionLoading}
                              className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white hover:bg-rose-50 text-slate-600 hover:text-rose-700 border border-slate-200 flex items-center space-x-1"
                            >
                              <Ban className="h-3.5 w-3.5" />
                              <span>Cancel</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-12 text-center space-y-2">
                      <CheckCircle2 className="h-9 w-9 text-slate-300 mx-auto" />
                      <h3 className="text-sm font-bold text-slate-700">
                        Waiting Queue is Currently Empty
                      </h3>
                      <p className="text-xs text-slate-400 max-w-sm mx-auto">
                        Registered patients awaiting consultation appear here automatically.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: MISSED PATIENTS & LATE RE-ENTRY */}
              {activeTab === 'missed' && (
                <div>
                  {filteredMissed.length > 0 ? (
                    <div className="divide-y divide-slate-100">
                      {filteredMissed.map((item) => (
                        <div
                          key={item.token_id}
                          className="p-4 sm:px-6 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div>
                            <div className="flex items-center space-x-2">
                              <span className="font-black text-slate-900">{item.token_number}</span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                                MISSED
                              </span>
                            </div>
                            <p className="text-xs text-slate-700 font-medium mt-0.5">
                              {item.patient_name} &bull; Missed at:{' '}
                              {formatHospitalTime(item.missed_at)}
                            </p>
                          </div>
                          <div className="flex items-center space-x-2">
                            <button
                              type="button"
                              onClick={() =>
                                runAction(
                                  () =>
                                    reenterMissedToken(item.token_id, {
                                      reason: 'Late arrival checked in at reception',
                                    }),
                                  `Token ${item.token_number} re-entered into queue.`
                                )
                              }
                              disabled={actionLoading}
                              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white flex items-center space-x-1.5"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>Late Re-Entry</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPromptReason('');
                                setPromptModal({
                                  type: 'cancel',
                                  token: item,
                                  title: `Cancel Missed Token — ${item.token_number}`,
                                  subtitle: 'Permanently closes missed token.',
                                  label: 'Cancellation reason',
                                  placeholder: 'e.g. Patient did not return today',
                                });
                              }}
                              disabled={actionLoading}
                              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-rose-50"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-12 text-center text-xs text-slate-400">
                      No missed turns recorded for today.
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: CANCELLED */}
              {activeTab === 'cancelled' && (
                <div>
                  {filteredCancelled.length > 0 ? (
                    <div className="divide-y divide-slate-100">
                      {filteredCancelled.map((item) => (
                        <div key={item.token_id} className="p-4 sm:px-6 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-black text-slate-900">{item.token_number}</span>
                            <span className="text-[11px] text-slate-400">
                              {formatHospitalTime(item.cancelled_at)}
                            </span>
                          </div>
                          <p className="text-xs text-slate-700 font-medium">{item.patient_name}</p>
                          {item.cancellation_reason && (
                            <p className="text-[11px] text-slate-500">
                              Reason: {item.cancellation_reason}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-12 text-center text-xs text-slate-400">
                      No cancelled tokens recorded today.
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: FAILED NOTIFICATIONS */}
              {activeTab === 'notifications' && (
                <div className="divide-y divide-slate-100">
                  {failedNotifications.length > 0 ? (
                    failedNotifications.map((nf) => (
                      <div
                        key={nf.id}
                        className="p-4 sm:px-6 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="space-y-1 max-w-md">
                          <div className="flex items-center space-x-2">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                              FAILED ({nf.retry_count}/{nf.max_retries})
                            </span>
                            <span className="text-xs font-bold text-slate-800">
                              {nf.message_type}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600">{nf.error_message}</p>
                        </div>
                        {isClinical && (
                          <button
                            type="button"
                            onClick={() =>
                              runAction(
                                () => retryFailedNotification(nf.id, true),
                                'Notification retry executed cleanly.'
                              )
                            }
                            disabled={actionLoading}
                            className="px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-slate-900 hover:bg-slate-800"
                          >
                            Retry Delivery
                          </button>
                        )}
                      </div>
                    ))
                  ) : (
                    <div className="p-12 text-center text-xs text-slate-400">
                      Zero failed notification deliveries pending retry.
                    </div>
                  )}
                </div>
              )}

              {/* TAB 5: ADMIN SETTINGS, STAFF ACCOUNTS & AUDIT LOGS */}
              {activeTab === 'admin' && isAdmin && (
                <div className="p-5 sm:p-6 space-y-8">
                  {/* Operational Settings */}
                  <form onSubmit={handleSaveSettings} className="space-y-4 border-b border-slate-100 pb-6">
                    <h3 className="text-xs uppercase tracking-wider font-bold text-slate-500 flex items-center space-x-2">
                      <Settings className="h-4 w-4 text-teal-600" />
                      <span>Queue Operational Settings</span>
                    </h3>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Grace Period (Minutes)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={60}
                          value={opSettings.grace_period_minutes}
                          onChange={(e) =>
                            setOpSettings((p) => ({ ...p, grace_period_minutes: e.target.value }))
                          }
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Approaching Threshold
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={15}
                          value={opSettings.approaching_threshold}
                          onChange={(e) =>
                            setOpSettings((p) => ({ ...p, approaching_threshold: e.target.value }))
                          }
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Default Consult (Minutes)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={120}
                          value={opSettings.default_consultation_minutes}
                          onChange={(e) =>
                            setOpSettings((p) => ({
                              ...p,
                              default_consultation_minutes: e.target.value,
                            }))
                          }
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
                        />
                      </div>
                    </div>

                    <label className="flex items-center space-x-2 text-xs text-slate-700 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(opSettings.simulate_whatsapp_failure)}
                        onChange={(e) =>
                          setOpSettings((p) => ({
                            ...p,
                            simulate_whatsapp_failure: e.target.checked,
                          }))
                        }
                        className="rounded border-slate-300 text-teal-600"
                      />
                      <span>
                        Simulate WhatsApp gateway failure (QA test toggle — keeps registrations active)
                      </span>
                    </label>

                    <button
                      type="submit"
                      disabled={actionLoading}
                      className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-teal-600 hover:bg-teal-700"
                    >
                      Save Operational Settings
                    </button>
                  </form>

                  {/* Staff Account Provisioning */}
                  <div className="space-y-4 border-b border-slate-100 pb-6">
                    <h3 className="text-xs uppercase tracking-wider font-bold text-slate-500 flex items-center space-x-2">
                      <UserPlus className="h-4 w-4 text-teal-600" />
                      <span>Staff User Accounts ({staffUsersList.length})</span>
                    </h3>

                    <form onSubmit={handleCreateStaff} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <input
                        type="text"
                        required
                        placeholder="Username"
                        value={newStaffForm.username}
                        onChange={(e) =>
                          setNewStaffForm((p) => ({ ...p, username: e.target.value }))
                        }
                        className="px-3 py-2 rounded-xl border border-slate-300 text-xs"
                      />
                      <input
                        type="text"
                        required
                        placeholder="Full name"
                        value={newStaffForm.full_name}
                        onChange={(e) =>
                          setNewStaffForm((p) => ({ ...p, full_name: e.target.value }))
                        }
                        className="px-3 py-2 rounded-xl border border-slate-300 text-xs"
                      />
                      <select
                        value={newStaffForm.role}
                        onChange={(e) =>
                          setNewStaffForm((p) => ({ ...p, role: e.target.value }))
                        }
                        className="px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white"
                      >
                        <option value="RECEPTIONIST">RECEPTIONIST</option>
                        <option value="NURSE">NURSE</option>
                        <option value="ADMIN">ADMIN</option>
                      </select>
                      <input
                        type="password"
                        required
                        minLength={8}
                        placeholder="Password (min 8 chars)"
                        value={newStaffForm.password}
                        onChange={(e) =>
                          setNewStaffForm((p) => ({ ...p, password: e.target.value }))
                        }
                        className="px-3 py-2 rounded-xl border border-slate-300 text-xs"
                      />
                      <button
                        type="submit"
                        disabled={actionLoading}
                        className="sm:col-span-4 py-2 px-4 rounded-xl text-xs font-bold text-white bg-slate-900 hover:bg-slate-800"
                      >
                        Create Staff User
                      </button>
                    </form>

                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
                      {staffUsersList.map((su) => (
                        <div key={su.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                          <div>
                            <span className="font-bold text-slate-900">{su.full_name}</span>{' '}
                            <span className="text-slate-400 font-mono">(@{su.username})</span>
                            <span className="ml-2 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700">
                              {su.role}
                            </span>
                          </div>
                          {su.id !== user?.id && (
                            <button
                              type="button"
                              onClick={() =>
                                runAction(
                                  () => updateStaffUser(su.id, { is_active: !su.is_active }),
                                  `Updated ${su.username} status.`
                                )
                              }
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                                su.is_active
                                  ? 'border-rose-200 text-rose-700 hover:bg-rose-50'
                                  : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                              }`}
                            >
                              {su.is_active ? 'Deactivate' : 'Activate'}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Audit Trail */}
                  <div className="space-y-3">
                    <h3 className="text-xs uppercase tracking-wider font-bold text-slate-500 flex items-center space-x-2">
                      <FileText className="h-4 w-4 text-teal-600" />
                      <span>Recent Security &amp; Queue Audit Trail</span>
                    </h3>
                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-2xl">
                      {auditLogs.map((log) => (
                        <div key={log.id} className="px-4 py-2.5 text-xs space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-800">{log.action}</span>
                            <span className="text-[11px] text-slate-400">
                              {formatHospitalDateTime(log.created_at)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600">
                            By <strong>{log.actor_username || 'SYSTEM'}</strong> ({log.actor_role})
                            {log.reason ? ` • Reason: ${log.reason}` : ''}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Action Reason Modal (Emergency Priority / Cancellation / Grace Override / Queue Pause) */}
      {promptModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-black text-slate-900">{promptModal.title}</h2>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">{promptModal.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setPromptModal(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handlePromptSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {promptModal.label}
                </label>
                <textarea
                  rows={3}
                  required
                  placeholder={promptModal.placeholder}
                  value={promptReason}
                  onChange={(e) => setPromptReason(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPromptModal(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50"
                >
                  {actionLoading ? 'Submitting...' : 'Confirm Action'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Synthetic Token Mock WhatsApp Inspector Drawer / Modal */}
      {inspectWhatsappTokenId && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-xl w-full space-y-3">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setInspectWhatsappTokenId(null)}
                className="px-3 py-1.5 rounded-xl bg-white text-slate-800 text-xs font-bold shadow-md flex items-center space-x-1"
              >
                <X className="h-4 w-4" />
                <span>Close Inspector</span>
              </button>
            </div>
            <WhatsAppFeedPanel tokenId={inspectWhatsappTokenId} />
          </div>
        </div>
      )}
    </div>
  );
};

export default StaffDashboardPage;
