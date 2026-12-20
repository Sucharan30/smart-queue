import React from 'react';
import { useI18n } from '../i18n/I18nContext';
import { Link } from 'react-router-dom';
import { HeartPulse, Clock, ShieldCheck, Mail, MapPin, Phone } from 'lucide-react';

const Footer = () => {
  const { dict, format } = useI18n();
  const f = dict.footer;
  return (
    <footer className="bg-slate-900 dark:bg-slate-950 text-slate-300 border-t border-slate-800 dark:border-slate-800/80 mt-auto">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 lg:py-14">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8 lg:gap-12">
          {/* Brand & Purpose */}
          <div className="space-y-3 lg:col-span-1">
            <div className="flex items-center space-x-2.5 text-white">
              <div className="h-9 w-9 rounded-lg bg-teal-700 flex items-center justify-center text-white">
                <HeartPulse className="h-5 w-5" />
              </div>
              <span className="text-lg font-bold tracking-tight">{dict.brand.title}</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              {f.description}
            </p>
            <div className="flex items-center space-x-2 text-xs text-teal-400 font-medium pt-1">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span>{f.tagline}</span>
            </div>
          </div>

          {/* Patient Services */}
          <div>
            <h4 className="text-xs uppercase font-bold text-slate-200 tracking-wider mb-3">
              {f.patientServicesTitle}
            </h4>
            <ul className="space-y-2 text-xs">
              <li>
                <Link to="/register" className="text-slate-400 hover:text-teal-400 transition-colors">
                  {f.walkInReg}
                </Link>
              </li>
              <li>
                <Link to="/track" className="text-slate-400 hover:text-teal-400 transition-colors">
                  {f.liveTokenTracker}
                </Link>
              </li>
              <li>
                <a href="/#how-it-works" className="text-slate-400 hover:text-teal-400 transition-colors">
                  {f.patientJourneyGuide}
                </a>
              </li>
              <li>
                <a href="/#problem" className="text-slate-400 hover:text-teal-400 transition-colors">
                  {f.waitingUncertainty}
                </a>
              </li>
            </ul>
          </div>

          {/* Hospital Staff & Institutional */}
          <div>
            <h4 className="text-xs uppercase font-bold text-slate-200 tracking-wider mb-3">
              {f.hospitalOpsTitle}
            </h4>
            <ul className="space-y-2 text-xs">
              <li>
                <Link to="/staff" className="text-slate-400 hover:text-teal-400 transition-colors">
                  {f.staffConsole}
                </Link>
              </li>
              <li>
                <a href="/#impact" className="text-slate-400 hover:text-teal-400 transition-colors">
                  {f.impactMetrics}
                </a>
              </li>
              <li>
                <a href="/#about" className="text-slate-400 hover:text-teal-400 transition-colors">
                  {f.partnersClinics}
                </a>
              </li>
              <li>
                <span className="text-slate-400">
                  {f.doctorCoord}
                </span>
              </li>
            </ul>
          </div>

          {/* Public Hospital Notice */}
          <div className="space-y-3">
            <h4 className="text-xs uppercase font-bold text-slate-200 tracking-wider mb-3">
              {f.advisoryTitle}
            </h4>
            <div className="p-3.5 rounded-lg bg-slate-800/80 border border-slate-700/60 text-xs text-slate-400 leading-relaxed">
              <p className="text-slate-200 font-semibold mb-1 flex items-center space-x-1.5">
                <Clock className="h-3.5 w-3.5 text-teal-400 shrink-0" />
                <span>{f.advisorySubtitle}</span>
              </p>
              {f.advisoryBody}
            </div>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="border-t border-slate-800 mt-10 pt-6 flex flex-col sm:flex-row items-center justify-between text-xs text-slate-500 gap-4">
          <p>{format(f.copyright, { year: new Date().getFullYear() })}</p>
          <div className="flex items-center space-x-4">
            <Link to="/privacy" className="hover:text-slate-300 transition-colors">
              {f.privacyPolicy}
            </Link>
            <span>&bull;</span>
            <Link to="/terms" className="hover:text-slate-300 transition-colors">
              {f.termsOfService}
            </Link>
            <span>&bull;</span>
            <Link to="/contact" className="hover:text-slate-300 transition-colors">
              {f.hospitalContact}
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
