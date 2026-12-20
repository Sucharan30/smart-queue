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
  { icon: TrendingDown, wrapClass: 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300' },
  { icon: ShieldAlert, wrapClass: 'bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300' },
  { icon: Users, wrapClass: 'bg-teal-100 dark:bg-teal-900/40 text-teal-700 dark:text-teal-300' },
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
    <div className="space-y-16 sm:space-y-20 py-6 sm:py-10 overflow-x-hidden">
      {/* 1. HERO SECTION */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto space-y-5 pt-2 sm:pt-4">
          <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-md bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 text-xs font-semibold tracking-wide">
            <HeartPulse className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <span>{l.badge}</span>
          </div>

          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-slate-900 dark:text-slate-50 tracking-tight leading-[1.2]">
            {l.heroHeadline1}{' '}
            <span className="text-teal-700 dark:text-teal-400 block mt-1 sm:inline">
              {l.heroHeadline2}
            </span>
          </h1>

          <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl mx-auto">
            {l.heroSub}
          </p>

          {/* Primary Action Buttons */}
          <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              to="/register"
              className="w-full sm:w-auto px-6 py-3.5 rounded-lg font-semibold text-base text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 transition-colors flex items-center justify-center space-x-2"
            >
              <span>{l.registerCta}</span>
              <ArrowRight className="h-4 w-4" />
            </Link>

            <Link
              to="/track"
              className="w-full sm:w-auto px-6 py-3.5 rounded-lg font-semibold text-base text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center justify-center space-x-2"
            >
              <Clock className="h-4 w-4 text-teal-700 dark:text-teal-400" />
              <span>{dict.nav.trackToken}</span>
            </Link>

            <a
              href="#how-it-works"
              onClick={(e) => handleScrollTo(e, 'how-it-works')}
              className="w-full sm:w-auto px-5 py-3.5 rounded-lg font-medium text-sm text-slate-600 dark:text-slate-300 hover:text-teal-700 dark:hover:text-teal-400 transition-colors flex items-center justify-center"
            >
              <span>{l.howItWorksCta}</span>
            </a>
          </div>

          {/* Quick Token Lookup Bar - 375px safe */}
          <div className="pt-3 max-w-md mx-auto">
            <form
              onSubmit={handleQuickTrack}
              className="flex items-center gap-1.5 sm:gap-2 p-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 shadow-xs focus-within:ring-2 focus-within:ring-teal-500/25 focus-within:border-teal-600 dark:focus-within:border-teal-400 transition-all"
            >
              <div className="pl-2.5 text-slate-400 dark:text-slate-500 shrink-0">
                <Search className="h-4 w-4" />
              </div>
              <input
                type="text"
                placeholder={l.quickTokenPlaceholder}
                value={quickToken}
                onChange={(e) => setQuickToken(e.target.value)}
                className="min-w-0 flex-1 px-1.5 py-2 text-xs sm:text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 bg-transparent focus:outline-none"
              />
              <button
                type="submit"
                disabled={quickLookupBusy}
                className="px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                {l.trackQueueBtn}
              </button>
            </form>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2">{l.quickTokenHint}</p>
          </div>
        </div>

        {/* Feature Highlights Grid */}
        <div className="max-w-5xl mx-auto mt-10 sm:mt-12 grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
          {l.metrics.map((metric, idx) => (
            <div key={idx} className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-1">
              <div className={`text-lg sm:text-xl font-bold ${idx % 2 === 0 ? 'text-teal-700 dark:text-teal-400' : 'text-slate-900 dark:text-slate-100'}`}>
                {metric.value}
              </div>
              <div className="text-[11px] sm:text-xs font-medium text-slate-600 dark:text-slate-400">{metric.label}</div>
            </div>
          ))}
        </div>
      </section>

      {/* 2. THE PROBLEM SECTION */}
      <section id="problem" className="scroll-mt-24 bg-slate-100/80 dark:bg-slate-900/60 py-12 sm:py-14 border-y border-slate-200 dark:border-slate-800 transition-colors">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-8 sm:mb-10 space-y-2.5">
            <span className="text-xs uppercase tracking-wider font-bold text-rose-700 dark:text-rose-400 block">
              {l.problemTag}
            </span>
            <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
              {l.problemTitle}
            </h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">{l.problemDesc}</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 max-w-6xl mx-auto">
            {l.problems.map((prob, idx) => {
              const Icon = PROBLEM_STYLES[idx].icon;
              return (
                <div key={idx} className="bg-white dark:bg-slate-900 p-6 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className={`h-10 w-10 rounded-lg flex items-center justify-center ${PROBLEM_STYLES[idx].wrapClass}`}>
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">{prob.title}</h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{prob.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. HOW IT WORKS SECTION */}
      <section id="how-it-works" className="scroll-mt-24 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto mb-8 sm:mb-10 space-y-2.5">
          <span className="text-xs uppercase tracking-wider font-bold text-teal-700 dark:text-teal-400 block">
            {l.journeyTag}
          </span>
          <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            {l.journeyTitle}
          </h2>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">{l.journeyDesc}</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-4 max-w-6xl mx-auto">
          {l.steps.map((step, idx) => {
            const StepIcon = STEP_ICONS[idx];
            const isHighlighted = idx === 2;
            const isLast = idx === 4;
            return (
              <div
                key={idx}
                className={`relative bg-white dark:bg-slate-900 p-5 rounded-xl border flex flex-col justify-between ${
                  isHighlighted
                    ? 'border-teal-400 dark:border-teal-700 bg-teal-50/40 dark:bg-teal-950/30'
                    : 'border-slate-200 dark:border-slate-800'
                } ${isLast ? 'sm:col-span-2 md:col-span-1' : ''}`}
              >
                <div>
                  <div
                    className={`h-8 w-8 rounded-lg font-bold text-sm flex items-center justify-center mb-3 ${
                      isHighlighted
                        ? 'bg-teal-700 text-white'
                        : 'bg-teal-50 dark:bg-teal-900/50 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800'
                    }`}
                  >
                    {idx + 1}
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 mb-1.5">{step.title}</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{step.desc}</p>
                </div>
                <div className="pt-4 text-teal-700 dark:text-teal-400">
                  <StepIcon className="h-4 w-4" />
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-8 text-center">
          <Link
            to="/register"
            className="inline-flex items-center space-x-2 text-sm font-semibold text-teal-700 dark:text-teal-300 hover:text-teal-800 bg-teal-50 dark:bg-teal-950/50 hover:bg-teal-100 dark:hover:bg-teal-900/60 px-5 py-2.5 rounded-lg transition-colors border border-teal-200 dark:border-teal-800"
          >
            <span>{l.experienceRegBtn}</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>

      {/* 4. KEY BENEFITS SECTION */}
      <section id="benefits" className="scroll-mt-24 bg-slate-900 dark:bg-slate-950 text-white py-12 sm:py-14 border-y border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-8 sm:mb-10 space-y-2.5">
            <span className="text-xs uppercase tracking-wider font-bold text-teal-400 block">
              {l.benefitsTag}
            </span>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
              {l.benefitsTitle}
            </h2>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">{l.benefitsDesc}</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 max-w-6xl mx-auto">
            {l.benefits.map((benefit, idx) => {
              const Icon = BENEFIT_ICONS[idx];
              return (
                <div key={idx} className="p-5 rounded-xl bg-slate-800/80 border border-slate-700 space-y-2.5">
                  <div className="h-9 w-9 rounded-lg bg-teal-500/20 text-teal-400 flex items-center justify-center">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="text-sm font-bold text-white">{benefit.title}</h3>
                  <p className="text-xs text-slate-300 leading-relaxed">{benefit.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 5. SOCIAL IMPACT SECTION */}
      <section id="impact" className="scroll-mt-24 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-5xl mx-auto rounded-xl bg-teal-50/70 dark:bg-slate-900 border border-teal-200 dark:border-slate-800 p-6 sm:p-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-4">
              <span className="text-xs uppercase tracking-wider font-bold text-teal-800 dark:text-teal-400 block">
                {l.impactTag}
              </span>
              <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tracking-tight leading-tight">
                {l.impactTitle}
              </h2>
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{l.impactDesc}</p>
              <div className="space-y-2 pt-1">
                {l.impactBullets.map((bullet, idx) => (
                  <div key={idx} className="flex items-start space-x-2.5 text-xs text-slate-700 dark:text-slate-300 font-medium">
                    <CheckCircle2 className="h-4 w-4 text-teal-700 dark:text-teal-400 flex-shrink-0 mt-0.5" />
                    <span>{bullet}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 bg-white dark:bg-slate-800/80 p-5 sm:p-6 rounded-xl border border-slate-200 dark:border-slate-700 space-y-4">
              <div className="flex items-center space-x-2.5 text-slate-900 dark:text-slate-100 font-bold text-sm">
                <Award className="h-5 w-5 text-teal-700 dark:text-teal-400 shrink-0" />
                <span>{l.visionTitle}</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{l.visionDesc}</p>
              <div className="pt-1">
                <Link
                  to="/register"
                  className="w-full py-3 px-4 rounded-lg text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 transition-colors flex items-center justify-center space-x-2"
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
      <section id="about" className="scroll-mt-24 max-w-4xl mx-auto px-4 sm:px-6 text-center space-y-3">
        <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">{l.aboutTitle}</h2>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{l.aboutDesc}</p>
        <div className="pt-2 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-slate-500 dark:text-slate-400 font-medium">
          {l.aboutTags.map((tag) => (
            <span key={tag}>&bull; {tag}</span>
          ))}
        </div>
      </section>
    </div>
  );
};

export default LandingPage;
