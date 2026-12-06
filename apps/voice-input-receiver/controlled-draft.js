'use strict';

// The host control is the actual destination. Its value is kept for the life
// of the window, including disconnect, revoke, and target changes.
function createControlledDraft(control, byteLength) {
  const capacity = 128 * 1024;
  async function insert(text, signal, authorize) {
    let submitted = false;
    try {
      const before = (await control.getState()).value;
      if (signal?.aborted) return {actionState: 'not_started', code: 'CANCELED'};
      if (typeof before !== 'string') return {actionState: 'not_started', code: 'STATE_UNKNOWN'};
      const after = before + text;
      if (byteLength(after) > capacity) return {actionState: 'not_started', code: 'DRAFT_FULL'};
      if (authorize && !(await authorize())) return {actionState: 'not_started', code: 'CANCELED'};
      submitted = true;
      await control.update({value: after});
      if ((await control.getState()).value === after) {
        return {actionState: 'acknowledged', verified: true, ...(authorize ? {start: byteLength(before)} : {})};
      }
    } catch (_) {
      if (!submitted) return {actionState: 'not_started', code: 'STATE_UNKNOWN'};
    }
    return {actionState: 'unknown', code: 'READBACK_UNCONFIRMED'};
  }
  return {insert};
}

if (typeof module === 'object' && module.exports) module.exports = createControlledDraft;
else globalThis.VoiceReceiverControlledDraft = createControlledDraft;
