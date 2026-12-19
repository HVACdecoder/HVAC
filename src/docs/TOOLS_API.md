# Tools tab module contract (offline HVAC app)

The app (/home/claude/hvac/app/index.html, plain JS, no build step) has a "Tools" tab. Each tool is a plain script file in /home/claude/hvac/app/tools/ that registers itself:

```js
(window.HVACTools = window.HVACTools || []).push({
  id: 'pt-chart',              // unique, ascii
  title: 'PT chart',           // short
  summary: 'Saturation temps for R-410A, R-454B, R-32, R-22',
  order: 10,                   // sort order in the Tools list
  render(el, ctx) { ... }      // draw the tool into el (an empty <div>); ctx = { esc, store }
});
```

- `ctx.esc(s)` escapes text for HTML; `ctx.store.get(key, default)` / `ctx.store.set(key, value)` persist small settings (localStorage, may be unavailable — handle that).
- The tool owns everything inside `el`; bind events inside it (el.addEventListener). It may be rendered more than once; don't leak global listeners.
- Data files go in /home/claude/hvac/app/tools/ as .json (fetch('tools/xyz.json')) or inline in the script. Everything must work fully offline. No network calls, no CDNs.
- Styling: use the app's CSS variables: --bg, --ink, --mute, --line, --card, --blue, --blue2, --red, --red2, --amber; Archivo font is inherited. Must read well in light AND dark mode (the app sets data-theme on <html>; use the variables, don't hardcode colors except accents). Put tool CSS in a <style> you inject once (id = tool id + '-css'). Inputs: font-size ≥16px, 44px touch targets, inputmode="decimal" for numbers. Phone width 360–430px first.
- Units: US units by default (°F, psig, inches w.c., CFM, BTU/h), with a °C/kPa toggle where it makes sense, remembered via ctx.store.
- No alert/confirm/prompt; no window.open (plain <a href> only).
- Safety: show clear notes where results drive real work (e.g. "Verify with the manufacturer's charging chart on the unit"); never suggest bypassing safeties.

Test your tool: write a small Playwright test (Python, `executable_path="/usr/bin/google-chrome"`, viewport 390x844, light and dark) serving /home/claude/hvac/app with python http.server (map .mjs to text/javascript), open index.html#tools, open your tool, exercise it, check no console errors, take screenshots and LOOK at them. The Tools tab host may still be landing while you work — if it isn't there yet, test with a tiny harness page that loads your script and calls render on a div with the CSS variables defined.
