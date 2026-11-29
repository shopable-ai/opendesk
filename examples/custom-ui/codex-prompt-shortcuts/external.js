'use strict';
const toolFile=File.join(Execution.scriptDir,'tool.js');
(0,eval)(File.read(toolFile)+'\n//# sourceURL='+toolFile);
const promptShortcuts=await OpenDeskPromptShortcuts.createSession({scriptDir:Execution.scriptDir,external:true});
await promptShortcuts.run();
