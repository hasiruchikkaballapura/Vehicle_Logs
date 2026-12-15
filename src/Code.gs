/**
 * Environmental Outreach Vehicle Log — Code.gs
 * Google Apps Script backend (web app).
 *
 * Tabs are created automatically on first run (doGet / setup()).
 * Existing tabs are kept; any missing header columns are appended.
 */

// ====== CONFIG ======
// The form page lives on GitHub Pages (index.html in the Vehicle_Logs repository) and calls this
// backend through its /exec link. This backend only answers with data; it never shows pages.
const HOSTED_URL = 'https://hasiruchikkaballapura.github.io/Vehicle_Logs/';
// Do NOT edit this code in the Apps Script editor: it is deployed from GitHub (vehicle-log repository)
// and the next update from GitHub would overwrite it.
// Sheet: if this project is bound to the Sheet, nothing to set. If it is a standalone project,
// add Script Property SHEET_ID (Project Settings > Script Properties). No IDs are kept in this code.
const APP_TITLE = 'Environmental Outreach Vehicle Log';
const TIMEZONE = 'Asia/Kolkata';              // used for dates and timestamps
const MAX_FILE_BYTES = 10 * 1024 * 1024;      // 10 MB per uploaded file

// Categories (internal kind -> what people see):
//   dept = Department Fleet, supp = Personal Vehicles (staff / supportive), pers = Guest / Volunteer Vehicles
const SH = {
  SETTINGS: 'Settings',
  DEPT: 'Dept_Vehicles',
  SUPP: 'Staff_Vehicles',
  PERS: 'Guest_Vehicles',
  DEPT_LOG: 'Dept_Log',
  SUPP_LOG: 'Staff_Log',
  PERS_LOG: 'Guest_Log',
  INDENT: 'Indent_Requests',
  DOCS: 'Vehicle_Documents',
  DOC_LOG: 'Doc_Access_Log',
  ODO: 'Odometer_Updates'
};

// Tabs renamed on 4 Dec 2026. If only the old tab exists, it is renamed (data kept) instead of making a new one.
const LEGACY_NAMES = {
  Staff_Vehicles: 'Supportive_Vehicles', Staff_Log: 'Supportive_Log',
  Guest_Vehicles: 'Personal_Vehicles', Guest_Log: 'Personal_Log'
};
const KIND_LABEL = { dept: 'Department Fleet', supp: 'Personal Vehicles (Staff)', pers: 'Guest / Volunteer' };
const DOC_TYPES = ['RC', 'Insurance', 'Pollution / PUC', 'Fitness', 'Permit', 'Other'];
const FUELS = ['Petrol', 'Diesel', 'CNG', 'Electric'];

const HEADERS = {
  Settings: ['Key', 'Value', 'Notes'],
  Dept_Vehicles: ['Vehicle_ID', 'Vehicle_Number', 'Vehicle_Name', 'Vehicle_Type', 'Fuel_Type',
    'Current_Odometer_KM', 'Status', 'Photo_URL', 'Document_URLs', 'QR_Link', 'Added_On', 'Last_Updated'],
  Staff_Vehicles: ['Vehicle_ID', 'Vehicle_Number', 'Vehicle_Name', 'Owner_Name', 'Fuel_Type',
    'Last_Ending_KM', 'Status', 'Photo_URL', 'Document_URLs', 'Added_On', 'Last_Updated', 'Phone'],
  Guest_Vehicles: ['Vehicle_ID', 'Vehicle_Number', 'Owner_Name', 'Phone', 'Vehicle_Type', 'Fuel_Type',
    'Last_Ending_KM', 'Status', 'Photo_URL', 'Document_URLs', 'Added_On', 'Last_Updated', 'Vehicle_Name'],
  Dept_Log: ['Timestamp', 'Log_ID', 'Vehicle_ID', 'Vehicle_Number', 'Driver_Name', 'Trip_Date',
    'Starting_KM', 'Ending_KM', 'Total_KM', 'Purpose', 'From_Location', 'To_Location',
    'Fuel_Filled', 'Fuel_Type', 'Payment_Mode', 'Indent_No', 'Fuel_Litres', 'Fuel_Amount', 'Remarks', 'Submitted_By',
    'Odometer_Corrected_From'],
  Staff_Log: ['Timestamp', 'Log_ID', 'Vehicle_ID', 'Vehicle_Number', 'Driver_Name', 'Trip_Date',
    'Starting_KM', 'Ending_KM', 'Total_KM', 'Purpose', 'From_Location', 'To_Location',
    'Fuel_Filled', 'Fuel_Type', 'Payment_Mode', 'Indent_No', 'Fuel_Litres', 'Fuel_Amount', 'Remarks', 'Submitted_By'],
  // Order chosen so a trip reads left to right: who, when, why, how the KM was recorded, then KM or photo links.
  Guest_Log: ['Timestamp', 'Log_ID', 'Trip_Type', 'Trip_Date', 'Vehicle_Number', 'Owner_Name', 'Driver_Name', 'Owner_Phone',
    'Purpose', 'KM_Entry', 'Starting_KM', 'Ending_KM', 'Total_KM', 'Start_KM_Photo_URL', 'End_KM_Photo_URL',
    'From_Location', 'To_Location', 'Fuel_Filled', 'Fuel_Amount', 'Fuel_Bill_URL', 'Remarks', 'Vehicle_ID', 'Submitted_By'],
  Indent_Requests: ['Timestamp', 'Vehicle_Number', 'Fuel_Type', 'Litres', 'Needed_On', 'Project'],
  // One row per document file. Doc_Type and Expiry_Date can also be typed here directly.
  // A row may have an Expiry_Date but no File_URL yet ("Image not added yet"); the upload later fills that row.
  Vehicle_Documents: ['Vehicle_Number', 'Category', 'Doc_Type', 'Expiry_Date', 'File_URL', 'Vehicle_ID', 'Added_On', 'Valid_From'],
  Doc_Access_Log: ['Timestamp', 'Name', 'Phone', 'Vehicle_Number', 'Category', 'Source'],
  Odometer_Updates: ['Timestamp', 'Vehicle_Number', 'Old_KM', 'New_KM', 'Name', 'Source']
};

const DEFAULT_SETTINGS = [
  ['ALLOW_CNG_CASH', 'TRUE', 'TRUE = Department Fleet may pay Cash for CNG only; FALSE = Indent only'],
  ['Coordinator_WhatsApp', '91XXXXXXXXXX', 'WhatsApp number(s) for Indent in Advance, e.g. 9876543210; separate several with commas']
];

// Upload folders: chosen by the owner, kept in Script Properties. The code never creates folders.
const FOLDER_PROPS = {
  photo: 'VEHICLE_PHOTO_FOLDER_ID',   // photos added with vehicles
  docs: 'VEHICLE_DOCS_FOLDER_ID',     // RC, insurance, PUC and other vehicle documents
  bill: 'FUEL_BILL_FOLDER_ID',        // fuel bill photos from personal vehicle trips
  odometer: 'ODOMETER_PHOTO_FOLDER_ID' // starting / ending KM photos from personal vehicle trips
};

const KIND_SHEET = { dept: SH.DEPT, supp: SH.SUPP, pers: SH.PERS };
const KIND_LOG = { dept: SH.DEPT_LOG, supp: SH.SUPP_LOG, pers: SH.PERS_LOG };

// ====== ACCESS CODE (kept in Script Properties, never in this code) ======
// Script Properties needed: ACCESS_CODE (what users type once per phone) and TOKEN_SALT (long random text).
// A phone that enters the right code gets a token saved on that phone, so it is not asked again.
// Changing ACCESS_CODE or TOKEN_SALT makes every phone ask for the code again.
const UNLOCK_MAX_PER_DEVICE = 5;   // wrong codes per phone per 10 minutes
const UNLOCK_MAX_GLOBAL = 30;      // wrong codes from all phones per 10 minutes

function authSecrets_() {
  const p = PropertiesService.getScriptProperties();
  const code = String(p.getProperty('ACCESS_CODE') || '').trim();
  const salt = String(p.getProperty('TOKEN_SALT') || '').trim();
  if (!code || !salt) throw new Error('App not set up yet: add Script Properties ACCESS_CODE and TOKEN_SALT.');
  return { code: code, salt: salt };
}

function cleanDevice_(d) {
  d = String(d || '');
  if (!/^[A-Za-z0-9-]{16,64}$/.test(d)) throw new Error('AUTH: Please reload the app.');
  return d;
}

function makeToken_(device, s) {
  const sig = Utilities.computeHmacSha256Signature(device + '|' + s.code, s.salt);
  return Utilities.base64EncodeWebSafe(sig).replace(/=+$/, '');
}

/** Every function the page calls checks this first. */
// Owner 7 Dec 2026: no access code to open the app. Each phone still sends its own device id
// (used for the PIN wrong-try limits and the Documents unlock key).
function requireAuth_(auth) {
  if (!auth || !cleanDevice_(auth.device)) throw new Error('AUTH: Please reload the app.');
}

/** Called from the lock screen. Returns a token the phone keeps. */
function unlockApp(device, code) {
  const s = authSecrets_();
  device = cleanDevice_(device);
  const cache = CacheService.getScriptCache();
  const dk = 'unlock_' + device, gk = 'unlock_all';
  const d = Number(cache.get(dk) || 0), g = Number(cache.get(gk) || 0);
  if (d >= UNLOCK_MAX_PER_DEVICE || g >= UNLOCK_MAX_GLOBAL) throw new Error('Too many wrong attempts. Try again in 10 minutes.');
  if (String(code || '').trim() !== s.code) {
    cache.put(dk, String(d + 1), 600);
    cache.put(gk, String(g + 1), 600);
    throw new Error('Incorrect access code.');
  }
  cache.remove(dk);
  return makeToken_(device, s);
}

/** "Office note" button (Edit + QR code). PIN is kept in the Settings tab (key Office_PIN), never in code. */
function checkOfficePin(auth, pin) {
  requireAuth_(auth);
  const want = String(settings_().Office_PIN || '').trim();
  if (!want) throw new Error('Office note PIN is not set up. Ask the admin.');
  const cache = CacheService.getScriptCache();
  const dk = 'office_' + cleanDevice_(auth.device);
  const d = Number(cache.get(dk) || 0);
  if (d >= UNLOCK_MAX_PER_DEVICE) throw new Error('Too many wrong attempts. Try again in 10 minutes.');
  if (String(pin || '').trim() !== want) { cache.put(dk, String(d + 1), 600); throw new Error('Wrong PIN.'); }
  cache.remove(dk);
  return teamDocsKey_(cleanDevice_(auth.device), want);   // same PIN also opens Department Vehicles documents
}

/** Documents inside Department Vehicles use the same Office_PIN (one PIN for both, Settings tab, never in code). */
function teamDocsKey_(device, pw) {
  const sig = Utilities.computeHmacSha256Signature(device + '|docs|' + pw, authSecrets_().salt);
  return Utilities.base64EncodeWebSafe(sig).replace(/=+$/, '');
}
function unlockTeamDocs(auth, password) {
  requireAuth_(auth);
  // Either the Office PIN or the Department Vehicles password opens these documents.
  const s = settings_();
  const pins = [s.Office_PIN, s.Dept_Vehicles_PIN].map(function (p) { return String(p || '').trim(); }).filter(String);
  if (!pins.length) throw new Error('PIN is not set up. Ask the admin.');
  const device = cleanDevice_(auth.device);
  const cache = CacheService.getScriptCache(), dk = 'docspw_' + device;
  const d = Number(cache.get(dk) || 0);
  if (d >= UNLOCK_MAX_PER_DEVICE) throw new Error('Too many wrong attempts. Try again in 10 minutes.');
  const got = String(password || '').trim();
  if (pins.indexOf(got) < 0) { cache.put(dk, String(d + 1), 600); throw new Error('Wrong PIN.'); }
  cache.remove(dk);
  return teamDocsKey_(device, got);
}
function requireTeamDocs_(auth, key) {
  const s = settings_(), device = cleanDevice_(auth.device);
  const ok = [s.Office_PIN, s.Dept_Vehicles_PIN].some(function (p) {
    p = String(p || '').trim();
    return p && key && teamDocsKey_(device, p) === String(key);
  });
  if (!ok) throw new Error('DOCS: Enter the PIN to open documents.');
}

/** Password for the "Department Vehicles" button (Settings key Dept_Vehicles_PIN). The same unlock opens its documents. */
function unlockDirectory(auth, pin) {
  requireAuth_(auth);
  const want = String(settings_().Dept_Vehicles_PIN || '').trim();
  if (!want) throw new Error('Department Vehicles password is not set up. Ask the admin.');
  const device = cleanDevice_(auth.device);
  const cache = CacheService.getScriptCache(), dk = 'dirpw_' + device;
  const d = Number(cache.get(dk) || 0);
  if (d >= UNLOCK_MAX_PER_DEVICE) throw new Error('Too many wrong attempts. Try again in 10 minutes.');
  if (String(pin || '').trim() !== want) { cache.put(dk, String(d + 1), 600); throw new Error('Wrong password.'); }
  cache.remove(dk);
  return teamDocsKey_(device, want);
}

// ====== WEB APP ENTRY (data only) ======
function doGet(e) {
  return respond_(function () {
    const action = String((e && e.parameter && e.parameter.action) || '').trim();
    if (action === 'ping') return { time: new Date().toISOString() };
    return { message: 'Vehicle Log backend. Use the form at ' + HOSTED_URL };
  });
}

// Functions the page may call. Each one (except unlockApp) checks the phone's token first.
const API_ = {
  unlockApp: function (a) { return unlockApp(a[0], a[1]); },
  getAppData: function (a) { return getAppData(a[0]); },
  getVehiclePhoto: function (a) { return getVehiclePhoto(a[0], a[1], a[2], a[3], a[4]); },
  getVehicleDocuments: function (a) { return getVehicleDocuments(a[0], a[1], a[2], a[3]); },
  addDeptVehicle: function (a) { return addDeptVehicle(a[0], a[1]); },
  addSupportiveVehicle: function (a) { return addSupportiveVehicle(a[0], a[1]); },
  addPersonalVehicle: function (a) { return addPersonalVehicle(a[0], a[1]); },
  setPersonalStatus: function (a) { return setPersonalStatus(a[0], a[1], a[2]); },
  submitDeptLog: function (a) { return submitDeptLog(a[0], a[1]); },
  submitSupportiveLog: function (a) { return submitSupportiveLog(a[0], a[1]); },
  submitPersonalLog: function (a) { return submitPersonalLog(a[0], a[1]); },
  updateVehicleFiles: function (a) { return updateVehicleFiles(a[0], a[1], a[2], a[3]); },
  logIndentRequest: function (a) { return logIndentRequest(a[0], a[1]); },
  getVehicleAdmin: function (a) { return getVehicleAdmin(a[0], a[1], a[2]); },
  submitQuickTrip: function (a) { return submitQuickTrip(a[0], a[1]); },
  updateOdometer: function (a) { return updateOdometer(a[0], a[1], a[2], a[3]); },
  checkOfficePin: function (a) { return checkOfficePin(a[0], a[1]); },
  unlockTeamDocs: function (a) { return unlockTeamDocs(a[0], a[1]); },
  unlockDirectory: function (a) { return unlockDirectory(a[0], a[1]); }
};

function doPost(e) {
  return respond_(function () {
    let body;
    try { body = JSON.parse(e.postData.contents); } catch (err) { throw new Error('Invalid request.'); }
    const fn = body && Object.prototype.hasOwnProperty.call(API_, body.action) ? API_[body.action] : null;
    if (!fn) throw new Error('Unknown action.');
    return fn(Array.isArray(body.args) ? body.args : []);
  });
}

function respond_(fn) {
  let out;
  try { out = { ok: true, data: fn() }; }
  catch (err) { out = { ok: false, error: String((err && err.message) || err).replace(/^Exception:\s*/, '') }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/** Run once from the editor to authorize and create all tabs. */
function setup() {
  ensureAll_();
  const p = PropertiesService.getScriptProperties();
  Object.keys(FOLDER_PROPS).forEach(function (k) {
    const id = p.getProperty(FOLDER_PROPS[k]);
    let msg = 'NOT SET';
    if (id) { try { msg = 'OK (' + DriveApp.getFolderById(id.trim()).getName() + ')'; } catch (e) { msg = 'CANNOT OPEN'; } }
    Logger.log(FOLDER_PROPS[k] + ': ' + msg);
  });
  Logger.log('Setup complete. Form: ' + HOSTED_URL);
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Vehicle Log')
    .addItem('Setup / repair sheets', 'setup')
    .addToUi();
}

// ====== SHEET HELPERS ======
let SS_ = null;
const SHEET_CACHE_ = {};
let SETTINGS_CACHE_ = null;

function ss_() {
  if (SS_) return SS_;
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  SS_ = id ? SpreadsheetApp.openById(id.trim()) : SpreadsheetApp.getActiveSpreadsheet();
  if (!SS_) throw new Error('Sheet not found: bind this script to the Sheet or add Script Property SHEET_ID.');
  return SS_;
}

function sheet_(name) {
  if (SHEET_CACHE_[name]) return SHEET_CACHE_[name];
  const ss = ss_();
  let sh = ss.getSheetByName(name);
  let created = false;
  if (!sh && LEGACY_NAMES[name]) {
    const old = ss.getSheetByName(LEGACY_NAMES[name]);
    if (old) { old.setName(name); sh = old; }
  }
  if (!sh) { sh = ss.insertSheet(name); created = true; }

  const want = HEADERS[name];
  const lastCol = sh.getLastColumn();
  let have = lastCol ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); }) : [];
  if (have.every(function (h) { return !h; })) have = [];

  const missing = want.filter(function (h) { return have.indexOf(h) === -1; });
  if (missing.length) {
    sh.getRange(1, have.length + 1, 1, missing.length).setValues([missing]);
    have = have.concat(missing);
    sh.getRange(1, 1, 1, have.length).setFontWeight('bold').setBackground('#e3f1e6');
    sh.setFrozenRows(1);
  }
  if (created && name === SH.SETTINGS) sh.getRange('B:B').setNumberFormat('@'); // keep PINs like 0123 as text

  SHEET_CACHE_[name] = { sh: sh, headers: have };
  return SHEET_CACHE_[name];
}

function ensureAll_() {
  Object.keys(HEADERS).forEach(sheet_);
  settings_();
}

/** Returns rows as plain objects. Dates are converted to strings (google.script.run cannot return Date objects). */
function readRows_(name) {
  const info = sheet_(name);
  const last = info.sh.getLastRow();
  if (last < 2) return [];
  const vals = info.sh.getRange(2, 1, last - 1, info.headers.length).getValues();
  const out = [];
  vals.forEach(function (r, i) {
    const o = { _row: i + 2 };
    let any = false;
    info.headers.forEach(function (h, j) {
      if (!h) return;
      let v = r[j];
      if (v instanceof Date) v = Utilities.formatDate(v, TIMEZONE, 'yyyy-MM-dd HH:mm');
      if (v === null || v === undefined) v = '';
      if (v !== '') any = true;
      o[h] = v;
    });
    if (any) out.push(o);
  });
  return out;
}

function safe_(v) {
  if (typeof v === 'string') {
    v = v.trim();
    if (/^[=+\-@]/.test(v) && isNaN(Number(v))) v = "'" + v; // block formula injection
  }
  return v;
}

function appendRow_(name, obj) {
  const info = sheet_(name);
  const row = info.headers.map(function (h) { return obj[h] !== undefined ? safe_(obj[h]) : ''; });
  info.sh.appendRow(row);
}

function updateFields_(name, rowNum, obj) {
  const info = sheet_(name);
  Object.keys(obj).forEach(function (k) {
    const c = info.headers.indexOf(k);
    if (c > -1) info.sh.getRange(rowNum, c + 1).setValue(safe_(obj[k]));
  });
}

function settings_() {
  if (SETTINGS_CACHE_) return SETTINGS_CACHE_;
  const map = {};
  readRows_(SH.SETTINGS).forEach(function (r) { map[String(r.Key).trim()] = String(r.Value).trim(); });
  DEFAULT_SETTINGS.forEach(function (d) {
    if (!(d[0] in map)) {
      appendRow_(SH.SETTINGS, { Key: d[0], Value: d[1], Notes: d[2] });
      map[d[0]] = d[1];
    }
  });
  SETTINGS_CACHE_ = map;
  return map;
}

// ====== GENERAL HELPERS ======
function now_() { return new Date(); }
function normId_(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function last4_(number) { return String(number || '').replace(/\D/g, '').slice(-4); }
function truthy_(v) { return v === true || /^(on|true|yes|1)$/i.test(String(v || '')); }
function userEmail_() { try { return Session.getActiveUser().getEmail() || ''; } catch (e) { return ''; } }
function logId_(prefix) {
  return prefix + '-' + Utilities.formatDate(new Date(), TIMEZONE, 'yyMMddHHmmss') + '-' + Math.floor(Math.random() * 900 + 100);
}

function reqStr_(v, label) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  if (!s) throw new Error(label + ' is required.');
  return s;
}
function optStr_(v) { return String(v === undefined || v === null ? '' : v).trim(); }
function reqNum_(v, label, min) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  const n = Number(s);
  if (s === '' || isNaN(n)) throw new Error(label + ' must be a number.');
  if (min !== undefined && n < min) throw new Error(label + ' must be at least ' + min + '.');
  return n;
}
function optNum_(v, label) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  if (s === '') return '';
  return reqNum_(s, label, 0);
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/** Is this vehicle number already registered in any category? -> message for the person, or '' */
function duplicateMsg_(number) {
  const id = normId_(number);
  if (!id) return '';
  const kinds = ['dept', 'supp', 'pers'];
  for (let i = 0; i < kinds.length; i++) {
    const v = findVehicle_(kinds[i], id);
    if (!v) continue;
    const num = v.Vehicle_Number || number, owner = v.Owner_Name ? ' (' + v.Owner_Name + ')' : '';
    if (kinds[i] === 'dept') return num + ' is already registered under Department Fleet. Log its trips from Outreach Vehicles → Department Fleet.';
    if (kinds[i] === 'supp') return num + ' is already registered under Personal Vehicles' + owner + '. Log its trips from Outreach Vehicles → Personal Vehicles.';
    return num + ' is already registered as a Guest / Volunteer vehicle' + owner + '. Pick it from the saved vehicles list and log the trip there.';
  }
  return '';
}

function findVehicle_(kind, vid) {
  const name = KIND_SHEET[kind];
  if (!name) throw new Error('Unknown vehicle category.');
  const id = String(vid || '').trim().toUpperCase();
  return readRows_(name).filter(function (r) { return String(r.Vehicle_ID).toUpperCase() === id; })[0] || null;
}

/** 'Petrol + CNG' / ['Petrol','CNG'] -> ['Petrol','CNG'] (known fuels only, fixed order). */
function fuels_(v) {
  const parts = (Array.isArray(v) ? v : String(v || '').split(/\s*[+,\/&]\s*|\s+and\s+/i))
    .map(function (s) { return String(s).trim().toLowerCase(); });
  return FUELS.filter(function (f) { return parts.indexOf(f.toLowerCase()) > -1; });
}
function fuelText_(v, label, required) {
  const list = fuels_(v);
  if (!list.length && required) throw new Error('Choose at least one ' + label + '.');
  return list.join(' + ');
}
/** Fuel used on a trip or indent must be one of the vehicle's registered fuels (if any are registered). */
function checkVehicleFuel_(v, fuel) {
  const reg = fuels_(v.Fuel_Type).filter(function (f) { return f !== 'Electric'; });
  if (reg.length && reg.indexOf(fuel) === -1) throw new Error('This vehicle is registered for ' + reg.join(' / ') + ' only.');
}

function publicVehicle_(kind, r) {
  return {
    kind: kind,
    id: String(r.Vehicle_ID),
    number: String(r.Vehicle_Number || r.Vehicle_ID),
    name: String(r.Vehicle_Name || ''),
    type: String(r.Vehicle_Type || ''),
    fuel: String(r.Fuel_Type || ''),
    fuels: fuels_(r.Fuel_Type),
    owner: String(r.Owner_Name || ''),
    odometer: r.Current_Odometer_KM === '' || r.Current_Odometer_KM === undefined ? '' : Number(r.Current_Odometer_KM),
    lastEnd: r.Last_Ending_KM === '' || r.Last_Ending_KM === undefined ? '' : Number(r.Last_Ending_KM),
    status: String(r.Status || (kind === 'pers' ? 'Running' : 'Active')),
    hasPhoto: !!String(r.Photo_URL || '').trim(),
    photoCount: photoIds_(r.Photo_URL).length,
    hasDocs: !!String(r.Document_URLs || '').trim()
  };
}

// ====== DRIVE FILES ======
function folder_(kind) {
  const prop = FOLDER_PROPS[kind];
  const id = String(PropertiesService.getScriptProperties().getProperty(prop) || '').trim();
  if (!id) throw new Error('Upload folder not set up (' + prop + '). Ask the admin. Nothing was saved.');
  try { return DriveApp.getFolderById(id); }
  catch (e) { throw new Error('Upload folder cannot be opened (' + prop + '). Ask the admin. Nothing was saved.'); }
}

/** f = {name, mimeType, data(base64)} -> Drive file URL */
function saveFile_(f, kind, prefix) {
  if (!f || !f.data) return '';
  const bytes = Utilities.base64Decode(f.data);
  if (bytes.length > MAX_FILE_BYTES) throw new Error((f.name || 'File') + ' is larger than 10 MB.');
  const clean = String(f.name || 'file').replace(/[^\w.\- ]+/g, '_').slice(0, 80);
  const name = prefix + '_' + Utilities.formatDate(new Date(), TIMEZONE, 'yyyyMMdd_HHmmss') + '_' + clean;
  const blob = Utilities.newBlob(bytes, f.mimeType || 'application/octet-stream', name);
  return folder_(kind).createFile(blob).getUrl();
}

function saveFiles_(list, kind, prefix) {
  return (list || []).filter(function (f) { return f && f.data; })
    .map(function (f) { return saveFile_(f, kind, prefix); }).join('\n');
}

function reqImage_(f, label) {
  if (!f || !f.data) throw new Error(label + ' is required.');
  if (!/^image\//i.test(String(f.mimeType || ''))) throw new Error(label + ' must be a photo.');
  return f;
}

// Photo_URL may hold several links (one per line): the first is the main (front) photo.
function photoIds_(u) { return String(u || '').match(/[-\w]{25,}/g) || []; }

function fileIdFromUrl_(u) {
  const m = String(u || '').match(/[-\w]{25,}/);
  return m ? m[0] : '';
}

// ====== PUBLIC API (called from Index.html via google.script.run) ======

/** Settings Coordinator_WhatsApp -> list of numbers for wa.me (India +91 added to 10-digit numbers). */
function whatsappNumbers_(value) {
  return String(value || '').split(/[,;\n\/]+/).map(function (s) {
    let d = s.replace(/\D/g, '');
    if (d.length === 11 && d.charAt(0) === '0') d = d.slice(1);
    if (d.length === 10) d = '91' + d;
    return d;
  }).filter(function (d) { return d.length >= 11 && d.length <= 15; });
}

function isDocsOnly_(status) { return /docs\s*only/i.test(String(status || '')); }

function getAppData(auth) {
  requireAuth_(auth);
  ensureAll_();
  const s = settings_();
  const deptAll = readRows_(SH.DEPT).map(function (r) { return publicVehicle_('dept', r); });
  // A Dept_Vehicles row with Status "Docs only" (the EV) has documents but no trip log: it is shown only by the EV button.
  const dept = deptAll.filter(function (v) { return v.status !== 'Inactive' && !isDocsOnly_(v.status); });
  const ev = deptAll.filter(function (v) { return isDocsOnly_(v.status); })[0] || null;
  const supp = readRows_(SH.SUPP).map(function (r) { return publicVehicle_('supp', r); })
    .filter(function (v) { return v.status !== 'Inactive'; });
  const pers = readRows_(SH.PERS).map(function (r) { return publicVehicle_('pers', r); });
  return {
    dept: dept,
    supp: supp,
    pers: pers,
    ev: ev,
    allowCngCash: truthy_(s.ALLOW_CNG_CASH),
    coordinators: whatsappNumbers_(s.Coordinator_WhatsApp),
    webAppUrl: HOSTED_URL,
    today: Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd')
  };
}

/** Returns a data: URL for the vehicle photo, or '' if none. */
function getVehiclePhoto(auth, kind, vid, size, index) {
  requireAuth_(auth);
  const v = findVehicle_(kind, vid);
  if (!v) throw new Error('Vehicle not found.');
  const id = photoIds_(v.Photo_URL)[Number(index) || 0];
  if (!id) return '';
  const file = DriveApp.getFileById(id);
  if (size === 'thumb') {
    const t = file.getThumbnail();
    if (t) return 'data:' + (t.getContentType() || 'image/png') + ';base64,' + Utilities.base64Encode(t.getBytes());
  }
  let blob = file.getBlob();
  if (blob.getBytes().length > 4 * 1024 * 1024) {
    const thumb = file.getThumbnail();
    if (thumb) blob = thumb;
  }
  return 'data:' + (blob.getContentType() || 'image/jpeg') + ';base64,' + Utilities.base64Encode(blob.getBytes());
}

// ====== DOCUMENTS ======
// Rows in Vehicle_Documents (one per file). Older vehicles only had Document_URLs: those files are
// copied into Vehicle_Documents the first time the vehicle's documents are needed (type guessed from the name).

function expiryIso_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TIMEZONE, 'yyyy-MM-dd');
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);           // 24/03/2027 (day first)
  if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return '';
}

function guessDocType_(name) {
  const n = String(name || '').toLowerCase();
  if (/insur/.test(n)) return 'Insurance';
  if (/puc|pollut|emission/.test(n)) return 'Pollution / PUC';
  if (/\brc\b|registration|r\.c/.test(n)) return 'RC';
  if (/fitness/.test(n)) return 'Fitness';
  if (/permit/.test(n)) return 'Permit';
  return '';
}

function docRows_(kind, v) {
  const cat = KIND_LABEL[kind], id = String(v.Vehicle_ID).toUpperCase();
  return readRows_(SH.DOCS).filter(function (r) {
    return String(r.Vehicle_ID).toUpperCase() === id && String(r.Category) === cat;
  });
}

/** Copies Document_URLs links that are not yet in Vehicle_Documents. */
function migrateDocs_(kind, v) {
  const have = docRows_(kind, v).map(function (r) { return fileIdFromUrl_(r.File_URL); });
  String(v.Document_URLs || '').split(/[\n,]+/).map(function (s) { return s.trim(); }).filter(String).forEach(function (u) {
    const fid = fileIdFromUrl_(u);
    if (!fid || have.indexOf(fid) > -1) return;
    let type = '';
    try { type = guessDocType_(DriveApp.getFileById(fid).getName()); } catch (e) { /* keep blank */ }
    appendRow_(SH.DOCS, { Vehicle_Number: v.Vehicle_Number, Category: KIND_LABEL[kind], Doc_Type: type, Expiry_Date: '',
      File_URL: u, Vehicle_ID: v.Vehicle_ID, Added_On: now_() });
    have.push(fid);
  });
}

/** Saves uploaded documents [{name,mimeType,data,docType,expiry}] and records each one. Returns the new links.
 *  If the vehicle already has a row of that type waiting for its image, the image goes into that row. */
function addDocs_(kind, v, docs) {
  return (docs || []).filter(function (f) { return f && f.data; }).map(function (f) {
    const type = DOC_TYPES.indexOf(f.docType) > -1 ? f.docType : (guessDocType_(f.name) || 'Other');
    const url = saveFile_(f, 'docs', v.Vehicle_ID + '_' + type.replace(/\W+/g, ''));
    const waiting = docRows_(kind, v).filter(function (r) { return String(r.Doc_Type) === type && !fileIdFromUrl_(r.File_URL); })[0];
    if (waiting) {
      const upd = { File_URL: url };
      if (expiryIso_(f.expiry)) upd.Expiry_Date = expiryIso_(f.expiry);
      updateFields_(SH.DOCS, waiting._row, upd);
    } else {
      appendRow_(SH.DOCS, { Vehicle_Number: v.Vehicle_Number, Category: KIND_LABEL[kind], Doc_Type: type,
        Expiry_Date: expiryIso_(f.expiry), File_URL: url, Vehicle_ID: v.Vehicle_ID, Added_On: now_() });
    }
    return url;
  });
}

// ---- Document access: open directly (no PIN); each opening is recorded in Doc_Access_Log ----
/** Returns the vehicle's documents as image/PDF data for the in-app viewer (no links, no file names). */
function getVehicleDocuments(auth, kind, vid, ctx) {
  requireAuth_(auth);
  ctx = ctx || {};
  if (ctx.source === 'Department Vehicles') requireTeamDocs_(auth, ctx.docKey);
  const v = findVehicle_(kind, vid);
  if (!v) throw new Error('Vehicle not found.');
  withLock_(function () {
    migrateDocs_(kind, v);
    appendRow_(SH.DOC_LOG, { Timestamp: now_(), Name: optStr_(ctx.name).slice(0, 80), Phone: optStr_(ctx.phone).slice(0, 15),
      Vehicle_Number: v.Vehicle_Number, Category: KIND_LABEL[kind], Source: optStr_(ctx.source).slice(0, 40) || 'App' });
  });
  const order = DOC_TYPES.concat(['']);
  return docRows_(kind, v).sort(function (a, b) {
    return order.indexOf(String(a.Doc_Type)) - order.indexOf(String(b.Doc_Type));
  }).map(function (r) {
    const out = { docType: String(r.Doc_Type || 'Document'), expiry: expiryIso_(r.Expiry_Date), mimeType: '', data: '' };
    if (!fileIdFromUrl_(r.File_URL)) { out.pending = true; return out; }
    try {
      const f = DriveApp.getFileById(fileIdFromUrl_(r.File_URL));
      out.mimeType = f.getMimeType();
      if (f.getSize() <= MAX_FILE_BYTES) out.data = Utilities.base64Encode(f.getBlob().getBytes());
      else out.error = 'This document is too large to show.';
    } catch (e) { out.error = 'This document could not be opened.'; }
    return out;
  });
}

/** Current fuels and document list (type + expiry) for the Edit screen. */
function getVehicleAdmin(auth, kind, vid) {
  requireAuth_(auth);
  const v = findVehicle_(kind, vid);
  if (!v) throw new Error('Vehicle not found.');
  withLock_(function () { migrateDocs_(kind, v); });
  return {
    fuels: fuels_(v.Fuel_Type),
    docs: docRows_(kind, v).map(function (r) {
      return { row: r._row, docType: String(r.Doc_Type || ''), expiry: expiryIso_(r.Expiry_Date) };
    })
  };
}

// ---------- Add vehicles ----------

function addDeptVehicle(auth, p) {
  requireAuth_(auth);
  p = p || {};
  return withLock_(function () {
    const number = reqStr_(p.vehicleNumber, 'Vehicle number').toUpperCase();
    const id = normId_(number);
    if (!id) throw new Error('Vehicle number is invalid.');
    const dup = duplicateMsg_(number); if (dup) throw new Error(dup);
    const odo = reqNum_(p.odometer, 'Current odometer (KM)', 0);
    const fuel = fuelText_(p.fuelTypes || p.fuelType, 'fuel type', true);
    const photo = p.photo ? saveFile_(p.photo, 'photo', id) : '';
    const v = { Vehicle_ID: id, Vehicle_Number: number };
    const docs = addDocs_('dept', v, p.documents).join('\n');
    appendRow_(SH.DEPT, {
      Vehicle_ID: id, Vehicle_Number: number, Vehicle_Name: optStr_(p.vehicleName),
      Vehicle_Type: optStr_(p.vehicleType), Fuel_Type: fuel,
      Current_Odometer_KM: odo, Status: 'Active', Photo_URL: photo, Document_URLs: docs,
      QR_Link: HOSTED_URL + '?mode=dept&vid=' + encodeURIComponent(id),
      Added_On: now_(), Last_Updated: now_()
    });
    return publicVehicle_('dept', findVehicle_('dept', id));
  });
}

/** Personal Vehicles (staff / supportive). */
function addSupportiveVehicle(auth, p) {
  requireAuth_(auth);
  p = p || {};
  return withLock_(function () {
    const number = reqStr_(p.vehicleNumber, 'Vehicle number').toUpperCase();
    const id = normId_(number);
    if (!id) throw new Error('Vehicle number is invalid.');
    const dup = duplicateMsg_(number); if (dup) throw new Error(dup);
    const fuel = fuelText_(p.fuelTypes || p.fuelType, 'fuel type', true);
    const photo = p.photo ? saveFile_(p.photo, 'photo', id) : '';
    const docs = addDocs_('supp', { Vehicle_ID: id, Vehicle_Number: number }, p.documents).join('\n');
    appendRow_(SH.SUPP, {
      Vehicle_ID: id, Vehicle_Number: number, Vehicle_Name: optStr_(p.vehicleName),
      Owner_Name: reqStr_(p.ownerName, 'In-charge / owner name'), Phone: optStr_(p.phone), Fuel_Type: fuel,
      Last_Ending_KM: optNum_(p.odometer, 'Current odometer'), Status: 'Active',
      Photo_URL: photo, Document_URLs: docs, Added_On: now_(), Last_Updated: now_()
    });
    return publicVehicle_('supp', findVehicle_('supp', id));
  });
}

function addPersonalVehicle(auth, p) {
  requireAuth_(auth);
  p = p || {};
  return withLock_(function () {
    const number = reqStr_(p.vehicleNumber, 'Vehicle number').toUpperCase();
    const id = normId_(number);
    if (!id) throw new Error('Vehicle number is invalid.');
    const dup = duplicateMsg_(number); if (dup) throw new Error(dup);
    const fuel = fuelText_(p.fuelTypes || p.fuelType, 'fuel type', true);
    const phone = String(p.phone || '').replace(/\D/g, '');
    if (phone.length < 10) throw new Error('Enter a valid phone number.');
    const photo = p.photo ? saveFile_(p.photo, 'photo', id) : '';
    const docs = addDocs_('pers', { Vehicle_ID: id, Vehicle_Number: number }, p.documents).join('\n');
    appendRow_(SH.PERS, {
      Vehicle_ID: id, Vehicle_Number: number, Owner_Name: reqStr_(p.ownerName, 'Owner / in-charge name'),
      Phone: phone, Vehicle_Name: optStr_(p.vehicleName), Vehicle_Type: optStr_(p.vehicleType), Fuel_Type: fuel,
      Last_Ending_KM: optNum_(p.odometer, 'Current odometer'), Status: 'Running',
      Photo_URL: photo, Document_URLs: docs, Added_On: now_(), Last_Updated: now_()
    });
    return publicVehicle_('pers', findVehicle_('pers', id));
  });
}

function setPersonalStatus(auth, vid, status) {
  requireAuth_(auth);
  if (['Running', 'Inactive'].indexOf(status) === -1) throw new Error('Invalid status.');
  return withLock_(function () {
    const v = findVehicle_('pers', vid);
    if (!v) throw new Error('Vehicle not found.');
    updateFields_(SH.PERS, v._row, { Status: status, Last_Updated: now_() });
    return publicVehicle_('pers', findVehicle_('pers', vid));
  });
}

// ---------- Fuel rules ----------
/**
 * Department & Supportive: litres only (no amount). Indent only; Cash allowed only for CNG in
 * Dept Fleet when ALLOW_CNG_CASH = TRUE. Fuel_Amount column is kept for older rows only.
 */
function deptFuel_(p, allowCngCash, v) {
  if (!truthy_(p.fuelFilled)) return { Fuel_Filled: 'No' };
  const type = reqStr_(p.fuelType, 'Fuel type');
  if (v) checkVehicleFuel_(v, type);
  const mode = optStr_(p.paymentMode) || 'Indent';
  const out = {
    Fuel_Filled: 'Yes', Fuel_Type: type, Payment_Mode: mode,
    Fuel_Litres: reqNum_(p.fuelLitres, 'Fuel litres', 0.01)
  };
  if (mode === 'Indent') {
    if (optStr_(p.indentNo)) out.Indent_No = optStr_(p.indentNo); // no longer asked on the form; kept for older pages
  } else if (mode === 'Cash') {
    if (!(allowCngCash && type === 'CNG')) {
      throw new Error('Department fuel must be filled on Indent. Cash is allowed only for CNG.');
    }
  } else {
    throw new Error('Invalid payment mode.');
  }
  return out;
}

// ---------- Trip submissions ----------

function submitDeptLog(auth, p) {
  requireAuth_(auth);
  p = p || {};
  const allowCngCash = truthy_(settings_().ALLOW_CNG_CASH);
  return withLock_(function () {
    const v = findVehicle_('dept', p.vid);
    if (!v) throw new Error('Department vehicle not found.');
    if (String(v.Status) === 'Inactive') throw new Error('This vehicle is marked Inactive.');
    if (isDocsOnly_(v.Status)) throw new Error('This vehicle has documents only, no trip log.');
    const name = reqStr_(p.driverName, 'Name');
    const saved = Number(v.Current_Odometer_KM) || 0;
    let start = saved;
    // "Update" under Starting KM: corrected odometer reading sent with the trip.
    if (optStr_(p.startOverride) !== '') start = reqNum_(p.startOverride, 'Starting KM', 0);
    const end = reqNum_(p.endingKm, 'Ending KM', 0);
    if (end <= start) {
      throw new Error('Ending KM (' + end + ') must be greater than the Starting KM (' + start + ' km).');
    }
    const row = {
      Timestamp: now_(), Log_ID: logId_('D'), Vehicle_ID: v.Vehicle_ID, Vehicle_Number: v.Vehicle_Number,
      Driver_Name: name, Trip_Date: reqStr_(p.tripDate, 'Date'),
      Starting_KM: start, Ending_KM: end, Total_KM: end - start,
      Purpose: reqStr_(p.purpose, 'Purpose'), From_Location: reqStr_(p.fromLocation, 'From'),
      To_Location: reqStr_(p.toLocation, 'To (all places visited)'),
      Remarks: optStr_(p.remarks), Submitted_By: userEmail_()
    };
    if (start !== saved) {
      row.Odometer_Corrected_From = saved;
      appendRow_(SH.ODO, { Timestamp: now_(), Vehicle_Number: v.Vehicle_Number, Old_KM: saved, New_KM: start,
        Name: name, Source: 'Corrected with trip' });
    }
    Object.assign(row, deptFuel_(p, allowCngCash, v));
    appendRow_(SH.DEPT_LOG, row);
    updateFields_(SH.DEPT, v._row, { Current_Odometer_KM: end, Last_Updated: now_() });
    return { logId: row.Log_ID, totalKm: end - start, newOdometer: end };
  });
}

function submitSupportiveLog(auth, p) {
  requireAuth_(auth);
  p = p || {};
  return withLock_(function () {
    const v = findVehicle_('supp', p.vid);
    if (!v) throw new Error('Vehicle not found in Personal Vehicles.');
    const start = reqNum_(p.startingKm, 'Starting KM', 0);
    const end = reqNum_(p.endingKm, 'Ending KM', 0);
    if (end <= start) throw new Error('Ending KM must be greater than Starting KM.');
    p.paymentMode = 'Indent'; // staff / supportive vehicles: Indent only
    const name = reqStr_(p.driverName, 'Name');
    const row = {
      Timestamp: now_(), Log_ID: logId_('S'), Vehicle_ID: v.Vehicle_ID, Vehicle_Number: v.Vehicle_Number,
      Driver_Name: name, Trip_Date: reqStr_(p.tripDate, 'Date'),
      Starting_KM: start, Ending_KM: end, Total_KM: end - start,
      Purpose: reqStr_(p.purpose, 'Purpose'), From_Location: reqStr_(p.fromLocation, 'From'),
      To_Location: reqStr_(p.toLocation, 'To (all places visited)'),
      Remarks: optStr_(p.remarks), Submitted_By: userEmail_()
    };
    Object.assign(row, deptFuel_(p, false, v));
    appendRow_(SH.SUPP_LOG, row);
    updateFields_(SH.SUPP, v._row, { Last_Ending_KM: end, Last_Updated: now_() });
    return { logId: row.Log_ID, totalKm: end - start, lastEnd: end };
  });
}

function submitPersonalLog(auth, p) {
  requireAuth_(auth);
  p = p || {};
  return withLock_(function () {
    const v = findVehicle_('pers', p.vid);
    if (!v) throw new Error('Vehicle not found.');
    if (String(v.Status || 'Running') !== 'Running') throw new Error('This vehicle is Inactive. Mark it Running first.');
    // KM: either typed (Starting + Ending KM) OR two clear odometer photos (numbers then left blank).
    const mode = p.kmMode === 'photos' ? 'photos' : 'manual';
    let start = '', end = '';
    if (mode === 'manual') {
      start = reqNum_(p.startingKm, 'Starting KM', 0);
      end = reqNum_(p.endingKm, 'Ending KM', 0);
      if (end <= start) throw new Error('Ending KM must be greater than Starting KM.');
    }

    const row = {
      Timestamp: now_(), Log_ID: logId_('P'), Vehicle_ID: v.Vehicle_ID, Vehicle_Number: v.Vehicle_Number,
      Owner_Name: v.Owner_Name, Driver_Name: reqStr_(p.driverName, 'Name'), Owner_Phone: optStr_(v.Phone),
      Trip_Date: reqStr_(p.tripDate, 'Date'),
      Starting_KM: start, Ending_KM: end, Total_KM: mode === 'manual' ? end - start : '',
      Purpose: reqStr_(p.purpose, 'Purpose'), From_Location: optStr_(p.fromLocation), To_Location: optStr_(p.toLocation),
      Fuel_Filled: 'No', Remarks: optStr_(p.remarks), Submitted_By: userEmail_(),
      KM_Entry: mode === 'manual' ? 'Typed KM' : 'KM photos', Trip_Type: 'Saved vehicle'
    };
    // Check everything before saving any file, so a rejected trip leaves nothing in Drive.
    if (mode === 'photos') {
      reqImage_(p.startPhoto, 'Starting KM photo');
      reqImage_(p.endPhoto, 'Ending KM photo');
    }
    const fuel = truthy_(p.fuelFilled);
    if (fuel) {
      row.Fuel_Filled = 'Yes';
      row.Fuel_Amount = reqNum_(p.fuelAmount, 'Fuel amount (₹)', 1);
      reqImage_(p.fuelBill, 'Fuel bill photo');
    }
    if (mode === 'photos') {
      row.Start_KM_Photo_URL = saveFile_(p.startPhoto, 'odometer', v.Vehicle_ID + '_START');
      row.End_KM_Photo_URL = saveFile_(p.endPhoto, 'odometer', v.Vehicle_ID + '_END');
    }
    if (fuel) row.Fuel_Bill_URL = saveFile_(p.fuelBill, 'bill', v.Vehicle_ID);
    appendRow_(SH.PERS_LOG, row);
    maybeGuestTab_(v.Vehicle_Number);
    const upd = { Last_Updated: now_() };
    if (mode === 'manual') upd.Last_Ending_KM = end;
    updateFields_(SH.PERS, v._row, upd);
    return { logId: row.Log_ID, mode: mode, totalKm: row.Total_KM, lastEnd: mode === 'manual' ? end : v.Last_Ending_KM };
  });
}

// ---------- Edit vehicle ----------
/**
 * p = { photo, documents:[{name,mimeType,data,docType,expiry}], fuelTypes:[...], docUpdates:[{row,docType,expiry}] }
 * Replaces the photo, adds documents, changes fuel types, and fixes type / expiry of existing documents.
 * Old photo files stay in Drive; only the link in the Sheet changes.
 */
function updateVehicleFiles(auth, kind, vid, p) {
  requireAuth_(auth);
  p = p || {};
  const hasPhoto = !!(p.photo && p.photo.data);
  if (hasPhoto) reqImage_(p.photo, 'Vehicle photo');

  return withLock_(function () {
    const v = findVehicle_(kind, vid);
    if (!v) throw new Error('Vehicle not found.');
    const upd = { Last_Updated: now_() };
    if (hasPhoto) upd.Photo_URL = saveFile_(p.photo, 'photo', v.Vehicle_ID);
    if (p.fuelTypes) upd.Fuel_Type = fuelText_(p.fuelTypes, 'fuel type', kind !== 'pers');
    const added = addDocs_(kind, v, p.documents);
    if (added.length) {
      const old = String(v.Document_URLs || '').trim();
      upd.Document_URLs = (old ? old + '\n' : '') + added.join('\n');
    }
    // Type / expiry of existing documents (rows must belong to this vehicle)
    const mine = docRows_(kind, v).map(function (r) { return r._row; });
    (p.docUpdates || []).forEach(function (d) {
      if (mine.indexOf(Number(d.row)) === -1) return;
      updateFields_(SH.DOCS, Number(d.row), {
        Doc_Type: DOC_TYPES.indexOf(d.docType) > -1 ? d.docType : '',
        Expiry_Date: expiryIso_(d.expiry)
      });
    });
    updateFields_(KIND_SHEET[kind], v._row, upd);
    return publicVehicle_(kind, findVehicle_(kind, vid));
  });
}

// ---------- Quick Trip Log (Guest / Volunteer, one-time visit; vehicle not saved) ----------
function submitQuickTrip(auth, p) {
  requireAuth_(auth);
  p = p || {};
  const number = reqStr_(p.vehicleNumber, 'Vehicle number').toUpperCase().slice(0, 20);
  const dup = duplicateMsg_(number); if (dup) throw new Error(dup);
  const start = reqNum_(p.startingKm, 'Starting KM', 0);
  const end = reqNum_(p.endingKm, 'Ending KM', 0);
  if (end <= start) throw new Error('Ending KM must be greater than Starting KM.');
  const row = {
    Timestamp: now_(), Log_ID: logId_('Q'), Trip_Type: 'One-time visit', Trip_Date: reqStr_(p.tripDate, 'Date'),
    Vehicle_Number: number, Driver_Name: reqStr_(p.driverName, 'Name'), Owner_Phone: optStr_(p.phone).replace(/\D/g, ''),
    Purpose: reqStr_(p.purpose, 'Purpose / activity'), KM_Entry: 'Typed KM',
    Starting_KM: start, Ending_KM: end, Total_KM: end - start,
    From_Location: reqStr_(p.fromLocation, 'From'), To_Location: reqStr_(p.toLocation, 'To (all places visited)'),
    Fuel_Filled: 'No', Remarks: optStr_(p.remarks), Submitted_By: userEmail_()
  };
  if (truthy_(p.fuelFilled)) {
    row.Fuel_Filled = 'Yes';
    row.Fuel_Amount = reqNum_(p.fuelAmount, 'Fuel amount (₹)', 1);
    reqImage_(p.fuelBill, 'Fuel bill photo');
    row.Fuel_Bill_URL = saveFile_(p.fuelBill, 'bill', normId_(number) || 'QUICK');
  }
  return withLock_(function () {
    appendRow_(SH.PERS_LOG, row);
    maybeGuestTab_(number);
    // How many one-time trips this number now has (to suggest saving it with "Add My Vehicle").
    let trips = 0;
    try {
      const info = sheet_(SH.PERS_LOG), c = info.headers.indexOf('Vehicle_Number'), last = info.sh.getLastRow();
      if (c > -1 && last > 1) info.sh.getRange(2, c + 1, last - 1, 1).getValues().forEach(function (r) { if (normId_(r[0]) === normId_(number)) trips++; });
    } catch (e) {}
    return { logId: row.Log_ID, totalKm: end - start, trips: trips };
  });
}

// ---------- Guest / Volunteer: own log tab after 5 trips ----------
const GUEST_TAB_MIN_TRIPS = 5;
function colLetter_(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
/**
 * When one Guest / Volunteer vehicle reaches 5 logged trips, add a tab "Guest - <number>" that lists only its trips
 * (a FILTER on Guest_Log, so it keeps updating). Never blocks the trip: any problem here is ignored.
 */
function maybeGuestTab_(number) {
  try {
    const key = normId_(number);
    if (!key) return;
    const info = sheet_(SH.PERS_LOG);
    const col = info.headers.indexOf('Vehicle_Number');
    if (col < 0) return;
    const last = info.sh.getLastRow();
    if (last < 2) return;
    const nums = info.sh.getRange(2, col + 1, last - 1, 1).getValues();
    let count = 0;
    nums.forEach(function (r) { if (normId_(r[0]) === key) count++; });
    if (count < GUEST_TAB_MIN_TRIPS) return;
    const ss = ss_();
    const exists = ss.getSheets().some(function (sh) { const n = sh.getName(); return /^Guest - /.test(n) && normId_(n.slice(8)) === key; });
    if (exists) return;
    const name = ('Guest - ' + String(number).toUpperCase().replace(/[^A-Z0-9 ]/g, '').trim()).slice(0, 90);
    const tab = ss.insertSheet(name, ss.getSheets().length);
    const L = colLetter_(col + 1), src = "'" + SH.PERS_LOG + "'";
    tab.getRange('A1').setFormula('=ARRAYFORMULA(' + src + '!A1:Z1)');
    tab.getRange('A2').setFormula('=IFERROR(FILTER(' + src + '!A2:Z, REGEXREPLACE(UPPER(' + src + '!' + L + '2:' + L + '), "[^A-Z0-9]", "")="' + key + '"), "No trips logged yet")');
    tab.setFrozenRows(1);
    tab.getRange('1:1').setFontWeight('bold');
    tab.setTabColor('#7b4fa0');
    tab.getRange('A2:A').setNumberFormat('dd mmm yyyy hh:mm');
    const d = info.headers.indexOf('Trip_Date');
    if (d > -1) tab.getRange(2, d + 1, tab.getMaxRows() - 1, 1).setNumberFormat('dd mmm yyyy');
  } catch (e) { /* the trip is already saved; the tab can be added later */ }
}

// ---------- Odometer "Update" (Department Fleet) ----------
function updateOdometer(auth, vid, km, name) {
  requireAuth_(auth);
  const n = reqNum_(km, 'Odometer reading', 0);
  return withLock_(function () {
    const v = findVehicle_('dept', vid);
    if (!v) throw new Error('Vehicle not found.');
    const old = Number(v.Current_Odometer_KM) || 0;
    if (n !== old) {
      appendRow_(SH.ODO, { Timestamp: now_(), Vehicle_Number: v.Vehicle_Number, Old_KM: old, New_KM: n,
        Name: optStr_(name), Source: 'Update' });
      updateFields_(SH.DEPT, v._row, { Current_Odometer_KM: n, Last_Updated: now_() });
    }
    return n;
  });
}

// ---------- Indent in Advance: silent record ----------
/** Saves one row in Indent_Requests when the driver opens WhatsApp. Vehicle number comes from the Sheet. */
function logIndentRequest(auth, p) {
  requireAuth_(auth);
  p = p || {};
  const v = findVehicle_(p.kind, p.vid);
  if (!v) throw new Error('Vehicle not found.');
  const fuel = reqStr_(p.fuelType, 'Fuel type');
  if (['Petrol', 'Diesel', 'CNG'].indexOf(fuel) === -1) throw new Error('Invalid fuel type.');
  checkVehicleFuel_(v, fuel);
  const litres = reqNum_(p.litres, 'Litres required', 0.01);
  const needed = optStr_(p.neededOn);
  if (needed && !/^\d{4}-\d{2}-\d{2}$/.test(needed)) throw new Error('Invalid date.');
  return withLock_(function () {
    appendRow_(SH.INDENT, {
      Timestamp: now_(), Vehicle_Number: v.Vehicle_Number, Fuel_Type: fuel, Litres: litres,
      Needed_On: needed, Project: optStr_(p.project).slice(0, 300)
    });
    return true;
  });
}
