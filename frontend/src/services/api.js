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

  // 5. Generic API Errors (400, 404, 409 conflict, etc.)
  let message = fallbackMessage;
  if (typeof detail === 'string' && detail.trim()) {
    message = detail.trim();
  } else if (detail && typeof detail === 'object' && typeof detail.message === 'string') {
    message = detail.message;
  } else if (status >= 500) {
    message = 'The hospital server encountered an unexpected error. Please try again shortly.';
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

export default apiClient;
