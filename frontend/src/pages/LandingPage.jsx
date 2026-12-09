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
  Award
} from 'lucide-react';

const LandingPage = () => {
  const [quickToken, setQuickToken] = useState('');
  const navigate = useNavigate();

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

  const handleQuickTrack = (e) => {
    e.preventDefault();
    if (quickToken.trim()) {
      navigate(`/track?token=${encodeURIComponent(quickToken.trim())}`);
    } else {
      navigate('/track');
    }
  };

  return (
    <div className="space-y-20 sm:space-y-24 py-6 sm:py-12 overflow-x-hidden">
      {/* 1. HERO SECTION */}
      <section className="relative overflow-hidden max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto space-y-5 sm:space-y-6 pt-2 sm:pt-8">
          <div className="inline-flex items-center space-x-2 px-3 py-1.5 rounded-full bg-teal-50 border border-teal-200 text-teal-800 text-[11px] sm:text-xs font-bold uppercase tracking-wider shadow-xs">
            <HeartPulse className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-teal-600 shrink-0" />
            <span>Public Hospital Outpatient Care Initiative</span>
          </div>

          <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black text-slate-900 tracking-tight leading-[1.15]">
            Your Time Matters.{' '}
            <span className="text-teal-600 block mt-1 sm:inline">
              Your Healthcare Shouldn&apos;t Keep You Waiting.
            </span>
          </h1>

          <p className="text-base sm:text-xl text-slate-600 leading-relaxed font-normal max-w-2xl mx-auto">
            Eliminating hours of uncertainty in public hospital waiting rooms. Our platform gives patients transparent, real-time visibility into their queue position, helping families, daily-wage workers, and clinical teams stay coordinated with dignity.
          </p>

          {/* Primary Action Buttons */}
          <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              to="/register"
              className="w-full sm:w-auto px-6 sm:px-8 py-3.5 sm:py-4 rounded-xl font-bold text-sm sm:text-base text-white bg-teal-600 hover:bg-teal-700 shadow-md shadow-teal-600/25 hover:shadow-lg transition-all duration-200 flex items-center justify-center space-x-2"
            >
              <span>Register for a Queue</span>
              <ArrowRight className="h-5 w-5" />
            </Link>

            <a
              href="#how-it-works"
              onClick={(e) => handleScrollTo(e, 'how-it-works')}
              className="w-full sm:w-auto px-6 sm:px-7 py-3.5 sm:py-4 rounded-xl font-bold text-sm sm:text-base text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 shadow-xs transition-all duration-200 flex items-center justify-center space-x-2"
            >
              <span>How It Works</span>
            </a>
          </div>

          {/* Quick Token Lookup Bar - 375px safe */}
          <div className="pt-4 sm:pt-6 max-w-md mx-auto">
            <form onSubmit={handleQuickTrack} className="flex items-center gap-1.5 sm:gap-2 p-1.5 rounded-2xl bg-white border border-slate-300 shadow-sm focus-within:ring-2 focus-within:ring-teal-500/20 focus-within:border-teal-600 transition-all">
              <div className="pl-2.5 text-slate-400 shrink-0">
                <Search className="h-4 w-4" />
              </div>
              <input
                type="text"
                placeholder="Have a token? e.g. GM-001"
                value={quickToken}
                onChange={(e) => setQuickToken(e.target.value)}
                className="min-w-0 flex-1 px-1.5 py-2 text-xs sm:text-sm text-slate-800 placeholder-slate-400 bg-transparent focus:outline-none"
              />
              <button
                type="submit"
                className="px-3 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold text-white bg-slate-900 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                Track Queue
              </button>
            </form>
            <p className="text-[11px] text-slate-400 mt-2">
              Instant access to live waiting status and consultation progress.
            </p>
          </div>
        </div>

        {/* Feature Highlights Grid */}
        <div className="max-w-5xl mx-auto mt-12 sm:mt-16 grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
          <div className="p-3.5 sm:p-4 rounded-2xl bg-white border border-slate-200/80 shadow-xs text-center space-y-1">
            <div className="text-lg sm:text-2xl font-black text-teal-600">Real-Time</div>
            <div className="text-[11px] sm:text-xs font-semibold text-slate-600">Queue Position Tracking</div>
          </div>
          <div className="p-3.5 sm:p-4 rounded-2xl bg-white border border-slate-200/80 shadow-xs text-center space-y-1">
            <div className="text-lg sm:text-2xl font-black text-slate-900">Zero</div>
            <div className="text-[11px] sm:text-xs font-semibold text-slate-600">App Downloads Required</div>
          </div>
          <div className="p-3.5 sm:p-4 rounded-2xl bg-white border border-slate-200/80 shadow-xs text-center space-y-1">
            <div className="text-lg sm:text-2xl font-black text-teal-600">Estimated</div>
            <div className="text-[11px] sm:text-xs font-semibold text-slate-600">Doctor Turn Guidance</div>
          </div>
          <div className="p-3.5 sm:p-4 rounded-2xl bg-white border border-slate-200/80 shadow-xs text-center space-y-1">
            <div className="text-lg sm:text-2xl font-black text-slate-900">Daily-Wage</div>
            <div className="text-[11px] sm:text-xs font-semibold text-slate-600">Income Protection</div>
          </div>
        </div>
      </section>

      {/* 2. THE PROBLEM SECTION */}
      <section id="problem" className="scroll-mt-24 bg-slate-100/60 py-14 sm:py-16 border-y border-slate-200/70 transition-all duration-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-10 sm:mb-12 space-y-3">
            <span className="text-xs uppercase tracking-widest font-bold text-rose-700 block">
              The Challenge in Public Hospitals
            </span>
            <h2 className="text-2xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
              The Hidden Cost of Waiting
            </h2>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
              In public outpatient departments, patients frequently spend four to eight hours waiting in crowded corridors without knowing when they will be seen. This uncertainty creates real medical, financial, and emotional strain.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 sm:gap-6 max-w-6xl mx-auto">
            <div className="bg-white p-6 sm:p-7 rounded-2xl border border-slate-200 shadow-sm space-y-3">
              <div className="h-12 w-12 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
                <TrendingDown className="h-6 w-6" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">Severe Wage Loss</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Most attendees in public clinics are daily-wage earners or independent laborers. An unpredictable hospital queue forces them to sacrifice an entire day&apos;s earnings just to consult a doctor.
              </p>
            </div>

            <div className="bg-white p-6 sm:p-7 rounded-2xl border border-slate-200 shadow-sm space-y-3">
              <div className="h-12 w-12 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center">
                <ShieldAlert className="h-6 w-6" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">Cross-Infection Risk</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Crowded, enclosed waiting rooms heighten the risk of airborne transmission. Elderly patients, sick children, and immunocompromised individuals face unnecessary biological hazards.
              </p>
            </div>

            <div className="bg-white p-6 sm:p-7 rounded-2xl border border-slate-200 shadow-sm space-y-3">
              <div className="h-12 w-12 rounded-xl bg-teal-100 text-teal-700 flex items-center justify-center">
                <Users className="h-6 w-6" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">Anxiety &amp; Staff Burnout</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                The total lack of turn visibility causes patient panic, frequent counter interruptions, and nurse exhaustion as healthcare staff repeatedly manage frustrated enquiries.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 3. HOW IT WORKS SECTION */}
      <section id="how-it-works" className="scroll-mt-24 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 transition-all duration-500">
        <div className="text-center max-w-3xl mx-auto mb-10 sm:mb-14 space-y-3">
          <span className="text-xs uppercase tracking-widest font-bold text-teal-700 block">
            Transparent Patient Journey
          </span>
          <h2 className="text-2xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
            How The Platform Works
          </h2>
          <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
            From arrival to consultation, every patient experiences a clear, structured, and predictable journey with zero confusion.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-4 max-w-6xl mx-auto">
          <div className="relative bg-white p-6 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
            <div>
              <div className="h-9 w-9 rounded-xl bg-teal-50 text-teal-700 font-black text-sm flex items-center justify-center mb-4 border border-teal-200">
                1
              </div>
              <h3 className="text-sm font-bold text-slate-900 mb-1.5">Register at Hospital</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Register via walk-in reception counter or quick online form with basic details.
              </p>
            </div>
            <div className="pt-4 text-teal-600">
              <UserCheck className="h-5 w-5" />
            </div>
          </div>

          <div className="relative bg-white p-6 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
            <div>
              <div className="h-9 w-9 rounded-xl bg-teal-50 text-teal-700 font-black text-sm flex items-center justify-center mb-4 border border-teal-200">
                2
              </div>
              <h3 className="text-sm font-bold text-slate-900 mb-1.5">Receive Queue Token</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Get an instant daily token number linked to your department and doctor.
              </p>
            </div>
            <div className="pt-4 text-teal-600">
              <CalendarCheck className="h-5 w-5" />
            </div>
          </div>

          <div className="relative bg-white p-6 rounded-2xl border border-teal-300 shadow-sm bg-teal-50/20 flex flex-col justify-between">
            <div>
              <div className="h-9 w-9 rounded-xl bg-teal-600 text-white font-black text-sm flex items-center justify-center mb-4 shadow-xs">
                3
              </div>
              <h3 className="text-sm font-bold text-slate-900 mb-1.5">Track Live Position</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Check exact position in line and estimated wait from any mobile screen.
              </p>
            </div>
            <div className="pt-4 text-teal-600">
              <Clock className="h-5 w-5" />
            </div>
          </div>

          <div className="relative bg-white p-6 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
            <div>
              <div className="h-9 w-9 rounded-xl bg-teal-50 text-teal-700 font-black text-sm flex items-center justify-center mb-4 border border-teal-200">
                4
              </div>
              <h3 className="text-sm font-bold text-slate-900 mb-1.5">Get Notified</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Staff calls your token and you move forward when your consultation is ready.
              </p>
            </div>
            <div className="pt-4 text-teal-600">
              <BellRing className="h-5 w-5" />
            </div>
          </div>

          <div className="relative bg-white p-6 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between sm:col-span-2 md:col-span-1">
            <div>
              <div className="h-9 w-9 rounded-xl bg-teal-50 text-teal-700 font-black text-sm flex items-center justify-center mb-4 border border-teal-200">
                5
              </div>
              <h3 className="text-sm font-bold text-slate-900 mb-1.5">Meet the Doctor</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Step into the consultation room on schedule without unnecessary hall waiting.
              </p>
            </div>
            <div className="pt-4 text-teal-600">
              <Stethoscope className="h-5 w-5" />
            </div>
          </div>
        </div>

        <div className="mt-10 sm:mt-12 text-center">
          <Link
            to="/register"
            className="inline-flex items-center space-x-2 text-sm font-bold text-teal-700 hover:text-teal-800 bg-teal-50 hover:bg-teal-100 px-5 py-2.5 rounded-xl transition-all duration-200 border border-teal-200"
          >
            <span>Experience the registration process</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>

      {/* 4. KEY BENEFITS SECTION */}
      <section id="benefits" className="scroll-mt-24 bg-slate-900 text-white py-14 sm:py-16 transition-all duration-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-10 sm:mb-14 space-y-3">
            <span className="text-xs uppercase tracking-widest font-bold text-teal-400 block">
              Core Platform Advantages
            </span>
            <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight">
              Empowering Patients &amp; Healthcare Staff
            </h2>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              Designed specifically for high-throughput public hospital outpatient clinics to maximize dignity, efficiency, and clinical order.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 sm:gap-6 max-w-6xl mx-auto">
            <div className="p-6 rounded-2xl bg-slate-800/80 border border-slate-700 space-y-3">
              <div className="h-10 w-10 rounded-xl bg-teal-500/20 text-teal-400 flex items-center justify-center">
                <Clock className="h-5 w-5" />
              </div>
              <h3 className="text-base font-bold text-white">Waiting-Time Visibility</h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Patients know how many people are ahead of them and receive estimated consultation timing, removing uncertainty.
              </p>
            </div>

            <div className="p-6 rounded-2xl bg-slate-800/80 border border-slate-700 space-y-3">
              <div className="h-10 w-10 rounded-xl bg-teal-500/20 text-teal-400 flex items-center justify-center">
                <Building2 className="h-5 w-5" />
              </div>
              <h3 className="text-base font-bold text-white">Organised Hospital Queues</h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Replaces chaotic corridor overcrowding with an orderly, sequential digital queue aligned with departmental capacity.
              </p>
            </div>

            <div className="p-6 rounded-2xl bg-slate-800/80 border border-slate-700 space-y-3">
              <div className="h-10 w-10 rounded-xl bg-teal-500/20 text-teal-400 flex items-center justify-center">
                <HeartPulse className="h-5 w-5" />
              </div>
              <h3 className="text-base font-bold text-white">Reduced Patient Anxiety</h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Transparency restores human dignity. Families can rest calmly knowing their position is secured and recorded.
              </p>
            </div>

            <div className="p-6 rounded-2xl bg-slate-800/80 border border-slate-700 space-y-3">
              <div className="h-10 w-10 rounded-xl bg-teal-500/20 text-teal-400 flex items-center justify-center">
                <Stethoscope className="h-5 w-5" />
              </div>
              <h3 className="text-base font-bold text-white">Clinical Staff Coordination</h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Doctors and nurses call next patients with a single tap, track active consultations, and eliminate front-desk chaos.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 5. SOCIAL IMPACT SECTION */}
      <section id="impact" className="scroll-mt-24 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 transition-all duration-500">
        <div className="max-w-5xl mx-auto rounded-3xl bg-gradient-to-br from-teal-50 via-white to-emerald-50 border border-teal-200 p-6 sm:p-12 shadow-sm">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-4">
              <span className="text-xs uppercase tracking-widest font-bold text-teal-800 block">
                Public Health Impact
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight leading-tight">
                Why Reducing Waiting Uncertainty Matters
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                In developing communities, healthcare accessibility is not solely about clinical treatment—it is about the economic and human toll of accessing care. When a mother or daily laborer loses seven hours waiting for a ten-minute consultation, the entire family suffers.
              </p>
              <div className="space-y-2 pt-2">
                <div className="flex items-start space-x-2.5 text-xs text-slate-700 font-medium">
                  <CheckCircle2 className="h-4 w-4 text-teal-600 flex-shrink-0 mt-0.5" />
                  <span>Protects daily household food security by preventing lost day&apos;s wages</span>
                </div>
                <div className="flex items-start space-x-2.5 text-xs text-slate-700 font-medium">
                  <CheckCircle2 className="h-4 w-4 text-teal-600 flex-shrink-0 mt-0.5" />
                  <span>Reduces nosocomial viral transmission in poorly ventilated public hospital halls</span>
                </div>
                <div className="flex items-start space-x-2.5 text-xs text-slate-700 font-medium">
                  <CheckCircle2 className="h-4 w-4 text-teal-600 flex-shrink-0 mt-0.5" />
                  <span>Empowers public hospital doctors with smooth, predictable patient pacing</span>
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 bg-white p-5 sm:p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center space-x-3 text-slate-900 font-bold text-sm">
                <Award className="h-5 w-5 text-teal-600 shrink-0" />
                <span>Our Operational Vision</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                By pairing lightweight web registration with universal mobile messaging integration, The Cost of Waiting bridges the digital divide for patients of all literacy and technology backgrounds.
              </p>
              <div className="pt-2">
                <Link
                  to="/register"
                  className="w-full py-3 px-4 rounded-xl text-xs font-bold text-white bg-teal-600 hover:bg-teal-700 transition-colors flex items-center justify-center space-x-2 shadow-xs"
                >
                  <span>Register Patient Now</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 6. ABOUT SECTION */}
      <section id="about" className="scroll-mt-24 max-w-4xl mx-auto px-4 sm:px-6 text-center space-y-4 transition-all duration-500">
        <h2 className="text-2xl font-bold text-slate-900">About the Initiative</h2>
        <p className="text-sm text-slate-600 leading-relaxed">
          The Cost of Waiting is an open public-healthcare innovation designed to modernize government and civic medical institutions with strict patient privacy protection, orderly queue sequencing, and real-time clinical flow coordination.
        </p>
        <div className="pt-2 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-slate-500 font-medium">
          <span>&bull; Public Hospital Aligned</span>
          <span>&bull; Patient Privacy First</span>
          <span>&bull; No Smartphone App Required</span>
        </div>
      </section>
    </div>
  );
};

export default LandingPage;
