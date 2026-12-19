# Manual Testing & Demonstration Guide (Checkpoints 1–6)

## Prerequisites (Windows & macOS)

1. Configure `backend/.env` with your active Supabase PostgreSQL `DATABASE_URL` (verify connectivity with `python test_db_connection.py` — do not commit `.env`).
2. Apply migrations & seed sample hospital data:

### Windows (PowerShell)
```powershell
cd "d:\CreatED\queue system\smart-queue\backend"
.\venv\Scripts\Activate.ps1
python test_db_connection.py
alembic upgrade head
python -m app.seed
uvicorn app.main:app --reload
```

### macOS / Linux
```bash
cd backend
source venv/bin/activate
python3 test_db_connection.py
alembic upgrade head
python3 -m app.seed
uvicorn app.main:app --reload
```

Start the React frontend in a second terminal:
```bash
cd frontend
npm install
npm run dev
```

---

## Demonstration Scenarios

1. **Multilingual Landing & Registration (`/` & `/register`)**:
   - Switch between **English**, **हिंदी**, and **मराठी** in the top bar or during registration.
   - Enter synthetic patient details (e.g., `Ramesh Kumar`, mobile `9876543210`). Verify `1234567890` / `0000000000` are rejected cleanly inline.
   - Re-submit the same name & mobile to verify the **Duplicate Confirmation Dialog** appears inline next to the Submit button with scroll-focus before creating a duplicate token.
2. **Bookmarkable Live Tracker & Mock WhatsApp Simulator (`/track/{token_id}` & `/whatsapp/{token_id}`)**:
   - Click **Track Queue Position** or search a token number via Quick Lookup. Observe `/track/<uuid>` updates cleanly in the browser bar with zero phone numbers in URL.
   - Click **Open Notification Simulation** to see the real `PATIENT_REGISTERED` message with **"WhatsApp Simulation — No real message sent."** banner and IST timestamp.
3. **Staff Authentication & RBAC (`/staff/login` -> `/staff`)**:
   - Sign in with a seeded dev staff account (see `seed.py` in development environments only — e.g. `admin`, `nurse`, or `receptionist`).
   - Verify **Receptionist** cannot escalate emergency priority or access the **Admin & Audit** tab (`403` enforced server-side).
   - As **Nurse / Admin**:
     - Call two patients consecutively -> confirm **both remain visible** in Called Patients (`Bug 1` fixed).
     - Test **Emergency Priority** on a waiting patient -> jumps to Position #1 without interrupting ongoing consultations.
     - Test **Doctor Delay (`15 mins`)** and **Pause Queue** -> confirm live tracker on second browser tab updates automatically within 10s!
     - Test **Mark Missed** (early override audit prompt if before 5-minute grace) and **Late Re-Entry** -> original token number stays intact.
     - As **Admin**: toggle **Simulate WhatsApp gateway failure** -> register a synthetic patient (succeeds without rollback!), inspect **Failed Alerts**, and trigger **Retry Delivery**.
4. **Footer Legal & Helpdesk Routes**:
   - Verify `/privacy`, `/terms`, and `/contact` render localized patient-privacy and sample hospital helpdesk details cleanly across desktop and `375px` mobile viewports.
