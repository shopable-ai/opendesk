// From the repository root:
// ./opendesk -ui -script apps/codex-prompt-shortcuts/main.js -console-mode script -log-dir .runtime/apps/codex-prompt-shortcuts
'use strict';
const toolFile=File.join(Execution.scriptDir,'tool.js');
(0,eval)(File.read(toolFile)+'\n//# sourceURL='+toolFile);
const promptShortcuts=await OpenDeskPromptShortcuts.createSession({scriptDir:Execution.scriptDir});
await promptShortcuts.run();
