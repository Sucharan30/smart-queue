# Meta WhatsApp Cloud API Integration Report

**Project:** The Cost of Waiting — Smart Queuing for Public Hospitals  
**Scope:** Real Meta WhatsApp Cloud API provider (`MetaWhatsAppProvider`), patient consent enforcement, persistent outbox worker, Meta webhooks (`GET`/`POST /api/webhooks/whatsapp`), production-mode UI updates, and Staff Notification Monitor.

---

## 1. Implementation Summary

### Backend Architecture
- **Separate Provider Isolation:** Preserved `MockWhatsAppProvider` cleanly alongside `MetaWhatsAppProvider` (configured via `NOTIFICATION_PROVIDER=MOCK_WHATSAPP` or `META_WHATSAPP` in `backend/app/config.py`).
- **Official Graph API Support:** Configured against Meta Graph API `v27.0` (`https://graph.facebook.com/{META_WA_API_VERSION}/{META_WA_PHONE_NUMBER_ID}/messages`), using approved multilingual utility templates (`en`, `hi`, `mr`) or configurable `META_WA_TEST_TEMPLATE_OVERRIDE` (`hello_world` / `en_US`) during sandbox testing.
- **Strict Patient Consent Enforcement (`META_WHATSAPP`):**
  - Default consent remains `False`.
  - Unconsented patients log `SKIPPED_NO_CONSENT` with **zero** outbound Graph API HTTP calls.
  - Revoking consent (`POST /api/tokens/{token_id}/whatsapp-consent` or inbound WhatsApp `STOP`/`UNSUBSCRIBE` webhook) sets `whatsapp_opt_in = False`, updates `whatsapp_consent_updated_at` and `whatsapp_opt_in_source`, cancels queued alerts without altering queue position/status, and blocks retries (`HTTP 409`).
- **Non-Blocking Persistent Outbox & Worker:**
  - Under `META_WHATSAPP` (`NOTIFICATION_SYNC_IN_REQUEST=False`), queue transitions commit cleanly after writing `QUEUED` records (`NotificationLog`) with idempotency keys.
  - Background worker loop registered in FastAPI `lifespan` (`backend/app/main.py`) wakes via `asyncio.Event` / `NOTIFICATION_OUTBOX_POLL_SECONDS` and dispatches batches via `NotificationService.process_outbox_batch()` (`FOR UPDATE SKIP LOCKED` on PostgreSQL).
  - Never resends records that already hold an accepted `external_message_id` (`wamid`). Uses bounded exponential backoff for retryable failures and leaves permanent Meta error codes (`131026`, `132001`, etc.) without auto-retry.
- **Meta Webhooks (`backend/app/routes/webhooks.py`):**
  - `GET /api/webhooks/whatsapp`: verifies `hub.mode == "subscribe"` and constant-time `hub.verify_token == META_WA_VERIFY_TOKEN`, returning `hub.challenge`.
  - `POST /api/webhooks/whatsapp`: verifies `X-Hub-Signature-256` HMAC-SHA256 using `META_WA_APP_SECRET` over raw request bytes, processes delivery/read/failed statuses idempotently and monotonically (`SENT -> DELIVERED -> READ` / `FAILED`) matched by `wamid`, and processes inbound `STOP`/`UNSUBSCRIBE` messages without logging secrets or raw PII.

### Additive Database Migration (Pending Live Execution)
- **File:** `backend/alembic/versions/20261220_0300_meta_whatsapp_cloud_api.py`
- **Revision:** `c8e4d1f29a04` (revises `b72e9c4a3f11`)
- **Changes:**
  - `notification_logs`: adds `external_message_id` (unique constraint `uq_notification_external_message_id` + index `ix_notification_logs_external_message_id`), `template_name`, `provider_error_code`, `read_at`, `failed_at`, and composite outbox index `ix_notification_outbox_due` (`delivery_status`, `next_retry_at`, `created_at`).
  - `notification_attempts`: adds `external_message_id`, `provider_error_code`.
- **Safety:** Additive, non-destructive (`downgrade()` cleanly drops only the added columns/indexes/constraint). Has **not** yet been run against live Supabase.

### Frontend & Staff Dashboard Updates
- **Production vs Demo Gating:** `frontend/src/utils/appMode.js` (`isDemoSimulatorEnabled()`) disables simulated WhatsApp chat previews in production builds (`PROD`) by default unless `VITE_ENABLE_DEMO_SIMULATOR=true`.
- **Registration & Public Tracker:**
  - `frontend/src/pages/RegistrationPage.jsx`: hides the `"Open Notification Simulation"` button when `isDemoSimulatorEnabled()` is false.
  - `frontend/src/pages/QueueStatusPage.jsx`: shows real consent toggle + delivery status (`QUEUED`, `SENT`, `DELIVERED`, `READ`, `FAILED`, `SKIPPED_NO_CONSENT`, or clearly badged `Simulated (Demo Mode)`) and last update timestamp; removes `<WhatsAppFeedPanel>` simulated chat from public production views.
  - `frontend/src/pages/WhatsAppSimulatorPage.jsx`: restricts `/whatsapp/:tokenId` to dev/demo mode or authenticated staff.
  - `frontend/src/components/WhatsAppFeedPanel.jsx`: displays live banner vs simulation banner accurately without mislabeling either mode.
- **Staff Dashboard Notifications Monitor (`frontend/src/pages/StaffDashboardPage.jsx`):**
  - Filterable monitor (`ALL`, `FAILED`, `SENT`, `DELIVERED`, `READ`, `QUEUED`, `SKIPPED_NO_CONSENT`) calling `GET /api/staff/notifications`.
  - Shows token reference, patient name, department, alert type, provider, masked phone, `external_message_id` (`wamid`), failure code/reason, and latest timestamp across `en`/`hi`/`mr`.
  - Shows **Retry** only for eligible `FAILED` items (`delivery_status === 'FAILED'`, no `external_message_id`, consent captured, under `max_retries`), plus a clinical `"Process Outbox"` button (`POST /api/staff/notifications/process-outbox`).

---

## 2. Files Added or Modified for Meta WhatsApp Integration

- `.gitignore` (added SQLite journal/WAL patterns `*.db-journal`, `*.db-wal`, `*.db-shm`)
- `render.yaml`
- `backend/.env.example`
- `backend/alembic/versions/20261220_0300_meta_whatsapp_cloud_api.py` *(new)*
- `backend/app/config.py`
- `backend/app/models/queue.py`
- `backend/app/models/operations.py`
- `backend/app/schemas/operations.py`
- `backend/app/services/notification_service.py`
- `backend/app/routes/webhooks.py` *(new)*
- `backend/app/routes/__init__.py`
- `backend/app/routes/notifications.py`
- `backend/app/main.py`
- `backend/tests/test_checkpoint6_e2e.py`
- `backend/tests/test_meta_whatsapp_integration.py` *(new)*
- `frontend/.env.example`
- `frontend/src/utils/appMode.js` *(new)*
- `frontend/src/utils/queueDisplay.js`
- `frontend/src/services/api.js`
- `frontend/src/i18n/translations.js`
- `frontend/src/pages/RegistrationPage.jsx`
- `frontend/src/pages/QueueStatusPage.jsx`
- `frontend/src/pages/WhatsAppSimulatorPage.jsx`
- `frontend/src/pages/StaffDashboardPage.jsx`
- `frontend/src/components/WhatsAppFeedPanel.jsx`
- `frontend/tests/frontend_audit.test.mjs`

---

## 3. Verification Results

- **Backend Meta Integration + Isolated Alembic Migration (`pytest tests/test_checkpoint6_e2e.py tests/test_meta_whatsapp_integration.py -v`):**
  - **Result:** `10 passed, 0 failed` (`19.52s`), including `test_cp6_3_e2e_alembic_migration_chain_isolated` (`c8e4d1f29a04` upgrade & `-1` downgrade on temporary SQLite) and all 7 mocked-HTTP `MetaWhatsAppProvider` + webhook + consent tests.
- **Prior Full Backend Run (`pytest -v` before test-file-only fixes in `test_meta_whatsapp_integration.py`):**
  - **Result:** All `157` pre-existing tests across Checkpoints 2–6 and QA regression suites passed cleanly (`0` regressions). A full combined 163-test re-run was started and interrupted when follow-up user input arrived; run `.\venv\Scripts\pytest.exe -v` in `backend/` to execute all 163 tests together.
- **Frontend Unit Tests (`node --test tests/frontend_audit.test.mjs`):**
  - **Result:** `16 passed, 0 failed` (`3061.98ms`).
- **Frontend Production Build (`npm run build`):**
  - **Result:** `vite build` succeeded cleanly (`dist/index.html`, `dist/assets/`).

---

## 4. Remaining Manual Steps Before Live Meta Test-Number Send

1. **Apply Additive Migration to Supabase (`backend/` with `.venv` active):**
   ```powershell
   alembic upgrade head
   alembic current
   ```
   *(Verify `c8e4d1f29a04 (head)` once `b72e9c4a3f11` and `c8e4d1f29a04` are applied.)*
2. **Configure `backend/.env` Locally (Never Commit `.env`):**
   - Keep `META_WA_ACCESS_TOKEN` and `META_WA_APP_SECRET` strictly in `backend/.env` / Render Dashboard.
   - Set `NOTIFICATION_PROVIDER=META_WHATSAPP`, `META_WA_API_VERSION=v27.0`, `META_WA_PHONE_NUMBER_ID`, `META_WA_BUSINESS_ACCOUNT_ID`, `META_WA_VERIFY_TOKEN`, and `META_WA_TEST_TEMPLATE_OVERRIDE=hello_world` (with `META_WA_TEST_TEMPLATE_LANGUAGE=en_US`) until custom hospital utility templates are approved in Meta Business Manager.
3. **Verify Meta Webhook Callback (for `DELIVERED` / `READ` / `STOP`):**
   - Expose local port `8000` (e.g., HTTPS tunnel) or deploy backend to Render, then set Webhook Callback URL in Meta App Dashboard to `<https-url>/api/webhooks/whatsapp` with your `META_WA_VERIFY_TOKEN`.
