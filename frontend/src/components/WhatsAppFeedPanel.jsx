import React, { useState, useEffect, useCallback } from 'react';
import {
  MessageSquare,
  CheckCheck,
  AlertTriangle,
  Clock,
  RefreshCw,
  Loader2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { getTokenNotifications, updateWhatsAppConsent, parseApiError } from '../services/api';
import { formatHospitalTime } from '../utils/datetime';
import { useI18n } from '../i18n/I18nContext';

const DELIVERY_STATUS_UI = {
  SIMULATED: { labelKey: 'SIMULATED', label: 'Simulated (Demo)', badge: 'bg-indigo-100 dark:bg-indigo-900/50 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-800', ticks: true },
  DELIVERED: { labelKey: 'DELIVERED', label: 'Delivered', badge: 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800', ticks: true },
  READ: { labelKey: 'READ', label: 'Read', badge: 'bg-teal-100 dark:bg-teal-900/60 text-teal-900 dark:text-teal-200 border-teal-300 dark:border-teal-700', ticks: true },
  SENT: { labelKey: 'SENT', label: 'Sent', badge: 'bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-200 border-sky-200 dark:border-sky-800', ticks: true },
  QUEUED: { labelKey: 'QUEUED', label: 'Queued', badge: 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800', ticks: false },
  FAILED: { labelKey: 'FAILED', label: 'Failed', badge: 'bg-rose-100 dark:bg-rose-900/50 text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800', ticks: false },
  SKIPPED_NO_CONSENT: { labelKey: 'SKIPPED_NO_CONSENT', label: 'Skipped (No Opt-In)', badge: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700', ticks: false },
  GENERATED: { labelKey: 'QUEUED', label: 'Generated', badge: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700', ticks: false },
};

const WhatsAppFeedPanel = ({ tokenId, timezone = 'Asia/Kolkata', compact = false }) => {
  const { language, dict, format } = useI18n();
  const wa = dict.whatsapp || {};
  const tr = dict.tracker || {};

  const [feed, setFeed] = useState(null);
  const [loading, setLoading] = useState(true);
  const [updatingConsent, setUpdatingConsent] = useState(false);
  const [error, setError] = useState(null);

  const loadFeed = useCallback(async ({ silent = false } = {}) => {
    if (!tokenId) return;
    if (!silent) setLoading(true);
    try {
      const data = await getTokenNotifications(tokenId);
      setFeed(data);
      setError(null);
    } catch (err) {
      const parsed = parseApiError(err);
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

  const handleToggleConsent = async () => {
    if (!tokenId || updatingConsent) return;
    const nextVal = !(feed?.whatsapp_opt_in);
    setUpdatingConsent(true);
    try {
      const res = await updateWhatsAppConsent(tokenId, nextVal);
      setFeed((prev) =>
        prev
          ? {
              ...prev,
              whatsapp_opt_in: res.whatsapp_opt_in,
              whatsapp_consent_updated_at: res.whatsapp_consent_updated_at,
            }
          : prev
      );
      setError(null);
    } catch (err) {
      const parsed = parseApiError(err);
      setError(parsed.message);
    } finally {
      setUpdatingConsent(false);
    }
  };

  const isOptedIn = Boolean(feed?.whatsapp_opt_in);

  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
      {/* Header matching calm WhatsApp hospital tone */}
      <div className="bg-emerald-800 dark:bg-emerald-950 text-white px-5 py-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center space-x-3 min-w-0">
          <div className="h-9 w-9 rounded-full bg-emerald-700 flex items-center justify-center shrink-0">
            <MessageSquare className="h-4 w-4 text-white" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold truncate">
              {wa.channelHeader || 'Hospital OPD Queue Alerts'} {feed?.token_number ? `• ${feed.token_number}` : ''}
            </h3>
            <p className="text-[11px] text-emerald-100 truncate">
              {feed?.simulation_banner || wa.simulationBanner}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => loadFeed({ silent: false })}
          className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold flex items-center space-x-1 shrink-0"
          title={wa.refreshMessages || 'Refresh'}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          {!compact && <span>{wa.refreshMessages || 'Refresh'}</span>}
        </button>
      </div>

      {/* Provider Banner + WhatsApp Opt-In / Opt-Out Consent Bar */}
      {feed?.is_simulation === false ? (
        <div className="px-5 py-2.5 bg-teal-50 dark:bg-teal-950/40 border-b border-teal-200 dark:border-teal-800/70 text-teal-950 dark:text-teal-200 text-[11px] font-medium flex items-center space-x-2">
          <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0" />
          <span>{wa.liveBanner || feed?.simulation_banner}</span>
        </div>
      ) : (
        <div className="px-5 py-2.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800/70 text-amber-950 dark:text-amber-200 text-[11px] font-medium flex items-center space-x-2">
          <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>{wa.simulationBanner || feed?.simulation_banner}</span>
        </div>
      )}

      {feed && (
        <div className="px-5 py-3 bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start space-x-2 text-xs">
            <ShieldCheck
              className={`h-4 w-4 shrink-0 mt-0.5 ${
                isOptedIn ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
              }`}
            />
            <div>
              <p className="font-semibold text-slate-800 dark:text-slate-100">
                {isOptedIn
                  ? wa.consentOptInActive || tr.whatsappOptedIn || 'WhatsApp Alerts Active'
                  : wa.consentOptInInactive || tr.whatsappOptedOut || 'WhatsApp Alerts Opted Out'}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {wa.consentNote || 'Opting out does not affect your queue position.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleToggleConsent}
            disabled={updatingConsent}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap disabled:opacity-50 ${
              isOptedIn
                ? 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                : 'border-emerald-600 bg-emerald-700 hover:bg-emerald-800 text-white'
            }`}
          >
            {updatingConsent
              ? tr.whatsappUpdating || 'Updating...'
              : isOptedIn
              ? wa.optOutAction || tr.whatsappOptOutBtn || 'Opt Out'
              : wa.optInAction || tr.whatsappOptInBtn || 'Enable Opt-In'}
          </button>
        </div>
      )}

      {/* Chat Viewport */}
      <div className="bg-slate-100/80 dark:bg-slate-950 p-4 sm:p-5 space-y-3 min-h-[200px] max-h-[420px] overflow-y-auto">
        {loading && !feed && (
          <div className="py-10 text-center space-y-2 text-slate-500 dark:text-slate-400">
            <Loader2 className="h-6 w-6 animate-spin mx-auto text-emerald-700 dark:text-emerald-400" />
          </div>
        )}

        {error && !feed && (
          <div className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex items-center space-x-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {feed && feed.notifications.length === 0 && (
          <div className="py-8 text-center space-y-1">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">{wa.emptyTitle || 'No notifications recorded yet'}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{wa.emptyDesc || ''}</p>
          </div>
        )}

        {feed &&
          feed.notifications.map((item) => {
            const statusMeta = DELIVERY_STATUS_UI[item.delivery_status] || DELIVERY_STATUS_UI.GENERATED;
            const localizedStatus =
              (wa.deliveryStatuses && wa.deliveryStatuses[item.delivery_status]) || statusMeta.label;
            const localizedType =
              (wa.messageTypes && wa.messageTypes[item.message_type]) ||
              item.message_type.replace(/_/g, ' ');
            const attemptCount = item.attempts?.length || (item.retry_count || 0) + 1;

            return (
              <div
                key={item.id}
                className="bg-white dark:bg-slate-900 rounded-xl rounded-tl-xs border border-slate-200 dark:border-slate-800 p-3.5 sm:p-4 shadow-xs space-y-2 max-w-xl"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-900/40 px-2 py-0.5 rounded border border-teal-200 dark:border-teal-800">
                    {localizedType}
                  </span>
                  <div className="flex items-center space-x-1.5">
                    <span className="text-[10px] font-mono text-slate-400 uppercase">
                      {item.language}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${statusMeta.badge}`}
                    >
                      {localizedStatus}
                    </span>
                  </div>
                </div>

                <p className="text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                  {item.message_content}
                </p>

                {item.error_message && (
                  <p className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 rounded-lg px-2.5 py-1.5">
                    {item.error_message}
                  </p>
                )}

                <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 pt-1">
                  <span>
                    <span className="font-mono">{item.recipient_masked || ''}</span> &bull;{' '}
                    {format(wa.attemptedDeliveries || 'Attempts: {count}/{max}', {
                      count: attemptCount,
                      max: (item.max_retries || 3) + 1,
                    })}
                  </span>
                  <span className="inline-flex items-center space-x-1">
                    <Clock className="h-3 w-3" />
                    <span>{formatHospitalTime(item.created_at, timezone, language)}</span>
                    {statusMeta.ticks && <CheckCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 ml-1" />}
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
