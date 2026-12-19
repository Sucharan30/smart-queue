import React from 'react';
import { useI18n } from '../i18n/I18nContext';
import { Link } from 'react-router-dom';
import { HeartPulse, Clock, ShieldCheck, Mail, MapPin, Phone } from 'lucide-react';

const Footer = () => {
  const { dict, format } = useI18n();
  const f = dict.footer;
  return (
    <footer className="bg-slate-900 text-slate-300 border-t border-slate-800 mt-auto">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8 lg:gap-12">
          {/* Brand & Purpose */}
          <div className="space-y-4 lg:col-span-1">
            <div className="flex items-center space-x-2.5 text-white">
              <div className="h-9 w-9 rounded-lg bg-teal-600 flex items-center justify-center text-white shadow-sm">
                <HeartPulse className="h-5 w-5" />
              </div>
              <span className="text-lg font-bold tracking-tight">The Cost of Waiting</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              An intelligent, transparent queue coordination platform for public hospital outpatient departments, reducing wait anxiety, protecting daily-wage incomes, and cutting waiting room congestion.
            </p>
            <div className="flex items-center space-x-2 text-xs text-teal-400 font-medium pt-1">
              <ShieldCheck className="h-4 w-4" />
              <span>Public Healthcare Technology Initiative</span>
            </div>
          </div>

          {/* Patient Services */}
          <div>
            <h4 className="text-xs uppercase font-bold text-slate-200 tracking-wider mb-3">
              Patient Services
            </h4>
            <ul className="space-y-2 text-xs">
              <li>
                <Link to="/register" className="text-slate-400 hover:text-teal-400 transition-colors">
                  Walk-in Queue Registration
                </Link>
              </li>
              <li>
                <Link to="/track" className="text-slate-400 hover:text-teal-400 transition-colors">
                  Live Queue Token Tracker
                </Link>
              </li>
              <li>
                <a href="/#how-it-works" className="text-slate-400 hover:text-teal-400 transition-colors">
                  Patient Journey Guide
                </a>
              </li>
              <li>
                <a href="/#problem" className="text-slate-400 hover:text-teal-400 transition-colors">
                  Understanding Waiting Uncertainty
                </a>
              </li>
            </ul>
          </div>

          {/* Hospital Staff & Institutional */}
          <div>
            <h4 className="text-xs uppercase font-bold text-slate-200 tracking-wider mb-3">
              Hospital Operations
            </h4>
            <ul className="space-y-2 text-xs">
              <li>
                <Link to="/staff" className="text-slate-400 hover:text-teal-400 transition-colors">
                  Outpatient Staff Console
                </Link>
              </li>
              <li>
                <a href="/#impact" className="text-slate-400 hover:text-teal-400 transition-colors">
                  Public Health Impact Metrics
                </a>
              </li>
              <li>
                <a href="/#about" className="text-slate-400 hover:text-teal-400 transition-colors">
                  Institutional Partners & Clinics
                </a>
              </li>
              <li>
                <span className="text-slate-500">
                  Doctor & Nurse Coordination
                </span>
              </li>
            </ul>
          </div>

          {/* Public Hospital Notice */}
          <div className="space-y-3">
            <h4 className="text-xs uppercase font-bold text-slate-200 tracking-wider mb-3">
              Patient Advisory
            </h4>
            <div className="p-3.5 rounded-xl bg-slate-800/80 border border-slate-700/60 text-xs text-slate-400 leading-relaxed">
              <p className="text-slate-300 font-semibold mb-1 flex items-center space-x-1">
                <Clock className="h-3.5 w-3.5 text-teal-400" />
                <span>Estimated Wait Notice</span>
              </p>
              Estimated waiting times are approximate indicators based on clinic flow. Patients should remain within hospital premises for their turn call.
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
