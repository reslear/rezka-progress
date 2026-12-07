import { readFolderBackup, syncFolderLocation, writeContinueFile } from './sync-folder-files.mjs';

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.tab) return;
  if (message.type === 'sync-folder:write-file') {
    writeContinueFile(message.contents, message.backup).then(respond, () => respond({ issue: 'background' }));
  } else if (message.type === 'sync-folder:clear-selection') {
    syncFolderLocation(null).then(() => respond({ ok: true }), () => respond({ ok: false }));
  } else if (message.type === 'sync-folder:read-backup') {
    readFolderBackup().then(respond, () => respond({ issue: 'background' }));
  } else return;
  return true;
});
