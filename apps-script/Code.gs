/**
 * Texas Rainbow News (TRN) subscriptions – backend (Google Apps Script, bound to a Google Sheet).
 *
 * What it does
 *   subscribe       – checks the sign-up, charges PRICE per subscriber (never the browser's number),
 *                     writes one row on "Sign-ups" and one row per person on "Subscribers", and emails
 *                     the person who signed up with how to pay.
 *   syncZeffy       – every 10 minutes, reads Zeffy payments, matches them by TRN confirmation number,
 *                     and starts the subscriptions (see activate).
 *   onStatusEdit    – when someone sets a Sign-ups Status to "Paid" by hand (a check arrived), starts
 *                     the subscriptions the same way.
 *   activate        – sets Starts/Expires on each subscriber, emails a receipt, and emails the
 *                     subscription list keeper (LIST_EMAIL) the new subscribers.
 *   rebuildList     – rewrites the "Distribution list" tab: one row per email address that should get
 *                     the TRN right now, plus every address in one cell to paste into BCC.
 *   dailyTasks      – marks lapsed subscriptions Expired, refreshes the distribution list and, if
 *                     RENEWAL_REMINDER_DAYS is set, emails renewal reminders.
 *
 * Terms: every subscription ends December 31. Someone paying in June is covered through December 31
 * of that year. New subscribers paying on or after NEXT_YEAR_FROM (default 09-01) are covered through
 * December 31 of next year. A current subscriber who renews gets the following year.
 *
 * Script properties (Project Settings > Script properties):
 *   PRICE            price per subscriber in dollars (default 8). Keep in step with price in config.js
 *   NEXT_YEAR_FROM   MM-DD (default 09-01). New subscribers who pay on or after this date are covered
 *                    through the end of next year. Keep in step with nextYearFrom in config.js
 *   SITE_URL         the site, used in emails (default https://trn.kantex.net/)
 *   LIST_EMAIL       who keeps the TRN list; gets an email with each batch of new paid subscribers
 *   ALERT_EMAIL      optional – short "New sign-up", "Paid" and "Payment needs a look" alerts with a sheet link
 *   NOTIFY_EMAIL     optional – gets a BCC of every email sent to the person who signed up
 *   REPLY_TO         optional – reply-to address on emails
 *   SEND_FROM        optional – a Gmail "Send mail as" address to send from
 *   ORG_NAME         optional – defaults to "Texas IORG"
 *   ZEFFY_URL        link to the Zeffy "TRN subscription payment" form (used in emails)
 *   ZEFFY_API_KEY    from Zeffy > Settings > Integrations; lets the script read payments
 *   ZEFFY_FORM_ID    recommended – the TRN form's ID from Zeffy (see README). Payments from other Zeffy
 *                    forms, such as event registration, are then ignored
 *   ZEFFY_TIP_PERCENT optional – suggested Zeffy tip shown in emails, percent of total (default 5)
 *   ZEFFY_AMOUNTS_IN_DOLLARS optional – true only if Zeffy amounts ever come back in dollars, not cents
 *   RENEWAL_REMINDER_DAYS optional – e.g. 91 to email subscribers on October 1
 *   LIST_MONTHLY     optional – true to email LIST_EMAIL the full current list on the 1st of each month
 *
 * Privacy: the web app only accepts new sign-ups. It never returns subscriber data, so the only places
 * personal information lives are this private sheet and the emails the script sends.
 *   CHECK_PAYABLE_TO optional – defaults to "Grand Assembly of Texas"
 *   CHECK_MAIL_TO    where checks are mailed; use \n between lines. Stored only here, not in the repo
 *   SHEET_ID         only if the script is its own project rather than opened from the sheet
 */

var ORD_SHEET = 'Sign-ups';
var SUB_SHEET = 'Subscribers';
var UNM_SHEET = 'Unmatched payments';
var ORD_HEADERS = ['Submitted', 'Confirmation #', 'Signed up by', 'Email', 'Subscribers', 'Amount due',
  'Payment method', 'Status', 'Amount paid', 'Paid at', 'Payer email', 'Payment ID', 'Receipt sent', 'Notes'];
var SUB_HEADERS = ['Confirmation #', 'Status', 'First name', 'Last name', 'Subscribing as', 'Assembly',
  'Email', 'Starts', 'Expires', 'Through year',
  'Signed up by', 'Signed up by email', 'Reminder sent'];
var DIST_SHEET = 'Distribution list';
var DIST_HEADERS = ['Email', 'Name(s)', 'Subscribing as', 'Assembly', 'Through'];
var UNM_HEADERS = ['Seen', 'Zeffy payment ID', 'Amount', 'Payer email', 'Payer name', 'Code found', 'Reason'];

var TYPES = {
  board: { label: 'Board Member', assembly: 'required' },
  girl: { label: 'Rainbow Girl', assembly: 'required' },
  pledge: { label: 'Pledge Girl', assembly: 'required' },
  supporter: { label: 'Adult Supporter', assembly: 'required' }
};
var MAX_SUBSCRIBERS = 40;

var OC = {}; ORD_HEADERS.forEach(function (h, i) { OC[h] = i + 1; });
var SC = {}; SUB_HEADERS.forEach(function (h, i) { SC[h] = i + 1; });

function prop(name, fallback) {
  var v = PropertiesService.getScriptProperties().getProperty(name);
  return v == null || v === '' ? fallback : v;
}
function price() { return Number(prop('PRICE', '8')) || 8; }
// The year a NEW subscription paid on this date runs through.
function coverYear(d) {
  var y = d.getFullYear();
  var md = String(prop('NEXT_YEAR_FROM', '09-01')).split('-').map(Number);
  if (md.length === 2 && !isNaN(md[0]) && (d.getMonth() + 1 > md[0] || (d.getMonth() + 1 === md[0] && d.getDate() >= md[1]))) y += 1;
  return y;
}
function yearEnd(y) { return new Date(y, 11, 31, 12, 0, 0, 0); }
function org() { return prop('ORG_NAME', 'Texas IORG'); }
function siteUrl() { return prop('SITE_URL', 'https://trn.kantex.net/'); }

function doGet() {
  return json({ ok: true, service: 'txiorg-trn' });
}

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (body.website) return json({ ok: true, ref: 'TRN-000000', total: 0 }); // spam honeypot filled in
    if (!body.action) {
      // Zeffy webhook: don't trust the body, just go read payments from Zeffy's API.
      return json({ ok: true, matched: syncZeffy() });
    }
    if (body.action === 'subscribe') return json(subscribe(body));
    throw new Error('Unknown request.');
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ---------------------------------------------------------------- subscribe

function subscribe(b) {
  var p = b.purchaser || {};
  ['firstName', 'lastName', 'email'].forEach(function (k) {
    if (!clean(p[k])) throw new Error('Please fill in your contact information.');
  });
  if (!isEmail(p.email)) throw new Error('Please check your email address.');
  rateLimit(clean(p.email));

  var list = Array.isArray(b.subscribers) ? b.subscribers : [];
  if (!list.length) throw new Error('Add at least one subscriber.');
  if (list.length > MAX_SUBSCRIBERS) throw new Error('Please sign up at most ' + MAX_SUBSCRIBERS + ' people at a time.');

  var subs = list.map(function (s, i) {
    var t = TYPES[s.type];
    var who = clean(s.firstName) || 'subscriber ' + (i + 1);
    if (!t) throw new Error('Please choose how ' + who + ' is subscribing.');
    if (!clean(s.firstName) || !clean(s.lastName)) throw new Error('Every subscriber needs a first and last name.');
    if (!isEmail(s.email)) throw new Error('Please check the email address for ' + who + '.');
    if (t.assembly === 'required' && !clean(s.assembly)) throw new Error('Please choose the assembly for ' + who + '.');
    return {
      type: t.label, firstName: clean(s.firstName), lastName: clean(s.lastName),
      assembly: clean(s.assembly), email: clean(s.email).toLowerCase()
    };
  });

  var total = Math.round(subs.length * price() * 100) / 100;
  var method = b.method === 'check' || !prop('ZEFFY_URL') ? 'Check' : 'Online';
  var status = method === 'Check' ? 'Awaiting check' : 'Awaiting payment';
  var name = clean(p.firstName) + ' ' + clean(p.lastName);

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ord = sheet(ORD_SHEET, ORD_HEADERS);
    var sub = sheet(SUB_SHEET, SUB_HEADERS);
    var ref = newRef(ord);
    var row = {
      'Submitted': new Date(), 'Confirmation #': ref, 'Signed up by': name, 'Email': clean(p.email),
      'Subscribers': subs.length, 'Amount due': total,
      'Payment method': method, 'Status': status, 'Notes': clean(b.notes).slice(0, 2000)
    };
    ord.appendRow(ORD_HEADERS.map(function (h) { return row[h] == null ? '' : safeCell(row[h]); }));
    var rows = subs.map(function (s) {
      var r = {
        'Confirmation #': ref, 'Status': 'Pending payment', 'First name': s.firstName, 'Last name': s.lastName,
        'Subscribing as': s.type, 'Assembly': s.assembly, 'Email': s.email,
        'Signed up by': name, 'Signed up by email': clean(p.email)
      };
      return SUB_HEADERS.map(function (h) { return r[h] == null ? '' : safeCell(r[h]); });
    });
    sub.getRange(sub.getLastRow() + 1, 1, rows.length, SUB_HEADERS.length).setValues(rows);
    SpreadsheetApp.flush();

    sendSignupEmail(ref, name, clean(p.email), subs, total, status);
    alertNewSignup(ref, row, subs);
    var out = { ok: true, ref: ref, total: total, status: status };
    if (method === 'Check') out.checkMailTo = checkMailTo(); // shown on the confirmation screen only
    return out;
  } finally {
    lock.releaseLock();
  }
}

// Stops a script or a stuck button from flooding the sheet: at most 5 sign-ups per email address an
// hour, and 60 sign-ups in total every 10 minutes.
function rateLimit(email) {
  var cache = CacheService.getScriptCache();
  var keys = [['rl_e_' + norm(email).replace(/[^a-z0-9@._-]/g, ''), 5, 3600], ['rl_all', 60, 600]];
  keys.forEach(function (k) {
    var n = Number(cache.get(k[0]) || 0);
    if (n >= k[1]) throw new Error('Too many sign-ups in a short time. Please try again in an hour, or email ' + prop('REPLY_TO', 'us') + '.');
    cache.put(k[0], String(n + 1), k[2]);
  });
}

// ---------------------------------------------------------------- start subscriptions

/**
 * Starts every pending subscriber on a paid sign-up. Everyone ends on December 31: of the year paid,
 * or of next year when paid on or after NEXT_YEAR_FROM. A person who already has a current subscription
 * (same name, and same email or assembly) gets the year after it; their old row is marked Renewed so it
 * doesn't trigger a renewal reminder.
 */
function activate(ref, paidAt) {
  var sub = sheet(SUB_SHEET, SUB_HEADERS);
  if (sub.getLastRow() < 2) return [];
  var data = sub.getRange(2, 1, sub.getLastRow() - 1, SUB_HEADERS.length).getValues();
  var start0 = dayOnly(paidAt || new Date());
  var today = dayOnly(new Date());
  var started = [];
  data.forEach(function (r, i) {
    if (r[SC['Confirmation #'] - 1] !== ref || r[SC['Status'] - 1] !== 'Pending payment') return;
    var prior = findCurrent(data, r, today);
    var year = coverYear(start0), starts = start0, extended = false;
    if (prior) {
      var priorYear = dayOnly(data[prior.index][SC['Expires'] - 1]).getFullYear();
      if (priorYear >= year) { year = priorYear + 1; starts = new Date(year, 0, 1, 12); extended = true; }
      sub.getRange(prior.index + 2, SC['Status']).setValue('Renewed');
      data[prior.index][SC['Status'] - 1] = 'Renewed';
    }
    var expires = yearEnd(year);
    sub.getRange(i + 2, SC['Status'], 1, 1).setValue('Active');
    sub.getRange(i + 2, SC['Starts'], 1, 3).setValues([[starts, expires, year]]);
    data[i][SC['Status'] - 1] = 'Active';
    data[i][SC['Starts'] - 1] = starts;
    data[i][SC['Expires'] - 1] = expires;
    data[i][SC['Through year'] - 1] = year;
    started.push({
      firstName: r[SC['First name'] - 1], lastName: r[SC['Last name'] - 1], type: r[SC['Subscribing as'] - 1],
      assembly: r[SC['Assembly'] - 1], email: r[SC['Email'] - 1],
      starts: starts, expires: expires, extended: extended
    });
  });
  SpreadsheetApp.flush();
  return started;
}

function findCurrent(data, r, today) {
  var key = norm(r[SC['First name'] - 1]) + '|' + norm(r[SC['Last name'] - 1]);
  var email = norm(r[SC['Email'] - 1]), asm = norm(r[SC['Assembly'] - 1]);
  var best = null;
  data.forEach(function (o, j) {
    if (o === r || o[SC['Status'] - 1] !== 'Active') return;
    if (norm(o[SC['First name'] - 1]) + '|' + norm(o[SC['Last name'] - 1]) !== key) return;
    var sameEmail = email && norm(o[SC['Email'] - 1]) === email;
    var sameAsm = asm && norm(o[SC['Assembly'] - 1]) === asm;
    if (!sameEmail && !sameAsm) return;
    var exp = o[SC['Expires'] - 1];
    if (!(exp instanceof Date) || dayOnly(exp) < today) return;
    if (!best || dayOnly(exp) > dayOnly(data[best.index][SC['Expires'] - 1])) best = { index: j };
  });
  return best;
}

/** Marks a sign-up paid (called by Zeffy sync or a hand edit), starts subscriptions, sends emails. */
function finishPaid(ordSheet, rowNum, v, source) {
  var ref = v[OC['Confirmation #'] - 1];
  var paidAt = v[OC['Paid at'] - 1] instanceof Date ? v[OC['Paid at'] - 1] : new Date();
  var started = activate(ref, paidAt);
  ordSheet.getRange(rowNum, OC['Receipt sent']).setValue(new Date());
  SpreadsheetApp.flush();
  sendReceipt(ref, v[OC['Signed up by'] - 1], v[OC['Email'] - 1], started, Number(v[OC['Amount paid'] - 1]) || Number(v[OC['Amount due'] - 1]) || 0);
  notifyListKeeper(ref, v, started, source);
  rebuildList();
}

/**
 * Rewrites the "Distribution list" tab from the Subscribers tab: one row per email address with a
 * current subscription (several girls on one parent's email share a row), sorted by assembly. Cell G2
 * holds every address separated by commas, ready to paste into BCC. Runs after each payment and daily;
 * run it by hand after editing the Subscribers tab.
 */
function rebuildList() {
  var sub = sheet(SUB_SHEET, SUB_HEADERS);
  var dist = sheet(DIST_SHEET, DIST_HEADERS);
  var today = dayOnly(new Date());
  var byEmail = {}, order = [];
  if (sub.getLastRow() > 1) {
    sub.getRange(2, 1, sub.getLastRow() - 1, SUB_HEADERS.length).getValues().forEach(function (r) {
      var exp = r[SC['Expires'] - 1];
      if (r[SC['Status'] - 1] !== 'Active' || !(exp instanceof Date) || dayOnly(exp) < today) return;
      var email = norm(r[SC['Email'] - 1]);
      if (!email) return;
      var e = byEmail[email];
      if (!e) { e = byEmail[email] = { names: [], types: [], asm: [], through: 0 }; order.push(email); }
      var add = function (list, v) { if (v && list.indexOf(v) < 0) list.push(v); };
      add(e.names, r[SC['First name'] - 1] + ' ' + r[SC['Last name'] - 1]);
      add(e.types, r[SC['Subscribing as'] - 1]);
      add(e.asm, r[SC['Assembly'] - 1]);
      e.through = Math.max(e.through, exp.getFullYear());
    });
  }
  var rows = order.map(function (email) {
    var e = byEmail[email];
    return [email, e.names.join(', '), e.types.join(', '), e.asm.join(', '), e.through];
  }).sort(function (a, b) {
    if (!a[3] !== !b[3]) return a[3] ? -1 : 1; // no assembly goes last
    return String(a[3]).localeCompare(String(b[3])) || a[1].localeCompare(b[1]);
  });
  dist.getRange(2, 1, Math.max(dist.getLastRow(), 2), 7).clearContent();
  if (rows.length) dist.getRange(2, 1, rows.length, DIST_HEADERS.length).setValues(rows.map(function (r) { return r.map(safeCell); }));
  dist.getRange(1, 7, 2, 1).setValues([['All ' + rows.length + ' emails (copy into BCC)'], [order.join(', ')]]);
  dist.getRange(1, 7).setFontWeight('bold');
}

// ---------------------------------------------------------------- emails

function fmt(n) { return '$' + (Number(n) || 0).toFixed(2); }

function wrapHtml(inner) {
  return '<div style="font-family:Verdana,Arial,sans-serif;font-size:16px;line-height:1.5;color:#1e1a1b">' + inner + '</div>';
}

function sendSignupEmail(ref, name, email, subs, total, status) {
  var first = String(name).split(' ')[0];
  var lines = subs.map(function (s) { return s.firstName + ' ' + s.lastName + ' – ' + s.type + (s.assembly ? ', ' + s.assembly : '') + ' (' + fmt(price()) + ')'; });
  var payOnline = status === 'Awaiting payment';
  var zeffyUrl = prop('ZEFFY_URL', '');
  var tipPct = Number(prop('ZEFFY_TIP_PERCENT', '5')) || 0;
  var tip = Math.ceil(Number(total) * tipPct) / 100;
  var payee = prop('CHECK_PAYABLE_TO', 'Grand Assembly of Texas');
  var mailTo = checkMailTo();

  var payText = payOnline
    ? 'Already paid on Zeffy? You are all set. It can take up to 15 minutes for your payment to reach us, and then ' +
      'we will email your receipt. No need to pay again.\n\n' +
      'How to pay online:\n' +
      '  1. Go to ' + zeffyUrl + '\n' +
      '  2. Enter ' + fmt(total) + ' as the amount.\n' +
      '  3. When asked for your confirmation number, enter ' + ref + '.\n\n' +
      '  PLEASE READ: Zeffy does not charge us fees; it pays the card fees itself and asks for an\n' +
      '  optional tip, starting at 17%. About ' + tipPct + '% covers the fees, which is ' + fmt(tip) + ' on your total.\n' +
      '  To use that, open the tip drop-down, choose Other and enter ' + tip.toFixed(2) + '. To skip it, enter 0.\n\n'
    : 'How to pay by check:\n' +
      '  Make the check for ' + fmt(total) + ' payable to "' + payee + '".\n' +
      '  Write ' + ref + ' on the memo line.\n' +
      (mailTo ? '  Mail it to:\n' + mailTo.split('\n').map(function (l) { return '    ' + l; }).join('\n') + '\n\n'
        : '  Reply to this email for the mailing address.\n\n');
  var payHtml = payOnline
    ? '<p style="border-left:5px solid #2e8b3e;background:#e9f4ec;padding:10px 14px;margin:16px 0">' +
      '<strong>Already paid on Zeffy?</strong> You are all set. It can take up to 15 minutes for your payment to reach us, ' +
      'and then we will email your receipt. No need to pay again.</p>' +
      '<div style="border:2px solid #5b2a86;background:#efe6f7;padding:12px 16px;margin:16px 0">' +
      '<p style="margin:0 0 8px"><strong>How to pay online</strong></p>' +
      '<ol style="margin:0 0 8px;padding-left:20px">' +
      '<li><a href="' + h(zeffyUrl) + '">Open the payment page on Zeffy</a></li>' +
      '<li>Enter <strong>' + h(fmt(total)) + '</strong> as the amount.</li>' +
      '<li>When asked for your confirmation number, enter <strong>' + h(ref) + '</strong>.</li></ol>' +
      '<div style="border:3px solid #b8860b;background:#fff6d6;padding:12px 14px;margin:12px 0">' +
      '<p style="margin:0 0 6px;font-size:17px;color:#3f1a62"><strong>&#9888; Please read: the Zeffy tip</strong></p>' +
      '<p style="margin:0">Zeffy does not charge us fees; it pays the card fees itself and asks for an <strong>optional tip</strong>, ' +
      'starting at 17%. About ' + tipPct + '% covers the fees, which is <strong>' + h(fmt(tip)) + '</strong> on your total. ' +
      'To use that, open the tip drop-down, choose <strong>Other</strong> and enter <strong>' + tip.toFixed(2) + '</strong>. ' +
      'To skip the tip, choose Other and enter <strong>0</strong>.</p></div></div>'
    : '<div style="border:2px solid #b8860b;background:#fbf4e0;padding:12px 16px;margin:16px 0">' +
      '<p style="margin:0 0 8px"><strong>How to pay by check</strong></p>' +
      '<p style="margin:0 0 8px">Make the check for <strong>' + h(fmt(total)) + '</strong> payable to <strong>' + h(payee) + '</strong>.<br>' +
      'Write <strong>' + h(ref) + '</strong> on the memo line.</p>' +
      (mailTo ? '<p style="margin:0">Mail it to:<br>' + mailTo.split('\n').map(h).join('<br>') + '</p>'
        : '<p style="margin:0">Reply to this email for the mailing address.</p>') + '</div>';

  var intro = 'Thanks for signing up for the Texas Rainbow News. The subscriptions start as soon as payment arrives, and we will email a receipt then.';
  var subject = 'TRN sign-up received (' + ref + '), how to pay ' + fmt(total);
  var text = 'Hi ' + first + ',\n\n' + intro + '\n\nConfirmation number: ' + ref + '\nAmount due: ' + fmt(total) + '\n\n' +
    payText + 'Subscribers:\n' + lines.map(function (l) { return '  ' + l; }).join('\n') + '\n\n' +
    'Reply to this email if anything needs to change.\n\n' + org();
  var html = wrapHtml('<p>Hi ' + h(first) + ',</p><p>' + h(intro) + '</p>' +
    '<p style="font-size:18px">Confirmation number: <strong>' + h(ref) + '</strong><br>Amount due: ' + h(fmt(total)) + '</p>' +
    payHtml + '<p><strong>Subscribers</strong><br>' + lines.map(h).join('<br>') + '</p>' +
    '<p>Reply to this email if anything needs to change.</p><p>' + h(org()) + '</p>');
  mailOut({ to: email, subject: subject, body: text, htmlBody: html, name: 'Texas Rainbow News' }, true);
}

function sendReceipt(ref, name, email, started, paid) {
  if (!email) return;
  var first = String(name).split(' ')[0];
  var lines = started.map(function (s) {
    return s.firstName + ' ' + s.lastName + ' – through ' + shortDate(s.expires) + (s.extended ? ' (renewal)' : '');
  });
  var intro = 'Thank you! Payment for ' + ref + ' is in, and these Texas Rainbow News subscriptions are active. The TRN arrives by email:';
  var text = 'Hi ' + first + ',\n\n' + intro + '\n\n' + lines.map(function (l) { return '  ' + l; }).join('\n') + '\n\n' +
    'Amount paid: ' + fmt(paid) + '\nConfirmation number: ' + ref + '\n\nKeep this email as your receipt.\n\n' + org();
  var html = wrapHtml('<p>Hi ' + h(first) + ',</p><p>' + h(intro) + '</p><p>' + lines.map(h).join('<br>') + '</p>' +
    '<p>Amount paid: <strong>' + h(fmt(paid)) + '</strong><br>Confirmation number: <strong>' + h(ref) + '</strong></p>' +
    '<p>Keep this email as your receipt.</p><p>' + h(org()) + '</p>');
  mailOut({ to: email, subject: 'TRN receipt: subscriptions active (' + ref + ')', body: text, htmlBody: html, name: 'Texas Rainbow News' }, true);
}

/** Email to whoever keeps the TRN list (LIST_EMAIL) when subscriptions start. */
function notifyListKeeper(ref, v, started, source) {
  var to = prop('LIST_EMAIL', '');
  if (!to || !started.length) return;
  var cols = ['Name', 'Subscribing as', 'Assembly', 'Email', 'Expires'];
  var rows = started.map(function (s) {
    return [s.firstName + ' ' + s.lastName, s.type, s.assembly, s.email,
      shortDate(s.expires) + (s.extended ? ' (renewal)' : '')];
  });
  var by = v[OC['Signed up by'] - 1] + ' (' + v[OC['Email'] - 1] + ')';
  var paidHow = source === 'hand' ? 'check' : 'Zeffy';
  var intro = started.length + ' TRN ' + (started.length === 1 ? 'subscription is' : 'subscriptions are') +
    ' paid and active. Signed up by ' + by + ', paid by ' + paidHow + ', confirmation ' + ref + '.';
  var text = intro + '\n\n' + rows.map(function (r) { return '  ' + r.filter(String).join(' | '); }).join('\n') +
    '\n\n' + org();
  var cell = 'border:1px solid #d9d2dc;padding:6px 8px;text-align:left;vertical-align:top';
  var html = wrapHtml('<p>' + h(intro) + '</p>' +
    '<table style="border-collapse:collapse;font-size:15px"><tr>' + cols.map(function (c) { return '<th style="' + cell + ';background:#f4f2f6">' + h(c) + '</th>'; }).join('') + '</tr>' +
    rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td style="' + cell + '">' + h(c) + '</td>'; }).join('') + '</tr>'; }).join('') +
    '</table><p>' + h(org()) + '</p>');
  var msg = { to: to, subject: 'TRN: ' + started.length + ' paid ' + (started.length === 1 ? 'subscriber' : 'subscribers') + ' (' + ref + ')',
    body: text, htmlBody: html, name: 'Texas Rainbow News' };
  if (prop('REPLY_TO')) msg.replyTo = prop('REPLY_TO');
  try { sendMail(msg); } catch (err) { console.error('List email failed: ' + err); }
}

function mailOut(msg, bccNotify) {
  if (prop('REPLY_TO')) msg.replyTo = prop('REPLY_TO');
  if (bccNotify && prop('NOTIFY_EMAIL')) msg.bcc = prop('NOTIFY_EMAIL');
  try { sendMail(msg); } catch (err) { console.error('Email failed: ' + err); }
}

// ---------------------------------------------------------------- daily: expire + renewal reminders

/** Runs once a day (installTriggers). */
function dailyTasks() {
  var sub = sheet(SUB_SHEET, SUB_HEADERS);
  if (sub.getLastRow() < 2) return;
  try { dailyExpireAndRemind(sub); } finally { rebuildList(); }
  if (String(prop('LIST_MONTHLY', '')).toLowerCase() === 'true' && new Date().getDate() === 1) sendListToKeeper();
}

/**
 * Emails LIST_EMAIL the whole current distribution list (and a CSV of it), so the person who sends the
 * TRN doesn't need access to the sheet. Run by hand any time, or monthly with LIST_MONTHLY = true.
 */
function sendListToKeeper() {
  var to = prop('LIST_EMAIL', '');
  if (!to) throw new Error('Set LIST_EMAIL in Script properties first.');
  rebuildList();
  var dist = sheet(DIST_SHEET, DIST_HEADERS);
  var rows = dist.getLastRow() > 1 ? dist.getRange(2, 1, dist.getLastRow() - 1, DIST_HEADERS.length).getValues()
    .filter(function (r) { return r[0]; }) : [];
  var all = rows.map(function (r) { return r[0]; }).join(', ');
  var csv = [DIST_HEADERS].concat(rows).map(function (r) {
    return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(',');
  }).join('\r\n');
  var when = shortDate(new Date());
  var intro = 'The Texas Rainbow News distribution list as of ' + when + ': ' + rows.length + ' email addresses. ' +
    'To send the TRN, copy the addresses below into the BCC line. The attached file has names and assemblies.';
  var cell = 'border:1px solid #d9d2dc;padding:6px 8px;text-align:left;vertical-align:top';
  var html = wrapHtml('<p>' + h(intro) + '</p><p style="background:#f4f2f6;padding:10px;font-size:14px">' + h(all) + '</p>' +
    '<table style="border-collapse:collapse;font-size:15px"><tr>' + DIST_HEADERS.map(function (c) { return '<th style="' + cell + ';background:#f4f2f6">' + h(c) + '</th>'; }).join('') + '</tr>' +
    rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td style="' + cell + '">' + h(c) + '</td>'; }).join('') + '</tr>'; }).join('') +
    '</table><p>' + h(org()) + '</p>');
  var msg = { to: to, subject: 'TRN distribution list, ' + when + ' (' + rows.length + ' addresses)',
    body: intro + '\n\n' + all + '\n\n' + org(), htmlBody: html, name: 'Texas Rainbow News',
    attachments: [Utilities.newBlob(csv, 'text/csv', 'TRN distribution list ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd') + '.csv')] };
  if (prop('REPLY_TO')) msg.replyTo = prop('REPLY_TO');
  sendMail(msg);
  Logger.log('Sent ' + rows.length + ' addresses to ' + to);
}

function dailyExpireAndRemind(sub) {
  var data = sub.getRange(2, 1, sub.getLastRow() - 1, SUB_HEADERS.length).getValues();
  var today = dayOnly(new Date());
  var days = Number(prop('RENEWAL_REMINDER_DAYS', '0')) || 0;
  var soon = new Date(today.getTime() + days * 86400000);
  var byEmail = {};
  data.forEach(function (r, i) {
    if (r[SC['Status'] - 1] !== 'Active') return;
    var exp = r[SC['Expires'] - 1];
    if (!(exp instanceof Date)) return;
    if (dayOnly(exp) < today) {
      sub.getRange(i + 2, SC['Status']).setValue('Expired');
      return;
    }
    if (days && dayOnly(exp) <= soon && !r[SC['Reminder sent'] - 1] && r[SC['Email'] - 1]) {
      var e = String(r[SC['Email'] - 1]).toLowerCase();
      (byEmail[e] = byEmail[e] || []).push({ row: i + 2, name: r[SC['First name'] - 1] + ' ' + r[SC['Last name'] - 1], expires: exp });
    }
  });
  Object.keys(byEmail).forEach(function (email) {
    var list = byEmail[email];
    var lines = list.map(function (x) { return x.name + ' – ends ' + shortDate(x.expires); });
    var intro = 'Texas Rainbow News subscriptions end on December 31. Renew for ' + fmt(price()) +
      ' at ' + siteUrl() + ' (choose "Renewing") to keep getting the TRN next year. Renewing now covers next year; nothing is lost.';
    var text = 'Hello,\n\n' + intro + '\n\n' + lines.map(function (l) { return '  ' + l; }).join('\n') + '\n\n' +
      'Already renewed? Thank you, you can ignore this.\n\n' + org();
    var html = wrapHtml('<p>Hello,</p><p>' + h(intro).replace(h(siteUrl()), '<a href="' + h(siteUrl()) + '">' + h(siteUrl()) + '</a>') + '</p>' +
      '<p>' + lines.map(h).join('<br>') + '</p><p>Already renewed? Thank you, you can ignore this.</p><p>' + h(org()) + '</p>');
    mailOut({ to: email, subject: 'Time to renew the Texas Rainbow News', body: text, htmlBody: html, name: 'Texas Rainbow News' }, false);
    list.forEach(function (x) { sub.getRange(x.row, SC['Reminder sent']).setValue(new Date()); });
  });
}

// ---------------------------------------------------------------- Zeffy

/**
 * Reads recent payments from Zeffy and starts the matching sign-ups.
 * Only payments from the TRN form are looked at when ZEFFY_FORM_ID is set; payments carrying an event
 * registration number (TX-XXXXXX) are always skipped, since they belong to the registration site.
 * Matching: the TRN confirmation number the payer typed in; failing that, the payer's email plus the
 * exact amount on a single unpaid sign-up. Anything else goes to the "Unmatched payments" tab.
 */
function syncZeffy() {
  var key = prop('ZEFFY_API_KEY');
  if (!key) throw new Error('ZEFFY_API_KEY is not set in Script properties.');
  var formId = String(prop('ZEFFY_FORM_ID', '')).trim();
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var payments = zeffyPayments(key);
    var ord = sheet(ORD_SHEET, ORD_HEADERS);
    var unmatched = sheet(UNM_SHEET, UNM_HEADERS);
    var seen = knownPaymentIds(ord, unmatched);
    var count = 0;
    payments.forEach(function (pmt) {
      var id = String(zf(pmt, ['id', 'paymentId', 'payment_id']) || '');
      if (!id || seen[id]) return;
      if (!zeffySucceeded(pmt)) return;
      var raw = JSON.stringify(pmt);
      if (formId && raw.indexOf(formId) < 0) return;           // another Zeffy form
      var upper = raw.toUpperCase();
      var codes = upper.match(/TRN-[A-Z0-9]{6}/g) || [];
      if (!codes.length && /(^|[^A-Z])TX-[A-Z0-9]{6}/.test(upper)) return; // an event registration payment
      var amount = zeffyAmount(pmt);
      var email = String(zf(pmt, ['email', 'payerEmail', 'buyerEmail', 'contact.email', 'buyer.email', 'payer.email', 'donor.email']) || '').toLowerCase();
      var name = String(zf(pmt, ['name', 'payerName', 'buyer.name', 'contact.name']) ||
        [zf(pmt, ['firstName', 'buyer.firstName', 'contact.firstName']), zf(pmt, ['lastName', 'buyer.lastName', 'contact.lastName'])].join(' ')).trim();
      if (!formId && !codes.length) return; // without a form filter, only claim payments that name a TRN number
      var found = null, reason = '';
      for (var i = 0; i < codes.length && !found; i++) found = findOrder(codes[i]);
      if (!found && !codes.length && email && amount) {
        found = findUnpaidByEmailAmount(ord, email, amount);
        if (!found) reason = 'No confirmation number, and no single unpaid sign-up for this email and amount';
      }
      if (!found && !reason) reason = codes.length ? 'Confirmation number ' + codes[0] + ' not found' : 'No confirmation number';
      if (!found) {
        unmatched.appendRow([new Date(), id, amount, email, name, codes.join(' '), reason].map(safeCell));
        alertUnmatched(amount, email, name, reason);
        return;
      }
      if (found.values[OC['Status'] - 1] === 'Paid') {
        var dup = 'Sign-up ' + found.values[OC['Confirmation #'] - 1] + ' was already paid (possible duplicate)';
        unmatched.appendRow([new Date(), id, amount, email, name, codes.join(' '), dup].map(safeCell));
        alertUnmatched(amount, email, name, dup);
        return;
      }
      markZeffyPaid(found, id, amount, email);
      count++;
    });
    return count;
  } finally {
    lock.releaseLock();
  }
}

function markZeffyPaid(found, id, amount, email) {
  var s = found.sheet, r = found.row, v = found.values;
  var due = Number(v[OC['Amount due'] - 1]);
  var paid = Math.round(((Number(v[OC['Amount paid'] - 1]) || 0) + amount) * 100) / 100;
  var status = paid + 0.005 >= due ? 'Paid' : 'Check amount (paid ' + paid.toFixed(2) + ' of ' + due.toFixed(2) + ')';
  var ids = String(v[OC['Payment ID'] - 1] || '');
  var now = new Date();
  s.getRange(r, OC['Status']).setValue(status);
  s.getRange(r, OC['Payment method']).setValue('Online (Zeffy)');
  s.getRange(r, OC['Amount paid']).setValue(paid);
  s.getRange(r, OC['Paid at']).setValue(now);
  s.getRange(r, OC['Payer email']).setValue(email);
  s.getRange(r, OC['Payment ID']).setValue(ids ? ids + ' ' + id : id);
  SpreadsheetApp.flush();
  alertPayment(v, amount, paid, status, 'Zeffy');
  if (status === 'Paid') {
    v = s.getRange(r, 1, 1, ORD_HEADERS.length).getValues()[0];
    finishPaid(s, r, v, 'Zeffy');
  }
}

function zeffyPayments(key) {
  var out = [];
  var url = 'https://api.zeffy.com/api/v1/payments?limit=100';
  for (var page = 0; page < 5 && url; page++) {
    var res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + key }, muteHttpExceptions: true });
    if (res.getResponseCode() >= 300) throw new Error('Zeffy API error ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 300));
    var body = JSON.parse(res.getContentText());
    var list = Array.isArray(body) ? body : (body.data || body.payments || body.results || body.items || []);
    out = out.concat(list);
    var next = body.next || body.nextPage || (body.pagination && (body.pagination.next || body.pagination.nextUrl)) ||
      (body.links && body.links.next) || '';
    url = typeof next === 'string' && /^https?:/.test(next) ? next : '';
  }
  return out;
}

function zeffySucceeded(p) {
  var st = String(zf(p, ['status', 'state', 'paymentStatus']) || 'succeeded').toLowerCase();
  return !/(fail|refund|cancel|declin|pending|dispute)/.test(st);
}

// Amount paid in dollars. Zeffy reports cents (a $1.00 payment comes back as 100).
function zeffyAmount(p) {
  var cents = zf(p, ['amountInCents', 'amount_cents', 'amountCents', 'totalAmountInCents', 'netAmountInCents']);
  if (cents != null && cents !== '') return Math.round(Number(cents)) / 100;
  var v = zf(p, ['amount', 'totalAmount', 'total', 'amount.value', 'amount.amount', 'total.value']);
  if (v && typeof v === 'object') v = v.value != null ? v.value : v.amount;
  var n = Number(v);
  if (isNaN(n)) return 0;
  var inDollars = String(prop('ZEFFY_AMOUNTS_IN_DOLLARS', '')).toLowerCase() === 'true';
  return inDollars ? Math.round(n * 100) / 100 : Math.round(n) / 100;
}

function zf(obj, paths) {
  for (var i = 0; i < paths.length; i++) {
    var cur = obj, parts = paths[i].split('.');
    for (var j = 0; j < parts.length && cur != null; j++) cur = cur[parts[j]];
    if (cur != null && cur !== '') return cur;
  }
  return null;
}

function knownPaymentIds(ord, unmatched) {
  var seen = {};
  if (ord.getLastRow() > 1) {
    ord.getRange(2, OC['Payment ID'], ord.getLastRow() - 1, 1).getValues().forEach(function (r) {
      String(r[0] || '').split(/\s+/).forEach(function (x) { if (x) seen[x] = true; });
    });
  }
  if (unmatched.getLastRow() > 1) {
    unmatched.getRange(2, 2, unmatched.getLastRow() - 1, 1).getValues().forEach(function (r) { if (r[0]) seen[String(r[0])] = true; });
  }
  return seen;
}

function findUnpaidByEmailAmount(ord, email, amount) {
  if (ord.getLastRow() < 2) return null;
  var data = ord.getRange(2, 1, ord.getLastRow() - 1, ORD_HEADERS.length).getValues();
  var hits = [];
  data.forEach(function (row, i) {
    if (String(row[OC['Email'] - 1]).toLowerCase() === email && row[OC['Status'] - 1] === 'Awaiting payment' &&
        Math.abs(Number(row[OC['Amount due'] - 1]) - amount) < 0.005) hits.push(i + 2);
  });
  if (hits.length !== 1) return null;
  return { sheet: ord, row: hits[0], values: ord.getRange(hits[0], 1, 1, ORD_HEADERS.length).getValues()[0] };
}

/** Run when you want to see what Zeffy sends for the most recent payment (to find ZEFFY_FORM_ID). */
function zeffyDebug() {
  var list = zeffyPayments(prop('ZEFFY_API_KEY'));
  Logger.log('Payments returned: ' + list.length);
  if (list.length) Logger.log(JSON.stringify(list[0], null, 2));
}

// ---------------------------------------------------------------- triggers + hand edits

/** Run once from the editor: Zeffy check every 10 minutes, daily tasks at 7 AM, and the check-paid edit hook. */
function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['syncZeffy', 'onStatusEdit', 'dailyTasks'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  if (prop('ZEFFY_API_KEY')) ScriptApp.newTrigger('syncZeffy').timeBased().everyMinutes(10).create();
  ScriptApp.newTrigger('onStatusEdit').forSpreadsheet(spreadsheet()).onEdit().create();
  ScriptApp.newTrigger('dailyTasks').timeBased().everyDays(1).atHour(7).create();
  Logger.log('Triggers installed' + (prop('ZEFFY_API_KEY') ? ' (including the Zeffy check).' : '. Set ZEFFY_API_KEY and run this again to add the Zeffy check.'));
}

/**
 * When a Status on Sign-ups is changed to "Paid" by hand (a check arrived), fills in Amount paid and
 * Paid at if blank, starts the subscriptions, and sends the receipt and list email, once.
 */
function onStatusEdit(e) {
  try {
    var rng = e && e.range;
    if (!rng || rng.getSheet().getName() !== ORD_SHEET) return;
    var s = rng.getSheet();
    var col = OC['Status'];
    if (col < rng.getColumn() || col > rng.getLastColumn()) return;
    for (var r = Math.max(2, rng.getRow()); r <= rng.getLastRow(); r++) {
      var v = s.getRange(r, 1, 1, ORD_HEADERS.length).getValues()[0];
      if (String(v[col - 1]).trim().toLowerCase() !== 'paid') continue;
      if (v[OC['Receipt sent'] - 1] || !v[OC['Confirmation #'] - 1]) continue;
      if (!v[OC['Amount paid'] - 1]) s.getRange(r, OC['Amount paid']).setValue(Number(v[OC['Amount due'] - 1]) || 0);
      if (!v[OC['Paid at'] - 1]) s.getRange(r, OC['Paid at']).setValue(new Date());
      if (v[col - 1] !== 'Paid') s.getRange(r, col).setValue('Paid');
      SpreadsheetApp.flush();
      v = s.getRange(r, 1, 1, ORD_HEADERS.length).getValues()[0];
      finishPaid(s, r, v, 'hand');
      alertPayment(v, v[OC['Amount paid'] - 1], v[OC['Amount paid'] - 1], 'Paid', 'hand');
    }
  } catch (err) {
    console.error('onStatusEdit: ' + err);
  }
}

// ---------------------------------------------------------------- alerts (ALERT_EMAIL)

function sendAlert(subject, lines) {
  var to = prop('ALERT_EMAIL', '');
  if (!to) return;
  var link = sheetLink();
  var body = lines.join('\n') + (link ? '\n\nOpen the sheet: ' + link : '');
  var html = '<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5">' +
    lines.map(function (l) { return l ? '<div>' + h(l) + '</div>' : '<div>&nbsp;</div>'; }).join('') +
    (link ? '<p><a href="' + h(link) + '">Open the sheet</a></p>' : '') + '</div>';
  try { sendMail({ to: to, subject: subject, body: body, htmlBody: html, name: 'TRN Subscriptions' }); }
  catch (err) { console.error('Alert email failed: ' + err); }
}

function alertNewSignup(ref, row, subs) {
  sendAlert('New TRN sign-up: ' + row['Signed up by'] + ' (' + subs.length + ') ' + ref, [
    row['Signed up by'] + ' signed up ' + subs.length + (subs.length === 1 ? ' subscriber.' : ' subscribers.'),
    'Email: ' + row['Email'],
    '',
    'Subscribers: ' + subs.map(function (s) { return s.firstName + ' ' + s.lastName + ' (' + s.type + (s.assembly ? ', ' + s.assembly : '') + ')'; }).join('; '),
    'Total: ' + fmt(row['Amount due']) + '   Paying by: ' + row['Payment method'],
    'Status: ' + row['Status'],
    'Confirmation #: ' + ref
  ]);
}

function alertPayment(v, amount, paidTotal, status, source) {
  var ref = v[OC['Confirmation #'] - 1];
  sendAlert((status === 'Paid' ? 'TRN paid: ' : 'TRN partial payment: ') + ref + ' ' + fmt(amount) + ' from ' + v[OC['Signed up by'] - 1], [
    v[OC['Signed up by'] - 1] + ' paid ' + fmt(amount) + (source === 'hand' ? ' (marked Paid in the sheet).' : ' on ' + source + '.'),
    'Subscribers: ' + v[OC['Subscribers'] - 1],
    'Amount due: ' + fmt(v[OC['Amount due'] - 1]) + '   Paid so far: ' + fmt(paidTotal),
    'Status: ' + status,
    'Confirmation #: ' + ref
  ]);
}

function alertUnmatched(amount, email, name, reason) {
  sendAlert('TRN payment needs a look: ' + fmt(amount) + ' from ' + (name || email || 'unknown'), [
    'A Zeffy payment came in that the script could not match to a TRN sign-up.',
    'Amount: ' + fmt(amount),
    'Payer: ' + [name, email].filter(String).join(', '),
    'Reason: ' + reason,
    '',
    'It is listed on the "Unmatched payments" tab. Find the sign-up and set its Status to Paid by hand.'
  ]);
}

/** Run from the editor to email yourself a sample sign-up, receipt and list email. */
function testEmails() {
  var me = Session.getEffectiveUser().getEmail();
  var subs = [{ firstName: 'Amy', lastName: 'Sample', type: 'Rainbow Girl', assembly: 'Austin #5' },
    { firstName: 'Jane', lastName: 'Sample', type: 'Board Member', assembly: 'Austin #5' }];
  sendSignupEmail('TRN-SAMPLE', 'Pat Sample', me, subs, subs.length * price(), prop('ZEFFY_URL') ? 'Awaiting payment' : 'Awaiting check');
  var exp = yearEnd(coverYear(new Date()));
  var started = subs.map(function (s) { return Object.assign({ email: 'sample@example.com', starts: new Date(), expires: exp, extended: false }, s); });
  sendReceipt('TRN-SAMPLE', 'Pat Sample', me, started, subs.length * price());
  var v = []; v[OC['Signed up by'] - 1] = 'Pat Sample'; v[OC['Email'] - 1] = me;
  var keep = prop('LIST_EMAIL', '');
  PropertiesService.getScriptProperties().setProperty('LIST_EMAIL', me);
  try { notifyListKeeper('TRN-SAMPLE', v, started, 'Zeffy'); }
  finally { PropertiesService.getScriptProperties().setProperty('LIST_EMAIL', keep); }
  Logger.log('Three sample emails sent to ' + me + '. LIST_EMAIL was left as: ' + (keep || '(not set)'));
}

// ---------------------------------------------------------------- helpers

function sheet(name, headers) {
  var ss = spreadsheet();
  var s = ss.getSheetByName(name);
  if (!s) {
    s = ss.insertSheet(name);
    s.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    s.setFrozenRows(1);
  } else {
    var have = s.getRange(1, 1, 1, Math.max(1, s.getLastColumn())).getValues()[0];
    if (have.join('|').indexOf(headers.join('|')) !== 0) {
      s.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    }
  }
  return s;
}

function findOrder(ref) {
  var s = sheet(ORD_SHEET, ORD_HEADERS);
  if (s.getLastRow() < 2) return null;
  var refs = s.getRange(2, OC['Confirmation #'], s.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < refs.length; i++) {
    if (String(refs[i][0]).toUpperCase() === String(ref).toUpperCase()) {
      return { sheet: s, row: i + 2, values: s.getRange(i + 2, 1, 1, ORD_HEADERS.length).getValues()[0] };
    }
  }
  return null;
}

function newRef(s) {
  var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (var tries = 0; tries < 20; tries++) {
    var ref = 'TRN-';
    for (var i = 0; i < 6; i++) ref += chars.charAt(Math.floor(Math.random() * chars.length));
    if (!findOrder(ref)) return ref;
  }
  throw new Error('Could not create a confirmation number. Please try again.');
}

function dayOnly(d) {
  var x = d instanceof Date ? new Date(d.getTime()) : new Date(d);
  x.setHours(12, 0, 0, 0); // noon avoids daylight-saving edge cases
  return x;
}


function shortDate(d) {
  if (!(d instanceof Date)) return String(d || '');
  return Utilities.formatDate(d, Session.getScriptTimeZone(), 'MMMM d, yyyy');
}

// Where checks are mailed. Kept only in the CHECK_MAIL_TO script property, never in the site's files.
function checkMailTo() { return String(prop('CHECK_MAIL_TO', '')).replace(/\\n/g, '\n').trim(); }

function norm(v) { return String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' '); }
function isEmail(v) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean(v)); }

function fmtPhone(v) {
  var d = clean(v).replace(/\D/g, '');
  if (d.length === 11 && d.charAt(0) === '1') d = d.slice(1);
  return d.length === 10 ? d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6) : clean(v);
}

function clean(v) { return String(v == null ? '' : v).trim().slice(0, 500); }

// Stop spreadsheet formula injection from form text.
function safeCell(v) {
  if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v;
  return v;
}

function h(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function sheetLink() {
  try { return spreadsheet().getUrl(); } catch (err) { return ''; }
}

// Send from SEND_FROM (a Gmail "Send mail as" address) when it's set up; otherwise send normally.
function sendMail(msg) {
  var from = prop('SEND_FROM', '');
  if (from) {
    try {
      var aliases = GmailApp.getAliases().map(function (a) { return String(a).toLowerCase(); });
      if (aliases.indexOf(from.toLowerCase()) >= 0) {
        var opts = { from: from, name: msg.name, htmlBody: msg.htmlBody };
        if (msg.replyTo) opts.replyTo = msg.replyTo;
        if (msg.bcc) opts.bcc = msg.bcc;
        if (msg.attachments) opts.attachments = msg.attachments;
        GmailApp.sendEmail(msg.to, msg.subject, msg.body, opts);
        return;
      }
      console.warn('SEND_FROM ' + from + ' is not a verified "Send mail as" address; sending normally.');
    } catch (err) {
      console.warn('Sending as ' + from + ' failed (' + err + '); sending normally.');
    }
  }
  MailApp.sendEmail(msg);
}

function spreadsheet() {
  var id = prop('SHEET_ID', '');
  if (id) return SpreadsheetApp.openById(id.trim());
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('No sheet found. Set SHEET_ID in Script properties to the ID of the Google Sheet.');
  return ss;
}

/** Run once from the editor to create the tabs and approve permissions. */
function setup() {
  sheet(ORD_SHEET, ORD_HEADERS);
  sheet(SUB_SHEET, SUB_HEADERS);
  sheet(UNM_SHEET, UNM_HEADERS);
  sheet(DIST_SHEET, DIST_HEADERS);
  Logger.log('Tabs ready. Price ' + fmt(price()) + '. A new subscription paid today runs through December 31, ' + coverYear(new Date()) + '.');
}
