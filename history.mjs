export function cleanTitle(title) {
  return title.replace(/\s+(?:смотреть\s+онлайн|смотреть\s+все|в\s+озвучке|\d+\s+сезон).*$/iu, '')
    .replace(/\s*[-–|]\s*(?:HDRezka|Rezka).*$/iu, '').trim();
}

export const providers = { hdrezka: { name: 'HDRezka', features: ['Карточки', 'Постеры', 'Озвучки', 'Прогресс', 'Импорт «Досмотреть»', 'Сохранение в аккаунт'], origins: ['https://hdrezka-home.tv', 'https://rezka.ag', 'https://www.rezka.ag', 'https://hdrezka.mn', 'https://rezka.si'] } };
export const origins = new Set(providers.hdrezka.origins);
export function providerFor(url) {
  if (typeof url === 'string' && url.startsWith('/') && !url.startsWith('//')) return 'hdrezka';
  return Object.entries(providers).find(([, provider]) => provider.origins.includes(new URL(url).origin))?.[0] || null;
}
export function canSaveToAccount(entry) {
  return !entry.accountOnly && entry.season > 0 && entry.time > 0 && entry.duration > 0 && providerFor(entry.url) === 'hdrezka';
}

export function latestTitles(entries) {
  const latest = new Map();
  for (const entry of entries) {
    const id = entry.id || Number(entry.key.split(':')[1]);
    if (!latest.has(id) || latest.get(id).updatedAt < entry.updatedAt) latest.set(id, entry);
  }
  return [...latest.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function pendingTitles(entries, origin) {
  if (!origins.has(origin)) return [];
  return latestTitles(entries.filter(entry => providerFor(entry.url) === 'hdrezka'))
    .filter(entry => ['guest', 'import', 'cloud'].includes(entry.source) && entry.sync?.state !== 'saved')
    .sort((a, b) => a.updatedAt - b.updatedAt);
}

export function mergeBackup(backup, stored, source = 'import') {
  if (backup.format !== 'rezka-progress' || backup.version !== 1 || !Array.isArray(backup.entries)) throw Error('Неподдерживаемый формат копии.');
  const updates = {};
  for (const entry of backup.entries) {
    const match = typeof entry.key === 'string' && entry.key.match(/^progress:(\d+):(\d+):(\d+):(\d+)$/);
    const url = new URL(entry.url, providers.hdrezka.origins[0]);
    if (!match || !origins.has(url.origin) || !Number.isFinite(entry.time) || entry.time < 0
      || !Number.isFinite(entry.duration) || entry.duration <= 0 || !Number.isFinite(entry.updatedAt)
      || typeof entry.title !== 'string') throw Error('Некорректная запись. Импорт отменён.');
    const previous = updates[entry.key] || stored[entry.key];
    if (previous && previous.updatedAt >= entry.updatedAt) continue;
    updates[entry.key] = {
      key: entry.key, id: Number(match[1]), translator: Number(match[2]), season: Number(match[3]), episode: Number(match[4]),
      title: entry.title, url: url.href, time: entry.time, duration: entry.duration,
      updatedAt: entry.updatedAt, completed: entry.completed === true,
      availableEpisodes: Array.isArray(entry.availableEpisodes) ? entry.availableEpisodes.filter(value => typeof value === 'string' && /^\d+:\d+$/.test(value)) : [],
      translatorName: typeof entry.translatorName === 'string' ? entry.translatorName : null,
      posterUrl: typeof entry.posterUrl === 'string' ? entry.posterUrl : null,
      year: typeof entry.year === 'string' ? entry.year : null,
      projectCompleted: typeof entry.projectCompleted === 'boolean' ? entry.projectCompleted : null,
      seasonEpisodeCount: Number.isInteger(entry.seasonEpisodeCount) ? entry.seasonEpisodeCount : null,
      remainingEpisodes: Number.isInteger(entry.remainingEpisodes) ? entry.remainingEpisodes : null,
      source, sync: { state: 'pending', message: 'Восстановлено локально; отправка в аккаунт — по кнопке' }
    };
  }
  return updates;
}

export function viewDate(timestamp, now = new Date()) {
  const date = new Date(timestamp);
  if (date.toDateString() === now.toDateString()) return 'Сегодня';
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Вчера';
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

export function remainingLabel(entry) {
  if (!entry.season || !Number.isInteger(entry.remainingEpisodes)) return '';
  if (entry.remainingEpisodes <= 0) return '';
  const word = { one: 'серию', few: 'серии', many: 'серий', other: 'серии' }[new Intl.PluralRules('ru').select(entry.remainingEpisodes)];
  return `Ещё ${entry.remainingEpisodes} ${word} ${entry.season === 2 ? 'во' : 'в'} ${entry.season} сезоне`;
}

export function nextAvailableSeason(entry) {
  if (!entry.season || !entry.availableEpisodes?.length) return null;
  const seasons = entry.availableEpisodes.map(value => Number(value.split(':')[0])).filter(season => season > entry.season);
  return seasons.length ? Math.min(...seasons) : null;
}

export function isLaterEpisode(episode, previous) {
  return episode.season > previous.season || episode.season === previous.season && episode.episode > previous.episode;
}

export function playbackTarget(entry) {
  if (entry.accountOnly || !Number.isFinite(entry.time) || !(entry.duration > 0)) return null;
  const finished = entry.completed || entry.time >= entry.duration * 0.95;
  const next = finished && entry.season && entry.availableEpisodes?.map(value => value.split(':').map(Number))
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .find(([season, episode]) => season > entry.season || season === entry.season && episode > entry.episode);
  if (next) return { season: next[0], episode: next[1] };
  if (!finished && entry.time > 0) return { time: entry.time };
  return null;
}

export function watchedAvailableEpisodes(entry) {
  return !entry.accountOnly && entry.season > 0 && entry.duration > 0
    && (entry.completed || entry.time >= entry.duration * 0.95)
    && entry.availableEpisodes?.includes(`${entry.season}:${entry.episode}`)
    && !playbackTarget(entry);
}

export function playbackClock(seconds) {
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return `${hours ? `${hours}:` : ''}${hours ? String(minutes).padStart(2, '0') : minutes}:${String(total % 60).padStart(2, '0')}`;
}

// Account metadata enriches a title; playback identity always comes from local progress.
export function catalogTitles(stored, current = null) {
  const catalog = new Map((stored.accountHistory?.entries || []).map(entry => [entry.id, { ...entry, accountOnly: true, imported: true }]));
  for (const [key, page] of Object.entries(stored)) {
    if (!key.startsWith('page:')) continue;
    const account = catalog.get(page.id);
    if (account) {
      const voices = page.translators?.filter(voice => voice.name === account.translatorName) || [];
      const translator = account.translatorName ? voices.length === 1 ? voices[0].id : page.translatorName === account.translatorName ? page.translator : null : null;
      let url = account.url;
      if (translator && account.season && Number.isInteger(account.episode)) {
        const target = new URL(url, providers.hdrezka.origins[0]);
        target.hash = `t:${translator}-s:${account.season}-e:${account.episode}`;
        url = target.href;
      }
      catalog.set(page.id, { ...page, ...account, url, translator: translator || account.translator, localPage: true });
    } else catalog.set(page.id, { ...page, accountOnly: true, localPage: true });
  }
  for (const [key, value] of Object.entries(stored)) {
    if (key.startsWith('library:') && value.entry && !catalog.has(value.entry.id)) catalog.set(value.entry.id, { ...value.entry, accountOnly: true, localPage: true });
  }
  const progress = Object.entries(stored).filter(([key]) => key.startsWith('progress:')).map(([, entry]) => entry);
  const local = latestTitles(progress);
  for (const entry of local) {
    const account = catalog.get(entry.id);
    const sameVoice = !entry.translatorName || !account?.translatorName || entry.translatorName === account.translatorName;
    const sameEpisode = sameVoice && account?.season === entry.season && account?.episode === entry.episode;
    const liveEpisodes = current?.id === entry.id && current.translator === entry.translator ? current.availableEpisodes : null;
    const episodes = liveEpisodes?.length ? liveEpisodes : stored[`releases:${entry.id}:${entry.translator}`]?.episodes || entry.availableEpisodes;
    const remaining = episodes?.length ? episodes.filter(key => {
      const [season, episode] = key.split(':').map(Number);
      return season === entry.season && episode > entry.episode;
    }).length : entry.remainingEpisodes ?? (sameEpisode ? account.remainingEpisodes : null);
    catalog.set(entry.id, {
      ...account, ...entry, accountOnly: false, localPage: true,
      title: account?.title || entry.title,
      posterUrl: account?.posterUrl || entry.posterUrl,
      year: entry.year || account?.year,
      projectCompleted: entry.projectCompleted ?? account?.projectCompleted,
      translatorName: entry.translatorName || account?.translatorName,
      availableEpisodes: episodes,
      remainingEpisodes: remaining,
      next: sameEpisode ? account.next : null,
      nextUrl: sameEpisode ? account.nextUrl : null,
      ...stored[`details:${entry.id}:${entry.translator}`]
    });
  }
  if (current && !catalog.has(current.id)) catalog.set(current.id, { ...current, accountOnly: true, localPage: true });
  const listingReleases = new Map([...catalog.keys()].map(id => [id, stored[`releases:${id}:listing`]]));
  for (const viewed of [...progress, ...(stored.accountHistory?.entries || [])]) {
    const release = listingReleases.get(viewed.id);
    if (release && viewed.season && Number.isInteger(viewed.episode) && !isLaterEpisode(release, viewed)) listingReleases.delete(viewed.id);
  }
  return [...catalog.values()].map(entry => ({ ...entry, listingRelease: listingReleases.get(entry.id), posterUrl: stored[`poster:${entry.id}`] || entry.posterUrl || (current?.id === entry.id ? current.posterUrl : null), provider: providerFor(entry.url), libraryState: stored[`library:${entry.id}`]?.state || 'active', favorite: stored[`library:${entry.id}`]?.favorite === true, current: entry.id === current?.id }))
    .sort((a, b) => Number(b.current) - Number(a.current) || (b.updatedAt || 0) - (a.updatedAt || 0));
}

function normalizeSearch(value) {
  return value.toLocaleLowerCase().replaceAll('ё', 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function searchVariants(query) {
  const english = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
  const russian = 'йцукенгшщзхъфывапролджэячсмитьбюё';
  const switched = [...query.toLocaleLowerCase()].map(char => {
    const latin = english.indexOf(char);
    if (latin >= 0) return russian[latin];
    const cyrillic = russian.indexOf(char);
    return cyrillic >= 0 ? english[cyrillic] : char;
  }).join('');
  const text = normalizeSearch(query);
  if (!text) return [];
  return [...new Set([text, normalizeSearch(switched)])].filter(Boolean).map(phrase => ({
    phrase,
    tokens: phrase.split(' ').map(word => ({ word, tolerance: word.length < 4 ? 0 : word.length < 6 ? 1 : 2 }))
  }));
}

function indexSearchTitle(title) {
  const text = normalizeSearch(title);
  const words = text.split(' ');
  return { text, words, compact: words.join(''), initials: words.map(word => word[0]).join('') };
}

function typoDistance(token, word, limit) {
  if (Math.abs(token.length - word.length) > limit) return Infinity;
  let older = new Uint32Array(word.length + 1);
  let previous = Uint32Array.from(older, (_, index) => index);
  let row = new Uint32Array(word.length + 1);
  for (let i = 1; i <= token.length; i++) {
    const from = Math.max(1, i - limit);
    const to = Math.min(word.length, i + limit);
    row[0] = i;
    if (from > 1) row[from - 1] = limit + 1;
    if (to < word.length) row[to + 1] = limit + 1;
    let best = i;
    for (let j = from; j <= to; j++) {
      row[j] = Math.min(row[j - 1] + 1, previous[j] + 1, previous[j - 1] + Number(token[i - 1] !== word[j - 1]));
      if (i > 1 && j > 1 && token[i - 1] === word[j - 2] && token[i - 2] === word[j - 1]) {
        row[j] = Math.min(row[j], older[j - 2] + 1);
      }
      best = Math.min(best, row[j]);
    }
    if (best > limit) return Infinity;
    const spare = older;
    older = previous;
    previous = row;
    row = spare;
  }
  return previous[word.length];
}

function scoreSearchToken(title, { word: token, tolerance }) {
  let best = Infinity;
  for (const word of title.words) {
    if (word === token) return 0;
    if (word.startsWith(token)) best = Math.min(best, 1 + (1 - token.length / word.length) / 2);
    else if (token.length >= 3 && word.includes(token)) best = Math.min(best, 2 + word.indexOf(token) / word.length / 2);
  }
  if (Number.isFinite(best)) return best;
  if (tolerance) {
    for (const word of title.words) best = Math.min(best, typoDistance(token, word, tolerance));
    if (best <= tolerance) return 3 + best / token.length;
  }
  if (token.length >= 2 && token === title.initials) return 4;
  if (token.length < 3) return Infinity;
  let end = -1;
  const start = title.compact.indexOf(token[0]);
  for (const char of token) {
    end = title.compact.indexOf(char, end + 1);
    if (end === -1) return Infinity;
  }
  return 4.5 + (end - start + 1 - token.length) / title.compact.length / 2;
}

function scoreSearchTitle(title, variants) {
  if (!variants.length) return 0;
  let best = Infinity;
  for (const { phrase, tokens } of variants) {
    if (title.text === phrase) return 0;
    const index = title.text.indexOf(phrase);
    if (index >= 0) {
      const position = index === 0 ? 1 : title.text[index - 1] === ' ' ? 2 : 3;
      const extra = title.text.length - phrase.length;
      best = Math.min(best, position + (index + extra) / (2 * title.text.length));
      continue;
    }
    if (best < 4) continue;
    let total = 0;
    let weakest = 0;
    for (const token of tokens) {
      const score = scoreSearchToken(title, token);
      total += score;
      weakest = Math.max(weakest, score);
      if (!Number.isFinite(score)) break;
    }
    // A weak token cannot outrank a title that matches all words more closely.
    best = Math.min(best, 4 + weakest + total / tokens.length / 16);
  }
  return best;
}

export function titleSearchScore(title, query) {
  return scoreSearchTitle(indexSearchTitle(title), searchVariants(query));
}

export function catalogViewEntries(catalog, view, query = '', searchIndex = new Map()) {
  if (query) {
    const variants = searchVariants(query);
    const matches = [];
    for (const entry of catalog) {
      if (entry.libraryState === 'trash') continue;
      let title = searchIndex.get(entry.title);
      if (!title) {
        title = indexSearchTitle(entry.title);
        searchIndex.set(entry.title, title);
      }
      const searchScore = scoreSearchTitle(title, variants);
      if (Number.isFinite(searchScore)) matches.push({ ...entry, searchScore });
    }
    return matches.sort((a, b) => a.searchScore - b.searchScore);
  }
  let entries = catalog.filter(entry => view === 'favorites' ? entry.favorite && entry.libraryState === 'active'
    : entry.libraryState === (view === 'all' || view === 'recent' ? 'active' : view));
  if (view === 'recent') {
    entries = entries.map(entry => {
      const date = entry.dateLabel?.match(/^(\d{2})-(\d{2})-(\d{4})$/);
      const accountDate = date ? new Date(Number(date[3]), Number(date[2]) - 1, Number(date[1])).getTime() : 0;
      return { ...entry, watchedAt: Math.max(entry.updatedAt || 0, accountDate) };
    }).filter(entry => entry.watchedAt > 0)
      .sort((a, b) => b.watchedAt - a.watchedAt).slice(0, 10);
  }
  const current = catalog.find(entry => entry.current);
  if (current && !entries.some(entry => entry.id === current.id)) entries.unshift(current);
  return entries.map(entry => ({ ...entry, searchScore: 0 }))
    .sort((a, b) => Number(b.current) - Number(a.current));
}

export function restoreAppBackup(backup) {
  if (backup?.format !== 'rezka-progress' || backup.version !== 2 || !backup.state || typeof backup.state !== 'object' || Array.isArray(backup.state)) throw Error('Неподдерживаемый формат полной копии.');
  const state = structuredClone(backup.state);
  if (!['auto', 'light', 'dark'].includes(state.theme)) throw Error('Некорректная тема в копии.');
  const progress = [];
  for (const [key, value] of Object.entries(state)) {
    if (key.startsWith('progress:')) {
      if (!value || value.key !== key) throw Error('Некорректный прогресс в копии.');
      progress.push(value);
    } else if (/^(page|details|library):/.test(key) && (!value || typeof value !== 'object' || Array.isArray(value))) throw Error('Некорректная карточка в копии.');
  }
  mergeBackup({ format: 'rezka-progress', version: 1, entries: progress }, {});
  if (state.accountHistory) {
    if (!Array.isArray(state.accountHistory.entries)) throw Error('Некорректная история аккаунта в копии.');
    // A saved file cannot resume the old browser page's import job.
    state.accountHistory.importId = null;
    if (state.accountHistory.links?.state === 'running') state.accountHistory.links.state = 'stopped';
  }
  return state;
}


export function titlePath(url) {
  if (providerFor(url) !== 'hdrezka') return url;
  const parsed = new URL(url, providers.hdrezka.origins[0]);
  return parsed.pathname + parsed.search + parsed.hash;
}

export function titleUrl(url, stored, currentUrl) {
  const provider = providerFor(url);
  if (!provider) return url;
  const config = stored[`provider:${provider}`] || {};
  const current = currentUrl && providerFor(currentUrl) === provider ? new URL(currentUrl).origin : null;
  const origin = providers[provider].origins.includes(config.mirror) ? config.mirror
    : current || (providers[provider].origins.includes(config.lastOrigin) ? config.lastOrigin : providers[provider].origins[0]);
  return new URL(titlePath(url), origin).href;
}

export function normalizeTitleUrls(state) {
  const result = structuredClone(state);
  const normalize = entry => {
    if (entry?.url) entry.url = titlePath(entry.url);
    if (entry?.nextUrl) entry.nextUrl = titlePath(entry.nextUrl);
  };
  for (const [key, value] of Object.entries(result)) {
    if (key.startsWith('progress:') || key.startsWith('page:')) normalize(value);
    if (key.startsWith('library:')) normalize(value.entry);
  }
  for (const entry of result.accountHistory?.entries || []) normalize(entry);
  return result;
}
