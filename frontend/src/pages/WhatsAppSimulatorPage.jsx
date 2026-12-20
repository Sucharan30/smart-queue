import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import WhatsAppFeedPanel from '../components/WhatsAppFeedPanel';
import { useI18n } from '../i18n/I18nContext';
import { useAuth } from '../context/AuthContext';
import { isDemoSimulatorEnabled } from '../utils/appMode';

const WhatsAppSimulatorPage = () => {
  const { tokenId } = useParams();
  const { dict } = useI18n();
  const { isAuthenticated } = useAuth();
  const wa = dict.whatsapp || {};
  const allowSimulator = isDemoSimulatorEnabled() || isAuthenticated;

  return (
    <div className="py-8 sm:py-10 max-w-2xl mx-auto px-4 sm:px-6 space-y-5">
      <div className="flex items-center justify-between">
        <Link
          to={tokenId ? `/track/${tokenId}` : '/track'}
          className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{wa.backToTracker || 'Back to Token Tracker'}</span>
        </Link>
      </div>

      {allowSimulator ? (
        <WhatsAppFeedPanel tokenId={tokenId} />
      ) : (
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-slate-800 text-teal-700 dark:text-teal-400 flex items-center justify-center mx-auto">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">
            {wa.simulatorDisabledTitle || 'WhatsApp Simulation Unavailable'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
            {wa.simulatorDisabledDesc ||
              'Public views show live WhatsApp delivery status only. Hospital staff can review full delivery logs from the Operations Console.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Link
              to={tokenId ? `/track/${tokenId}` : '/track'}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white"
            >
              {wa.backToTracker || 'Back to Token Tracker'}
            </Link>
            <Link
              to="/staff/login"
              className="px-4 py-2 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {wa.staffLoginBtn || 'Staff Sign In'}
            </Link>
          </div>
        </div>
      )}
    </div>
  );
};

export default WhatsAppSimulatorPage;
