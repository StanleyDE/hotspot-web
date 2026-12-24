# hotspot-web

The report viewer at [hotspot.enzoku.com](https://hotspot.enzoku.com). It opens reports from [Hotspot](https://github.com/StanleyDE/Hotspot), a plugin that finds out what is slowing an SCP: Secret Laboratory server down, and lets you sort, search and compare what's in them.

Have a look without a server of your own: [demo report](https://hotspot.enzoku.com/#demo=report) · [before and after](https://hotspot.enzoku.com/#demo=compare)

![A report from a test server, with the time each method of one plugin takes](docs/viewer.png)

If you run a server, you only need the website and the [plugin](https://github.com/StanleyDE/Hotspot#installation). This repo is for reading the code, changing it or hosting your own copy.

## Opening a report

- Run `hotspot report` on the server and drop the `report-*.txt` anywhere on the page.
- Or copy the output of `hotspot`, `hotspot top`, `hotspot spikes` or `hotspot network` from the console and press Ctrl+V.
- Or run `hotspot share` and open the link it gives you.

The first two never leave your browser. The page parses the text itself and only uploads it when you click **Share link**.

Start with **Spikes** if the server hitches, and with **Breakdown** if the tick rate is low all the time. Click a dot in the timeline to see what ran in that frame. The timeline needs a report from Hotspot 1.3.0 or newer; older ones get a bar chart of their slow frames instead. The [docs](https://hotspot.enzoku.com/docs/viewer) explain the other tabs, the colors and the shortcuts.

## Before and after

Changed something and want to know if it helped? Open one report, go to **Compare** and drop the second one there. The older one counts as "before".

![Two reports compared: one coroutine went from 20.92 to 1.23 ms per second](docs/compare.png)

Small differences stay grey, because two runs are never exactly the same: up to 5% for `ms/s`, up to 10% for `max ms` and `KB/s`.

## What happens to shared reports

- The text is stored as it is, for 30 days. Hotspot writes no player names or IPs into it, but plugin and method names are in there.
- Anyone with the link can read it. Search engines are told not to list it.
- You can delete it earlier. The browser you shared from has a **Delete report** button, and since Hotspot 1.4.0 `hotspot share` also gives you a delete link.
- Your IP is used for the upload limit and isn't saved with the report.

The link remembers the open tab, the plugin and the slow frame, so you can send someone straight to the one you mean.

## Running it locally

You need Node 20 or newer. There is nothing to install.

```
npm run dev
```

Then open `http://127.0.0.1:8787`. It runs the same code as the real site, but shared reports only live in memory and are gone when you stop it. Set `PORT` if 8787 is taken.

`npm test` runs the tests. `npm run size` lists the file sizes and fails if the page loads anything from another domain.

## Hosting your own

The site is a single Cloudflare Worker with a KV namespace for shared reports. You need a Cloudflare account and Wrangler 4.36 or newer.

1. Create the namespace:

   ```
   npx wrangler kv namespace create REPORTS
   ```

2. In `wrangler.jsonc`, replace the `id` under `kv_namespaces` with the one you just got, and `hotspot.enzoku.com` under `routes` with your domain.
3. Deploy it:

   ```
   npx wrangler deploy
   ```

4. Open `https://your-domain/api/health`. It should answer `{"ok":true,"storage":"kv"}`. If it says `memory`, the namespace isn't connected and shared links won't last.
5. Set `share_url` in Hotspot's `config.yml` to your domain and restart the server.

| Limit | Default | Where to change it |
|---|---|---|
| Report size | 512 KB | `MAX_REPORT_BYTES` in `wrangler.jsonc` |
| Kept for | 30 days | `REPORT_TTL_SECONDS` in `wrangler.jsonc` |
| Uploads per minute | 10 per IP | `ratelimits` in `wrangler.jsonc` |
| Uploads in 10 minutes | 20 per IP | `RATE_LIMIT_MAX_REQUESTS`, as an extra entry under `vars` |

For IPv6, a whole /64 counts as one IP. Cloudflare counts the first upload limit per location and the second one per running Worker instance, so they stop floods but aren't exact. If another Worker on your account already uses the rate limit `namespace_id` 8787, pick a different number.

## Where things are

| | |
|---|---|
| `public/lib/parser.js` | Turns report text into data. The Worker uses it too, to refuse anything that isn't a report |
| `public/lib/analysis.js` | Sorting, spike causes and the comparison |
| `public/app.js`, `public/chart.js` | The page and the timeline |
| `public/docs-data.js` | The text under `/docs` |
| `public/demo-*.js` | The demos. The compare demo is two unedited reports; the other one is put together from real output, with a made-up timeline |
| `src/worker.js` | Upload, download and delete, link previews, security headers |
| `tests/` | Tests for all of it, with real reports in `fixtures/` |

A report opens wrong or not at all? Open an issue and attach the file.

## License

[PolyForm Noncommercial 1.0.0](LICENSE). You can read it, change it and host it for yourself or your community server. Selling it or using it commercially needs my permission first.
