import React from 'react';
import { Link } from 'react-router-dom';
import { FileQuestion, ArrowLeft, UserPlus, Home } from 'lucide-react';

const NotFoundPage = () => {
  return (
    <div className="py-16 sm:py-24 max-w-xl mx-auto px-4 sm:px-6 text-center space-y-6">
      <div className="inline-flex items-center justify-center h-16 w-16 rounded-2xl bg-teal-50 border border-teal-200 text-teal-600 mx-auto">
        <FileQuestion className="h-8 w-8" />
      </div>

      <div className="space-y-2">
        <span className="text-xs font-bold uppercase tracking-widest text-teal-700 block">
          Page Not Found (404)
        </span>
        <h1 className="text-3xl sm:text-4xl font-black text-slate-900 tracking-tight">
          We couldn&apos;t find that page
        </h1>
        <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
          The page you requested does not exist or may have been moved. Use one of the options below to continue.
        </p>
      </div>

      <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
        <Link
          to="/"
          className="w-full sm:w-auto px-6 py-3 rounded-xl font-bold text-sm text-white bg-teal-600 hover:bg-teal-700 shadow-sm transition-colors flex items-center justify-center space-x-2"
        >
          <Home className="h-4 w-4" />
          <span>Return to Homepage</span>
        </Link>

        <Link
          to="/register"
          className="w-full sm:w-auto px-6 py-3 rounded-xl font-semibold text-sm text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 transition-colors flex items-center justify-center space-x-2"
        >
          <UserPlus className="h-4 w-4 text-teal-600" />
          <span>Patient Registration</span>
        </Link>
      </div>
    </div>
  );
};

export default NotFoundPage;
