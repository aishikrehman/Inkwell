# Media extras: Flickr, Google Photos, ShootMe, AV cutter, Voice typing

Five small tools in the Files category. Core logic in `packages/core/src/mediax.ts` (tests `mediax.test.ts`), routes in `apps/api/src/routes/mediax.ts`, pages `Flickr.vue`, `GPhotos.vue`, `ShootMe.vue`, `AvTrim.vue`, `Voice.vue`, components in `apps/web/src/components/mediax/` and `apps/web/src/components/VoiceTyping.vue`.

## Endpoints

| Method | Path | Login | Body / query | Answer |
|---|---|---|---|---|
| GET | `/api/mediax/config` | no | | `{ flickr: boolean, google: { clientId, apiKey, appId } \| null }` |
| POST | `/api/mediax/flickr/list` | no | `{ input, page?, freeOnly? }` (photo/album/photostream link, flic.kr short link, id, or search words) | `{ kind, title, photos[], page, pages }`; each photo has `license { id, name, free, template }`, `filename`, `text` |
| POST | `/api/mediax/flickr/check` | no | `{ names[], ids[] }` | `{ names: [{ name, clean, valid, exists }], onCommons: { id: [file names] } }` |
| POST | `/api/mediax/flickr/text` | no | `{ id, description?, lang?, categories?, review? }` | `{ text, license }` |
| POST | `/api/mediax/flickr/upload` | yes | same as text + `filename`, `ignoreWarnings?` | `{ result: 'success' \| 'warning' \| 'duplicate', filename, descriptionUrl?, warnings?, files? }` |
| GET | `/api/mediax/nearby` | no | `lat`, `lon`, `km` (≤ 10), `lang` | `{ items: [{ id, label, description, lat, lon, image, distance }] }` sorted by distance |

## How it works

- **Flickr** (`/tool/flickr`): needs `WI_FLICKR_KEY`. The server reads Flickr (search asks for free licences only), and on upload reads the photo again so the licence is never taken from the browser. Only CC BY, CC BY-SA, CC0, Public Domain Mark, US Government work and "no known copyright restrictions" pass; NC, ND and all-rights-reserved are refused. The largest size is copied from `*.staticflickr.com`, its SHA-1 is checked against Commons (`duplicate` unless forced), then uploaded to Commons with `{{Information}}`, `{{Taken on}}`, `{{Location}}`, the Commons licence template and, if chosen, `{{FlickrReview}}`. Earlier transfers are found by searching Commons for the Flickr id. Batch uploads wait between files (default 5 s) and have pause/stop.
- **Google Photos** (`/tool/gphotos`): needs `WI_GOOGLE_CLIENT_ID` with the Photos Picker API enabled. The browser gets a token (scope `photospicker.mediaitems.readonly`), opens Google's picker, polls the session and downloads the chosen items itself; nothing passes through the server except the final upload.
- **ShootMe** (`/tool/shootme`): Wikidata items with coordinates around the map centre (WDQS `wikibase:around`, radius from the visible map, max 10 km), amber = no image (P18), blue = has one. Leaflet is loaded from unpkg at runtime; if it can't load, a list sorted by distance is shown. "Upload a photo" opens Commons' UploadWizard with the item label as description.
- **AV cutter** (`/tool/avtrim`): audio is decoded with Web Audio, trimmed with fades and saved as WAV (or WebM/Opus where MediaRecorder supports it); video is cut by playing the part into a canvas stream recorded as WebM. Clips go into the shared upload list (duplicate check, file details, delay, pause/stop) and are uploaded through `/api/media/upload` to the chosen wiki.
- **Voice typing** (`/tool/voice`, component `VoiceTyping.vue`): Web Speech API with a language list; spoken commands (English and Bangla word lists) become wikitext. `VoiceTyping` works with `v-model` (appends) or emits `text` per phrase, so WikiEdit can embed it. "Open in WikiEdit" loads the page, puts the page text plus the dictated text in WikiEdit's draft slot (`wi-wikiedit-draft:<wiki>:<title>`) and opens `/tool/wikiedit?wiki=&title=`; the user reviews and saves there.
