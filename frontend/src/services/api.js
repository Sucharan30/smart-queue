import axios from 'axios';

// Centralized API Base URL configured via Vite environment variables
// Local development default: http://localhost:8000
// Production (Vercel): Set VITE_API_BASE_URL in Vercel project settings to your Render backend URL
const API_BASE_URL = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_BASE_URL) || 'http://localhost:8000';

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  },
});

function cleanValidationMsg(rawMsg) {
  if (!rawMsg) return 'Please check this input.';
  return String(rawMsg).replace(/^Value error,\s*/i, '').trim();
}

/**
 * Classifies Axios errors accurately so users never receive misleading messages.
 * Categories:
 * - BACKEND_UNAVAILABLE: Network/CORS/timeout where no HTTP response came back.
 * - DATABASE_UNAVAILABLE: Server returned HTTP 503 / DATABASE_UNAVAILABLE.
 * - DUPLICATE_ACTIVE_REGISTRATION / DUPLICATE_CONFIRMATION_STALE: HTTP 409 duplicate guard.
 * - VALIDATION_ERROR: HTTP 422 Pydantic validation with cleaned fieldErrors map.
 * - API_ERROR: HTTP 400/404/409/500 with sanitized detail string.
 */
export function parseApiError(error, fallbackMessage = 'An unexpected error occurred. Please try again.') {
  // 1. Network / timeout / server unreachable
  if (!error?.response) {
    return {
      category: 'BACKEND_UNAVAILABLE',
      status: 0,
      message: 'Unable to reach the hospital backend server. Please verify the API server is running and check your network connection.',
      fieldErrors: {},
      existingToken: null,
    };
  }

  const { status, data } = error.response;
  const detail = data?.detail;

  // 2. Database unavailable (HTTP 503 or explicit error code)
  if (status === 503 || data?.error_code === 'DATABASE_UNAVAILABLE') {
    return {
      category: 'DATABASE_UNAVAILABLE',
      status: 503,
      message:
        typeof detail === 'string' && detail
          ? detail
          : 'The hospital server is online, but the database service is temporarily unavailable. Please try again shortly.',
      fieldErrors: {},
      existingToken: null,
    };
  }

  // 3. Duplicate active registration prompt (HTTP 409 structured payload)
  if (
    status === 409 &&
    detail &&
    typeof detail === 'object' &&
    (detail.code === 'DUPLICATE_ACTIVE_REGISTRATION' || detail.code === 'DUPLICATE_CONFIRMATION_STALE')
  ) {
    return {
      category: detail.code,
      status: 409,
      message: detail.message || 'An active registration already exists for this patient today.',
      fieldErrors: {},
      existingToken: detail.existing_token || null,
    };
  }

  // 4. Pydantic validation errors (HTTP 422)
  if (status === 422 && Array.isArray(detail)) {
    const fieldErrors = {};
    const messages = [];

    for (const item of detail) {
      const loc = Array.isArray(item.loc) ? item.loc : [];
      const fieldName = loc.length > 0 ? String(loc[loc.length - 1]) : 'general';
      const cleaned = cleanValidationMsg(item.msg);
      if (!fieldErrors[fieldName]) {
        fieldErrors[fieldName] = cleaned;
      }
      messages.push(cleaned);
    }

    return {
      category: 'VALIDATION_ERROR',
      status: 422,
      message: messages[0] || 'Please correct the highlighted form fields and try again.',
      fieldErrors,
      existingToken: null,
    };
  }

  // 5. Auth / Permission / Rate limit errors (clean non-technical wording)
  if (status === 401) {
    return {
      category: 'UNAUTHORIZED',
      status: 401,
      message:
        typeof detail === 'string' && detail.trim()
          ? detail.trim()
          : 'Authentication required. Please sign in again.',
      fieldErrors: {},
      existingToken: null,
    };
  }

  if (status === 403) {
    return {
      category: 'FORBIDDEN',
      status: 403,
      message: 'You do not have permission to perform this hospital action.',
      fieldErrors: {},
      existingToken: null,
    };
  }

  if (status === 429) {
    return {
      category: 'RATE_LIMITED',
      status: 429,
      message: 'Too many requests in a short time. Please wait a minute and try again.',
      fieldErrors: {},
      existingToken: null,
    };
  }

  // 6. Generic API Errors (400, 404, 409 conflict, 500+, etc.) — N12: mask SQL/technical leakage
  const leaksTechnicalInternals = (text) =>
    /traceback|sqlalchemy|psycopg|sqlite3|select\s+.+from|insert\s+into|password=|database_url|exception:/i.test(
      String(text || '')
    );

  let message = fallbackMessage;
  if (status >= 500) {
    message = 'The hospital service is temporarily experiencing an issue. Please try again or contact the registration desk.';
  } else if (typeof detail === 'string' && detail.trim() && !leaksTechnicalInternals(detail)) {
    message = detail.trim();
  } else if (
    detail &&
    typeof detail === 'object' &&
    typeof detail.message === 'string' &&
    !leaksTechnicalInternals(detail.message)
  ) {
    message = detail.message;
  }

  return {
    category: 'API_ERROR',
    status,
    message,
    fieldErrors: {},
    existingToken: null,
  };
}

/**
 * Verifies BOTH backend liveness (/api/health) and true database readiness (/api/ready).
 * Never claims database is connected unless /api/ready succeeds with status 'ready'.
 */
export const checkHealth = async () => {
  try {
    const healthRes = await apiClient.get('/api/health');
    const healthData = healthRes.data;

    try {
      const readyRes = await apiClient.get('/api/ready');
      const readyData = readyRes.data;
      const isReady =
        readyRes.status === 200 &&
        readyData?.status === 'ready' &&
        readyData?.database?.status === 'connected';

      if (isReady) {
        return {
          overallStatus: 'connected',
          backendOnline: true,
          databaseConnected: true,
          message: readyData?.database?.message || 'Backend API and database readiness verified.',
          data: healthData,
        };
      }

      return {
        overallStatus: 'database_unavailable',
        backendOnline: true,
        databaseConnected: false,
        message: readyData?.database?.message || 'Backend is online, but database readiness could not be confirmed.',
        data: healthData,
      };
    } catch (readyError) {
      // Backend responded on /api/health, /api/ready returned 503 or error -> DB unavailable
      const readyPayload = readyError?.response?.data;
      return {
        overallStatus: 'database_unavailable',
        backendOnline: true,
        databaseConnected: false,
        message:
          readyPayload?.database?.message ||
          readyPayload?.detail ||
          'Backend server is online, but the database is unreachable or unconfigured.',
        data: healthData,
      };
    }
  } catch (error) {
    return {
      overallStatus: 'backend_unavailable',
      backendOnline: false,
      databaseConnected: false,
      message: 'Unable to reach backend API server.',
      error,
    };
  }
};

/**
 * Readiness Check API Service (Readiness Probe: GET /api/ready)
 */
export const checkReadiness = async () => {
  try {
    const response = await apiClient.get('/api/ready');
    return { isReady: true, data: response.data };
  } catch (error) {
    return { isReady: false, error: error?.response?.data || error?.message };
  }
};

// ============================================================================
// CLINIC, DEPARTMENT & DOCTOR SERVICES
// ============================================================================

export const getClinics = async () => {
  const response = await apiClient.get('/api/clinics');
  return response.data;
};

export const getDepartments = async (clinicId) => {
  if (!clinicId) return [];
  const response = await apiClient.get(`/api/clinics/${clinicId}/departments`);
  return response.data;
};

export const getDoctors = async (departmentId) => {
  if (!departmentId) return [];
  const response = await apiClient.get(`/api/departments/${departmentId}/doctors`);
  return response.data;
};

// ============================================================================
// PATIENT REGISTRATION & TOKEN SERVICES
// ============================================================================

export const registerPatient = async (payload) => {
  const response = await apiClient.post('/api/patients/register', payload);
  return response.data;
};

export const getTokenDetails = async (tokenId) => {
  const response = await apiClient.get(`/api/tokens/${tokenId}`);
  return response.data;
};

export const getTokenEvents = async (tokenId) => {
  const response = await apiClient.get(`/api/tokens/${tokenId}/events`);
  return response.data;
};

export const getRegistrations = async (params = {}) => {
  const response = await apiClient.get('/api/registrations', { params });
  return response.data;
};

// ============================================================================
// CORE QUEUE ENGINE SERVICES
// ============================================================================

export const getTokenPosition = async (tokenId) => {
  const response = await apiClient.get(`/api/tokens/${tokenId}/position`);
  return response.data;
};

export const getTokenWaitingTime = async (tokenId) => {
  const response = await apiClient.get(`/api/tokens/${tokenId}/waiting-time`);
  return response.data;
};

export const markPatientPresent = async (tokenId) => {
  const response = await apiClient.post(`/api/tokens/${tokenId}/present`);
  return response.data;
};

export const startConsultation = async (tokenId) => {
  const response = await apiClient.post(`/api/tokens/${tokenId}/start-consultation`);
  return response.data;
};

export const completeConsultation = async (tokenId) => {
  const response = await apiClient.post(`/api/tokens/${tokenId}/complete-consultation`);
  return response.data;
};

export const getDepartmentQueue = async (departmentId, dateFilter = null) => {
  const params = dateFilter ? { date: dateFilter } : {};
  const response = await apiClient.get(`/api/queues/${departmentId}`, { params });
  return response.data;
};

export const callNextPatient = async (departmentId) => {
  const response = await apiClient.post(`/api/queues/${departmentId}/call-next`);
  return response.data;
};

export const lookupTokenTracking = async (tokenNumber, filters = {}) => {
  const params = { token_number: tokenNumber };
  if (filters.clinicId) params.clinic_id = filters.clinicId;
  if (filters.departmentId) params.department_id = filters.departmentId;
  if (filters.date) params.date = filters.date;
  const response = await apiClient.get('/api/tokens/lookup', { params });
  return response.data;
};

export const trackTokenSummary = async (tokenId) => {
  const response = await apiClient.get(`/api/tokens/${tokenId}/track`);
  return response.data;
};

// ---------------------------------------------------------------------------
// Checkpoint 4, 5 & 6: Auth Session Interceptor, Resilience & Admin APIs
// ---------------------------------------------------------------------------

export const AUTH_TOKEN_STORAGE_KEY = 'cow_staff_jwt';
export const AUTH_USER_STORAGE_KEY = 'cow_staff_user';

const authExpiredListeners = new Set();

export function subscribeAuthExpired(callback) {
  authExpiredListeners.add(callback);
  return () => authExpiredListeners.delete(callback);
}

apiClient.interceptors.request.use((config) => {
  try {
    if (typeof window !== 'undefined') {
      const token = window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
      if (token) {
        config.headers = config.headers || {};
        if (!config.headers.Authorization) {
          config.headers.Authorization = `Bearer ${token}`;
        }
      }
    }
  } catch {
    // Ignore storage access errors in headless test runners
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const reqUrl = String(error?.config?.url || '');
    if (
      error?.response?.status === 401 &&
      !reqUrl.includes('/api/auth/login')
    ) {
      authExpiredListeners.forEach((cb) => {
        try {
          cb();
        } catch {
          // Ignore callback error
        }
      });
    }
    return Promise.reject(error);
  }
);

export const staffLogin = async (username, password) => {
  const response = await apiClient.post('/api/auth/login', { username, password });
  return response.data;
};

export const staffLogout = async () => {
  const response = await apiClient.post('/api/auth/logout');
  return response.data;
};

export const getStaffMe = async () => {
  const response = await apiClient.get('/api/auth/me');
  return response.data;
};

export const markPatientMissed = async (tokenId, payload = {}) => {
  const response = await apiClient.post(`/api/tokens/${tokenId}/miss`, payload);
  return response.data;
};

export const reenterMissedToken = async (tokenId, payload = {}) => {
  const response = await apiClient.post(`/api/tokens/${tokenId}/reenter`, payload);
  return response.data;
};

export const cancelQueueToken = async (tokenId, reason) => {
  const response = await apiClient.post(`/api/tokens/${tokenId}/cancel`, { reason });
  return response.data;
};

export const assignEmergencyPriority = async (tokenId, reason) => {
  const response = await apiClient.post(`/api/tokens/${tokenId}/emergency`, { reason });
  return response.data;
};

export const removeEmergencyPriority = async (tokenId, reason = 'Urgency resolved') => {
  const response = await apiClient.delete(`/api/tokens/${tokenId}/emergency`, {
    data: { reason },
  });
  return response.data;
};

export const pauseDepartmentQueue = async (departmentId, reason) => {
  const response = await apiClient.post(`/api/queues/${departmentId}/pause`, { reason });
  return response.data;
};

export const resumeDepartmentQueue = async (departmentId) => {
  const response = await apiClient.post(`/api/queues/${departmentId}/resume`);
  return response.data;
};

export const updateDoctorAvailability = async (doctorId, payload) => {
  const response = await apiClient.patch(`/api/doctors/${doctorId}/availability`, payload);
  return response.data;
};

export const getDoctorAvailabilityHistory = async (doctorId) => {
  const response = await apiClient.get(`/api/doctors/${doctorId}/availability-history`);
  return response.data;
};

export const getOperationalSettings = async (params = {}) => {
  const response = await apiClient.get('/api/settings/operational', { params });
  return response.data;
};

export const updateOperationalSettings = async (payload) => {
  const response = await apiClient.patch('/api/settings/operational', payload);
  return response.data;
};

export const getTokenNotifications = async (tokenId) => {
  const response = await apiClient.get(`/api/tokens/${tokenId}/notifications`);
  return response.data;
};

export const updateWhatsAppConsent = async (tokenId, whatsappOptIn) => {
  const response = await apiClient.post(`/api/tokens/${tokenId}/whatsapp-consent`, {
    whatsapp_opt_in: Boolean(whatsappOptIn),
  });
  return response.data;
};

export const getStaffNotifications = async (params = {}) => {
  const response = await apiClient.get('/api/staff/notifications', { params });
  return response.data;
};

export const getFailedNotifications = async (limit = 50) => {
  const response = await apiClient.get('/api/staff/notifications/failed', { params: { limit } });
  return response.data;
};

export const retryFailedNotification = async (notificationId, clearSimulationFailure = false) => {
  const response = await apiClient.post(`/api/staff/notifications/${notificationId}/retry`, {
    clear_simulation_failure: clearSimulationFailure,
  });
  return response.data;
};

export const processNotificationOutbox = async (limit = 25) => {
  const response = await apiClient.post('/api/staff/notifications/process-outbox', null, {
    params: { limit },
  });
  return response.data;
};

export const getAdminSystemStatus = async () => {
  const response = await apiClient.get('/api/admin/system-status');
  return response.data;
};

export const getAuditLogs = async (params = {}) => {
  const response = await apiClient.get('/api/admin/audit-logs', { params });
  return response.data;
};

export const getStaffUsers = async () => {
  const response = await apiClient.get('/api/admin/staff-users');
  return response.data;
};

export const createStaffUser = async (payload) => {
  const response = await apiClient.post('/api/admin/staff-users', payload);
  return response.data;
};

export const updateStaffUser = async (userId, payload) => {
  const response = await apiClient.patch(`/api/admin/staff-users/${userId}`, payload);
  return response.data;
};

export default apiClient;
