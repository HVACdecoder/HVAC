# Putting HVAC field codes on the web (Cloudflare Pages + sign-in)

The app becomes a private website at `https://<your-name>.pages.dev`. Only you can open it: Cloudflare asks for your
email and sends you a 6-digit code. After that you can install it on your phone, and it works with no signal.

Everything here is free. It takes about 20 minutes the first time.

What you upload: **`dist/hvac-site.zip`** (made by `python3 scripts/build_site.py`). It already contains the app,
the offline support, and the small "manual download helper" (`_worker.js`) that lets **Save offline** fetch
manufacturer PDFs.

---

## 1. Make a free Cloudflare account

1. Go to <https://dash.cloudflare.com/sign-up>, enter your email and a password, and confirm your email.
2. You don't need to add a domain. Skip any "add a site" prompts.

## 2. Upload the website

1. In the Cloudflare dashboard, open **Workers & Pages** (left menu).
2. Select **Create application**, choose **Pages**, then **Drag and drop your files** (the button may say
   **Upload assets** → **Get started**).
3. **Project name**: type a name, for example `hvac-codes-4821`. This becomes the address
   `https://hvac-codes-4821.pages.dev`, so pick something not easy to guess. Select **Create project**.
4. Drag **`hvac-site.zip`** into the upload box (or select it). Wait until every file shows as uploaded, then select
   **Deploy site** / **Save and Deploy**.
5. Open the address it shows (`https://<name>.pages.dev`). The app should load.

> The site is public until you finish step 3, so do step 3 right away. (Nobody knows the address yet.)

Notes from Cloudflare's docs: drag and drop accepts a zip or a folder; it allows up to 1,000 files and 25 MiB per
file (this site has about 45 files, the biggest ~6 MB); and a `_worker.js` file works with drag-and-drop uploads.
Source: <https://developers.cloudflare.com/pages/get-started/direct-upload/>

## 3. Lock it so only you can open it (Cloudflare Access, free)

### 3a. Turn on Zero Trust (one time)
1. In the dashboard, open **Zero Trust** (left menu).
2. Pick a **team name** (anything, e.g. `my-hvac`) and choose the **Free** plan. Cloudflare may ask for a card even
   for the Free plan; the Free plan costs $0.

### 3b. Turn on "email me a code" sign-in
1. **Zero Trust** → **Integrations** → **Identity providers**.
2. **Add new identity provider** → **One-time PIN**. Save.

Source: <https://developers.cloudflare.com/cloudflare-one/identity/one-time-pin/>

### 3c. Protect the site
Cloudflare's own way to protect a `*.pages.dev` address:

1. **Workers & Pages** → your project → **Settings** → **General** → **Enable access policy**.
   (By itself this only protects preview copies, not the main address. The next steps fix that.)
2. Select **Manage** next to the Access policy it just made. This opens the Access application.
3. Select **Configure** (or **Edit**) on that application. Under **Public hostname**, the **Subdomain** field has a
   `*`. **Delete the `*`** so the hostname is exactly `<name>.pages.dev`. Save. (If it complains about the name,
   change the **Application name**, e.g. add "main".)
4. In the same application:
   - **Policies**: make sure there is one policy with **Action: Allow** and a rule **Include → Emails → your
     email address**. Remove any other "allow" rule you don't want.
   - **Login methods**: tick **One-time PIN**.
   - **Session duration**: **1 month**, so the installed app doesn't keep asking you to sign in.
   Save.
5. Back in **Workers & Pages** → your project → **Settings** → **General**, select **Enable access policy** again.
   This makes a second application for preview copies (`*.<name>.pages.dev`). Give it the same policy (Allow,
   Include → Emails → your email), One-time PIN, 1 month.
6. Check: in **Zero Trust** → **Access controls** → **Applications** you now have two applications: one for
   `<name>.pages.dev` and one for `*.<name>.pages.dev`.

Sources: <https://developers.cloudflare.com/pages/platform/known-issues/> ("Enable Access on your `*.pages.dev`
domain"), <https://developers.cloudflare.com/pages/configuration/preview-deployments/>,
<https://developers.cloudflare.com/cloudflare-one/policies/access/policy-management/>,
<https://developers.cloudflare.com/cloudflare-one/applications/configure-apps/self-hosted-public-app/>

### 3d. Test it
Open `https://<name>.pages.dev` in a private/incognito window. You should see a Cloudflare sign-in page. Enter your
email, then the code from the email (it expires in 10 minutes). The app opens. Try a different email: no code
arrives — that's correct.

If the code email doesn't show up, check spam for mail from `noreply@notify.cloudflare.com`.

## 4. Install it on your phone

The first time, open it **with signal** and leave it open until the strip under the header says
**Saved for offline use** (it shows "Saving the app for offline use… 63%" while it works; about 26 MB).

**Android (Chrome, Edge or Samsung Internet)**
1. Open `https://<name>.pages.dev`, sign in.
2. Tap **Install** in the strip under the header — or **Tools → Install & offline → Install** — or the browser menu
   **⋮ → Install app / Add to Home screen**.
3. Open it from the new icon.

**iPhone / iPad (Safari)**
1. Open `https://<name>.pages.dev` in **Safari**, sign in.
2. Tap **Share** (square with an arrow) → **Add to Home Screen** → make sure **Open as Web App** is on → **Add**.
   (The app shows these steps too: **Show me how**, or **Tools → Install & offline**.)
3. Open it from the new icon and **sign in once more** — iPhone keeps Home Screen apps' sign-ins separate from
   Safari. Leave it open until **Saved for offline use** shows.

After that it works with no signal: Codes, Decode (including reading plate photos), Manuals search, saved manuals
and Tools. Only opening a manufacturer's link or saving a new manual needs signal.

## 5. Updating the app

1. Build the new zip: `python3 scripts/build_site.py` (or ask Claude to do it). It makes a new
   `dist/hvac-site.zip` with a new version number.
2. **Workers & Pages** → your project → **Create new deployment** → **Production** → drop in the new zip →
   **Save and Deploy**.
3. Next time the app is open with signal (it checks when opened and every 30 minutes), it downloads only the files
   that changed and shows **Update available — Reload**. Tap **Reload** when you're not in the middle of something.
   (Tap **Later** and it updates next time the app is fully closed and reopened.)

Your saved manuals and photos stay put across updates.

## 6. If something's off

- **"Your sign-in has expired" strip**: the app still works offline. Tap **Sign in** when you have signal to get
  updates and to save manuals again. To make this rarer, raise the **Session duration** in step 3c.
- **Save offline doesn't download a manual**: some manufacturer sites block downloads from servers too. The app
  then shows the two-step "open the PDF, then add the downloaded file" route, which always works.
- **Install button doesn't show on Android**: use the browser menu **⋮ → Install app**. It's hidden once installed.
- **Upload shows a red warning next to a file**: a file was too big; re-upload the whole zip (Cloudflare can't
  replace one file).
- **Drag and drop ever refuses the `_worker.js` helper**: deploy the same folder from a computer with Node.js
  installed instead:
  `npx wrangler pages deploy dist/site --project-name <name>` (it asks you to log in to Cloudflare the first time).
  Source: <https://developers.cloudflare.com/pages/get-started/direct-upload/>

---

### For reference: what's in the upload
| File | Purpose |
|---|---|
| `index.html`, `*.js`, `*.json`, `ocr/`, `pdfjs/`, `fonts/`, `tools/` | the app |
| `sw.js` | offline copy of the whole app (version + file list filled in by the build) |
| `manifest.webmanifest`, `icon-*.png`, `apple-touch-icon.png` | install name and icons |
| `_worker.js` | serves the files, and `/relay?url=…` downloads manufacturer PDFs for **Save offline** (only from sites in the manuals list, PDFs only, up to 100 MB, nothing stored) |
| `_routes.json` | only `/relay` runs the helper; everything else is served directly |
| `_headers` | caching rules |
| `version.txt` | the build's version number |

Advanced-mode worker docs: <https://developers.cloudflare.com/pages/functions/advanced-mode/>
