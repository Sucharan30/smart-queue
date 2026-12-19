# Checkpoint 4 — Exceptional Queue Scenarios & Queue Resilience

## Scope Implemented

Checkpoint 4 extends the core FIFO queue engine (`QueueEngineService`) cleanly without breaking existing Checkpoint 1–3 workflows.

## 1. Queue Ordering & Deterministic Priority Policy

Active waiting tokens (`WAITING`) sort deterministically using:

```
(-priority_level, queue_entered_at or registration_time, sequence_number)
```

- **Routine visits (`priority_level = 0`)**: Ordered strictly FIFO by arrival into the current queue (`queue_entered_at`), with `sequence_number` as tie-breaker.
- **Staff-assigned emergency visits (`priority_level = 1`)**: Elevated ahead of routine waiting patients while multiple emergency patients respect FIFO order.
- **Ongoing consultation invariant**: Emergency assignment **never** interrupts an active `IN_CONSULTATION` token, preserving the one-active-consultation-per-doctor constraint.
- **No automated triage**: Emergency priority requires explicit `NURSE` or `ADMIN` authorisation with a mandatory clinical/operational reason string.

## 2. Missed Turns & Configurable 5-Minute Grace Period

- Default grace window: **5 minutes** (`OperationalSetting.grace_period_minutes` synced with `Department.grace_period_minutes`, configurable by `ADMIN` between 1 and 60 minutes).
- `POST /api/tokens/{token_id}/miss`:
  - Allowed only from `CALLED`.
  - Computes elapsed seconds since `called_at`.
  - Blocks premature missed marking with **HTTP 409 Conflict** unless `force_override=True` **with** a mandatory audit `reason` (>= 3 characters).
  - Transitions status to `MISSED`, records `missed_at` and `missed_by_user_id`, appends `PATIENT_MARKED_MISSED` to `queue_events`, writes an `audit_logs` record, and keeps the token and all historical events intact.

## 3. Late Arrival Re-Entry

- `POST /api/tokens/{token_id}/reenter`:
  - Allowed only from `MISSED`.
  - Verifies the patient does not already hold another active token today in the same clinic/department (prevents duplicate active turns with **HTTP 409**).
  - Preserves original `id`, `token_number`, `sequence_number`, and `token_date`.
  - Resets `status = WAITING`, records `reentered_at = now_utc()`, updates `queue_entered_at = now_utc()` (placing the returning patient fairly within today's queue rather than displacing waiting patients), and records `LATE_REENTRY` in `queue_events` and `audit_logs`.

## 4. Token Cancellation

- `POST /api/tokens/{token_id}/cancel`:
  - Allowed from `WAITING`, `APPROACHING`, `CALLED`, `READY`, `MISSED`, or `ON_HOLD`.
  - Strictly blocked from `COMPLETED`, `CANCELLED`, or active `IN_CONSULTATION` (**HTTP 400**).
  - Records `cancelled_at`, `cancellation_reason`, `QueueEvent(TOKEN_CANCELLED)`, `AuditLog(CANCEL_TOKEN)`, and `TOKEN_CANCELLED` notification.

## 5. Doctor Availability, Delays & Department Queue Pause

- `PATCH /api/doctors/{doctor_id}/availability` (`NURSE`/`ADMIN`):
  - Supports `AVAILABLE`, `DELAYED` (with `estimated_delay_minutes`), `ON_BREAK`, and `UNAVAILABLE`.
  - Records immutable entries in `doctor_availability_history` and `audit_logs`.
  - Wait-time estimator adds `estimated_delay_minutes` when `DELAYED`.
  - `start_consultation` blocks new consultations with **HTTP 409** when `UNAVAILABLE` or `ON_BREAK`, without interrupting an ongoing consultation.
  - Generates idempotent `DOCTOR_DELAYED` / `DOCTOR_UNAVAILABLE` notifications for affected waiting/called/ready patients.
- `POST /api/queues/{department_id}/pause` & `/resume` (`NURSE`/`ADMIN`):
  - Halts `call-next` with **HTTP 409** when paused, keeps live trackers informed with visible pause status and reason, and notifies waiting patients (`QUEUE_PAUSED` / `QUEUE_RESUMED`).

## 6. Fault-Isolated Notification Abstraction & Bounded Retries

- Abstract `NotificationProvider` implemented by `MockWhatsAppProvider` (ready for future `MetaWhatsAppCloudProvider` replacement).
- Idempotency guaranteed by unique `notification_logs.idempotency_key`.
- All dispatches run inside SQLAlchemy savepoints (`db.begin_nested()`) isolated from main commits so simulated gateway errors **never** roll back patient registration or queue progression.
- Tracks attempts in `notification_attempts`, calculates exponential retry timestamps (`next_retry_at`), caps automatic/manual retries via `max_retries`, and allows staff retry via `POST /api/staff/notifications/{notification_id}/retry`.
