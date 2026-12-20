import React, { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  HeartPulse,
  UserPlus,
  Clock,
  Menu,
  X,
  Stethoscope,
  Globe2,
  Sun,
  Moon,
  Monitor
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';

const Navbar = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { language, setLanguage, dict, supportedLanguages } = useI18n();
  const { isAuthenticated, user } = useAuth();
  const { theme, setTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeSection, setActiveSection] = useState('home');

  const cycleTheme = () => {
    const order = ['light', 'dark', 'system'];
    const idx = order.indexOf(theme);
    setTheme(order[(idx + 1) % order.length]);
  };

  const renderThemeIcon = () => {
    if (theme === 'dark') return <Moon className="h-4 w-4" />;
    if (theme === 'light') return <Sun className="h-4 w-4" />;
    return <Monitor className="h-4 w-4" />;
  };

  const themeLabel =
    theme === 'dark'
      ? dict.theme?.dark || 'Dark'
      : theme === 'light'
      ? dict.theme?.light || 'Light'
      : dict.theme?.system || 'System';

  useEffect(() => {
    if (location.pathname !== '/') {
      setActiveSection('');
      return;
    }

    const handleScroll = () => {
      const scrollPosition = window.scrollY + 120;

      const sections = [
        { id: 'about', offset: document.getElementById('about')?.offsetTop || 0 },
        { id: 'impact', offset: document.getElementById('impact')?.offsetTop || 0 },
        { id: 'how-it-works', offset: document.getElementById('how-it-works')?.offsetTop || 0 },
        { id: 'home', offset: 0 },
      ];

      for (const section of sections) {
        if (section.offset && scrollPosition >= section.offset) {
          setActiveSection(section.id);
          break;
        } else if (section.id === 'home' && scrollPosition < 400) {
          setActiveSection('home');
        }
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll();
    return () => window.removeEventListener('scroll', handleScroll);
  }, [location.pathname]);

  const handleNavClick = (e, sectionId) => {
    e.preventDefault();
    setMobileMenuOpen(false);

    const performScrollAndHighlight = (targetEl) => {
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
      setActiveSection(sectionId);
    };

    if (sectionId === 'home') {
      if (location.pathname === '/') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        window.history.pushState(null, '', '/');
        setActiveSection('home');
      } else {
        navigate('/');
      }
      return;
    }

    if (location.pathname !== '/') {
      navigate(`/#${sectionId}`);
      setTimeout(() => {
        const el = document.getElementById(sectionId);
        performScrollAndHighlight(el);
      }, 150);
    } else {
      const el = document.getElementById(sectionId);
      performScrollAndHighlight(el);
    }
  };

  const isRouteActive = (path) => location.pathname === path || (path === '/track' && location.pathname.startsWith('/track/'));

  return (
    <header className="sticky top-0 z-50 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 transition-colors">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 sm:h-[70px] gap-2">
          {/* Brand Logo & Platform Title - mobile-safe truncation */}
          <Link 
            to="/" 
            onClick={(e) => handleNavClick(e, 'home')}
            className="flex items-center space-x-2.5 sm:space-x-3 group py-1 cursor-pointer min-w-0 flex-1 lg:flex-initial"
          >
            <div className="h-9 w-9 sm:h-10 sm:w-10 rounded-lg bg-teal-700 dark:bg-teal-600 flex items-center justify-center text-white shrink-0">
              <HeartPulse className="h-5 w-5 sm:h-5 sm:w-5" />
            </div>
            <div className="min-w-0">
              <span className="text-sm sm:text-lg font-bold text-slate-900 dark:text-slate-100 tracking-tight block leading-tight truncate group-hover:text-teal-700 dark:group-hover:text-teal-400 transition-colors">
                {dict.brand.title}
              </span>
              <span className="text-[10px] sm:text-xs text-teal-700 dark:text-teal-400 font-medium tracking-wide block truncate">
                {dict.brand.subtitle}
              </span>
            </div>
          </Link>

          {/* Desktop Navigation Links */}
          <nav className="hidden lg:flex items-center space-x-1 shrink-0">
            <a
              href="/"
              onClick={(e) => handleNavClick(e, 'home')}
              className={`relative px-3 py-2 text-sm font-medium transition-colors group ${
                location.pathname === '/' && activeSection === 'home'
                  ? 'text-teal-700 dark:text-teal-400 font-semibold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span>{dict.nav.home}</span>
              <span
                className={`absolute bottom-0 left-3 right-3 h-0.5 bg-teal-600 dark:bg-teal-400 rounded-full transition-all duration-200 ${
                  location.pathname === '/' && activeSection === 'home'
                    ? 'opacity-100 scale-x-100'
                    : 'opacity-0 scale-x-0 group-hover:opacity-100 group-hover:scale-x-100'
                }`}
              />
            </a>

            <a
              href="#how-it-works"
              onClick={(e) => handleNavClick(e, 'how-it-works')}
              className={`relative px-3 py-2 text-sm font-medium transition-colors group ${
                location.pathname === '/' && activeSection === 'how-it-works'
                  ? 'text-teal-700 dark:text-teal-400 font-semibold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span>{dict.nav.howItWorks}</span>
              <span
                className={`absolute bottom-0 left-3 right-3 h-0.5 bg-teal-600 dark:bg-teal-400 rounded-full transition-all duration-200 ${
                  location.pathname === '/' && activeSection === 'how-it-works'
                    ? 'opacity-100 scale-x-100'
                    : 'opacity-0 scale-x-0 group-hover:opacity-100 group-hover:scale-x-100'
                }`}
              />
            </a>

            <a
              href="#impact"
              onClick={(e) => handleNavClick(e, 'impact')}
              className={`relative px-3 py-2 text-sm font-medium transition-colors group ${
                location.pathname === '/' && activeSection === 'impact'
                  ? 'text-teal-700 dark:text-teal-400 font-semibold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span>{dict.nav.impact}</span>
              <span
                className={`absolute bottom-0 left-3 right-3 h-0.5 bg-teal-600 dark:bg-teal-400 rounded-full transition-all duration-200 ${
                  location.pathname === '/' && activeSection === 'impact'
                    ? 'opacity-100 scale-x-100'
                    : 'opacity-0 scale-x-0 group-hover:opacity-100 group-hover:scale-x-100'
                }`}
              />
            </a>

            <a
              href="#about"
              onClick={(e) => handleNavClick(e, 'about')}
              className={`relative px-3 py-2 text-sm font-medium transition-colors group ${
                location.pathname === '/' && activeSection === 'about'
                  ? 'text-teal-700 dark:text-teal-400 font-semibold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span>{dict.nav.about}</span>
              <span
                className={`absolute bottom-0 left-3 right-3 h-0.5 bg-teal-600 dark:bg-teal-400 rounded-full transition-all duration-200 ${
                  location.pathname === '/' && activeSection === 'about'
                    ? 'opacity-100 scale-x-100'
                    : 'opacity-0 scale-x-0 group-hover:opacity-100 group-hover:scale-x-100'
                }`}
              />
            </a>

            <Link
              to="/track"
              className={`relative px-3 py-2 text-sm font-medium transition-colors flex items-center space-x-1.5 group ${
                isRouteActive('/track')
                  ? 'text-teal-700 dark:text-teal-400 font-semibold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Clock className="h-4 w-4 text-teal-600 dark:text-teal-400" />
              <span>{dict.nav.trackToken}</span>
              <span
                className={`absolute bottom-0 left-3 right-3 h-0.5 bg-teal-600 dark:bg-teal-400 rounded-full transition-all duration-200 ${
                  isRouteActive('/track')
                    ? 'opacity-100 scale-x-100'
                    : 'opacity-0 scale-x-0 group-hover:opacity-100 group-hover:scale-x-100'
                }`}
              />
            </Link>
          </nav>

          {/* Action CTAs: Theme, Language, Staff Portal & Register */}
          <div className="hidden sm:flex items-center space-x-2 shrink-0">
            <div className="inline-flex items-center rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-0.5" role="group" aria-label={dict.theme?.label || 'Appearance'}>
              <button
                type="button"
                onClick={() => setTheme('light')}
                title={dict.theme?.light || 'Light'}
                aria-label={dict.theme?.light || 'Light'}
                className={`p-1.5 rounded-md transition-colors ${
                  theme === 'light'
                    ? 'bg-white dark:bg-slate-700 text-amber-600 dark:text-amber-300 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Sun className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                title={dict.theme?.dark || 'Dark'}
                aria-label={dict.theme?.dark || 'Dark'}
                className={`p-1.5 rounded-md transition-colors ${
                  theme === 'dark'
                    ? 'bg-white dark:bg-slate-700 text-teal-600 dark:text-teal-300 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Moon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setTheme('system')}
                title={dict.theme?.system || 'System'}
                aria-label={dict.theme?.system || 'System'}
                className={`p-1.5 rounded-md transition-colors ${
                  theme === 'system'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="relative flex items-center">
              <Globe2 className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400 absolute left-2.5 pointer-events-none" />
              <select
                aria-label={dict.nav.languageLabel}
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="pl-7 pr-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
              >
                {supportedLanguages.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.nativeLabel}
                  </option>
                ))}
              </select>
            </div>

            <Link
              to={isAuthenticated ? '/staff' : '/staff/login'}
              className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold border transition-colors flex items-center space-x-1.5 ${
                isRouteActive('/staff') || isRouteActive('/staff/login')
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                  : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Stethoscope className="h-4 w-4 text-teal-600 dark:text-teal-400" />
              <span>{isAuthenticated && user ? `${user.role}` : dict.nav.hospitalStaff}</span>
            </Link>

            <Link
              to="/register"
              className="px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 transition-colors flex items-center space-x-1.5 whitespace-nowrap"
            >
              <UserPlus className="h-4 w-4" />
              <span>{dict.nav.registerPatient}</span>
            </Link>
          </div>

          {/* Mobile Controls (< 1024px) */}
          <div className="flex lg:hidden items-center space-x-1.5 shrink-0">
            <button
              type="button"
              onClick={cycleTheme}
              aria-label={`${dict.theme?.label || 'Appearance'}: ${themeLabel}`}
              title={`${dict.theme?.label || 'Appearance'}: ${themeLabel}`}
              className="sm:hidden p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
            >
              {renderThemeIcon()}
            </button>
            <select
              aria-label={dict.nav.languageLabel}
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="sm:hidden px-1.5 py-1.5 rounded-lg text-[11px] font-bold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 focus:outline-none"
            >
              <option value="en">EN</option>
              <option value="hi">हिं</option>
              <option value="mr">म</option>
            </select>
            <Link
              to="/register"
              className="sm:hidden px-2.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 whitespace-nowrap"
            >
              {dict.nav.registerShort}
            </Link>
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 focus:outline-none transition-colors"
              aria-label="Toggle navigation menu"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Menu Dropdown */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 pt-3 pb-5 space-y-1.5 shadow-lg">
          <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 mb-2">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              {dict.theme?.label || 'Appearance'}
            </span>
            <div className="flex items-center space-x-1">
              {[
                { key: 'light', label: dict.theme?.light || 'Light', Icon: Sun },
                { key: 'dark', label: dict.theme?.dark || 'Dark', Icon: Moon },
                { key: 'system', label: dict.theme?.system || 'System', Icon: Monitor },
              ].map(({ key, label, Icon }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTheme(key)}
                  className={`px-2 py-1 rounded text-[11px] font-semibold flex items-center space-x-1 ${
                    theme === key
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          <a
            href="/"
            onClick={(e) => handleNavClick(e, 'home')}
            className={`block px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors ${
              location.pathname === '/' && activeSection === 'home'
                ? 'bg-teal-50 dark:bg-teal-900/40 text-teal-800 dark:text-teal-300'
                : 'text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {dict.nav.home}
          </a>
          <a
            href="#how-it-works"
            onClick={(e) => handleNavClick(e, 'how-it-works')}
            className={`block px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors ${
              location.pathname === '/' && activeSection === 'how-it-works'
                ? 'bg-teal-50 dark:bg-teal-900/40 text-teal-800 dark:text-teal-300'
                : 'text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {dict.nav.howItWorks}
          </a>
          <a
            href="#impact"
            onClick={(e) => handleNavClick(e, 'impact')}
            className={`block px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors ${
              location.pathname === '/' && activeSection === 'impact'
                ? 'bg-teal-50 dark:bg-teal-900/40 text-teal-800 dark:text-teal-300'
                : 'text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {dict.nav.impact}
          </a>
          <a
            href="#about"
            onClick={(e) => handleNavClick(e, 'about')}
            className={`block px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors ${
              location.pathname === '/' && activeSection === 'about'
                ? 'bg-teal-50 dark:bg-teal-900/40 text-teal-800 dark:text-teal-300'
                : 'text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {dict.nav.about}
          </a>
          <Link
            to="/track"
            onClick={() => setMobileMenuOpen(false)}
            className={`flex items-center space-x-2 px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors ${
              isRouteActive('/track')
                ? 'bg-teal-50 dark:bg-teal-900/40 text-teal-800 dark:text-teal-300'
                : 'text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Clock className="h-4 w-4 text-teal-600 dark:text-teal-400" />
            <span>{dict.nav.trackQueueToken}</span>
          </Link>
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-col gap-2">
            <Link
              to="/register"
              onClick={() => setMobileMenuOpen(false)}
              className="w-full text-center py-2.5 px-4 rounded-lg font-semibold text-sm text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 flex items-center justify-center space-x-1.5"
            >
              <UserPlus className="h-4 w-4" />
              <span>{dict.nav.registerQueue}</span>
            </Link>
            <Link
              to={isAuthenticated ? '/staff' : '/staff/login'}
              onClick={() => setMobileMenuOpen(false)}
              className="w-full text-center py-2.5 px-4 rounded-lg font-semibold text-sm border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center space-x-1.5"
            >
              <Stethoscope className="h-4 w-4 text-teal-600 dark:text-teal-400" />
              <span>{dict.nav.hospitalStaffConsole}</span>
            </Link>
          </div>
        </div>
      )}
    </header>
  );
};

export default Navbar;
