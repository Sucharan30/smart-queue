# API Documentation — The Cost of Waiting (Smart Queuing for Public Hospitals)

Base URL (local development): `http://localhost:8000`
Interactive OpenAPI / Swagger UI: `http://localhost:8000/docs`

---

## 1. Public & Health Endpoints

- `GET /api/health` — Service liveness probe (`api: online`, database connectivity summary).
- `GET /api/ready` — Readiness probe verifying database connectivity (`200` when ready, sanitized `503` when unreachable).
- `GET /api/clinics` — Lists active public hospital clinics.
- `GET /api/clinics/{clinic_id}/departments` — Lists active departments for clinic.
- `GET /api/departments/{department_id}/doctors` — Lists doctors for department including live `availability_status` (`AVAILABLE`, `DELAYED`, `ON_BREAK`, `UNAVAILABLE`) and `estimated_delay_minutes`.

## 2. Patient Registration & Queue Tracking (Masked PII)

- `POST /api/patients/register`
  - Public channels: `WEB`, `WHATSAPP`. Channel `STAFF` requires Bearer staff authentication (`401`).
  - Validates Indian 10-digit mobile numbers (`^[6-9]\d{9}$`, normalizes to `+91XXXXXXXXXX`), requires `confirm_duplicate: true` + `confirmed_existing_token_id` on repeat active visits, and triggers a fault-isolated localized `PATIENT_REGISTERED` mock WhatsApp notification.
- `GET /api/tokens/lookup?token_number=GM-001`
  - Single-request indexed lookup returning `TokenTrackingSummaryResponse` (token, position, waiting time, queue pause state, doctor delay/availability).
- `GET /api/tokens/{token_id}/track`
  - Single-request unified tracking summary for live auto-polling at `/track/{token_id}`.
- `GET /api/tokens/{token_id}` — Masked token details.
- `GET /api/tokens/{token_id}/events` — Chronological token audit transitions.
- `GET /api/tokens/{token_id}/position` — Dynamic queue position (`patients_ahead == queue_position - 1` when `WAITING`).
- `GET /api/tokens/{token_id}/waiting-time` — Rule-based waiting estimate including active consultations and doctor delays.
- `GET /api/tokens/{token_id}/notifications` — Token-scoped event-driven Mock WhatsApp conversation feed (`is_simulation: true`).

## 3. Staff Authentication

- `POST /api/auth/login` — Verifies hashed credentials against rate limiter (`429` on brute force) and returns signed HS256 Bearer token + `StaffUserProfile`.
- `POST /api/auth/logout` — Revokes active JWT `jti` immediately (`401` on subsequent reuse).
- `GET /api/auth/me` — Returns current authenticated staff profile.

## 4. Staff Queue Progression & Resilience (JWT Protected)

- `GET /api/registrations` (`RECEPTIONIST`, `NURSE`, `ADMIN`) — Paginated filtered list.
- `GET /api/queues/{department_id}` (`RECEPTIONIST`, `NURSE`, `ADMIN`) — Complete live department overview (`called_patients`, `ready_patients`, `waiting_patients`, `missed_patients`, `cancelled_patients`, `doctors`, pause state, grace period).
- `POST /api/queues/{department_id}/call-next` (`RECEPTIONIST`, `NURSE`, `ADMIN`) — Priority + FIFO concurrency-safe next patient selection (blocked if queue paused).
- `POST /api/tokens/{token_id}/present` (`RECEPTIONIST`, `NURSE`, `ADMIN`) — Marks `CALLED -> READY`.
- `POST /api/tokens/{token_id}/start-consultation` (`NURSE`, `ADMIN`) — Marks `READY -> IN_CONSULTATION`; enforces one active consultation per doctor and blocks when doctor is `UNAVAILABLE`/`ON_BREAK`.
- `POST /api/tokens/{token_id}/complete-consultation` (`NURSE`, `ADMIN`) — Marks `IN_CONSULTATION -> COMPLETED`, computes duration, triggers `CONSULTATION_COMPLETED` alert.
- `POST /api/tokens/{token_id}/miss` (`RECEPTIONIST`, `NURSE`, `ADMIN`) — Enforces configured grace period (`409` if premature unless `force_override=true` with explicit audit `reason`).
- `POST /api/tokens/{token_id}/reenter` (`RECEPTIONIST`, `NURSE`, `ADMIN`) — Moves `MISSED -> WAITING` preserving original token number and placing fairly via `queue_entered_at`.
- `POST /api/tokens/{token_id}/cancel` (`RECEPTIONIST`, `NURSE`, `ADMIN`) — Cancels non-completed/non-consulting token with audit reason.
- `POST /api/tokens/{token_id}/emergency` & `DELETE /api/tokens/{token_id}/emergency` (`NURSE`, `ADMIN` only) — Elevates/clears `priority_level` with mandatory staff reason.
- `POST /api/queues/{department_id}/pause` & `POST /api/queues/{department_id}/resume` (`NURSE`, `ADMIN`).
- `PATCH /api/doctors/{doctor_id}/availability` (`NURSE`, `ADMIN`) & `GET /api/doctors/{doctor_id}/availability-history` (`RECEPTIONIST`, `NURSE`, `ADMIN`).

## 5. Notifications Monitoring, Operational Settings & Administration

- `GET /api/staff/notifications/failed` (All staff roles) & `POST /api/staff/notifications/{notification_id}/retry` (`NURSE`, `ADMIN`).
- `GET /api/settings/operational` (All staff roles) & `PATCH /api/settings/operational` (`ADMIN` only).
- `GET /api/admin/audit-logs`, `GET /api/admin/staff-users`, `POST /api/admin/staff-users`, `PATCH /api/admin/staff-users/{user_id}` (`ADMIN` only).
