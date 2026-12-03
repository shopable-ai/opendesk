'use strict';

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_EDGE = 4096;
const CHUNK = 32768;
const POSITIONS = ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'];
const MIME = {png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp'};
const PICKER = '/usr/bin/osascript';
const INSPECTOR = '/usr/bin/sips';
const CHOOSE = [
  'try',
  'set picked to choose file with prompt "选择水印图片" of type {"public.png", "public.jpeg", "org.webmproject.webp"}',
  'return POSIX path of picked',
  'on error number -128',
  'return ""',
  'end try',
].join('\n');
const DEFAULTS = Object.freeze({enabled: false, kind: 'text', position: 'bottomRight', size: 24, opacity: 70, text: 'OpenDesk'});

function settings(value, requireText = true) {
  const {enabled, kind, position, size, opacity, text} = value || {};
  if (typeof enabled !== 'boolean' || !['text', 'image'].includes(kind) || !POSITIONS.includes(position) ||
      !Number.isInteger(size) || size < 12 || size > 48 || !Number.isInteger(opacity) || opacity < 10 || opacity > 100 ||
      typeof text !== 'string' || text.length > 50 || /[\u0000\n\r\v\f\u0085\u2028\u2029]/.test(text)) {
    throw new Error('水印设置无效。');
  }
  if (requireText && enabled && kind === 'text' && !text.trim()) throw new Error('请输入水印文字。');
  return {enabled, kind, position, size, opacity, text};
}

function base64(bytes) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const chunks = [];
  let chunk = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
    chunk += chars[a >> 2] + chars[((a & 3) << 4) | (b >> 4)] +
      (b === undefined ? '=' : chars[((b & 15) << 2) | (c >> 6)]) + (c === undefined ? '=' : chars[c & 63]);
    if (chunk.length === CHUNK) { chunks.push(chunk); chunk = ''; }
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

function formatOf(bytes) {
  if ([137,80,78,71,13,10,26,10].every((b, i) => bytes[i] === b)) return 'png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg';
  if ([82,73,70,70].every((b, i) => bytes[i] === b && bytes[i + 8] === [87,69,66,80][i])) return 'webp';
  return '';
}

function createWatermarkController({store, fs, command}) {
  const caps = command.getCapabilities();
  const canCommand = caps.enabled && caps.supported;
  const canStage = ['writeNew', 'writeBytes', 'remove'].every(key => typeof fs[key] === 'function');
  const canPick = canStage && canCommand && typeof fs.open === 'function' &&
    [PICKER, INSPECTOR].every(path => fs.stat(path)?.type === 'file');
  let current = {...DEFAULTS};
  let image;

  function disabledReason(c) {
    if (c?.engine !== 'openscreen') return '水印适用于 OpenScreen MP4。MOV 录制不会添加水印。';
    if (!c?.recording?.supported || c.recording.watermark !== true) return '当前 OpenScreen 组件不支持水印合成。';
    if (!store.available) return '当前宿主无法保存水印设置。';
    return '';
  }

  async function pick(signal) {
    if (!canPick) throw new Error('当前宿主无法选择或暂存水印图片。');
    const opts = {timeout: 0, emitOutput: false, maxOutputBytes: 16384, signal};
    const chosen = await command.run(PICKER, ['-e', CHOOSE], opts);
    const path = chosen.stdout.replace(/\r?\n$/, '');
    if (!path || signal.aborted) return null;
    const invalid = () => new Error('请选择不超过 2 MiB、每边不超过 4096 像素的 PNG、JPEG 或 WebP 图片。');
    if (!path.startsWith('/') || /[\u0000\r\n]/.test(path)) throw invalid();
    const entry = fs.stat(path);
    if (entry?.type !== 'file' || !Number.isInteger(entry.size) || entry.size < 1 || entry.size > MAX_BYTES) throw invalid();
    const inspected = await command.run(INSPECTOR, ['-g', 'format', '-g', 'pixelWidth', '-g', 'pixelHeight', path], {...opts, timeout: 5000});
    const [, format] = inspected.stdout.match(/^\s+format: (png|jpeg|webp)$/m) || [];
    const width = Number(inspected.stdout.match(/^\s+pixelWidth: (\d+)$/m)?.[1]);
    const height = Number(inspected.stdout.match(/^\s+pixelHeight: (\d+)$/m)?.[1]);
    if (!format || ![width, height].every(edge => Number.isInteger(edge) && edge >= 1 && edge <= MAX_EDGE)) throw invalid();
    if (signal.aborted) return null;
    const file = fs.open(path, 'r');
    let bytes;
    try { bytes = new Uint8Array(file.readBytes(MAX_BYTES)); } finally { file.close(); }
    if (bytes.byteLength !== entry.size || formatOf(bytes) !== format) throw invalid();
    return {name: path.split('/').pop(), bytes, mime: MIME[format], width, height};
  }

  function request(c) {
    if (!current.enabled || c.engine !== 'openscreen') return undefined;
    if (disabledReason(c)) throw Object.assign(new Error(disabledReason(c)), {code: 'RECORDING_WATERMARK_UNAVAILABLE'});
    const {kind, position, size, opacity, text} = current;
    if (kind === 'text') return {kind, position, size, opacity, text};
    if (!canStage || !image) throw Object.assign(new Error('请在水印设置中重新选择图片，或关闭图片水印。'), {code: 'RECORDING_WATERMARK_INPUT'});
    return {kind, position, size, opacity, bytes: image.bytes};
  }

  return {
    async load() { current = settings(await store.load(DEFAULTS)); },
    request,
    async open({capabilities, board, onClose}) {
      return openWatermarkPanel({initial: current, image, board, onClose, pick,
        pickerReason: canPick ? '' : '当前宿主无法选择或暂存水印图片。',
        unavailable: disabledReason(capabilities),
        async apply(draft, selected) {
          const next = settings(draft);
          if (next.enabled && disabledReason(capabilities)) throw new Error(disabledReason(capabilities));
          if (next.enabled && next.kind === 'image' && (!canStage || !selected)) throw new Error('请选择水印图片。');
          await store.save(next);
          current = next;
          image = next.kind === 'image' ? selected : undefined;
        },
      });
    },
  };
}

function previewBoard(target, displays, maxHeight, sourceWindow) {
  if (!target) return {type: '', width: 0, height: 0};
  let display = displays.find(item => item.id === target.displayId);
  if (target.type === 'window' && sourceWindow) {
    const x = sourceWindow.x + sourceWindow.width / 2;
    const y = sourceWindow.y + sourceWindow.height / 2;
    display = displays.find(item => x >= item.x && x < item.x + item.width && y >= item.y && y < item.y + item.height);
  }
  const scale = display?.scale;
  const measured = target.type === 'window' ? sourceWindow : target;
  const width = target.type === 'display' ? display?.pixelWidth : measured?.width * scale;
  const height = target.type === 'display' ? display?.pixelHeight : measured?.height * scale;
  if (![width, height].every(edge => Number.isFinite(edge) && edge > 0)) return {type: target.type, width: 0, height: 0};
  const even = n => Math.max(2, Math.floor(Math.round(n) / 2) * 2);
  const fit = Math.min(1, even(maxHeight * 16 / 9) / width, even(maxHeight) / height);
  return {type: target.type, width: even(width * fit), height: even(height * fit)};
}

let windowSequence = 0;
async function openWatermarkPanel({initial, image, board, onClose, pick, pickerReason, unavailable, apply, host = ui}) {
  const sequence = ++windowSequence;
  let window;
  for (const [width, height] of [[700, 545], [580, 490], [480, 420], [360, 340]]) {
    try {
      window = await host.createTrustedWindow({id: 'recorderTool-watermark-' + sequence, title: '添加水印', kind: 'normal',
        position: {mode: 'anchor', size: {width, height}, horizontal: 'center', vertical: 'center', display: 'active'},
        content: {file: 'native-watermark.html', sha256: '83dbc22cf12880b91f7bea289132c0332f9167835917e137a2b7ff777903155e'}});
      break;
    } catch (error) {
      if (width === 360 || error?.code !== 'INVALID_SPEC' ||
          !String(error.message).includes('do not fit the selected display work area')) throw error;
    }
  }
  let draftImage = image;
  let pending = null, closing = false, saving = false, initialized = false;
  const post = (type, fields = {}) => window.postMessage({type, ...fields});
  async function preview(asset) {
    if (!asset) return;
    await post('image-start', {name: asset.name, mime: asset.mime, width: asset.width, height: asset.height});
    for (const chunk of base64(asset.bytes)) {
      if (closing) return;
      await post('image-chunk', {chunk});
    }
    if (!closing) await post('image-end');
  }
  const close = async () => {
    closing = true;
    pending?.abort();
    try { await window.close(); } catch (error) { closing = false; throw error; }
  };
  const off = window.on('message', async ({value}) => {
    if (closing || !value) return;
    try {
      switch (value.type) {
        case 'ready':
          if (initialized) return;
          initialized = true;
          await post('init', {initial, board, pickerReason, unavailable, hasImage: !!draftImage});
          await preview(draftImage);
          return;
        case 'cancel':
          if (!saving) await close();
          return;
        case 'pick': {
          if (!initialized || unavailable || pickerReason || pending || saving) return;
          pending = new AbortController();
          try {
            const picked = await pick(pending.signal);
            if (picked && !closing) { await preview(picked); if (!closing) draftImage = picked; }
          } finally { pending = null; if (!closing) await post('pick-finished'); }
          return;
        }
        case 'apply':
          if (!initialized || saving || pending) return;
          saving = true;
          try { await apply(value.draft, draftImage); if (!closing) await close(); }
          finally { saving = false; }
      }
    } catch (error) {
      if (!closing && error?.code !== 'CANCELED') {
        const message = value.type === 'pick' && error?.code ? '无法打开或读取水印图片，请重试。' : String(error?.message || error);
        await post('error', {message: message.slice(0, 240)}).catch(() => {});
      }
    }
  });
  window.on('close', () => {
    closing = true;
    pending?.abort();
    draftImage = undefined;
    off();
    return onClose?.(window);
  });
  try { await window.show(); await post('query'); }
  catch (error) { await close().catch(() => {}); throw error; }
  return window;
}

module.exports = {createWatermarkController, previewBoard, openWatermarkPanel};
