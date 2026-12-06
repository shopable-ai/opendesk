'use strict';

async function VoiceReceiverCatalogLifetime({executable, processId, command, quit}) {
  const linkedApp = '/Contents/Helpers/opendesk-linked-app';
  if (!executable.endsWith(linkedApp)) return () => {};

  // The official catalog directly starts the linked-app runtime in its bundle.
  // Once reparented, this runtime must never adopt another OpenDesk instance.
  const owner = executable.slice(0, -linkedApp.length) + '/Contents/MacOS/opendesk';
  const options = {timeout: 1500, emitOutput: false, maxOutputBytes: 4096};
  const ps = async (pid, column) => {
    const {stdout} = await command('/bin/ps', ['-p', String(pid), '-o', column + '='], options);
    return stdout.trim();
  };
  const parent = await ps(processId, 'ppid').catch(() => '');
  const matched = /^[1-9][0-9]+$/.test(parent) && await ps(parent, 'comm').catch(() => '') === owner &&
    await ps(processId, 'ppid').catch(() => '') === parent;
  if (!matched) {
    await quit();
    return () => {};
  }

  let stopped = false;
  let timer;
  async function check() {
    const current = await ps(processId, 'ppid').catch(() => '');
    if (stopped) return;
    if (current !== parent) {
      await quit();
      return;
    }
    timer = setTimeout(check, 750);
  }
  timer = setTimeout(check, 750);
  return () => { stopped = true; clearTimeout(timer); };
}

globalThis.VoiceReceiverCatalogLifetime = VoiceReceiverCatalogLifetime;
