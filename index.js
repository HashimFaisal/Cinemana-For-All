'use strict';

/* Cinemana For All - Nuvio Enhanced provider.
 * Credentials are read only from Nuvio's per-plugin settings and are never
 * written to this repository or emitted to logs.
 */

var PROVIDER_NAME = 'CVN-Cinemana For All';
var DEFAULT_SERVER = 'https://cinemana-pr.online';
var TMDB_API = 'https://api.themoviedb.org/3';
var REQUEST_TIMEOUT_MS = 20000;
var CATALOG_CACHE_MS = 180000;
var cache = Object.create(null);

function onSettings() {
  return [
    { type: 'header', label: 'Cinemana account' },
    { type: 'info', label: 'Enter the account details supplied by your provider. Credentials are stored locally by Nuvio and are not included in this repository.' },
    { type: 'text', key: 'serverUrl', label: 'Server address', placeholder: 'https://cinemana-pr.online', description: 'Use the server address provided with your subscription.' },
    { type: 'text', key: 'username', label: 'Username', placeholder: 'Your account username' },
    { type: 'text', key: 'password', label: 'Password', placeholder: 'Your account password', isPassword: true },
    { type: 'select', key: 'outputFormat', label: 'Preferred stream format', defaultValue: 'auto', options: [
      { label: 'Automatic', value: 'auto' },
      { label: 'MP4', value: 'mp4' },
      { label: 'M3U8', value: 'm3u8' },
      { label: 'TS', value: 'ts' }
    ] }
  ];
}

function readSettings() {
  try {
    if (typeof __get_scraper_settings === 'function') {
      var raw = __get_scraper_settings();
      return raw ? JSON.parse(raw) : {};
    }
  } catch (error) {
    console.error('[Cinemana] Could not read plugin settings:', error && error.message ? error.message : error);
  }
  return {};
}

function readTmdbKey() {
  try {
    if (typeof __get_tmdb_api_key === 'function') return String(__get_tmdb_api_key() || '').trim();
  } catch (error) {}
  return '';
}

function cleanServer(value) {
  var server = String(value || DEFAULT_SERVER).trim();
  if (!server) server = DEFAULT_SERVER;
  if (!/^https?:\/\//i.test(server)) server = 'https://' + server;
  server = server.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(server) || /\s/.test(server)) throw new Error('Invalid server address');
  var match = server.match(/^(https?):\/\/([^/?#]+)(?:[/?#].*)?$/i);
  if (!match || !match[2] || /[@\s]/.test(match[2])) throw new Error('Invalid server address');
  return match[1].toLowerCase() + '://' + match[2];
}
function encode(value) {
  return encodeURIComponent(String(value == null ? '' : value));
}

function withTimeout(promise, milliseconds, label) {
  var timer;
  var timeout = new Promise(function(resolve, reject) {
    timer = setTimeout(function() { reject(new Error((label || 'Request') + ' timed out')); }, milliseconds);
  });
  return Promise.race([promise, timeout]).then(function(value) {
    clearTimeout(timer);
    return value;
  }, function(error) {
    clearTimeout(timer);
    throw error;
  });
}

function requestJson(url, label) {
  return withTimeout(fetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'User-Agent': 'CinemanaForAll/1.0 (Nuvio Enhanced)'
    }
  }).then(function(response) {
    if (!response || !response.ok) throw new Error((label || 'Request') + ' HTTP ' + (response ? response.status : 'unknown'));
    return response.text();
  }).then(function(body) {
    try { return JSON.parse(body); }
    catch (error) { throw new Error((label || 'Request') + ' returned invalid JSON'); }
  }), REQUEST_TIMEOUT_MS, label);
}

function cached(key, loader, ttl) {
  var now = Date.now();
  var old = cache[key];
  if (old && now - old.time < (ttl || CATALOG_CACHE_MS)) return old.promise;
  var promise = Promise.resolve().then(loader).catch(function(error) {
    delete cache[key];
    throw error;
  });
  cache[key] = { time: now, promise: promise };
  return promise;
}

function getAccount(server, username, password) {
  var key = 'account:' + server + ':' + username + ':' + password;
  return cached(key, function() {
    var url = server + '/player_api.php?username=' + encode(username) + '&password=' + encode(password);
    return requestJson(url, 'Account login').then(function(data) {
      var user = data && data.user_info;
      var auth = data && data.user_info && data.user_info.auth;
      var status = String(user && user.status || '').toLowerCase();
      if (!data || Number(auth) !== 1 || (status && status !== 'active')) {
        throw new Error('The provider rejected this account or the account is not active');
      }
      return { server: server, userInfo: user, serverInfo: data.server_info || {} };
    });
  }, 60000);
}

function normalizeArabic(value) {
  return String(value || '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[ؤئ]/g, 'ء')
    .replace(/[\u064B-\u065F\u0670]/g, '');
}

function normalizeTitle(value) {
  return normalizeArabic(String(value || '').toLowerCase())
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ')
    .trim().replace(/\s+/g, ' ');
}

function titleScore(left, right) {
  var a = normalizeTitle(left);
  var b = normalizeTitle(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  var aa = a.split(' ');
  var bb = b.split(' ');
  var setA = Object.create(null);
  var setB = Object.create(null);
  aa.forEach(function(word) { if (word) setA[word] = true; });
  bb.forEach(function(word) { if (word) setB[word] = true; });
  var countA = Object.keys(setA).length;
  var countB = Object.keys(setB).length;
  var common = 0;
  Object.keys(setA).forEach(function(word) { if (setB[word]) common += 1; });
  return countA + countB ? (2 * common) / (countA + countB) : 0;
}

function yearOf(value) {
  var match = String(value || '').match(/\b(19|20)\d{2}\b/);
  return match ? match[0] : '';
}

function getItemTitle(item) {
  return String(item && (item.name || item.title || item.stream_name || item.original_name) || '').trim();
}

function getItemTmdbId(item) {
  var value = item && (item.tmdb_id != null ? item.tmdb_id : (item.tmdbId != null ? item.tmdbId : item.tmdb));
  return value == null ? '' : String(value).replace(/^tmdb:/i, '');
}

function findBestMatch(items, metadata) {
  if (!Array.isArray(items)) return null;
  var targetId = String(metadata.tmdbId || '');
  var candidates = [];
  items.forEach(function(item) {
    if (!item || typeof item !== 'object') return;
    var itemId = getItemTmdbId(item);
    if (targetId && itemId && itemId === targetId) {
      candidates.push({ item: item, score: 1000 });
      return;
    }
    var title = getItemTitle(item);
    if (!title) return;
    var best = 0;
    metadata.titles.forEach(function(target) {
      best = Math.max(best, titleScore(title, target));
    });
    var itemYear = yearOf(item.release_date || item.releaseDate || item.year || item.release_year || item.added);
    var score = best * 100;
    if (metadata.year && itemYear) {
      if (metadata.year === itemYear) score += 12;
      else if (Math.abs(Number(metadata.year) - Number(itemYear)) > 1) score -= 30;
    }
    candidates.push({ item: item, score: score, titleScore: best, year: itemYear });
  });
  candidates.sort(function(a, b) { return b.score - a.score; });
  if (!candidates.length) return null;
  var first = candidates[0];
  if (first.score >= 1000) return first.item;
  if (first.titleScore < 0.84) return null;
  if (metadata.year && first.year && Math.abs(Number(metadata.year) - Number(first.year)) > 1) return null;
  if (candidates.length > 1 && first.score - candidates[1].score < 4 && first.titleScore < 0.98) return null;
  return first.item;
}

function getTmdbMetadata(id, mediaType) {
  var key = readTmdbKey();
  if (!key) return Promise.reject(new Error('Nuvio TMDB API key is unavailable'));
  var rawId = String(id || '').trim().replace(/^tmdb:/i, '');
  var type = String(mediaType || '').toLowerCase() === 'movie' ? 'movie' : 'tv';
  var tmdbIdPromise;
  if (/^\d+$/.test(rawId)) {
    tmdbIdPromise = Promise.resolve(rawId);
  } else if (/^tt\d+$/i.test(rawId)) {
    var findUrl = TMDB_API + '/find/' + encode(rawId) + '?external_source=imdb_id&api_key=' + encode(key);
    tmdbIdPromise = requestJson(findUrl, 'TMDB IMDb lookup').then(function(found) {
      var results = type === 'movie' ? found.movie_results : found.tv_results;
      if (!Array.isArray(results) || !results.length || !results[0].id) throw new Error('TMDB could not resolve the IMDb ID');
      return String(results[0].id);
    });
  } else {
    return Promise.reject(new Error('Unsupported content ID'));
  }
  return tmdbIdPromise.then(function(tmdbId) {
    var url = TMDB_API + '/' + type + '/' + encode(tmdbId) + '?api_key=' + encode(key) + '&append_to_response=translations';
    return requestJson(url, 'TMDB metadata').then(function(data) {
      var titles = [];
      [data.title, data.name, data.original_title, data.original_name].forEach(function(value) {
        if (value && titles.indexOf(value) === -1) titles.push(String(value));
      });
      var translations = data.translations && data.translations.translations;
      if (Array.isArray(translations)) translations.forEach(function(entry) {
        var translated = entry && entry.data && (entry.data.title || entry.data.name);
        if (translated && titles.indexOf(translated) === -1) titles.push(String(translated));
      });
      if (!titles.length) throw new Error('TMDB metadata has no title');
      return {
        tmdbId: String(data.id || tmdbId),
        titles: titles,
        year: yearOf(data.release_date || data.first_air_date)
      };
    });
  });
}

function getCatalog(account, mediaType, settings) {
  var action = mediaType === 'movie' ? 'get_vod_streams' : 'get_series';
  var key = 'catalog:' + account.server + ':' + settings.username + ':' + settings.password + ':' + action;
  return cached(key, function() {
    var username = settings.username;
    var password = settings.password;
    var url = account.server + '/player_api.php?username=' + encode(username) + '&password=' + encode(password) + '&action=' + action;
    return requestJson(url, action).then(function(data) {
      if (!Array.isArray(data)) throw new Error(action + ' returned an unexpected response');
      return data;
    });
  }, CATALOG_CACHE_MS);
}

function getInfo(account, action, id, settings) {
  var url = account.server + '/player_api.php?username=' + encode(settings.username) +
    '&password=' + encode(settings.password) + '&action=' + action + '&' +
    (action === 'get_vod_info' ? 'vod_id=' : 'series_id=') + encode(id);
  return requestJson(url, action);
}

function isHttpUrl(value) {
  var text = String(value || '').trim();
  return /^https?:\/\//i.test(text) && !/[\s\\]/.test(text);
}

function outputExtension(value, settings) {
  var preferred = String(settings.outputFormat || 'auto').toLowerCase();
  var ext = String(value || '').toLowerCase().replace(/^\./, '');
  if (/^(mp4|mkv|m4v|avi|mov|m3u8|ts)$/.test(ext)) return ext;
  if (preferred !== 'auto' && /^(mp4|m3u8|ts)$/.test(preferred)) return preferred;
  return 'mp4';
}

function streamUrl(account, settings, mediaType, streamId, extension, directSource) {
  if (isHttpUrl(directSource)) return String(directSource).trim();
  var segment = mediaType === 'movie' ? 'movie' : 'series';
  return account.server + '/' + segment + '/' + encode(settings.username) + '/' +
    encode(settings.password) + '/' + encode(streamId) + '.' + outputExtension(extension, settings);
}

function listEpisodes(data, seasonNumber) {
  var episodesRoot = data && data.episodes;
  var list = [];
  if (Array.isArray(episodesRoot)) return episodesRoot.filter(function(item) {
    var itemSeason = item && (item.season != null ? item.season : item.season_number);
    return itemSeason == null || Number(itemSeason) === Number(seasonNumber);
  });
  if (!episodesRoot || typeof episodesRoot !== 'object') return list;
  var seasonKeys = Object.keys(episodesRoot);
  seasonKeys.forEach(function(key) {
    var seasonItems = episodesRoot[key];
    if (!Array.isArray(seasonItems)) return;
    seasonItems.forEach(function(item) {
      var itemSeason = item && (item.season != null ? item.season : item.season_number);
      if (itemSeason == null) itemSeason = key;
      if (Number(itemSeason) === Number(seasonNumber)) list.push(item);
    });
  });
  return list;
}

function findEpisode(data, seasonNumber, episodeNumber) {
  var episodes = listEpisodes(data, seasonNumber);
  var matches = episodes.filter(function(item) {
    var number = item && (item.episode_num != null ? item.episode_num :
      (item.episodeNumber != null ? item.episodeNumber : item.episode));
    return Number(number) === Number(episodeNumber);
  });
  return matches.length === 1 ? matches[0] : null;
}

function qualityFrom(info, item) {
  var video = info && info.video || {};
  if (Number(video.width) >= 3800 || Number(video.height) >= 2000) return '4K';
  var candidates = [video.height, info && info.resolution, item && item.resolution, item && item.name];
  for (var i = 0; i < candidates.length; i += 1) {
    var match = String(candidates[i] || '').match(/2160|1440|1080|720|576|480|360|240/);
    if (match) return Number(match[0]) >= 2160 ? '4K' : match[0] + 'p';
  }
  return 'Auto';
}

function resolveMovie(account, settings, item) {
  var id = item.stream_id != null ? item.stream_id : item.id;
  if (id == null) return Promise.resolve([]);
  return getInfo(account, 'get_vod_info', id, settings).then(function(data) {
    var movie = data && data.movie_data || {};
    var info = data && data.info || {};
    var streamId = movie.stream_id != null ? movie.stream_id : id;
    var ext = movie.container_extension || item.container_extension;
    var url = streamUrl(account, settings, 'movie', streamId, ext, movie.direct_source || item.direct_source);
    if (!isHttpUrl(url)) return [];
    var quality = qualityFrom(info, item);
    return [{ name: PROVIDER_NAME + ' · ' + quality, title: (getItemTitle(item) || 'Movie') + ' · ' + quality, url: url, quality: quality }];
  });
}

function resolveEpisode(account, settings, seriesItem, seasonNumber, episodeNumber) {
  var seriesId = seriesItem.series_id != null ? seriesItem.series_id : seriesItem.id;
  if (seriesId == null) return Promise.resolve([]);
  return getInfo(account, 'get_series_info', seriesId, settings).then(function(data) {
    var episode = findEpisode(data, seasonNumber, episodeNumber);
    if (!episode) {
      console.log('[Cinemana] Requested episode was not found in the returned season data');
      return [];
    }
    var episodeId = episode.id != null ? episode.id : episode.stream_id;
    if (episodeId == null) return [];
    var ext = episode.container_extension || episode.extension;
    var directSource = episode.direct_source;
    var url = streamUrl(account, settings, 'series', episodeId, ext, directSource);
    if (!isHttpUrl(url)) return [];
    var quality = qualityFrom(episode.info || {}, episode);
    var episodeTitle = String(episode.title || episode.name || ('Episode ' + episodeNumber));
    return [{
      name: PROVIDER_NAME + ' · ' + quality,
      title: 'S' + seasonNumber + 'E' + episodeNumber + ' · ' + episodeTitle + ' · ' + quality,
      url: url,
      quality: quality
    }];
  });
}

function getStreams(tmdbId, mediaType, season, episode) {
  var type = String(mediaType || 'movie').toLowerCase();
  type = type === 'tv' || type === 'series' ? 'series' : (type === 'movie' ? 'movie' : '');
  if (!type) return Promise.resolve([]);
  if (type === 'series' && (!Number.isInteger(Number(season)) || Number(season) < 0 ||
      !Number.isInteger(Number(episode)) || Number(episode) < 1)) return Promise.resolve([]);

  var settings = readSettings();
  var username = String(settings.username || '').trim();
  var password = String(settings.password || '');
  if (!username || !password) {
    console.error('[Cinemana] Configure the account in Nuvio plugin settings first');
    return Promise.resolve([]);
  }

  var server;
  try { server = cleanServer(settings.serverUrl || DEFAULT_SERVER); }
  catch (error) { console.error('[Cinemana] ' + error.message); return Promise.resolve([]); }

  return getAccount(server, username, password)
    .then(function(account) {
      return getTmdbMetadata(tmdbId, type === 'movie' ? 'movie' : 'tv').then(function(metadata) {
        return getCatalog(account, type, settings).then(function(items) {
          var match = findBestMatch(items, metadata);
          if (!match) {
            console.log('[Cinemana] No confident ' + type + ' title match for TMDB ' + metadata.tmdbId);
            return [];
          }
          if (type === 'movie') return resolveMovie(account, settings, match);
          return resolveEpisode(account, settings, match, Number(season), Number(episode));
        });
      });
    })
    .catch(function(error) {
      console.error('[Cinemana] ' + String(error && error.message || error).slice(0, 240));
      return [];
    });
}

function __testReset() { cache = Object.create(null); }

module.exports = {
  getStreams: getStreams,
  onSettings: onSettings,
  __test: {
    cleanServer: cleanServer,
    normalizeTitle: normalizeTitle,
    titleScore: titleScore,
    findBestMatch: findBestMatch,
    findEpisode: findEpisode,
    streamUrl: streamUrl,
    outputExtension: outputExtension,
    reset: __testReset
  }
};
