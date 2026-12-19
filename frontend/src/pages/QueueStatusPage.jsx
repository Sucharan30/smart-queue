import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useSearchParams, useNavigate, Link } from 'react-router-dom';
import {
  trackTokenSummary,
  lookupTokenTracking,
  parseApiError,
} from '../services/api';
import { formatHospitalDateTime, formatHospitalTime } from '../utils/datetime';
import { getTrackerPollIntervalMs, getTrackerPositionCopy } from '../utils/queueDisplay';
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
  WifiOff,
  PauseCircle,
  MessageSquare,
} from 'lucide-react';

const STATUS_BADGES = {
  WAITING: 'bg-sky-50 text-sky-800 border-sky-200',
  CALLED: 'bg-amber-100 text-amber-900 border-amber-300 font-bold',
  READY: 'bg-teal-100 text-teal-900 border-teal-300 font-bold',
  IN_CONSULTATION: 'bg-emerald-100 text-emerald-900 border-emerald-300 font-bold',
  COMPLETED: 'bg-slate-100 text-slate-700 border-slate-300',
  MISSED: 'bg-rose-50 text-rose-800 border-rose-200',
  CANCELLED: 'bg-rose-50 text-rose-700 border-rose-200',
};

const QueueStatusPage = () => {
  const { tokenId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { language, dict, format } = useI18n();
  const tr = dict.tracker;

  const queryTokenNumber = searchParams.get('token') || '';
  const pollIntervalMs = getTrackerPollIntervalMs();

  const [inputToken, setInputToken] = useState(queryTokenNumber || '');
  const [summaryData, setSummaryData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState(null);
  const [syncWarning, setSyncWarning] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState(null);

  const inFlightRef = useRef(false);

  const fetchTokenSummaryById = useCallback(async (idToFetch, { silent = false } = {}) => {
    if (!idToFetch) return;
    if (inFlightRef.current && silent) return;

    inFlightRef.current = true;
    if (!silent) {
      setLoading(true);
      setError(null);
    }

    try {
      const data = await trackTokenSummary(idToFetch);
      setSummaryData(data);
      setSyncWarning(false);
      setError(null);
      setLastSyncedAt(new Date().toISOString());
    } catch (err) {
      const parsed = parseApiError(err, tr.notFoundError.replace('"{token}"', ''));
      if (silent && summaryData) {
        setSyncWarning(true);
      } else {
        setError(parsed.message);
      }
    } finally {
      inFlightRef.current = false;
      if (!silent) {
        setLoading(false);
      }
    }
  }, [summaryData, tr.notFoundError]);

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
      navigate(`/track/${data.token.id}`, { replace: Boolean(queryTokenNumber) });
    } catch (err) {
      const parsed = parseApiError(err, format(tr.notFoundError, { token: trimmed }));
      setError(
        parsed.status === 404
          ? format(tr.notFoundError, { token: trimmed })
          : parsed.message
      );
    } finally {
      setSearching(false);
    }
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

  const statusKey = positionData?.status || tokenData?.status || '';
  const localizedStatus = tr.statuses[statusKey] || statusKey;
  const badgeClass = STATUS_BADGES[statusKey] || 'bg-slate-100 text-slate-700 border-slate-200';
  const positionCopy = summaryData
    ? getTrackerPositionCopy(positionData, waitingData, tr, format)
    : null;

  const formatWaitHeadline = () => {
    if (!waitingData) return '—';
    if (
      statusKey === 'CALLED' ||
      statusKey === 'READY' ||
      statusKey === 'IN_CONSULTATION'
    ) {
      return tr.immediateTurnText;
    }
    if (waitingData.estimated_waiting_minutes <= 0 && statusKey === 'WAITING') {
      return format(tr.waitMinutesText, { minutes: 0 });
    }
    if (statusKey === 'COMPLETED' || statusKey === 'CANCELLED' || statusKey === 'MISSED') {
      return '—';
    }
    return format(tr.waitMinutesText, { minutes: waitingData.estimated_waiting_minutes });
  };

  return (
    <div className="py-8 sm:py-10 max-w-3xl mx-auto px-4 sm:px-6 space-y-6">
      <div>
        <Link
          to="/"
          className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-600 hover:text-teal-700 transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{tr.backToHome}</span>
        </Link>
      </div>

      {/* Header & Single-Request Token Search */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 sm:p-8 space-y-6">
        <div className="text-center max-w-lg mx-auto space-y-2">
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            {tr.title}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500">{tr.subtitle}</p>
        </div>

        <form onSubmit={handleLookupSubmit} className="max-w-md mx-auto flex flex-col sm:flex-row gap-2">
          <div className="relative flex-grow">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
              <Search className="h-4 w-4" />
            </div>
            <input
              type="text"
              placeholder={tr.searchPlaceholder}
              value={inputToken}
              onChange={(e) => setInputToken(e.target.value)}
              className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600 text-sm text-slate-800 font-mono uppercase bg-white"
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="w-full sm:w-auto px-6 py-3 rounded-xl font-bold text-sm text-white bg-teal-600 hover:bg-teal-700 shadow-sm disabled:opacity-50 transition-colors flex items-center justify-center space-x-2"
          >
            {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            <span>{searching ? tr.searchingBtn : tr.findTokenBtn}</span>
          </button>
        </form>

        {error && (
          <div
            role="alert"
            className="max-w-lg mx-auto p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm flex items-start space-x-2.5"
          >
            <AlertCircle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Loading Indicator */}
      {loading && !summaryData && (
        <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center space-y-3 shadow-sm">
          <Loader2 className="h-9 w-9 text-teal-600 animate-spin mx-auto" />
          <p className="text-sm font-medium text-slate-500">{tr.searchingBtn}</p>
        </div>
      )}

      {/* Token Queue Details + WhatsApp Simulation */}
      {tokenData && !loading && (
        <>
          <div className="bg-white rounded-3xl border border-slate-200 shadow-lg overflow-hidden">
            {/* Top Bar */}
            <div className="px-5 sm:px-8 py-5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-4">
              <div>
                <span className="text-[11px] uppercase tracking-widest text-teal-400 font-bold block">
                  {tr.tokenNumberLabel}
                </span>
                <div className="flex items-center space-x-2.5 mt-0.5">
                  <span className="text-3xl sm:text-4xl font-black tracking-tight">
                    {tokenData.token_number}
                  </span>
                  {tokenData.priority_level > 0 && (
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-600 text-white">
                      {tr.priorityNotice}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                <div
                  className={`px-3 sm:px-3.5 py-1.5 rounded-xl border text-xs font-bold flex items-center space-x-1.5 ${badgeClass}`}
                >
                  <span className="h-2 w-2 rounded-full bg-current" />
                  <span>{localizedStatus}</span>
                </div>

                <button
                  onClick={() => fetchTokenSummaryById(tokenData.id, { silent: false })}
                  className="p-2 sm:px-3 sm:py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center space-x-1.5 transition-colors border border-slate-700"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{tr.refreshBtn}</span>
                </button>
              </div>
            </div>

            {/* Live Sync Metadata Strip */}
            <div className="px-5 sm:px-8 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
              <span className="inline-flex items-center space-x-1.5 font-medium text-teal-700">
                <span className="h-2 w-2 rounded-full bg-teal-500 animate-pulse" />
                <span>{format(tr.autoRefreshBadge, { seconds: Math.round(pollIntervalMs / 1000) })}</span>
              </span>
              {lastSyncedAt && (
                <span>
                  {format(tr.lastSyncedAt, {
                    time: formatHospitalTime(lastSyncedAt, tokenData.clinic_timezone, language),
                  })}
                </span>
              )}
            </div>

            {syncWarning && (
              <div className="mx-5 sm:mx-8 mt-4 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center space-x-2">
                <WifiOff className="h-4 w-4 text-amber-600 shrink-0" />
                <span>{tr.syncWarning}</span>
              </div>
            )}

            {/* Checkpoint 4: Queue Paused & Doctor Availability Banners */}
            {summaryData.is_queue_paused && (
              <div className="mx-5 sm:mx-8 mt-4 p-4 rounded-2xl bg-amber-50 border-2 border-amber-300 text-amber-950 flex items-start space-x-3">
                <PauseCircle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                <div className="text-xs sm:text-sm">
                  <p className="font-bold">{tr.queuePausedNotice}</p>
                  {summaryData.pause_reason && (
                    <p className="text-xs text-amber-800 mt-0.5">{summaryData.pause_reason}</p>
                  )}
                </div>
              </div>
            )}

            {summaryData.doctor_availability_status === 'DELAYED' && (
              <div className="mx-5 sm:mx-8 mt-4 p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start space-x-3">
                <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                <div className="text-xs sm:text-sm font-medium">
                  {format(tr.doctorDelayedNotice, {
                    minutes: summaryData.doctor_estimated_delay_minutes || 15,
                  })}
                </div>
              </div>
            )}

            {(summaryData.doctor_availability_status === 'UNAVAILABLE' ||
              summaryData.doctor_availability_status === 'ON_BREAK') && (
              <div className="mx-5 sm:mx-8 mt-4 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 flex items-start space-x-3">
                <AlertCircle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
                <div className="text-xs sm:text-sm font-medium">{tr.doctorUnavailableNotice}</div>
              </div>
            )}

            {/* Status Transition Attention Banners */}
            {statusKey === 'CALLED' && (
              <div className="mx-5 sm:mx-8 mt-5 p-4 rounded-2xl bg-amber-50 border-2 border-amber-300 text-amber-950 flex items-start space-x-3 shadow-xs">
                <BellRing className="h-6 w-6 text-amber-600 shrink-0 mt-0.5 animate-bounce" />
                <p className="text-xs sm:text-sm font-bold leading-relaxed">
                  {tr.youAreCalledNotice}
                </p>
              </div>
            )}

            {statusKey === 'READY' && (
              <div className="mx-5 sm:mx-8 mt-5 p-4 rounded-2xl bg-teal-50 border-2 border-teal-300 text-teal-950 flex items-start space-x-3">
                <CheckCircle2 className="h-5 w-5 text-teal-600 shrink-0 mt-0.5" />
                <p className="text-xs sm:text-sm font-bold leading-relaxed">{tr.youAreReadyNotice}</p>
              </div>
            )}

            {statusKey === 'IN_CONSULTATION' && (
              <div className="mx-5 sm:mx-8 mt-5 p-4 rounded-2xl bg-emerald-50 border-2 border-emerald-300 text-emerald-950 flex items-start space-x-3">
                <Stethoscope className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                <p className="text-xs sm:text-sm font-bold leading-relaxed">
                  {format(tr.youAreInConsultationNotice, { doctor: tokenData.doctor_name })}
                </p>
              </div>
            )}

            {statusKey === 'MISSED' && (
              <div className="mx-5 sm:mx-8 mt-5 p-4 rounded-2xl bg-rose-50 border-2 border-rose-300 text-rose-950 flex items-start space-x-3">
                <AlertCircle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
                <p className="text-xs sm:text-sm font-bold leading-relaxed">{tr.tokenMissedNotice}</p>
              </div>
            )}

            {statusKey === 'CANCELLED' && (
              <div className="mx-5 sm:mx-8 mt-5 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 flex items-start space-x-3">
                <AlertCircle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
                <p className="text-xs sm:text-sm font-semibold leading-relaxed">
                  {tr.tokenCancelledNotice}
                </p>
              </div>
            )}

            {/* Queue Metrics */}
            <div className="p-5 sm:p-8 space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-5 rounded-2xl bg-teal-50 border border-teal-200 flex items-start justify-between">
                  <div className="min-w-0">
                    <span className="text-xs uppercase tracking-wider font-bold text-teal-800 block">
                      {tr.queuePositionLabel}
                    </span>
                    <div className="text-xl sm:text-2xl font-black text-slate-900 mt-1 break-words">
                      {positionCopy?.headline}
                    </div>
                    {positionCopy?.subtext && (
                      <p className="text-xs text-teal-800 font-medium mt-1 leading-relaxed">
                        {positionCopy.subtext}
                      </p>
                    )}
                  </div>
                  <div className="h-10 w-10 rounded-xl bg-teal-600 text-white flex items-center justify-center shadow-xs shrink-0 ml-2">
                    <User className="h-5 w-5" />
                  </div>
                </div>

                <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 flex items-start justify-between">
                  <div className="min-w-0">
                    <span className="text-xs uppercase tracking-wider font-bold text-slate-500 block">
                      {tr.estimatedWaitLabel}
                    </span>
                    <div className="text-xl sm:text-2xl font-black text-slate-900 mt-1">
                      {formatWaitHeadline()}
                    </div>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                      {waitingData?.calculation_basis === 'HISTORICAL_AVERAGE'
                        ? tr.historicalAvgLabel
                        : format(tr.defaultDurationLabel, {
                            minutes: waitingData?.consultation_duration_assumed_mins || 10,
                          })}
                      {waitingData?.is_consultation_in_progress && statusKey === 'WAITING'
                        ? ` • ${tr.activeConsultInProgress}`
                        : ''}
                    </p>
                  </div>
                  <div className="h-10 w-10 rounded-xl bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 ml-2">
                    <Clock className="h-5 w-5" />
                  </div>
                </div>
              </div>

              {/* Hospital Context Info */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-sm">
                <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200 flex items-center space-x-3">
                  <Building2 className="h-5 w-5 text-teal-600 shrink-0" />
                  <div>
                    <span className="text-[11px] text-slate-500 block">{tr.hospitalCard}</span>
                    <span className="font-bold text-slate-900">{tokenData.clinic_name}</span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200 flex items-center space-x-3">
                  <Clock className="h-5 w-5 text-teal-600 shrink-0" />
                  <div>
                    <span className="text-[11px] text-slate-500 block">{tr.deptCard}</span>
                    <span className="font-bold text-slate-900">
                      {tokenData.department_name} ({tokenData.department_code})
                    </span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200 flex items-center space-x-3">
                  <Stethoscope className="h-5 w-5 text-teal-600 shrink-0" />
                  <div>
                    <span className="text-[11px] text-slate-500 block">{tr.doctorCard}</span>
                    <span className="font-bold text-slate-900">{tokenData.doctor_name}</span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200 flex items-center space-x-3">
                  <Clock className="h-5 w-5 text-teal-600 shrink-0" />
                  <div>
                    <span className="text-[11px] text-slate-500 block">{tr.registeredAtCard}</span>
                    <span className="font-bold text-slate-900 text-xs">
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
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start space-x-2.5 leading-relaxed">
                <Info className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  <strong>{tr.advisoryImportant}</strong> {tr.advisoryBody}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs">
                <Link to="/register" className="text-teal-700 font-semibold hover:underline">
                  &larr; {tr.backToRegistration}
                </Link>
                <Link
                  to={`/whatsapp/${tokenData.id}`}
                  className="inline-flex items-center space-x-1.5 text-emerald-700 font-bold hover:underline"
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>{tr.openWhatsappFeed}</span>
                </Link>
              </div>
            </div>
          </div>

          {/* Live Event-Driven Simulated WhatsApp Notification Thread */}
          <WhatsAppFeedPanel
            tokenId={tokenData.id}
            timezone={tokenData.clinic_timezone || 'Asia/Kolkata'}
            compact
          />
        </>
      )}

      {!tokenData && !loading && !searching && (
        <div className="bg-slate-50 rounded-3xl border border-slate-200 border-dashed p-10 text-center space-y-3">
          <Clock className="h-10 w-10 text-slate-300 mx-auto" />
          <h3 className="text-sm font-bold text-slate-700">{tr.emptyPromptTitle}</h3>
          <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
            {tr.emptyPromptDesc}
          </p>
        </div>
      )}
    </div>
  );
};

export default QueueStatusPage;
