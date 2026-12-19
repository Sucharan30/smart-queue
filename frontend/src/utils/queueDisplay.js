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
