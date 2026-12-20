import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  getClinics,
  getDepartments,
  getDoctors,
  registerPatient,
  parseApiError,
} from '../services/api';
import { validateAndFormatIndianPhone, validatePatientName } from '../utils/validation';
import { formatHospitalDateTime } from '../utils/datetime';
import { isDemoSimulatorEnabled } from '../utils/appMode';
import { useI18n } from '../i18n/I18nContext';
import {
  UserPlus,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Loader2,
  Building2,
  Globe2,
  Phone,
  User,
  Ticket,
  Clock,
  ArrowLeft,
  ArrowRight,
  ShieldCheck,
  RefreshCw,
  MessageSquare,
} from 'lucide-react';

const RegistrationPage = () => {
  const { language, setLanguage, dict, format } = useI18n();
  const r = dict.registration;
  const errDict = dict.errors || {};

  // Cascading Dropdown States
  const [clinics, setClinics] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [doctors, setDoctors] = useState([]);

  // Form Fields (preserved on any validation error; WhatsApp opt-in is unchecked by default)
  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState(language || 'en');
  const [selectedClinicId, setSelectedClinicId] = useState('');
  const [selectedDepartmentId, setSelectedDepartmentId] = useState('');
  const [selectedDoctorId, setSelectedDoctorId] = useState('');
  const [whatsappOptIn, setWhatsappOptIn] = useState(false);

  // Sync preferred language selector with active header language
  useEffect(() => {
    setPreferredLanguage(language || 'en');
  }, [language]);

  // Error & Confirmation States
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadingDepartments, setLoadingDepartments] = useState(false);
  const [loadingDoctors, setLoadingDoctors] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorBanner, setErrorBanner] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [duplicateConflict, setDuplicateConflict] = useState(null);
  const [registrationResult, setRegistrationResult] = useState(null);

  // Refs for auto-scroll to relevant error or inline duplicate dialog
  const errorBannerRef = useRef(null);
  const duplicateConfirmRef = useRef(null);
  const fullNameRef = useRef(null);
  const phoneRef = useRef(null);
  const clinicRef = useRef(null);
  const deptRef = useRef(null);
  const doctorRef = useRef(null);

  const focusAndScrollToField = (errorsMap) => {
    const orderedFields = [
      { key: 'full_name', ref: fullNameRef },
      { key: 'phone_number', ref: phoneRef },
      { key: 'clinic_id', ref: clinicRef },
      { key: 'department_id', ref: deptRef },
      { key: 'doctor_id', ref: doctorRef },
    ];

    for (const item of orderedFields) {
      if (errorsMap[item.key] && item.ref.current) {
        item.ref.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
        item.ref.current.focus();
        return;
      }
    }

    if (errorBannerRef.current) {
      errorBannerRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const resolveFriendlyApiMessage = (parsed) => {
    if (parsed.category === 'BACKEND_UNAVAILABLE') {
      return errDict.backendUnavailable || parsed.message;
    }
    if (parsed.category === 'DATABASE_UNAVAILABLE') {
      return errDict.databaseUnavailable || parsed.message;
    }
    if (parsed.status >= 500) {
      return errDict.unexpectedServer || parsed.message;
    }
    return parsed.message;
  };

  const loadClinics = async () => {
    setLoadingInitial(true);
    setErrorBanner(null);
    try {
      const data = await getClinics();
      setClinics(data);
      if (data.length > 0) {
        setSelectedClinicId(data[0].id);
      }
    } catch (err) {
      const parsed = parseApiError(err, errDict.unexpectedServer);
      setErrorBanner({ category: parsed.category, message: resolveFriendlyApiMessage(parsed) });
    } finally {
      setLoadingInitial(false);
    }
  };

  useEffect(() => {
    loadClinics();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedClinicId) {
      setDepartments([]);
      setSelectedDepartmentId('');
      return;
    }

    const fetchDepartments = async () => {
      setLoadingDepartments(true);
      try {
        const data = await getDepartments(selectedClinicId);
        setDepartments(data);
        setSelectedDepartmentId(data.length > 0 ? data[0].id : '');
      } catch (err) {
        const parsed = parseApiError(err, errDict.unexpectedServer);
        setErrorBanner({ category: parsed.category, message: resolveFriendlyApiMessage(parsed) });
      } finally {
        setLoadingDepartments(false);
      }
    };
    fetchDepartments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedClinicId]);

  useEffect(() => {
    if (!selectedDepartmentId) {
      setDoctors([]);
      setSelectedDoctorId('');
      return;
    }

    const fetchDoctors = async () => {
      setLoadingDoctors(true);
      try {
        const data = await getDoctors(selectedDepartmentId);
        setDoctors(data);
        setSelectedDoctorId(data.length > 0 ? data[0].id : '');
      } catch (err) {
        const parsed = parseApiError(err, errDict.unexpectedServer);
        setErrorBanner({ category: parsed.category, message: resolveFriendlyApiMessage(parsed) });
      } finally {
        setLoadingDoctors(false);
      }
    };
    fetchDoctors();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDepartmentId]);

  const mapLocalizedNameError = (rawName) => {
    const res = validatePatientName(rawName);
    if (res.isValid) return res;
    const translated = (res.errorCode && r.validation[res.errorCode]) || res.error;
    return { ...res, error: translated };
  };

  const mapLocalizedPhoneError = (rawPhone) => {
    const res = validateAndFormatIndianPhone(rawPhone);
    if (res.isValid) return res;
    if (!rawPhone || !rawPhone.trim()) return { ...res, error: r.validation.phoneRequired };
    return { ...res, error: r.validation.phoneInvalid };
  };

  const submitRegistration = async ({ confirmDuplicate = false, confirmedTokenId = null } = {}) => {
    if (submitting) return;
    setErrorBanner(null);
    setFieldErrors({});

    const nextFieldErrors = {};
    const nameCheck = mapLocalizedNameError(fullName);
    if (!nameCheck.isValid) {
      nextFieldErrors.full_name = nameCheck.error;
    }

    const phoneCheck = mapLocalizedPhoneError(phoneNumber);
    if (!phoneCheck.isValid) {
      nextFieldErrors.phone_number = phoneCheck.error;
    }

    if (!selectedClinicId) {
      nextFieldErrors.clinic_id = r.validation.clinicRequired;
    }
    if (!selectedDepartmentId) {
      nextFieldErrors.department_id = r.validation.deptRequired;
    }
    if (!selectedDoctorId) {
      nextFieldErrors.doctor_id = r.validation.doctorRequired;
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setErrorBanner({
        category: 'VALIDATION_ERROR',
        message: r.validationFixBanner,
      });
      setTimeout(() => focusAndScrollToField(nextFieldErrors), 50);
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        full_name: nameCheck.cleaned,
        phone_number: phoneCheck.normalized,
        preferred_language: preferredLanguage,
        clinic_id: selectedClinicId,
        department_id: selectedDepartmentId,
        doctor_id: selectedDoctorId,
        registration_source: 'WEB',
        whatsapp_opt_in: whatsappOptIn,
        confirm_duplicate: confirmDuplicate,
        confirmed_existing_token_id: confirmedTokenId,
      };

      const result = await registerPatient(payload);
      setDuplicateConflict(null);
      setRegistrationResult(result);
    } catch (err) {
      const parsed = parseApiError(err, errDict.unexpectedServer);

      if (
        parsed.category === 'DUPLICATE_ACTIVE_REGISTRATION' ||
        parsed.category === 'DUPLICATE_CONFIRMATION_STALE'
      ) {
        setDuplicateConflict({
          code: parsed.category,
          message: parsed.message,
          existingToken: parsed.existingToken,
        });
        setTimeout(() => {
          duplicateConfirmRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          duplicateConfirmRef.current?.focus();
        }, 60);
        return;
      }

      if (Object.keys(parsed.fieldErrors).length > 0) {
        setFieldErrors(parsed.fieldErrors);
        setErrorBanner({ category: parsed.category, message: resolveFriendlyApiMessage(parsed) });
        setTimeout(() => focusAndScrollToField(parsed.fieldErrors), 50);
      } else {
        setErrorBanner({ category: parsed.category, message: resolveFriendlyApiMessage(parsed) });
        setTimeout(() => {
          errorBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 50);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    await submitRegistration({ confirmDuplicate: false, confirmedTokenId: null });
  };

  const handleConfirmDuplicateVisit = async () => {
    if (!duplicateConflict?.existingToken?.token_id || submitting) return;
    await submitRegistration({
      confirmDuplicate: true,
      confirmedTokenId: duplicateConflict.existingToken.token_id,
    });
  };

  const handleRegisterAnother = () => {
    setRegistrationResult(null);
    setDuplicateConflict(null);
    setFullName('');
    setPhoneNumber('');
    setWhatsappOptIn(false);
    setFieldErrors({});
    setErrorBanner(null);
  };

  // --------------------------------------------------------------------------
  // SUCCESS CONFIRMATION VIEW
  // --------------------------------------------------------------------------
  if (registrationResult) {
    const localizedStatus =
      dict.tracker.statuses[registrationResult.status] || registrationResult.status;

    return (
      <div className="py-8 sm:py-10 max-w-2xl mx-auto px-4 sm:px-6">
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
          <div className="bg-teal-700 dark:bg-teal-800 px-6 sm:px-8 py-6 text-white text-center">
            <div className="inline-flex items-center justify-center h-12 w-12 rounded-full bg-white/15 mb-2.5">
              <CheckCircle2 className="h-7 w-7 text-white" />
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">{r.successTitle}</h1>
            <p className="text-teal-100 text-xs sm:text-sm mt-1">{r.successSubtitle}</p>
          </div>

          <div className="p-5 sm:p-8 space-y-5">
            <div className="text-center py-5 px-4 rounded-xl bg-teal-50/70 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800">
              <span className="text-xs uppercase tracking-wider font-bold text-teal-800 dark:text-teal-300 block">
                {r.tokenNumberLabel}
              </span>
              <div className="text-4xl sm:text-5xl font-bold text-slate-900 dark:text-white tracking-tight my-2 font-mono">
                {registrationResult.token_number}
              </div>
              <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                <span>{format(r.currentStatusBadge, { status: localizedStatus })}</span>
              </div>
            </div>

            {registrationResult.duplicate_warning && (
              <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs flex items-start space-x-2.5">
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                <span>{r.duplicateConfirmedWarning}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium block">{r.patientNameCard}</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">{registrationResult.patient_name}</span>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium block">{r.contactNumberCard}</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100 font-mono">
                  {registrationResult.patient_phone_masked}
                </span>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium block">{r.facilityCard}</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">{registrationResult.clinic_name}</span>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium block">{r.deptCard}</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {registrationResult.department_name} ({registrationResult.department_code})
                </span>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium block">{r.doctorCard}</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">{registrationResult.doctor_name}</span>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium block">{r.registeredAtCard}</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100 text-xs">
                  {formatHospitalDateTime(
                    registrationResult.registration_time,
                    registrationResult.clinic_timezone,
                    language
                  )}
                </span>
              </div>
            </div>

            <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs flex items-start space-x-2.5">
              <Clock className="h-4 w-4 text-teal-700 dark:text-teal-400 flex-shrink-0 mt-0.5" />
              <span>{r.waitingAdvisory}</span>
            </div>

            <div className="pt-1 flex flex-col sm:flex-row items-center gap-3">
              <Link
                to={`/track/${registrationResult.token_id}`}
                className={`${
                  isDemoSimulatorEnabled() ? 'w-full sm:w-1/2' : 'w-full'
                } py-3 px-4 rounded-lg text-sm font-semibold bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white transition-colors flex items-center justify-center space-x-2`}
              >
                <Clock className="h-4 w-4" />
                <span>{r.trackPositionBtn}</span>
                <ArrowRight className="h-4 w-4" />
              </Link>

              {isDemoSimulatorEnabled() && (
                <Link
                  to={`/whatsapp/${registrationResult.token_id}`}
                  className="w-full sm:w-1/2 py-3 px-4 rounded-lg text-sm font-semibold bg-emerald-700 hover:bg-emerald-800 text-white transition-colors flex items-center justify-center space-x-2"
                >
                  <MessageSquare className="h-4 w-4" />
                  <span>{r.openWhatsappBtn}</span>
                </Link>
              )}
            </div>

            <div className="text-center">
              <button
                onClick={handleRegisterAnother}
                className="inline-flex items-center justify-center space-x-2 py-2.5 px-5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>{r.registerAnotherBtn}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // --------------------------------------------------------------------------
  // PATIENT REGISTRATION FORM VIEW
  // --------------------------------------------------------------------------
  return (
    <div className="py-8 sm:py-10 max-w-3xl mx-auto px-4 sm:px-6">
      <div className="mb-5">
        <Link
          to="/"
          className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{r.backToHome}</span>
        </Link>
      </div>

      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        {/* Form Header */}
        <div className="px-5 sm:px-8 py-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50">
          <div className="flex items-center space-x-3">
            <div className="h-10 w-10 rounded-lg bg-teal-700 dark:bg-teal-600 text-white flex items-center justify-center shrink-0">
              <UserPlus className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">{r.headerTitle}</h1>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{r.headerSubtitle}</p>
            </div>
          </div>
        </div>

        {/* Top Error Alert Banner */}
        <div ref={errorBannerRef}>
          {errorBanner && (
            <div
              role="alert"
              className={`mx-5 sm:mx-8 mt-5 p-4 rounded-lg border text-sm flex items-start space-x-3 ${
                errorBanner.category === 'DATABASE_UNAVAILABLE'
                  ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-100'
                  : 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
              }`}
            >
              {errorBanner.category === 'DATABASE_UNAVAILABLE' ? (
                <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="h-5 w-5 text-rose-600 dark:text-rose-400 flex-shrink-0 mt-0.5" />
              )}
              <div className="flex-grow">
                <p className="font-bold text-xs">
                  {errorBanner.category === 'DATABASE_UNAVAILABLE'
                    ? r.dbUnavailableTitle
                    : errorBanner.category === 'BACKEND_UNAVAILABLE'
                    ? r.backendUnavailableTitle
                    : r.validationErrorTitle}
                </p>
                <p className="text-xs mt-0.5 leading-relaxed">{errorBanner.message}</p>
                {(errorBanner.category === 'DATABASE_UNAVAILABLE' || errorBanner.category === 'BACKEND_UNAVAILABLE') && clinics.length === 0 && (
                  <button
                    type="button"
                    onClick={loadClinics}
                    className="mt-2.5 inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>{r.retryClinicsBtn}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Initial Loading Skeleton */}
        {loadingInitial ? (
          <div className="p-10 sm:p-12 text-center space-y-3">
            <Loader2 className="h-8 w-8 text-teal-600 dark:text-teal-400 animate-spin mx-auto" />
            <p className="text-sm text-slate-500 dark:text-slate-400 font-medium">{r.loadingInitial}</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="p-5 sm:p-8 space-y-6">
            {/* Section 1: Patient Information */}
            <div className="space-y-4">
              <h2 className="text-xs uppercase tracking-wider font-bold text-teal-800 dark:text-teal-400 border-b border-slate-100 dark:border-slate-800 pb-2 flex items-center space-x-2">
                <User className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <span>{r.section1Title}</span>
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Full Name */}
                <div className="sm:col-span-2">
                  <label htmlFor="patient-full-name" className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    {r.fullNameLabel} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="patient-full-name"
                    ref={fullNameRef}
                    type="text"
                    required
                    placeholder={r.fullNamePlaceholder}
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      setDuplicateConflict(null);
                      if (fieldErrors.full_name) {
                        setFieldErrors((prev) => ({ ...prev, full_name: '' }));
                      }
                    }}
                    className={`w-full px-4 py-3 rounded-lg border text-base text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 ${
                      fieldErrors.full_name
                        ? 'border-rose-500 focus:ring-rose-500/20 focus:border-rose-600 bg-rose-50/30 dark:bg-rose-950/30'
                        : 'border-slate-300 dark:border-slate-700 focus:ring-teal-500/25 focus:border-teal-600 dark:focus:border-teal-400'
                    }`}
                  />
                  {fieldErrors.full_name && (
                    <p role="alert" className="text-xs text-rose-600 dark:text-rose-400 font-medium mt-1">
                      {fieldErrors.full_name}
                    </p>
                  )}
                </div>

                {/* Mobile Number */}
                <div>
                  <label htmlFor="patient-phone" className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    {r.phoneLabel} <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 dark:text-slate-500">
                      <Phone className="h-4 w-4" />
                    </div>
                    <input
                      id="patient-phone"
                      ref={phoneRef}
                      type="tel"
                      required
                      placeholder={r.phonePlaceholder}
                      value={phoneNumber}
                      onChange={(e) => {
                        setPhoneNumber(e.target.value);
                        setDuplicateConflict(null);
                        if (fieldErrors.phone_number) {
                          setFieldErrors((prev) => ({ ...prev, phone_number: '' }));
                        }
                      }}
                      className={`w-full pl-10 pr-4 py-3 rounded-lg border text-base text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono focus:outline-none focus:ring-2 ${
                        fieldErrors.phone_number
                          ? 'border-rose-500 focus:ring-rose-500/20 focus:border-rose-600 bg-rose-50/30 dark:bg-rose-950/30'
                          : 'border-slate-300 dark:border-slate-700 focus:ring-teal-500/25 focus:border-teal-600 dark:focus:border-teal-400'
                      }`}
                    />
                  </div>
                  {fieldErrors.phone_number ? (
                    <p role="alert" className="text-xs text-rose-600 dark:text-rose-400 font-medium mt-1">
                      {fieldErrors.phone_number}
                    </p>
                  ) : (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 block">{r.phoneHelp}</span>
                  )}
                </div>

                {/* Preferred Language */}
                <div>
                  <label htmlFor="patient-language" className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    {r.languageLabel} <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 dark:text-slate-500">
                      <Globe2 className="h-4 w-4" />
                    </div>
                    <select
                      id="patient-language"
                      value={preferredLanguage}
                      onChange={(e) => {
                        const nextLang = e.target.value;
                        setPreferredLanguage(nextLang);
                        setLanguage(nextLang);
                      }}
                      className="w-full pl-10 pr-4 py-3 rounded-lg border border-slate-300 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-500/25 focus:border-teal-600 dark:focus:border-teal-400 text-base text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800"
                    >
                      <option value="en">English</option>
                      <option value="hi">हिंदी (Hindi)</option>
                      <option value="mr">मराठी (Marathi)</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>

            {/* Section 2: Clinical Facility & Department */}
            <div className="space-y-4 pt-2">
              <h2 className="text-xs uppercase tracking-wider font-bold text-teal-800 dark:text-teal-400 border-b border-slate-100 dark:border-slate-800 pb-2 flex items-center space-x-2">
                <Building2 className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <span>{r.section2Title}</span>
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="clinic-select" className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    {r.clinicLabel} <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="clinic-select"
                    ref={clinicRef}
                    value={selectedClinicId}
                    onChange={(e) => setSelectedClinicId(e.target.value)}
                    disabled={clinics.length === 0}
                    className={`w-full px-3 py-3 rounded-lg border text-sm text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 disabled:bg-slate-100 dark:disabled:bg-slate-900 focus:outline-none focus:ring-2 ${
                      fieldErrors.clinic_id
                        ? 'border-rose-500 focus:ring-rose-500/20'
                        : 'border-slate-300 dark:border-slate-700 focus:ring-teal-500/25 focus:border-teal-600 dark:focus:border-teal-400'
                    }`}
                  >
                    {clinics.length === 0 ? (
                      <option value="">{r.noClinics}</option>
                    ) : (
                      clinics.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))
                    )}
                  </select>
                  {fieldErrors.clinic_id && (
                    <p role="alert" className="text-xs text-rose-600 dark:text-rose-400 font-medium mt-1">
                      {fieldErrors.clinic_id}
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="dept-select" className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5 flex items-center justify-between">
                    <span>{r.deptLabel} <span className="text-rose-500">*</span></span>
                    {loadingDepartments && <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-600 dark:text-teal-400" />}
                  </label>
                  <select
                    id="dept-select"
                    ref={deptRef}
                    value={selectedDepartmentId}
                    onChange={(e) => setSelectedDepartmentId(e.target.value)}
                    disabled={loadingDepartments || departments.length === 0}
                    className={`w-full px-3 py-3 rounded-lg border text-sm text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 disabled:bg-slate-100 dark:disabled:bg-slate-900 focus:outline-none focus:ring-2 ${
                      fieldErrors.department_id
                        ? 'border-rose-500 focus:ring-rose-500/20'
                        : 'border-slate-300 dark:border-slate-700 focus:ring-teal-500/25 focus:border-teal-600 dark:focus:border-teal-400'
                    }`}
                  >
                    {departments.length === 0 ? (
                      <option value="">{r.noDepts}</option>
                    ) : (
                      departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.code})
                        </option>
                      ))
                    )}
                  </select>
                  {fieldErrors.department_id && (
                    <p role="alert" className="text-xs text-rose-600 dark:text-rose-400 font-medium mt-1">
                      {fieldErrors.department_id}
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="doctor-select" className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5 flex items-center justify-between">
                    <span>{r.doctorLabel} <span className="text-rose-500">*</span></span>
                    {loadingDoctors && <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-600 dark:text-teal-400" />}
                  </label>
                  <select
                    id="doctor-select"
                    ref={doctorRef}
                    value={selectedDoctorId}
                    onChange={(e) => setSelectedDoctorId(e.target.value)}
                    disabled={loadingDoctors || doctors.length === 0}
                    className={`w-full px-3 py-3 rounded-lg border text-sm text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 disabled:bg-slate-100 dark:disabled:bg-slate-900 focus:outline-none focus:ring-2 ${
                      fieldErrors.doctor_id
                        ? 'border-rose-500 focus:ring-rose-500/20'
                        : 'border-slate-300 dark:border-slate-700 focus:ring-teal-500/25 focus:border-teal-600 dark:focus:border-teal-400'
                    }`}
                  >
                    {doctors.length === 0 ? (
                      <option value="">{r.noDoctors}</option>
                    ) : (
                      doctors.map((doc) => (
                        <option key={doc.id} value={doc.id}>
                          {doc.name}
                        </option>
                      ))
                    )}
                  </select>
                  {fieldErrors.doctor_id && (
                    <p role="alert" className="text-xs text-rose-600 dark:text-rose-400 font-medium mt-1">
                      {fieldErrors.doctor_id}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Phase 5: Explicit Optional WhatsApp Notification Consent (Unchecked by Default) */}
            <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
              <div className="flex items-start space-x-3">
                <input
                  id="whatsapp-opt-in"
                  type="checkbox"
                  checked={whatsappOptIn}
                  onChange={(e) => setWhatsappOptIn(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-teal-700 focus:ring-teal-600 bg-white dark:bg-slate-900 cursor-pointer shrink-0"
                />
                <div className="space-y-1">
                  <label htmlFor="whatsapp-opt-in" className="block text-sm font-semibold text-slate-800 dark:text-slate-100 cursor-pointer">
                    {r.whatsappOptInTitle || 'Optional WhatsApp Queue Updates'}
                  </label>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {r.whatsappOptInLabel}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {r.whatsappOptInHelp}
                  </p>
                </div>
              </div>
            </div>

            {/* Inline Duplicate Confirmation */}
            {duplicateConflict && duplicateConflict.existingToken && (
              <div
                ref={duplicateConfirmRef}
                tabIndex={-1}
                role="dialog"
                aria-labelledby="duplicate-title"
                className="p-5 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-100 space-y-4 focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                <div className="flex items-start space-x-3">
                  <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <h2 id="duplicate-title" className="text-sm font-bold">
                      {r.duplicateTitle}
                    </h2>
                    <p className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                      {duplicateConflict.message}
                    </p>
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 rounded-lg border border-amber-200 dark:border-amber-800 p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block">{r.existingTokenLabel}</span>
                    <span className="font-bold text-base text-slate-900 dark:text-slate-100">
                      {duplicateConflict.existingToken.token_number}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block">{r.currentStatusLabel}</span>
                    <span className="font-bold text-amber-800 dark:text-amber-300">
                      {duplicateConflict.existingToken.status}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block">{r.doctorShortLabel}</span>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {duplicateConflict.existingToken.doctor_name}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block">{r.issuedAtLabel}</span>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {formatHospitalDateTime(
                        duplicateConflict.existingToken.registration_time,
                        duplicateConflict.existingToken.clinic_timezone,
                        language
                      )}
                    </span>
                  </div>
                </div>

                <div className="text-xs font-semibold">
                  {r.duplicateQuestion}
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <Link
                    to={`/track/${duplicateConflict.existingToken.token_id}`}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-lg text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 text-center"
                  >
                    {format(r.trackExistingBtn, { token: duplicateConflict.existingToken.token_number })}
                  </Link>

                  <button
                    type="button"
                    onClick={handleConfirmDuplicateVisit}
                    disabled={submitting}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-lg text-xs font-semibold text-amber-950 bg-amber-200 hover:bg-amber-300 border border-amber-400 disabled:opacity-50 flex items-center justify-center space-x-1.5"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>{r.issuingTokenBtn}</span>
                      </>
                    ) : (
                      <span>{r.confirmAnotherBtn}</span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setDuplicateConflict(null)}
                    disabled={submitting}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700"
                  >
                    {r.editDetailsBtn}
                  </button>
                </div>
              </div>
            )}

            {/* Submit Action */}
            <div className="pt-2">
              <button
                type="submit"
                disabled={submitting || loadingInitial}
                className="w-full py-3.5 px-6 rounded-lg font-semibold text-base text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center space-x-2"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" />
                    <span>{r.submittingBtn}</span>
                  </>
                ) : (
                  <>
                    <Ticket className="h-5 w-5" />
                    <span>{r.submitBtn}</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
              <div className="flex items-center justify-center space-x-1.5 text-xs text-slate-500 dark:text-slate-400 mt-3 text-center">
                <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0" />
                <span>{r.queueFeeNotice || r.footerNote}</span>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export default RegistrationPage;
