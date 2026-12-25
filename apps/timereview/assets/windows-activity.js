'use strict';

// A local session owns one day's observations, never the account delivery queue.
globalThis.TimeReviewActivity = (() => {
  const interval = 2000;
  const pad = n => String(n).padStart(2, '0');
  const day = date => [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
  const clock = date => [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(':');

  function validTarget(value) {
    return typeof value === 'string' && /^[1-9]\d{0,9}:[1-9]\d{0,9}$/.test(value) &&
      value.split(':').every(n => Number(n) <= 4294967295);
  }

  function create(dataRoot, target) {
    if (target !== null && !validTarget(target)) throw Error('Invalid PID or HWND');
    const args = target === null ? ['--foreground'] : ['--window', target];
    const executable = File.join(Execution.scriptDir, 'bin', 'windows', 'timereview-sample.exe');
    const dir = File.join(dataRoot, 'timereview', 'reports');
    const controller = new AbortController();
    const started = new Date();
    const date = day(started);
    const list = [];
    let last, since, attempts = 0;

    async function sample() {
      if (day(new Date()) !== date) return 'midnight';
      const response = await Command.run(executable, args, {
        timeout: 4000, signal: controller.signal, hideWindow: true, emitOutput: false, maxOutputBytes: 4096,
        envMode: 'replace',
      });
      if (controller.signal.aborted) return;
      const now = new Date();
      if (day(now) !== date) return 'midnight';
      const {state, name} = JSON.parse(response.stdout);
      if (['idle', 'outside', 'unavailable', 'stale'].includes(state)) {
        last = undefined;
        return state;
      }
      if (state !== 'active' || typeof name !== 'string' || !name.trim() || name.length > 255 ||
          /[\\/:<>"|?*\x00-\x1f\x7f\u2028-\u202e\u2066-\u2069]/.test(name)) throw Error('Invalid observation');
      // Count only the span between adjacent observations. Never bridge idle,
      // out-of-scope, clock change or sleep gaps, or extrapolate on stop.
      const row = list[list.length - 1];
      if (last && row.name === name && now >= last && now - last <= interval * 3) {
        row.durationSeconds = Math.floor((now - since) / 1000);
      } else {
        list.push({createTime: date + ' ' + clock(now), name, durationSeconds: 0});
        since = now;
      }
      last = now;
      // Bound memory and stay below both JSON and viewer text budgets.
      return list.length >= 3000 ? 'limit' : 'active';
    }

    function save() {
      File.ensureDir(dir);
      attempts++;
      const suffix = attempts > 1 ? '-' + attempts : '';
      const file = File.join(dir, 'TimeReview-' + date + '-' + started.getTime() + suffix + '.json');
      const json = JSON.stringify({code: 0, data: {list}});
      File.writeNew(file, json + '\n');
      return {file, json};
    }

    return {controller, sample, save, get count() { return list.length; }};
  }
  return {interval, validTarget, create};
})();
