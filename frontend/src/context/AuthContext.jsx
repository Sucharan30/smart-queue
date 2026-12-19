import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  AUTH_TOKEN_STORAGE_KEY,
  AUTH_USER_STORAGE_KEY,
  getStaffMe,
  staffLogin,
  staffLogout,
  subscribeAuthExpired,
} from '../services/api';

const AuthContext = createContext(null);

function readStoredUser() {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(AUTH_USER_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function readStoredToken() {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readStoredUser);
  const [token, setToken] = useState(readStoredToken);
  const [verifying, setVerifying] = useState(() => Boolean(readStoredToken()));
  const [sessionExpiredMessage, setSessionExpiredMessage] = useState(null);

  const clearSession = useCallback((expiredMsg = null) => {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
        window.localStorage.removeItem(AUTH_USER_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
    setToken(null);
    setUser(null);
    if (expiredMsg) {
      setSessionExpiredMessage(expiredMsg);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeAuthExpired(() => {
      clearSession('Your staff session has expired. Please sign in again.');
    });
    return unsubscribe;
  }, [clearSession]);

  useEffect(() => {
    if (!token) {
      setVerifying(false);
      return;
    }

    let cancelled = false;
    const verify = async () => {
      setVerifying(true);
      try {
        const profile = await getStaffMe();
        if (!cancelled) {
          setUser(profile);
          try {
            window.localStorage.setItem(AUTH_USER_STORAGE_KEY, JSON.stringify(profile));
          } catch {
            // Ignore
          }
        }
      } catch (err) {
        if (!cancelled && err?.response?.status === 401) {
          clearSession('Your staff session expired. Please sign in again.');
        }
      } finally {
        if (!cancelled) {
          setVerifying(false);
        }
      }
    };
    verify();

    return () => {
      cancelled = true;
    };
  }, [token, clearSession]);

  const login = async (username, password) => {
    setSessionExpiredMessage(null);
    const res = await staffLogin(username, password);
    try {
      window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, res.access_token);
      window.localStorage.setItem(AUTH_USER_STORAGE_KEY, JSON.stringify(res.user));
    } catch {
      // Ignore storage error
    }
    setToken(res.access_token);
    setUser(res.user);
    return res.user;
  };

  const logout = async () => {
    try {
      if (token) {
        await staffLogout();
      }
    } catch {
      // Clear local session regardless of network hiccup
    } finally {
      clearSession(null);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated: Boolean(token && user),
        verifying,
        sessionExpiredMessage,
        clearSessionExpiredMessage: () => setSessionExpiredMessage(null),
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
