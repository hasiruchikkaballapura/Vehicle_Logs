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
const TIMEZONE = 'Asia/Kolkata';              // used for DDMM PIN and timestamps
const MAX_FILE_BYTES = 10 * 1024 * 1024;      // 10 MB per uploaded file
const PIN_MAX_ATTEMPTS = 5;                   // wrong document PINs before lockout
const PIN_LOCK_SECONDS = 600;                 // 10-minute lockout

const SH = {
  SETTINGS: 'Settings',
  DEPT: 'Dept_Vehicles',
  SUPP: 'Supportive_Vehicles',
  PERS: 'Personal_Vehicles',
  DEPT_LOG: 'Dept_Log',
  SUPP_LOG: 'Supportive_Log',
  PERS_LOG: 'Personal_Log',
  INDENT: 'Indent_Requests'
};

const HEADERS = {
  Settings: ['Key', 'Value', 'Notes'],
  Dept_Vehicles: ['Vehicle_ID', 'Vehicle_Number', 'Vehicle_Name', 'Vehicle_Type', 'Fuel_Type',
    'Current_Odometer_KM', 'Status', 'Photo_URL', 'Document_URLs', 'QR_Link', 'Added_On', 'Last_Updated'],
  Supportive_Vehicles: ['Vehicle_ID', 'Vehicle_Number', 'Vehicle_Name', 'Owner_Name', 'Fuel_Type',
    'Last_Ending_KM', 'Status', 'Photo_URL', 'Document_URLs', 'Added_On', 'Last_Updated'],
  Personal_Vehicles: ['Vehicle_ID', 'Vehicle_Number', 'Owner_Name', 'Phone', 'Vehicle_Type', 'Fuel_Type',
    'Last_Ending_KM', 'Status', 'Photo_URL', 'Document_URLs', 'Added_On', 'Last_Updated'],
  Dept_Log: ['Timestamp', 'Log_ID', 'Vehicle_ID', 'Vehicle_Number', 'Driver_Name', 'Trip_Date',
    'Starting_KM', 'Ending_KM', 'Total_KM', 'Purpose', 'From_Location', 'To_Location',
    'Fuel_Filled', 'Fuel_Type', 'Payment_Mode', 'Indent_No', 'Fuel_Litres', 'Fuel_Amount', 'Remarks', 'Submitted_By'],
  Supportive_Log: ['Timestamp', 'Log_ID', 'Vehicle_ID', 'Vehicle_Number', 'Driver_Name', 'Trip_Date',
    'Starting_KM', 'Ending_KM', 'Total_KM', 'Purpose', 'From_Location', 'To_Location',
    'Fuel_Filled', 'Fuel_Type', 'Payment_Mode', 'Indent_No', 'Fuel_Litres', 'Fuel_Amount', 'Remarks', 'Submitted_By'],
  // Order chosen so a trip reads left to right: who, when, why, how the KM was recorded, then KM or photo links.
  Personal_Log: ['Timestamp', 'Log_ID', 'Trip_Date', 'Vehicle_Number', 'Owner_Name', 'Driver_Name', 'Owner_Phone',
    'Purpose', 'KM_Entry', 'Starting_KM', 'Ending_KM', 'Total_KM', 'Start_KM_Photo_URL', 'End_KM_Photo_URL',
    'From_Location', 'To_Location', 'Fuel_Filled', 'Fuel_Amount', 'Fuel_Bill_URL', 'Remarks', 'Vehicle_ID', 'Submitted_By'],
  Indent_Requests: ['Timestamp', 'Vehicle_Number', 'Fuel_Type', 'Litres', 'Needed_On', 'Project']
};

const DEFAULT_SETTINGS = [
  ['ADMIN_PIN', '2026', 'PIN required to add Core Department Vehicles'],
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
  if (!/^[A-Za-z0-9-]{16,64}$/.test(d)) throw new Error('AUTH: Please enter the access code.');
  return d;
}

function makeToken_(device, s) {
  const sig = Utilities.computeHmacSha256Signature(device + '|' + s.code, s.salt);
  return Utilities.base64EncodeWebSafe(sig).replace(/=+$/, '');
}

/** Every function the page calls checks this first. */
function requireAuth_(auth) {
  if (!auth || !auth.device || !auth.token) throw new Error('AUTH: Please enter the access code.');
  const s = authSecrets_();
  if (makeToken_(cleanDevice_(auth.device), s) !== String(auth.token)) {
    throw new Error('AUTH: Access code changed. Please enter the new access code.');
  }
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
  verifyAdminPin: function (a) { return verifyAdminPin(a[0], a[1]); },
  getVehiclePhoto: function (a) { return getVehiclePhoto(a[0], a[1], a[2]); },
  getVehicleDocuments: function (a) { return getVehicleDocuments(a[0], a[1], a[2], a[3]); },
  addDeptVehicle: function (a) { return addDeptVehicle(a[0], a[1]); },
  addSupportiveVehicle: function (a) { return addSupportiveVehicle(a[0], a[1]); },
  addPersonalVehicle: function (a) { return addPersonalVehicle(a[0], a[1]); },
  setPersonalStatus: function (a) { return setPersonalStatus(a[0], a[1], a[2]); },
  submitDeptLog: function (a) { return submitDeptLog(a[0], a[1]); },
  submitSupportiveLog: function (a) { return submitSupportiveLog(a[0], a[1]); },
  submitPersonalLog: function (a) { return submitPersonalLog(a[0], a[1]); },
  updateVehicleFiles: function (a) { return updateVehicleFiles(a[0], a[1], a[2], a[3], a[4]); },
  logIndentRequest: function (a) { return logIndentRequest(a[0], a[1]); }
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
function todayDDMM_() { return Utilities.formatDate(new Date(), TIMEZONE, 'ddMM'); }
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

function findVehicle_(kind, vid) {
  const name = KIND_SHEET[kind];
  if (!name) throw new Error('Unknown vehicle category.');
  const id = String(vid || '').trim().toUpperCase();
  return readRows_(name).filter(function (r) { return String(r.Vehicle_ID).toUpperCase() === id; })[0] || null;
}

function publicVehicle_(kind, r) {
  return {
    kind: kind,
    id: String(r.Vehicle_ID),
    number: String(r.Vehicle_Number || r.Vehicle_ID),
    name: String(r.Vehicle_Name || ''),
    type: String(r.Vehicle_Type || ''),
    fuel: String(r.Fuel_Type || ''),
    owner: String(r.Owner_Name || ''),
    odometer: r.Current_Odometer_KM === '' || r.Current_Odometer_KM === undefined ? '' : Number(r.Current_Odometer_KM),
    lastEnd: r.Last_Ending_KM === '' || r.Last_Ending_KM === undefined ? '' : Number(r.Last_Ending_KM),
    status: String(r.Status || (kind === 'pers' ? 'Running' : 'Active')),
    hasPhoto: !!String(r.Photo_URL || '').trim(),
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

function getAppData(auth) {
  requireAuth_(auth);
  ensureAll_();
  const s = settings_();
  const dept = readRows_(SH.DEPT).map(function (r) { return publicVehicle_('dept', r); })
    .filter(function (v) { return v.status !== 'Inactive'; });
  const supp = readRows_(SH.SUPP).map(function (r) { return publicVehicle_('supp', r); })
    .filter(function (v) { return v.status !== 'Inactive'; });
  const pers = readRows_(SH.PERS).map(function (r) { return publicVehicle_('pers', r); });
  return {
    dept: dept,
    supp: supp,
    pers: pers,
    allowCngCash: truthy_(s.ALLOW_CNG_CASH),
    coordinators: whatsappNumbers_(s.Coordinator_WhatsApp),
    webAppUrl: HOSTED_URL,
    today: Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd')
  };
}

function verifyAdminPin(auth, pin) {
  requireAuth_(auth);
  return checkAdminPin_(pin);
}

function checkAdminPin_(pin) {
  const expected = String(settings_().ADMIN_PIN || '2026').trim();
  if (String(pin || '').trim() !== expected) throw new Error('Incorrect admin PIN.');
  return true;
}

/** Returns a data: URL for the vehicle photo, or '' if none. */
function getVehiclePhoto(auth, kind, vid) {
  requireAuth_(auth);
  const v = findVehicle_(kind, vid);
  if (!v) throw new Error('Vehicle not found.');
  const id = fileIdFromUrl_(v.Photo_URL);
  if (!id) return '';
  const file = DriveApp.getFileById(id);
  let blob = file.getBlob();
  if (blob.getBytes().length > 4 * 1024 * 1024) {
    const thumb = file.getThumbnail();
    if (thumb) blob = thumb;
  }
  return 'data:' + (blob.getContentType() || 'image/jpeg') + ';base64,' + Utilities.base64Encode(blob.getBytes());
}

/**
 * Document access.
 *  - dept / supp: today's DDMM PIN
 *  - pers: last 4 digits of the vehicle number
 */
function getVehicleDocuments(auth, kind, vid, pin) {
  requireAuth_(auth);
  const v = findVehicle_(kind, vid);
  if (!v) throw new Error('Vehicle not found.');

  const cache = CacheService.getScriptCache();
  const key = 'pin_' + kind + '_' + String(v.Vehicle_ID);
  const tries = Number(cache.get(key) || 0);
  if (tries >= PIN_MAX_ATTEMPTS) throw new Error('Too many wrong attempts. Try again in 10 minutes.');

  const expected = kind === 'pers' ? last4_(v.Vehicle_Number || v.Vehicle_ID) : todayDDMM_();
  if (String(pin || '').trim() !== expected) {
    cache.put(key, String(tries + 1), PIN_LOCK_SECONDS);
    throw new Error('Incorrect PIN.');
  }
  cache.remove(key);

  const urls = String(v.Document_URLs || '').split(/[\n,]+/).map(function (s) { return s.trim(); }).filter(String);
  return urls.map(function (u) {
    const id = fileIdFromUrl_(u);
    try {
      const f = DriveApp.getFileById(id);
      const out = { name: f.getName(), mimeType: f.getMimeType(), url: f.getUrl(), data: '' };
      if (f.getSize() <= MAX_FILE_BYTES) out.data = Utilities.base64Encode(f.getBlob().getBytes());
      return out;
    } catch (e) {
      return { name: 'Unavailable file', mimeType: '', url: u, data: '', error: 'Could not open this file.' };
    }
  });
}

// ---------- Add vehicles ----------

function addDeptVehicle(auth, p) {
  requireAuth_(auth);
  p = p || {};
  checkAdminPin_(p.adminPin);
  return withLock_(function () {
    const number = reqStr_(p.vehicleNumber, 'Vehicle number').toUpperCase();
    const id = normId_(number);
    if (!id) throw new Error('Vehicle number is invalid.');
    if (findVehicle_('dept', id)) throw new Error('A department vehicle with this number already exists.');
    const odo = reqNum_(p.odometer, 'Current odometer (KM)', 0);
    const photo = p.photo ? saveFile_(p.photo, 'photo', id) : '';
    const docs = saveFiles_(p.documents, 'docs', id);
    appendRow_(SH.DEPT, {
      Vehicle_ID: id, Vehicle_Number: number, Vehicle_Name: optStr_(p.vehicleName),
      Vehicle_Type: optStr_(p.vehicleType), Fuel_Type: reqStr_(p.fuelType, 'Fuel type'),
      Current_Odometer_KM: odo, Status: 'Active', Photo_URL: photo, Document_URLs: docs,
      QR_Link: HOSTED_URL + '?mode=dept&vid=' + encodeURIComponent(id),
      Added_On: now_(), Last_Updated: now_()
    });
    return publicVehicle_('dept', findVehicle_('dept', id));
  });
}

function addSupportiveVehicle(auth, p) {
  requireAuth_(auth);
  p = p || {};
  return withLock_(function () {
    const number = reqStr_(p.vehicleNumber, 'Vehicle number').toUpperCase();
    const id = normId_(number);
    if (!id) throw new Error('Vehicle number is invalid.');
    if (findVehicle_('supp', id)) throw new Error('A supportive vehicle with this number already exists.');
    const photo = p.photo ? saveFile_(p.photo, 'photo', id) : '';
    const docs = saveFiles_(p.documents, 'docs', id);
    appendRow_(SH.SUPP, {
      Vehicle_ID: id, Vehicle_Number: number, Vehicle_Name: optStr_(p.vehicleName),
      Owner_Name: optStr_(p.ownerName), Fuel_Type: reqStr_(p.fuelType, 'Fuel type'),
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
    if (!last4_(number)) throw new Error('Vehicle number must contain digits (used as the document PIN).');
    if (findVehicle_('pers', id)) throw new Error('This personal vehicle is already registered.');
    const photo = p.photo ? saveFile_(p.photo, 'photo', id) : '';
    const docs = saveFiles_(p.documents, 'docs', id);
    appendRow_(SH.PERS, {
      Vehicle_ID: id, Vehicle_Number: number, Owner_Name: reqStr_(p.ownerName, 'Owner name'),
      Phone: optStr_(p.phone), Vehicle_Type: optStr_(p.vehicleType), Fuel_Type: optStr_(p.fuelType),
      Last_Ending_KM: optNum_(p.odometer, 'Current odometer'), Status: 'Running',
      Photo_URL: photo, Document_URLs: docs, Added_On: now_(), Last_Updated: now_()
    });
    const v = publicVehicle_('pers', findVehicle_('pers', id));
    v.docPin = last4_(number);
    return v;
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
function deptFuel_(p, allowCngCash) {
  if (!truthy_(p.fuelFilled)) return { Fuel_Filled: 'No' };
  const type = reqStr_(p.fuelType, 'Fuel type');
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
    const start = Number(v.Current_Odometer_KM) || 0;
    const end = reqNum_(p.endingKm, 'Ending KM', 0);
    if (end <= start) {
      throw new Error('Ending KM (' + end + ') must be greater than the current odometer (' + start + ' km).');
    }
    const row = {
      Timestamp: now_(), Log_ID: logId_('D'), Vehicle_ID: v.Vehicle_ID, Vehicle_Number: v.Vehicle_Number,
      Driver_Name: reqStr_(p.driverName, 'Driver name'), Trip_Date: reqStr_(p.tripDate, 'Date'),
      Starting_KM: start, Ending_KM: end, Total_KM: end - start,
      Purpose: reqStr_(p.purpose, 'Purpose'), From_Location: optStr_(p.fromLocation), To_Location: optStr_(p.toLocation),
      Remarks: optStr_(p.remarks), Submitted_By: userEmail_()
    };
    Object.assign(row, deptFuel_(p, allowCngCash));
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
    if (!v) throw new Error('Supportive vehicle not found.');
    const start = reqNum_(p.startingKm, 'Starting KM', 0);
    const end = reqNum_(p.endingKm, 'Ending KM', 0);
    if (end <= start) throw new Error('Ending KM must be greater than Starting KM.');
    p.paymentMode = 'Indent'; // supportive vehicles: Indent only
    const row = {
      Timestamp: now_(), Log_ID: logId_('S'), Vehicle_ID: v.Vehicle_ID, Vehicle_Number: v.Vehicle_Number,
      Driver_Name: reqStr_(p.driverName, 'Driver name'), Trip_Date: reqStr_(p.tripDate, 'Date'),
      Starting_KM: start, Ending_KM: end, Total_KM: end - start,
      Purpose: reqStr_(p.purpose, 'Purpose'), From_Location: optStr_(p.fromLocation), To_Location: optStr_(p.toLocation),
      Remarks: optStr_(p.remarks), Submitted_By: userEmail_()
    };
    Object.assign(row, deptFuel_(p, false));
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
    if (!v) throw new Error('Personal vehicle not found.');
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
      Owner_Name: v.Owner_Name, Driver_Name: reqStr_(p.driverName, 'Driver name'), Owner_Phone: optStr_(v.Phone),
      Trip_Date: reqStr_(p.tripDate, 'Date'),
      Starting_KM: start, Ending_KM: end, Total_KM: mode === 'manual' ? end - start : '',
      Purpose: reqStr_(p.purpose, 'Purpose'), From_Location: optStr_(p.fromLocation), To_Location: optStr_(p.toLocation),
      Fuel_Filled: 'No', Remarks: optStr_(p.remarks), Submitted_By: userEmail_(),
      KM_Entry: mode === 'manual' ? 'Typed KM' : 'KM photos'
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
    const upd = { Last_Updated: now_() };
    if (mode === 'manual') upd.Last_Ending_KM = end;
    updateFields_(SH.PERS, v._row, upd);
    return { logId: row.Log_ID, mode: mode, totalKm: row.Total_KM, lastEnd: mode === 'manual' ? end : v.Last_Ending_KM };
  });
}

// ---------- Edit vehicle photo / documents ----------
/**
 * Replace the vehicle photo and/or add more documents. PIN by category:
 *  - dept: admin PIN (Settings ADMIN_PIN)
 *  - supp: today's DDMM PIN
 *  - pers: last 4 digits of the vehicle number
 * The old photo file stays in Drive; only the link in the Sheet changes.
 */
function updateVehicleFiles(auth, kind, vid, pin, p) {
  requireAuth_(auth);
  p = p || {};
  const hasPhoto = !!(p.photo && p.photo.data);
  const docs = (p.documents || []).filter(function (f) { return f && f.data; });
  if (!hasPhoto && !docs.length) throw new Error('Choose a new photo or at least one document.');
  if (hasPhoto) reqImage_(p.photo, 'Vehicle photo');

  return withLock_(function () {
    const v = findVehicle_(kind, vid);
    if (!v) throw new Error('Vehicle not found.');

    const cache = CacheService.getScriptCache();
    const key = 'edit_' + kind + '_' + String(v.Vehicle_ID);
    const tries = Number(cache.get(key) || 0);
    if (tries >= PIN_MAX_ATTEMPTS) throw new Error('Too many wrong attempts. Try again in 10 minutes.');
    let ok;
    if (kind === 'dept') ok = String(pin || '').trim() === String(settings_().ADMIN_PIN || '2026').trim();
    else if (kind === 'supp') ok = String(pin || '').trim() === todayDDMM_();
    else ok = String(pin || '').trim() === last4_(v.Vehicle_Number || v.Vehicle_ID);
    if (!ok) {
      cache.put(key, String(tries + 1), PIN_LOCK_SECONDS);
      throw new Error('Incorrect PIN.');
    }
    cache.remove(key);

    const upd = { Last_Updated: now_() };
    if (hasPhoto) upd.Photo_URL = saveFile_(p.photo, 'photo', v.Vehicle_ID);
    if (docs.length) {
      const added = saveFiles_(docs, 'docs', v.Vehicle_ID);
      const old = String(v.Document_URLs || '').trim();
      upd.Document_URLs = old ? old + '\n' + added : added;
    }
    updateFields_(KIND_SHEET[kind], v._row, upd);
    return publicVehicle_(kind, findVehicle_(kind, vid));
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
