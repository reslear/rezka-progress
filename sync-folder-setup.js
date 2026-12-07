import { folderIn, syncFolderLocation } from './sync-folder-files.mjs';
import { folderBackupIssues, syncFolderIssues, syncFolderKey } from './sync-folder.mjs';

const choose = document.querySelector('#choose');
const copy = document.querySelector('#copy');
const authorize = document.querySelector('#authorize');
const restore = document.querySelector('#restore');
const skipRestore = document.querySelector('#skip-restore');
const done = document.querySelector('#done');
const doneActions = document.querySelector('#done-actions');
const status = document.querySelector('#status');
const setup = document.querySelector('#setup');
const title = document.querySelector('#title');
const folderChoice = document.querySelector('#folder-choice');
const folderAccess = document.querySelector('#folder-access');
const chosenFolder = document.querySelector('#chosen-folder');
const accessHint = document.querySelector('#access-hint');
const restoreOffer = document.querySelector('#restore-offer');
const mode = new URL(location.href).searchParams.get('mode');
const readwrite = { mode: 'readwrite' };
let parent;
let folder;
let connectAction = 'enable';
let offer;

function show(message, state = '') {
  status.textContent = message;
  status.dataset.state = state;
}

function showAccess(issue = 'permission') {
  title.textContent = issue === 'permission' ? 'Разреши доступ к папке' : 'Папка синхронизации';
  folderChoice.hidden = true;
  folderAccess.hidden = authorize.hidden = false;
  chosenFolder.textContent = parent?.name ?? folder.label;
  accessHint.hidden = issue !== 'permission';
  authorize.textContent = issue === 'permission' ? 'Разрешить доступ' : 'Повторить';
  choose.textContent = 'Другая папка';
  choose.classList.remove('primary');
}

function complete(message = 'Короткий список и копия истории сохранены.', state = 'active') {
  offer = null;
  restoreOffer.hidden = setup.hidden = true;
  title.textContent = 'Папка подключена';
  doneActions.hidden = false;
  show(message, state);
  done.focus();
}

async function sync(action) {
  const result = await chrome.runtime.sendMessage({ type: 'rezka:sync-folder', action, folderId: folder?.id });
  if (!result.ok) throw Error(result.error);
  return result.state;
}

async function act(button, callback) {
  const controls = [choose, authorize, restore, skipRestore];
  for (const control of controls) control.disabled = true;
  try {
    await callback();
  } catch (error) {
    if (error.name === 'TypeMismatchError') show('Здесь уже есть файл «Rezka Progress». Выбери другое место.', 'error');
    else if (error.name !== 'AbortError') show(error.message || 'Не удалось открыть папку.', 'error');
  } finally {
    for (const control of controls) control.disabled = false;
    if (!restoreOffer.hidden) restore.focus();
    else if (!setup.hidden) {
      const next = button === choose && !authorize.hidden ? authorize : button;
      next.focus();
    }
  }
}

copy.onclick = async () => {
  const name = document.querySelector('#folder-name').textContent;
  try {
    await navigator.clipboard.writeText(name);
    copy.textContent = 'Скопировано';
  } catch {
    show(`Скопируй «${name}» вручную.`, 'error');
  }
};

async function inspectBackup(backupIssue) {
  try {
    offer = await sync('inspect-backup');
  } catch (error) {
    complete(error.message, 'error');
    return;
  }
  if (!offer) {
    if (backupIssue) complete(folderBackupIssues[backupIssue], 'error');
    else complete();
    return;
  }
  title.textContent = 'Найдена резервная копия';
  setup.hidden = true;
  restoreOffer.hidden = false;
}

async function connect() {
  if (parent) {
    if (await parent.queryPermission(readwrite) !== 'granted') {
      showAccess();
      return;
    }
    const current = await syncFolderLocation();
    folder = await folderIn(parent, current);
    connectAction = folder === current ? 'enable' : 'connect';
    parent = null;
  }
  if (await folder.handle.queryPermission(readwrite) !== 'granted') {
    showAccess();
    return;
  }
  if (connectAction === 'connect') folder = await syncFolderLocation(folder);
  const state = await sync(connectAction);
  if (state.issue) {
    showAccess(state.issue);
    show(syncFolderIssues[state.issue][1], 'error');
    return;
  }
  connectAction = 'enable';
  await inspectBackup(state.backupIssue);
}

choose.onclick = () => { void act(choose, async () => {
  show('');
  parent = await window.showDirectoryPicker({ id: 'rezka-progress-sync', ...readwrite });
  await connect();
}); };

authorize.onclick = () => { void act(authorize, async () => {
  const handle = parent ?? folder.handle;
  if (await handle.requestPermission(readwrite) !== 'granted') {
    show('Chrome не разрешил запись. Попробуй снова или выбери другую папку.', 'error');
    return;
  }
  show('');
  await connect();
}); };

restore.onclick = () => { void act(restore, async () => {
  const result = await chrome.runtime.sendMessage({ type: 'rezka:restore-folder-backup', offer });
  if (!result.ok) {
    if (result.error === folderBackupIssues.changed) {
      await inspectBackup();
      if (offer) show(result.error, 'error');
    } else show(result.error, 'error');
    return;
  }
  const { issue, backupIssue } = result.state;
  const warning = backupIssue ? folderBackupIssues[backupIssue] : issue ? syncFolderIssues[issue][1] : '';
  complete(warning ? `Копия восстановлена. ${warning}` : 'История восстановлена. Синхронизация включена.', warning ? 'error' : 'active');
}); };
skipRestore.onclick = () => complete('Короткий список обновлён. Прежняя копия истории сохранена.');
done.onclick = async () => {
  const tab = await chrome.tabs.getCurrent();
  await chrome.tabs.remove(tab.id);
};

if (mode === 'reset') {
  setup.hidden = true;
  title.textContent = 'Синхронизация отключена';
  doneActions.hidden = false;
  document.querySelector('#reset-access').hidden = false;
  document.querySelector('#reset-origin').textContent = `chrome-extension://${chrome.runtime.id}`;
  document.querySelector('#open-permissions').onclick = () => {
    void chrome.tabs.create({ url: 'chrome://settings/content/filesystem' })
      .catch(() => show('Открой chrome://settings/content/filesystem вручную.', 'error'));
  };
} else if (typeof window.showDirectoryPicker !== 'function') {
  choose.disabled = true;
  show('В этом браузере недоступен выбор папки. Открой настройки в Chrome.', 'error');
} else {
  if (mode === 'authorize') void act(choose, async () => {
    folder = await syncFolderLocation();
    if (folder) await connect();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[syncFolderKey] || changes[syncFolderKey].newValue !== undefined) return;
    parent = folder = offer = null;
    connectAction = 'enable';
    setup.hidden = folderChoice.hidden = false;
    doneActions.hidden = restoreOffer.hidden = folderAccess.hidden = authorize.hidden = true;
    title.textContent = 'Папка синхронизации';
    choose.textContent = 'Выбрать папку';
    choose.classList.add('primary');
    show('');
  });
}
