// Run on Windows with an enumerable, stable desktop (including SSH session 0):
// ./dist/opendesk.exe -script tests/runtime-api/windows-displays.js -console-mode script
// This live inventory check requires native metadata. The documented synthetic
// fallback remains valid when the platform cannot enumerate any monitors.
(() => {
  function check(condition, message, value) {
    if (!condition) throw new Error(message + ' ' + JSON.stringify(value));
  }

  const capabilities = Screen.getDisplayCapabilities();
  check(capabilities.platform === 'windows' && capabilities.inventory.supported,
    'Expected Windows display inventory', capabilities);
  const displays = Screen.getDisplays();
  check(Array.isArray(displays) && displays.length > 0, 'Empty display list', displays);
  const ids = new Set();
  const fields = ['index', 'id', 'hardwareId', 'isPrimary', 'x', 'y', 'width', 'height',
    'pixelWidth', 'pixelHeight', 'scale'];
  function sameDisplay(actual, expected) {
    check(actual && fields.every(key => actual[key] === expected[key]),
      'Display lookup disagrees with inventory', { actual, expected });
  }

  displays.forEach((display, i) => {
    check(display.index === i + 1 && typeof display.id === 'string' && display.id && !ids.has(display.id),
      'Invalid display index or duplicate identity', display);
    ids.add(display.id);
    check(display.id !== 'primary' && typeof display.hardwareId === 'string' && display.hardwareId &&
      display.hardwareId !== 'unknown:primary', 'Missing native display identity', display);
    check(typeof display.isPrimary === 'boolean' && Number.isInteger(display.x) && Number.isInteger(display.y) &&
      ['width', 'height', 'pixelWidth', 'pixelHeight'].every(key => Number.isInteger(display[key]) && display[key] > 0),
      'Invalid logical or pixel bounds', display);
    check(Number.isFinite(display.scale) && display.scale > 0 &&
      Math.abs(display.scale * display.width - display.pixelWidth) <= 1,
      'Scale disagrees with pixel width', display);
    sameDisplay(Screen.getDisplay(i + 1), display);
  });
  for (const index of [-1, 0, displays.length + 1]) {
    check(Screen.getDisplay(index) === null, 'Invalid index should return null', index);
  }
  const primary = displays.filter(d => d.isPrimary);
  check(primary.length === 1, 'Expected one primary display', displays);
  sameDisplay(Screen.getPrimaryDisplay(), primary[0]);
  check(Screen.getWidth() === primary[0].width && Screen.getHeight() === primary[0].height,
    'Primary size disagrees with inventory', primary[0]);
  const x = Math.min(...displays.map(d => d.x));
  const y = Math.min(...displays.map(d => d.y));
  const width = Math.max(...displays.map(d => d.x + d.width)) - x;
  const height = Math.max(...displays.map(d => d.y + d.height)) - y;
  const bounds = Screen.getVirtualBounds();
  check(bounds.x === x && bounds.y === y && bounds.width === width && bounds.height === height,
    'Virtual bounds disagree with inventory', { displays, bounds });
  // A process-wide Go callback allocation per refresh eventually crashes the Runtime.
  for (let i = 0; i < 2100; i++) {
    sameDisplay(Screen.getDisplays()[0], displays[0]);
  }
  console.log('WINDOWS_DISPLAYS_PASS ' + JSON.stringify({ displays, bounds, refreshes: 2100 }));
})();
