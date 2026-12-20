# Application-Wide Dark Mode Implementation

**Project:** The Cost of Waiting — Smart Queuing for Public Hospitals  
**Theme Modes Supported:** `light`, `dark`, `system` (persisted in `localStorage` under `cow_theme_mode`)

---

## Architecture & Anti-Flash Design

1. **Tailwind Configuration (`frontend/tailwind.config.js`)**
   - Enabled `darkMode: 'class'`.
2. **Zero-Flash Initial Boot (`frontend/index.html`)**
   - Added an inline synchronous script inside `<head>` that reads `localStorage.getItem('cow_theme_mode') || 'system'`, checks `window.matchMedia('(prefers-color-scheme: dark)').matches`, and toggles `document.documentElement.classList` (`dark`) **before** React mounts, eliminating any light-to-dark flash on page load.
   - Styled `<body>` with `dark:bg-slate-950 dark:text-slate-100`.
3. **Pure Theme Resolution Helpers (`frontend/src/utils/theme.js`) & Provider (`frontend/src/context/ThemeContext.jsx`)**
   - `THEME_STORAGE_KEY = 'cow_theme_mode'`
   - `VALID_THEMES = ['light', 'dark', 'system']`
   - `resolveEffectiveTheme(mode, systemPrefersDark)` evaluates explicit choice (`light` / `dark`) or falls back to OS preference (`system`) with live `matchMedia('change')` subscription.
4. **Navigation Theme Toggle (`frontend/src/components/Navbar.jsx`)**
   - Desktop header includes an accessible three-option `Light` (Sun) / `Dark` (Moon) / `System` (Monitor) segmented control (`role="group"`).
   - Mobile (`< 640px`) provides both a compact top-bar cycle icon button and a full 3-mode selector inside the mobile drawer so `375px` viewports stay uncluttered.

---

## Color Palette & Surface Parity

Rather than harsh pure `#000000` backgrounds everywhere, Dark Mode uses calm deep slate/navy clinical surfaces with crisp contrast:
- **Canvas background:** `bg-slate-50` (Light) / `dark:bg-slate-950` (Dark)
- **Primary cards & panels:** `bg-white` / `dark:bg-slate-900` with `border-slate-200 dark:border-slate-800`
- **Inputs, selects, modals:** `dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100`
- **Primary healthcare actions:** `teal-700` / `dark:bg-teal-600`
- **Semantic status badges:** Accessible contrast across `emerald` (completed/available), `amber` (waiting/called/paused), `rose` (emergency/missed/unavailable), and `slate` (inactive).

---

## Coverage Across All Application Routes

Dark Mode classes and readable contrast were implemented across:
- `MainLayout.jsx`, `Navbar.jsx`, `Footer.jsx`, `ProtectedRoute.jsx`, `StatusIndicator.jsx`, `WhatsAppFeedPanel.jsx`
- `LandingPage.jsx`, `RegistrationPage.jsx`, `QueueStatusPage.jsx`, `WhatsAppSimulatorPage.jsx`
- `StaffLoginPage.jsx`, `StaffDashboardPage.jsx` (all 5 tabs, modals, tables, inputs), `SystemStatusPage.jsx`
- `PrivacyPolicyPage.jsx`, `TermsPage.jsx`, `ContactPage.jsx`, `NotFoundPage.jsx`
