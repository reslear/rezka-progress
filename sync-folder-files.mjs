import { compressBackup, decodeBackup, encodeBackup } from './backup.mjs';

const folderName = 'Rezka Progress';
const listName = 'continue.txt';
const backupName = 'backup.json.gz';
const legacyListName = 'Продолжить.txt';
const legacyBackupName = 'Резервная копия.json.gz';

export async function folderIn(parent, current) {
  if (current && await current.handle.resolve(parent) !== null) return current;
  if (parent.name.toLowerCase() === folderName.toLowerCase()) {
    return { handle: parent, label: parent.name };
  }
  const handle = await parent.getDirectoryHandle(folderName, { create: true });
  return { handle, label: `${parent.name} / ${handle.name}` };
}

export async function syncFolderLocation(location) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('rezka-sync-folder', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('handles');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('handles', 'readwrite');
      const store = transaction.objectStore('handles');
      let saved;
      if (location === null) store.delete('folder');
      else if (location) {
        saved = { ...location, id: location.id || crypto.randomUUID() };
        store.put(saved, 'folder');
      } else {
        const request = store.get('folder');
        request.onsuccess = () => {
          saved = request.result;
          if (saved?.kind === 'directory') saved = { handle: saved, label: saved.name };
          if (saved && !saved.id) {
            saved.id = crypto.randomUUID();
            store.put(saved, 'folder');
          }
        };
      }
      transaction.oncomplete = () => resolve(saved);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

async function findFile(directory, name) {
  try {
    return await directory.getFileHandle(name);
  } catch (error) {
    if (error.name !== 'NotFoundError') throw error;
    return null;
  }
}

async function findBackup(directory) {
  const file = await findFile(directory, backupName);
  const current = await file?.getFile();
  if (current?.size) return current;
  const legacy = await findFile(directory, legacyBackupName);
  return legacy ? legacy.getFile() : current;
}

async function writeBackup(directory, { json, state, writtenAt }) {
  try {
    const snapshot = await findBackup(directory);
    if (snapshot?.size && snapshot.lastModified !== writtenAt) return { issue: 'existing' };
    const contents = typeof json === 'string'
      ? await compressBackup(json)
      : await encodeBackup({ ...state, theme: state.theme || 'auto' });
    const file = await directory.getFileHandle(backupName, { create: true });
    const writable = await file.createWritable();
    await writable.write(contents);
    await writable.close();
    return { writtenAt: (await file.getFile()).lastModified };
  } catch {
    return { issue: 'write' };
  }
}

export async function readFolderBackup() {
  const location = await syncFolderLocation();
  if (!location) return { issue: 'missing' };
  const { handle } = location;
  try {
    if (await handle.queryPermission({ mode: 'readwrite' }) !== 'granted') return { issue: 'permission' };
    const file = await findBackup(handle);
    if (!file) return { issue: 'no-backup' };
    return { backup: await decodeBackup(file), writtenAt: file.lastModified, folderId: location.id };
  } catch {
    return { issue: 'invalid' };
  }
}

async function writeList(handle, contents) {
  const file = await handle.getFile();
  if (await file.text() === contents) return file.lastModified;
  const writable = await handle.createWritable();
  await writable.write(new Blob([contents], { type: 'text/plain;charset=utf-8' }));
  await writable.close();
  return (await handle.getFile()).lastModified;
}

export async function writeContinueFile(contents, backupRequest) {
  const location = await syncFolderLocation();
  if (!location) return { issue: 'missing' };
  const { handle: directory, label: folder } = location;
  try {
    if (await directory.queryPermission({ mode: 'readwrite' }) !== 'granted') return { folder, issue: 'permission' };
    let writtenAt;
    if (contents !== undefined) {
      const handle = await directory.getFileHandle(listName, { create: true });
      writtenAt = await writeList(handle, contents);
      const legacy = await findFile(directory, legacyListName);
      if (legacy) await writeList(legacy, contents);
    }
    const backup = backupRequest && (!backupRequest.folderId || backupRequest.folderId === location.id)
      ? await writeBackup(directory, backupRequest) : undefined;
    return { folder, folderId: location.id, writtenAt, backup };
  } catch (error) {
    const issue = error.name === 'NotAllowedError' ? 'permission' : error.name === 'NotFoundError' ? 'unavailable' : 'write';
    return { folder, issue };
  }
}
