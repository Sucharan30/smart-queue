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
  getStaffNotifications,
  getFailedNotifications,
  retryFailedNotification,
  processNotificationOutbox,
  getAuditLogs,
  getStaffUsers,
  createStaffUser,
  updateStaffUser,
  parseApiError,
} from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';
import { formatHospitalTime, formatHospitalDateTime } from '../utils/datetime';
import {
  NOTIFICATION_STATUS_META,
  extractCalledAndReadyLists,
  getLatestNotificationTimestamp,
  getStaffQueueDisplayState,
  isNotificationRetryEligible,
} from '../utils/queueDisplay';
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
  Bell,
} from 'lucide-react';

const StaffDashboardPage = () => {
  const { user, logout } = useAuth();
  const { dict, format, language } = useI18n();
  const sd = dict.staffDashboard || {};
  const tr = dict.tracker || {};
  const wa = dict.whatsapp || {};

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

  // Sticky action error stays visible across background 15s polling
  const [actionError, setActionError] = useState(null);
  const [fetchError, setFetchError] = useState(null);
  const [statusMessage, setStatusMessage] = useState(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState(null);

  // Tabs & Search
  const [activeTab, setActiveTab] = useState('waiting'); // waiting | missed | cancelled | notifications | admin
  const [searchTerm, setSearchTerm] = useState('');

  // Audit filter controls (N14)
  const [auditFilterAction, setAuditFilterAction] = useState('');
  const [auditFilterEntity, setAuditFilterEntity] = useState('');

  // Modal prompt state (emergency | cancel | miss_override | pause | late_reenter)
  const [promptModal, setPromptModal] = useState(null);
  const [promptReason, setPromptReason] = useState('');

  // Doctor availability controls
  const [doctorStatusForm, setDoctorStatusForm] = useState({
    status: 'AVAILABLE',
    delayMinutes: 15,
    reason: '',
  });
  const [selectedDoctorId, setSelectedDoctorId] = useState('');

  // Notifications & Admin data
  const [failedNotifications, setFailedNotifications] = useState([]);
  const [allNotifications, setAllNotifications] = useState([]);
  const [notifFilterStatus, setNotifFilterStatus] = useState('ALL');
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

  // Synthetic WhatsApp preview modal
  const [inspectWhatsappTokenId, setInspectWhatsappTokenId] = useState(null);

  // Client-side 1s tick for live grace-window countdown when called patients exist (N7)
  const [nowMs, setNowMs] = useState(() => Date.now());

  const pollingLockRef = useRef(false);
  const requestSeqRef = useRef(0);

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
      const seq = ++requestSeqRef.current;
      if (!silent) {
        setLoading(true);
      }
      try {
        const data = await getDepartmentQueue(selectedDepartmentId);
        if (seq !== requestSeqRef.current) return;

        setQueueData(data);
        setFetchError(null);
        setLastRefreshedAt(new Date().toISOString());

        if (data.doctors?.length > 0) {
          const matchingDoc =
            data.doctors.find((d) => d.id === selectedDoctorId) || data.doctors[0];
          if (!selectedDoctorId) {
            setSelectedDoctorId(matchingDoc.id);
          }
          setDoctorStatusForm({
            status: matchingDoc.availability_status || 'AVAILABLE',
            delayMinutes: matchingDoc.estimated_delay_minutes || 15,
            reason: matchingDoc.availability_reason || '',
          });
        }
      } catch (err) {
        if (seq === requestSeqRef.current) {
          setFetchError(parseApiError(err, 'Unable to load queue data.'));
        }
      } finally {
        pollingLockRef.current = false;
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [selectedDepartmentId, selectedDoctorId]
  );

  // N2: Load settings & notifications cleanly; fetch admin audit/users only when Admin tab is opened or explicitly synced
  const loadAuxData = useCallback(
    async ({ includeAdmin = false } = {}) => {
      if (!selectedDepartmentId) return;
      try {
        const [settingsRes, failedRes, allNotifsRes] = await Promise.all([
          getOperationalSettings({ department_id: selectedDepartmentId }),
          getFailedNotifications(),
          getStaffNotifications({
            status_filter: notifFilterStatus,
            department_id: selectedDepartmentId,
            limit: 50,
          }),
        ]);
        setOpSettings(settingsRes);
        setFailedNotifications(failedRes);
        setAllNotifications(allNotifsRes);

        if (isAdmin && (includeAdmin || activeTab === 'admin')) {
          const auditParams = { page: 1, page_size: 30 };
          if (auditFilterAction) auditParams.action = auditFilterAction;
          if (auditFilterEntity) auditParams.entity_type = auditFilterEntity;

          const [auditRes, usersRes] = await Promise.all([
            getAuditLogs(auditParams),
            getStaffUsers(),
          ]);
          setAuditLogs(auditRes.items || []);
          setStaffUsersList(usersRes || []);
        }
      } catch {
        // Auxiliary panels fail gracefully without blocking active queue desk
      }
    },
    [selectedDepartmentId, isAdmin, activeTab, auditFilterAction, auditFilterEntity, notifFilterStatus]
  );

  useEffect(() => {
    if (!selectedDepartmentId) return undefined;
    fetchQueue({ silent: false });
    loadAuxData({ includeAdmin: activeTab === 'admin' });
    const interval = setInterval(() => fetchQueue({ silent: true }), 15000);
    return () => clearInterval(interval);
  }, [selectedDepartmentId, fetchQueue, loadAuxData, activeTab]);

  // Live 1s countdown ticker when patients are called
  const { calledList, readyList } = extractCalledAndReadyLists(queueData);
  useEffect(() => {
    if (calledList.length === 0) return undefined;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [calledList.length]);

  const runAction = async (actionFn, successFallback) => {
    setActionLoading(true);
    setActionError(null);
    setStatusMessage(null);
    try {
      const res = await actionFn();
      setStatusMessage(res?.message || successFallback);
      await fetchQueue({ silent: false });
      await loadAuxData({ includeAdmin: activeTab === 'admin' });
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
      await loadAuxData({ includeAdmin: activeTab === 'admin' });
    } catch (err) {
      const parsed = parseApiError(err, 'Could not mark token missed.');
      if (parsed.status === 409) {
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

  const openLateReentryDialog = (item) => {
    setPromptReason('Late arrival checked in at reception');
    setPromptModal({
      type: 'late_reenter',
      token: item,
      title: sd.dialogs?.lateReentryTitle || 'Confirm Late Arrival Re-Entry',
      subtitle: format(
        sd.dialogs?.lateReentryBody ||
          'Token {token} ({name}) will retain its original token identity and be placed at the back of today’s active regular waiting queue.',
        { token: item.token_number, name: item.patient_name }
      ),
      label: sd.dialogs?.reasonPlaceholder || 'Note / Reason',
      placeholder: 'e.g. Late arrival checked in at reception',
    });
  };

  const handlePromptSubmit = async (e) => {
    e.preventDefault();
    if (!promptModal) return;
    const reason = promptReason.trim();

    if (promptModal.type !== 'late_reenter' && reason.length < 3) {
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
    } else if (promptModal.type === 'late_reenter') {
      ok = await runAction(
        () =>
          reenterMissedToken(promptModal.token.token_id, {
            reason: reason || 'Late arrival checked in at reception',
          }),
        `Token ${promptModal.token.token_number} re-entered into active queue.`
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

  const selectedClinicObj = clinics.find((c) => c.id === selectedClinicId);
  const clinicTz = selectedClinicObj?.timezone || 'Asia/Kolkata';

  const displayState = getStaffQueueDisplayState({ loading, fetchError, queueData });
  const hasActiveConsultation = Boolean(queueData?.current_consultation);
  const activeDoctor =
    queueData?.doctors?.find((d) => d.id === selectedDoctorId) || queueData?.doctors?.[0] || null;
  const doctorBlocked =
    (queueData && queueData.is_any_doctor_available === false) ||
    (activeDoctor &&
      (activeDoctor.availability_status === 'UNAVAILABLE' ||
        activeDoctor.availability_status === 'ON_BREAK'));

  // Compute live grace status across called tokens (N7)
  const getGraceStatus = (tok) => {
    if (!tok?.grace_expires_at) {
      return { expired: Boolean(tok?.is_grace_expired), remainingSec: null, overdueSec: tok?.grace_overdue_seconds || 0 };
    }
    const diffSec = Math.floor((new Date(tok.grace_expires_at).getTime() - nowMs) / 1000);
    if (diffSec <= 0) {
      return { expired: true, remainingSec: 0, overdueSec: Math.abs(diffSec) };
    }
    return { expired: false, remainingSec: diffSec, overdueSec: 0 };
  };

  const expiredCalledTokens = calledList.filter((t) => getGraceStatus(t).expired);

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
        className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-200 text-xs flex items-start justify-between gap-2"
      >
        <div className="flex items-start space-x-2">
          <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <span className="font-semibold leading-relaxed">{actionError.message}</span>
        </div>
        <button
          type="button"
          onClick={() => setActionError(null)}
          aria-label="Dismiss error"
          className="text-rose-500 hover:text-rose-800 dark:hover:text-rose-200 p-0.5 rounded shrink-0"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  };

  return (
    <div className="py-5 sm:py-7 max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 space-y-4 sm:space-y-5">
      {/* Compact Header Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center space-x-3 min-w-0">
          <div className="h-10 w-10 rounded-lg bg-slate-900 dark:bg-slate-800 text-white flex items-center justify-center shrink-0">
            <Stethoscope className="h-5 w-5 text-teal-400" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight truncate">
                {sd.title || 'Outpatient Operations Console'}
              </h1>
              {user && (
                <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-teal-50 dark:bg-teal-950/70 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800">
                  {user.full_name} &bull; {user.role}
                </span>
              )}
            </div>
            <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {queueData?.token_date || 'Today'} &bull;{' '}
              {lastRefreshedAt
                ? format(sd.lastSynced || 'Synced {time}', {
                    time: formatHospitalTime(lastRefreshedAt, clinicTz, language),
                  })
                : ''}
            </p>
          </div>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedClinicId}
            onChange={(e) => setSelectedClinicId(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-800 focus:outline-none"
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
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-800 focus:outline-none"
          >
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.code})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              fetchQueue({ silent: false });
              loadAuxData({ includeAdmin: activeTab === 'admin' });
            }}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition-colors flex items-center space-x-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{sd.refreshNow || 'Sync'}</span>
          </button>

          {isAdmin && (
            <Link
              to="/status"
              className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              {sd.systemStatusLink || 'Diagnostics'}
            </Link>
          )}

          <button
            type="button"
            onClick={logout}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-900 hover:bg-rose-50 dark:hover:bg-rose-950/60 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800 transition-colors flex items-center space-x-1"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>{sd.signOut || 'Sign Out'}</span>
          </button>
        </div>
      </div>

      {/* N11: MOBILE-FIRST TOP PRIMARY OPERATIONS BAR (Always Above The Fold at 375px!) */}
      {queueData && (
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
            <button
              type="button"
              onClick={() =>
                runAction(
                  () => callNextPatient(selectedDepartmentId),
                  'Next eligible patient called cleanly.'
                )
              }
              disabled={
                actionLoading ||
                (queueData.waiting_count ?? 0) === 0 ||
                queueData.is_queue_paused ||
                doctorBlocked
              }
              className="w-full sm:w-auto px-5 py-3 rounded-lg font-semibold text-sm text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:bg-slate-300 dark:disabled:bg-slate-700 disabled:text-slate-600 dark:disabled:text-slate-400 disabled:cursor-not-allowed transition-colors flex items-center justify-center space-x-2 shrink-0"
            >
              {actionLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <PhoneCall className="h-4 w-4" />
              )}
              <span>
                {actionLoading
                  ? sd.actions?.callingNext || 'Calling Next...'
                  : doctorBlocked
                  ? sd.actions?.callBlockedDoctorUnavailable || 'Blocked: Doctor Unavailable'
                  : queueData.is_queue_paused
                  ? sd.actions?.callBlockedPaused || 'Queue Paused'
                  : sd.actions?.callNext || 'Call Next Patient'}
              </span>
            </button>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold">
                {sd.kpis?.waiting || 'Waiting'}: {queueData.waiting_count ?? 0}
              </span>
              {activeDoctor && (
                <span
                  className={`px-2.5 py-1.5 rounded-lg font-semibold border ${
                    activeDoctor.availability_status === 'AVAILABLE'
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800'
                      : activeDoctor.availability_status === 'DELAYED'
                      ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800'
                      : 'bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800'
                  }`}
                >
                  {activeDoctor.name}: {activeDoctor.availability_status}
                </span>
              )}
            </div>
          </div>

          {isClinical && (
            <div className="flex items-center gap-2">
              {queueData.is_queue_paused ? (
                <button
                  type="button"
                  onClick={() =>
                    runAction(() => resumeDepartmentQueue(selectedDepartmentId), 'Queue resumed.')
                  }
                  disabled={actionLoading}
                  className="w-full sm:w-auto px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 flex items-center justify-center space-x-1.5"
                >
                  <PlayCircle className="h-4 w-4" />
                  <span>{sd.actions?.resumeQueue || 'Resume Queue'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setPromptReason('');
                    setPromptModal({
                      type: 'pause',
                      title: sd.dialogs?.pauseTitle || 'Pause Department Queue',
                      subtitle: sd.dialogs?.pauseBody || 'Specify why new calls are paused.',
                      label: sd.dialogs?.reasonPlaceholder || 'Pause reason',
                      placeholder: 'e.g. Scheduled sanitization',
                    });
                  }}
                  className="w-full sm:w-auto px-3.5 py-2 rounded-lg text-xs font-semibold text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-100 dark:hover:bg-amber-900/60 border border-amber-200 dark:border-amber-800 flex items-center justify-center space-x-1.5"
                >
                  <PauseCircle className="h-4 w-4" />
                  <span>{sd.actions?.pauseQueue || 'Pause Queue'}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Alerts & Sticky Action Feedback */}
      {renderInlineActionError()}

      {fetchError && queueData && (
        <div
          role="alert"
          className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs flex items-center justify-between gap-3"
        >
          <div className="flex items-center space-x-2">
            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>{fetchError.message}</span>
          </div>
          <button
            type="button"
            onClick={() => fetchQueue({ silent: false })}
            className="px-3 py-1 rounded text-xs font-semibold bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700"
          >
            {sd.refreshNow || 'Retry'}
          </button>
        </div>
      )}

      {statusMessage && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 text-xs font-medium flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{statusMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-xs text-emerald-700 dark:text-emerald-300 hover:underline font-semibold"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* N1 & N7 Operational Warning Banners */}
      {doctorBlocked && (
        <div
          role="status"
          className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-200 text-xs flex items-start space-x-2.5"
        >
          <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <span className="font-semibold">
            {sd.banners?.doctorUnavailableWarn ||
              'Doctor is currently unavailable or on break. Calling new patients and starting consultations are paused.'}
          </span>
        </div>
      )}

      {expiredCalledTokens.length > 0 && (
        <div
          role="alert"
          className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100 text-xs flex items-start space-x-2.5"
        >
          <Bell className="h-4 w-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">
              {format(sd.banners?.graceExpiredTitle || 'Grace Period Expired ({count})', {
                count: expiredCalledTokens.length,
              })}
              {': '}
              {expiredCalledTokens.map((t) => t.token_number).join(', ')}
            </p>
            <p className="text-[11px] text-amber-900 dark:text-amber-200 mt-0.5">
              {sd.banners?.graceExpiredDesc ||
                'Called patients listed below have exceeded the grace window and may be marked missed.'}
            </p>
          </div>
        </div>
      )}

      {displayState === 'loading' && (
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-12 text-center space-y-3">
          <Loader2 className="h-8 w-8 text-teal-600 dark:text-teal-400 animate-spin mx-auto" />
          <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">Loading active department queue...</p>
        </div>
      )}

      {displayState === 'error' && (
        <div
          role="alert"
          className="bg-white dark:bg-slate-900 rounded-xl border border-rose-200 dark:border-rose-800 p-10 text-center space-y-4"
        >
          <AlertCircle className="h-9 w-9 text-rose-500 mx-auto" />
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Unable to Load Department Queue</h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
              {fetchError?.message || 'Queue data is temporarily unavailable.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => fetchQueue({ silent: false })}
            className="px-5 py-2.5 rounded-lg text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 inline-flex items-center space-x-2"
          >
            <RefreshCw className="h-4 w-4" />
            <span>{sd.refreshNow || 'Retry Queue Sync'}</span>
          </button>
        </div>
      )}

      {queueData && (
        <>
          {/* Queue KPI Summary Cards */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-0.5">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 block">
                {sd.kpis?.waiting || 'Waiting'}
              </span>
              <span className="text-2xl font-bold text-slate-900 dark:text-white">
                {queueData.waiting_count ?? 0}
              </span>
            </div>

            <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-0.5">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 block">
                {sd.kpis?.calledReady || 'Called / Ready'}
              </span>
              <span className="text-2xl font-bold text-amber-600 dark:text-amber-400">
                {(queueData.called_count ?? 0) + (queueData.ready_count ?? 0)}
              </span>
              <span className="text-[11px] text-slate-400 block">
                {queueData.called_count ?? 0} called &bull; {queueData.ready_count ?? 0} ready
              </span>
            </div>

            <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-0.5">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 block">
                {sd.kpis?.inConsultation || 'In Consult'}
              </span>
              <span className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                {queueData.in_consultation_count ?? 0}
              </span>
            </div>

            <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-0.5">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 block">
                {sd.kpis?.completed || 'Completed'}
              </span>
              <span className="text-2xl font-bold text-slate-700 dark:text-slate-200">
                {queueData.completed_count ?? 0}
              </span>
            </div>

            <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-0.5 col-span-2 md:col-span-1">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 block">
                {sd.kpis?.missedCancelled || 'Missed / Cancelled'}
              </span>
              <span className="text-2xl font-bold text-rose-600 dark:text-rose-400">
                {(queueData.missed_count ?? 0) + (queueData.cancelled_count ?? 0)}
              </span>
              <span className="text-[11px] text-slate-400 block">
                {queueData.missed_count ?? 0} missed &bull; {queueData.cancelled_count ?? 0} cancelled
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* LEFT COLUMN: Active Consultation, Ready Desk, Called Patients, Doctor Availability */}
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
                <h2 className="text-xs uppercase tracking-wider font-bold text-slate-500 dark:text-slate-400 flex items-center space-x-2">
                  <Activity className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                  <span>{sd.banners?.ongoingConsultLabel || 'Active Desk Flow'}</span>
                </h2>

                {queueData.current_consultation ? (
                  <div className="p-4 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300 uppercase tracking-wider">
                        {sd.banners?.ongoingConsultLabel || 'Ongoing Consultation'}
                      </span>
                      <span className="px-2.5 py-0.5 rounded text-xs font-bold bg-emerald-200 dark:bg-emerald-900 text-emerald-900 dark:text-emerald-100 font-mono">
                        {queueData.current_consultation.token_number}
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {queueData.current_consultation.patient_name}{' '}
                      <span className="text-xs font-mono font-normal text-slate-500 dark:text-slate-400">
                        ({queueData.current_consultation.patient_phone_masked})
                      </span>
                    </div>
                    {isClinical && (
                      <button
                        type="button"
                        onClick={() =>
                          runAction(
                            () =>
                              completeConsultation(queueData.current_consultation.token_id),
                            `Consultation completed for ${queueData.current_consultation.token_number}.`
                          )
                        }
                        disabled={actionLoading}
                        className="w-full py-2.5 px-4 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 text-white transition-colors flex items-center justify-center space-x-2"
                      >
                        <CheckCircle2 className="h-4 w-4 text-teal-400 dark:text-white" />
                        <span>{sd.actions?.completeConsult || 'Complete Consult'}</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400 text-center">
                    {sd.banners?.noActiveConsult || 'Consultation room is idle.'}
                  </div>
                )}

                {/* Ready Desk */}
                {readyList.length > 0 && (
                  <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-teal-800 dark:text-teal-300 uppercase tracking-wider">
                        {sd.banners?.readySectionTitle || 'Checked In & Ready'} ({readyList.length})
                      </span>
                    </div>

                    {readyList.map((readyToken, idx) => (
                      <div
                        key={readyToken.token_id}
                        className="p-3.5 rounded-lg bg-teal-50/70 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-teal-800 dark:text-teal-300 flex items-center space-x-1.5">
                            <span>{idx === 0 ? 'Next Eligible' : `Ready #${idx + 1}`}</span>
                            {readyToken.priority_level > 0 && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] bg-rose-600 text-white font-bold">
                                EMERGENCY
                              </span>
                            )}
                          </span>
                          <span className="px-2 py-0.5 rounded text-xs font-bold bg-teal-200 dark:bg-teal-900 text-teal-900 dark:text-teal-100 font-mono">
                            {readyToken.token_number}
                          </span>
                        </div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {readyToken.patient_name}{' '}
                          <span className="text-xs font-mono font-normal text-slate-500 dark:text-slate-400">
                            ({readyToken.patient_phone_masked})
                          </span>
                        </div>
                        {isClinical && (
                          <button
                            type="button"
                            onClick={() =>
                              runAction(
                                () => startConsultation(readyToken.token_id),
                                `Consultation started for ${readyToken.token_number}.`
                              )
                            }
                            disabled={actionLoading || hasActiveConsultation || doctorBlocked}
                            className="w-full py-2 px-3 rounded-lg text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 dark:disabled:bg-slate-700 disabled:text-slate-600 dark:disabled:text-slate-400 text-white transition-colors flex items-center justify-center space-x-1.5"
                          >
                            <Play className="h-3.5 w-3.5" />
                            <span>
                              {doctorBlocked
                                ? sd.actions?.callBlockedDoctorUnavailable || 'Doctor Unavailable'
                                : hasActiveConsultation
                                ? `Busy (${queueData.current_consultation.token_number})`
                                : sd.actions?.startConsult || 'Start Consult'}
                            </span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Called Patients Desk with live Grace-Expiry indicators (N7) */}
                {calledList.length > 0 && (
                  <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-xs font-bold text-amber-800 dark:text-amber-300 uppercase tracking-wider block">
                      {sd.banners?.calledSectionTitle || 'Called Patients'} ({calledList.length})
                    </span>

                    {calledList.map((calledToken) => {
                      const grace = getGraceStatus(calledToken);
                      return (
                        <div
                          key={calledToken.token_id}
                          className={`p-3.5 rounded-lg border space-y-2 ${
                            grace.expired
                              ? 'bg-rose-50/70 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800'
                              : 'bg-amber-50/70 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {grace.expired ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-600 text-white">
                                  {format(sd.banners?.overdueBy || 'Overdue by {sec}s', {
                                    sec: grace.overdueSec,
                                  })}
                                </span>
                              ) : grace.remainingSec !== null ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-200/80 dark:bg-amber-900/70 text-amber-900 dark:text-amber-200">
                                  {format(sd.banners?.remainingGrace || '{sec}s left in grace', {
                                    sec: grace.remainingSec,
                                  })}
                                </span>
                              ) : null}
                              {calledToken.priority_level > 0 && (
                                <span className="px-1.5 py-0.5 rounded text-[10px] bg-rose-600 text-white font-bold">
                                  EMERGENCY
                                </span>
                              )}
                            </div>
                            <span className="px-2 py-0.5 rounded text-xs font-bold bg-amber-200 dark:bg-amber-900 text-amber-950 dark:text-amber-100 font-mono">
                              {calledToken.token_number}
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {calledToken.patient_name}
                            </div>
                            {calledToken.called_at && (
                              <span className="text-[11px] text-slate-600 dark:text-slate-400">
                                {formatHospitalTime(calledToken.called_at, clinicTz, language)}
                              </span>
                            )}
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                runAction(
                                  () => markPatientPresent(calledToken.token_id),
                                  `Patient ${calledToken.token_number} marked READY.`
                                )
                              }
                              disabled={actionLoading}
                              className="py-2 px-3 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white transition-colors flex items-center justify-center space-x-1"
                            >
                              <UserCheck className="h-3.5 w-3.5" />
                              <span>{sd.actions?.markPresent || 'Mark Present'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleMarkMissedClick(calledToken)}
                              disabled={actionLoading}
                              className="py-2 px-3 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 transition-colors flex items-center justify-center space-x-1"
                            >
                              <UserX className="h-3.5 w-3.5" />
                              <span>{sd.actions?.markMissed || 'Mark Missed'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Doctor Availability Status Control Panel */}
              {activeDoctor && (
                <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs uppercase tracking-wider font-bold text-slate-500 dark:text-slate-400">
                      {sd.tabs?.doctors || 'Doctor Availability'}
                    </h3>
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                        activeDoctor.availability_status === 'AVAILABLE'
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800'
                          : activeDoctor.availability_status === 'DELAYED'
                          ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800'
                          : 'bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800'
                      }`}
                    >
                      {activeDoctor.availability_status}
                    </span>
                  </div>

                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{activeDoctor.name}</p>

                  {isClinical && (
                    <form onSubmit={handleDoctorStatusSave} className="space-y-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        <select
                          value={doctorStatusForm.status}
                          onChange={(e) =>
                            setDoctorStatusForm((prev) => ({ ...prev, status: e.target.value }))
                          }
                          className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-800"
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
                            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-800"
                          />
                        )}
                      </div>

                      <input
                        type="text"
                        placeholder={sd.dialogs?.reasonPlaceholder || 'Optional reason'}
                        value={doctorStatusForm.reason}
                        onChange={(e) =>
                          setDoctorStatusForm((prev) => ({ ...prev, reason: e.target.value }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-800"
                      />

                      <button
                        type="submit"
                        disabled={actionLoading}
                        className="w-full py-2 px-4 rounded-lg text-xs font-semibold text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 transition-colors"
                      >
                        Update Doctor Status
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>

            {/* RIGHT COLUMN: Multi-Tab Queue, Missed, Cancelled, Notifications & Admin Workspace */}
            <div className="lg:col-span-7 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              {/* Tabs + Search */}
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setActiveTab('waiting')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      activeTab === 'waiting'
                        ? 'bg-teal-700 text-white'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                    }`}
                  >
                    {sd.kpis?.waiting || 'Waiting'} ({queueData.waiting_patients?.length || 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('missed')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      activeTab === 'missed'
                        ? 'bg-teal-700 text-white'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                    }`}
                  >
                    {sd.tabs?.missed || 'Missed'} ({queueData.missed_patients?.length || 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('cancelled')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      activeTab === 'cancelled'
                        ? 'bg-teal-700 text-white'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                    }`}
                  >
                    Cancelled ({queueData.cancelled_patients?.length || 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('notifications')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      activeTab === 'notifications'
                        ? 'bg-teal-700 text-white'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                    }`}
                  >
                    {sd.tabs?.notifications || 'Failed Alerts'} ({failedNotifications.length})
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('admin')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center space-x-1 ${
                        activeTab === 'admin'
                          ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      <Shield className="h-3.5 w-3.5" />
                      <span>{sd.tabs?.admin || 'Admin & Audit'}</span>
                    </button>
                  )}
                </div>

                {(activeTab === 'waiting' || activeTab === 'missed' || activeTab === 'cancelled') && (
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Filter by token number or patient name..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="w-full pl-8 pr-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                    />
                  </div>
                )}
              </div>

              {/* TAB 1: WAITING QUEUE */}
              {activeTab === 'waiting' && (
                <div>
                  {filteredWaiting.length > 0 ? (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredWaiting.map((item) => (
                        <div
                          key={item.token_id}
                          className={`p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors ${
                            item.priority_level > 0 ? 'bg-rose-50/40 dark:bg-rose-950/20' : ''
                          }`}
                        >
                          <div className="flex items-start space-x-3">
                            <div
                              className={`h-10 w-10 rounded-lg flex items-center justify-center font-bold text-xs shrink-0 ${
                                item.priority_level > 0
                                  ? 'bg-rose-600 text-white'
                                  : 'bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300'
                              }`}
                            >
                              #{item.queue_position}
                            </div>
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-slate-900 dark:text-slate-100 text-sm font-mono">
                                  {item.token_number}
                                </span>
                                {item.priority_level > 0 && (
                                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-200 border border-rose-300 dark:border-rose-800">
                                    EMERGENCY
                                  </span>
                                )}
                                {item.reentered_at && (
                                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-800">
                                    LATE RE-ENTRY
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-700 dark:text-slate-200 font-medium mt-0.5">
                                {item.patient_name}{' '}
                                <span className="text-slate-400 font-mono">
                                  ({item.patient_phone_masked})
                                </span>
                              </div>
                              {item.priority_reason && (
                                <p className="text-[11px] text-rose-700 dark:text-rose-300 mt-0.5">
                                  Priority: {item.priority_reason}
                                </p>
                              )}
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                {item.estimated_waiting_minutes === null || item.estimated_waiting_minutes === undefined
                                  ? tr.estimatePausedShort || 'Estimate Paused'
                                  : `~${item.estimated_waiting_minutes} mins`}{' '}
                                &bull; {formatHospitalTime(item.registration_time, clinicTz, language)}
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setInspectWhatsappTokenId(item.token_id)}
                              className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 flex items-center space-x-1"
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
                                  className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700"
                                >
                                  {sd.actions?.removeEmergency || 'Clear Priority'}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPromptReason('');
                                    setPromptModal({
                                      type: 'emergency',
                                      token: item,
                                      title: `${sd.dialogs?.emergencyTitle || 'Assign Emergency'} — ${item.token_number}`,
                                      subtitle: format(
                                        sd.dialogs?.emergencyBody ||
                                          'Specify urgency reason for {token}.',
                                        { token: item.token_number }
                                      ),
                                      label: sd.dialogs?.reasonPlaceholder || 'Urgency reason',
                                      placeholder: 'e.g. Triage nurse flagged acute distress',
                                    });
                                  }}
                                  disabled={actionLoading}
                                  className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-200 border border-rose-200 dark:border-rose-800 flex items-center space-x-1"
                                >
                                  <Siren className="h-3.5 w-3.5" />
                                  <span>{sd.actions?.emergency || 'Emergency'}</span>
                                </button>
                              ))}

                            <button
                              type="button"
                              onClick={() => {
                                setPromptReason('');
                                setPromptModal({
                                  type: 'cancel',
                                  token: item,
                                  title: `${sd.dialogs?.cancelTitle || 'Cancel Token'} — ${item.token_number}`,
                                  subtitle: format(
                                    sd.dialogs?.cancelBody || 'Specify reason for {token}.',
                                    { token: item.token_number }
                                  ),
                                  label: sd.dialogs?.reasonPlaceholder || 'Cancellation reason',
                                  placeholder: 'e.g. Patient withdrew',
                                });
                              }}
                              disabled={actionLoading}
                              className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/60 text-slate-600 dark:text-slate-300 hover:text-rose-700 border border-slate-200 dark:border-slate-700 flex items-center space-x-1"
                            >
                              <Ban className="h-3.5 w-3.5" />
                              <span>{sd.actions?.cancelToken || 'Cancel'}</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-10 text-center space-y-2">
                      <CheckCircle2 className="h-8 w-8 text-slate-300 dark:text-slate-600 mx-auto" />
                      <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        {sd.banners?.waitingEmpty || 'Waiting queue is currently empty.'}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: MISSED PATIENTS & MANDATORY CONFIRMATION FOR LATE RE-ENTRY (N10) */}
              {activeTab === 'missed' && (
                <div>
                  {filteredMissed.length > 0 ? (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredMissed.map((item) => (
                        <div
                          key={item.token_id}
                          className="p-4 sm:px-5 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div>
                            <div className="flex items-center space-x-2">
                              <span className="font-bold text-slate-900 dark:text-slate-100 font-mono">
                                {item.token_number}
                              </span>
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-800">
                                MISSED
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                              {item.patient_name} &bull;{' '}
                              {formatHospitalTime(item.missed_at, clinicTz, language)}
                            </p>
                          </div>
                          <div className="flex items-center space-x-2">
                            <button
                              type="button"
                              onClick={() => openLateReentryDialog(item)}
                              disabled={actionLoading}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white flex items-center space-x-1.5"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>{sd.actions?.lateReenter || 'Late Re-Entry'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setPromptReason('');
                                setPromptModal({
                                  type: 'cancel',
                                  token: item,
                                  title: `${sd.dialogs?.cancelTitle || 'Cancel Token'} — ${item.token_number}`,
                                  subtitle: format(
                                    sd.dialogs?.cancelBody || 'Specify reason for {token}.',
                                    { token: item.token_number }
                                  ),
                                  label: sd.dialogs?.reasonPlaceholder || 'Cancellation reason',
                                  placeholder: 'e.g. Patient did not return today',
                                });
                              }}
                              disabled={actionLoading}
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-rose-50 dark:hover:bg-rose-950/60"
                            >
                              {sd.actions?.cancelToken || 'Cancel'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
                      No missed turns recorded for today.
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: CANCELLED */}
              {activeTab === 'cancelled' && (
                <div>
                  {filteredCancelled.length > 0 ? (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredCancelled.map((item) => (
                        <div key={item.token_id} className="p-4 sm:px-5 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-slate-900 dark:text-slate-100 font-mono">
                              {item.token_number}
                            </span>
                            <span className="text-[11px] text-slate-400">
                              {formatHospitalTime(item.cancelled_at, clinicTz, language)}
                            </span>
                          </div>
                          <p className="text-xs text-slate-700 dark:text-slate-300 font-medium">{item.patient_name}</p>
                          {item.cancellation_reason && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {item.cancellation_reason}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
                      No cancelled tokens recorded today.
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: WHATSAPP NOTIFICATION MONITOR (SENT / DELIVERED / READ / FAILED / SKIPPED) & ELIGIBLE RETRIES */}
              {activeTab === 'notifications' && (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  <div className="p-4 sm:px-5 bg-slate-50/70 dark:bg-slate-800/40 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center space-x-1.5">
                          <Bell className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                          <span>{sd.notifications?.title || 'WhatsApp Notification Monitor'}</span>
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {sd.notifications?.subtitle ||
                            'Monitor sent, delivered, read, failed, and skipped WhatsApp alerts.'}
                        </p>
                      </div>
                      {isClinical && (
                        <button
                          type="button"
                          onClick={() =>
                            runAction(
                              () => processNotificationOutbox(25),
                              'Notification outbox batch processed.'
                            )
                          }
                          disabled={actionLoading}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white disabled:opacity-50"
                        >
                          {actionLoading
                            ? sd.notifications?.processingOutbox || 'Processing...'
                            : sd.notifications?.processOutboxBtn || 'Process Outbox'}
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {['ALL', 'FAILED', 'SENT', 'DELIVERED', 'READ', 'QUEUED', 'SKIPPED_NO_CONSENT'].map(
                        (st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => setNotifFilterStatus(st)}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                              notifFilterStatus === st
                                ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                            }`}
                          >
                            {(sd.notifications?.filters && sd.notifications.filters[st]) ||
                              st.replace(/_/g, ' ')}
                            {st === 'FAILED' ? ` (${failedNotifications.length})` : ''}
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  {opSettings.simulate_whatsapp_failure && (
                    <div className="p-3.5 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs flex items-center space-x-2">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                      <span>
                        {sd.notifications?.outageWarning ||
                          'Simulated outage active: retries remain FAILED until outage toggle is disabled.'}
                      </span>
                    </div>
                  )}

                  {allNotifications.length > 0 ? (
                    allNotifications.map((nf) => {
                      const statusMeta =
                        NOTIFICATION_STATUS_META[nf.delivery_status] ||
                        NOTIFICATION_STATUS_META.QUEUED;
                      const localizedStatus =
                        (wa.deliveryStatuses && wa.deliveryStatuses[nf.delivery_status]) ||
                        statusMeta.defaultLabel;
                      const eligibleRetry = isNotificationRetryEligible(nf);
                      const latestTs = getLatestNotificationTimestamp(nf);

                      return (
                        <div
                          key={nf.id}
                          className="p-4 sm:px-5 flex flex-wrap items-start justify-between gap-3"
                        >
                          <div className="space-y-1 max-w-2xl">
                            <div className="flex flex-wrap items-center gap-2">
                              {nf.token_number && (
                                <span className="px-2 py-0.5 rounded text-xs font-bold font-mono bg-slate-900 dark:bg-slate-700 text-white">
                                  {nf.token_number}
                                </span>
                              )}
                              {nf.patient_name && (
                                <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                                  {nf.patient_name}
                                </span>
                              )}
                              {nf.department_name && (
                                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                  ({nf.department_name})
                                </span>
                              )}
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold border ${statusMeta.badgeClass}`}
                              >
                                {localizedStatus}
                                {nf.delivery_status === 'FAILED'
                                  ? ` (${nf.retry_count}/${nf.max_retries})`
                                  : ''}
                              </span>
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                {nf.provider}
                              </span>
                            </div>

                            <div className="text-xs text-slate-700 dark:text-slate-300 font-semibold flex flex-wrap items-center gap-2">
                              <span>
                                {(wa.messageTypes && wa.messageTypes[nf.message_type]) ||
                                  nf.message_type}
                              </span>
                              {nf.recipient_masked && (
                                <span className="font-mono font-normal text-slate-500 dark:text-slate-400">
                                  &bull; {nf.recipient_masked}
                                </span>
                              )}
                              {latestTs && (
                                <span className="font-normal text-[11px] text-slate-500 dark:text-slate-400">
                                  &bull; {formatHospitalDateTime(latestTs, clinicTz, language)}
                                </span>
                              )}
                            </div>

                            {nf.external_message_id && (
                              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                {sd.notifications?.refLabel || 'Meta ID'}: {nf.external_message_id}
                              </p>
                            )}

                            {nf.error_message && (
                              <p className="text-xs text-rose-700 dark:text-rose-300">
                                {nf.provider_error_code ? `[${nf.provider_error_code}] ` : ''}
                                {nf.error_message}
                              </p>
                            )}
                          </div>

                          {isClinical && nf.delivery_status === 'FAILED' && (
                            <div className="flex items-center gap-2">
                              {eligibleRetry ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    runAction(
                                      () => retryFailedNotification(nf.id, false),
                                      'Notification retry executed.'
                                    )
                                  }
                                  disabled={actionLoading}
                                  className="px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 disabled:opacity-40"
                                >
                                  {sd.actions?.retryAlert || 'Retry Alert'}
                                </button>
                              ) : (
                                <span className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                                  {nf.external_message_id
                                    ? sd.notifications?.alreadyAcceptedLabel ||
                                      'Accepted by Meta (No Resend)'
                                    : nf.provider === 'META_WHATSAPP' && nf.consent_captured === false
                                    ? sd.notifications?.noConsentRetryLabel ||
                                      'No Consent (Retry Blocked)'
                                    : 'Max Retries Reached'}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  ) : (
                    <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
                      {sd.notifications?.empty || 'No matching notification records found.'}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 5: ADMIN SETTINGS, STAFF ACCOUNTS & IMMUTABLE AUDIT LOGS */}
              {activeTab === 'admin' && isAdmin && (
                <div className="p-5 sm:p-6 space-y-8">
                  <form onSubmit={handleSaveSettings} className="space-y-4 border-b border-slate-100 dark:border-slate-800 pb-6">
                    <h3 className="text-xs uppercase tracking-wider font-bold text-slate-500 dark:text-slate-400 flex items-center space-x-2">
                      <Settings className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                      <span>Queue Operational Settings</span>
                    </h3>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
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
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-slate-100"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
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
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-slate-100"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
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
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    <label className="flex items-center space-x-2 text-xs text-slate-700 dark:text-slate-300 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(opSettings.simulate_whatsapp_failure)}
                        onChange={(e) =>
                          setOpSettings((p) => ({
                            ...p,
                            simulate_whatsapp_failure: e.target.checked,
                          }))
                        }
                        className="rounded border-slate-300 dark:border-slate-600 text-teal-600"
                      />
                      <span>
                        Simulate WhatsApp gateway failure (QA outage mode — keeps registrations active)
                      </span>
                    </label>

                    <button
                      type="submit"
                      disabled={actionLoading}
                      className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800"
                    >
                      Save Operational Settings
                    </button>
                  </form>

                  {/* Staff User Accounts */}
                  <div className="space-y-4 border-b border-slate-100 dark:border-slate-800 pb-6">
                    <h3 className="text-xs uppercase tracking-wider font-bold text-slate-500 dark:text-slate-400 flex items-center space-x-2">
                      <UserPlus className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                      <span>{sd.admin?.usersTitle || 'Staff User Accounts'} ({staffUsersList.length})</span>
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
                        className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
                      />
                      <input
                        type="text"
                        required
                        placeholder="Full name"
                        value={newStaffForm.full_name}
                        onChange={(e) =>
                          setNewStaffForm((p) => ({ ...p, full_name: e.target.value }))
                        }
                        className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
                      />
                      <select
                        value={newStaffForm.role}
                        onChange={(e) =>
                          setNewStaffForm((p) => ({ ...p, role: e.target.value }))
                        }
                        className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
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
                        className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="submit"
                        disabled={actionLoading}
                        className="sm:col-span-4 py-2 px-4 rounded-lg text-xs font-semibold text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500"
                      >
                        {sd.admin?.createStaffBtn || 'Create Staff User'}
                      </button>
                    </form>

                    <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden">
                      {staffUsersList.map((su) => (
                        <div key={su.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                          <div>
                            <span className="font-semibold text-slate-900 dark:text-slate-100">{su.full_name}</span>{' '}
                            <span className="text-slate-400 font-mono">(@{su.username})</span>
                            <span className="ml-2 px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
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
                              className={`px-2.5 py-1 rounded text-[11px] font-semibold border ${
                                su.is_active
                                  ? 'border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50'
                                  : 'border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/50'
                              }`}
                            >
                              {su.is_active ? 'Deactivate' : 'Activate'}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Audit Trail with Filtering (N14) */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs uppercase tracking-wider font-bold text-slate-500 dark:text-slate-400 flex items-center space-x-2">
                        <FileText className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                        <span>{sd.admin?.auditTitle || 'Immutable Audit Trail'}</span>
                      </h3>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={auditFilterEntity}
                          onChange={(e) => setAuditFilterEntity(e.target.value)}
                          className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] text-slate-800 dark:text-slate-200"
                        >
                          <option value="">{sd.admin?.filterEntityAll || 'All Entities'}</option>
                          <option value="QUEUE_TOKEN">QUEUE_TOKEN</option>
                          <option value="DOCTOR">DOCTOR</option>
                          <option value="DEPARTMENT">DEPARTMENT</option>
                          <option value="NOTIFICATION">NOTIFICATION</option>
                        </select>
                        <input
                          type="text"
                          placeholder="Filter action (e.g. CALL_NEXT_PATIENT)"
                          value={auditFilterAction}
                          onChange={(e) => setAuditFilterAction(e.target.value)}
                          className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] text-slate-800 dark:text-slate-200"
                        />
                      </div>
                    </div>

                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg">
                      {auditLogs.map((log) => (
                        <div key={log.id} className="px-4 py-2.5 text-xs space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-800 dark:text-slate-100 font-mono">
                              {log.action}
                            </span>
                            <span className="text-[11px] text-slate-400">
                              {formatHospitalDateTime(log.created_at, clinicTz, language)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300">
                            By <strong>{log.actor_username || 'SYSTEM'}</strong> ({log.actor_role})
                            {log.reason ? ` • Reason: ${log.reason}` : ''}
                          </p>
                          {log.details_json && (
                            <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                              {log.details_json}
                            </p>
                          )}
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

      {/* Confirmation / Reason Modal (Emergency / Cancellation / Grace Override / Queue Pause / Late Re-Entry) */}
      {promptModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/70 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {promptModal.title}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                  {promptModal.subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPromptModal(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handlePromptSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {promptModal.label}
                </label>
                <textarea
                  rows={3}
                  required={promptModal.type !== 'late_reenter'}
                  placeholder={promptModal.placeholder}
                  value={promptReason}
                  onChange={(e) => setPromptReason(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPromptModal(null)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700"
                >
                  {sd.dialogs?.cancelBtn || 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="px-5 py-2 rounded-lg text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:opacity-50"
                >
                  {actionLoading
                    ? '...'
                    : promptModal.type === 'late_reenter'
                    ? sd.dialogs?.lateReentryConfirm || 'Confirm Late Re-Entry'
                    : sd.dialogs?.confirmBtn || 'Confirm Action'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Synthetic Token Mock WhatsApp Inspector Modal */}
      {inspectWhatsappTokenId && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/70 flex items-center justify-center p-4">
          <div className="max-w-xl w-full space-y-3">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setInspectWhatsappTokenId(null)}
                className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 text-xs font-semibold shadow-sm flex items-center space-x-1"
              >
                <X className="h-4 w-4" />
                <span>Close</span>
              </button>
            </div>
            <WhatsAppFeedPanel tokenId={inspectWhatsappTokenId} timezone={clinicTz} />
          </div>
        </div>
      )}
    </div>
  );
};

export default StaffDashboardPage;
