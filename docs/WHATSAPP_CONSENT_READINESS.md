# WhatsApp Consent Readiness & Additive Migration Guide

**Project:** The Cost of Waiting — Smart Queuing for Public Hospitals  
**Target Migration Revision:** `b72e9c4a3f11` (`down_revision = 'a94f2b8c1d05'`)

---

## 1. Consent Model & Policy Compliance

- **Default Unchecked Opt-In:** New patients register with `whatsapp_opt_in = False` unless explicitly checked by the patient or assisting staff (`RegistrationPage.jsx`).
- **Zero Queue Penalty:** Declining or revoking WhatsApp notifications never alters a patient's `QueueToken.status`, `priority_level`, or queue position (`test_phase5_whatsapp_consent_unchecked_default_opt_in_and_opt_out_preserves_queue`).
- **Auditability & Notification Readiness:**
  - `patients.whatsapp_opt_in` (`Boolean`, default `false`)
  - `patients.whatsapp_consent_updated_at` (`DateTime(timezone=True)`, nullable)
  - `patients.whatsapp_opt_in_source` (`String(24)`, nullable)
  - `notification_logs.consent_captured` (`Boolean`, default `false`)
- **Continued Mock Provider Continuity:** `MockWhatsAppProvider` continues logging localized simulated notifications inside savepoint-isolated database records without requiring Meta Cloud API keys yet.

---

## 2. Backend API Additions

- `POST /api/patients/register` accepts optional `whatsapp_opt_in: bool = False`.
- `POST /api/tokens/{token_id}/whatsapp-consent` accepts `{ "whatsapp_opt_in": true | false }`, updates consent timestamp atomically, and returns `WhatsAppConsentResponse`.
- `GET /api/tokens/{token_id}/notifications` returns `whatsapp_opt_in` and `whatsapp_consent_updated_at` alongside the localized notification timeline so patients can review or toggle consent at any time.

---

## 3. Additive Alembic Migration (`20261220_0200_whatsapp_consent_and_perf_indexes.py`)

This migration safely performs additive schema updates only (no table drops, no destructive column removals):
- Adds `whatsapp_opt_in`, `whatsapp_consent_updated_at`, and `whatsapp_opt_in_source` columns to `patients`.
- Adds `consent_captured` column to `notification_logs`.
- Adds composite performance indexes:
  - `ix_token_doctor_status_completed` on `queue_tokens(doctor_id, status, completed_at)`
  - `ix_notification_status_created` on `notification_logs(delivery_status, created_at)`

---

## 4. Required Manual Execution Against Live Supabase PostgreSQL

> Per safety constraints, **no live Supabase migration was executed automatically**. Run these commands manually from `backend/` once ready:

```powershell
cd "d:\CreatED\queue system\smart-queue\backend"
.\venv\Scripts\Activate.ps1
alembic upgrade head
alembic current
```

Expected output after completion:
- `b72e9c4a3f11 (head)`
