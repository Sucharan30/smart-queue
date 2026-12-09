import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { 
  getTokenDetails, 
  getTokenPosition, 
  getTokenWaitingTime,
  getRegistrations,
  parseApiError 
} from '../services/api';
import { formatHospitalDateTime, formatHospitalTime } from '../utils/datetime';
import { 
  Search, 
  CheckCircle2, 
  AlertCircle, 
  Loader2, 
  RefreshCw, 
  Stethoscope, 
  ArrowLeft,
  ShieldAlert,
  BellRing
} from 'lucide-react';

const QueueStatusPage = () => {
  const { tokenId: routeTokenId } = useParams();
  const [searchParams] = useSearchParams();
  const queryToken = searchParams.get('token');

  const [inputToken, setInputToken] = useState(queryToken || '');
  const [activeTokenId, setActiveTokenId] = useState(routeTokenId || null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [tokenData, setTokenData] = useState(null);
  const [positionData, setPositionData] = useState(null);
  const [waitingData, setWaitingData] = useState(null);
  const [lastRefreshed, setLastRefreshed] = useState(null);

  const fetchQueueStatus = useCallback(async (idToFetch) => {
    if (!idToFetch) return;
    setLoading(true);
    setError(null);
    try {
      const [details, pos, wait] = await Promise.all([
        getTokenDetails(idToFetch),
        getTokenPosition(idToFetch),
        getTokenWaitingTime(idToFetch),
      ]);

      setTokenData(details);
      setPositionData(pos);
      setWaitingData(wait);
      setLastRefreshed(new Date());
    } catch (err) {
      const parsed = parseApiError(err, 'Could not find queue token. Please check the token ID or number.');
      setError(parsed.message);
      setTokenData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const handleLookupByNumber = useCallback(async (tokenString) => {
    const trimmed = tokenString.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);

    const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed);
    if (isUUID) {
      setActiveTokenId(trimmed);
      fetchQueueStatus(trimmed);
      return;
    }

    try {
      const result = await getRegistrations({ page: 1, page_size: 50 });
      const matched = result.items.find(
        (item) => item.token_number.toLowerCase() === trimmed.toLowerCase()
      );

      if (matched) {
        setActiveTokenId(matched.token_id);
        fetchQueueStatus(matched.token_id);
      } else {
        setError(`No active queue token found matching '${trimmed}'. Please check your token receipt.`);
        setLoading(false);
      }
    } catch (err) {
      const parsed = parseApiError(err, 'Unable to search queue registry.');
      setError(parsed.message);
      setLoading(false);
    }
  }, [fetchQueueStatus]);

  useEffect(() => {
    if (routeTokenId) {
      setActiveTokenId(routeTokenId);
      fetchQueueStatus(routeTokenId);
    } else if (queryToken) {
      handleLookupByNumber(queryToken);
    }
  }, [routeTokenId, queryToken, fetchQueueStatus, handleLookupByNumber]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    if (inputToken) {
      handleLookupByNumber(inputToken);
    }
  };

  const renderStatusBadge = (status) => {
    switch (status) {
      case 'WAITING':
        return (
          <span className="inline-flex px-3.5 py-1.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300 items-center space-x-1.5">
            <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
            <span>Waiting in Queue</span>
          </span>
        );
      case 'CALLED':
        return (
          <span className="inline-flex px-3.5 py-1.5 rounded-full text-xs font-bold bg-blue-100 text-blue-800 border border-blue-300 items-center space-x-1.5">
            <BellRing className="h-3.5 w-3.5 text-blue-600" />
            <span>CALLED — Proceed to Desk</span>
          </span>
        );
      case 'READY':
        return (
          <span className="inline-flex px-3.5 py-1.5 rounded-full text-xs font-bold bg-teal-100 text-teal-800 border border-teal-300 items-center space-x-1.5">
            <span className="h-2 w-2 rounded-full bg-teal-600" />
            <span>Ready for Doctor</span>
          </span>
        );
      case 'IN_CONSULTATION':
        return (
          <span className="inline-flex px-3.5 py-1.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 items-center space-x-1.5">
            <Stethoscope className="h-3.5 w-3.5 text-emerald-600" />
            <span>In Consultation with Doctor</span>
          </span>
        );
      case 'COMPLETED':
        return (
          <span className="inline-flex px-3.5 py-1.5 rounded-full text-xs font-bold bg-slate-100 text-slate-700 border border-slate-300 items-center space-x-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            <span>Consultation Completed</span>
          </span>
        );
      case 'CANCELLED':
        return (
          <span className="inline-flex px-3.5 py-1.5 rounded-full text-xs font-bold bg-rose-100 text-rose-800 border border-rose-300">
            Token Cancelled
          </span>
        );
      default:
        return (
          <span className="inline-flex px-3.5 py-1.5 rounded-full text-xs font-bold bg-slate-100 text-slate-800">
            {status}
          </span>
        );
    }
  };

  return (
    <div className="py-8 sm:py-10 max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6 sm:space-y-8">
      <div className="flex items-center justify-between">
        <Link
          to="/"
          className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-600 hover:text-teal-700 transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Home</span>
        </Link>

        {activeTokenId && (
          <button
            onClick={() => fetchQueueStatus(activeTokenId)}
            disabled={loading}
            className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-teal-700 bg-teal-50 hover:bg-teal-100 transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Status</span>
          </button>
        )}
      </div>

      {/* Token Search Bar */}
      <div className="bg-white p-5 sm:p-6 rounded-3xl border border-slate-200 shadow-xs">
        <h1 className="text-lg sm:text-xl font-black text-slate-900 mb-1">Live Queue Token Tracker</h1>
        <p className="text-xs text-slate-500 mb-4">
          Enter your token number or receipt reference to view your live queue position and estimated wait.
        </p>

        <form onSubmit={handleSearchSubmit} className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-grow">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
              <Search className="h-4 w-4" />
            </div>
            <input
              type="text"
              placeholder="Enter Token Number (e.g. GM-001) or Token ID"
              value={inputToken}
              onChange={(e) => setInputToken(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600 text-sm text-slate-800"
            />
          </div>
          <button
            type="submit"
            disabled={loading || !inputToken.trim()}
            className="px-6 py-2.5 rounded-xl text-xs sm:text-sm font-bold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 transition-colors flex items-center justify-center space-x-2 shadow-xs"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <span>Search Token</span>}
          </button>
        </form>
      </div>

      {/* Error Alert */}
      {error && (
        <div role="alert" className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-sm flex items-start space-x-3">
          <AlertCircle className="h-5 w-5 text-rose-600 flex-shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-xs">Lookup Notice</p>
            <p className="text-xs text-rose-700 mt-0.5">{error}</p>
          </div>
        </div>
      )}

      {/* Main Queue Status Card */}
      {tokenData && (
        <div className="space-y-6">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-md overflow-hidden">
            <div className="px-5 sm:px-8 py-5 border-b border-slate-100 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="text-xs font-bold text-teal-800 uppercase tracking-wider block">
                  {tokenData.department_name} ({tokenData.department_code})
                </span>
                <span className="text-sm font-semibold text-slate-900">
                  {tokenData.clinic_name} &bull; {tokenData.doctor_name}
                </span>
              </div>
              <div>
                {renderStatusBadge(tokenData.status)}
              </div>
            </div>

            <div className="p-5 sm:p-8">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-center">
                <div className="p-5 sm:p-6 rounded-2xl bg-teal-50/50 border border-teal-200 flex flex-col justify-center">
                  <span className="text-xs uppercase tracking-widest font-bold text-teal-800">
                    Your Token
                  </span>
                  <div className="text-4xl sm:text-5xl font-black text-slate-900 tracking-tight my-1">
                    {tokenData.token_number}
                  </div>
                  <span className="text-xs text-slate-500 font-medium">
                    Patient: {tokenData.patient_name}
                  </span>
                </div>

                <div className="p-5 sm:p-6 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col justify-center">
                  <span className="text-xs uppercase tracking-widest font-bold text-slate-600">
                    Queue Position
                  </span>
                  <div className="text-4xl sm:text-5xl font-black text-slate-900 tracking-tight my-1">
                    {positionData?.queue_position !== null ? `#${positionData?.queue_position}` : '—'}
                  </div>
                  <span className="text-xs text-slate-600 font-medium">
                    {positionData?.position_display === '1'
                      ? 'You are next in line'
                      : positionData?.position_display === 'In consultation'
                      ? 'Currently in consultation'
                      : positionData?.position_display === 'Called'
                      ? 'Called to consultation desk'
                      : positionData?.position_display === 'Ready'
                      ? 'Ready at consultation desk'
                      : `${positionData?.patients_ahead ?? 0} patient(s) ahead`}
                  </span>
                </div>

                <div className="p-5 sm:p-6 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col justify-center">
                  <span className="text-xs uppercase tracking-widest font-bold text-slate-600">
                    Estimated Wait
                  </span>
                  <div className="text-4xl sm:text-5xl font-black text-teal-700 tracking-tight my-1">
                    {waitingData ? `~${waitingData.estimated_waiting_minutes}` : '—'}
                    <span className="text-base font-semibold text-slate-500 ml-1">mins</span>
                  </div>
                  <span className="text-xs text-slate-500 font-medium">
                    {waitingData?.is_consultation_in_progress
                      ? 'Doctor actively consulting'
                      : 'Approximate clinical pace'}
                  </span>
                </div>
              </div>

              {/* Lifecycle Progress Visualizer - 375px safe responsive columns */}
              <div className="mt-8 pt-6 border-t border-slate-100">
                <span className="text-xs font-bold text-slate-700 block mb-4">
                  Consultation Journey Progression
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center text-xs">
                  <div className={`p-2.5 rounded-xl border ${tokenData.status ? 'bg-teal-50 border-teal-300 text-teal-900 font-bold' : 'bg-slate-50 border-slate-200 text-slate-400'}`}>
                    <span>1. Registered</span>
                  </div>
                  <div className={`p-2.5 rounded-xl border ${['CALLED', 'READY', 'IN_CONSULTATION', 'COMPLETED'].includes(tokenData.status) ? 'bg-teal-50 border-teal-300 text-teal-900 font-bold' : 'bg-slate-50 border-slate-200 text-slate-400'}`}>
                    <span>2. Called</span>
                  </div>
                  <div className={`p-2.5 rounded-xl border ${['READY', 'IN_CONSULTATION', 'COMPLETED'].includes(tokenData.status) ? 'bg-teal-50 border-teal-300 text-teal-900 font-bold' : 'bg-slate-50 border-slate-200 text-slate-400'}`}>
                    <span>3. Present</span>
                  </div>
                  <div className={`p-2.5 rounded-xl border ${['IN_CONSULTATION', 'COMPLETED'].includes(tokenData.status) ? 'bg-teal-50 border-teal-300 text-teal-900 font-bold' : 'bg-slate-50 border-slate-200 text-slate-400'}`}>
                    <span>4. Doctor Visit</span>
                  </div>
                  <div className={`p-2.5 rounded-xl border col-span-2 sm:col-span-1 ${tokenData.status === 'COMPLETED' ? 'bg-emerald-50 border-emerald-300 text-emerald-900 font-bold' : 'bg-slate-50 border-slate-200 text-slate-400'}`}>
                    <span>5. Completed</span>
                  </div>
                </div>
              </div>

              {/* Mandatory Advisory Notice Box */}
              <div className="mt-6 p-4 rounded-2xl bg-amber-50/80 border border-amber-200 text-amber-900 text-xs flex items-start space-x-3">
                <ShieldAlert className="h-5 w-5 text-amber-700 flex-shrink-0 mt-0.5" />
                <div className="leading-relaxed">
                  <p className="font-bold text-amber-900 mb-0.5">Important Patient Advisory:</p>
                  <span>
                    Waiting-time estimates are approximate guidelines and vary based on individual medical care requirements. 
                    <strong> Please remain in the hospital waiting hall and listen for staff announcements. Do not leave the hospital premises</strong>, as turns advance quickly.
                  </span>
                </div>
              </div>

              <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[11px] text-slate-400">
                <span>
                  Registered: {formatHospitalDateTime(tokenData.registration_time, tokenData.clinic_timezone)}
                </span>
                {lastRefreshed && (
                  <span>Last updated: {formatHospitalTime(lastRefreshed, tokenData.clinic_timezone)}</span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default QueueStatusPage;
