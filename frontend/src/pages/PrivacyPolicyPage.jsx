import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

const PrivacyPolicyPage = () => {
  const { dict } = useI18n();
  const page = dict.pages.privacy;

  return (
    <div className="py-10 sm:py-14 max-w-3xl mx-auto px-4 sm:px-6 space-y-6">
      <Link
        to="/"
        className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>{dict.pages.backToHome}</span>
      </Link>

      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs p-6 sm:p-8 space-y-6">
        <div className="flex items-start space-x-3 border-b border-slate-100 dark:border-slate-800 pb-5">
          <div className="h-10 w-10 rounded-lg bg-teal-50 dark:bg-teal-900/40 border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100">{page.title}</h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">{page.subtitle}</p>
          </div>
        </div>

        <div className="space-y-5">
          {page.sections.map((section) => (
            <section key={section.heading} className="space-y-1.5">
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">{section.heading}</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{section.body}</p>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};

export default PrivacyPolicyPage;
