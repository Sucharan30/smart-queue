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
        className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-600 hover:text-teal-700"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>{dict.pages.backToHome}</span>
      </Link>

      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 sm:p-10 space-y-6">
        <div className="flex items-start space-x-3 border-b border-slate-100 pb-5">
          <div className="h-11 w-11 rounded-2xl bg-teal-50 border border-teal-200 text-teal-700 flex items-center justify-center shrink-0">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900">{page.title}</h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">{page.subtitle}</p>
          </div>
        </div>

        <div className="space-y-5">
          {page.sections.map((section) => (
            <section key={section.heading} className="space-y-1.5">
              <h2 className="text-base font-bold text-slate-900">{section.heading}</h2>
              <p className="text-sm text-slate-600 leading-relaxed">{section.body}</p>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};

export default PrivacyPolicyPage;
