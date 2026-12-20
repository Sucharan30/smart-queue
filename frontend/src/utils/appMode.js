/**
 * Environment-driven UI mode helpers.
 *
 * Production builds keep simulated WhatsApp chat hidden from ordinary public
 * pages unless VITE_ENABLE_DEMO_SIMULATOR is explicitly enabled for a demo.
 */
export function isDemoSimulatorEnabled(envOverride = undefined) {
  try {
    const env =
      envOverride !== undefined
        ? envOverride
        : typeof import.meta !== 'undefined' && import.meta.env
        ? import.meta.env
        : {};
    const raw = env?.VITE_ENABLE_DEMO_SIMULATOR;
    if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
      const normalized = String(raw).trim().toLowerCase();
      return normalized === 'true' || normalized === '1' || normalized === 'yes';
    }
    return Boolean(env?.DEV);
  } catch {
    return false;
  }
}
