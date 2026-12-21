# hotspot-web

Web viewer, report-sharing Worker, and documentation for [Hotspot](https://github.com/StanleyDE/Hotspot) (`hotspot.enzoku.com`).

## Local development

Requires Node 20+ (zero npm dependencies):

```bash
npm run dev
```

Opens at `http://127.0.0.1:8787`. Local development runs the exact Cloudflare Worker handler (`src/worker.js`) with an in-memory store fallback when KV is not bound.

## Tests and asset budget

```bash
npm test
npm run size
```

## Architecture

- `public/index.html`, `public/styles.css`, `public/app.js`, `public/chart.js`: zero-dependency SPA (`/`, `/docs`, `/docs/:slug`, `/:id`). Parses `report-*.txt`, Remote Admin snippets, and `schema: 1` JSON locally in the browser without uploading unless the user clicks **Share link**. The view is kept in the URL hash (`#tab=breakdown&plugin=Name`).
- `public/lib/parser.js`: shared report parser and Discord summary builder used by both the browser UI and the Worker validator.
- `public/lib/analysis.js`: everything computed from a parsed report (plugin tree, spike timeline, comparison, bug report snippets). No DOM.
- `public/lib/dom.js`: the only place that creates elements. Text always becomes a text node.
- `public/demo-report.js`, `public/demo-compare.js`: built-in demos, loaded on demand. The compare demo is two unedited reports from a test server, also used as test fixtures.
- `public/docs-data.js`: structured documentation pages for `/docs`. Add an entry to `DOCS_PAGES` to add a new page.
- `src/worker.js` + `wrangler.jsonc`: Cloudflare Worker serving static assets plus `POST /api/reports` and `GET /api/reports/:id` with size cap (512 KB), rate limit, TTL (30 days), and strict CSP headers.

## Deploying to Cloudflare Workers

1. Create a KV namespace: `npx wrangler kv namespace create REPORTS`
2. Put your namespace ID and custom route into `wrangler.jsonc`.
3. Deploy: `npx wrangler deploy`

## License

Licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE) (`PolyForm-Noncommercial-1.0.0`). Free for personal, hobby, and non-commercial use (including self-hosting for your own community server). Commercial use and reselling are not permitted without separate written permission.
