// stage.mjs supplies the expected Runtime binding in the generated script.
const pluginId = 'com.example.go-basic';
const listed = NativeExtensions.list();
if (listed.some(extension => extension.rootKind === 'app_private')) {
  throw new Error('Ordinary Script Mode exposed a private App binding');
}

const binding = listed.find(extension => extension.id === pluginId);
if (runtimePin === null) {
  if (binding) throw new Error('Expected a Runtime without go-basic');
  try {
    NativeExtensions.get(pluginId);
    throw new Error('Ordinary Script Mode resolved go-basic');
  } catch (error) {
    if (error.code !== 'unknown_plugin') throw error;
  }
  console.log('NO_APP_PRIVATE_BINDING unknown_plugin');
} else {
  if (!binding || binding.rootKind !== 'portable' || binding.version !== runtimePin.version ||
      binding.executableSha256 !== runtimePin.executableSha256) {
    throw new Error('Expected the Runtime-level go-basic control');
  }
  const reply = await NativeExtensions.get(pluginId).hello({ name: 'NativeProbe' });
  if (!reply || reply.message !== 'Hello NativeProbe') throw new Error('Unexpected hello reply');
  console.log('RUNTIME_NATIVE_PROBE_OK ' + JSON.stringify({ binding, message: reply.message }));
}
