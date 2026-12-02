import {createRuntimeRecorder} from './runtime.mjs';
export async function main(){
  const recorder=createRuntimeRecorder();
  // The caller must explicitly authorize the capture and selected source.
  const result=await recorder.record(Execution.input);
  console.log(JSON.stringify(result));
}
