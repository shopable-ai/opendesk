'use strict';
// Receiver is the only owner. Native App Automation checks the private grant
// and process identity; its fence rechecks authorization at the copy effect.
function voiceBufferOperations({receiver, buffer, sessionId, writeText}) {
  const clientId = 'prompt-shortcuts-voice-buffer';
  const schema = (properties, required=Object.keys(properties)) => ({type:'object',properties,required,additionalProperties:false});
  const str = {type:'string',maxLength:64};
  const int = {type:'integer',minimum:0,maximum:Number.MAX_SAFE_INTEGER};
  const stateSchema = schema({sessionId:str,revision:int,count:int,enabled:{type:'boolean'},warning:{anyOf:[str,{type:'null'}]}});
  const fail = code => {throw Object.assign(Error(code),{code});};
  const state = () => {
    const s = buffer.summary();
    return {sessionId,revision:buffer.revision(),count:s.count,enabled:receiver.state().enabled,warning:s.warning};
  };
  function authorized(host, fn) {
    if (host.clientId !== clientId) fail('PERMISSION_DENIED');
    return host.fence(fn);
  }
  return [
    {name:'voiceBuffer.status',version:1,scopes:['metadata.read'],inputSchema:schema({}),outputSchema:stateSchema,
      handler(_input,host){return authorized(host,()=>{
        if(!Array.prototype.includes.call(host.scopes??[],'content.read'))fail('PERMISSION_DENIED');
        return state();
      });}},
    {name:'voiceBuffer.copy',version:1,scopes:['content.read'],
      inputSchema:schema({sessionId:str,revision:int}),outputSchema:schema({sessionId:str,revision:int,count:int}),
      handler(input,host){return authorized(host,()=>{
        const s=state();
        if(!s.enabled||s.sessionId!==input.sessionId||s.revision!==input.revision)fail('STALE_BUFFER');
        if(!s.count)fail('BUFFER_EMPTY');
        const count=buffer.copy(writeText);
        return {sessionId:s.sessionId,revision:s.revision,count};
      });}}
  ];
}
if(typeof module==='object'&&module.exports)module.exports=voiceBufferOperations;
else globalThis.VoiceBufferOperations=voiceBufferOperations;
