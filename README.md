# hotspot-web

The web viewer behind [hotspot.enzoku.com](https://hotspot.enzoku.com), built for [Hotspot](https://github.com/StanleyDE/Hotspot) reports from SCP: Secret Laboratory servers.

![Hotspot report viewer with frame-time timeline and per-plugin breakdown](docs/viewer.png)

## What it does

Drop a `report-*.txt` file onto the page or paste output straight from the Remote Admin or server console (`hotspot`, `hotspot top`, `hotspot spikes`, `hotspot network`). Everything is parsed in the browser. Nothing is uploaded unless you click **Share link** or run `hotspot share` on the server.

- **Timeline & spikes.** Reports from Hotspot 1.3.0+ include 10-second frame-time and player buckets, shown as a continuous chart with idle gaps, GC markers and clickable spikes. Older reports without a timeline show the spike bar chart instead.
- **Per-plugin breakdown.** Groups event handlers, coroutines, Harmony patches and Unity components by plugin, with search, sorting (`ms/s`, `max ms`, `KB/s`, `calls`, `errors`) and copyable bug-report snippets.
- **Before / after compare.** Open a second report in the Compare tab to see what got faster or slower between two rounds or plugin versions.
- **Shareable links.** Clicking **Share link** (or running `hotspot share` in-game) posts the plain report text to `/api/reports` and returns a short URL that expires after 30 days. The browser you shared from shows a **Delete report** button. Hotspot versions after 1.3.0 also log a link for deleting it. Shared reports are marked `noindex`. The active tab, selected plugin and opened spike stay in the URL hash so you can link straight to a specific hitch.

![Before and after report comparison](docs/compare.png)

## Running it locally

Needs Node 20 or newer. There are no npm dependencies to install.

```bash
npm run dev
```

This starts a local server on `http://127.0.0.1:8787` using the same handler as the Cloudflare Worker, backed by an in-memory store instead of KV.

To run the test suite and check the gzipped bundle size:

```bash
npm test
npm run size
```

## Self-hosting on Cloudflare Workers

If you want your own instance for `share_url` in Hotspot's `config.yml`:

1. Create a KV namespace:
   ```bash
   npx wrangler kv namespace create REPORTS
   ```
2. Put the namespace ID and your domain into `wrangler.jsonc`.
3. Deploy:
   ```bash
   npx wrangler deploy
   ```

The Worker caps uploads at 512 KB and expires stored reports after 30 days. Each IP (each /64 for IPv6) gets 10 uploads a minute through the `UPLOAD_LIMITER` binding, which Cloudflare counts per location, and 20 in 10 minutes per Worker instance. The binding needs Wrangler 4.36 or newer; change its `namespace_id` if another Worker on your account already uses it.

## Files

- `public/`: the static frontend (`index.html`, `styles.css`, `app.js`, `chart.js`) plus the shared parser and analysis helpers in `public/lib/`.
- `public/demo-report.js`: the demo report, put together from real test server output with a made-up player timeline.
- `public/demo-compare.js`: two unedited reports from the same test server for the compare demo.
- `public/docs-data.js`: the `/docs` pages.
- `src/worker.js`: Cloudflare Worker for `/api/reports` (POST/GET/DELETE), validation and response headers.
- `tests/`: parser, analysis, UI, XSS and Worker tests (`node:test`).

## License

[PolyForm Noncommercial License 1.0.0](LICENSE) (`PolyForm-Noncommercial-1.0.0`).

You are free to read the code, modify it and host it for personal use or your own community server. Commercial use and reselling are not allowed without written permission.
