'use strict';

let sequence = 0;
const authorizationReasons = {
  'not-determined': '启用后请授权摄像头。',
  denied: '摄像头权限已拒绝。请前往系统设置 → 隐私与安全性 → 摄像头，授权后重新检测。',
  restricted: 'macOS 限制了摄像头权限。',
};

async function createWindow() {
  const id = 'recorderCamera-' + ++sequence;
  for (const [width, height] of [[660, 390], [580, 390], [360, 340]]) {
    try {
      return await ui.createTrustedWindow({id, title: '摄像头', kind: 'normal',
        position: {mode: 'anchor', size: {width, height}, horizontal: 'center', vertical: 'center', display: 'active'},
        content: {file: 'native-camera.html', sha256: '7ebadb663da369863cbe514def29277cb4e5fefa84652aa8e8adc84fc99ca07f'}});
    } catch (error) {
      if (width === 360 || error?.code !== 'INVALID_SPEC' ||
          !String(error.message).includes('do not fit the selected display work area')) throw error;
    }
  }
}

async function openCameraPanel({settings, supported, board, cameraPiPStatus, onOpen, onApply, onClose}) {
  const window = await createWindow();
  const abort = new AbortController();
  let closed = false;
  let busy = false;
  let status = {authorization: '', devices: []};
  let reason = '';
  const publish = (extra = {}) => window.postMessage({type: 'state', ...status, reason, unsupported: !supported, ...extra});

  async function readStatus(requestAccess) {
    if (!supported) {
      reason = '摄像头画中画仅在 macOS OpenScreen MP4 录制中可用。';
      return;
    }
    try {
      status = await cameraPiPStatus({requestAccess, signal: abort.signal});
      reason = !status.devices.length ? '未检测到可用摄像头。' : authorizationReasons[status.authorization] ||
        (!status.cameraShapes?.length ? '当前录屏组件不支持镜头形状设置。请更新录屏组件。' : '');
    } catch (_) {
      status = {authorization: '', devices: []};
      reason = requestAccess ? '无法完成摄像头授权。请重新检测权限。' : '无法检测摄像头，请检查 OpenScreen Helper。';
    }
  }

  async function handle(action, value) {
    if (closed) return;
    if (action === 'close') { await window.close(); return; }
    if (busy || !['refresh', 'request', 'apply'].includes(action)) return;
    busy = true;
    try {
      if (action === 'request' || action === 'refresh') {
        await readStatus(action === 'request' && status.authorization === 'not-determined' && status.devices.length > 0);
      } else {
        if (typeof value?.enabled !== 'boolean') throw new Error('CAMERA_PIP_INVALID');
        if (value.enabled) {
          await readStatus(false);
          if (closed) return;
          if (reason) return;
          if (!status.devices.some(device => device.id === value.deviceId)) {
            reason = '已选摄像头不可用，请更换设备。';
            return;
          }
          if (!status.cameraShapes.includes(value.shape)) {
            reason = '当前录屏组件不支持所选镜头形状。';
            return;
          }
        }
        const applied = onApply({enabled: value.enabled, deviceId: value.deviceId, position: value.position,
          shape: value.shape, widthPercent: value.widthPercent});
        if (!applied) throw new Error('CAMERA_PIP_NOT_APPLIED');
        await window.close();
        return;
      }
    } catch (_) {
      reason = '无法应用，设置未更改。';
    } finally {
      busy = false;
      if (!closed) await publish().catch(() => {});
    }
  }

  window.on('message', ({value}) => {
    if (value) return handle(value.action, value.value);
  });
  window.on('close', () => {
    closed = true;
    abort.abort();
    return onClose(window);
  });
  try {
    if (onOpen?.(window) === false) { await window.close(); return null; }
    busy = true;
    await window.show();
    await readStatus(false);
    if (!closed) await publish({settings, board});
    busy = false;
    return closed ? null : window;
  } catch (error) {
    if (!closed) await window.close().catch(() => {});
    throw error;
  }
}

module.exports = {openCameraPanel};
