# HVAC field codes — offline web app

Files:
- `index.html` — the app
- `data.json` — the code library and troubleshooting trees
- `sw.js` — the offline cache. Bump `VERSION` in it whenever `data.json` changes.
- `manifest.webmanifest`, `icon.svg`, `icon-192.png`, `icon-512.png` — the install name and icons

## Put it online (needed for offline use and install)

Upload this folder to any static host with HTTPS, such as GitHub Pages, Netlify or Cloudflare Pages; all three have free tiers. Then open the address in Chrome on Android, tap ⋮ → **Install app**. After the first load it works with no signal.

## Publish to the Google Play Store

1. Host the folder as above, on a domain you control.
2. Install Node.js and run `npx @bubblewrap/cli init --manifest https://YOUR-DOMAIN/manifest.webmanifest`, then `npx @bubblewrap/cli build`. This wraps the site as a Trusted Web Activity and produces an `.aab` file.
3. Upload the generated `assetlinks.json` to `https://YOUR-DOMAIN/.well-known/assetlinks.json`, so the app opens without a browser bar.
4. Create a Google Play developer account ($25 one-time), then upload the `.aab` in Play Console.

Before going public:
- Keep the footer disclaimer.
- Have the codes reviewed.
- Consider asking a lawyer about using manufacturer brand names.
