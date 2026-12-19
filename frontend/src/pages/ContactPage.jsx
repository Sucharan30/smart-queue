import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Building2, Info } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

const ContactPage = () => {
  const { dict } = useI18n();
  const page = dict.pages.contact;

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
            <Building2 className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900">{page.title}</h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">{page.subtitle}</p>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start space-x-2.5">
          <Info className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <span>{page.disclaimer}</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {page.cards.map((card) => (
            <div key={card.label} className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1">
              <span className="text-[11px] uppercase tracking-wider font-bold text-slate-500 block">
                {card.label}
              </span>
              <span className="text-sm font-bold text-slate-900 block">{card.value}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default ContactPage;
