# Checkpoint 6 — Patient Experience, Multilingual UI & Mock WhatsApp Simulator

## 1. Complete Multilingual UI (`en`, `hi`, `mr`)

Implemented centralized client translation architecture in `frontend/src/i18n/translations.js` and `frontend/src/i18n/I18nContext.jsx`:

- **Languages Supported**: English (`en`), Hindi (`हिंदी` — `hi`), Marathi (`मराठी` — `mr`).
- **Scope Translated**:
  - Navigation bar, Landing hero & explainer sections, Registration form labels & field validation messages, Duplicate token confirmation dialog, Registration success confirmation card, Live Queue Tracker (`/track` and `/track/:tokenId`) statuses, Queue position/wait explanations, Queue paused / doctor delayed / missed / cancelled advisories, and Legal/Contact pages (`/privacy`, `/terms`, `/contact`).
  - Browser `Intl.DateTimeFormat` localized IST date/time display (`en-IN`, `hi-IN`, `mr-IN`) always strictly pinned to the hospital timezone (`Asia/Kolkata`).

## 2. Live Patient Queue Tracker (`/track/:tokenId`)

- **Bookmarkable Privacy-Safe URLs**: Looking up `GM-001` via `GET /api/tokens/lookup` navigates to `/track/{token_uuid}`, keeping phone numbers and PII out of URLs.
- **Single-Request Summary**: Uses `GET /api/tokens/{token_id}/track` rather than multiple sequential fetches.
- **Background Auto-Polling**: Configurable `VITE_TRACKER_POLL_INTERVAL_MS` (default 10s), protected by `inFlightRef` lock and clean `clearInterval` teardown on unmount. Network hiccups display a calm retry notice without clearing verified token state.
- **Consistent Wording**: Displays consistent `Position X` / `Y patient(s) ahead` phrasing and never urges patients to leave hospital premises.

## 3. Event-Driven Mock WhatsApp Simulator (`/whatsapp/:tokenId` & Embedded Feed)

- Component `WhatsAppFeedPanel.jsx` and route `/whatsapp/:tokenId` render live recorded `notification_logs` from `GET /api/tokens/{token_id}/notifications`.
- Permanent simulation disclosure banner: **"WhatsApp Simulation — No real message sent."**
- Displays localized (`en`, `hi`, `mr`) message bubbles, delivery statuses (`SIMULATED`, `FAILED`), masked recipient numbers, attempt counters, and IST timestamps.
- Strictly zero hardcoded fake chat threads: messages are persisted atomically from real registration, call-next, approaching-turn, delay, pause, missed, cancellation, and completion events.
