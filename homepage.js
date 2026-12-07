(() => {
  const style = document.createElement('style');
  style.textContent = `
    .rezka-progress-in-library { outline: 2px solid #d62828 !important; outline-offset: -2px; }
    .rezka-progress-uninterested { opacity: .35 !important; filter: grayscale(1) !important; }
    .b-seriesupdate__block_list_item:has(.rezka-progress-menu) { position: relative; }
    .b-seriesupdate__block_list_item:has(.rezka-progress-menu)::after { content: ''; position: absolute; left: 100%; top: 0; width: 32px; height: 100%; }
    .rezka-progress-menu { position: absolute; left: calc(100% + 6px); top: 50%; transform: translateY(-50%); width: 26px; height: 26px; font: 14px system-ui; color: #555; background: #fff; border: 1px solid #bbb; border-radius: 4px; cursor: pointer; opacity: 0; pointer-events: none; z-index: 1; }
    .b-seriesupdate__block_list_item:hover .rezka-progress-menu,
    .rezka-progress-menu:focus { opacity: 1; pointer-events: auto; }
  `;
  document.head.append(style);

  let stored = {};
  const reported = new Map();

  function addMenu(row, link, id) {
    const library = stored[`library:${id}`] || {};
    const state = library.state || 'active';
    const labels = [['', '⋯'], ['active', '↩ ' + ({ uninterested: 'Убрать из «Неинтересно»', archived: 'Достать из архива', hidden: 'Показать снова', trash: 'Восстановить из корзины' }[state] || 'Показывать в библиотеке')], ['favorite', library.favorite ? '☆ Убрать из избранного' : '★ В избранное'], ['archived', '📦 В архив'], ['hidden', '🙈 Скрыть'], ['uninterested', '👎 Неинтересно']];
    const existing = row.querySelector('.rezka-progress-menu');
    if (existing) {
      for (const option of existing.options) {
        const label = labels.find(([value]) => value === option.value)[1];
        if (option.textContent !== label) option.textContent = label;
        option.hidden = option.value === state;
        option.disabled = option.hidden;
      }
      return;
    }
    const menu = document.createElement('select');
    menu.className = 'rezka-progress-menu';
    menu.setAttribute('aria-label', `Действия: ${link.textContent.trim()}`);
    for (const [value, label] of labels) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      option.hidden = value === state;
      option.disabled = option.hidden;
      menu.append(option);
    }
    for (const event of ['click', 'mousedown', 'pointerdown', 'keydown']) menu.addEventListener(event, event => event.stopPropagation());
    menu.addEventListener('change', async event => {
      event.stopPropagation();
      const value = menu.value;
      menu.value = '';
      if (!value) return;
      const key = `library:${id}`;
      const previous = stored[key] || {};
      const entry = previous.entry || { id, title: link.textContent.trim(), url: new URL(link.href, location.origin).pathname };
      try {
        await chrome.storage.local.set({ [key]: { ...previous, entry, ...(value === 'favorite' ? { favorite: !previous.favorite } : { state: value }) } });
      } catch (error) { menu.title = error.message; }
    });
    row.append(menu);
  }

  function highlight() {
    const watched = new Set((stored.accountHistory?.entries || []).map(entry => entry.id));
    const releases = [];
    for (const [key, entry] of Object.entries(stored)) {
      if (key.startsWith('progress:') && entry.time > 0) watched.add(entry.id);
    }
    for (const row of document.querySelectorAll('.b-seriesupdate__block_list_item, .b-content__inline_item')) {
      const link = row.querySelector('a[href]');
      if (!link) continue;
      const path = new URL(link.href, location.origin).pathname;
      const id = Number(path.match(/^\/(?:series|films|cartoons|animation)\/[^/]+\/(\d+)-/)?.[1]);
      const timeline = row.matches('.b-seriesupdate__block_list_item');
      const state = stored[`library:${id}`]?.state || 'active';
      const info = row.querySelector('.b-content__inline_item-cover .info')?.textContent || '';
      const release = timeline ? row.querySelector('.cell-2')?.textContent || '' : '';
      const season = Number(timeline ? row.querySelector('.season')?.textContent.match(/\d+/)?.[0] : info.match(/(\d+)\s+сезон/)?.[1]);
      const episode = Number(timeline ? release.match(/^\s*(\d+)\s+сери/)?.[1] : info.match(/(\d+)\s+сери/)?.[1]);
      const voice = timeline && (row.querySelector('.cell-2 i')?.textContent || release.match(/(\(.+\))\s*$/)?.[1])?.trim().replace(/^\((.*)\)$/, '$1').trim();
      const isFilm = !timeline && path.startsWith('/films/');
      const newEpisode = !isFilm && state === 'active' && RezkaParser.hasNewEpisode(stored, id, season, episode, voice);
      row.classList.toggle('rezka-progress-in-library', state === 'active' && (isFilm ? watched.has(id) : newEpisode));
      row.classList.toggle('rezka-progress-uninterested', stored[`library:${id}`]?.state === 'uninterested');
      if (timeline && id) addMenu(row, link, id);
      if (newEpisode) {
        const previous = reported.get(id) || stored[`releases:${id}:listing`];
        if (!previous || season > previous.season || season === previous.season && episode > previous.episode) {
          const release = { id, season, episode };
          reported.set(id, release);
          releases.push(release);
        }
      }
    }
    if (releases.length) void chrome.runtime.sendMessage({ type: 'rezka:save-listing-releases', releases }).catch(() => {
      for (const release of releases) if (reported.get(release.id) === release) reported.delete(release.id);
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    for (const [key, change] of Object.entries(changes)) {
      if (change.newValue === undefined) delete stored[key];
      else stored[key] = change.newValue;
    }
    highlight();
  });

  void chrome.storage.local.get(null).then(values => {
    stored = values;
    highlight();
    new MutationObserver(highlight).observe(document.body, { childList: true, subtree: true });
  });
})();
