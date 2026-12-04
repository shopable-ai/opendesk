'use strict';

let windowSequence = 0;
const positions = ['左上', '右上', '左下', '右下'];
const windowWidth = 720;
// The native anchor uses the outer frame, including the macOS title bar.
const titleBarHeight = 32;

const styles = `
  :root{color-scheme:dark;background:#292b30;color:#f4f4f5;font:14px -apple-system,system-ui,sans-serif;--line:#41444c}
  *{box-sizing:border-box}
  body{margin:0}
  main{height:100vh;display:flex;flex-direction:column;padding:19px}
  header,footer{flex:none}
  header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px;padding-bottom:12px;border-bottom:1px solid var(--line)}
  .title{font-size:17px;font-weight:650}
  button,input,select{font:inherit;color:inherit}
  button{min-height:36px;padding:8px 12px;border:0;border-radius:7px;background:#3b3d43;cursor:default}
  button:hover:not(:disabled){background:#484b53}
  button:focus-visible{outline:2px solid #9ce4cf;outline-offset:2px}
  #dismiss{min-width:36px;background:transparent;font-size:20px;line-height:1;padding:5px 10px}
  #dismiss:hover{background:#36383e}
  .body{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain}
  .field{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:55px;padding:6px 0;border-bottom:1px solid var(--line);font-size:13px}
  .enable-field{min-height:47px}
  .range-field{min-height:59px;gap:12px}
  .field>span:first-child{min-width:0;overflow-wrap:anywhere}
  input[type=text],select{min-height:34px;min-width:0;max-width:64%;padding:4px 8px;background:#202226;border:1px solid #656974;border-radius:7px}
  input[type=text]{width:49%}
  select{appearance:none;padding-inline:12px 25px;background-image:linear-gradient(45deg,transparent 50%,#bdc1c9 50%),linear-gradient(135deg,#bdc1c9 50%,transparent 50%);background-position:right 12px center,right 7px center;background-size:5px 5px;background-repeat:no-repeat}
  input[type=checkbox],input[type=range]{accent-color:#83d7c4}
  input[type=checkbox]{width:17px;height:17px}
  .field input[type=range]{min-width:0;width:56%;margin:0}
  .range-value{min-width:3ch;text-align:right;font-variant-numeric:tabular-nums;color:#bdc1c9}
  button:disabled,input:disabled,select:disabled{opacity:.55;cursor:default}
  .split,.wide-split{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;align-items:start}
  .wide-split{grid-template-columns:minmax(210px,2fr) minmax(0,3fr);gap:20px}
  .preview{position:relative;display:grid;place-items:center;aspect-ratio:16/9;min-height:120px;border:1px solid #4c5969;border-radius:7px;background:linear-gradient(135deg,#243a4c,#182534 65%,#34374a)}
  .preview-tag{position:absolute;top:5px;left:50%;transform:translateX(-50%);border-radius:4px;background:#141820db;color:#d5dee9;font-size:11px;padding:3px 6px}
  .preview-label,.capability{color:#bdc1c9;font-size:12px;line-height:1.5}
  .capability{margin:8px 0 0}
  .inline{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .inline{gap:6px}
  .file-picker{display:flex;align-items:center;flex-wrap:wrap;gap:4px;flex:0 1 64%;color:#bdc1c9;font-size:11px}
  .file-picker button{min-height:24px;padding:4px 8px}
  .inline button,.outline{background:#363a41;border:1px solid #51555f}
  footer{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:16px;padding:12px 0 4px;border-top:1px solid var(--line)}
  footer button{min-width:72px}
  .primary{background:#b92738;color:#fff;font-weight:650}
  @media(max-width:640px){.wide-split{grid-template-columns:minmax(0,1fr);gap:12px}}
  @media(max-width:600px){main{padding:12px}.split{grid-template-columns:minmax(0,1fr)}}
  @media(max-height:450px){header{margin-bottom:6px;padding-bottom:6px}footer{margin-top:6px;padding-top:6px}}
`;

function field(label, control, layout = '') {
  return '<label class="field' + layout + '"><span>' + label + '</span>' + control + '</label>';
}

function disabledSelect(id, label, options, selected = options[0]) {
  const choices = options.map(option =>
    '<option' + (option === selected ? ' selected' : '') + '>' + option + '</option>').join('');
  return '<select id="' + id + '" aria-label="' + label + '" disabled>' + choices + '</select>';
}

function selectField(id, label, options, selected) {
  return field(label, disabledSelect(id, label, options, selected));
}

function range(id, label, value, min, max, unit = '') {
  return field(label, '<input id="' + id + '" type="range" min="' + min + '" max="' + max +
    '" value="' + value + '" aria-label="' + label + '" aria-valuetext="' + value + unit + '" disabled>' +
    '<span class="range-value" aria-hidden="true">' + value + unit + '</span>', ' range-field');
}

function preview() {
  return '<div class="preview"><span class="preview-tag">预览</span><span class="preview-label">预览不可用</span></div>';
}

function status(message) {
  return '<p id="capability" class="capability" role="status">' + message + '</p>';
}

const panels = {
  spotlight: {
    title: '聚光灯', contentHeight: 468,
    body: () => '<div class="wide-split"><section aria-label="光斑设置">' +
      selectField('spotMode', '定位', ['跟随鼠标', '固定区域']) +
      range('spotRadius', '光斑半径', 23, 8, 45, '%') + range('spotOpacity', '遮罩浓度', 65, 10, 90, '%') +
      '</section><section aria-label="聚光灯预览">' + preview() +
      status('当前宿主不支持聚光灯覆盖层。') + '</section></div>',
  },
  watermark: {
    title: '添加水印', contentHeight: 580,
    body: () => '<div class="split"><div>' +
      selectField('waterKind', '类型', ['文字', '图片']) +
      field('文字', '<input id="waterText" type="text" value="OpenDesk" maxlength="50" disabled>') +
      '<div class="field"><span>图片（本地预览）</span><div class="file-picker">' +
      '<button type="button" id="waterFile" aria-label="选择水印图片" disabled>选择文件</button>' +
      '<span>未选择任何文件</span></div></div>' +
      selectField('waterPos', '位置', positions, '右下') + range('waterSize', '大小', 24, 12, 48) +
      range('waterAlpha', '透明度 %', 70, 10, 100) +
      '</div><section aria-label="水印预览">' + preview() + '</section></div>' +
      status('当前录制引擎不支持水印合成。'),
  },
  keys: {
    title: '按键显示', contentHeight: 458,
    body: () => '<div class="split"><div>' +
      selectField('keyPos', '位置', positions, '左下') + range('keySize', '字号', 18, 12, 30) +
      selectField('keyStyle', '样式', ['深色', '浅色']) +
      '<div class="inline"><button type="button" id="exampleMac" disabled>⌘ + S</button>' +
      '<button type="button" id="exampleControl" disabled>Ctrl + Z</button></div>' +
      status('当前宿主不支持在录制中显示按键。') +
      '</div><section aria-label="按键显示预览">' + preview() + '</section></div>',
  },
};

async function createFittedWindow(tool, panel, html) {
  const height = panel.contentHeight + titleBarHeight;
  const frameSizes = [[windowWidth, height], [660, Math.min(height, 540)], [480, 420], [360, 340]];
  for (const [index, [width, frameHeight]] of frameSizes.entries()) {
    try {
      return await ui.createWindow({
        id: 'recorderTool-' + tool + '-' + ++windowSequence,
        title: panel.title, kind: 'normal', theme: 'dark', keyEvents: true,
        position: {mode: 'anchor', size: {width, height: frameHeight},
          horizontal: 'center', vertical: 'center', display: 'active'},
        content: {html, css: styles},
      });
    } catch (error) {
      // The host rejects frames that do not fit the active work area.
      if (index === frameSizes.length - 1 || error?.code !== 'INVALID_SPEC' ||
          !String(error.message).includes('do not fit the selected display work area')) throw error;
    }
  }
}

// Tool keys match the recorder console. The caller can restore its opener in onClose.
async function openNativeToolPanel({tool, onClose}) {
  if (!Object.prototype.hasOwnProperty.call(panels, tool)) throw new RangeError('Unknown recorder tool: ' + tool);
  const panel = panels[tool];
  const html = '<main aria-labelledby="title" aria-describedby="capability"><header>' +
    '<span id="title" class="title" role="heading" aria-level="2">' + panel.title + '</span>' +
    '<button type="button" id="dismiss" aria-label="关闭弹窗">×</button></header><div class="body">' +
    field(panel.enableLabel || '启用', '<input type="checkbox" id="enabled" disabled>', ' enable-field') + panel.body() +
    '</div><footer><button type="button" id="cancel">取消</button>' +
    '<button type="button" id="apply" class="primary" disabled>应用</button></footer></main>';
  const window = await createFittedWindow(tool, panel, html);
  let closing;
  const close = () => {
    if (!closing) closing = window.close().catch(error => { closing = null; throw error; });
    return closing;
  };
  let offClose;
  try {
    window.control('dismiss').on('click', close);
    window.control('cancel').on('click', close);
    window.on('key', ({fields}) => { if (fields?.key === 'Escape' && !fields.repeat) return close(); });
    offClose = window.on('close', () => {
      offClose();
      return onClose?.(window);
    });
    await window.show();
  } catch (error) {
    offClose?.();
    await window.close().catch(() => {});
    throw error;
  }
  return window;
}

module.exports = {openNativeToolPanel};
