import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const ProtectedRoute = ({ children, allowedRoles = null }) => {
  const { isAuthenticated, verifying, user } = useAuth();
  const location = useLocation();

  if (verifying) {
    return (
      <div className="py-20 text-center space-y-3">
        <Loader2 className="h-8 w-8 text-teal-600 animate-spin mx-auto" />
        <p className="text-sm font-medium text-slate-600">Verifying staff credentials...</p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/staff/login" state={{ from: location }} replace />;
  }

  if (allowedRoles && user && !allowedRoles.includes(user.role)) {
    return (
      <div className="py-16 max-w-lg mx-auto px-4 text-center space-y-3">
        <h1 className="text-xl font-black text-slate-900">Access Restricted</h1>
        <p className="text-sm text-slate-600">
          Your role ({user.role}) does not have permission to view this clinical console page.
        </p>
      </div>
    );
  }

  return children;
};

export default ProtectedRoute;
