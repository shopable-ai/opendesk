// Trusted local OpenDesk Recipe. Config must come from this test's reviewed install
// and the exact fixture document obtained from the same Native connection.
const env = Execution.env;
const cwd = Execution.workdir;
const out = env.ORDER_FLOW_OUTPUT;
const cli = cwd + '/opendesk';
const need = (condition, message) => { if (!condition) throw new Error(message); };
const write = (name, value) => {
  const file = out + '/' + name + '.json';
  File.writeNew(file, JSON.stringify(value, null, 2) + '\n');
  return file;
};
const canonical = value => value !== null && typeof value === 'object'
  ? '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}'
  : JSON.stringify(value);
const uuid = /^[a-f0-9-]{36}$/;
const hash = /^[a-f0-9]{64}$/;
const order = /^ORD-[0-9]{3}$/;
const targetKeys = ['windowId', 'tabId', 'frameId', 'documentId', 'url', 'origin'];
const sameTarget = (a, b, keys = targetKeys) => !!a && !!b && keys.every(k => a[k] === b[k]);

async function main() {
  need(out && out.startsWith('/') && env.ORDER_FLOW_CONFIG && env.ORDER_FLOW_INPUT, 'Missing fixture input, configuration or evidence directory');
  const {connection, registrationId, installed, target} = await File.readJSON(env.ORDER_FLOW_CONFIG);
  const {orderId} = await File.readJSON(env.ORDER_FLOW_INPUT);
  need(typeof orderId === 'string' && order.test(orderId), 'Invalid order input');
  need(typeof env.OPENDESK_NATIVE_INSTANCE === 'string' && /^desktop-flow-[a-z0-9]+$/.test(env.OPENDESK_NATIVE_INSTANCE), 'Named, isolated Native instance required');
  need(/^(?:legacy|[a-f0-9]{32})$/.test(connection) && uuid.test(registrationId), 'Missing original Native connection or Host');
  need(installed?.taskId === 'example.desktop-order-verification' && installed.version === '1.0.0' &&
    hash.test(installed.sourceHash) && Number.isSafeInteger(installed.revision) && installed.revision > 0, 'Missing reviewed Task identity');
  need(target && /^http:\/\/127\.0\.0\.1:[0-9]+$/.test(target.origin) && target.url === target.origin + '/orders' &&
    target.frameId === 0 && Number.isSafeInteger(target.windowId) && target.windowId > 0 &&
    Number.isSafeInteger(target.tabId) && target.tabId > 0 && typeof target.documentId === 'string' && target.documentId.length > 0,
    'Missing exact loopback fixture target');
  need(/^[A-Za-z0-9._:-]{1,65}$/.test(Execution.id), 'Invalid execution identity');
  const prefix = 'order-flow-' + Execution.id;
  function revisionMatches(revision) {
    return revision?.scriptId === 'task:' + installed.taskId + ':' + installed.version &&
      revision.revision === installed.revision && revision.sourceHash === installed.sourceHash;
  }
  async function call(method, id, file, receipt) {
    let output;
    try {
      output = await Command.run(cli, ['browser', '--connection', connection, method, '--file', file, '--request-id', id],
        {cwd, timeout: 10000, maxOutputBytes: 262144, emitOutput: false});
    } catch (e) { output = {stdout: e.stdout, stderr: e.stderr, exitCode: e.exitCode, code: e.code}; }
    let response;
    try { response = JSON.parse(output.stdout); } catch { /* No trustworthy acknowledgement. */ }
    write(receipt, {method, requestId: id, exitCode: output.exitCode, commandError: output.code, response,
      ...(!response ? {stdout: output.stdout, stderr: output.stderr} : {})});
    return response?.v === 1 && response.kind === 'response' && response.requestId === id ? response : null;
  }
  const currentFile = write('current-request', {registrationId});
  const current = (await call('target.current', prefix + '-target', currentFile, 'current'))?.result;
  need(current?.registrationId === registrationId && sameTarget(current.target, target), 'Native Host no longer targets the reviewed fixture document');
  const source = {kind:'installed-task', taskId:installed.taskId, version:installed.version, sourceHash:installed.sourceHash};
  const params = {registrationId, source, params:{orderId}, target:Object.fromEntries(targetKeys.map(k => [k, target[k]]))};
  const startId = prefix + '-start';
  const savedStart = write('start-request', {id: startId, connection, params});
  const startFile = write('start-params', params);
  const digest = await Command.run('/usr/bin/openssl', ['dgst', '-sha256'], {
    input:canonical({method:'run.start', params, registrationId}), timeout:3000, emitOutput:false
  });
  const requestDigest = digest.stdout.trim().split(/\s+/).pop();
  need(hash.test(requestDigest), 'Could not calculate admission digest');
  const reconcile = {registrationId, admissionRequestId:startId, admissionMethod:'run.start', requestDigest};
  const recoveryFile = write('recovery-params', reconcile);
  const started = await call('run.start', startId, startFile, 'admission');
  let admission = started?.result;
  if (!admission) {
    if (started?.error && ['NOT_DISPATCHED', 'FAILED_CONFIRMED'].includes(started.error.outcome)) {
      throw new Error('Browser refused admission: ' + started.error.code);
    }
    const recovered = (await call('request.get', prefix + '-reconcile', recoveryFile, 'reconciliation'))?.result;
    need(recovered?.state === 'ACKNOWLEDGED' && recovered.hostAvailable === true &&
      Object.keys(reconcile).every(k => recovered[k] === reconcile[k]), 'Original admission unconfirmed; inspect ' + savedStart);
    admission = recovered.admission;
  }
  need(uuid.test(admission?.runId) && admission.sourceKind === 'saved' && revisionMatches(admission.revision) &&
    sameTarget(admission.target, target), 'Admission has no matching run or reviewed target');
  const {runId} = admission;
  const runFile = write('run-request', {registrationId, runId});
  const end = Date.now() + 40000;
  let run, result;
  for (let seq = 1; Date.now() < end; seq++) {
    const snapshot = (await call('run.get', prefix + '-get-' + seq, runFile, 'snapshot-' + seq))?.result;
    run = snapshot?.run;
    if (run) {
      need(run.runId === runId && revisionMatches(run.revision) &&
        sameTarget(run.target, admission.executionTarget, ['tabId', 'frameId', 'documentId']), 'Durable run identity does not match the admission');
      const matches = snapshot.results.filter(row => row.runId === runId && row.resultId === run.resultId);
      if (run.retirementState === 'released' && run.workerRetired === true && snapshot.slotAvailable === true) {
        need(run.state === 'completed' && matches.length === 1 && !snapshot.resultDeliveryDenied?.includes(runId), 'Released run has no deliverable completed result');
        result = matches[0];
        break;
      }
    }
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  need(result?.tag === 'controller-result' && uuid.test(result.resultId) && result.state === 'completed' &&
    revisionMatches(result.revision) && result.outcome?.ok === true, 'No matching durable business result before the deadline');
  const wire = result.outcome.valueWire;
  need(wire?.type === 'object' && Array.isArray(wire.value) && wire.value.length === 3, 'Unexpected order result format');
  const business = {};
  for (const entry of wire.value) {
    need(Array.isArray(entry) && entry.length === 2, 'Malformed order result field');
    const [key, value] = entry;
    need(['orderId', 'status', 'total'].includes(key) && !Object.hasOwn(business, key) &&
      value?.type === 'string' && typeof value.value === 'string', 'Unexpected order result field');
    business[key] = value.value;
  }
  need(business.orderId === orderId && /^[a-z]+$/.test(business.status) && /^USD [0-9]+\.[0-9]{2}$/.test(business.total), 'Page result did not verify the input order');
  const receipt = {executionId:Execution.id, connection, registrationId, requestId:startId, runId, resultId:result.resultId,
    task:source, target:params.target, workerRetired:true, retirementState:'released', slotAvailable:true, ...business};
  const finalFile = write('desktop-result', receipt);
  console.log(finalFile);
  return receipt;
}

await main();
