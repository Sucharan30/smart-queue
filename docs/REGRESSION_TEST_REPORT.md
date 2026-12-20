# Regression & Verification Test Report

**Project:** The Cost of Waiting — Smart Queuing for Public Hospitals  
**Verification Scope:** Complete Backend Pytest Suite, Isolated Alembic Migration Chain, Frontend Node Audit Suite, Production Vite Build, and Live Local HTTP E2E Run.

---

## 1. Automated Backend Verification (`pytest`)

- **Command:** `cd backend; .\venv\Scripts\pytest.exe -v`
- **Test Environment:** Isolated transactional SQLite (`backend/tests/test_isolated.db`, dropped cleanly on session exit) + temporary `tmp_path` Alembic DB (`test_cp6_3`). Live Supabase PostgreSQL was NOT touched.
- **Total Collected & Executed:** **156 test cases**
- **Result:** **156 passed, 0 failed** (duration: `202.12s`, exit code `0`, 3 existing FastAPI/SQLite test deprecation/transaction warnings)

### Coverage Highlights
- `tests/test_audit_fixes.py`: Indian mobile validation, duplicate guard with confirmation, SQLite DB-unavailable `503` handling, UTC/IST timestamps.
- `tests/test_checkpoint2_suite.py`: Patient registration validation, clinic/department/doctor isolation, atomic sequence counters, seed script idempotency.
- `tests/test_checkpoint3_suite.py`: Queue position math, controlled state transitions, concurrency-safe Call Next, single active consult per doctor, waiting-time estimation.
- `tests/test_checkpoint4_suite.py`, `tests/test_checkpoint5_rbac.py`, `tests/test_checkpoint6_e2e.py`, `tests/test_bug_fixes_review2.py`: Grace periods, late re-entry, emergency priority, RBAC enforcement, notification failure isolation & retries, queue pause/resume, isolated Alembic migration chain (`6705fa6cbc06` -> `a94f2b8c1d05` -> `b72e9c4a3f11`).
- `tests/test_qa_n1_n14_regression.py` (**25 newly added tests**):
  - `test_n1_doctor_unavailable_or_break_blocks_call_next_and_start_consult`
  - `test_n2_bounded_sql_query_counts_and_fast_response_across_endpoints`
  - `test_n3_failed_notification_exposes_token_and_patient_without_raw_phone`
  - `test_n4_invalid_patient_names_rejected_with_clean_422` (10 parameterized invalid inputs)
  - `test_n4_valid_indian_and_unicode_names_accepted` (5 parameterized English/Hindi/Marathi names)
  - `test_n6_retry_respects_outage_max_retries_backoff_and_due_worker`
  - `test_n7_grace_period_expiry_warning_and_no_duplicate_miss_event`
  - `test_n8_waiting_estimate_reflects_doctor_unavailability_and_queue_pause`
  - `test_n12_unhandled_internal_exception_returns_sanitized_500_without_secrets`
  - `test_n13_public_health_sanitized_and_admin_diagnostics_rbac`
  - `test_n14_audit_logs_complete_immutable_and_admin_only`
  - `test_phase5_whatsapp_consent_unchecked_default_opt_in_and_opt_out_preserves_queue`

---

## 2. Automated Frontend Unit Tests (`node --test`)

- **Command:** `cd frontend; node --test tests/frontend_audit.test.mjs`
- **Total Tests:** **15 passed, 0 failed** (`2203.98ms`)
- **Verified Behaviors:** Indian mobile validation, Unicode N4 patient name validation, EN/HI/MR translation key completeness (`theme`, `errors`, `footer`, `registration`, `tracker`, `whatsapp`, `staffLogin`, `staffDashboard`, `notFound`, `protected`, `systemStatus`), Dark Mode `resolveEffectiveTheme` & localStorage loading, `formatWaitEstimateCopy` unavailable/paused output, sanitized `parseApiError` SQL masking, `retryFailedNotification` default (`clear_simulation_failure: false`), `updateWhatsAppConsent`, and `getAdminSystemStatus`.

---

## 3. Vite Production Build Verification

- **Command:** `cd frontend; npm run build`
- **Result:** **Succeeded** in `37.07s` (`1575 modules transformed`)
- **Outputs:** `dist/index.html` (`1.45 kB`), `dist/assets/index-4CgKiMN3.css` (`48.82 kB`), `dist/assets/index-BdDIGxA2.js` (`484.87 kB`)

---

## 4. Live Local HTTP Stack E2E Verification

- Ran isolated scratch SQLite backend (`alembic upgrade head` -> `b72e9c4a3f11` + `python -m app.seed`) on `127.0.0.1:8000` and verified live HTTP round-trips:
  - Sanitized `/api/health` and `/api/ready` responses; `401` on `/api/admin/system-status` when unauthenticated and `200` with ADMIN JWT.
  - `422` rejection on invalid name `'123456'`; `201` creation of token `GM-001` with `whatsapp_opt_in = false`.
  - Consent opt-in/opt-out toggling via `POST /api/tokens/{id}/whatsapp-consent`.
  - `UNAVAILABLE` doctor availability blocking `call-next` (`409`) and pausing waiting-time estimate (`estimate_available = false`), followed by normal consultation completion (`track_ms = 27.71ms`, `queue_ms = 43.88ms`).

---

## 5. Pending Manual Verifications (Not Claimed Passed Automatically)

1. **Interactive Chrome Browser & Responsive Viewport Visual Inspection (`chrome_devtools`):**
   - Attempted automated Chrome DevTools attachment, which failed cleanly because Google Chrome remote debugging (`chrome://inspect/#remote-debugging` / `DevToolsActivePort`) was not active in this environment. Visual layout inspection at `1280x800`, `768x1024`, and `375x812` in Light and Dark modes should be reviewed manually after launching local dev servers.
2. **Live Supabase Migration Execution:**
   - Per Phase 7 database safety rules, `alembic upgrade head` (applying revision `b72e9c4a3f11`) was tested on isolated SQLite only and must be run manually against Supabase PostgreSQL.
