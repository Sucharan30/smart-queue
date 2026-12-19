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

  // Cascading Dropdown States
  const [clinics, setClinics] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [doctors, setDoctors] = useState([]);

  // Form Fields (preserved on any validation error)
  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState(language || 'en');
  const [selectedClinicId, setSelectedClinicId] = useState('');
  const [selectedDepartmentId, setSelectedDepartmentId] = useState('');
  const [selectedDoctorId, setSelectedDoctorId] = useState('');

  // Keep form language dropdown synced with header selector when user switches language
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

  // Refs for smooth auto-scroll to relevant error or duplicate dialog near Submit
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

  // 1. Load Clinics on Initial Mount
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
      const parsed = parseApiError(err, 'Failed to load hospital clinics.');
      setErrorBanner({ category: parsed.category, message: parsed.message });
    } finally {
      setLoadingInitial(false);
    }
  };

  useEffect(() => {
    loadClinics();
  }, []);

  // 2. Load Departments when Clinic changes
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
        const parsed = parseApiError(err, 'Failed to load departments for the selected clinic.');
        setErrorBanner({ category: parsed.category, message: parsed.message });
      } finally {
        setLoadingDepartments(false);
      }
    };
    fetchDepartments();
  }, [selectedClinicId]);

  // 3. Load Doctors when Department changes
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
        const parsed = parseApiError(err, 'Failed to load doctors for the selected department.');
        setErrorBanner({ category: parsed.category, message: parsed.message });
      } finally {
        setLoadingDoctors(false);
      }
    };
    fetchDoctors();
  }, [selectedDepartmentId]);

  const mapLocalizedNameError = (rawName) => {
    const res = validatePatientName(rawName);
    if (res.isValid) return res;
    if (!res.cleaned) return { ...res, error: r.validation.nameRequired };
    if (res.cleaned.length < 2) return { ...res, error: r.validation.nameMinLength };
    return { ...res, error: r.validation.nameMaxLength };
  };

  const mapLocalizedPhoneError = (rawPhone) => {
    const res = validateAndFormatIndianPhone(rawPhone);
    if (res.isValid) return res;
    if (!rawPhone || !rawPhone.trim()) return { ...res, error: r.validation.phoneRequired };
    return { ...res, error: r.validation.phoneInvalid };
  };

  // Shared registration submission helper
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
        confirm_duplicate: confirmDuplicate,
        confirmed_existing_token_id: confirmedTokenId,
      };

      const result = await registerPatient(payload);
      setDuplicateConflict(null);
      setRegistrationResult(result);
    } catch (err) {
      const parsed = parseApiError(err, 'Registration could not be completed. Please try again.');

      if (
        parsed.category === 'DUPLICATE_ACTIVE_REGISTRATION' ||
        parsed.category === 'DUPLICATE_CONFIRMATION_STALE'
      ) {
        setDuplicateConflict({
          code: parsed.category,
          message: parsed.message,
          existingToken: parsed.existingToken,
        });
        // Bug 9 Fix: scroll cleanly to the duplicate confirmation near the submit button & focus it
        setTimeout(() => {
          duplicateConfirmRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          duplicateConfirmRef.current?.focus();
        }, 60);
        return;
      }

      if (Object.keys(parsed.fieldErrors).length > 0) {
        setFieldErrors(parsed.fieldErrors);
        setErrorBanner({ category: parsed.category, message: parsed.message });
        setTimeout(() => focusAndScrollToField(parsed.fieldErrors), 50);
      } else {
        setErrorBanner({ category: parsed.category, message: parsed.message });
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
      <div className="py-10 sm:py-12 max-w-2xl mx-auto px-4 sm:px-6">
        <div className="bg-white rounded-3xl border border-slate-200 shadow-xl overflow-hidden">
          <div className="bg-teal-600 px-6 sm:px-8 py-6 sm:py-7 text-white text-center">
            <div className="inline-flex items-center justify-center h-14 w-14 rounded-full bg-white/20 backdrop-blur mb-3">
              <CheckCircle2 className="h-8 w-8 text-white" />
            </div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight">{r.successTitle}</h1>
            <p className="text-teal-100 text-xs sm:text-sm mt-1">{r.successSubtitle}</p>
          </div>

          <div className="p-5 sm:p-8 space-y-6">
            <div className="text-center py-6 px-4 rounded-2xl bg-teal-50/70 border-2 border-teal-200">
              <span className="text-xs uppercase tracking-widest font-bold text-teal-800 block">
                {r.tokenNumberLabel}
              </span>
              <div className="text-4xl sm:text-6xl font-black text-slate-900 tracking-tight my-2.5">
                {registrationResult.token_number}
              </div>
              <div className="inline-flex items-center space-x-2 px-3.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                <span>{format(r.currentStatusBadge, { status: localizedStatus })}</span>
              </div>
            </div>

            {registrationResult.duplicate_warning && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start space-x-2.5">
                <AlertTriangle className="h-4 w-4 text-amber-600 flex-shrink-0 mt-0.5" />
                <span>{r.duplicateConfirmedWarning}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-sm">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <span className="text-[11px] text-slate-500 font-medium block">{r.patientNameCard}</span>
                <span className="font-bold text-slate-900">{registrationResult.patient_name}</span>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <span className="text-[11px] text-slate-500 font-medium block">{r.contactNumberCard}</span>
                <span className="font-bold text-slate-900 font-mono">
                  {registrationResult.patient_phone_masked}
                </span>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <span className="text-[11px] text-slate-500 font-medium block">{r.facilityCard}</span>
                <span className="font-bold text-slate-900">{registrationResult.clinic_name}</span>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <span className="text-[11px] text-slate-500 font-medium block">{r.deptCard}</span>
                <span className="font-bold text-slate-900">
                  {registrationResult.department_name} ({registrationResult.department_code})
                </span>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <span className="text-[11px] text-slate-500 font-medium block">{r.doctorCard}</span>
                <span className="font-bold text-slate-900">{registrationResult.doctor_name}</span>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <span className="text-[11px] text-slate-500 font-medium block">{r.registeredAtCard}</span>
                <span className="font-bold text-slate-900 text-xs">
                  {formatHospitalDateTime(
                    registrationResult.registration_time,
                    registrationResult.clinic_timezone,
                    language
                  )}
                </span>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-slate-600 text-xs flex items-start space-x-2.5">
              <Clock className="h-4 w-4 text-teal-600 flex-shrink-0 mt-0.5" />
              <span>{r.waitingAdvisory}</span>
            </div>

            <div className="pt-2 flex flex-col sm:flex-row items-center gap-3">
              <Link
                to={`/track/${registrationResult.token_id}`}
                className="w-full sm:w-1/2 py-3.5 px-4 rounded-xl text-sm font-bold bg-teal-600 hover:bg-teal-700 text-white shadow-sm transition-colors flex items-center justify-center space-x-2"
              >
                <Clock className="h-4 w-4" />
                <span>{r.trackPositionBtn}</span>
                <ArrowRight className="h-4 w-4" />
              </Link>

              <Link
                to={`/whatsapp/${registrationResult.token_id}`}
                className="w-full sm:w-1/2 py-3.5 px-4 rounded-xl text-sm font-bold bg-emerald-700 hover:bg-emerald-800 text-white shadow-sm transition-colors flex items-center justify-center space-x-2"
              >
                <MessageSquare className="h-4 w-4" />
                <span>{r.openWhatsappBtn}</span>
              </Link>
            </div>

            <div className="text-center">
              <button
                onClick={handleRegisterAnother}
                className="inline-flex items-center justify-center space-x-2 py-2.5 px-5 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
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
          className="inline-flex items-center space-x-1.5 text-xs font-semibold text-slate-600 hover:text-teal-700 transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{r.backToHome}</span>
        </Link>
      </div>

      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
        {/* Form Header */}
        <div className="px-5 sm:px-8 py-5 sm:py-6 border-b border-slate-100 bg-slate-50/50">
          <div className="flex items-center space-x-3">
            <div className="h-11 w-11 sm:h-12 sm:w-12 rounded-2xl bg-teal-600 text-white flex items-center justify-center shadow-sm shadow-teal-600/20 shrink-0">
              <UserPlus className="h-5 w-5 sm:h-6 sm:w-6" />
            </div>
            <div>
              <h1 className="text-lg sm:text-2xl font-black text-slate-900">{r.headerTitle}</h1>
              <p className="text-xs text-slate-500 mt-0.5">{r.headerSubtitle}</p>
            </div>
          </div>
        </div>

        {/* Top Error Alert Banner */}
        <div ref={errorBannerRef}>
          {errorBanner && (
            <div
              role="alert"
              className={`mx-5 sm:mx-8 mt-5 p-4 rounded-xl border text-sm flex items-start space-x-3 ${
                errorBanner.category === 'DATABASE_UNAVAILABLE'
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {errorBanner.category === 'DATABASE_UNAVAILABLE' ? (
                <AlertTriangle className="h-5 w-5 text-amber-600 flex-shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="h-5 w-5 text-rose-600 flex-shrink-0 mt-0.5" />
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
                    className="mt-2.5 inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-300 text-slate-800 hover:bg-slate-50"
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
            <Loader2 className="h-8 w-8 text-teal-600 animate-spin mx-auto" />
            <p className="text-sm text-slate-500 font-medium">{r.loadingInitial}</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="p-5 sm:p-8 space-y-6">
            {/* Section 1: Patient Information */}
            <div className="space-y-4">
              <h2 className="text-xs uppercase tracking-wider font-bold text-teal-800 border-b border-slate-100 pb-2 flex items-center space-x-2">
                <User className="h-4 w-4 text-teal-600" />
                <span>{r.section1Title}</span>
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Full Name */}
                <div className="sm:col-span-2">
                  <label htmlFor="patient-full-name" className="block text-xs font-semibold text-slate-700 mb-1">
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
                    className={`w-full px-4 py-2.5 rounded-xl border text-sm text-slate-800 focus:outline-none focus:ring-2 ${
                      fieldErrors.full_name
                        ? 'border-rose-500 focus:ring-rose-500/20 focus:border-rose-600 bg-rose-50/30'
                        : 'border-slate-300 focus:ring-teal-500/20 focus:border-teal-600'
                    }`}
                  />
                  {fieldErrors.full_name && (
                    <p role="alert" className="text-xs text-rose-600 font-medium mt-1">
                      {fieldErrors.full_name}
                    </p>
                  )}
                </div>

                {/* Mobile Number */}
                <div>
                  <label htmlFor="patient-phone" className="block text-xs font-semibold text-slate-700 mb-1">
                    {r.phoneLabel} <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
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
                      className={`w-full pl-9 pr-4 py-2.5 rounded-xl border text-sm text-slate-800 font-mono focus:outline-none focus:ring-2 ${
                        fieldErrors.phone_number
                          ? 'border-rose-500 focus:ring-rose-500/20 focus:border-rose-600 bg-rose-50/30'
                          : 'border-slate-300 focus:ring-teal-500/20 focus:border-teal-600'
                      }`}
                    />
                  </div>
                  {fieldErrors.phone_number ? (
                    <p role="alert" className="text-xs text-rose-600 font-medium mt-1">
                      {fieldErrors.phone_number}
                    </p>
                  ) : (
                    <span className="text-[11px] text-slate-400 mt-1 block">{r.phoneHelp}</span>
                  )}
                </div>

                {/* Preferred Language */}
                <div>
                  <label htmlFor="patient-language" className="block text-xs font-semibold text-slate-700 mb-1">
                    {r.languageLabel} <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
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
                      className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600 text-sm text-slate-800 bg-white"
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
              <h2 className="text-xs uppercase tracking-wider font-bold text-teal-800 border-b border-slate-100 pb-2 flex items-center space-x-2">
                <Building2 className="h-4 w-4 text-teal-600" />
                <span>{r.section2Title}</span>
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="clinic-select" className="block text-xs font-semibold text-slate-700 mb-1">
                    {r.clinicLabel} <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="clinic-select"
                    ref={clinicRef}
                    value={selectedClinicId}
                    onChange={(e) => setSelectedClinicId(e.target.value)}
                    disabled={clinics.length === 0}
                    className={`w-full px-3 py-2.5 rounded-xl border text-sm text-slate-800 bg-white disabled:bg-slate-100 focus:outline-none focus:ring-2 ${
                      fieldErrors.clinic_id
                        ? 'border-rose-500 focus:ring-rose-500/20'
                        : 'border-slate-300 focus:ring-teal-500/20 focus:border-teal-600'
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
                    <p role="alert" className="text-xs text-rose-600 font-medium mt-1">
                      {fieldErrors.clinic_id}
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="dept-select" className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                    <span>{r.deptLabel} <span className="text-rose-500">*</span></span>
                    {loadingDepartments && <Loader2 className="h-3 w-3 animate-spin text-teal-600" />}
                  </label>
                  <select
                    id="dept-select"
                    ref={deptRef}
                    value={selectedDepartmentId}
                    onChange={(e) => setSelectedDepartmentId(e.target.value)}
                    disabled={loadingDepartments || departments.length === 0}
                    className={`w-full px-3 py-2.5 rounded-xl border text-sm text-slate-800 bg-white disabled:bg-slate-100 focus:outline-none focus:ring-2 ${
                      fieldErrors.department_id
                        ? 'border-rose-500 focus:ring-rose-500/20'
                        : 'border-slate-300 focus:ring-teal-500/20 focus:border-teal-600'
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
                    <p role="alert" className="text-xs text-rose-600 font-medium mt-1">
                      {fieldErrors.department_id}
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="doctor-select" className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                    <span>{r.doctorLabel} <span className="text-rose-500">*</span></span>
                    {loadingDoctors && <Loader2 className="h-3 w-3 animate-spin text-teal-600" />}
                  </label>
                  <select
                    id="doctor-select"
                    ref={doctorRef}
                    value={selectedDoctorId}
                    onChange={(e) => setSelectedDoctorId(e.target.value)}
                    disabled={loadingDoctors || doctors.length === 0}
                    className={`w-full px-3 py-2.5 rounded-xl border text-sm text-slate-800 bg-white disabled:bg-slate-100 focus:outline-none focus:ring-2 ${
                      fieldErrors.doctor_id
                        ? 'border-rose-500 focus:ring-rose-500/20'
                        : 'border-slate-300 focus:ring-teal-500/20 focus:border-teal-600'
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
                    <p role="alert" className="text-xs text-rose-600 font-medium mt-1">
                      {fieldErrors.doctor_id}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Bug 9 Fix: Inline Duplicate Confirmation placed directly next to the Submit button & scrolled into view */}
            {duplicateConflict && duplicateConflict.existingToken && (
              <div
                ref={duplicateConfirmRef}
                tabIndex={-1}
                role="dialog"
                aria-labelledby="duplicate-title"
                className="p-5 rounded-2xl bg-amber-50 border-2 border-amber-300 text-amber-950 space-y-4 shadow-md focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                <div className="flex items-start space-x-3">
                  <AlertTriangle className="h-6 w-6 text-amber-600 flex-shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <h2 id="duplicate-title" className="text-sm font-black text-amber-950">
                      {r.duplicateTitle}
                    </h2>
                    <p className="text-xs text-amber-900 leading-relaxed">
                      {duplicateConflict.message}
                    </p>
                  </div>
                </div>

                <div className="bg-white rounded-xl border border-amber-200 p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <span className="text-[11px] text-slate-500 block">{r.existingTokenLabel}</span>
                    <span className="font-black text-base text-slate-900">
                      {duplicateConflict.existingToken.token_number}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 block">{r.currentStatusLabel}</span>
                    <span className="font-bold text-amber-800">
                      {duplicateConflict.existingToken.status}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 block">{r.doctorShortLabel}</span>
                    <span className="font-semibold text-slate-800">
                      {duplicateConflict.existingToken.doctor_name}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 block">{r.issuedAtLabel}</span>
                    <span className="font-semibold text-slate-800">
                      {formatHospitalDateTime(
                        duplicateConflict.existingToken.registration_time,
                        duplicateConflict.existingToken.clinic_timezone,
                        language
                      )}
                    </span>
                  </div>
                </div>

                <div className="text-xs font-semibold text-amber-950">
                  {r.duplicateQuestion}
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <Link
                    to={`/track/${duplicateConflict.existingToken.token_id}`}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-teal-600 hover:bg-teal-700 text-center"
                  >
                    {format(r.trackExistingBtn, { token: duplicateConflict.existingToken.token_number })}
                  </Link>

                  <button
                    type="button"
                    onClick={handleConfirmDuplicateVisit}
                    disabled={submitting}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl text-xs font-bold text-amber-950 bg-amber-200 hover:bg-amber-300 border border-amber-400 disabled:opacity-50 flex items-center justify-center space-x-1.5"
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
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50"
                  >
                    {r.editDetailsBtn}
                  </button>
                </div>
              </div>
            )}

            {/* Submit Action */}
            <div className="pt-4">
              <button
                type="submit"
                disabled={submitting || loadingInitial}
                className="w-full py-3.5 sm:py-4 px-6 rounded-xl font-bold text-sm text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 disabled:cursor-not-allowed shadow-md shadow-teal-600/20 transition-all flex items-center justify-center space-x-2"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>{r.submittingBtn}</span>
                  </>
                ) : (
                  <>
                    <Ticket className="h-4 w-4" />
                    <span>{r.submitBtn}</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
              <div className="flex items-center justify-center space-x-1.5 text-[11px] sm:text-xs text-slate-400 mt-3 text-center">
                <ShieldCheck className="h-3.5 w-3.5 text-teal-600 shrink-0" />
                <span>{r.footerNote}</span>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export default RegistrationPage;
