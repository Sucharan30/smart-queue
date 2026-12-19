# Database Migration Guide (Alembic + Supabase PostgreSQL)

> **Important Safeguard:** Never drop, truncate, or execute destructive SQL on an active Supabase database. All schema updates use additive, reversible Alembic migrations.

## Migration History

1. `6705fa6cbc06` — Initial Checkpoint 2 schema (`clinics`, `departments`, `doctors`, `patients`, `queue_counters`, `queue_tokens`, `queue_events`, `notification_logs`).
2. `a94f2b8c1d05` — Checkpoint 4 & 5 additive extensions:
   - **New tables**: `staff_users`, `doctor_availability_history`, `operational_settings`, `notification_attempts`, `audit_logs`.
   - **Additive columns on `departments`**: `is_queue_paused`, `pause_reason`, `paused_at`, `paused_by_user_id`, `grace_period_minutes`.
   - **Additive columns on `doctors`**: `availability_status`, `availability_reason`, `estimated_delay_minutes`, `expected_return_at`, `availability_updated_at`.
   - **Additive columns on `queue_tokens`**: `priority_level`, `priority_reason`, `priority_assigned_by_user_id`, `priority_assigned_at`, `queue_entered_at`, `missed_at`, `missed_by_user_id`, `cancelled_at`, `cancellation_reason`, `reentered_at`, plus `ix_token_priority_order`.
   - **Additive columns on `queue_events`**: `reason`, `staff_user_id`.
   - **Additive columns on `notification_logs`**: `idempotency_key` (unique), `provider`, `language`, `recipient_masked`, `message_content`, `retry_count`, `max_retries`, `next_retry_at`, `sent_at`, `delivered_at`, `updated_at`.

## Applying Migration Manually to Supabase PostgreSQL

Once your `backend/.env` `DATABASE_URL` points to an active Supabase project (verified first via `python test_db_connection.py`):

### Windows (PowerShell)

```powershell
cd "d:\CreatED\queue system\smart-queue\backend"
.\venv\Scripts\Activate.ps1
python test_db_connection.py
alembic current
alembic heads
alembic upgrade head
alembic current
python -m app.seed
```

### macOS / Linux

```bash
cd backend
source venv/bin/activate
python3 test_db_connection.py
alembic current
alembic heads
alembic upgrade head
alembic current
python3 -m app.seed
```

## Isolated Local Migration Verification

Automated CI/QA validates the entire Alembic upgrade + downgrade cycle using a temporary SQLite database file (`test_cp6_3_e2e_alembic_migration_chain_isolated`) without touching Supabase.
