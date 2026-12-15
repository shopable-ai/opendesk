import { contains, requireState, sameWindow } from './window.mjs';

export function createHid({window, mouse, File, Command, clipboard, sleep}, {hardware, ledger, stage}, {evidence, save}, {detectPage}) {
  let step = 0;

  async function act(target, rect, action, args = [], staged = null) {
    requireState(hardware && ledger, 'Missing guarded C2 helper or ledger');
    requireState(sameWindow(target, await window.getActiveWindow()), 'Window changed before HID command');
    const pointer = mouse.getPos();
    const cursor = File.read(ledger).trim();
    requireState(/^\d{10}$/.test(cursor), 'Unexpected C2 ledger format');
    requireState(!staged || staged.isCurrent(), 'Staged clipboard was replaced');
    const vars = {
      EXE: target.exePath, PID: target.pid, WINDOW: target.handle, WINDOW_X: target.x, WINDOW_Y: target.y,
      WINDOW_W: target.width, WINDOW_H: target.height, X: pointer.x, Y: pointer.y,
      COMPOSER_LEFT: target.x + rect[0], COMPOSER_TOP: target.y + rect[1],
      COMPOSER_RIGHT: target.x + rect[2], COMPOSER_BOTTOM: target.y + rect[3],
      C2_CURSOR: cursor, DEADLINE_UNIX_NS: String(Date.now() + 6500) + '000000',
    };
    const options = { env: Object.fromEntries(Object.entries(vars).map(([k, v]) => ['HID_TEST_' + k, String(v)])),
      timeout: 7500, emitOutput: false };
    const label = stage + '-hid-' + (++step);
    try {
      const receipt = await Command.run(hardware, [action, ...args.map(String)], options);
      save(label, { action, args, pointer, rect, receipt });
      requireState(/OUTCOME sequence=\d+ attempted=1 status=acknowledged_idle rc=0/.test(receipt.stdout),
        'C2 outcome unconfirmed. Stop and reconcile');
      return receipt;
    } catch (err) {
      if (!File.exists(evidence(label, 'json'))) {
        save(label, { action, args, pointer, rect, error: { code: err.code, stdout: err.stdout, stderr: err.stderr, message: String(err) } });
      }
      throw new Error('HID command stopped. See ' + evidence(label, 'json'));
    }
  }

  async function align(target, rect, point) {
    requireState(contains(rect, ...point), 'Point is outside the verified control');
    for (let i = 0; i < 22; i++) {
      const pointer = mouse.getPos();
      const x = pointer.x - target.x;
      const y = pointer.y - target.y;
      if (contains(rect, x, y) && Math.abs(point[0] - x) <= 9 && Math.abs(point[1] - y) <= 9) return;
      const delta = (value) => Math.sign(value) * Math.min(110, Math.max(value ? 2 : 0, Math.round(Math.abs(value) * 0.55)));
      await act(target, rect, 'move', [delta(point[0] - x), delta(point[1] - y)]);
      await sleep(85);
      const after = mouse.getPos();
      requireState(after.x !== pointer.x || after.y !== pointer.y, 'HID pointer did not move');
    }
    throw new Error('HID pointer did not reach the verified control');
  }

  async function click(frame, rect, point, confirm) {
    await align(frame.target, rect, point);
    const current = await detectPage(stage + '-click-bound');
    requireState(sameWindow(frame.target, current.target) && confirm(current), 'Control changed after pointer movement');
    await act(current.target, rect, 'focus-composer');
    await sleep(260);
  }

  async function paste(frame, rect, text) {
    requireState(typeof text === 'string' && text.trim() === text && text.length > 0 && !/[\r\n]/.test(text), 'Expected non-empty, single-line text');
    requireState(typeof clipboard.stageText === 'function', 'Temporary clipboard unavailable');
    const staged = clipboard.stageText(text);
    try {
      requireState(clipboard.paste() === text, 'Temporary clipboard read-back did not match');
      await act(frame.target, rect, 'paste', [], staged);
      await sleep(450);
    } finally {
      const restored = staged.restore();
      save(stage + '-clipboard', { restored });
      requireState(restored, 'Temporary clipboard changed during paste');
    }
  }

  return {act, align, click, paste};
}
