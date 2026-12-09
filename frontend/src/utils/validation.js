/**
 * Shared patient input validation helpers aligned strictly with backend rules.
 */

const INDIAN_MOBILE_REGEX = /^(?:\+91|91|0)?([6-9]\d{9})$/;

export function validatePatientName(rawName) {
  const cleaned = typeof rawName === 'string' ? rawName.trim() : '';
  if (!cleaned) {
    return { isValid: false, cleaned: '', error: 'Patient full name is required.' };
  }
  if (cleaned.length < 2) {
    return { isValid: false, cleaned, error: 'Full name must be at least 2 characters long.' };
  }
  if (cleaned.length > 150) {
    return { isValid: false, cleaned, error: 'Full name must be under 150 characters.' };
  }
  return { isValid: true, cleaned, error: '' };
}

export function validateAndFormatIndianPhone(rawPhone) {
  if (!rawPhone || typeof rawPhone !== 'string') {
    return { isValid: false, normalized: '', error: 'Mobile number is required.' };
  }

  const cleaned = rawPhone.trim().replace(/[\s\-\(\)\.]/g, '');
  if (!cleaned) {
    return { isValid: false, normalized: '', error: 'Mobile number is required.' };
  }

  const match = INDIAN_MOBILE_REGEX.exec(cleaned);
  if (!match) {
    return {
      isValid: false,
      normalized: '',
      error:
        'Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9 (e.g. 9876543210 or +919876543210).',
    };
  }

  return {
    isValid: true,
    normalized: `+91${match[1]}`,
    error: '',
  };
}
