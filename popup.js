import { encodeBackup, decodeBackup } from './backup.mjs';
import { latestTitles, viewDate, cleanTitle, catalogTitles, remainingLabel, nextAvailableSeason, catalogViewEntries, canSaveToAccount, providers, providerFor, titleUrl, playbackTarget, playbackClock, watchedAvailableEpisodes } from './history.mjs';
import { folderBackupIssues, syncFolderIssues, syncFolderKey, syncFolderState } from './sync-folder.mjs';
const message = document.querySelector('#message');
new MutationObserver(() => { document.querySelector('#settings-message').textContent = message.textContent; }).observe(message, { childList: true, characterData: true, subtree: true });
let activeTab;
let editing;
let libraryView = 'recent';
let renderRevision = 0;
let catalogSnapshot;
let catalogFrame = 0;
let renderedQuery = '';
const cardAnimations = new Set();
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const editor = document.querySelector('#editor');
const form = document.querySelector('#edit-form');

const menuIcons = {
  history: 'M3 12a9 9 0 1 0 3-6.7 M3 4v6h6 M12 7v5l3 2',
  edit: 'm16 3 5 5-12 12-6 1 1-6Z M14 5l5 5',
  save: 'M5 3h12l4 4v14H3V3Z M7 3v6h10V3 M7 21v-8h10v8',
  favorite: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z',
  archived: 'M4 7h16v14H4Z M3 3h18v4H3Z M9 11h6',
  uninterested: 'M5 5l14 14 M19 5 5 19',
  hidden: 'm3 3 18 18 M10.6 10.6a2 2 0 0 0 2.8 2.8 M9 5.5A12 12 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3 3.5 M6 6.5A19 19 0 0 0 2 12s4 7 10 7c1.5 0 3-.4 4.3-1',
  active: 'M9 4 4 9l5 5 M4 9h10a6 6 0 0 1 0 12',
  trash: 'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7'
};
function menuIcon(name) {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', menuIcons[name]);
  icon.append(path);
  return icon;
}

async function action(request, status = message) {
  try {
    status.textContent = 'Выполняется…';
    const result = await chrome.runtime.sendMessage(request);
    status.textContent = !result.ok ? result.error
      : result.restored ? 'Полная копия восстановлена.'
      : result.saved !== undefined ? `Сохранено: ${result.saved}. Ошибок: ${result.failed}.${result.errors?.length ? ' ' + result.errors.join(' · ') : ''}`
      : result.imported !== undefined ? `Импортировано записей: ${result.imported}.` : 'Готово';
    await render();
  } catch (error) { status.textContent = error.message; }
}

async function render() {
  const revision = ++renderRevision;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const stored = await chrome.storage.local.get(null);
  let currentPage = null;
  if (tab?.url && providerFor(tab.url)) {
    const id = Number(new URL(tab.url).pathname.match(/^\/[^/]+\/[^/]+\/(\d+)-/)?.[1]);
    if (id) {
      currentPage = { id };
      try { currentPage = await chrome.tabs.sendMessage(tab.id, { type: 'rezka:page-context' }) || currentPage; } catch { /* Existing catalog still identifies the current title. */ }
    }
  }
  if (revision !== renderRevision) return;
  const catalog = catalogTitles(stored, currentPage?.title ? currentPage : null);
  if (currentPage) {
    for (const entry of catalog) entry.current = entry.id === currentPage.id;
    catalog.sort((a, b) => Number(b.current) - Number(a.current));
  }
  activeTab = tab;
  catalogSnapshot = { stored, currentPage, catalog, searchIndex: new Map(), cards: new Map() };
  renderCatalog();
}

function scheduleCatalogRender() {
  if (!catalogFrame) catalogFrame = requestAnimationFrame(renderCatalog);
}

function renderCatalog() {
  cancelAnimationFrame(catalogFrame);
  catalogFrame = 0;
  if (!catalogSnapshot) return;
  const { stored, currentPage, catalog, searchIndex, cards } = catalogSnapshot;
  const filter = libraryView;
  const query = searchInput.value.trim();
  const entries = catalogViewEntries(catalog, filter, query, searchIndex);
  for (const tab of document.querySelectorAll('[data-library-view]')) tab.setAttribute('aria-pressed', String(!query && tab.dataset.libraryView === filter));
  const history = document.querySelector('#history');
  const nextCards = new Map();
  const rows = [];
  if (!entries.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = query ? 'Ничего не найдено.' : filter === 'recent' || filter === 'all' ? 'Начни смотреть или прочитай «Досмотреть».' : 'Здесь пока нет фильмов.';
    rows.push(empty);
  }
  for (const entry of entries) {
    const card = cards.get(entry.id);
    if (card && card.watchedAt === entry.watchedAt) {
      nextCards.set(entry.id, card);
      rows.push(card.row);
      continue;
    }
    const details = stored[`details:${entry.id}:${entry.translator}`];
    const row = document.createElement('article');
    row.className = entry.current ? 'entry current-entry' : 'entry';
    const link = document.createElement('a');
    link.className = 'watch';
    const target = playbackTarget(entry);
    const address = new URL(titleUrl(entry.url, stored, activeTab?.url));
    const resolveImport = entry.accountOnly && entry.imported && entry.season && Number.isInteger(entry.episode) && !entry.translator;
    if (resolveImport) address.searchParams.set('rezka_import', '1');
    if (target?.time) address.searchParams.set('rezka_resume', `${entry.translator}:${entry.season}:${entry.episode}:${target.time}`);
    if (target?.episode) address.hash = `t:${entry.translator}-s:${target.season}-e:${target.episode}`;
    const watchUrl = address.href;
    link.href = watchUrl;
    if (entry.posterUrl) {
      const poster = document.createElement('img');
      poster.className = 'poster';
      poster.width = 32;
      poster.height = 48;
      poster.alt = '';
      poster.loading = 'lazy';
      poster.decoding = 'async';
      poster.referrerPolicy = 'no-referrer';
      poster.src = entry.posterUrl;
      poster.onerror = () => { poster.remove(); link.classList.remove('with-poster'); };
      link.classList.add('with-poster');
      link.append(poster);
    }
    const heading = document.createElement('div');
    heading.className = 'heading';
    const title = document.createElement('strong');
    title.textContent = details?.title || cleanTitle(entry.title);
    title.title = title.textContent;
    if (entry.current && currentPage?.playing) {
      const current = document.createElement('span');
      current.className = 'current-play';
      current.title = 'Сейчас воспроизводится';
      current.setAttribute('aria-label', 'Сейчас воспроизводится');
      heading.append(current);
    }
    heading.append(title);
    const source = document.createElement('span');
    source.className = 'entry-source';
    source.textContent = entry.imported ? entry.localPage ? 'Локально + импорт' : 'Импорт' : 'Локально';
    source.title = entry.imported ? `Данные из «Досмотреть»${entry.linkError ? '. Ссылка: ' + entry.linkError : ''}` : 'Сохранено расширением';
    const completed = details ? details.projectCompleted : entry.projectCompleted;
    if (entry.year) {
      const year = document.createElement('span');
      year.className = 'title-meta';
      year.textContent = entry.year;
      heading.append(year);
    }
    if (entry.season && completed === true) {
      const status = document.createElement('span');
      status.className = 'title-meta';
      status.textContent = 'завершён';
      heading.append(status);
    }
    const voiceName = details?.translatorName ?? entry.translatorName;
    if (voiceName) {
      const voice = document.createElement('span');
      voice.className = 'voice';
      voice.textContent = voiceName;
      heading.append(voice);
    }
    const date = document.createElement('span');
    date.className = 'view-date';
    const viewedAt = entry.watchedAt || entry.updatedAt ? viewDate(entry.watchedAt || entry.updatedAt) : entry.dateLabel || '';
    date.textContent = viewedAt ? `Последний просмотр: ${viewedAt}` : '';
    const titleLine = document.createElement('div');
    titleLine.className = 'title-line';
    titleLine.append(heading);
    link.onclick = async event => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      await chrome.tabs.update(activeTab.id, { url: watchUrl });
      window.close();
    };
    link.append(titleLine);
    const progressLine = document.createElement('div');
    progressLine.className = 'progress-line';
    if (entry.season) {
      const episode = document.createElement('span');
      episode.className = 'episode';
      episode.textContent = `${entry.season} сезон · ${entry.episode ?? entry.episodeLabel ?? '—'} серия`;
      progressLine.append(episode);
    }
    const allWatched = !target && !remainingLabel(entry) && !entry.next && watchedAvailableEpisodes(entry);
    const importedWatched = entry.accountOnly && entry.imported && entry.season && !entry.next && !remainingLabel(entry);
    const watchedStatus = entry.listingRelease ? '' : allWatched ? '✓ Все серии просмотрены' : importedWatched ? '✓ Просмотрено' : '';
    if (!allWatched && !target?.episode && entry.duration > 0 && Number.isFinite(entry.time)) {
      const progress = document.createElement('progress');
      progress.max = entry.duration;
      progress.value = entry.time;
      progress.setAttribute('aria-label', 'Прогресс просмотра');
      const minutes = document.createElement('span');
      minutes.className = 'minutes';
      minutes.textContent = `${playbackClock(entry.time)} из ${Math.ceil(entry.duration / 60)} мин`;
      progressLine.append(progress, minutes);
    }
    const continuation = target?.episode ? `смотреть ${target.episode} серию`
      : target?.time ? `Продолжить с ${playbackClock(target.time)}` : remainingLabel(entry) || entry.next || watchedStatus
        || (entry.accountOnly && entry.imported ? 'Продолжить просмотр' : '');
    if (continuation) {
      const hint = document.createElement('div');
      hint.className = continuation === watchedStatus ? 'watched-status' : 'continuation';
      hint.title = target?.episode ? `${continuation} · ${target.season} сезон` : continuation;
      if (entry.nextUrl && !entry.translator && !resolveImport) {
        const target = new URL(titleUrl(entry.nextUrl, stored, activeTab?.url));
        if (providers.hdrezka.origins.includes(target.origin)) {
          hint.onclick = async event => {
            event.preventDefault();
            event.stopPropagation();
            await chrome.tabs.update(activeTab.id, { url: target.href });
            window.close();
          };
        }
      }
      if (target?.episode) {
        hint.classList.add('with-new');
        const badge = document.createElement('span');
        badge.className = 'new';
        badge.textContent = 'NEW';
        const label = document.createElement('span');
        label.textContent = continuation;
        hint.append(badge, ' ', label);
      } else {
        hint.textContent = continuation;
      }
      progressLine.append(hint);
    }
    if (progressLine.childElementCount) link.append(progressLine);
    const nextSeason = nextAvailableSeason(entry);
    if (entry.listingRelease && !target?.episode) {
      const { season, episode } = entry.listingRelease;
      const releaseHint = document.createElement('div');
      releaseHint.className = 'next-season';
      const badge = document.createElement('span');
      badge.className = 'new';
      badge.textContent = 'NEW';
      releaseHint.append(badge, ` Вышла новая серия · ${season} сезон, ${episode} серия`);
      link.append(releaseHint);
    } else if (nextSeason && target?.season !== nextSeason) {
      const seasonHint = document.createElement('div');
      seasonHint.className = 'next-season';
      seasonHint.textContent = `Доступен ${nextSeason} сезон`;
      link.append(seasonHint);
    }
    const edit = document.createElement('button');
    edit.textContent = 'Редактировать';
    edit.prepend(menuIcon('edit'));
    edit.title = 'Редактировать запись';
    edit.setAttribute('aria-label', `Редактировать: ${title.textContent}`);
    edit.onclick = () => {
      editing = entry;
      form.elements.title.value = title.textContent;
      form.elements.translatorName.value = voiceName || '';
      form.elements.season.value = entry.season || 1;
      form.elements.episode.value = entry.episode || 1;
      form.elements.minutes.value = (Math.floor(entry.time / 6) / 10).toFixed(1);
      form.elements.minutes.max = entry.duration / 60;
      form.elements.projectCompleted.value = completed == null ? '' : String(completed);
      document.querySelector('#episode-fields').hidden = !entry.season;
      editor.showModal();
    };
    const controls = document.createElement('div');
    controls.className = 'card-menu';
    controls.id = `card-menu-${entry.id}`;
    controls.setAttribute('popover', 'auto');
    const menu = document.createElement('button');
    menu.className = 'edit';
    menu.textContent = '⋯';
    menu.setAttribute('aria-label', `Действия: ${title.textContent}`);
    menu.setAttribute('popovertarget', controls.id);
    controls.addEventListener('beforetoggle', event => {
      if (event.newState !== 'open') return;
      const rect = menu.getBoundingClientRect();
      controls.style.right = `${Math.max(8, innerWidth - rect.right)}px`;
      controls.style.top = `${Math.max(8, Math.min(rect.bottom, innerHeight - 220))}px`;
    });
    controls.addEventListener('click', event => { if (event.target.closest('button')) controls.hidePopover(); });
    const mainActions = document.createElement('div');
    mainActions.className = 'menu-group';
    const libraryActions = document.createElement('div');
    libraryActions.className = 'menu-group';
    if (!entry.accountOnly) mainActions.append(edit);
    const historyButton = document.createElement('button');
    historyButton.textContent = 'История просмотра';
    historyButton.prepend(menuIcon('history'));
    historyButton.onclick = async () => {
      const dialog = document.querySelector('#viewing-history');
      document.querySelector('#viewing-title').textContent = title.textContent;
      const historyKey = `watch-history:${entry.id}`;
      const drawHistory = async () => {
        const sessions = ((await chrome.storage.local.get(historyKey))[historyKey] || [])
          .filter(session => !session.deleted).sort((a, b) => b.startedAt - a.startedAt);
        const formatDuration = seconds => {
          const total = Math.floor(seconds);
          const hours = Math.floor(total / 3600);
          const minutes = Math.floor(total % 3600 / 60);
          return hours ? `${hours} ч ${minutes} мин` : minutes ? `${minutes} мин` : `${total} сек`;
        };
        const total = sessions.reduce((sum, session) => sum + session.seconds, 0);
        document.querySelector('#viewing-summary').textContent = sessions.length ? `Всего просмотрено: ${formatDuration(total)}` : 'История просмотров пуста.';
        const list = document.querySelector('#viewing-list');
        list.replaceChildren();
        const groups = new Map();
        for (const session of sessions) {
          const date = new Date(session.startedAt).toLocaleDateString('ru-RU', { dateStyle: 'long' });
          const key = `${date}:${session.season}:${session.episode}`;
          if (!groups.has(key)) groups.set(key, { date, season: session.season, episode: session.episode, sessions: [] });
          groups.get(key).sessions.push(session);
        }
        for (const group of groups.values()) {
          const section = document.createElement('section');
          section.className = 'viewing-group';
          const heading = document.createElement('div');
          heading.className = 'viewing-group-title';
          const label = document.createElement('strong');
          label.textContent = group.season ? `${group.season} сезон · ${group.episode} серия` : 'Фильм';
          const date = document.createElement('span');
          date.textContent = group.date;
          heading.append(label, date);
          section.append(heading);
          for (const session of group.sessions) {
            const item = document.createElement('div');
            item.className = 'viewing-item';
            const link = document.createElement('a');
            const address = new URL(titleUrl(session.url, stored, activeTab?.url));
            address.searchParams.set('rezka_resume', `${session.translator}:${session.season}:${session.episode}:${Math.floor(session.time)}`);
            link.href = address.href;
            link.textContent = `${new Date(session.startedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })} · ${session.startTime == null ? `позиция ${playbackClock(session.time)}` : `${playbackClock(session.startTime)} → ${playbackClock(session.time)}`}`;
            if (session.translatorName) {
              const detail = document.createElement('small');
              detail.textContent = session.translatorName;
              link.append(detail);
            }
            link.onclick = async event => {
              if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              await chrome.tabs.update(activeTab.id, { url: address.href });
              window.close();
            };
            const duration = document.createElement('span');
            duration.className = 'viewing-time';
            duration.textContent = formatDuration(session.seconds);
            const remove = document.createElement('button');
            remove.className = 'viewing-remove';
            remove.title = 'Удалить запись';
            remove.setAttribute('aria-label', `Удалить запись за ${date.textContent}, ${link.textContent}`);
            remove.append(menuIcon('trash'));
            remove.onclick = async () => {
              remove.disabled = true;
              const result = await chrome.runtime.sendMessage({ type: 'rezka:delete-viewing', id: entry.id, sessionId: session.id });
              if (!result.ok) { message.textContent = result.error; remove.disabled = false; return; }
              await drawHistory();
            };
            item.append(link, duration, remove);
            section.append(item);
          }
          list.append(section);
        }
      };
      await drawHistory();
      dialog.showModal();
    };
    mainActions.append(historyButton);
    if (canSaveToAccount(entry)) {
      const save = document.createElement('button');
      save.textContent = 'Сохранить в аккаунт';
      save.prepend(menuIcon('save'));
      save.onclick = () => { void action({ type: 'rezka:sync-entry', key: entry.key, tabId: activeTab.id }); };
      mainActions.append(save);
    }
    const favorite = document.createElement('button');
    favorite.textContent = entry.favorite ? 'Убрать звезду' : 'В избранное';
    favorite.prepend(menuIcon('favorite'));
    favorite.title = entry.favorite ? 'Убрать звезду' : 'В избранное';
    favorite.setAttribute('aria-label', favorite.title);
    favorite.setAttribute('aria-pressed', String(entry.favorite));
    favorite.onclick = async () => {
      entry.favorite = !entry.favorite;
      favorite.textContent = entry.favorite ? 'Убрать звезду' : 'В избранное';
      favorite.prepend(menuIcon('favorite'));
      favorite.title = favorite.textContent;
      favorite.setAttribute('aria-label', favorite.title);
      favorite.setAttribute('aria-pressed', String(entry.favorite));
      updateFavoriteBadge();
      try {
        await chrome.storage.local.set({ [`library:${entry.id}`]: { ...stored[`library:${entry.id}`], ...(entry.current && currentPage?.title ? { entry: currentPage } : {}), favorite: entry.favorite } });
      } finally { await render(); }
    };
    libraryActions.append(favorite);
    const states = entry.libraryState === 'active' ? [['archived', 'В архив'], ['hidden', 'Скрыть']] : [['active', { uninterested: 'Убрать из «Неинтересно»', archived: 'Достать из архива', hidden: 'Показать снова' }[entry.libraryState] || 'Показывать в библиотеке']];
    if (entry.libraryState !== 'uninterested') states.push(['uninterested', 'Неинтересно']);
    for (const [state, label] of states) {
      const button = document.createElement('button');
      button.textContent = label;
      button.prepend(menuIcon(state));
      button.onclick = async () => {
        await chrome.storage.local.set({ [`library:${entry.id}`]: { ...stored[`library:${entry.id}`], entry: entry.current && currentPage?.title ? currentPage : entry, state } });
        await render();
      };
      libraryActions.append(button);
    }
    const trash = document.createElement('button');
    trash.textContent = 'В корзину';
    trash.prepend(menuIcon('trash'));
    trash.className = 'menu-trash';
    trash.onclick = () => { void action({ type: 'rezka:trash', entry }); };
    if (mainActions.childElementCount) controls.append(mainActions);
    controls.append(libraryActions, trash, source);
    if (providers[entry.provider]) {
      const provider = document.createElement('span');
      provider.className = 'menu-provider';
      provider.textContent = `Источник: ${providers[entry.provider].name}`;
      controls.append(provider);
    }
    if (viewedAt) controls.append(date);
    row.append(link, menu, controls);
    function updateFavoriteBadge() {
      row.querySelector('.favorite-badge')?.remove();
      if (!entry.favorite) return;
      const star = document.createElement('span');
      star.className = entry.posterUrl ? 'favorite-badge on-poster' : 'favorite-badge';
      star.textContent = '★';
      star.title = 'В избранном';
      star.setAttribute('aria-label', 'В избранном');
      row.append(star);
    }
    updateFavoriteBadge();
    nextCards.set(entry.id, { row, watchedAt: entry.watchedAt });
    rows.push(row);
  }
  catalogSnapshot.cards = nextCards;
  updateCatalogRows(history, rows, query !== renderedQuery && !reducedMotion.matches);
  renderedQuery = query;
}

function updateCatalogRows(history, rows, animate) {
  const previous = [...history.children];
  if (previous.length === rows.length && previous.every((row, index) => row === rows[index])) return;

  const nextRows = new Set(rows);
  const previousTops = new Map();
  if (animate) {
    const main = history.parentElement;
    const top = main.scrollTop;
    const bottom = top + main.clientHeight;
    for (const row of previous) {
      const offset = row.offsetTop;
      if (offset >= bottom) break;
      if (nextRows.has(row) && offset + row.offsetHeight > top) {
        previousTops.set(row, row.getBoundingClientRect().top);
      }
    }
    for (const animation of cardAnimations) {
      const row = animation.effect.target;
      if (nextRows.has(row) && !previousTops.has(row)) previousTops.set(row, row.getBoundingClientRect().top);
    }
  }
  for (const animation of cardAnimations) animation.cancel();
  cardAnimations.clear();

  for (const row of previous) {
    if (!nextRows.has(row)) row.remove();
  }
  let next = history.firstElementChild;
  for (const row of rows) {
    if (row === next) next = next.nextElementSibling;
    else history.insertBefore(row, next);
  }

  const moves = [...previousTops].map(([row, top]) => [row, top - row.getBoundingClientRect().top]);
  for (const [row, distance] of moves) {
    if (Math.abs(distance) < 1) continue;
    const animation = row.animate(
      [{ transform: `translateY(${distance}px)` }, { transform: 'none' }],
      { duration: 180, easing: 'ease-out' }
    );
    cardAnimations.add(animation);
    animation.onfinish = () => cardAnimations.delete(animation);
  }
}

document.querySelector('#export').onclick = async () => {
  const stored = await chrome.storage.local.get(null);
  const state = { ...stored, theme: stored.theme || localStorage.getItem('theme') || 'auto' };
  const url = URL.createObjectURL(await encodeBackup(state));
  const link = document.createElement('a'); link.href = url;
  link.download = `rezka-progress-${new Date().toISOString().slice(0, 10)}.json.gz`;
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
  message.textContent = 'Полная резервная копия сохранена.';
};
document.querySelector('#import').onclick = () => document.querySelector('#backup').click();
document.querySelector('#backup').onchange = async event => {
  const file = event.target.files[0]; if (!file) return;
  try { await action({ type: 'rezka:import', backup: await decodeBackup(file) }); }
  catch (error) { message.textContent = `Импорт не выполнен: ${error.message}`; }
  event.target.value = '';
};
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && Object.keys(changes).some(key => ['progress:', 'details:', 'library:', 'accountHistory', 'poster:', 'page:', 'provider:', 'releases:'].some(prefix => key.startsWith(prefix)))) void render();
});
void chrome.runtime.sendMessage({ type: 'rezka:normalize-urls' }).then(() => render());

document.querySelector('#close-viewing-history').onclick = () => document.querySelector('#viewing-history').close();
document.querySelector('#cancel').onclick = () => editor.close();
form.onsubmit = async event => {
  event.preventDefault();
  const result = await chrome.runtime.sendMessage({
    type: 'rezka:edit', key: editing.key,
    title: form.elements.title.value.trim(),
    translatorName: form.elements.translatorName.value.trim(),
    season: editing.season ? form.elements.season.valueAsNumber : 0,
    episode: editing.season ? form.elements.episode.valueAsNumber : 0,
    time: form.elements.minutes.valueAsNumber * 60,
    projectCompleted: form.elements.projectCompleted.value === '' ? null : form.elements.projectCompleted.value === 'true'
  });
  if (!result.ok) { message.textContent = result.error; editor.close(); return; }
  editor.close();
  await render();
};
document.querySelector('#delete').onclick = async () => {
  await action({ type: 'rezka:trash', entry: editing });
  editor.close();
};

document.querySelector('#read-account').onclick = async () => {
  const button = document.querySelector('#read-account');
  button.disabled = true;
  try {
    if (!activeTab?.url || new URL(activeTab.url).pathname !== '/continue/' || activeTab.incognito) throw Error('Открой «Досмотреть» в обычной вкладке сайта.');
    const result = await chrome.tabs.sendMessage(activeTab.id, { type: 'rezka:read-continue' });
    if (!result?.ok) throw Error(result?.error || 'Обнови вкладку сайта после обновления расширения.');
    await render();
    message.textContent = `Прочитано записей: ${result.count}. Локальный прогресс сохранён отдельно.`;
  } catch (error) { message.textContent = error.message; }
  finally { button.disabled = false; }
};

const settings = document.querySelector('#settings');
const versionLabel = document.querySelector('#extension-version');
versionLabel.textContent = `v${chrome.runtime.getManifest().version}`;
const shortDate = date => date.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const syncDate = (timestamp, showToday = false) => {
  const date = new Date(timestamp);
  const now = new Date();
  const time = date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === now.toDateString()) return showToday ? `Сегодня, ${time}` : time;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return `Вчера, ${time}`;
  const day = date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', ...(date.getFullYear() !== now.getFullYear() && { year: '2-digit' }) });
  return `${day}, ${time}`;
};
fetch(chrome.runtime.getURL('build-info.json')).then(response => response.json()).then(({ commitDate, updatedAt, version, local }) => {
  if (local && version !== chrome.runtime.getManifest().version) {
    document.querySelector('#extension-date').textContent = '· обновите расширение';
    return;
  }
  const date = local ? updatedAt : commitDate;
  if (date) document.querySelector('#extension-date').textContent = `· ${shortDate(new Date(date))}`;
  versionLabel.title = local ? 'Время обновления локальных файлов' : 'Дата коммита релиза';
}).catch(() => {});
const syncCard = document.querySelector('#sync-folder-card');
const syncStatus = document.querySelector('#sync-folder-status');
const syncDetail = document.querySelector('#sync-folder-detail');
const syncPrimary = document.querySelector('#sync-folder-primary');
const syncMore = document.querySelector('#sync-folder-more');
const syncMenu = document.querySelector('#sync-folder-menu');
const syncInfo = document.querySelector('#sync-folder-info');
const syncChoose = document.querySelector('#sync-folder-choose');
const syncReset = document.querySelector('#sync-folder-reset');
let syncState = {};
let syncBusy = false;

function renderSyncFolder() {
  const { enabled, folder, lastWrittenAt, backupWrittenAt, backupIssue } = syncState;
  const issue = syncState.issue ?? (enabled && !folder ? 'missing' : null);
  const ready = lastWrittenAt && backupWrittenAt;
  const state = syncBusy ? 'pending' : issue || backupIssue ? 'error' : !enabled ? 'off' : ready ? 'active' : 'pending';
  syncCard.dataset.state = state;
  syncStatus.textContent = syncBusy ? 'Обновление…' : issue ? syncFolderIssues[issue][0]
    : backupIssue ? 'Проверь копию' : !enabled ? folder ? 'На паузе' : 'Выключена' : ready ? 'Включена' : 'Ожидает записи';
  const latest = Math.max(lastWrittenAt || 0, backupWrittenAt || 0);
  if (latest) syncStatus.textContent += ` (${syncDate(latest)})`;
  syncStatus.title = latest ? 'Последняя успешная запись списка или автокопии' : '';
  syncDetail.textContent = issue ? syncFolderIssues[issue][1] : backupIssue ? folderBackupIssues[backupIssue] : !enabled && !folder
    ? 'Сохраняет историю и короткий список для iPhone в выбранную папку.' : '';
  syncDetail.hidden = !syncDetail.textContent;
  const choose = !folder || issue === 'missing';
  const recovery = !issue && backupIssue === 'existing';
  const action = choose ? 'choose' : issue === 'permission' || recovery ? 'authorize' : enabled ? 'retry' : 'enable';
  syncPrimary.textContent = recovery ? 'Восстановить'
    : { choose: 'Включить', authorize: 'Разрешить доступ', retry: 'Повторить', enable: 'Возобновить' }[action];
  syncPrimary.onclick = () => { void changeSyncFolder(action); };
  syncPrimary.hidden = enabled && !!folder && !issue && !backupIssue;
  for (const [id, writtenAt] of [['list', lastWrittenAt], ['backup', backupWrittenAt]]) {
    const record = document.querySelector(`#sync-folder-${id}-record`);
    record.hidden = !writtenAt;
    record.querySelector('strong').textContent = writtenAt ? syncDate(writtenAt, true) : '';
  }
  syncInfo.hidden = !latest;
  syncChoose.hidden = choose;
  syncReset.hidden = !folder && !enabled && issue !== 'reset';
  syncMore.hidden = syncReset.hidden;
  syncPrimary.disabled = syncMore.disabled = syncBusy;
}

async function changeSyncFolder(action) {
  syncMenu.hidePopover();
  syncBusy = true;
  renderSyncFolder();
  try {
    if (action === 'choose' || action === 'authorize') {
      await chrome.tabs.create({ url: chrome.runtime.getURL(`sync-folder-setup.html?mode=${action}`) });
      return;
    }
    const result = await chrome.runtime.sendMessage({ type: 'rezka:sync-folder', action });
    if (!result.ok) throw Error(result.error);
    syncState = result.state;
    if (action === 'reset' && !syncState.issue) {
      await chrome.tabs.create({ url: chrome.runtime.getURL('sync-folder-setup.html?mode=reset') });
    }
  } catch {
    syncState = { ...syncState, issue: 'background' };
  } finally {
    syncBusy = false;
    renderSyncFolder();
  }
}

syncMenu.addEventListener('beforetoggle', event => {
  if (event.newState !== 'open') return;
  const { bottom, right } = syncMore.getBoundingClientRect();
  syncMenu.style.right = `${Math.max(8, innerWidth - right)}px`;
  syncMenu.style.top = `${Math.max(8, Math.min(bottom + 4, innerHeight - 190))}px`;
});
settings.addEventListener('close', () => syncMenu.hidePopover());
syncChoose.onclick = () => { void changeSyncFolder('choose'); };
syncReset.onclick = () => { void changeSyncFolder('reset'); };
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[syncFolderKey]) return;
  syncState = syncFolderState(changes[syncFolderKey].newValue);
  renderSyncFolder();
});
renderSyncFolder();
document.querySelector('#open-settings').onclick = async () => {
  syncState = syncFolderState((await chrome.storage.local.get(syncFolderKey))[syncFolderKey]);
  renderSyncFolder();
  settings.showModal();
};
document.querySelector('#close-settings').onclick = () => settings.close();
const searchToggle = document.querySelector('#toggle-search');
const searchBox = document.querySelector('.catalog-tools');
const searchInput = document.querySelector('#search');
const keyboardToggle = document.querySelector('#toggle-search-keyboard');
const searchKeyboard = document.querySelector('#search-keyboard');
const searchKeyEnter = document.querySelector('#search-key-enter');
const searchKeyCharacters = document.querySelector('#search-key-characters');
const searchKeyLanguage = document.querySelector('#search-key-language');
const searchKeyNumbers = document.querySelector('#search-key-numbers');
const searchKeyDelete = document.querySelector('#search-key-delete');
const searchLayouts = {
  ru: ['йцукенгшщзхъ', 'фывапролджэ', 'ячсмитьбюё'],
  en: ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'],
  numbers: ['1234567890', '-/:;()&@', '.,?!\'"']
};
let searchLanguage = 'ru';
let searchNumbers = false;
const recentSearches = document.querySelector('#recent-searches');
let recentQueries = JSON.parse(localStorage.getItem('recentSearches') || '[]');
function renderSearchKeys() {
  const layout = searchNumbers ? 'numbers' : searchLanguage;
  const rows = searchLayouts[layout].map(characters => {
    const row = document.createElement('div');
    row.className = 'search-key-row';
    for (const character of characters) {
      const key = document.createElement('button');
      key.type = 'button';
      key.value = character;
      key.textContent = character;
      row.append(key);
    }
    return row;
  });
  rows.at(-1).append(searchKeyDelete);
  searchKeyCharacters.replaceChildren(...rows);
  searchKeyboard.dataset.layout = layout;
  const russian = searchLanguage === 'ru';
  searchKeyLanguage.textContent = russian ? 'EN' : 'РУ';
  searchKeyLanguage.setAttribute('aria-label', russian ? 'Английская раскладка' : 'Русская раскладка');
  searchKeyNumbers.textContent = searchNumbers ? (russian ? 'АБВ' : 'ABC') : '123';
  searchKeyNumbers.setAttribute('aria-label', searchNumbers ? 'Буквы' : 'Цифры и символы');
}
function setSearchKeyboardVisible(visible) {
  searchKeyboard.hidden = !visible;
  keyboardToggle.setAttribute('aria-expanded', String(visible));
}
renderSearchKeys();
keyboardToggle.onmousedown = searchKeyboard.onmousedown = event => event.preventDefault();
keyboardToggle.onclick = () => setSearchKeyboardVisible(searchKeyboard.hidden);
searchKeyboard.onclick = event => {
  const key = event.target.closest('button');
  if (!key) return;
  if (key === searchKeyNumbers) {
    searchNumbers = !searchNumbers;
    renderSearchKeys();
    return;
  }
  if (key === searchKeyLanguage) {
    searchLanguage = searchLanguage === 'ru' ? 'en' : 'ru';
    searchNumbers = false;
    renderSearchKeys();
    return;
  }
  searchInput.focus();
  if (key === searchKeyEnter) {
    rememberSearch();
    setSearchKeyboardVisible(false);
    return;
  }
  const { selectionStart, selectionEnd, value } = searchInput;
  const start = key.value || selectionStart !== selectionEnd
    ? selectionStart
    : value.slice(0, selectionStart).replace(/.$/u, '').length;
  if (!key.value && start === selectionEnd) return;
  searchInput.setRangeText(key.value, start, selectionEnd, 'end');
  searchInput.dispatchEvent(new Event('input', { bubbles: true }));
};
function rememberSearch() {
  const query = searchInput.value.trim();
  if (!query) return;
  recentQueries = [query, ...recentQueries.filter(item => item.toLocaleLowerCase() !== query.toLocaleLowerCase())].slice(0, 3);
  localStorage.setItem('recentSearches', JSON.stringify(recentQueries));
}
function showRecentSearches() {
  recentSearches.replaceChildren();
  recentSearches.hidden = searchBox.inert || !!searchInput.value.trim() || !recentQueries.length;
  if (recentSearches.hidden) return;
  recentSearches.append('Недавние:');
  for (const query of recentQueries) {
    const button = document.createElement('button');
    button.textContent = query;
    button.title = query;
    button.onmousedown = event => event.preventDefault();
    button.onclick = () => { searchInput.value = query; searchInput.focus(); showRecentSearches(); scheduleCatalogRender(); };
    recentSearches.append(button);
  }
}
function toggleSearch(restoreFocus = true) {
  const open = searchBox.inert;
  searchBox.inert = !open;
  searchToggle.setAttribute('aria-expanded', String(open));
  searchToggle.title = open ? 'Закрыть поиск' : 'Поиск';
  searchToggle.setAttribute('aria-label', searchToggle.title);
  if (open) searchInput.focus();
  else {
    setSearchKeyboardVisible(false);
    rememberSearch();
    searchInput.value = '';
    scheduleCatalogRender();
    if (restoreFocus) searchToggle.focus();
  }
  showRecentSearches();
}
searchToggle.onclick = () => toggleSearch();
for (const tab of document.querySelectorAll('[data-library-view]')) {
  tab.onclick = () => {
    libraryView = tab.dataset.libraryView;
    if (searchBox.inert) scheduleCatalogRender();
    else toggleSearch(false);
  };
}
searchInput.oninput = () => { showRecentSearches(); scheduleCatalogRender(); };
searchInput.onkeydown = event => {
  if (event.key === 'Enter') { event.preventDefault(); rememberSearch(); }
};
for (const area of [searchBox, searchKeyboard, recentSearches]) {
  area.onkeydown = event => {
    if (event.key === 'Escape') { event.preventDefault(); toggleSearch(); }
  };
  area.onfocusout = event => {
    const next = event.relatedTarget;
    if (searchBox.inert || next === searchToggle || searchBox.contains(next) || searchKeyboard.contains(next) || recentSearches.contains(next)) return;
    if (searchInput.value.trim()) rememberSearch();
    else toggleSearch(false);
  };
}


document.querySelector('#delete-account-history').onclick = () => { void action({ type: 'rezka:delete-account-history' }); };
const providerList = document.querySelector('#providers');
for (const [providerId, provider] of Object.entries(providers)) {
  const card = document.createElement('details');
  card.className = 'provider-card';
  const summary = document.createElement('summary');
  summary.textContent = `${provider.name} · ${provider.origins.length} зеркал`;
  const content = document.createElement('div');
  content.className = 'provider-content';
  const features = document.createElement('ul');
  features.className = 'provider-features';
  features.setAttribute('aria-label', 'Возможности');
  for (const feature of provider.features) {
    const tag = document.createElement('li');
    tag.textContent = feature;
    features.append(tag);
  }
  const mirrors = document.createElement('ul');
  mirrors.className = 'provider-mirrors';
  for (const origin of provider.origins) {
    const mirror = document.createElement('li');
    mirror.textContent = new URL(origin).hostname;
    mirrors.append(mirror);
  }
  const mirrorLabel = document.createElement('label');
  mirrorLabel.className = 'mirror-setting';
  mirrorLabel.textContent = 'Основное зеркало';
  const mirrorSelect = document.createElement('select');
  mirrorSelect.add(new Option('Авто — последнее открытое', 'auto'));
  for (const origin of provider.origins) mirrorSelect.add(new Option(new URL(origin).hostname, origin));
  const configKey = `provider:${providerId}`;
  void chrome.storage.local.get(configKey).then(stored => { mirrorSelect.value = stored[configKey]?.mirror || 'auto'; });
  mirrorSelect.onchange = async () => {
    const stored = await chrome.storage.local.get(configKey);
    await chrome.storage.local.set({ [configKey]: { ...stored[configKey], mirror: mirrorSelect.value } });
    await render();
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[configKey]) mirrorSelect.value = changes[configKey].newValue?.mirror || 'auto';
  });
  mirrorLabel.append(mirrorSelect);
  content.append(mirrorLabel, features, mirrors);
  const providerActions = document.querySelector(`#${providerId}-actions`);
  if (providerActions) {
    providerActions.hidden = false;
    content.append(providerActions);
  }
  card.append(summary, content);
  providerList.append(card);
}


const trashDialog = document.querySelector('#trash');
const trashMessage = document.querySelector('#trash-message');
async function renderTrash() {
  const stored = await chrome.storage.local.get(null);
  const entries = catalogTitles(stored).filter(entry => entry.libraryState === 'trash');
  const list = document.querySelector('#trash-list');
  list.replaceChildren();
  if (!entries.length) list.textContent = 'Корзина пуста.';
  for (const entry of entries) {
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = entry.id;
    label.append(checkbox, document.createTextNode(entry.title));
    list.append(label);
  }
  document.querySelector('#restore-trash').disabled = !entries.length;
}
document.querySelector('#open-trash').onclick = async () => {
  trashMessage.textContent = '';
  await renderTrash();
  trashDialog.showModal();
};
document.querySelector('#close-trash').onclick = () => trashDialog.close();
document.querySelector('#restore-trash').onclick = async () => {
  const ids = Array.from(document.querySelectorAll('#trash-list input:checked')).map(input => Number(input.value));
  if (!ids.length) return;
  message.textContent = '';
  await action({ type: 'rezka:restore-trash', ids }, trashMessage);
  await renderTrash();
};
