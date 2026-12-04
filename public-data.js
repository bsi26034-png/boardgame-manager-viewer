(function (root) {
  const RELEASE_FORMAT = 'boardgame-manager-public-release';
  const CATALOG_FORMAT = 'boardgame-manager-public-catalog';
  const VERSION = 1;
  const LIMITS = Object.freeze({
    games: 10000,
    genres: 1000,
    photos: 300,
    image: 2 * 1024 * 1024,
    images: 150 * 1024 * 1024,
    gamesJson: 16 * 1024 * 1024,
    currentJson: 1024 * 1024
  });
  const HASH = /^[0-9a-f]{64}$/;

  function fail(message) {
    throw new Error(message);
  }

  function validId(value) {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= 200 &&
      !/[\u0000-\u001f\u007f]/.test(value);
  }

  function validGame(game) {
    return Boolean(game && typeof game === 'object' && !Array.isArray(game) &&
      validId(game.id) && typeof game.title === 'string' && game.title.trim().length > 0 &&
      game.title.length <= 100 && typeof game.notes === 'string' && game.notes.length <= 1000 &&
      ['owned', 'wishlist'].includes(game.status) &&
      (game.gameType === 'base' || game.gameType === 'expansion') &&
      Number.isInteger(game.minPlayers) && game.minPlayers >= 1 && game.minPlayers <= 100 &&
      Number.isInteger(game.maxPlayers) && game.maxPlayers >= game.minPlayers && game.maxPlayers <= 100 &&
      Number.isInteger(game.minutes) && game.minutes >= 1 && game.minutes <= 10000 &&
      Number.isInteger(game.sortOrder) && game.sortOrder >= 0 &&
      Array.isArray(game.genreIds) && new Set(game.genreIds).size === game.genreIds.length &&
      game.genreIds.every(validId) && Array.isArray(game.recommendedPlayers) &&
      new Set(game.recommendedPlayers).size === game.recommendedPlayers.length &&
      game.recommendedPlayers.every(value => Number.isInteger(value) &&
        value >= game.minPlayers && value <= game.maxPlayers) &&
      typeof game.favorite === 'boolean' &&
      (game.gameType !== 'expansion' || (validId(game.baseGameId) &&
        ['inheritPlayers', 'inheritRecommendedPlayers', 'inheritMinutes', 'inheritGenres']
          .every(key => typeof game[key] === 'boolean'))) &&
      (game.gameType !== 'base' || (!('baseGameId' in game) &&
        !['inheritPlayers', 'inheritRecommendedPlayers', 'inheritMinutes', 'inheritGenres']
          .some(key => key in game))));
  }

  function validateRelations(games, genres) {
    const genreIds = new Set();
    const gameIds = new Set();
    const gamesById = new Map();
    for (const genre of genres) {
      if (!genre || typeof genre !== 'object' || !validId(genre.id) ||
          typeof genre.name !== 'string' || !genre.name.trim() || genre.name.length > 50 ||
          genreIds.has(genre.id)) fail('ジャンルの公開データが不正です。');
      genreIds.add(genre.id);
    }
    for (const game of games) {
      if (!validGame(game) || gameIds.has(game.id) ||
          game.genreIds.some(id => !genreIds.has(id))) {
        fail('ゲーム情報またはジャンルの参照関係が不正です。');
      }
      gameIds.add(game.id);
      gamesById.set(game.id, game);
    }
    for (const game of games) {
      if (game.gameType !== 'expansion') continue;
      const base = gamesById.get(game.baseGameId);
      if (!base || base.gameType !== 'base' || base.id === game.id) {
        fail(`拡張「${game.title}」の基本ゲーム参照が不正です。`);
      }
      const sameValues = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
      if ((game.inheritPlayers &&
          (game.minPlayers !== base.minPlayers || game.maxPlayers !== base.maxPlayers)) ||
          (game.inheritRecommendedPlayers &&
          !sameValues(game.recommendedPlayers, base.recommendedPlayers)) ||
          (game.inheritMinutes && game.minutes !== base.minutes) ||
          (game.inheritGenres && !sameValues(game.genreIds, base.genreIds))) {
        fail(`拡張「${game.title}」の引き継ぎ内容が基本ゲームと一致しません。`);
      }
    }
  }

  function validateCurrent(current) {
    if (!current || typeof current !== 'object' || Array.isArray(current) ||
        current.format !== RELEASE_FORMAT || current.version !== VERSION ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
          .test(current.releaseId || '') ||
        typeof current.exportedAt !== 'string' || !Number.isFinite(Date.parse(current.exportedAt)) ||
        !current.counts || !current.files || current.files.images !== 'images/' ||
        current.files.games?.name !== 'games.json' ||
        !Number.isSafeInteger(current.files.games.size) || current.files.games.size < 1 ||
        current.files.games.size > LIMITS.gamesJson || !HASH.test(current.files.games.sha256 || '') ||
        !Array.isArray(current.photos) || current.photos.length > LIMITS.photos) {
      fail('公開データの形式またはバージョンが対応していません。');
    }
    const counts = current.counts;
    if (!['games', 'baseGames', 'expansions', 'genres', 'photos', 'files']
      .every(key => Number.isSafeInteger(counts[key]) && counts[key] >= 0) ||
        counts.games > LIMITS.games || counts.genres > LIMITS.genres ||
        counts.photos !== current.photos.length || counts.files !== counts.photos + 2) {
      fail('公開データの件数が不正です。');
    }
    let imageBytes = 0;
    const imageNames = new Set();
    const imageGameIds = new Set();
    current.photos.forEach((photo, index) => {
      const expectedName = new RegExp(
        `^images/${String(index + 1).padStart(6, '0')}-([0-9a-f]{64})\\.(jpg|webp)$`);
      const match = typeof photo?.fileName === 'string' && photo.fileName.match(expectedName);
      if (!validId(photo?.gameId) || !match || !HASH.test(photo.sha256 || '') ||
          photo.sha256 !== match[1] ||
          !['image/jpeg', 'image/webp'].includes(photo.mimeType) ||
          (photo.mimeType === 'image/jpeg' ? match[2] !== 'jpg' : match[2] !== 'webp') ||
          !Number.isSafeInteger(photo.size) || photo.size < 1 || photo.size > LIMITS.image ||
          imageNames.has(photo.fileName) || imageGameIds.has(photo.gameId)) {
        fail('写真のパスまたは公開情報が不正です。');
      }
      imageBytes += photo.size;
      imageNames.add(photo.fileName);
      imageGameIds.add(photo.gameId);
    });
    if (imageBytes > LIMITS.images) fail('写真の合計サイズが上限を超えています。');
  }

  async function digestHex(bytes, crypto = root.crypto) {
    if (!crypto?.subtle?.digest) fail('公開データの検証には安全なHTTPS接続が必要です。');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
  }

  async function validatePhoto(blob, photo, crypto = root.crypto) {
    if (!(blob instanceof Blob) || blob.size !== photo.size ||
        blob.type !== photo.mimeType || blob.size > LIMITS.image ||
        await digestHex(await blob.arrayBuffer(), crypto) !== photo.sha256) {
      fail('写真の形式または内容が公開データと一致しません。');
    }
    return blob;
  }

  async function validateRelease(current, gamesText, catalog, crypto = root.crypto) {
    validateCurrent(current);
    if (typeof gamesText !== 'string' ||
        new TextEncoder().encode(gamesText).byteLength !== current.files.games.size ||
        await digestHex(new TextEncoder().encode(gamesText), crypto) !== current.files.games.sha256) {
      fail('games.jsonのサイズまたはチェックサムが一致しません。');
    }
    let payload;
    try { payload = JSON.parse(gamesText); }
    catch { fail('games.jsonを読み取れません。'); }
    if (!payload || payload.format !== CATALOG_FORMAT || payload.version !== VERSION ||
        !Array.isArray(payload.games) || !Array.isArray(payload.genres) ||
        payload.games.length !== current.counts.games || payload.genres.length !== current.counts.genres) {
      fail('ゲーム一覧の公開形式または件数が不正です。');
    }
    validateRelations(payload.games, payload.genres);
    const gameCounts = catalog.countGameTypes(payload.games);
    if (gameCounts.base !== current.counts.baseGames ||
        gameCounts.expansion !== current.counts.expansions) {
      fail('基本ゲーム・拡張の公開件数が一致しません。');
    }
    const photoByGameId = new Map(current.photos.map(photo => [photo.gameId, photo]));
    const gamesById = new Map(payload.games.map(game => [game.id, game]));
    if (gamesById.size !== payload.games.length ||
        payload.games.some(game => game.photo !== (photoByGameId.get(game.id)?.fileName ?? null)) ||
        current.photos.some(photo => !gamesById.has(photo.gameId))) {
      fail('ゲームと写真の参照関係が不正です。');
    }
    return {
      current,
      genres: payload.genres.map(genre => ({ id: genre.id, name: genre.name })),
      games: payload.games.map(game => ({ ...game, favorite: false })),
      photos: current.photos
    };
  }

  root.BoardGameViewerData = Object.freeze({
    RELEASE_FORMAT,
    CATALOG_FORMAT,
    VERSION,
    LIMITS,
    validateCurrent,
    validateRelations,
    validatePhoto,
    validateRelease
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = root.BoardGameViewerData;
})(globalThis);
