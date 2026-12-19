# Checkpoint 5 — Hospital Staff Console, Authentication & RBAC

## 1. Security Architecture

- **Password Storage**: Salted PBKDF2-HMAC-SHA256 (`pbkdf2_sha256$200000$<16-byte-salt>$<digest>`) with constant-time `hmac.compare_digest` (`backend/app/utils/security.py`). Zero plaintext passwords stored or returned.
- **Session Tokens**: Signed HS256 JWT tokens verified on every protected request via `Authorization: Bearer <token>`, supporting explicit revocation (`POST /api/auth/logout` tracks `jti`), expiry checks, and active-account status checks.
- **Brute-Force Protection**: Sliding-window rate limiter on `POST /api/auth/login` returning **HTTP 429 Too Many Requests** after repeated failures per IP + username.
- **Development vs Production**: `seed.py` seeds sample development staff users (`receptionist`, `nurse`, `admin`) only when `APP_ENV != production`, and `Settings.get_jwt_secret()` rejects the development fallback key when `APP_ENV == production`.

## 2. Role-Based Access Control (RBAC) Matrix

| Endpoint / Capability | Unauthenticated | RECEPTIONIST | NURSE | ADMIN |
|---|---|---|---|---|
| Public Registration (`WEB` / `WHATSAPP`), Clinic/Dept/Doc Lists, `/lookup`, `/track`, `/events`, `/notifications` | Allowed (Masked PII) | Allowed | Allowed | Allowed |
| Staff Registration (`STAFF` source) | `401` | Allowed | Allowed | Allowed |
| `GET /api/queues/{dept_id}`, `GET /api/registrations` | `401` | Allowed | Allowed | Allowed |
| `POST /call-next`, `/present`, `/miss`, `/reenter`, `/cancel` | `401` | Allowed | Allowed | Allowed |
| `POST /start-consultation`, `/complete-consultation` | `401` | `403` | Allowed | Allowed |
| `POST/DELETE /tokens/{id}/emergency`, `PATCH /doctors/{id}/availability`, `POST /queues/{id}/pause\|resume`, `POST /staff/notifications/{id}/retry` | `401` | `403` | Allowed | Allowed |
| `GET /api/settings/operational` | `401` | Allowed | Allowed | Allowed |
| `PATCH /api/settings/operational`, `/api/admin/audit-logs`, `/api/admin/staff-users` | `401` | `403` | `403` | Allowed |

## 3. Protected Staff Console (`/staff/login` & `/staff`)

- **Login Flow**: Authenticates against `/api/auth/login`, stores JWT session cleanly, auto-attaches Bearer header on Axios requests, and handles `401` token expiration redirects transparently (`AuthContext.jsx` + `ProtectedRoute.jsx`).
- **Workspace Features**:
  - Live operating date and configured grace deadline display on called cards.
  - FIFO Waiting Queue, Called Patients, Ready Desk, Ongoing Consultation, Missed & Late Re-Entry tab, Cancelled tab, Failed Notifications monitor & Retry trigger, Doctor Availability toggle, Pause/Resume queue control, and Admin Settings / Staff Accounts / Audit Trail panel.
