/**
 * Timezone-safe UTC-to-Hospital local formatting utilities.
 * Never manually adds fixed hour offsets; uses browser Intl APIs with explicit IANA timezone.
 */

export const DEFAULT_HOSPITAL_TIMEZONE = 'Asia/Kolkata';

/**
 * Ensures ISO datetime strings from backend are always interpreted as UTC,
 * even if an upstream response omitted an explicit offset suffix.
 */
export function parseUtcTimestamp(timestampInput) {
  if (!timestampInput) return null;
  if (timestampInput instanceof Date) return timestampInput;

  const raw = String(timestampInput).trim();
  if (!raw) return null;

  // Check if ISO string already contains timezone info ('Z' or ±HH:MM / ±HHMM)
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const normalized = hasTimezone ? raw : `${raw}Z`;
  const parsed = new Date(normalized);

  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const LOCALE_BY_LANG = {
  en: 'en-IN',
  hi: 'hi-IN',
  mr: 'mr-IN',
};

export function formatHospitalDateTime(
  timestampInput,
  timeZone = DEFAULT_HOSPITAL_TIMEZONE,
  language = 'en'
) {
  const dateObj = parseUtcTimestamp(timestampInput);
  if (!dateObj) return '—';

  const tz = timeZone || DEFAULT_HOSPITAL_TIMEZONE;
  const locale = LOCALE_BY_LANG[language] || 'en-IN';
  try {
    const formatted = new Intl.DateTimeFormat(locale, {
      timeZone: tz,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(dateObj);

    return tz === 'Asia/Kolkata' ? `${formatted} IST` : formatted;
  } catch {
    return dateObj.toLocaleString();
  }
}

export function formatHospitalTime(
  timestampInput,
  timeZone = DEFAULT_HOSPITAL_TIMEZONE,
  language = 'en'
) {
  const dateObj = parseUtcTimestamp(timestampInput);
  if (!dateObj) return '—';

  const tz = timeZone || DEFAULT_HOSPITAL_TIMEZONE;
  const locale = LOCALE_BY_LANG[language] || 'en-IN';
  try {
    const formatted = new Intl.DateTimeFormat(locale, {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(dateObj);

    return tz === 'Asia/Kolkata' ? `${formatted} IST` : formatted;
  } catch {
    return dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
}
