'use strict';

const extensionId = 'com.example.go-basic';
const appRoot = Execution.scriptDir;
const runtimeExecutable = System.getExecutablePath();
const { processId } = System.getPlatformInfo();
const { packageId } = automation.app.getCapabilities();
console.log('APP_NATIVE_PROBE_START ' + JSON.stringify({ appRoot, runtimeExecutable, packageId, processId }));

const readJSON = (path) => JSON.parse(File.read(path));
const declaration = readJSON(File.join(appRoot, 'opendesk.app.json')).nativeExtensions
  ?.find(item => item.id === extensionId);
const registered = NativeExtensions.list().find(item => item.id === extensionId);
if (!declaration || declaration.target !== 'windows-amd64' || registered?.rootKind !== 'app_private' ||
    registered.version !== declaration.version || registered.executableSha256 !== declaration.executableSha256) {
  throw new Error('The registry must bind the version and digest declared by this App.');
}

const runtimeBundle = File.join(runtimeExecutable, '..', 'native-extensions', extensionId);
if (File.exists(runtimeBundle)) throw new Error('The probe requires a Runtime without its own go-basic bundle.');

const bundle = File.join(appRoot, 'native-extensions', extensionId);
const manifestPath = File.join(bundle, 'extension.json');
const executablePath = File.join(bundle, readJSON(manifestPath).executable);
const { message } = NativeExtensions.get(extensionId).hello({ name: packageId });
if (message !== 'Hello ' + packageId) throw new Error('Unexpected response from go-basic.');

console.log('APP_NATIVE_PROBE_OK ' + JSON.stringify({
  appRoot, runtimeExecutable, packageId, processId, runtimeBundle, manifestPath, executablePath,
  declaration, registered, message,
}));
await automation.app.quit();
