const guideKey = 'boardgame-viewer-guide-v1';
const screens = ['home', 'search', 'favorites', 'detail', 'settings']
  .reduce((all, name) => ({ ...all, [name]: document.querySelector(`#${name}-screen`) }), {});
const gamesElement = document.querySelector('#games');
const resultsArea = document.querySelector('#results-area');
const statusElement = document.querySelector('#data-status');
const storage = new BoardGameViewerStorage();
let activeScreen = 'home';
let detailReturnScreen = 'home';
let settingsReturnScreen = 'home';
let activeGameId = null;
let catalogData = null;
let games = [];
let genres = [];
let photosByGameId = new Map();
let favorites = new Set();
let storageReady = false;
let favoriteStorageReady = false;
let refreshing = false;
let photoObserver = null;
let photoObjectUrls = new Set();
const favoriteWrites = new Set();
let viewMode = 'cards';

function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function formatPlayers(game) {
  return game.minPlayers === game.maxPlayers
    ? `${game.minPlayers}人専用`
    : `${game.minPlayers}〜${game.maxPlayers}人`;
}

function displayStatus(text, state = '') {
  statusElement.textContent = text;
  if (state) statusElement.dataset.state = state;
  else delete statusElement.dataset.state;
}

function displayUpdatedAt(current) {
  document.querySelector('#last-updated').textContent =
    `最終更新日時: ${new Date(current.exportedAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}`;
}

function withFavorites(source = games) {
  return source.map(game => ({ ...game, favorite: favorites.has(game.id) }));
}

function releasePhotoUrls() {
  photoObserver?.disconnect();
  photoObserver = null;
  for (const url of photoObjectUrls) URL.revokeObjectURL(url);
  photoObjectUrls.clear();
}

function photoElement(game, className, alt) {
  const container = element('div', className, '');
  const placeholder = element('span', 'photo-placeholder', '⚄');
  placeholder.setAttribute('aria-hidden', 'true');
  container.append(placeholder);
  const photo = photosByGameId.get(game.id);
  if (!photo) {
    container.setAttribute('aria-hidden', 'true');
    return container;
  }
  const image = element('img', 'viewer-photo');
  image.alt = alt;
  image.loading = 'lazy';
  image.style.visibility = 'hidden';
  image.dataset.fileName = photo.fileName;
  image.dataset.gameId = game.id;
  container.append(image);
  return container;
}

function observePhotos(container) {
  for (const image of container.querySelectorAll('img.viewer-photo')) {
    const photo = photosByGameId.get(image.dataset.gameId);
    if (!photo) continue;
    if (photoObserver) photoObserver.observe(image.parentElement);
    else loadPhoto(image, photo);
  }
}

async function loadPhoto(image, photo) {
  if (image.dataset.loading === 'true' || image.dataset.loaded === 'true') return;
  image.dataset.loading = 'true';
  try {
    const url = new URL(photo.fileName, location.href);
    const appBase = new URL('./', location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith(appBase.pathname)) {
      throw new Error('写真の参照先が閲覧用アプリの範囲外です。');
    }
    const response = await fetch(url.href, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error'
    });
    if (!response.ok) throw new Error(`写真の取得に失敗しました（${response.status}）。`);
    const blob = await response.blob();
    await BoardGameViewerData.validatePhoto(blob, photo);
    if (!image.isConnected) return;
    const objectUrl = URL.createObjectURL(blob);
    photoObjectUrls.add(objectUrl);
    image.addEventListener('load', () => {
      image.style.visibility = 'visible';
      image.previousElementSibling.hidden = true;
    }, { once: true });
    image.addEventListener('error', () => {
      URL.revokeObjectURL(objectUrl);
      photoObjectUrls.delete(objectUrl);
      image.title = '写真を表示できません。';
      displayStatus('写真ファイルを表示できません。');
    }, { once: true });
    image.src = objectUrl;
    image.dataset.loaded = 'true';
  } catch (error) {
    console.error('Viewer photo could not be loaded:', error);
    if (image.isConnected) {
      image.title = '写真を取得できません。オンラインで更新するか、後でもう一度お試しください。';
      displayStatus('一部の写真を読み込めません。未取得の写真はオフラインでは表示できません。');
    }
  } finally {
    image.dataset.loading = 'false';
  }
}

function setupPhotoObserver() {
  if (!('IntersectionObserver' in window)) return;
  photoObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      photoObserver.unobserve(entry.target);
      const image = entry.target.querySelector('img.viewer-photo');
      const photo = image && photosByGameId.get(image.dataset.gameId);
      if (photo) loadPhoto(image, photo);
    }
  }, { rootMargin: '160px' });
}

function gameButton(game, className = 'game-title') {
  const button = element('button', className, game.title);
  button.type = 'button';
  button.addEventListener('click', () => openDetails(game.id));
  return button;
}

function toggleFavorite(game, button) {
  if (!favoriteStorageReady || favoriteWrites.has(game.id)) {
    displayStatus('お気に入りを保存できません。閲覧用の端末内保存領域を確認してください。', 'error');
    return;
  }
  favoriteWrites.add(game.id);
  button.disabled = true;
  const updated = new Set(favorites);
  if (updated.has(game.id)) updated.delete(game.id);
  else updated.add(game.id);
  let saved = false;
  storage.put('favorites', [...updated]).then(() => {
    favorites = updated;
    saved = true;
    displayStatus(`「${game.title}」のお気に入りを${favorites.has(game.id) ? '登録' : '解除'}しました。`);
  }).catch(error => {
    console.error('Viewer favorite could not be saved:', error);
    displayStatus('お気に入りを保存できませんでした。既存の状態を保持しています。', 'error');
  }).finally(() => {
    favoriteWrites.delete(game.id);
    if (saved) render();
    else if (button.isConnected) button.disabled = !favoriteStorageReady;
  });
}

function favoriteButton(game) {
  const isFavorite = favorites.has(game.id);
  const button = element('button', 'favorite', isFavorite ? '♥' : '♡');
  button.type = 'button';
  button.disabled = !favoriteStorageReady || favoriteWrites.has(game.id);
  button.setAttribute('aria-pressed', String(isFavorite));
  button.setAttribute('aria-label', `${game.title}をお気に入り${isFavorite ? 'から解除' : 'に登録'}`);
  button.addEventListener('click', () => toggleFavorite(game, button));
  return button;
}

function extensionCount(game) {
  return games.filter(item => item.gameType === 'expansion' && item.baseGameId === game.id).length;
}

function cardFor(game) {
  const isExpansion = game.gameType === 'expansion';
  const card = element('article', isExpansion ? 'card expansion-card' : 'card');
  card.dataset.gameId = game.id;
  const art = photoElement(game, 'card-art', `${game.title}の写真`);
  const body = element('div', 'card-body');
  if (viewMode === 'list') {
    body.append(element('span', 'badge game-type-badge', isExpansion ? '拡張セット' : '基本ゲーム'),
      gameButton(game),
      element('p', 'details', `${formatPlayers(game)} / ${game.minutes} 分`));
    if (isExpansion) {
      const base = games.find(item => item.id === game.baseGameId);
      body.append(element('p', 'details expansion-base-name', `基本ゲーム：${base?.title ?? '不明'}`));
    } else body.append(element('p', 'details', `拡張：${extensionCount(game)}件`));
  } else {
    const genreNames = game.genreIds.map(id => genres.find(genre => genre.id === id)?.name).filter(Boolean);
    body.append(element('span', `badge ${game.status}`, game.status === 'owned' ? '持っている' : '気になる'),
      element('span', 'badge game-type-badge', isExpansion ? '拡張セット' : '基本ゲーム'),
      gameButton(game),
      element('p', 'details', `${formatPlayers(game)} / ${game.minutes} 分`));
    if (isExpansion) {
      const base = games.find(item => item.id === game.baseGameId);
      body.append(element('p', 'details expansion-base-name', `基本ゲーム：${base?.title ?? '不明'}`));
    } else body.append(element('p', 'details', `拡張：${extensionCount(game)}件`));
    body.append(
      element('p', 'details', `おすすめ人数：${game.recommendedPlayers.length ?
        [...game.recommendedPlayers].sort((a, b) => a - b).map(value => `${value}人`).join('・') : '未設定'}`),
      element('p', 'details game-genres', `ジャンル：${genreNames.length ? genreNames.join('・') : '未設定'}`));
    if (game.notes) body.append(element('p', 'notes', game.notes));
  }
  card.append(art, body, favoriteButton(game));
  return card;
}

function detailsFor(game) {
  const content = document.querySelector('#detail-content');
  content.replaceChildren();
  content.append(photoElement(game, 'detail-photo', `${game.title}の写真`),
    element('span', `badge ${game.status}`, game.status === 'owned' ? '持っている' : '気になる'),
    element('span', 'badge game-type-badge', game.gameType === 'expansion' ? '拡張セット' : '基本ゲーム'),
    element('h1', 'detail-title', game.title));
  const metadata = element('div', 'viewer-detail-meta');
  metadata.append(
    element('p', 'details', `対応人数：${formatPlayers(game)}`),
    element('p', 'details', `おすすめ人数：${game.recommendedPlayers.length ?
      [...game.recommendedPlayers].sort((a, b) => a - b).map(value => `${value}人`).join('・') : '未設定'}`),
    element('p', 'details', `プレイ時間：${game.minutes}分`),
    element('p', 'details game-genres', `ジャンル：${game.genreIds.map(id =>
      genres.find(genre => genre.id === id)?.name).filter(Boolean).join('・') || '未設定'}`));
  if (game.notes) metadata.append(element('p', 'notes detail-notes', game.notes));
  content.append(metadata);
  if (game.gameType === 'expansion') {
    const base = games.find(item => item.id === game.baseGameId);
    const section = element('section', 'viewer-related');
    section.append(element('h2', '', '必要な基本ゲーム'));
    if (base) section.append(gameButton(base, 'secondary'));
    content.append(section);
  } else {
    const expansions = BoardGameCatalog.sortGamesByName(
      games.filter(item => item.gameType === 'expansion' && item.baseGameId === game.id));
    const section = element('section', 'viewer-related');
    section.append(element('h2', '', `拡張（${expansions.length}件）`));
    for (const expansion of expansions) {
      const row = element('div', 'viewer-related-row');
      row.append(photoElement(expansion, 'expansion-thumbnail', `${expansion.title}の写真`),
        gameButton(expansion, 'secondary'));
      section.append(row);
    }
    content.append(section);
  }
  const actions = element('div', 'detail-actions');
  actions.append(favoriteButton(game));
  content.append(actions);
  observePhotos(content);
}

function syncScreens() {
  for (const [name, screen] of Object.entries(screens)) screen.hidden = name !== activeScreen;
  for (const name of ['home', 'search', 'favorites']) {
    document.querySelector(`#nav-${name}`).setAttribute('aria-current',
      activeScreen === name ? 'page' : 'false');
  }
  resultsArea.hidden = !['home', 'search', 'favorites'].includes(activeScreen);
}

function searchResults() {
  const playerValue = document.querySelector('#player-count').value;
  const minutesValue = document.querySelector('#minutes-mode').value === 'limit' ?
    Number(document.querySelector('#minutes-limit').value) : null;
  const genreIds = [...document.querySelectorAll('#search-genres input:checked')].map(input => input.value);
  return BoardGameCatalog.sortGamesByName(BoardGameCatalog.filterGames(withFavorites(), {
    query: document.querySelector('#search').value,
    status: document.querySelector('#status-filter').value,
    favoritesOnly: document.querySelector('#favorites-only').checked,
    includeExpansions: document.querySelector('#include-expansions').checked,
    playerMode: document.querySelector('#player-mode').value,
    playerCount: playerValue ? Number(playerValue) : null,
    minutesLimit: Number.isInteger(minutesValue) && minutesValue > 0 ? minutesValue : null,
    minutesCategory: document.querySelector('#minutes-category').value,
    genreIds
  }));
}

function render() {
  releasePhotoUrls();
  setupPhotoObserver();
  syncScreens();
  const visible = activeScreen === 'home' ? BoardGameCatalog.sortGamesByName(
    games.filter(game => game.gameType === 'base')) :
    activeScreen === 'favorites' ? BoardGameCatalog.sortGamesByName(
      withFavorites().filter(game => game.favorite)) :
      activeScreen === 'search' ? searchResults() : [];
  document.querySelector('#results-heading').textContent =
    activeScreen === 'search' ? '検索結果' : activeScreen === 'favorites' ? 'お気に入り' : '基本ゲーム';
  const counts = BoardGameCatalog.countGameTypes(
  activeScreen === 'home' ? games : visible
);
  document.querySelector('#count').textContent = `基本 ${counts.base}件 / 拡張 ${counts.expansion}件`;
  gamesElement.className = `games games--${viewMode}`;
  gamesElement.replaceChildren(...visible.map(cardFor));
  observePhotos(gamesElement);
  const empty = document.querySelector('#empty');
  empty.hidden = visible.length > 0;
  empty.textContent = activeScreen === 'favorites' ?
    'お気に入りはまだありません。ゲームのハートを押して登録できます。' :
    activeScreen === 'search' ? 'ゲームが見つかりません。検索条件を変えてみてください。' :
      catalogData ? '基本ゲームがありません。' :
        '公開データをまだ取得していません。インターネットに接続してデータを更新してください。';
  if (activeScreen === 'detail') {
    const game = games.find(item => item.id === activeGameId);
    if (game) detailsFor(game);
    else {
      activeScreen = returnScreen;
      syncScreens();
    }
  }
}

function populateSearchOptions() {
  const maxPlayers = Math.max(1, ...games.map(game => game.maxPlayers));
  const playerCount = document.querySelector('#player-count');
  playerCount.replaceChildren(new Option('指定なし', ''));
  for (let count = 1; count <= maxPlayers; count++) {
    playerCount.add(new Option(`${count}人`, String(count)));
  }
  const genreOptions = document.querySelector('#search-genres');
  const selected = new Set([...genreOptions.querySelectorAll('input:checked')].map(input => input.value));
  genreOptions.replaceChildren();
  for (const genre of genres) {
    const label = element('label', 'search-genre-choice');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = genre.id;
    input.checked = selected.has(genre.id);
    input.addEventListener('change', render);
    label.append(input, element('span', '', genre.name));
    genreOptions.append(label);
  }
}

function openDetails(gameId) {
  if (activeScreen !== 'detail') detailReturnScreen = activeScreen;
  activeGameId = gameId;
  activeScreen = 'detail';
  render();
  window.scrollTo(0, 0);
}

function switchScreen(screen) {
  if (!screens[screen]) throw new Error('Unknown viewer screen');
  if (activeScreen === 'detail' && screen !== 'detail' && screen !== 'settings') activeGameId = null;
  activeScreen = screen;
  render();
  window.scrollTo(0, 0);
}

function updateGuide(index) {
  const pages = [...document.querySelectorAll('#first-run-guide .guide-page')];
  pages.forEach((page, pageIndex) => { page.hidden = pageIndex !== index; });
  document.querySelector('#guide-page-counter').textContent = `${index + 1} / ${pages.length}`;
  document.querySelector('#guide-back').hidden = index === 0;
  document.querySelector('#guide-next').hidden = index === pages.length - 1;
  document.querySelector('#guide-start').hidden = index !== pages.length - 1;
}

function finishGuide() {
  document.querySelector('#first-run-guide').close();
  try { localStorage.setItem(guideKey, 'done'); }
  catch (error) {
    console.error('Viewer guide state could not be saved:', error);
    displayStatus('初回ガイドの表示状態を保存できませんでした。');
  }
}

async function readBytes(response, limit, label) {
  if (!response.ok) throw new Error(`${label}を取得できません（${response.status}）。`);
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > limit) {
    throw new Error(`${label}のサイズが上限を超えています。`);
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > limit) throw new Error(`${label}のサイズが上限を超えています。`);
    return bytes;
  }
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error(`${label}のサイズが上限を超えています。`);
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock?.(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function readJson(response, limit, label) {
  const bytes = await readBytes(response, limit, label);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

async function fetchCatalog() {
  const currentResponse = await fetch(new URL('current.json', location.href), {
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-cache'
  });
  const current = await readJson(currentResponse, BoardGameViewerData.LIMITS.currentJson, 'current.json');
  BoardGameViewerData.validateCurrent(current);
  const gamesUrl = new URL(current.files.games.name, location.href);
  const appBase = new URL('./', location.href);
  if (gamesUrl.origin !== location.origin || !gamesUrl.pathname.startsWith(appBase.pathname)) {
    throw new Error('games.jsonの参照先が閲覧用アプリの範囲外です。');
  }
  const gamesResponse = await fetch(gamesUrl.href, {
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-cache'
  });
  if (!gamesResponse.ok) throw new Error(`games.jsonを取得できません（${gamesResponse.status}）。`);
  const fromCache = currentResponse.headers.get('x-boardgame-viewer-cache') === 'true' ||
    gamesResponse.headers.get('x-boardgame-viewer-cache') === 'true';
  const bytes = await readBytes(gamesResponse, BoardGameViewerData.LIMITS.gamesJson, 'games.json');
  const gamesText = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const data = await BoardGameViewerData.validateRelease(current, gamesText, BoardGameCatalog);
  return { current, gamesText, data, fromCache };
}

function installCatalog(data, record) {
  catalogData = record;
  games = data.games;
  genres = data.genres;
  photosByGameId = new Map(data.photos.map(photo => [photo.gameId, photo]));
  displayUpdatedAt(data.current);
  populateSearchOptions();
  render();
}

async function refreshCatalog() {
  if (refreshing) return;
  refreshing = true;
  const button = document.querySelector('#refresh-data');
  button.disabled = true;
  document.querySelector('#refresh-message').textContent = '公開データを取得・検証しています…';
  try {
    const { current, gamesText, data, fromCache } = await fetchCatalog();
    const availableIds = new Set(data.games.map(game => game.id));
    const nextFavorites = [...favorites].filter(id => availableIds.has(id));
    const record = { current, gamesText };
    if (storageReady) {
      if (favoriteStorageReady) await storage.saveRelease(record, nextFavorites);
      else await storage.saveCatalog(record);
    }
    if (favoriteStorageReady) favorites = new Set(nextFavorites);
    installCatalog(data, record);
    const offline = navigator.onLine === false || fromCache;
    const updated = new Date(current.exportedAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
    document.querySelector('#refresh-message').textContent =
      !storageReady ? '公開データを確認しました。この端末の保存領域が利用できないため、今回の閲覧中のみ表示します。' :
        offline ? '保存済みの公開データを表示しています。' : '公開データを確認しました。';
    displayStatus(offline ? `オフラインです。保存済みデータを表示中（${updated}）。` :
      `公開データを表示中（${updated}）。${storageReady ? '' : '再読み込み後のオフライン閲覧は利用できません。'}`);
    if (offline) statusElement.dataset.state = 'offline';
  } catch (error) {
    console.error('Viewer catalog update failed:', error);
    const message = error.message || '公開データを更新できませんでした。';
    document.querySelector('#refresh-message').textContent = catalogData ?
      `更新できませんでした。保存済みの正常なデータを表示しています。${message}` :
      `公開データを取得できません。インターネットに接続して再読み込みしてください。${message}`;
    if (catalogData) {
      displayStatus(`保存済みデータを表示中（${new Date(catalogData.current.exportedAt)
        .toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}）。`, 'offline');
    } else displayStatus('初回データ取得前はオフラインで閲覧できません。オンラインにして再読み込みしてください。', 'error');
  } finally {
    refreshing = false;
    button.disabled = false;
  }
}

async function initialize() {
  displayStatus('保存済みデータを確認しています…');
  try {
    await storage.open();
    storageReady = true;
    const [savedCatalog, savedFavorites] = await Promise.all([
      storage.get('catalog'), storage.get('favorites')
    ]);
    if (savedFavorites === undefined) {
      favorites = new Set();
      favoriteStorageReady = true;
    } else if (Array.isArray(savedFavorites) &&
        savedFavorites.every(id => typeof id === 'string') &&
        new Set(savedFavorites).size === savedFavorites.length) {
      favorites = new Set(savedFavorites);
      favoriteStorageReady = true;
    } else {
      displayStatus('保存済みのお気に入り形式が不正です。お気に入りの変更を停止しています。', 'error');
    }
    if (savedCatalog && typeof savedCatalog.gamesText === 'string') {
      const data = await BoardGameViewerData.validateRelease(
        savedCatalog.current, savedCatalog.gamesText, BoardGameCatalog);
      installCatalog(data, savedCatalog);
      displayStatus(`保存済みデータを表示中（${new Date(savedCatalog.current.exportedAt)
        .toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}）。`, 'offline');
    }
  } catch (error) {
    console.error('Viewer offline data could not be loaded:', error);
    displayStatus('保存済みデータを読み込めません。オンラインで公開データを取得します。', 'error');
    if (!storageReady) {
      favoriteStorageReady = false;
      document.querySelector('#refresh-message').textContent =
        '端末内保存領域を開けません。データのオフライン保存とお気に入り機能を利用できません。';
    }
  }
  render();
  await refreshCatalog();
  try {
    if (localStorage.getItem(guideKey) !== 'done') {
      updateGuide(0);
      document.querySelector('#first-run-guide').showModal();
    }
  } catch (error) {
    console.error('Viewer guide state could not be read:', error);
  }
}

document.querySelector('#nav-home').addEventListener('click', () => switchScreen('home'));
document.querySelector('#nav-search').addEventListener('click', () => switchScreen('search'));
document.querySelector('#nav-favorites').addEventListener('click', () => switchScreen('favorites'));
document.querySelector('#settings-open').addEventListener('click', () => {
  if (activeScreen === 'settings') switchScreen(settingsReturnScreen);
  else {
    settingsReturnScreen = activeScreen;
    switchScreen('settings');
  }
});
document.querySelector('#settings-back').addEventListener('click', () => switchScreen(settingsReturnScreen));
document.querySelector('#detail-back').addEventListener('click', () => switchScreen(detailReturnScreen));
document.querySelector('#refresh-data').addEventListener('click', refreshCatalog);
document.querySelector('#search').addEventListener('input', render);
for (const selector of ['#status-filter', '#player-mode', '#player-count', '#minutes-category',
  '#favorites-only', '#include-expansions']) {
  document.querySelector(selector).addEventListener('change', render);
}
document.querySelector('#minutes-mode').addEventListener('change', event => {
  document.querySelector('#minutes-limit').hidden = event.currentTarget.value !== 'limit';
  render();
});
document.querySelector('#minutes-limit').addEventListener('input', render);
document.querySelector('#reset-search').addEventListener('click', () => {
  document.querySelector('#search').value = '';
  document.querySelector('#status-filter').value = 'all';
  document.querySelector('#player-mode').value = 'supported';
  document.querySelector('#player-count').value = '';
  document.querySelector('#minutes-mode').value = '';
  document.querySelector('#minutes-limit').value = '';
  document.querySelector('#minutes-limit').hidden = true;
  document.querySelector('#minutes-category').value = 'all';
  document.querySelector('#favorites-only').checked = false;
  document.querySelector('#include-expansions').checked = true;
  document.querySelectorAll('#search-genres input').forEach(input => { input.checked = false; });
  render();
});
document.querySelector('#view-list').addEventListener('click', () => {
  viewMode = 'list';
  document.querySelector('#view-list').setAttribute('aria-pressed', 'true');
  document.querySelector('#view-cards').setAttribute('aria-pressed', 'false');
  render();
});
document.querySelector('#view-cards').addEventListener('click', () => {
  viewMode = 'cards';
  document.querySelector('#view-list').setAttribute('aria-pressed', 'false');
  document.querySelector('#view-cards').setAttribute('aria-pressed', 'true');
  render();
});
document.querySelector('#first-run-guide').addEventListener('cancel', event => {
  event.preventDefault();
  finishGuide();
});
document.querySelector('#guide-next').addEventListener('click', () => {
  const pages = [...document.querySelectorAll('#first-run-guide .guide-page')];
  const index = pages.findIndex(page => !page.hidden);
  updateGuide(Math.min(index + 1, pages.length - 1));
});
document.querySelector('#guide-back').addEventListener('click', () => {
  const pages = [...document.querySelectorAll('#first-run-guide .guide-page')];
  const index = pages.findIndex(page => !page.hidden);
  updateGuide(Math.max(index - 1, 0));
});
document.querySelector('#guide-skip').addEventListener('click', finishGuide);
document.querySelector('#guide-start').addEventListener('click', finishGuide);

const appUrl = new URL('./', location.href).href;
document.querySelector('#app-url').value = appUrl;
function renderQr() {
  const canvas = document.querySelector('#app-qr');
  try {
    const qr = qrcode(0, 'M');
    qr.addData(appUrl);
    qr.make();
    const context = canvas.getContext('2d', { alpha: false });
    const quiet = 4;
    const scale = 6;
    const modules = qr.getModuleCount();
    canvas.width = canvas.height = (modules + quiet * 2) * scale;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#273c36';
    for (let y = 0; y < modules; y++) {
      for (let x = 0; x < modules; x++) {
        if (qr.isDark(y, x)) context.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
      }
    }
  } catch (error) {
    console.error('Viewer share QR could not be generated:', error);
    document.querySelector('#share-message').textContent = 'QRコードを表示できません。公開URLをコピーしてください。';
  }
}

document.querySelector('#share-app').addEventListener('click', async () => {
  const message = document.querySelector('#share-message');
  if (typeof navigator.share !== 'function') {
    message.textContent = 'このブラウザーでは共有機能を利用できません。URLをコピーして共有してください。';
    return;
  }
  try {
    await navigator.share({ title: 'ボドゲ閲覧', url: appUrl });
    message.textContent = '共有画面を開きました。';
  } catch (error) {
    if (error.name !== 'AbortError') {
      console.error('Viewer share failed:', error);
      message.textContent = '共有できませんでした。URLをコピーして共有してください。';
    }
  }
});
document.querySelector('#copy-url').addEventListener('click', async () => {
  const message = document.querySelector('#share-message');
  try {
    await navigator.clipboard.writeText(appUrl);
    message.textContent = '閲覧用アプリのURLをコピーしました。';
  } catch (error) {
    console.error('Viewer URL could not be copied:', error);
    const input = document.querySelector('#app-url');
    input.focus();
    input.select();
    message.textContent = '自動コピーできませんでした。URL欄を選択してコピーしてください。';
  }
});

window.addEventListener('online', refreshCatalog);
window.addEventListener('offline', () => {
  if (catalogData) displayStatus(`オフラインです。保存済みデータを表示中（${new Date(catalogData.current.exportedAt)
    .toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}）。`, 'offline');
  else displayStatus('初回データ取得前はオフラインで閲覧できません。オンラインにして再読み込みしてください。', 'error');
});
window.addEventListener('beforeunload', releasePhotoUrls);
renderQr();
initialize();
