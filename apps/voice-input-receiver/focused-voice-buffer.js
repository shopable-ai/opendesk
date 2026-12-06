'use strict';

function VoiceReceiverFocusedBuffer({descriptorPath, activeLaunch}) {
  const fail = code => { throw Object.assign(Error(code), {code}); };

  function withDescriptor(use) {
    const file = File.open(descriptorPath, 'r');
    try {
      if (!file.tryLock()) fail('STALE_BUFFER');
      const raw = file.read(512);
      // A stopped helper may unlink the descriptor, or a new one may replace
      // it. Holding an old inode's lock cannot authorize a copy.
      if (File.read(descriptorPath) !== raw) fail('STALE_BUFFER');
      const descriptor = JSON.parse(raw);
      const address = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(descriptor.baseURL);
      if (!address || Number(address[1]) > 65535 || !/^[A-Za-z0-9_-]{43}$/.test(descriptor.token)) {
        fail('BUFFER_UNAVAILABLE');
      }
      return use(descriptor);
    } finally {
      file.close();
    }
  }

  async function request(operation, {signal, descriptor}, data) {
    const response = await http.request({
      url: descriptor.baseURL + '/focused-voice-buffer/' + operation,
      method: operation === 'status' ? 'GET' : 'POST', data, timeout: 1200, signal,
      headers: {Authorization: 'Bearer ' + descriptor.token}, responseType: 'json',
    });
    if (response.status !== 200 || !response.data || response.data.error) fail('BUFFER_UNAVAILABLE');
    return response.data;
  }

  function connect() {
    const launch = activeLaunch();
    if (!launch?.sessionId || launch.signal.aborted) fail('BUFFER_UNAVAILABLE');
    return withDescriptor(descriptor => {
      if (descriptor.sessionId !== launch.sessionId) fail('STALE_BUFFER');
      return {signal: launch.signal, descriptor};
    });
  }

  function withCurrent(connection, snapshot, use) {
    return withDescriptor(current => {
      if (connection.signal.aborted || activeLaunch()?.signal !== connection.signal ||
          current.sessionId !== connection.descriptor.sessionId || current.sessionId !== snapshot.sessionId ||
          current.revision !== snapshot.revision) fail('STALE_BUFFER');
      return use();
    });
  }

  return {
    async status(fence) {
      const connection = fence(connect);
      const {sessionId, revision, count, enabled, warning} = await request('status', connection);
      const snapshot = {sessionId, revision, count, enabled, warning};
      return fence(() => withCurrent(connection, snapshot, () => snapshot));
    },
    async copy(expected, fence) {
      const connection = fence(connect);
      if (connection.descriptor.sessionId !== expected.sessionId || connection.descriptor.revision !== expected.revision) {
        fail('STALE_BUFFER');
      }
      const {sessionId, revision, count, text} = await request('copy', connection, expected);
      if (sessionId !== expected.sessionId || revision !== expected.revision ||
          !Number.isSafeInteger(count) || count < 1 || count > 4096 || typeof text !== 'string' || !text) {
        fail('STALE_BUFFER');
      }
      const receipt = {sessionId, revision, count};
      return fence(() => withCurrent(connection, receipt, () => {
        clipboard.copy(text);
        return receipt;
      }));
    },
    async clear() { await request('clear', connect(), {}); },
  };
}

globalThis.VoiceReceiverFocusedBuffer = VoiceReceiverFocusedBuffer;
