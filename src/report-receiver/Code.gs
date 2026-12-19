/**
 * HVAC Tools — receiver for the app's plate photos (Google Apps Script web app).
 * Saves what the app sends into your Google Drive, in a folder named "HVAC Tools plate data":
 *   - "Training samples": opt-in plate photos with the model/serial the user confirmed
 *   - "Read-error reports": reports sent with the app's "Report read error" button
 *   - a Google Sheet "HVAC Tools plate data log" with one tab for each
 *
 * Setup: paste this whole file into a new project at https://script.google.com, then
 * Deploy -> New deployment -> type "Web app", Execute as: Me, Who has access: Anyone -> Deploy.
 * Nothing in this file needs changing. The key below isn't a password (it's visible in the app's code);
 * it only keeps random web traffic out. The limits below cap how much anyone can send.
 */
const APP_KEY = 'EDPch4R332AzpIEC4ZvMUbHQ';
const ROOT_NAME = 'HVAC Tools plate data';
const SHEET_NAME = 'HVAC Tools plate data log';
const MAX_JSON = 2 * 1024 * 1024, MAX_JPEG = 4 * 1024 * 1024;
const PER_PHONE_PER_HOUR = 40, ALL_PER_HOUR = 300, ALL_PER_DAY = 1500;

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const body = JSON.parse((e.postData && e.postData.contents) || '{}');
    if (body.key !== APP_KEY) return out({ ok: false, error: 'bad key' });
    const type = body.type === 'sample' ? 'sample' : 'report';
    const json = String(body.json || '');
    if (!json || json.length > MAX_JSON) return out({ ok: false, error: 'too big' });
    const data = JSON.parse(json);
    const id = clean(body.id) || Utilities.getUuid();
    const phone = clean(data.install || body.install).slice(0, 40) || 'unknown';

    lock.waitLock(20000);
    if (!allow(phone)) return out({ ok: false, error: 'rate limited', retryLater: true });

    const root = folder(ROOT_NAME, DriveApp.getRootFolder());
    const sub = folder(type === 'sample' ? 'Training samples' : 'Read-error reports', root);
    const dir = folder(new Date().toISOString().slice(0, 10) + ' ' + id, sub);
    if (dir.getFilesByName('data.json').hasNext()) return out({ ok: true, id: id, duplicate: true }); // app retry
    dir.createFile('data.json', json, MimeType.PLAIN_TEXT);
    let photoUrl = '';
    if (body.jpeg) {
      const bytes = Utilities.base64Decode(String(body.jpeg).replace(/^data:[^,]*,/, ''));
      const isJpeg = bytes.length > 3 && (bytes[0] & 255) === 0xFF && (bytes[1] & 255) === 0xD8;
      if (isJpeg && bytes.length <= MAX_JPEG) photoUrl = dir.createFile(Utilities.newBlob(bytes, 'image/jpeg', 'plate.jpg')).getUrl();
    }
    const read = data.read || {}, ok = data.confirmed || data.corrected || {};
    log(root, type, [new Date(), id, phone, data.brand || read.brand || '', read.model || '', ok.model || '',
      read.serial || '', ok.serial || '', type === 'sample' ? (data.edited ? 'edited' : 'as read') : (data.wrong || []).join(' + '),
      data.appVersion || '', data.device || '', dir.getUrl(), photoUrl]);
    return out({ ok: true, id: id });
  } catch (err) {
    return out({ ok: false, error: String(err).slice(0, 200) });
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}
function doGet() { return out({ ok: true, service: 'hvac-tools-receiver' }); }

// Simple limits so a stranger can't fill your Drive: per phone per hour, and overall per hour/day.
function allow(phone) {
  const c = CacheService.getScriptCache(), h = new Date().toISOString().slice(0, 13), d = h.slice(0, 10);
  const keys = ['p:' + phone + ':' + h, 'a:' + h, 'd:' + d], lim = [PER_PHONE_PER_HOUR, ALL_PER_HOUR, ALL_PER_DAY];
  const got = c.getAll(keys);
  for (let i = 0; i < keys.length; i++) if (+(got[keys[i]] || 0) >= lim[i]) return false;
  keys.forEach((k, i) => c.put(k, String(+(got[k] || 0) + 1), i === 2 ? 21600 * 4 : 3700));
  return true;
}
function clean(s) { return String(s || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64); }
function folder(name, parent) { const it = parent.getFoldersByName(name); return it.hasNext() ? it.next() : parent.createFolder(name); }
function log(root, type, row) {
  const it = root.getFilesByName(SHEET_NAME);
  let ss;
  if (it.hasNext()) ss = SpreadsheetApp.open(it.next());
  else { ss = SpreadsheetApp.create(SHEET_NAME); DriveApp.getFileById(ss.getId()).moveTo(root); }
  const tab = type === 'sample' ? 'Training samples' : 'Read-error reports';
  let sh = ss.getSheetByName(tab);
  if (!sh) {
    sh = ss.insertSheet(tab);
    sh.appendRow(['Received', 'Id', 'Phone (anonymous)', 'Brand', 'Model read', 'Model confirmed', 'Serial read', 'Serial confirmed',
      type === 'sample' ? 'User changes' : 'Wrong', 'App version', 'Device', 'Folder', 'Photo']);
    sh.setFrozenRows(1);
    const first = ss.getSheets()[0]; if (first.getName() === 'Sheet1' && first.getLastRow() === 0) ss.deleteSheet(first);
  }
  sh.appendRow(row);
}
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
