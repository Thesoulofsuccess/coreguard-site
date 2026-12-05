/**
 * Pebble leads: Google Apps Script web app.
 * Adds every Pebble event to the sheet and emails callbacks and conversation summaries.
 *
 * Setup (once):
 * 1. Create a Google Sheet named "Coreguard – Pebble leads".
 * 2. Extensions > Apps Script. Replace the code with this file. Save.
 * 3. Set TOKEN below to a long random string (the same value goes into the
 *    Worker secret LEADS_WEBHOOK_TOKEN).
 * 4. Deploy > New deployment > type "Web app".
 *    Execute as: Me.  Who has access: Anyone.  Deploy, allow the permissions.
 * 5. Copy the web app URL into the Worker secret LEADS_WEBHOOK_URL.
 */
const TOKEN = 'PASTE-A-LONG-RANDOM-STRING-HERE';
const NOTIFY_EMAIL = 'info@coreguard.in';
const SHEET_NAME = 'Leads';
const HEADERS = ['Time (IST)', 'Event', 'Name', 'Mobile', 'Interest', 'Questions', 'Note', 'Page', 'Verified at (IST)', 'Session'];

function doPost(e) {
  let d;
  try { d = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: 'bad_json' }); }
  if (!d || d.token !== TOKEN) return out({ ok: false, error: 'token' });

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
  if (sh.getLastRow() === 0) { sh.appendRow(HEADERS); sh.setFrozenRows(1); }

  const ist = (iso) => iso ? Utilities.formatDate(new Date(iso), 'Asia/Kolkata', 'dd MMM yyyy, HH:mm') : '';
  const label = { verified: 'Verified visitor', callback: 'Callback requested', summary: 'Conversation' }[d.event] || d.event;
  const qs = (d.questions || []).map((q, i) => (i + 1) + '. ' + q).join('\n');
  sh.appendRow([ist(d.time), label, safe(d.name), "'" + safe(d.phone), safe(d.interest), safe(qs), safe(d.note), safe(d.page), ist(d.verified_at), d.session_id || '']);

  if (d.email) {
    const subject = (d.event === 'callback' ? 'Callback request: ' : 'Pebble chat: ') + safe(d.name) + ' (' + safe(d.phone) + ')';
    const body = [
      label + ' from the Pebble assistant on coreguard.in',
      '',
      'Name: ' + safe(d.name),
      'Mobile (verified): ' + safe(d.phone),
      'Interest: ' + (safe(d.interest) || '-'),
      d.note ? 'Note: ' + safe(d.note) : '',
      'Page: ' + (safe(d.page) || '-'),
      '',
      'Questions asked:',
      qs || '-',
      '',
      'WhatsApp the visitor: https://wa.me/' + String(d.phone || '').replace(/\D/g, ''),
    ].filter((l) => l !== null).join('\n');
    MailApp.sendEmail({ to: NOTIFY_EMAIL, subject: subject, body: body });
  }
  return out({ ok: true });
}

// Stop text that starts with = + - @ being treated as a formula in Sheets.
function safe(v) { v = v == null ? '' : String(v); return /^[=+\-@]/.test(v) ? "'" + v : v; }
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
