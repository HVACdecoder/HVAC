# HVAC field codes

Installable web app for HVAC technicians: error codes with test modes, model/serial decoder with rating-plate photo
reading, manufacturer manuals and parts lists, and field tools (PT chart and charging, capacitor and other calculators,
recall check, warranty links).

- `public/` is the built website that Cloudflare serves. `worker.js` only handles `/relay` (downloads manufacturer PDFs
  for "Save offline"). `wrangler.jsonc` is the Cloudflare config; every push to `main` deploys.
- `src/` is the source: `app/` (the app), `data/` (research data), `scripts/` (`merge.py` builds the app data,
  `build_site.py` builds the site, `sync_repo.py` copies it here), `site/` (worker source and tests), `docs/`.
