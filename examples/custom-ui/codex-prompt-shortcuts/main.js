// From the repository root:
// ./opendesk -ui -script examples/custom-ui/codex-prompt-shortcuts/main.js -console-mode script -log-dir .runtime/examples/custom-ui/codex-prompt-shortcuts
'use strict';
const toolFile=File.join(Execution.scriptDir,'tool.js');
(0,eval)(File.read(toolFile)+'\n//# sourceURL='+toolFile);
const promptShortcuts=await OpenDeskPromptShortcuts.createSession({scriptDir:Execution.scriptDir});
await promptShortcuts.run();
