import { requireMessages } from '../../../../examples/esp32-usb-hid/wechat/conversation.mjs';
import { captureHistoryPage, compareHistoryPages } from '../../../../examples/esp32-usb-hid/wechat/messages.mjs';
import { contains, profile, rects, requireState, sameWindow } from '../../../../examples/esp32-usb-hid/wechat/window.mjs';

export function main({ Execution, File, ImageColor, console } = globalThis) {
  const source = Execution.env.OPENDESK_WECHAT_REPLAY_DIR;
  const output = Execution.env.OPENDESK_WECHAT_EVIDENCE;
  requireState(source && output && File.isDir(source) && File.isDir(output), 'Expected replay and private output directories');
  const load = label => JSON.parse(File.read(File.join(source, label + '.json')));
  const binding = load('group-binding');
  // This recorded pair had a verified full-width plus variant in the title. Keep
  // the alias in the read-only replay and preserve the original titles in the report.
  const reconcileTitle = text => text.replaceAll('＋', '+');
  const frames = ['history-bound-1', 'history-after-1'].map(label => {
    const frame = requireMessages(load(label));
    requireState(sameWindow(frame.target, binding.window) && frame.titles.length === 1 &&
      reconcileTitle(frame.titles[0]) === reconcileTitle(binding.title), 'Saved conversation identity changed');
    const png = File.join(source, label + '.png');
    const [width, height] = ImageColor.getSize(png);
    requireState(width === profile.width * profile.scale && height === profile.height * profile.scale,
      'Saved screenshot scale changed');
    return { ...frame, png };
  });
  const action = load('scroll-group-hid-1');
  const ack = action.receipt.stdout.match(/OUTCOME sequence=(\d+) attempted=1 status=acknowledged_idle rc=0/);
  const target = frames[0].target;
  requireState(action.action === 'scroll' && action.args.join(',') === '0,-4' &&
    action.rect.join(',') === rects.history.join(',') &&
    contains(rects.history, action.pointer.x - target.x, action.pointer.y - target.y) && ack,
    'Saved HID action, target or acknowledgement is unconfirmed');

  const color = (frame, x, y) => ImageColor.pixel(frame.png, x * profile.scale, y * profile.scale);
  const pages = frames.map(frame => captureHistoryPage(frame, color, binding.title));
  const clip = page => ImageColor.clip(ImageColor.loadBase64(page.evidence), page.viewport.bounds);
  const diff = ImageColor.diff(clip(pages[1]), clip(pages[0]), { pixelThreshold: 8 });
  requireState(!diff.matched, 'Saved viewport did not change');
  const result = compareHistoryPages(...pages);
  const summary = { stopReason: result.state, motion: result.motion, diffPixels: diff.diffPixels,
    countByPage: pages.map(({items}) => items.length), outputItemCount: result.items.length };
  const report = { ...summary, sequence: Number(ack[1]), titles: frames.map(({titles}) => titles[0]), pages, items: result.items };
  File.write(File.join(output, 'history-replay.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(summary));
  requireState(result.motion.state === 'moved' && result.state === 'overlap-unconfirmed' && result.items === pages[0].items,
    'Recorded WeChat scroll must show progress and preserve separate pages');
}
