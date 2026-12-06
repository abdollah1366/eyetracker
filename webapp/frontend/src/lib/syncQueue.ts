import { syncApi } from './api';
import { getAllEvents, removeEvent } from './idb';

export async function flushQueuedEvents(sessionId?: number | string) {
  const events = (await getAllEvents()).filter(
    (event) => sessionId === undefined || String(event.payload.session_id) === String(sessionId),
  );
  // IndexedDB orders by key. Finalization must follow every sample batch.
  events.sort((a, b) => Number(a.type === 'SESSION_COMPLETE') - Number(b.type === 'SESSION_COMPLETE'));

  const failedSessions = new Set<string>();
  let synced = 0;
  let pending = 0;
  for (const event of events) {
    const id = String(event.payload.session_id);
    if (event.type === 'SESSION_COMPLETE' && failedSessions.has(id)) {
      pending += 1;
      continue;
    }
    const payload = event.type === 'SESSION_SAMPLES'
      ? { timestamp_unit: 'ms', ...event.payload }
      : event.payload;
    const { results: [result] } = await syncApi.batch({ events: [{ ...event, payload }] });
    if (result?.status === 'ok' || result?.status === 'duplicate') {
      await removeEvent(event.idempotency_key);
      synced += 1;
    } else {
      if (event.type === 'SESSION_SAMPLES') failedSessions.add(id);
      pending += 1;
    }
  }
  return { synced, pending };
}
