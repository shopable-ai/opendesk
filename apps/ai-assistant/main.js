'use strict';

const app = automation.app;
const capabilities = app.getCapabilities();
if (capabilities.packageId !== 'com.opendesk.ai-assistant' || !capabilities.available) {
  throw new Error('请用 opendesk -app 打开 AI 助手脚本包目录。');
}
const appDataRoot = System.getEnv('OPENDESK_APP_DATA_DIR');
if (!capabilities.guardQuit || !System.product.locale || !appDataRoot
  || typeof globalThis.__opendeskRecipeExecution?.read !== 'function'
  || typeof globalThis.__opendeskFlowExecution?.inspect !== 'function') {
  throw new Error('请更新到支持独立 AI 助手的 OpenDesk Runtime。');
}

for (const name of [
  'localization.js', 'calculator.js', 'store.js', 'task-contract.js',
  'model-channel.js', 'task-runtime.js', 'task-service.js', 'session.js', 'controller.js',
]) {
  const source = File.join(Execution.scriptDir, name);
  (0, eval)(File.read(source) + '\n//# sourceURL=' + source);
}

const assistant = OpenDeskAssistantController.create({
  appDataRoot,
  mainWindowId: capabilities.mainWindowId,
  ui: OpenDeskAssistantUI,
  taskService: OpenDeskAssistantTaskService.create({calculator: OpenDeskCalculatorCapability}),
});

let quitting = false;
app.onAction(async event => {
  if (event.id === 'app.quit-requested' && !quitting) {
    quitting = true;
    try {
      const result = await assistant.close();
      if (!result.open) await app.quit();
    } finally {
      quitting = false;
    }
  } else if (event.id === 'opendesk.open' && !quitting) {
    await assistant.open(event.source);
  }
}, {guardQuit: true});

await assistant.open('startup');
