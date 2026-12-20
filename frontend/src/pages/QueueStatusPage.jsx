import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useSearchParams, useNavigate, Link } from 'react-router-dom';
import {
  trackTokenSummary,
  lookupTokenTracking,
  getTokenNotifications,
  updateWhatsAppConsent,
  parseApiError,
} from '../services/api';
import { formatHospitalDateTime, formatHospitalTime } from '../utils/datetime';
import { isDemoSimulatorEnabled } from '../utils/appMode';
import {
  NOTIFICATION_STATUS_META,
  formatWaitEstimateCopy,
  getLatestNotificationTimestamp,
  getTrackerPollIntervalMs,
  getTrackerPositionCopy,
} from '../utils/queueDisplay';
import { useI18n } from '../i18n/I18nContext';
import WhatsAppFeedPanel from '../components/WhatsAppFeedPanel';
import {
  Clock,
  Search,
  RefreshCw,
  AlertCircle,
  AlertTriangle,
  Loader2,
  User,
  ArrowLeft,
  Building2,
  Stethoscope,
  Info,
  BellRing,
  CheckCircle2,
  CheckCheck,
  WifiOff,
  PauseCircle,
  MessageSquare,
  ShieldCheck,
} from 'lucide-react';

const STATUS_BADGES = {
  WAITING: 'bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-200 border-sky-200 dark:border-sky-800',
  CALLED: 'bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-700 font-semibold',
  READY: 'bg-teal-100 dark:bg-teal-950/70 text-teal-900 dark:text-teal-200 border-teal-300 dark:border-teal-700 font-semibold',
  IN_CONSULTATION: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-900 dark:text-emerald-200 border-emerald-300 dark:border-emerald-700 font-semibold',
  COMPLETED: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700',
  MISSED: 'bg-rose-50 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800',
  CANCELLED: 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
};

const QueueStatusPage = () => {
  const { tokenId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { language, dict, format } = useI18n();
  const tr = dict.tracker;
  const errDict = dict.errors || {};

  const queryTokenNumber = searchParams.get('token') || '';
  const pollIntervalMs = getTrackerPollIntervalMs();

  const [inputToken, setInputToken] = useState(queryTokenNumber || '');
  const [summaryData, setSummaryData] = useState(null);
  const [notifFeed, setNotifFeed] = useState(null);
  const [updatingConsent, setUpdatingConsent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState(null);
  const [syncWarning, setSyncWarning] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState(null);

  const inFlightRef = useRef(false);

  const mapFriendlyError = (parsed, fallback) => {
    if (parsed.category === 'BACKEND_UNAVAILABLE') {
      return errDict.backendUnavailable || parsed.message;
    }
    if (parsed.category === 'DATABASE_UNAVAILABLE') {
      return errDict.databaseUnavailable || parsed.message;
    }
    if (parsed.status >= 500) {
      return errDict.unexpectedServer || parsed.message;
    }
    return parsed.message || fallback;
  };

  const fetchTokenSummaryById = useCallback(async (idToFetch, { silent = false } = {}) => {
    if (!idToFetch) return;
    if (inFlightRef.current && silent) return;

    inFlightRef.current = true;
    if (!silent) {
      setLoading(true);
      setError(null);
    }

    try {
      const [summaryRes, notifRes] = await Promise.allSettled([
        trackTokenSummary(idToFetch),
        getTokenNotifications(idToFetch),
      ]);
      if (summaryRes.status === 'fulfilled') {
        setSummaryData(summaryRes.value);
        setSyncWarning(false);
        setError(null);
        setLastSyncedAt(new Date().toISOString());
        if (notifRes.status === 'fulfilled') {
          setNotifFeed(notifRes.value);
        }
      } else {
        throw summaryRes.reason;
      }
    } catch (err) {
      const parsed = parseApiError(err, errDict.unexpectedServer);
      if (silent && summaryData) {
        setSyncWarning(true);
      } else {
        setError(mapFriendlyError(parsed, errDict.unexpectedServer));
      }
    } finally {
      inFlightRef.current = false;
      if (!silent) {
        setLoading(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summaryData, errDict.unexpectedServer]);

  const executeTokenLookup = useCallback(async (rawNumber) => {
    const trimmed = (rawNumber || '').trim().toUpperCase();
    if (!trimmed) {
      setError(tr.enterTokenError);
      return;
    }

    setSearching(true);
    setError(null);
    setSyncWarning(false);
    try {
      const data = await lookupTokenTracking(trimmed);
      setSummaryData(data);
      setLastSyncedAt(new Date().toISOString());
      try {
        const feedData = await getTokenNotifications(data.token.id);
        setNotifFeed(feedData);
      } catch {
        setNotifFeed(null);
      }
      navigate(`/track/${data.token.id}`, { replace: Boolean(queryTokenNumber) });
    } catch (err) {
      const parsed = parseApiError(err, format(tr.notFoundError, { token: trimmed }));
      setError(
        parsed.status === 404
          ? format(tr.notFoundError, { token: trimmed })
          : mapFriendlyError(parsed, format(tr.notFoundError, { token: trimmed }))
      );
    } finally {
      setSearching(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [format, navigate, queryTokenNumber, tr.enterTokenError, tr.notFoundError]);

  useEffect(() => {
    if (tokenId) {
      fetchTokenSummaryById(tokenId, { silent: false });
    } else if (queryTokenNumber) {
      setInputToken(queryTokenNumber);
      executeTokenLookup(queryTokenNumber);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tokenId]);

  useEffect(() => {
    if (!tokenId) return undefined;
    const intervalId = setInterval(() => {
      fetchTokenSummaryById(tokenId, { silent: true });
    }, pollIntervalMs);

    return () => {
      clearInterval(intervalId);
    };
  }, [tokenId, pollIntervalMs, fetchTokenSummaryById]);

  const handleLookupSubmit = (e) => {
    e.preventDefault();
    executeTokenLookup(inputToken);
  };

  const tokenData = summaryData?.token || null;
  const positionData = summaryData?.position || null;
  const waitingData = summaryData?.waiting_time || null;
  const waDict = dict.whatsapp || {};
  const showDemoSimulator = isDemoSimulatorEnabled() && notifFeed?.is_simulation !== false;
  const latestNotification = notifFeed?.notifications?.[0] || null;
  const latestNotificationTimestamp = getLatestNotificationTimestamp(latestNotification);

  const handleToggleWhatsAppConsent = async () => {
    if (!tokenData?.id || updatingConsent) return;
    setUpdatingConsent(true);
    try {
      const nextOptIn = !Boolean(notifFeed?.whatsapp_opt_in);
      await updateWhatsAppConsent(tokenData.id, nextOptIn, 'WEB');
      const updatedFeed = await getTokenNotifications(tokenData.id);
      setNotifFeed(updatedFeed);
    } catch {
      // Keep UI responsive without breaking live tracker card
    } finally {
      setUpdatingConsent(false);
    }
  };

  const statusKey = positionData?.status || tokenData?.status || '';
  const localizedStatus = tr.statuses[statusKey] || statusKey;
  const badgeClass = STATUS_BADGES[statusKey] || 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700';
  const positionCopy = summaryData
    ? getTrackerPositionCopy(positionData, waitingData, tr, format)
    : null;
  const waitEstimateCopy = formatWaitEstimateCopy(waitingData, statusKey, tr, format);

  const renderDoctorAvailabilityBadge = () => {
    const docStatus = summaryData?.doctor_availability_status || 'AVAILABLE';
    if (docStatus === 'UNAVAILABLE') {
      return (
        <span className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200">
          <span>{tr.doctorUnavailableLabel || 'Doctor Unavailable'}</span>
        </span>
      );
    }
    if (docStatus === 'ON_BREAK') {
      return (
        <span className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200">
          <span>{tr.doctorOnBreakLabel || 'Doctor On Break'}</span>
        </span>
      );
    }
    if (docStatus === 'DELAYED') {
      return (
        <span className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200">
          <span>
            {format(tr.doctorDelayedLabel || 'Delayed (~{minutes}m)', {
              minutes: summaryData?.doctor_estimated_delay_minutes || 15,
            })}
          </span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200">
        <span>{tr.doctorAvailableLabel || 'Doctor Available'}</span>
      </span>
    );
  };

  return (
    <div className="py-8 sm:py-10 max-w-3xl mx-auto px-4 sm:px-6 space-y-6">
      <div>
        <Link
          to="/"
          className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{tr.backToHome}</span>
        </Link>
      </div>

      {/* Header & Single-Request Token Search */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs p-5 sm:p-8 space-y-5">
        <div className="text-center max-w-lg mx-auto space-y-1.5">
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            {tr.title}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">{tr.subtitle}</p>
        </div>

        <form onSubmit={handleLookupSubmit} className="max-w-md mx-auto flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-grow">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 dark:text-slate-500">
              <Search className="h-4 w-4" />
            </div>
            <input
              type="text"
              placeholder={tr.searchPlaceholder}
              value={inputToken}
              onChange={(e) => setInputToken(e.target.value)}
              className="w-full pl-10 pr-4 py-3 rounded-lg border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-500/25 focus:border-teal-600 dark:focus:border-teal-400 text-base text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono uppercase bg-white dark:bg-slate-800"
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="w-full sm:w-auto px-6 py-3 rounded-lg font-semibold text-sm text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:opacity-50 transition-colors flex items-center justify-center space-x-2"
          >
            {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            <span>{searching ? tr.searchingBtn : tr.findTokenBtn}</span>
          </button>
        </form>

        {error && (
          <div
            role="alert"
            className="max-w-lg mx-auto p-4 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs sm:text-sm flex items-start space-x-2.5"
          >
            <AlertCircle className="h-5 w-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Loading Indicator */}
      {loading && !summaryData && (
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-12 text-center space-y-3">
          <Loader2 className="h-8 w-8 text-teal-600 dark:text-teal-400 animate-spin mx-auto" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-400">{tr.searchingBtn}</p>
        </div>
      )}

      {/* Token Queue Details + WhatsApp Simulation */}
      {tokenData && !loading && (
        <>
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
            {/* Top Bar */}
            <div className="px-5 sm:px-8 py-5 bg-slate-900 dark:bg-slate-950 border-b border-slate-800 text-white flex flex-wrap items-center justify-between gap-4">
              <div>
                <span className="text-[11px] uppercase tracking-wider text-teal-400 font-bold block">
                  {tr.tokenNumberLabel}
                </span>
                <div className="flex items-center space-x-2.5 mt-0.5">
                  <span className="text-3xl sm:text-4xl font-bold tracking-tight font-mono">
                    {tokenData.token_number}
                  </span>
                  {tokenData.priority_level > 0 && (
                    <span className="px-2.5 py-0.5 rounded text-[11px] font-bold bg-rose-600 text-white">
                      {tr.priorityNotice}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                <div
                  className={`px-3 py-1.5 rounded-lg border text-xs flex items-center space-x-1.5 ${badgeClass}`}
                >
                  <span className="h-2 w-2 rounded-full bg-current" />
                  <span>{localizedStatus}</span>
                </div>

                <button
                  onClick={() => fetchTokenSummaryById(tokenData.id, { silent: false })}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center space-x-1.5 transition-colors border border-slate-700"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{tr.refreshBtn}</span>
                </button>
              </div>
            </div>

            {/* Live Sync Metadata Strip + Doctor Status */}
            <div className="px-5 sm:px-8 py-2.5 bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center space-x-1.5 font-medium text-teal-700 dark:text-teal-400">
                  <span className="h-2 w-2 rounded-full bg-teal-500" />
                  <span>{format(tr.autoRefreshBadge, { seconds: Math.round(pollIntervalMs / 1000) })}</span>
                </span>
                {renderDoctorAvailabilityBadge()}
              </div>
              {lastSyncedAt && (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {format(tr.lastSyncedAt, {
                    time: formatHospitalTime(lastSyncedAt, tokenData.clinic_timezone, language),
                  })}
                </span>
              )}
            </div>

            {syncWarning && (
              <div className="mx-5 sm:mx-8 mt-4 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs flex items-center space-x-2">
                <WifiOff className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>{tr.syncWarning}</span>
              </div>
            )}

            {/* Queue Paused & Doctor Availability Banners */}
            {summaryData.is_queue_paused && (
              <div className="mx-5 sm:mx-8 mt-4 p-4 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-100 flex items-start space-x-3">
                <PauseCircle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs sm:text-sm">
                  <p className="font-bold">{tr.queuePausedNotice}</p>
                  {summaryData.pause_reason && (
                    <p className="text-xs text-amber-800 dark:text-amber-200 mt-0.5">{summaryData.pause_reason}</p>
                  )}
                </div>
              </div>
            )}

            {summaryData.doctor_availability_status === 'DELAYED' && (
              <div className="mx-5 sm:mx-8 mt-4 p-4 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-100 flex items-start space-x-3">
                <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs sm:text-sm font-medium">
                  {format(tr.doctorDelayedNotice, {
                    minutes: summaryData.doctor_estimated_delay_minutes || 15,
                  })}
                </div>
              </div>
            )}

            {(summaryData.doctor_availability_status === 'UNAVAILABLE' ||
              summaryData.doctor_availability_status === 'ON_BREAK') && (
              <div className="mx-5 sm:mx-8 mt-4 p-4 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-100 flex items-start space-x-3">
                <AlertCircle className="h-5 w-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="text-xs sm:text-sm font-medium">{tr.doctorUnavailableNotice}</div>
              </div>
            )}

            {/* Status Transition Attention Banners */}
            {statusKey === 'CALLED' && (
              <div className="mx-5 sm:mx-8 mt-4 p-4 rounded-lg bg-amber-50 dark:bg-amber-950/70 border-2 border-amber-400 dark:border-amber-600 text-amber-950 dark:text-amber-100 flex items-start space-x-3">
                <BellRing className="h-5 w-5 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
                <p className="text-xs sm:text-sm font-bold leading-relaxed">
                  {tr.youAreCalledNotice}
                </p>
              </div>
            )}

            {statusKey === 'READY' && (
              <div className="mx-5 sm:mx-8 mt-4 p-4 rounded-lg bg-teal-50 dark:bg-teal-950/60 border border-teal-300 dark:border-teal-700 text-teal-950 dark:text-teal-100 flex items-start space-x-3">
                <CheckCircle2 className="h-5 w-5 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
                <p className="text-xs sm:text-sm font-semibold leading-relaxed">{tr.youAreReadyNotice}</p>
              </div>
            )}

            {statusKey === 'IN_CONSULTATION' && (
              <div className="mx-5 sm:mx-8 mt-4 p-4 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-700 text-emerald-950 dark:text-emerald-100 flex items-start space-x-3">
                <Stethoscope className="h-5 w-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                <p className="text-xs sm:text-sm font-semibold leading-relaxed">
                  {format(tr.youAreInConsultationNotice, { doctor: tokenData.doctor_name })}
                </p>
              </div>
            )}

            {statusKey === 'MISSED' && (
              <div className="mx-5 sm:mx-8 mt-4 p-4 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-700 text-rose-950 dark:text-rose-100 flex items-start space-x-3">
                <AlertCircle className="h-5 w-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <p className="text-xs sm:text-sm font-semibold leading-relaxed">{tr.tokenMissedNotice}</p>
              </div>
            )}

            {statusKey === 'CANCELLED' && (
              <div className="mx-5 sm:mx-8 mt-4 p-4 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200 flex items-start space-x-3">
                <AlertCircle className="h-5 w-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <p className="text-xs sm:text-sm font-semibold leading-relaxed">
                  {tr.tokenCancelledNotice}
                </p>
              </div>
            )}

            {/* Queue Metrics */}
            <div className="p-5 sm:p-8 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-5 rounded-lg bg-teal-50/70 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 flex items-start justify-between">
                  <div className="min-w-0">
                    <span className="text-xs uppercase tracking-wider font-bold text-teal-800 dark:text-teal-300 block">
                      {tr.queuePositionLabel}
                    </span>
                    <div className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-1 break-words">
                      {positionCopy?.headline}
                    </div>
                    {positionCopy?.subtext && (
                      <p className="text-xs text-teal-800 dark:text-teal-300 font-medium mt-1 leading-relaxed">
                        {positionCopy.subtext}
                      </p>
                    )}
                  </div>
                  <div className="h-10 w-10 rounded-lg bg-teal-700 dark:bg-teal-600 text-white flex items-center justify-center shrink-0 ml-2">
                    <User className="h-5 w-5" />
                  </div>
                </div>

                <div
                  className={`p-5 rounded-lg border flex items-start justify-between ${
                    waitEstimateCopy.unavailable
                      ? 'bg-amber-50/70 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800'
                      : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <div className="min-w-0">
                    <span className="text-xs uppercase tracking-wider font-bold text-slate-600 dark:text-slate-400 block">
                      {tr.estimatedWaitLabel}
                    </span>
                    <div
                      className={`text-xl sm:text-2xl font-bold mt-1 ${
                        waitEstimateCopy.unavailable
                          ? 'text-amber-800 dark:text-amber-200'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {waitEstimateCopy.headline}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                      {waitEstimateCopy.note}
                    </p>
                  </div>
                  <div
                    className={`h-10 w-10 rounded-lg flex items-center justify-center shrink-0 ml-2 ${
                      waitEstimateCopy.unavailable
                        ? 'bg-amber-200 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200'
                        : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <Clock className="h-5 w-5" />
                  </div>
                </div>
              </div>

              {/* Hospital Context Info */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center space-x-3">
                  <Building2 className="h-5 w-5 text-teal-700 dark:text-teal-400 shrink-0" />
                  <div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block">{tr.hospitalCard}</span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{tokenData.clinic_name}</span>
                  </div>
                </div>

                <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center space-x-3">
                  <Clock className="h-5 w-5 text-teal-700 dark:text-teal-400 shrink-0" />
                  <div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block">{tr.deptCard}</span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {tokenData.department_name} ({tokenData.department_code})
                    </span>
                  </div>
                </div>

                <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center space-x-3">
                  <Stethoscope className="h-5 w-5 text-teal-700 dark:text-teal-400 shrink-0" />
                  <div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block">{tr.doctorCard}</span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{tokenData.doctor_name}</span>
                  </div>
                </div>

                <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center space-x-3">
                  <Clock className="h-5 w-5 text-teal-700 dark:text-teal-400 shrink-0" />
                  <div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block">{tr.registeredAtCard}</span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100 text-xs">
                      {formatHospitalDateTime(
                        tokenData.registration_time,
                        tokenData.clinic_timezone,
                        language
                      )}
                    </span>
                  </div>
                </div>
              </div>

              {/* Advisory Policy Message */}
              <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs flex items-start space-x-2.5 leading-relaxed">
                <Info className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>
                  <strong>{tr.advisoryImportant}</strong> {tr.advisoryBody}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                <Link to="/register" className="text-teal-700 dark:text-teal-400 font-semibold hover:underline">
                  &larr; {tr.backToRegistration}
                </Link>
                {showDemoSimulator && (
                  <Link
                    to={`/whatsapp/${tokenData.id}`}
                    className="inline-flex items-center space-x-1.5 text-emerald-700 dark:text-emerald-400 font-semibold hover:underline"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    <span>{tr.openWhatsappFeed}</span>
                  </Link>
                )}
              </div>
            </div>
          </div>

          {/* Patient Notification Delivery Status & Consent Card (Real Status Without Mock Chat in Production) */}
          {notifFeed && (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center space-x-2.5">
                  <div
                    className={`h-8 w-8 rounded-lg flex items-center justify-center ${
                      notifFeed.whatsapp_opt_in
                        ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      {waDict.statusSectionTitle || 'WhatsApp Notification Status'}
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {notifFeed.is_simulation === false
                        ? waDict.liveChannelLabel || 'WhatsApp Cloud API'
                        : waDict.demoChannelLabel || 'Simulated (Demo Mode)'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleToggleWhatsAppConsent}
                  disabled={updatingConsent}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap disabled:opacity-50 ${
                    notifFeed.whatsapp_opt_in
                      ? 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      : 'border-emerald-600 bg-emerald-700 hover:bg-emerald-800 text-white'
                  }`}
                >
                  {updatingConsent
                    ? tr.whatsappUpdating || 'Updating...'
                    : notifFeed.whatsapp_opt_in
                    ? waDict.optOutAction || tr.whatsappOptOutBtn || 'Opt Out'
                    : waDict.optInAction || tr.whatsappOptInBtn || 'Enable Opt-In'}
                </button>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <p className="font-semibold text-slate-800 dark:text-slate-100">
                    {notifFeed.whatsapp_opt_in
                      ? waDict.consentOptInActive || 'WhatsApp Alerts Active'
                      : waDict.consentOptInInactive || 'WhatsApp Alerts Opted Out'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {waDict.consentNote || 'Opting out does not affect your hospital queue position.'}
                  </p>
                </div>

                {latestNotification && (
                  <div className="text-right space-y-1">
                    <div className="flex items-center justify-end space-x-1.5">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {waDict.latestAlert || 'Latest alert'}:
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                          (NOTIFICATION_STATUS_META[latestNotification.delivery_status] ||
                            NOTIFICATION_STATUS_META.QUEUED).badgeClass
                        }`}
                      >
                        {(waDict.deliveryStatuses &&
                          waDict.deliveryStatuses[latestNotification.delivery_status]) ||
                          (NOTIFICATION_STATUS_META[latestNotification.delivery_status] ||
                            {}).defaultLabel ||
                          latestNotification.delivery_status}
                      </span>
                      {(latestNotification.delivery_status === 'DELIVERED' ||
                        latestNotification.delivery_status === 'READ') && (
                        <CheckCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      )}
                    </div>
                    {latestNotificationTimestamp && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {format(waDict.lastUpdated || 'Last updated: {time}', {
                          time: formatHospitalDateTime(
                            latestNotificationTimestamp,
                            tokenData.clinic_timezone || 'Asia/Kolkata',
                            language
                          ),
                        })}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {latestNotification?.delivery_status === 'FAILED' && (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs flex items-start space-x-2">
                  <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    {waDict.patientFailureNote ||
                      'Recent WhatsApp delivery could not be completed. Please watch the display board or confirm your number at reception.'}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Simulated WhatsApp Chat Preview strictly in explicit Development/Demo Mode */}
          {showDemoSimulator && (
            <WhatsAppFeedPanel
              tokenId={tokenData.id}
              timezone={tokenData.clinic_timezone || 'Asia/Kolkata'}
              compact
            />
          )}
        </>
      )}

      {!tokenData && !loading && !searching && (
        <div className="bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-800 border-dashed p-10 text-center space-y-3">
          <Clock className="h-10 w-10 text-slate-300 dark:text-slate-600 mx-auto" />
          <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200">{tr.emptyPromptTitle}</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
            {tr.emptyPromptDesc}
          </p>
        </div>
      )}
    </div>
  );
};

export default QueueStatusPage;
