import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  HeartPulse,
  Clock,
  Users,
  ShieldAlert,
  CheckCircle2,
  ArrowRight,
  TrendingDown,
  Building2,
  Search,
  UserCheck,
  Stethoscope,
  CalendarCheck,
  BellRing,
  Award,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { lookupTokenTracking } from '../services/api';

const STEP_ICONS = [UserCheck, CalendarCheck, Clock, BellRing, Stethoscope];
const PROBLEM_STYLES = [
  { icon: TrendingDown, wrapClass: 'bg-amber-100 text-amber-700' },
  { icon: ShieldAlert, wrapClass: 'bg-rose-100 text-rose-700' },
  { icon: Users, wrapClass: 'bg-teal-100 text-teal-700' },
];
const BENEFIT_ICONS = [Clock, Building2, HeartPulse, Stethoscope];

const LandingPage = () => {
  const [quickToken, setQuickToken] = useState('');
  const [quickLookupBusy, setQuickLookupBusy] = useState(false);
  const navigate = useNavigate();
  const { dict } = useI18n();
  const l = dict.landing;

  useEffect(() => {
    const hash = window.location.hash.replace('#', '');
    if (hash) {
      setTimeout(() => {
        const el = document.getElementById(hash);
        if (el) {
          const headerOffset = 80;
          const elementPosition = el.getBoundingClientRect().top;
          const offsetPosition = elementPosition + window.pageYOffset - headerOffset;
          window.scrollTo({ top: offsetPosition, behavior: 'smooth' });
          el.classList.add('section-highlight');
          setTimeout(() => el.classList.remove('section-highlight'), 2200);
        }
      }, 250);
    }
  }, []);

  const handleScrollTo = (e, sectionId) => {
    e.preventDefault();
    const targetEl = document.getElementById(sectionId);
    if (!targetEl) return;
    const headerOffset = 80;
    const elementPosition = targetEl.getBoundingClientRect().top;
    const offsetPosition = elementPosition + window.pageYOffset - headerOffset;

    window.scrollTo({
      top: offsetPosition,
      behavior: 'smooth',
    });

    targetEl.classList.remove('section-highlight');
    void targetEl.offsetWidth;
    targetEl.classList.add('section-highlight');

    setTimeout(() => {
      targetEl.classList.remove('section-highlight');
    }, 2200);

    window.history.pushState(null, '', `#${sectionId}`);
  };

  const handleQuickTrack = async (e) => {
    e.preventDefault();
    const trimmed = quickToken.trim().toUpperCase();
    if (!trimmed) {
      navigate('/track');
      return;
    }

    setQuickLookupBusy(true);
    try {
      const data = await lookupTokenTracking(trimmed);
      if (data?.token?.id) {
        navigate(`/track/${data.token.id}`);
        return;
      }
    } catch {
      // Fallback to /track?token=... so tracker shows localized error cleanly
    } finally {
      setQuickLookupBusy(false);
    }
    navigate(`/track?token=${encodeURIComponent(trimmed)}`);
  };

  return (
    <div className="space-y-20 sm:space-y-24 py-6 sm:py-12 overflow-x-hidden">
      {/* 1. HERO SECTION */}
      <section className="relative overflow-hidden max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto space-y-5 sm:space-y-6 pt-2 sm:pt-8">
          <div className="inline-flex items-center space-x-2 px-3 py-1.5 rounded-full bg-teal-50 border border-teal-200 text-teal-800 text-[11px] sm:text-xs font-bold uppercase tracking-wider shadow-xs">
            <HeartPulse className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-teal-600 shrink-0" />
            <span>{l.badge}</span>
          </div>

          <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black text-slate-900 tracking-tight leading-[1.15]">
            {l.heroHeadline1}{' '}
            <span className="text-teal-600 block mt-1 sm:inline">
              {l.heroHeadline2}
            </span>
          </h1>

          <p className="text-base sm:text-xl text-slate-600 leading-relaxed font-normal max-w-2xl mx-auto">
            {l.heroSub}
          </p>

          {/* Primary Action Buttons */}
          <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              to="/register"
              className="w-full sm:w-auto px-6 sm:px-8 py-3.5 sm:py-4 rounded-xl font-bold text-sm sm:text-base text-white bg-teal-600 hover:bg-teal-700 shadow-md shadow-teal-600/25 hover:shadow-lg transition-all duration-200 flex items-center justify-center space-x-2"
            >
              <span>{l.registerCta}</span>
              <ArrowRight className="h-5 w-5" />
            </Link>

            <a
              href="#how-it-works"
              onClick={(e) => handleScrollTo(e, 'how-it-works')}
              className="w-full sm:w-auto px-6 sm:px-7 py-3.5 sm:py-4 rounded-xl font-bold text-sm sm:text-base text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 shadow-xs transition-all duration-200 flex items-center justify-center space-x-2"
            >
              <span>{l.howItWorksCta}</span>
            </a>
          </div>

          {/* Quick Token Lookup Bar - 375px safe */}
          <div className="pt-4 sm:pt-6 max-w-md mx-auto">
            <form
              onSubmit={handleQuickTrack}
              className="flex items-center gap-1.5 sm:gap-2 p-1.5 rounded-2xl bg-white border border-slate-300 shadow-sm focus-within:ring-2 focus-within:ring-teal-500/20 focus-within:border-teal-600 transition-all"
            >
              <div className="pl-2.5 text-slate-400 shrink-0">
                <Search className="h-4 w-4" />
              </div>
              <input
                type="text"
                placeholder={l.quickTokenPlaceholder}
                value={quickToken}
                onChange={(e) => setQuickToken(e.target.value)}
                className="min-w-0 flex-1 px-1.5 py-2 text-xs sm:text-sm text-slate-800 placeholder-slate-400 bg-transparent focus:outline-none"
              />
              <button
                type="submit"
                disabled={quickLookupBusy}
                className="px-3 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                {l.trackQueueBtn}
              </button>
            </form>
            <p className="text-[11px] text-slate-400 mt-2">{l.quickTokenHint}</p>
          </div>
        </div>

        {/* Feature Highlights Grid */}
        <div className="max-w-5xl mx-auto mt-12 sm:mt-16 grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
          {l.metrics.map((metric, idx) => (
            <div key={idx} className="p-3.5 sm:p-4 rounded-2xl bg-white border border-slate-200/80 shadow-xs text-center space-y-1">
              <div className={`text-lg sm:text-2xl font-black ${idx % 2 === 0 ? 'text-teal-600' : 'text-slate-900'}`}>
                {metric.value}
              </div>
              <div className="text-[11px] sm:text-xs font-semibold text-slate-600">{metric.label}</div>
            </div>
          ))}
        </div>
      </section>

      {/* 2. THE PROBLEM SECTION */}
      <section id="problem" className="scroll-mt-24 bg-slate-100/60 py-14 sm:py-16 border-y border-slate-200/70 transition-all duration-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-10 sm:mb-12 space-y-3">
            <span className="text-xs uppercase tracking-widest font-bold text-rose-700 block">
              {l.problemTag}
            </span>
            <h2 className="text-2xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
              {l.problemTitle}
            </h2>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed">{l.problemDesc}</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 sm:gap-6 max-w-6xl mx-auto">
            {l.problems.map((prob, idx) => {
              const Icon = PROBLEM_STYLES[idx].icon;
              return (
                <div key={idx} className="bg-white p-6 sm:p-7 rounded-2xl border border-slate-200 shadow-sm space-y-3">
                  <div className={`h-12 w-12 rounded-xl flex items-center justify-center ${PROBLEM_STYLES[idx].wrapClass}`}>
                    <Icon className="h-6 w-6" />
                  </div>
                  <h3 className="text-lg font-bold text-slate-900">{prob.title}</h3>
                  <p className="text-sm text-slate-600 leading-relaxed">{prob.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. HOW IT WORKS SECTION */}
      <section id="how-it-works" className="scroll-mt-24 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 transition-all duration-500">
        <div className="text-center max-w-3xl mx-auto mb-10 sm:mb-14 space-y-3">
          <span className="text-xs uppercase tracking-widest font-bold text-teal-700 block">
            {l.journeyTag}
          </span>
          <h2 className="text-2xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
            {l.journeyTitle}
          </h2>
          <p className="text-sm sm:text-base text-slate-600 leading-relaxed">{l.journeyDesc}</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-4 max-w-6xl mx-auto">
          {l.steps.map((step, idx) => {
            const StepIcon = STEP_ICONS[idx];
            const isHighlighted = idx === 2;
            const isLast = idx === 4;
            return (
              <div
                key={idx}
                className={`relative bg-white p-6 rounded-2xl border flex flex-col justify-between ${
                  isHighlighted ? 'border-teal-300 shadow-sm bg-teal-50/20' : 'border-slate-200 shadow-xs'
                } ${isLast ? 'sm:col-span-2 md:col-span-1' : ''}`}
              >
                <div>
                  <div
                    className={`h-9 w-9 rounded-xl font-black text-sm flex items-center justify-center mb-4 ${
                      isHighlighted
                        ? 'bg-teal-600 text-white shadow-xs'
                        : 'bg-teal-50 text-teal-700 border border-teal-200'
                    }`}
                  >
                    {idx + 1}
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 mb-1.5">{step.title}</h3>
                  <p className="text-xs text-slate-600 leading-relaxed">{step.desc}</p>
                </div>
                <div className="pt-4 text-teal-600">
                  <StepIcon className="h-5 w-5" />
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-10 sm:mt-12 text-center">
          <Link
            to="/register"
            className="inline-flex items-center space-x-2 text-sm font-bold text-teal-700 hover:text-teal-800 bg-teal-50 hover:bg-teal-100 px-5 py-2.5 rounded-xl transition-all duration-200 border border-teal-200"
          >
            <span>{l.experienceRegBtn}</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>

      {/* 4. KEY BENEFITS SECTION */}
      <section id="benefits" className="scroll-mt-24 bg-slate-900 text-white py-14 sm:py-16 transition-all duration-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-10 sm:mb-14 space-y-3">
            <span className="text-xs uppercase tracking-widest font-bold text-teal-400 block">
              {l.benefitsTag}
            </span>
            <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight">
              {l.benefitsTitle}
            </h2>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">{l.benefitsDesc}</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 sm:gap-6 max-w-6xl mx-auto">
            {l.benefits.map((benefit, idx) => {
              const Icon = BENEFIT_ICONS[idx];
              return (
                <div key={idx} className="p-6 rounded-2xl bg-slate-800/80 border border-slate-700 space-y-3">
                  <div className="h-10 w-10 rounded-xl bg-teal-500/20 text-teal-400 flex items-center justify-center">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="text-base font-bold text-white">{benefit.title}</h3>
                  <p className="text-xs text-slate-300 leading-relaxed">{benefit.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 5. SOCIAL IMPACT SECTION */}
      <section id="impact" className="scroll-mt-24 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 transition-all duration-500">
        <div className="max-w-5xl mx-auto rounded-3xl bg-gradient-to-br from-teal-50 via-white to-emerald-50 border border-teal-200 p-6 sm:p-12 shadow-sm">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-4">
              <span className="text-xs uppercase tracking-widest font-bold text-teal-800 block">
                {l.impactTag}
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight leading-tight">
                {l.impactTitle}
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">{l.impactDesc}</p>
              <div className="space-y-2 pt-2">
                {l.impactBullets.map((bullet, idx) => (
                  <div key={idx} className="flex items-start space-x-2.5 text-xs text-slate-700 font-medium">
                    <CheckCircle2 className="h-4 w-4 text-teal-600 flex-shrink-0 mt-0.5" />
                    <span>{bullet}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 bg-white p-5 sm:p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center space-x-3 text-slate-900 font-bold text-sm">
                <Award className="h-5 w-5 text-teal-600 shrink-0" />
                <span>{l.visionTitle}</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">{l.visionDesc}</p>
              <div className="pt-2">
                <Link
                  to="/register"
                  className="w-full py-3 px-4 rounded-xl text-xs font-bold text-white bg-teal-600 hover:bg-teal-700 transition-colors flex items-center justify-center space-x-2 shadow-xs"
                >
                  <span>{l.registerNowBtn}</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 6. ABOUT SECTION */}
      <section id="about" className="scroll-mt-24 max-w-4xl mx-auto px-4 sm:px-6 text-center space-y-4 transition-all duration-500">
        <h2 className="text-2xl font-bold text-slate-900">{l.aboutTitle}</h2>
        <p className="text-sm text-slate-600 leading-relaxed">{l.aboutDesc}</p>
        <div className="pt-2 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-slate-500 font-medium">
          {l.aboutTags.map((tag) => (
            <span key={tag}>&bull; {tag}</span>
          ))}
        </div>
      </section>
    </div>
  );
};

export default LandingPage;
