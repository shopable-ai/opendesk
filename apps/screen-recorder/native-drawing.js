'use strict';

const colors = ['#ff626b', '#ffd166', '#66e5aa', '#78b7ff', '#ffffff'];

function validateDrawing(input) {
  if (!input || typeof input.enabled !== 'boolean' || !Array.isArray(input.marks) || input.marks.length > 24) {
    throw new Error('INVALID_DRAWING');
  }
  const marks = input.marks.map(mark => {
    if (!mark || !['pen', 'arrow', 'rectangle', 'text'].includes(mark.kind) ||
        !colors.includes(mark.color) || ![2, 4, 8].includes(mark.width) ||
        !Array.isArray(mark.points) || mark.points.length < 1 || mark.points.length > 48 ||
        (mark.kind === 'text' && mark.points.length !== 1) ||
        (['arrow', 'rectangle'].includes(mark.kind) && mark.points.length !== 2) ||
        (mark.kind === 'text' && (typeof mark.text !== 'string' || !mark.text.trim() || mark.text.length > 40 ||
          /[\x00-\x1f\x7f]/.test(mark.text)))) throw new Error('INVALID_DRAWING');
    const points = mark.points.map(point => {
      if (!Array.isArray(point) || point.length !== 2 ||
          !point.every(n => Number.isInteger(n) && n >= 0 && n <= 10000)) throw new Error('INVALID_DRAWING');
      return point.slice();
    });
    if (['arrow', 'rectangle'].includes(mark.kind) && points[0].every((n, axis) => n === points[1][axis])) {
      throw new Error('INVALID_DRAWING');
    }
    return {kind: mark.kind, color: mark.color, width: mark.width, points,
      ...(mark.kind === 'text' ? {text: mark.text.trim()} : {})};
  });
  return {enabled: input.enabled, marks};
}

let sequence = 0;
async function openNativeDrawing({committed, reason, aspect, apply, onClose, uiApi = ui}) {
  let window;
  for (const [width, height] of [[720, 580], [580, 500], [440, 390], [360, 340]]) {
    try {
      window = await uiApi.createTrustedWindow({id: 'recorderDrawing-' + ++sequence, title: '屏幕涂鸦', kind: 'normal',
        position: {mode: 'anchor', horizontal: 'center', vertical: 'center', display: 'active', size: {width, height}},
        content: {file: 'native-drawing.html', sha256: 'd9decd42a6404be0cb894a3577131a541f09a1f1a4f812e107193f0323616e85'}});
      break;
    } catch (error) {
      if (width === 360 || error?.code !== 'INVALID_SPEC' ||
          !String(error.message).includes('do not fit the selected display work area')) throw error;
    }
  }
  let closed = false;
  let closing = false;
  const initialize = () => window.postMessage({type: 'initialize',
    drawing: committed || {enabled: false, marks: []}, reason: reason || '', aspect: aspect ?? null});
  window.on('close', () => {
    closed = true;
    return onClose?.(window);
  });
  window.on('message', async ({value}) => {
    if (closed || closing) return;
    if (value?.type === 'ready') return initialize();
    if (!['cancel', 'apply'].includes(value?.type)) return;
    let drawing;
    if (value.type === 'apply' && !reason) {
      try { drawing = validateDrawing(value.drawing); }
      catch { return window.postMessage({type: 'error', text: '无法应用：请检查标记内容。'}); }
    } else if (value.type !== 'cancel') return;
    closing = true;
    try { await window.close(); }
    catch {
      closing = false;
      if (!closed) await window.postMessage({type: 'error', text: '窗口未关闭，请重试。'});
      return;
    }
    closed = true;
    if (drawing) apply(drawing);
  });
  try {
    await window.show();
    await initialize();
  } catch (error) {
    await window.close().catch(() => {});
    throw error;
  }
  return closed ? null : window;
}

module.exports = {openNativeDrawing, validateDrawing};
