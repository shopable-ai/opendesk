'use strict';
// Fail-closed qualification seam, not a registered network action.
// The current Accessibility contract has no qualified directed append,
// composition-state provider, or atomic range transaction for external apps.
function externalTargetStatus(accessibility){
  try{const c=accessibility.getCapabilities();return {available:false,code:'EXTERNAL_TARGET_NOT_QUALIFIED',capabilities:c};}
  catch(e){return {available:false,code:'ACCESSIBILITY_UNAVAILABLE'};}
}
if(typeof module==='object'&&module.exports)module.exports=externalTargetStatus;
else globalThis.VoiceReceiverExternalTargetStatus=externalTargetStatus;
