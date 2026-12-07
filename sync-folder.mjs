import { catalogTitles, cleanTitle, playbackClock, playbackTarget, titleUrl } from './history.mjs';
import { packBackup, restoreFullBackup } from './backup.mjs';

export const syncFolderKey = 'syncFolder';
export const syncFolderIssues = {
  missing: ['Нужна папка', 'Выбери, где создать папку Rezka Progress.'],
  permission: ['Нет доступа', 'Chrome снова просит доступ. Папка уже выбрана.'],
  unavailable: ['Папка недоступна', 'Папка перемещена или хранилище недоступно. Проверь папку или выбери другую.'],
  write: ['Ошибка записи', 'Не удалось обновить список. Проверь, что папка доступна для записи.'],
  background: ['Ошибка записи', 'Chrome не смог запустить фоновую запись. Попробуй обновить список.'],
  reset: ['Ошибка отключения', 'Нажми «Отключить синхронизацию» ещё раз.']
};
export const folderBackupIssues = {
  existing: 'В папке уже есть копия. Восстанови её, чтобы продолжить автокопирование.',
  'no-backup': 'В этой папке пока нет резервной копии.',
  invalid: 'Не удалось прочитать резервную копию.',
  changed: 'Копия изменилась. Проверь её снова.',
  write: 'Не удалось записать резервную копию.',
  background: 'Chrome не смог открыть резервную копию.',
  missing: 'Сначала подключи папку.',
  permission: 'Разреши доступ к папке для восстановления.'
};
export const syncFolderState = value => value && Object.hasOwn(value, 'issue') ? value : { enabled: value?.enabled === true };
const alarmName = 'rezka:sync-folder';
const backupAlarm = 'rezka:sync-folder-backup';
const backupInterval = 5 * 60 * 1000;
const offscreenPage = 'sync-folder-offscreen.html';
const needsFolder = ['permission', 'missing', 'unavailable'];

export function continueList(stored) {
  const entries = catalogTitles({ ...stored, accountHistory: undefined })
    .filter(entry => !entry.accountOnly && entry.provider === 'hdrezka' && entry.libraryState === 'active')
    .slice(0, 10);
  const lines = entries.flatMap(entry => {
    const url = new URL(titleUrl(entry.url, stored));
    if (!/^\/(?:series|films)\/[^/]+\/\d+-/.test(url.pathname)) return [];
    const target = playbackTarget(entry);
    url.search = '';
    url.hash = entry.season
      ? `t:${entry.translator}-s:${target?.season ?? entry.season}-e:${target?.episode ?? entry.episode}`
      : '';
    const position = entry.season ? `${entry.season} сезон, ${entry.episode} серия` : '';
    const next = target?.episode === undefined ? '' : ` → ${target.season} сезон, ${target.episode} серия`;
    const title = cleanTitle(entry.title).replace(/\s+/g, ' ');
    const voice = entry.translatorName?.replace(/\s+/g, ' ').trim();
    const label = [title, position, voice, playbackClock(entry.time) + next].filter(Boolean).join(' · ');
    return [`${label} | ${url.href.replaceAll('|', '%7C')}`];
  });
  return {
    contents: lines.length ? lines.join('\n') + '\n' : 'Пока нет сохранённого прогресса.\n',
    count: lines.length
  };
}

async function snapshotBackup(state) {
  const packed = packBackup({ ...state, theme: state.theme || 'auto' });
  const keys = Object.keys(packed.state).sort();
  const payload = JSON.stringify(Object.fromEntries(keys.map(key => [key, packed.state[key]])));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  const fingerprint = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  return { fingerprint, json: JSON.stringify(packed) };
}

export function createSyncFolder(chrome) {
  let queue = Promise.resolve();

  async function offscreen(message) {
    try {
      if (!await chrome.offscreen.hasDocument()) {
        await chrome.offscreen.createDocument({
          url: offscreenPage,
          reasons: ['BLOBS'],
          justification: 'Update the continue list and backups in the selected folder.'
        });
      }
      try {
        return await chrome.runtime.sendMessage(message);
      } finally {
        await chrome.offscreen.closeDocument();
      }
    } catch {
      return { issue: 'background' };
    }
  }

  function run(action = 'write', selection) {
    const task = queue.then(async () => {
      let previous = syncFolderState((await chrome.storage.local.get(syncFolderKey))[syncFolderKey]);
      if (action === 'inspect-backup') {
        const { backup, folderId, writtenAt, issue } = await offscreen({ type: 'sync-folder:read-backup' });
        if (issue === 'no-backup') return null;
        if (!backup) throw Error(folderBackupIssues[issue ?? 'background']);
        if (folderId !== previous.folderId || writtenAt === previous.backupWrittenAt) return null;
        return { folderId, writtenAt };
      }
      let state = previous;
      if (action === 'restore-backup') {
        const offer = selection;
        const result = await offscreen({ type: 'sync-folder:read-backup' });
        if (!result?.backup) throw Error(folderBackupIssues[result?.issue ?? 'background']);
        if (offer.folderId !== result.folderId || offer.writtenAt !== result.writtenAt || previous.folderId !== result.folderId) {
          throw Error(folderBackupIssues.changed);
        }
        await restoreFullBackup(chrome.storage.local, result.backup, await chrome.storage.local.get(null));
        state = { ...previous, folderId: result.folderId, backupWrittenAt: result.writtenAt, backupIssue: null };
        await chrome.storage.local.set({ [syncFolderKey]: state });
        previous = state;
        action = 'enable';
      }
      if (action === 'disable' || action === 'reset') {
        await chrome.alarms.clear(alarmName);
        await chrome.alarms.clear(backupAlarm);
        state = { ...previous, enabled: false, issue: null };
        if (action === 'reset') {
          await chrome.storage.local.set({ [syncFolderKey]: state });
          const result = await offscreen({ type: 'sync-folder:clear-selection' });
          if (result?.ok) {
            await chrome.storage.local.remove([syncFolderKey]);
            return { enabled: false };
          }
          state.issue = 'reset';
        }
      } else {
        const enabled = action === 'enable' || action === 'connect' || previous.enabled;
        if (!enabled || ['write', 'backup'].includes(action) && needsFolder.includes(previous.issue)) return previous;
        const stored = await chrome.storage.local.get(null);
        const backupWrittenAt = action === 'connect' ? null : previous.backupWrittenAt ?? null;
        const folderId = action === 'connect' ? selection : previous.folderId;
        let backup;
        if (action !== 'write') {
          const snapshot = await snapshotBackup(stored);
          if (action === 'startup' && backupWrittenAt && !previous.backupFingerprint) {
            const existing = await offscreen({ type: 'sync-folder:read-backup' });
            if (existing?.backup?.state && existing.writtenAt === backupWrittenAt && existing.folderId === folderId &&
                (await snapshotBackup(existing.backup.state)).fingerprint === snapshot.fingerprint) {
              const migrated = { ...previous, backupFingerprint: snapshot.fingerprint };
              await chrome.storage.local.set({ [syncFolderKey]: migrated });
              return migrated;
            }
          }
          if (action === 'connect' || snapshot.fingerprint !== previous.backupFingerprint || action === 'retry' && previous.backupIssue) {
            const nextBackupAt = (previous.backupSavedAt ?? 0) + backupInterval;
            if (action === 'backup' && nextBackupAt > Date.now()) {
              await chrome.alarms.create(backupAlarm, { when: Math.max(nextBackupAt, Date.now() + 30_000) });
              return previous;
            }
            backup = { ...snapshot, writtenAt: backupWrittenAt, folderId };
          }
          if (!backup && ['startup', 'backup'].includes(action)) return previous;
        }
        const { contents, count } = action === 'backup' ? {} : continueList(stored);
        const result = await offscreen({ type: 'sync-folder:write-file', contents, backup });
        const folderChanged = previous.folderId && result?.folderId && previous.folderId !== result.folderId;
        const lastWrittenAt = action !== 'connect' && previous.folder === result?.folder ? previous.lastWrittenAt ?? null : null;
        const saved = result?.backup?.writtenAt;
        state = {
          enabled: true,
          folder: result?.folder ?? (result?.issue === 'missing' || action === 'connect' ? null : previous.folder),
          folderId: result?.folderId ?? previous.folderId,
          issue: result ? result.issue ?? null : 'background',
          lastWrittenAt: result?.writtenAt ?? lastWrittenAt,
          backupWrittenAt: saved ?? (folderChanged ? null : backupWrittenAt),
          backupFingerprint: saved ? backup.fingerprint : folderChanged || action === 'connect' ? null : previous.backupFingerprint,
          backupSavedAt: saved ? Date.now() : folderChanged || action === 'connect' ? null : previous.backupSavedAt,
          backupIssue: saved ? null : result?.backup?.issue ?? (folderChanged || action === 'connect' ? null : previous.backupIssue)
        };
        if (result?.writtenAt) state.count = count;
        else if (lastWrittenAt) {
          state.count = previous.count;
        }
      }
      await chrome.storage.local.set({ [syncFolderKey]: state });
      return state;
    });
    queue = task.catch(() => {});
    return task;
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const keys = Object.keys(changes).filter(key => key !== syncFolderKey);
    if (!keys.length) return;
    void (async () => {
      const state = (await chrome.storage.local.get(syncFolderKey))[syncFolderKey];
      if (!state?.enabled || needsFolder.includes(state.issue)) return;
      if (keys.some(key => /^(progress|page|details|library|provider|releases):/.test(key)) && !await chrome.alarms.get(alarmName)) {
        await chrome.alarms.create(alarmName, { delayInMinutes: 0.5 });
      }
      if (keys.some(key => !key.startsWith('releases:')) && !await chrome.alarms.get(backupAlarm)) {
        await chrome.alarms.create(backupAlarm, { delayInMinutes: backupInterval / 60_000 });
      }
    })();
  });
  chrome.alarms.onAlarm.addListener(({ name }) => {
    if (name === alarmName) void run();
    else if (name === backupAlarm) void run('backup');
  });
  chrome.runtime.onStartup.addListener(() => { void run('startup'); });
  return run;
}
