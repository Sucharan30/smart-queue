/**
 * Shared queue display and tracker consistency helpers.
 * Pure functions exported here are unit-tested cleanly in Node without DOM dependencies.
 */

export function getTrackerPollIntervalMs() {
  try {
    const raw = typeof import.meta !== 'undefined' && import.meta.env
      ? import.meta.env.VITE_TRACKER_POLL_INTERVAL_MS
      : undefined;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 2000) {
      return parsed;
    }
  } catch {
    // Ignore env read errors outside Vite
  }
  return 10000;
}

export function getTrackerPositionCopy(positionData, waitingData, trackerDict, format) {
  const status = positionData?.status || '';
  const words = trackerDict.positionWords;

  if (status === 'CALLED') {
    return { headline: words.called, subtext: trackerDict.youAreCalledNotice, tone: 'called' };
  }
  if (status === 'READY') {
    return { headline: words.ready, subtext: trackerDict.youAreReadyNotice, tone: 'ready' };
  }
  if (status === 'IN_CONSULTATION') {
    return {
      headline: words.inConsultation,
      subtext: format(trackerDict.youAreInConsultationNotice, {
        doctor: positionData?.doctor_name || '',
      }),
      tone: 'consulting',
    };
  }
  if (status === 'COMPLETED') {
    return { headline: words.completed, subtext: trackerDict.consultationCompletedNotice, tone: 'completed' };
  }
  if (status === 'MISSED') {
    return { headline: words.missed, subtext: trackerDict.tokenMissedNotice, tone: 'missed' };
  }
  if (status === 'CANCELLED') {
    return { headline: words.cancelled, subtext: trackerDict.tokenCancelledNotice, tone: 'cancelled' };
  }

  if (status === 'WAITING' && typeof positionData?.queue_position === 'number') {
    const pos = positionData.queue_position;
    const ahead = typeof positionData.patients_ahead === 'number'
      ? Math.max(0, positionData.patients_ahead)
      : Math.max(0, pos - 1);

    const headline = format(words.positionPrefix, { pos });
    if (ahead === 0 && !waitingData?.is_consultation_in_progress) {
      return {
        headline,
        subtext: trackerDict.nextInWaitingNotice,
        tone: 'waiting',
      };
    }

    const aheadMsg = format(
      ahead === 1 ? trackerDict.patientsAheadText : trackerDict.patientsAheadPluralText,
      { count: ahead }
    );

    const consultSuffix =
      ahead === 0 && waitingData?.is_consultation_in_progress
        ? trackerDict.activeConsultInProgress
        : aheadMsg;

    return {
      headline,
      subtext: consultSuffix,
      tone: 'waiting',
    };
  }

  return { headline: words.notInQueue, subtext: '', tone: 'neutral' };
}

export function formatWaitEstimateCopy(waitingData, statusKey, trackerDict, format) {
  if (!waitingData) {
    return { headline: '—', note: '', unavailable: false };
  }
  if (waitingData.estimate_available === false) {
    const reason = waitingData.availability_note || trackerDict.doctorUnavailableNotice;
    const isPaused = waitingData.doctor_availability_status === 'AVAILABLE';
    return {
      headline: isPaused
        ? trackerDict.estimatePausedShort || 'Paused'
        : trackerDict.estimateUnavailableShort || 'Unavailable',
      note: reason,
      unavailable: true,
    };
  }
  if (statusKey === 'CALLED' || statusKey === 'READY' || statusKey === 'IN_CONSULTATION') {
    return {
      headline: trackerDict.immediateTurnText,
      note:
        waitingData.calculation_basis === 'HISTORICAL_AVERAGE'
          ? trackerDict.historicalAvgLabel
          : format(trackerDict.defaultDurationLabel, {
              minutes: waitingData.consultation_duration_assumed_mins || 10,
            }),
      unavailable: false,
    };
  }
  if (statusKey === 'COMPLETED' || statusKey === 'CANCELLED' || statusKey === 'MISSED') {
    return { headline: '—', note: '', unavailable: false };
  }
  const mins = Math.max(0, Number(waitingData.estimated_waiting_minutes ?? 0));
  const basisNote =
    waitingData.calculation_basis === 'HISTORICAL_AVERAGE'
      ? trackerDict.historicalAvgLabel
      : format(trackerDict.defaultDurationLabel, {
          minutes: waitingData.consultation_duration_assumed_mins || 10,
        });
  const activeSuffix =
    waitingData.is_consultation_in_progress && statusKey === 'WAITING'
      ? ` • ${trackerDict.activeConsultInProgress}`
      : '';
  return {
    headline: format(trackerDict.waitMinutesText, { minutes: mins }),
    note: `${basisNote}${activeSuffix}`,
    unavailable: false,
  };
}

export function getStaffQueueDisplayState({ loading, fetchError, queueData }) {
  if (loading && !queueData) return 'loading';
  if (fetchError && !queueData) return 'error';
  if (queueData && (!queueData.waiting_patients || queueData.waiting_patients.length === 0)) {
    return 'empty';
  }
  if (queueData) return 'populated';
  return 'loading';
}

export function extractCalledAndReadyLists(queueData) {
  if (!queueData) {
    return { calledList: [], readyList: [] };
  }
  const calledList = Array.isArray(queueData.called_patients)
    ? queueData.called_patients
    : queueData.current_called
    ? [queueData.current_called]
    : [];
  const readyList = Array.isArray(queueData.ready_patients)
    ? queueData.ready_patients
    : queueData.current_ready
    ? [queueData.current_ready]
    : [];

  return { calledList, readyList };
}

export const NOTIFICATION_STATUS_META = {
  QUEUED: {
    labelKey: 'queued',
    defaultLabel: 'Queued',
    badgeClass: 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800',
  },
  SENT: {
    labelKey: 'sent',
    defaultLabel: 'Sent',
    badgeClass: 'bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-200 border-sky-200 dark:border-sky-800',
  },
  DELIVERED: {
    labelKey: 'delivered',
    defaultLabel: 'Delivered',
    badgeClass: 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800',
  },
  READ: {
    labelKey: 'read',
    defaultLabel: 'Read',
    badgeClass: 'bg-teal-100 dark:bg-teal-900/60 text-teal-900 dark:text-teal-200 border-teal-300 dark:border-teal-700',
  },
  FAILED: {
    labelKey: 'failed',
    defaultLabel: 'Failed',
    badgeClass: 'bg-rose-100 dark:bg-rose-900/50 text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800',
  },
  SKIPPED_NO_CONSENT: {
    labelKey: 'skippedNoConsent',
    defaultLabel: 'Skipped (No Consent)',
    badgeClass: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700',
  },
  SIMULATED: {
    labelKey: 'simulated',
    defaultLabel: 'Simulated',
    badgeClass: 'bg-indigo-100 dark:bg-indigo-900/50 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-800',
  },
};

export function isNotificationRetryEligible(notification) {
  if (!notification) return false;
  if (notification.delivery_status !== 'FAILED') return false;
  if (notification.external_message_id) return false;
  if (notification.provider === 'META_WHATSAPP' && notification.consent_captured === false) {
    return false;
  }
  const retryCount = Number(notification.retry_count || 0);
  const maxRetries = Number(notification.max_retries || 3);
  return retryCount < maxRetries;
}

export function getLatestNotificationTimestamp(notification) {
  if (!notification) return null;
  return (
    notification.read_at ||
    notification.delivered_at ||
    notification.sent_at ||
    notification.failed_at ||
    notification.updated_at ||
    notification.created_at ||
    null
  );
}
