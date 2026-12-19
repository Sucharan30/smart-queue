import test from 'node:test';
import assert from 'node:assert/strict';

import { validateAndFormatIndianPhone, validatePatientName } from '../src/utils/validation.js';
import { formatHospitalDateTime, formatHospitalTime, parseUtcTimestamp } from '../src/utils/datetime.js';
import { translations, getTranslation, interpolate } from '../src/i18n/translations.js';
import {
  getTrackerPositionCopy,
  getStaffQueueDisplayState,
  extractCalledAndReadyLists,
} from '../src/utils/queueDisplay.js';
import apiClient, {
  parseApiError,
  checkHealth,
  lookupTokenTracking,
  trackTokenSummary,
  staffLogin,
  getTokenNotifications,
  assignEmergencyPriority,
  markPatientMissed,
  pauseDepartmentQueue,
} from '../src/services/api.js';

// Note: import api helpers dynamically or replicate env check safely if import.meta.env is undefined in plain node
// Vite sets import.meta.env, whereas plain node may have import.meta.env === undefined. Let's check validation & datetime first
// and dynamically inspect parseApiError carefully.

test('Indian mobile validation rejects 1234567890 and 0000000000', () => {
  for (const invalid of ['1234567890', '0000000000', '01234567890', '+911234567890', '5555555555', '98765']) {
    const res = validateAndFormatIndianPhone(invalid);
    assert.equal(res.isValid, false, `Expected '${invalid}' to be rejected`);
    assert.ok(res.error.length > 0);
  }
});

test('Indian mobile validation accepts valid 6-9 numbers and prefixes', () => {
  const cases = [
    ['9876543210', '+919876543210'],
    ['6123456789', '+916123456789'],
    ['09876543210', '+919876543210'],
    ['919876543210', '+919876543210'],
    ['+91 98765-43210', '+919876543210'],
  ];
  for (const [input, expected] of cases) {
    const res = validateAndFormatIndianPhone(input);
    assert.equal(res.isValid, true, `Expected '${input}' to be valid`);
    assert.equal(res.normalized, expected);
  }
});

test('Patient name validation trims and requires >= 2 characters', () => {
  assert.equal(validatePatientName('  ').isValid, false);
  assert.equal(validatePatientName('A').isValid, false);
  assert.equal(validatePatientName('  Meera  ').isValid, true);
  assert.equal(validatePatientName('  Meera  ').cleaned, 'Meera');
});

test('UTC timestamp parsing and Asia/Kolkata formatting', () => {
  // Naive timestamp string should still be treated as UTC and converted +05:30 to Asia/Kolkata
  const parsedNaive = parseUtcTimestamp('2026-12-09T07:00:00');
  assert.equal(parsedNaive.toISOString(), '2026-12-09T07:00:00.000Z');

  // 07:00:00 UTC is 12:30 PM IST in Asia/Kolkata
  const formattedTime = formatHospitalTime('2026-12-09T07:00:00Z', 'Asia/Kolkata');
  assert.match(formattedTime, /12:30/i);
  assert.match(formattedTime, /IST/);

  const formattedFull = formatHospitalDateTime('2026-12-09T07:00:00+00:00', 'Asia/Kolkata');
  assert.match(formattedFull, /09.*Dec.*2026/i);
  assert.match(formattedFull, /12:30/i);
  assert.match(formattedFull, /IST/);
});

test('parseApiError accurately distinguishes backend offline vs DB 503 vs validation 422 vs duplicate 409', () => {
  const networkErr = parseApiError({ message: 'Network Error' });
  assert.equal(networkErr.category, 'BACKEND_UNAVAILABLE');
  assert.match(networkErr.message, /backend server/i);

  const dbDownErr = parseApiError({
    response: {
      status: 503,
      data: {
        error_code: 'DATABASE_UNAVAILABLE',
        detail: 'The hospital database service is temporarily unavailable.',
      },
    },
  });
  assert.equal(dbDownErr.category, 'DATABASE_UNAVAILABLE');
  assert.match(dbDownErr.message, /database/i);
  assert.doesNotMatch(dbDownErr.message, /FastAPI.*running/i);

  const validationErr = parseApiError({
    response: {
      status: 422,
      data: {
        detail: [
          {
            loc: ['body', 'phone_number'],
            msg: 'Value error, Please enter a valid 10-digit Indian mobile number.',
          },
        ],
      },
    },
  });
  assert.equal(validationErr.category, 'VALIDATION_ERROR');
  assert.equal(validationErr.fieldErrors.phone_number, 'Please enter a valid 10-digit Indian mobile number.');
  assert.doesNotMatch(validationErr.message, /Value error/);

  const dupErr = parseApiError({
    response: {
      status: 409,
      data: {
        detail: {
          code: 'DUPLICATE_ACTIVE_REGISTRATION',
          message: 'Patient already holds an active token.',
          existing_token: { token_id: 'abc', token_number: 'GM-001', status: 'WAITING' },
        },
      },
    },
  });
  assert.equal(dupErr.category, 'DUPLICATE_ACTIVE_REGISTRATION');
  assert.equal(dupErr.existingToken.token_number, 'GM-001');
});

test('checkHealth does not falsely report connected unless /api/ready verifies database', async () => {
  const originalAdapter = apiClient.defaults.adapter;
  try {
    // Case 1: /api/health reports connected, but /api/ready returns 503 -> must report database_unavailable!
    apiClient.defaults.adapter = async (config) => {
      if (config.url === '/api/health') {
        return {
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
          data: { api: 'online', database: { status: 'connected' }, timestamp: '2026-12-09T07:00:00Z' },
        };
      }
      const err = new Error('Service Unavailable');
      err.response = {
        status: 503,
        data: { status: 'not_ready', database: { status: 'disconnected', message: 'Database down' } },
      };
      throw err;
    };
    const resDbDown = await checkHealth();
    assert.equal(resDbDown.overallStatus, 'database_unavailable');
    assert.equal(resDbDown.databaseConnected, false);

    // Case 2: Both /api/health and /api/ready succeed -> connected
    apiClient.defaults.adapter = async (config) => ({
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
      data:
        config.url === '/api/ready'
          ? { status: 'ready', database: { status: 'connected', message: 'Ready' } }
          : { api: 'online', database: { status: 'connected' } },
    });
    const resOk = await checkHealth();
    assert.equal(resOk.overallStatus, 'connected');
    assert.equal(resOk.databaseConnected, true);
  } finally {
    apiClient.defaults.adapter = originalAdapter;
  }
});

test('Bug 1: extractCalledAndReadyLists preserves multiple called and ready patients FIFO', () => {
  const { calledList, readyList } = extractCalledAndReadyLists({
    called_patients: [
      { token_id: 't1', token_number: 'GM-001', status: 'CALLED' },
      { token_id: 't2', token_number: 'GM-002', status: 'CALLED' },
    ],
    ready_patients: [
      { token_id: 't3', token_number: 'GM-003', status: 'READY' },
      { token_id: 't4', token_number: 'GM-004', status: 'READY' },
    ],
  });
  assert.equal(calledList.length, 2);
  assert.equal(calledList[0].token_number, 'GM-001');
  assert.equal(calledList[1].token_number, 'GM-002');
  assert.equal(readyList.length, 2);
  assert.equal(readyList[0].token_number, 'GM-003');
});

test('Bug 5: getTrackerPositionCopy never claims next in queue when patients_ahead > 0 or consultation active', () => {
  const tr = getTranslation('en').tracker;

  const pos2 = getTrackerPositionCopy(
    { status: 'WAITING', queue_position: 2, patients_ahead: 1 },
    { is_consultation_in_progress: false },
    tr,
    interpolate
  );
  assert.equal(pos2.headline, 'Position 2');
  assert.match(pos2.subtext, /1 patient ahead/);

  const pos1WithConsult = getTrackerPositionCopy(
    { status: 'WAITING', queue_position: 1, patients_ahead: 0 },
    { is_consultation_in_progress: true },
    tr,
    interpolate
  );
  assert.equal(pos1WithConsult.headline, 'Position 1');
  assert.match(pos1WithConsult.subtext, /Consultation currently in progress/i);

  const calledCopy = getTrackerPositionCopy(
    { status: 'CALLED', queue_position: null, patients_ahead: 0 },
    {},
    tr,
    interpolate
  );
  assert.match(calledCopy.subtext, /proceed immediately/i);
});

test('Bug 6 & 7: lookupTokenTracking and trackTokenSummary use single indexed endpoints', async () => {
  const originalAdapter = apiClient.defaults.adapter;
  const calledUrls = [];
  try {
    apiClient.defaults.adapter = async (config) => {
      calledUrls.push(config.url);
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { token: { id: 'tok-55', token_number: 'GM-055' } },
      };
    };

    const resLookup = await lookupTokenTracking('GM-055');
    assert.equal(resLookup.token.token_number, 'GM-055');
    assert.equal(calledUrls[0], '/api/tokens/lookup');

    const resTrack = await trackTokenSummary('tok-55');
    assert.equal(resTrack.token.id, 'tok-55');
    assert.equal(calledUrls[1], '/api/tokens/tok-55/track');
  } finally {
    apiClient.defaults.adapter = originalAdapter;
  }
});

test('Bug 8: getStaffQueueDisplayState strictly separates loading, error, and empty states', () => {
  assert.equal(getStaffQueueDisplayState({ loading: true, fetchError: null, queueData: null }), 'loading');
  assert.equal(
    getStaffQueueDisplayState({ loading: false, fetchError: { message: 'Down' }, queueData: null }),
    'error'
  );
  assert.equal(
    getStaffQueueDisplayState({ loading: false, fetchError: null, queueData: { waiting_patients: [] } }),
    'empty'
  );
  assert.equal(
    getStaffQueueDisplayState({
      loading: false,
      fetchError: null,
      queueData: { waiting_patients: [{ token_id: '1' }] },
    }),
    'populated'
  );
});

test('Bug 11: Multilingual translations exist cleanly for en, hi, and mr across patient flows', () => {
  for (const lang of ['en', 'hi', 'mr']) {
    const dict = translations[lang];
    assert.ok(dict.nav.registerPatient.length > 0);
    assert.ok(dict.landing.heroHeadline1.length > 0);
    assert.ok(dict.registration.submitBtn.length > 0);
    assert.ok(dict.registration.validation.phoneInvalid.length > 0);
    assert.ok(dict.tracker.statuses.CALLED.length > 0);
    assert.ok(dict.pages.privacy.title.length > 0);
    assert.ok(dict.pages.terms.title.length > 0);
    assert.ok(dict.pages.contact.title.length > 0);
  }
});

test('Checkpoint 4-6: Missed/cancelled position wording and new API endpoints operate cleanly', async () => {
  for (const lang of ['en', 'hi', 'mr']) {
    const tr = getTranslation(lang).tracker;
    const missedCopy = getTrackerPositionCopy({ status: 'MISSED' }, {}, tr, interpolate);
    assert.ok(missedCopy.headline.length > 0);
    assert.ok(missedCopy.subtext.length > 0);
    const cancelledCopy = getTrackerPositionCopy({ status: 'CANCELLED' }, {}, tr, interpolate);
    assert.ok(cancelledCopy.headline.length > 0);
  }

  const originalAdapter = apiClient.defaults.adapter;
  const calls = [];
  try {
    apiClient.defaults.adapter = async (config) => {
      calls.push({ method: config.method.toUpperCase(), url: config.url });
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { access_token: 'jwt-sample', notifications: [], is_simulation: true },
      };
    };

    await staffLogin('nurse', 'Test@1234');
    await getTokenNotifications('tok-1');
    await assignEmergencyPriority('tok-1', 'Triage emergency');
    await markPatientMissed('tok-1', { force_override: true, reason: 'Absent' });
    await pauseDepartmentQueue('dept-1', 'Cleaning');

    assert.deepEqual(calls, [
      { method: 'POST', url: '/api/auth/login' },
      { method: 'GET', url: '/api/tokens/tok-1/notifications' },
      { method: 'POST', url: '/api/tokens/tok-1/emergency' },
      { method: 'POST', url: '/api/tokens/tok-1/miss' },
      { method: 'POST', url: '/api/queues/dept-1/pause' },
    ]);
  } finally {
    apiClient.defaults.adapter = originalAdapter;
  }
});
