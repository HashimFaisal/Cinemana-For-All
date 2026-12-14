# Cinemana For All

Independent Cinemana Xtream provider for Nuvio Enhanced.

## Preview build

Install the preview manifest in Nuvio Enhanced:

https://raw.githubusercontent.com/HashimFaisal/Cinemana-For-All/preview/0.1.0/manifest.json

The preview currently supports movies and TV episodes. Live TV is intentionally out of scope for this first build.

## Configure

1. Add the manifest URL above in Nuvio Enhanced under Settings > Plugins.
2. Enable the provider named CVN-Cinemana For All.
3. Open its settings and enter the server address, username, and password supplied by your provider.
4. Save the settings and test a movie, then a selected series episode.

Credentials are stored in Nuvio's local per-plugin settings. They are not committed to this repository, included in the manifest, or written to plugin logs.

## Implementation notes

- Xtream API login check through player_api.php.
- TMDB ID / IMDb ID metadata resolution and title + year matching.
- Movie lookup through get_vod_streams and get_vod_info.
- Series lookup through get_series and get_series_info.
- Playback URLs use the returned stream IDs and the provider's container extension.
- Ambiguous title matches are rejected rather than selecting a likely wrong item.

## Development tests

Run:

`npm test`

The tests use mock API responses and demo-only credentials. They do not contact the provider or validate a real account.
