'use strict';

const CAPTURE_LOCK = '.capture.lock';
const MAX_METADATA_CHECKS = 4096;
const MAX_LIST_ENTRIES = 200;
const MAX_NAME_LENGTH = 255;
const VIDEO_EXTENSION = /\.(?:mp4|mov)$/i;

function libraryError(code) {
  return Object.assign(new Error(code), {code});
}

function safeName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= MAX_NAME_LENGTH &&
    !name.startsWith('.') && !/[/:\\\u0000-\u001f\u007f]/.test(name);
}

function recordingExtension(name) {
  if (!safeName(name)) return null;
  const extension = name.match(VIDEO_EXTENSION)?.[0];
  return extension && name.slice(0, -extension.length).trim() ? extension : null;
}

function foldName(name) {
  return name.normalize('NFC').toLowerCase();
}

function nameFromId(id) {
  if (typeof id === 'string' && id.length <= (MAX_NAME_LENGTH + 4096) * 6 + 100) {
    let fields;
    try { fields = JSON.parse(id); } catch { /* An ID is issued by the library. */ }
    if (Array.isArray(fields) && fields.length === 4 && recordingExtension(fields[0])) return fields[0];
  }
  throw libraryError('INVALID_RECORDING_ID');
}

// App Mode supplies File and loads this module with its package-owned loader.
// outputRoot is a trusted host callback, never a value from a library action.
function createRecordingLibrary({outputRoot, openPath, durationMs, fs = File}) {
  function inspect(root, name, extension) {
    const path = fs.join(root, name);
    try {
      if (fs.realPath(path) !== path) return null;
    } catch {
      // Missing, dangling and unresolvable entries cannot be library records.
      return null;
    }
    const info = fs.stat(path);
    if (info?.type !== 'file' || !Number.isSafeInteger(info.size) || info.size <= 0 ||
        typeof info.modifiedAt !== 'string' || !Number.isFinite(Date.parse(info.modifiedAt))) return null;
    return {
      id: JSON.stringify([name, info.size, info.modifiedAt, root]), name, extension,
      sizeBytes: info.size, modifiedAt: info.modifiedAt,
    };
  }

  async function withRoot(missing, action) {
    const root = outputRoot();
    const windows = typeof root === 'string' && /^[A-Za-z]:\\/.test(root);
    if (typeof root !== 'string' || (!windows && !root.startsWith('/')) || root.includes('\0') ||
        root.slice(windows ? 3 : 1).split(windows ? '\\' : '/').some(part => !part || part === '.' || part === '..' || (windows && /[\/:]/.test(part)))) {
      throw libraryError('INVALID_RECORDING_ROOT');
    }
    const info = fs.stat(root);
    if (info === null) return missing();
    if (info.type !== 'directory' || fs.realPath(root) !== root) throw libraryError('UNSAFE_RECORDING_ROOT');

    // Native capture can write a MOV directly into this directory while holding
    // the lease. A missing lock allows a read-only library in a new folder.
    const lockPath = fs.join(root, CAPTURE_LOCK);
    const lockInfo = fs.stat(lockPath);
    if (lockInfo === null) return action(root);
    if (lockInfo.type !== 'file' || fs.realPath(lockPath) !== lockPath) {
      throw libraryError('UNSAFE_RECORDING_LOCK');
    }
    const lock = fs.open(lockPath, 'r');
    try {
      if (!lock.tryLock()) throw libraryError('RECORDING_BUSY');
      return await action(root);
    } finally {
      lock.close();
    }
  }

  function recordingNotFound() {
    throw libraryError('RECORDING_NOT_FOUND');
  }

  function withRecording(id, action) {
    const name = nameFromId(id);
    return withRoot(recordingNotFound, root => {
      const entry = inspect(root, name, recordingExtension(name));
      if (!entry) return recordingNotFound();
      if (entry.id !== id) throw libraryError('RECORDING_CHANGED');
      return action(root, fs.join(root, name), entry);
    });
  }

  return {
    // Newest first among inspected matches. Metadata checks and response size
    // have independent bounds. File.listDir itself returns the entire directory.
    async list({query = '', limit = 100} = {}) {
      if (typeof query !== 'string' || query.length > MAX_NAME_LENGTH ||
          !Number.isInteger(limit) || limit < 1 || limit > MAX_LIST_ENTRIES) {
        throw libraryError('INVALID_RECORDING_LIST_OPTIONS');
      }
      const search = foldName(query.trim());
      return withRoot(() => ({entries: [], truncated: false}), root => {
        const names = fs.listDir(root);
        const entries = [];
        let remaining = MAX_METADATA_CHECKS;
        let scanTruncated = false;
        // The host sorts names ascending and the default names include a timestamp.
        for (let index = names.length - 1; index >= 0; index--) {
          const name = names[index];
          const extension = recordingExtension(name);
          if (!extension || !foldName(name).includes(search)) continue;
          if (remaining === 0) {
            scanTruncated = true;
            break;
          }
          remaining--;
          const entry = inspect(root, name, extension);
          if (entry) entries.push(entry);
        }
        entries.sort((a, b) => Date.parse(b.modifiedAt) - Date.parse(a.modifiedAt) ||
          (a.name < b.name ? -1 : Number(a.name > b.name)));
        return {
          entries: entries.slice(0, limit),
          truncated: scanTruncated || entries.length > limit,
        };
      });
    },

    // Only probe a user-selected video. A directory scan never reads media contents.
    details: typeof durationMs === 'function' ? id => withRecording(id, async (root, path, entry) => {
      let measured = null;
      try { measured = await durationMs(path); } catch { /* An unreadable duration still permits opening. */ }
      if (outputRoot() !== root || inspect(root, entry.name, entry.extension)?.id !== id) {
        throw libraryError('RECORDING_CHANGED');
      }
      return {path, durationMs: measured};
    }) : undefined,

    async open(id) {
      await withRecording(id, (_root, path) => openPath(path));
    },

    async rename(id, newStem) {
      const stem = typeof newStem === 'string' ? newStem.trim() : '';
      if (!safeName(stem)) throw libraryError('INVALID_RECORDING_NAME');
      return withRecording(id, (root, path, entry) => {
        const name = stem + entry.extension;
        if (!safeName(name)) throw libraryError('INVALID_RECORDING_NAME');
        if (name === entry.name) return entry;
        const destination = fs.join(root, name);
        const folded = foldName(name);
        // stat follows links, so also check the directory for a dangling link.
        if (fs.listDir(root).some(other => foldName(other) === folded) || fs.stat(destination)) {
          throw libraryError('RECORDING_NAME_EXISTS');
        }
        // File.rename has no exclusive variant. Keep the check and rename
        // synchronous under the same advisory lease used by the recorder.
        fs.rename(path, name);
        return {...entry, id: JSON.stringify([name, entry.sizeBytes, entry.modifiedAt, root]), name};
      });
    },

    async delete(id, options) {
      if (options?.confirmed !== true || !Object.prototype.hasOwnProperty.call(options, 'confirmed')) {
        throw libraryError('RECORDING_DELETE_CONFIRMATION_REQUIRED');
      }
      await withRecording(id, (_root, path) => fs.remove(path));
    },
  };
}

module.exports = {createRecordingLibrary};
