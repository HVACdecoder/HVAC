# HVAC field codes

Installable web app for HVAC technicians: error codes with test modes, model/serial decoder with rating-plate photo
reading, manufacturer manuals and parts lists, and field tools (PT chart and charging, capacitor and other calculators,
recall check, warranty links).

- `public/` is the built website. Every push to `main` publishes it to GitHub Pages
  (`.github/workflows/pages.yml`). `worker.js` and `wrangler.jsonc` are kept for an optional Cloudflare setup that adds
  the manual-download helper (`/relay`); GitHub Pages doesn't use them.
- `src/` is the source: `app/` (the app), `data/` (research data), `scripts/` (`merge.py` builds the app data,
  `build_site.py` builds the site, `sync_repo.py` copies it here), `site/` (worker source and tests), `docs/`.
