export const profile = { width: 880, height: 640, scale: 2 };
export const rects = {
  search: [73, 15, 251, 41], title: [312, 13, 585, 41],
  results: [76, 44, 390, 420], history: [307, 53, 866, 490],
  editor: [312, 500, 866, 583], send: [808, 592, 856, 620],
};

export function requireState(condition, reason) {
  if (!condition) throw new Error(reason);
}

export function sameWindow(a, b) {
  return a?.id && a.id === b?.id && a.pid === b.pid && a.handle === b.handle &&
    a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

export function contains(rect, x, y) {
  return x > rect[0] && x < rect[2] && y > rect[1] && y < rect[3];
}

export function center(box) {
  return [(box.x + box.width / 2) / profile.scale, (box.y + box.height / 2) / profile.scale];
}

export function linesIn(frame, rect) {
  return frame.lines.filter((line) => contains(rect, ...center(line.bbox)));
}

export function found(frame, rect, text) {
  return linesIn(frame, rect).filter((line) => line.text === text && line.confidence >= 0.8);
}

export function green(hex) {
  const channels = hex.slice(1).match(/../g).map((v) => parseInt(v, 16));
  const [r, g, b] = channels;
  return g - r > 30 && g - b > 30;
}

export function createObserver({window, page, ImageColor, Vision}, {evidence, save}) {
  async function detectWindow() {
    const candidates = window.list({ app: { bundleId: 'com.tencent.xinWeChat' } });
    const mains = candidates.filter((win) => win.title === '微信' && win.handle > 0 && win.width === profile.width && win.height === profile.height);
    requireState(mains.length === 1, 'Expected one matching WeChat main window');
    const target = mains[0];
    requireState(target.exeName === 'WeChat' && target.title === '微信' && target.width === profile.width &&
      target.height === profile.height && target.handle > 0, 'Window does not match the measured WeChat layout');
    const overlays = candidates.filter((win) => win !== target);
    requireState(overlays.length <= 1 && overlays.every((win) => win.pid === target.pid && win.title === 'WeChat' &&
      win.x - target.x === 48 && win.y - target.y === 35 && win.width === 368 && win.height > 0 && win.height <= 605),
      'Unexpected WeChat window or overlay');
    const active = await window.getActiveWindow();
    requireState(sameWindow(active, target), 'The measured WeChat window must be frontmost');
    return { ...target, searchOverlay: overlays[0]?.height || 0 };
  }

  function color(frame, x, y) {
    return ImageColor.pixel(frame.png, x * profile.scale, y * profile.scale);
  }

  async function detectPage(label) {
    const target = await detectWindow();
    const capture = target.searchOverlay ? { target: 'screen', clip: { x: target.x, y: target.y, width: target.width, height: target.height } }
      : { target: 'activeWindow' };
    const png = await page.screenshot({ ...capture, path: evidence(label, 'png'), returnType: 'path' });
    requireState(sameWindow(target, await detectWindow()), 'Window changed during observation');
    const [width, height] = ImageColor.getSize(png);
    requireState(width === profile.width * profile.scale && height === profile.height * profile.scale, 'Unexpected screenshot scale');
    const { lines, provider } = Vision.runOCR({ imagePath: png, provider: 'apple', lang: 'ch' });
    const frame = { target, png, lines, provider };
    frame.messagesSelected = green(color(frame, 28, 122));
    frame.searchPlaceholder = found(frame, rects.search, '搜索').length === 1;
    frame.titles = linesIn(frame, rects.title).map((line) => line.text);
    save(label, frame);
    return frame;
  }

  return {detectWindow, detectPage, color};
}
