// The harness queries the fixture's EDIT through a per-monitor-aware Win32 thread.
const title = System.getEnv('OPENDESK_WINDOW_FIXTURE_TITLE');
const pid = Number(System.getEnv('OPENDESK_WINDOW_FIXTURE_PID'));
const expected = System.getEnv('OPENDESK_WINDOW_EDIT_PHYSICAL').split(',').map(Number);
const within = await window.get({ pid, title });
if (!title.startsWith('OpenDesk-Window-Fixture-') || within.pid !== pid || within.title !== title) {
  throw new Error('Expected the owned Window Manager fixture');
}
const ref = await Accessibility.find({ role: 'textField' }, { within });
try {
  const { properties } = await Accessibility.read(ref, { properties: ['nativeBounds'] });
  const bounds = properties.nativeBounds;
  const actual = [bounds.X, bounds.Y, bounds.Width, bounds.Height];
  console.log('UIA_PHYSICAL', JSON.stringify({ expected, actual }));
  if (bounds.CoordinateSpace !== 'windowsPhysicalScreen' || expected.length !== 4 ||
      actual.some((value, i) => !Number.isFinite(value) || value !== expected[i])) {
    throw new Error('UIA nativeBounds disagree with physical GetWindowRect');
  }
} finally {
  await Accessibility.release(ref);
}
console.log('WINDOW_UIA_PHYSICAL_PASS');
