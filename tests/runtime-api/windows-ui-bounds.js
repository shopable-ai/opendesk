// Windows, -ui. Compare the native host with the Runtime's Win32 window API.
const panel = new FloatingWindow({ orientation: 'vertical', position: { mode: 'absolute', x: 300, y: 180 } });
panel.addButton('sample', '验收按钮', { text: '审阅' });
async function checkFrame(state) {
  const match = window.list({ pid: state.hostPid }).find(row => Number(row.handle) === state.nativeWindowId);
  console.log('WIN_FRAME', JSON.stringify({ bounds: state.bounds, observed: match, hwnd: state.nativeWindowId }));
  for (const key of ['x', 'y', 'width', 'height']) {
    if (!match || Math.abs(match[key] - state.bounds[key]) > 1) throw new Error('Win32 mismatch ' + key);
  }
}
try {
  const state = await panel.show();
  const button = await panel.getButtonState('sample');
  console.log('WIN_BUTTON', JSON.stringify(button));
  await checkFrame(state);
  if (button.screenBounds.width !== 40 || button.screenBounds.height !== 40) throw new Error('Expected 40 logical units');
} finally { await panel.close(); }
const w = await ui.createWindow({ id: 'winDpi', title: 'OpenDesk 测试窗口', bounds: { x: 120, y: 120, width: 460, height: 320 },
  content: { html: '<button id="ok">确认</button>' } });
try {
  await checkFrame(await w.show());
  const resized = await w.setBounds({ x: 100, y: 100, width: 480, height: 300 });
  await checkFrame(resized);
  await w.hide();
  await checkFrame(await w.show());
} finally { await w.close(); }
console.log('WINDOWS_UI_BOUNDS_PASS');
