import React, { useState, useEffect, useCallback } from 'react';
import {
  MessageSquare,
  CheckCheck,
  AlertTriangle,
  Clock,
  RefreshCw,
  Loader2,
  ShieldAlert,
} from 'lucide-react';
import { getTokenNotifications, parseApiError } from '../services/api';
import { formatHospitalTime } from '../utils/datetime';
import { useI18n } from '../i18n/I18nContext';

const DELIVERY_STATUS_UI = {
  SIMULATED: { label: 'Simulated', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200', ticks: true },
  DELIVERED: { label: 'Delivered', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200', ticks: true },
  SENT: { label: 'Sent', badge: 'bg-sky-100 text-sky-800 border-sky-200', ticks: true },
  QUEUED: { label: 'Queued', badge: 'bg-amber-100 text-amber-800 border-amber-200', ticks: false },
  FAILED: { label: 'Delivery Failed', badge: 'bg-rose-100 text-rose-800 border-rose-200', ticks: false },
  GENERATED: { label: 'Generated', badge: 'bg-slate-100 text-slate-700 border-slate-200', ticks: false },
};

const WhatsAppFeedPanel = ({ tokenId, timezone = 'Asia/Kolkata', compact = false }) => {
  const { language } = useI18n();
  const [feed, setFeed] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadFeed = useCallback(async ({ silent = false } = {}) => {
    if (!tokenId) return;
    if (!silent) setLoading(true);
    try {
      const data = await getTokenNotifications(tokenId);
      setFeed(data);
      setError(null);
    } catch (err) {
      const parsed = parseApiError(err, 'Unable to load simulated WhatsApp log.');
      setError(parsed.message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [tokenId]);

  useEffect(() => {
    loadFeed({ silent: false });
    const interval = setInterval(() => loadFeed({ silent: true }), 8000);
    return () => clearInterval(interval);
  }, [loadFeed]);

  return (
    <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
      {/* Header matching WhatsApp hospital desk tone */}
      <div className="bg-emerald-800 text-white px-5 py-4 flex items-center justify-between gap-3">
        <div className="flex items-center space-x-3 min-w-0">
          <div className="h-10 w-10 rounded-full bg-emerald-600 flex items-center justify-center shrink-0">
            <MessageSquare className="h-5 w-5 text-white" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold truncate">
              Hospital Queue Updates {feed?.token_number ? `• ${feed.token_number}` : ''}
            </h3>
            <p className="text-[11px] text-emerald-100 truncate">
              {feed?.simulation_banner || 'WhatsApp Simulation — No real message sent.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => loadFeed({ silent: false })}
          className="p-2 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold flex items-center space-x-1 shrink-0"
          title="Refresh Notification Feed"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          {!compact && <span>Sync</span>}
        </button>
      </div>

      {/* Mandatory Simulation Disclaimer */}
      <div className="px-5 py-2.5 bg-amber-50 border-b border-amber-200 text-amber-950 text-[11px] font-semibold flex items-center space-x-2">
        <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0" />
        <span>
          {feed?.simulation_banner || 'WhatsApp Simulation — No real message sent.'} Messages reflect live recorded events from notification logs.
        </span>
      </div>

      {/* Chat Viewport */}
      <div className="bg-slate-100/80 p-4 sm:p-5 space-y-3 min-h-[220px] max-h-[420px] overflow-y-auto">
        {loading && !feed && (
          <div className="py-10 text-center space-y-2 text-slate-500">
            <Loader2 className="h-6 w-6 animate-spin mx-auto text-emerald-700" />
            <p className="text-xs">Loading message history...</p>
          </div>
        )}

        {error && !feed && (
          <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center space-x-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {feed && feed.notifications.length === 0 && (
          <div className="py-10 text-center text-xs text-slate-500">
            No notification events recorded yet for this token.
          </div>
        )}

        {feed &&
          feed.notifications.map((item) => {
            const statusMeta = DELIVERY_STATUS_UI[item.delivery_status] || DELIVERY_STATUS_UI.GENERATED;
            return (
              <div
                key={item.id}
                className="bg-white rounded-2xl rounded-tl-sm border border-slate-200/90 p-3.5 sm:p-4 shadow-xs space-y-2 max-w-xl"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800 bg-teal-50 px-2 py-0.5 rounded-full border border-teal-200">
                    {item.message_type.replace(/_/g, ' ')}
                  </span>
                  <div className="flex items-center space-x-1.5">
                    <span className="text-[10px] font-mono text-slate-400 uppercase">
                      {item.language}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusMeta.badge}`}
                    >
                      {statusMeta.label}
                    </span>
                  </div>
                </div>

                <p className="text-xs sm:text-sm text-slate-800 leading-relaxed whitespace-pre-line">
                  {item.message_content}
                </p>

                {item.error_message && (
                  <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                    {item.error_message}
                  </p>
                )}

                <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1">
                  <span>
                    To: <span className="font-mono">{item.recipient_masked || 'Patient'}</span> &bull; Attempts: {item.attempts?.length || item.retry_count || 1}
                  </span>
                  <span className="inline-flex items-center space-x-1">
                    <Clock className="h-3 w-3" />
                    <span>{formatHospitalTime(item.created_at, timezone, language)}</span>
                    {statusMeta.ticks && <CheckCheck className="h-3.5 w-3.5 text-emerald-600 ml-1" />}
                  </span>
                </div>
              </div>
            );
          })}
      </div>
    </div>
  );
};

export default WhatsAppFeedPanel;
