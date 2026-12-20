import React from 'react';
import { Link } from 'react-router-dom';
import { FileQuestion, UserPlus, Home } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

const NotFoundPage = () => {
  const { dict } = useI18n();
  const nf = dict.notFound || {};

  return (
    <div className="py-16 sm:py-24 max-w-xl mx-auto px-4 sm:px-6 text-center space-y-6">
      <div className="inline-flex items-center justify-center h-14 w-14 rounded-xl bg-teal-50 dark:bg-teal-900/40 border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300 mx-auto">
        <FileQuestion className="h-7 w-7" />
      </div>

      <div className="space-y-2">
        <span className="text-xs font-bold uppercase tracking-widest text-teal-700 dark:text-teal-400 block">
          {nf.tag || 'Page Not Found (404)'}
        </span>
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
          {nf.title || "We couldn't find that page"}
        </h1>
        <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
          {nf.desc || 'The page you requested does not exist or may have been moved. Use one of the options below to continue.'}
        </p>
      </div>

      <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
        <Link
          to="/"
          className="w-full sm:w-auto px-6 py-3 rounded-lg font-semibold text-sm text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 transition-colors flex items-center justify-center space-x-2"
        >
          <Home className="h-4 w-4" />
          <span>{nf.homeBtn || 'Return to Homepage'}</span>
        </Link>

        <Link
          to="/register"
          className="w-full sm:w-auto px-6 py-3 rounded-lg font-semibold text-sm text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center justify-center space-x-2"
        >
          <UserPlus className="h-4 w-4 text-teal-600 dark:text-teal-400" />
          <span>{nf.regBtn || 'Patient Registration'}</span>
        </Link>
      </div>
    </div>
  );
};

export default NotFoundPage;
