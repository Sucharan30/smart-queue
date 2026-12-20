import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';

const ProtectedRoute = ({ children, allowedRoles = null }) => {
  const { isAuthenticated, verifying, user } = useAuth();
  const { dict, format } = useI18n();
  const location = useLocation();
  const p = dict.protected || {};

  if (verifying) {
    return (
      <div className="py-20 text-center space-y-3">
        <Loader2 className="h-8 w-8 text-teal-600 dark:text-teal-400 animate-spin mx-auto" />
        <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
          {p.verifying || 'Verifying staff credentials...'}
        </p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/staff/login" state={{ from: location }} replace />;
  }

  if (allowedRoles && user && !allowedRoles.includes(user.role)) {
    return (
      <div className="py-16 max-w-lg mx-auto px-4 text-center space-y-3">
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
          {p.restrictedTitle || 'Access Restricted'}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {format(p.restrictedBody || 'Your role ({role}) does not have permission to view this clinical console page.', {
            role: user.role,
          })}
        </p>
      </div>
    );
  }

  return children;
};

export default ProtectedRoute;
