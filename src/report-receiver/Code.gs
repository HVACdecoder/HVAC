/**
 * HVAC Field Codes — read-error report receiver (Google Apps Script web app).
 * Saves each report from the app into your Google Drive:
 *   - a folder "HVAC plate read reports" with one subfolder per report (report.json + plate.jpg)
 *   - a Google Sheet "HVAC plate read reports log" with one row per report
 *
 * Setup (about 2 minutes):
 *  1. Go to https://script.google.com → New project. Delete the sample code and paste this whole file.
 *  2. Change SHARED_KEY below to any long random word (the app sends it so strangers can't post to your Drive).
 *  3. Click Deploy → New deployment → type "Web app".
 *       Execute as: Me    Who has access: Anyone
 *     Click Deploy, allow the permissions it asks for (Drive + Sheets, your account only).
 *  4. Copy the "Web app URL" (ends in /exec) and send it, with your SHARED_KEY, to be put in the app.
 */
const SHARED_KEY = 'change-me-to-a-long-random-word';
const FOLDER_NAME = 'HVAC plate read reports';
const SHEET_NAME = 'HVAC plate read reports log';
const MAX_JSON = 5 * 1024 * 1024, MAX_JPEG = 8 * 1024 * 1024;

function doPost(e) {
  try {
    const body = JSON.parse(e.postData && e.postData.contents || '{}');
    if (body.key !== SHARED_KEY) return out({ ok: false, error: 'bad key' });
    const json = String(body.json || '');
    if (!json || json.length > MAX_JSON) return out({ ok: false, error: 'bad report' });
    const report = JSON.parse(json);
    const id = String(body.id || Utilities.getUuid()).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || Utilities.getUuid();

    const root = folder(FOLDER_NAME, DriveApp.getRootFolder());
    // Same id twice (an app retry) → reuse the folder instead of duplicating.
    const dir = folder(new Date().toISOString().slice(0, 10) + ' ' + id, root);
    const isRetry = dir.getFilesByName('report.json').hasNext();
    if (!isRetry) dir.createFile('report.json', json, MimeType.PLAIN_TEXT);
    let photoUrl = '';
    if (body.jpeg) {
      const bytes = Utilities.base64Decode(String(body.jpeg).replace(/^data:[^,]*,/, ''));
      if (bytes.length <= MAX_JPEG && !dir.getFilesByName('plate.jpg').hasNext()) photoUrl = dir.createFile(Utilities.newBlob(bytes, 'image/jpeg', 'plate.jpg')).getUrl();
    }
    if (isRetry) return out({ ok: true, id: id, duplicate: true });  // app retried after a lost reply: already logged
    const read = report.read || {}, fixed = report.corrected || {};
    sheet(root).appendRow([new Date(), id, (report.wrong || []).join(' + '), report.brand || read.brand || '',
      read.model || '', fixed.model || '', read.serial || '', fixed.serial || '', report.appVersion || '', report.device || '', dir.getUrl(), photoUrl]);
    return out({ ok: true, id: id });
  } catch (err) {
    return out({ ok: false, error: String(err).slice(0, 200) });
  }
}
function doGet() { return out({ ok: true, service: 'hvac-report-receiver' }); }

function folder(name, parent) { const it = parent.getFoldersByName(name); return it.hasNext() ? it.next() : parent.createFolder(name); }
function sheet(root) {
  const it = root.getFilesByName(SHEET_NAME);
  let ss;
  if (it.hasNext()) ss = SpreadsheetApp.open(it.next());
  else {
    ss = SpreadsheetApp.create(SHEET_NAME);
    DriveApp.getFileById(ss.getId()).moveTo(root);
    ss.getSheets()[0].appendRow(['Received', 'Report id', 'Wrong', 'Brand', 'Model read', 'Model corrected', 'Serial read', 'Serial corrected', 'App version', 'Device', 'Folder', 'Photo']);
  }
  return ss.getSheets()[0];
}
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
