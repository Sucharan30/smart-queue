/**
 * Shared patient input validation helpers aligned strictly with backend rules.
 */

const INDIAN_MOBILE_REGEX = /^(?:\+91|91|0)?([6-9]\d{9})$/;

const REPEATED_NAME_PUNCT = ['..', '--', "''", ',,'];
const ALLOWED_NAME_CHAR_RE = /^[\p{L}\p{M}\p{Nd}\s.\-',]$/u;
const UNICODE_LETTER_RE = /\p{L}/u;

export function validatePatientName(rawName) {
  const cleaned = typeof rawName === 'string' ? rawName.trim().replace(/\s+/g, ' ') : '';
  if (!cleaned) {
    return { isValid: false, cleaned: '', errorCode: 'nameRequired', error: 'Patient full name is required.' };
  }
  if (cleaned.length < 2) {
    return { isValid: false, cleaned, errorCode: 'nameMinLength', error: 'Full name must be at least 2 characters long.' };
  }
  if (cleaned.length > 150) {
    return { isValid: false, cleaned, errorCode: 'nameMaxLength', error: 'Full name must be under 150 characters.' };
  }

  const chars = Array.from(cleaned);
  if (!UNICODE_LETTER_RE.test(chars[0])) {
    return {
      isValid: false,
      cleaned,
      errorCode: 'nameStartLetter',
      error: 'Full name must start with a letter and cannot consist of numbers or symbols.',
    };
  }

  for (const seq of REPEATED_NAME_PUNCT) {
    if (cleaned.includes(seq)) {
      return {
        isValid: false,
        cleaned,
        errorCode: 'nameRepeatedPunct',
        error: 'Please enter a valid patient name without repeated punctuation.',
      };
    }
  }

  let letterCount = 0;
  for (const ch of chars) {
    if (!ALLOWED_NAME_CHAR_RE.test(ch)) {
      return {
        isValid: false,
        cleaned,
        errorCode: 'nameInvalidSymbols',
        error: 'Full name contains unsupported symbols. Please use letters, spaces, and standard initials.',
      };
    }
    if (UNICODE_LETTER_RE.test(ch)) {
      letterCount += 1;
    }
  }

  if (letterCount < 2) {
    return {
      isValid: false,
      cleaned,
      errorCode: 'nameTooFewLetters',
      error: 'Please enter a valid patient full name with at least 2 letters.',
    };
  }

  return { isValid: true, cleaned, errorCode: '', error: '' };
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
