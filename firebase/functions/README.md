# Information feed

The public news feed combines the 300 written-news entries in
`info_sources_seed.json` with the video-channel links in
`info_video_sources_seed.json`. The video collector resolves YouTube channel
links to the official Atom feed and preserves each video's published metadata
and thumbnail. Both content types are generated in the same JSON feed;
per-source video failures are reported in `sources-status.json` and do not
discard collected written articles. File-output collection is independent of
Firestore and requires no Firebase Admin credentials. Article reads in the
browser use the public JSON feed; Firestore remains for authorized visitor
personalization only.

## Local collection

From the repository root, run:

```powershell
npm --prefix .\firebase\functions run collect:public
```

This performs the real written RSS and YouTube Atom requests and writes
ignored build output to
`firebase/functions/publication/feed.json`,
`firebase/functions/publication/sources-status.json`, and `.nojekyll`.
`--dry-run` still reports collection statistics without writing output.

Video records are deduplicated by canonical video URL, include an explicit
`contentType: "video"` discriminator, and use the official YouTube player only
after a visitor activates the play control. A channel URL is never emitted as
a video item; a channel that cannot be resolved or whose public feed is
unavailable is reported as a failed source.

The public feed contains only items published in the rolling 24 hours and
rejects undated or invalid records. The complete feed is not capped; its
`feed-p*.json` pages keep each page under 250 KiB, while `home-feed.json`
selects at most 80 items and three items per source. Each record keeps
`publishedAt` separate from `collectedAt`; `generatedAt` is the feed creation
time. `sources-status.json` records the outcome and categorized cause for each
source without visitor data or credentials.

## Separate GitHub Pages repository

The existing `ibrahim-djime/diak` Pages site already hosts the Lumesys website,
so it must not be used to deploy the feed. The prepared workflow template is
`templates/lumesys-feed/rss-feed.yml`. After creating the separate
`ibrahim-djime/lumesys-feed` repository, copy this template to
`.github/workflows/rss-feed.yml` in that repository. Configure Pages there
with **Settings → Pages → Source → GitHub Actions** and allow the
`github-pages` deployment environment.

The template runs at `7,37 * * * *` UTC or via `workflow_dispatch`, does not
cancel an active collection, and uses the automatically provided `GITHUB_TOKEN`
for Pages deployment. It checks out this public repository's `main` branch,
collects the catalog, and publishes only the generated JSON files. The template
is deliberately outside this repository's active `.github/workflows` folder.

The expected feed URL is
`https://ibrahim-djime.github.io/lumesys-feed/feed.json`. The frontend requests
that absolute URL with CORS enabled and a cache-busting version parameter. If
the request fails, a local feed is used only when its `generatedAt` and each
article's `publishedAt` are within the last 24 hours. The service worker does
not cache feed JSON.

After the separate repository is created and published, verify:

1. `feed.json` and `sources-status.json` return HTTP 200 and valid JSON.
2. `generatedAt` is less than 24 hours old, and all displayed
   `publishedAt` values are within the rolling 24-hour window.
3. The response has permissive CORS headers and the Vercel page can parse and
   render the JSON; an HTTP 200 alone is insufficient.
4. Vercel CSP/security headers allow `https://ibrahim-djime.github.io`.
5. Cache headers and the service worker do not preserve an older feed.

These deployment and cross-origin checks require publication and have not yet
been run. No deployment, commit, or push is performed by this local workflow
preparation.
