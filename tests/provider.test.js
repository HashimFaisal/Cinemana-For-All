'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const provider = require('../index.js');

const originalFetch = global.fetch;
const originalSettings = global.__get_scraper_settings;
const originalTmdbKey = global.__get_tmdb_api_key;

function response(value, status) {
  return {
    ok: status == null || status >= 200 && status < 300,
    status: status || 200,
    text: function() { return Promise.resolve(JSON.stringify(value)); }
  };
}

function install(settings, handler) {
  global.__get_scraper_settings = function() { return JSON.stringify(settings); };
  global.__get_tmdb_api_key = function() { return 'test-key'; };
  global.fetch = function(url) { return Promise.resolve(handler(String(url))); };
  provider.__test.reset();
}

test.afterEach(function() {
  global.fetch = originalFetch;
  global.__get_scraper_settings = originalSettings;
  global.__get_tmdb_api_key = originalTmdbKey;
  provider.__test.reset();
});

test('settings layout asks for account credentials without embedding them', function() {
  const layout = provider.onSettings();
  const password = layout.find(function(field) { return field.key === 'password'; });
  assert.ok(password);
  assert.equal(password.isPassword, true);
  assert.equal(layout.find(function(field) { return field.key === 'serverUrl'; }).placeholder, 'https://cinemana-pr.online');
});

test('normalizes Arabic and English titles and rejects weak matches', function() {
  assert.equal(provider.__test.normalizeTitle('أحمد'), provider.__test.normalizeTitle('احمد'));
  assert.equal(provider.__test.titleScore('The Black Phone', 'The Black Phone'), 1);
  const match = provider.__test.findBestMatch([
    { stream_id: 1, name: 'Completely Different Movie', year: '2022' }
  ], { tmdbId: '756999', titles: ['The Black Phone'], year: '2022' });
  assert.equal(match, null);
  const wrongYear = provider.__test.findBestMatch([
    { stream_id: 2, name: 'The Black Phone', year: '2018' }
  ], { tmdbId: '756999', titles: ['The Black Phone'], year: '2022' });
  assert.equal(wrongYear, null);
});

test('builds an authenticated movie URL using local settings and respects provider extension', function() {
  const url = provider.__test.streamUrl(
    { server: 'https://cinemana-pr.online' },
    { username: 'demo-user', password: 'demo-pass', outputFormat: 'm3u8' },
    'movie', 12345, 'mp4', ''
  );
  assert.equal(url, 'https://cinemana-pr.online/movie/demo-user/demo-pass/12345.mp4');
});

test('maps a series episode by season and episode number', function() {
  const data = { episodes: {
    '1': [{ id: 10, episode_num: 1 }, { id: 11, episode_num: 2 }],
    '2': [{ id: 21, episode_num: 1 }]
  } };
  assert.equal(provider.__test.findEpisode(data, 2, 1).id, 21);
  assert.equal(provider.__test.findEpisode(data, 1, 3), null);
  const flat = { episodes: [{ id: 31, season: 1, episode_num: 3 }, { id: 23, season: 2, episode_num: 3 }] };
  assert.equal(provider.__test.findEpisode(flat, 2, 3).id, 23);
});

test('resolves a movie through login, TMDB match, VOD info, and stream URL', async function() {
  const settings = {
    serverUrl: 'https://cinemana-pr.online',
    username: 'demo-user',
    password: 'demo-pass',
    outputFormat: 'auto'
  };
  install(settings, function(url) {
    if (url.includes('/player_api.php') && !url.includes('action=')) {
      assert.match(url, /username=demo-user/);
      assert.match(url, /password=demo-pass/);
      return response({ user_info: { auth: 1, status: 'Active' }, server_info: {} });
    }
    if (url.includes('api.themoviedb.org/3/movie/756999')) {
      return response({ id: 756999, title: 'The Black Phone', original_title: 'The Black Phone', release_date: '2022-06-16' });
    }
    if (url.includes('action=get_vod_streams')) {
      return response([{ stream_id: 1934438, name: 'The Black Phone', year: '2022', container_extension: 'mp4' }]);
    }
    if (url.includes('action=get_vod_info')) {
      return response({ info: { video: { width: 3840, height: 2160 } }, movie_data: { stream_id: 1934438, container_extension: 'mp4' } });
    }
    throw new Error('Unexpected URL: ' + url);
  });
  const streams = await provider.getStreams('756999', 'movie');
  assert.equal(streams.length, 1);
  assert.equal(streams[0].quality, '4K');
  assert.equal(streams[0].url, 'https://cinemana-pr.online/movie/demo-user/demo-pass/1934438.mp4');
  assert.equal(streams[0].name, 'CVN-Cinemana For All · 4K');
});

test('resolves a series episode through series info', async function() {
  const settings = { serverUrl: 'https://cinemana-pr.online', username: 'demo-user', password: 'demo-pass', outputFormat: 'auto' };
  install(settings, function(url) {
    if (url.includes('/player_api.php') && !url.includes('action=')) return response({ user_info: { auth: 1, status: 'Active' }, server_info: {} });
    if (url.includes('api.themoviedb.org/3/tv/100')) return response({ id: 100, name: 'Example Series', original_name: 'Example Series', first_air_date: '2020-01-01' });
    if (url.includes('action=get_series_info')) return response({ episodes: { '2': [{ id: 9021, episode_num: 3, title: 'The Test', container_extension: 'mkv', season: 2 }] } });
    if (url.includes('action=get_series')) return response([{ series_id: 900, name: 'Example Series', releaseDate: '2020' }]);
    throw new Error('Unexpected URL: ' + url);
  });
  const streams = await provider.getStreams('100', 'tv', 2, 3);
  assert.equal(streams.length, 1);
  assert.equal(streams[0].url, 'https://cinemana-pr.online/series/demo-user/demo-pass/9021.mkv');
  assert.match(streams[0].title, /^S2E3/);
});
