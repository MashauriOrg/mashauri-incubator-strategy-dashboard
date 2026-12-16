/**
 * Mashauri course sign-ups: receives the form on tools.mashauri.org,
 * adds one row per person to the "Sign-ups" tab, and now also runs the course.
 *
 * Version 3 (16 Dec 2026) keeps everything version 2 did, and adds:
 *  - A welcome email to each new person, with their start date and the
 *    "Join the WhatsApp group" button. (This replaces the Zapier email.)
 *  - People who sign up when no run is open are told so, and are emailed
 *    automatically as soon as a new run (with a group link) is added to Cohorts.
 *  - A reminder email on the Friday before a run starts, to everyone in that run
 *    who is not yet marked in the "On course" column.
 *  - A "Course today" email to the team at about 07:00 on each course day, one
 *    section per live WhatsApp group: the group name, an "Open this group" button,
 *    the exact text to post (taken from the Messages tab), and a "Mark as posted"
 *    button. If nobody has pressed it by about 10:00 (21:00 for the Sunday Day 0
 *    welcome), a reminder goes to the team and the backup person.
 *  - A "Course" menu in the sheet.
 *
 * Installing this version (about 10 minutes):
 * 1. In the sheet: Extensions > Apps Script. Replace everything with this file. Save.
 * 2. Check the settings just below (TEAM_EMAILS, BACKUP_EMAILS, CONTACT_EMAIL).
 * 3. In the function menu at the top, choose "setup" and press Run. Google will
 *    ask for permission to send email and run timers: allow it.
 *    setup is safe to run again. It adds the new columns and tabs, marks everyone
 *    already in the sheet so they are NOT emailed, and installs the daily timers.
 *    Do not run "doPost" from the editor: with no form behind it, it adds an empty row.
 * 4. Deploy > Manage deployments > pencil icon > Version: New version > Deploy.
 *    This keeps the same web app address, so the sign-up page does not change.
 * 5. In Zapier, switch off the Zap that emails new sign-ups, so nobody gets two emails.
 *
 * Adding a new run later: create the WhatsApp group, then add one row to the
 * Cohorts tab (name, start date, last sign-up date, group invite link, group name).
 * People waiting for a run are emailed the next morning.
 */

// ---------- Settings ----------
var TEAM_EMAILS = ['simon.gifford@mashauri.org'];   // get the daily "Course today" email
var BACKUP_EMAILS = [];                              // also get the "not posted yet" reminder, e.g. ['someone@mashauri.org']
var CONTACT_EMAIL = 'simon.gifford@mashauri.org';    // where participants' replies go
var SENDER_NAME = 'The IMDP Mashauri Team';
var SEND_WELCOME_EMAILS = true;                      // set to false only if Zapier keeps sending the welcome
var IMDP_PAGE = 'https://www.mashauri.org/imdp3-information-page/';
// The address of this web app. It is the same one the sign-up page uses.
var WEB_APP_URL = 'https://script.google.com/macros/s/AKfycbxMlVhhDh-oZWihXzBkkwzKiA5aLgcgHKmrEc7EeFDvohOOTpJzrAJNXJelU5xFuNmuJA/exec';
var MORNING_HOUR = 7;    // "Course today" email (sheet time zone, Madrid)
var CHASE_HOUR = 10;     // reminder if a weekday message is not marked as posted
var EVENING_HOUR = 21;   // reminder if the Sunday Day 0 welcome is not marked as posted

// ---------- Sheet layout ----------
var SHEET_NAME = 'Sign-ups';
var COHORT_SHEET = 'Cohorts';
var MESSAGES_SHEET = 'Messages';
var LOG_SHEET = 'Posting log';
var HEADERS = ['Timestamp', 'Name', 'Email', 'Institution', 'WhatsApp', 'Consent', 'Source', 'Page', 'Cohort',
               'On course', 'Status', 'Welcome email', 'Join reminder'];
var COHORT_HEADERS = ['Cohort', 'Start date', 'Last sign-up date', 'WhatsApp group link', 'Group Name'];
var MESSAGE_HEADERS = ['Day', 'Order', 'When', 'Message to post (copy exactly)', 'Voice note points'];
var LOG_HEADERS = ['Course date', 'Cohort', 'Group name', 'Day', 'Posted at', 'Reminder sent'];
var COL = {}; HEADERS.forEach(function (h, i) { COL[h] = i + 1; });
var NO_COHORT = 'No open cohort';
var BEFORE = 'Before automation';

// Link tag -> name shown in the sheet. A tag not listed here is saved as typed.
var SOURCE_NAMES = {
  'biwa': 'BIWA 2026',
  'email': 'Direct email (Simon)',
  'imdp-page': 'IMDP information page',
  'linkedin': 'LinkedIn'
};
// Used when someone arrives with no tag.
var DEFAULT_SOURCE = 'BIWA 2026';

// Days from the start Monday -> course day. Sunday before = Day 0 (evening),
// Mon-Fri = Days 1-5, the next Monday and Tuesday = Days 6 and 7, Wednesday = Day 8 (optional).
var DAY_BY_OFFSET = { '-1': 0, '0': 1, '1': 2, '2': 3, '3': 4, '4': 5, '7': 6, '8': 7, '9': 8 };

// =====================================================================
// Setup and menu
// =====================================================================

/** Run once from the editor after pasting this version. Safe to run again. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  var c = ss.getSheetByName(COHORT_SHEET);
  if (!c) {
    c = ss.insertSheet(COHORT_SHEET);
    c.appendRow(COHORT_HEADERS);
    c.setFrozenRows(1);
    c.getRange('B:C').setNumberFormat('dd/mm/yyyy');
  } else if (c.getRange(1, 5).getValue() === '') {
    c.getRange(1, 5).setValue('Group Name');
  }

  var sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
  }
  ensureHeaders_(sh);
  // Everyone already in the sheet is marked, so nobody old gets a second welcome.
  // People in a run that has not started yet still get the Friday join reminder.
  var last = sh.getLastRow();
  if (last > 1) {
    var today = ymd_(new Date());
    var w = sh.getRange(2, COL['Welcome email'], last - 1, 1);
    w.setValues(w.getValues().map(function (row) { return [row[0] || BEFORE]; }));
    var cohorts = sh.getRange(2, COL['Cohort'], last - 1, 1).getValues();
    var j = sh.getRange(2, COL['Join reminder'], last - 1, 1);
    j.setValues(j.getValues().map(function (row, i) {
      var c = cohortByName_(cohorts[i][0]);
      var future = c && ymd_(c.start) > today;
      return [row[0] || (future ? '' : BEFORE)];
    }));
  }

  var m = ss.getSheetByName(MESSAGES_SHEET);
  if (!m) {
    m = ss.insertSheet(MESSAGES_SHEET);
    m.appendRow(MESSAGE_HEADERS);
    m.setFrozenRows(1);
    m.setColumnWidth(4, 520); m.setColumnWidth(5, 380);
    m.getRange('D:E').setWrap(true).setVerticalAlignment('top');
  }
  var lg = ss.getSheetByName(LOG_SHEET);
  if (!lg) {
    lg = ss.insertSheet(LOG_SHEET);
    lg.appendRow(LOG_HEADERS);
    lg.setFrozenRows(1);
  }

  if (m.getLastRow() < 2) {
    SpreadsheetApp.getActiveSpreadsheet().toast('The Messages tab is empty. Paste in the course messages ' +
      '(see course-messages.md) before the next run starts.', 'Course', 15);
  }
  secret_(); // creates the private key used in the "Mark as posted" links
  installTimers();
  SpreadsheetApp.getActiveSpreadsheet().toast('Setup finished. Timers installed.', 'Course', 8);
}

/** Creates the three daily timers (removing any old copies first). */
function installTimers() {
  var names = ['morningRun', 'chaseRun', 'eveningChaseRun'];
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (names.indexOf(t.getHandlerFunction()) > -1) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('morningRun').timeBased().everyDays(1).atHour(MORNING_HOUR).inTimezone(tz_()).create();
  ScriptApp.newTrigger('chaseRun').timeBased().everyDays(1).atHour(CHASE_HOUR).inTimezone(tz_()).create();
  ScriptApp.newTrigger('eveningChaseRun').timeBased().everyDays(1).atHour(EVENING_HOUR).inTimezone(tz_()).create();
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Course')
    .addItem("Open today's posting page", 'menuPostingPage_')
    .addItem("Send today's 'Course today' email now", 'morningRun')
    .addItem('Send me a test welcome email', 'menuTestWelcome_')
    .addSeparator()
    .addItem('Install or repair the daily timers', 'installTimers')
    .addToUi();
}

function menuPostingPage_() {
  var url = postingPageUrl_();
  var html = HtmlService.createHtmlOutput('<p style="font-family:Arial">Open the posting page:<br><a href="' + url +
    '" target="_blank">' + url + '</a></p>').setWidth(460).setHeight(120);
  SpreadsheetApp.getUi().showModalDialog(html, "Today's posting page");
}

function menuTestWelcome_() {
  var c = currentCohort_();
  var me = Session.getActiveUser().getEmail() || TEAM_EMAILS[0];
  sendWelcome_({ name: 'Test', email: me }, c);
  SpreadsheetApp.getActiveSpreadsheet().toast('Test welcome email sent to ' + me, 'Course', 6);
}

// =====================================================================
// Web app: sign-up page (GET for the open run, POST for a sign-up)
// and the posting page / "Mark as posted" links (GET with a key)
// =====================================================================

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.action === 'today' || p.action === 'posted') {
    if (p.key !== secret_()) return HtmlService.createHtmlOutput('<p>This link is not valid.</p>');
    if (p.action === 'posted') markPosted_(p.date, p.cohort, Number(p.day));
    return postingPage_(p.action === 'posted' ? p : null);
  }
  var c = currentCohort_();
  var out = c ? {
    ok: true,
    cohort: c.name,
    start: Utilities.formatDate(c.start, tz_(), 'yyyy-MM-dd'),
    startLabel: Utilities.formatDate(c.start, tz_(), 'EEEE d MMMM'),
    groupUrl: c.link
  } : { ok: false };
  return ContentService.createTextOutput(JSON.stringify(out))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.tryLock(10000);
  var person = null, c = null, rowNum = 0;
  try {
    var p = (e && e.parameter) || {};
    if (p.website) return ok_(); // spam trap
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(SHEET_NAME);
    if (!sh) {
      sh = ss.insertSheet(SHEET_NAME);
      sh.appendRow(HEADERS);
      sh.setFrozenRows(1);
    }
    ensureHeaders_(sh);
    c = currentCohort_();
    person = { name: clean_(p.name), email: clean_(p.email) };
    sh.appendRow([
      new Date(),
      person.name,
      person.email,
      clean_(p.institution),
      "'" + String(p.whatsapp || '').slice(0, 30), // keeps the leading + visible
      p.consent === 'yes' ? 'Yes' : 'No',
      sourceName_(p.src),
      clean_(p.page),
      c ? c.name : NO_COHORT
    ]);
    rowNum = sh.getLastRow();
  } finally {
    lock.releaseLock();
  }
  // The email is sent after the row is safe. If it fails, the morning run tries again.
  if (SEND_WELCOME_EMAILS && rowNum && person && person.email) {
    try {
      sendWelcome_(person, c);
      SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME)
        .getRange(rowNum, COL['Welcome email']).setValue(welcomeNote_(c));
    } catch (err) { console.error('Welcome email failed: ' + err); }
  }
  return ok_();
}

// =====================================================================
// Timers
// =====================================================================

/** About 07:00 every day. */
function morningRun() {
  var today = ymd_(new Date());
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
  ensureHeaders_(sh);
  var cohorts = allCohorts_();
  if (SEND_WELCOME_EMAILS) catchUpWelcomes_(sh);
  sendJoinReminders_(sh, cohorts, today);

  // Build the "Course today" email: postings, plus people not yet confirmed in a group.
  var posts = livePostsFor_(today, cohorts, sh);
  var unconfirmed = unconfirmedPeople_(sh, cohorts, today);
  var missing = missingMessageDays_(today, cohorts, sh);
  if (!posts.length && !unconfirmed.length && !missing.length) return;

  var subject = posts.length
    ? 'Course today: ' + posts.map(function (x) { return x.groupName + ', Day ' + x.day; }).join(' + ')
    : 'Course: ' + unconfirmed.length + ' sign-up(s) not yet marked as in their group';
  var html = '<div style="font-family:Arial,sans-serif;max-width:640px">';
  if (posts.length) {
    html += '<p><a href="' + postingPageUrl_() + '" style="' + btn_('#c8102e') + '">Open the posting page (with Copy buttons)</a></p>';
    posts.forEach(function (x) { html += postHtml_(x, today); });
  }
  if (missing.length) {
    if (!posts.length) subject = 'Course: no message in the Messages tab for today';
    html += '<p style="color:#c8102e"><b>No message found in the Messages tab for:</b> ' + esc_(missing.join(', ')) +
      '. Add the day\'s text to the Messages tab, then use Course > Send today\'s \'Course today\' email now.</p>';
  }
  if (unconfirmed.length) html += unconfirmedHtml_(unconfirmed);
  html += '</div>';
  MailApp.sendEmail({ to: TEAM_EMAILS.join(','), subject: subject, htmlBody: html, name: 'Course assistant' });
}

/** Live groups that have a course day today but no text for it in the Messages tab. */
function missingMessageDays_(today, cohorts, sh) {
  var counts = cohortCounts_(sh), msgs = messagesByDay_(), out = [];
  cohorts.forEach(function (c) {
    var day = DAY_BY_OFFSET[String(dayDiff_(ymd_(c.start), today))];
    if (day !== undefined && day !== 8 && counts[c.name] && !msgs[day]) out.push((c.groupName || c.name) + ', Day ' + day);
  });
  return out;
}

/** About 10:00: chase weekday postings that are not marked as posted. */
function chaseRun() { chase_(false); }
/** About 21:00: chase the Sunday Day 0 welcome if it is not marked as posted. */
function eveningChaseRun() { chase_(true); }

function chase_(evening) {
  var today = ymd_(new Date());
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
  var posts = livePostsFor_(today, allCohorts_(), sh).filter(function (x) {
    return (evening ? x.day === 0 : x.day !== 0) && !isPosted_(today, x.cohort, x.day);
  });
  if (!posts.length) return;
  var html = '<div style="font-family:Arial,sans-serif;max-width:640px">' +
    '<p><b>Not yet marked as posted.</b> If it has been posted, press "Mark as posted" so the record is right.</p>' +
    '<p><a href="' + postingPageUrl_() + '" style="' + btn_('#c8102e') + '">Open the posting page</a></p>';
  posts.forEach(function (x) { html += postHtml_(x, today); logReminder_(today, x); });
  html += '</div>';
  MailApp.sendEmail({
    to: TEAM_EMAILS.concat(BACKUP_EMAILS).join(','),
    subject: 'Reminder, not posted yet: ' + posts.map(function (x) { return x.groupName + ', Day ' + x.day; }).join(' + '),
    htmlBody: html, name: 'Course assistant'
  });
}

// =====================================================================
// Participant emails
// =====================================================================

function sendWelcome_(person, c) {
  var first = String(person.name || '').trim().split(/\s+/)[0] || 'there';
  var subject, body;
  if (c) {
    var start = Utilities.formatDate(c.start, tz_(), 'EEEE d MMMM');
    subject = 'Your Strategy Dashboard course starts on ' + start;
    body =
      '<p>Hi ' + esc_(first) + ',</p>' +
      '<p>Thank you for signing up for the IMDP Strategy Dashboard course on WhatsApp.</p>' +
      '<p><b>Your course starts on ' + start + '.</b> A short welcome message arrives in the group the evening before, ' +
      'and then there is one message each weekday morning for seven course days.</p>' +
      '<p><b>Please make sure you have joined your course WhatsApp group.</b> If you did not press "Join" when you signed up, ' +
      'please press this button now on your phone:</p>' +
      '<p><a href="' + c.link + '" style="' + btn_('#25d366') + '">Join the WhatsApp group</a></p>' +
      '<p>Each day takes 10 to 15 minutes, and everything you do builds one dashboard for your incubator.</p>' +
      moreAboutImdp_() +
      '<p>If you have any questions, please reply to this email.</p>' +
      '<p>Regards,<br>' + SENDER_NAME + '</p>';
  } else {
    subject = 'Thank you for signing up for the Strategy Dashboard course';
    body =
      '<p>Hi ' + esc_(first) + ',</p>' +
      '<p>Thank you for signing up for the IMDP Strategy Dashboard course on WhatsApp.</p>' +
      '<p>The date of the next course has not been set yet. As soon as it is, we will email you the start date and ' +
      'the link to join the course WhatsApp group. You do not need to do anything until then.</p>' +
      moreAboutImdp_() +
      '<p>If you have any questions, please reply to this email.</p>' +
      '<p>Regards,<br>' + SENDER_NAME + '</p>';
  }
  MailApp.sendEmail({ to: person.email, subject: subject, htmlBody: body, name: SENDER_NAME, replyTo: CONTACT_EMAIL });
}

function moreAboutImdp_() {
  return '<p>You may be curious about where the course comes from. It is a short taste of the Incubator Managers ' +
    'Development Programme (IMDP), our longer programme for people who run or support incubators and accelerators. ' +
    'If you would like to read about it, it is here: <a href="' + IMDP_PAGE + '">' + IMDP_PAGE + '</a>. ' +
    'There is no need to do anything with it now.</p>';
}

/** Morning safety net: anyone with no welcome yet gets one; waiting people get the new run's link. */
function catchUpWelcomes_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return;
  var rows = sh.getRange(2, 1, last - 1, HEADERS.length).getValues();
  var open = currentCohort_();
  rows.forEach(function (r, i) {
    var email = r[COL['Email'] - 1], note = String(r[COL['Welcome email'] - 1] || '');
    if (!email || String(r[COL['Status'] - 1]).toLowerCase() === 'left') return;
    var waiting = r[COL['Cohort'] - 1] === NO_COHORT;
    try {
      if (!note) {                                   // never welcomed (e.g. the email failed)
        sendWelcome_({ name: r[1], email: email }, waiting ? null : cohortByName_(r[COL['Cohort'] - 1]));
        sh.getRange(i + 2, COL['Welcome email']).setValue(welcomeNote_(waiting ? null : cohortByName_(r[COL['Cohort'] - 1])));
      } else if (waiting && note.indexOf('Waiting') === 0 && open) {   // a run has opened for them
        // Send first: the row only moves to the new run once the email has gone,
        // so a failed send is tried again the next morning.
        sendWelcome_({ name: r[1], email: email }, open);
        sh.getRange(i + 2, COL['Cohort']).setValue(open.name);
        sh.getRange(i + 2, COL['Welcome email']).setValue(welcomeNote_(open));
      }
    } catch (err) { console.error('Welcome catch-up failed for row ' + (i + 2) + ': ' + err); }
  });
}

/** On the Friday before a run starts: remind everyone in it who is not marked "On course". */
function sendJoinReminders_(sh, cohorts, today) {
  var starting = cohorts.filter(function (c) { return dayDiff_(today, ymd_(c.start)) === 3; });
  if (!starting.length) return;
  var last = sh.getLastRow();
  if (last < 2) return;
  var rows = sh.getRange(2, 1, last - 1, HEADERS.length).getValues();
  starting.forEach(function (c) {
    var start = Utilities.formatDate(c.start, tz_(), 'EEEE d MMMM');
    rows.forEach(function (r, i) {
      if (r[COL['Cohort'] - 1] !== c.name || r[COL['On course'] - 1] || r[COL['Join reminder'] - 1]) return;
      if (!r[COL['Email'] - 1] || String(r[COL['Status'] - 1]).toLowerCase() === 'left') return;
      var first = String(r[1] || '').trim().split(/\s+/)[0] || 'there';
      try {
        MailApp.sendEmail({
          to: r[COL['Email'] - 1], name: SENDER_NAME, replyTo: CONTACT_EMAIL,
          subject: 'Your Strategy Dashboard course starts on Monday',
          htmlBody: '<p>Hi ' + esc_(first) + ',</p>' +
            '<p>Your Strategy Dashboard course starts on <b>' + start + '</b>, with a short welcome message in the ' +
            'WhatsApp group on Sunday evening.</p>' +
            '<p>If you have not joined the group yet, please press this button on your phone so that you receive ' +
            'the messages:</p>' +
            '<p><a href="' + c.link + '" style="' + btn_('#25d366') + '">Join the WhatsApp group</a></p>' +
            '<p>If you have already joined, thank you, and there is nothing more to do.</p>' +
            '<p>Regards,<br>' + SENDER_NAME + '</p>'
        });
        sh.getRange(i + 2, COL['Join reminder']).setValue('Sent ' + today);
      } catch (err) { console.error('Join reminder failed for row ' + (i + 2) + ': ' + err); }
    });
  });
}

function welcomeNote_(c) {
  return (c ? 'Sent ' : 'Waiting for a run, told ') + ymd_(new Date());
}

// =====================================================================
// Daily posting
// =====================================================================

/** The posts due today: one entry per live group that has at least one person in it. */
function livePostsFor_(today, cohorts, sh) {
  var counts = cohortCounts_(sh);
  var msgs = messagesByDay_();
  var out = [];
  cohorts.forEach(function (c) {
    var day = DAY_BY_OFFSET[String(dayDiff_(ymd_(c.start), today))];
    if (day === undefined || !counts[c.name] || !msgs[day]) return;
    out.push({ cohort: c.name, groupName: c.groupName || c.name, link: c.link, day: day,
               people: counts[c.name], messages: msgs[day] });
  });
  return out;
}

function messagesByDay_() {
  var m = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MESSAGES_SHEET);
  var out = {};
  if (!m || m.getLastRow() < 2) return out;
  m.getRange(2, 1, m.getLastRow() - 1, MESSAGE_HEADERS.length).getValues().forEach(function (r) {
    if (r[0] === '' || !String(r[3]).trim()) return;
    var d = Number(r[0]);
    (out[d] = out[d] || []).push({ order: Number(r[1]) || 1, when: r[2], text: String(r[3]), voice: String(r[4] || '') });
  });
  Object.keys(out).forEach(function (d) { out[d].sort(function (a, b) { return a.order - b.order; }); });
  return out;
}

function postHtml_(x, today) {
  var posted = isPosted_(today, x.cohort, x.day);
  var h = '<div style="border:3px solid #c8102e;border-radius:10px;padding:14px;margin:18px 0">' +
    '<div style="font-size:13px;color:#666">Post in this group only:</div>' +
    '<div style="font-size:22px;font-weight:bold">' + esc_(x.groupName) + '</div>' +
    '<div style="font-size:18px;margin:4px 0 10px">Day ' + x.day + (x.day === 0 ? ' (Sunday evening)' : '') +
    ' &middot; ' + x.people + ' sign-up(s)</div>' +
    '<p><a href="' + esc_(x.link) + '" style="' + btn_('#25d366') + '">Open this group in WhatsApp</a></p>';
  x.messages.forEach(function (m, i) {
    if (x.messages.length > 1) h += '<p><b>Message ' + (i + 1) + ' of ' + x.messages.length + '</b>' + (m.when ? ' (' + esc_(m.when) + ')' : '') + '</p>';
    if (/\[[A-Z0-9 &]+\]/.test(m.text)) h += '<p style="color:#c8102e"><b>Warning:</b> this message still has a [PLACEHOLDER] in it. Fix it in the Messages tab before posting.</p>';
    h += '<div style="white-space:pre-wrap;background:#f3f3f3;border-radius:6px;padding:10px;font-family:Arial">' + esc_(m.text) + '</div>';
    if (m.voice) h += '<p style="font-size:13px;color:#444"><b>Voice note after this message:</b> ' + esc_(m.voice) + '</p>';
  });
  h += posted ? '<p style="color:#1a7f37"><b>Marked as posted.</b></p>'
    : '<p><a href="' + markUrl_(today, x.cohort, x.day) + '" style="' + btn_('#333') + '">Mark as posted</a></p>';
  return h + '</div>';
}

/** The posting page: same content as the email, with Copy buttons. */
function postingPage_(justMarked) {
  var today = ymd_(new Date());
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
  var posts = livePostsFor_(today, allCohorts_(), sh);
  var h = '<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<style>body{font-family:Arial,sans-serif;max-width:640px;margin:16px auto;padding:0 12px}' +
    '.card{border:3px solid #c8102e;border-radius:10px;padding:14px;margin:18px 0}' +
    '.grp{font-size:22px;font-weight:bold}.txt{white-space:pre-wrap;background:#f3f3f3;border-radius:6px;padding:10px}' +
    'a.b,button{display:inline-block;padding:12px 16px;border-radius:6px;border:0;color:#fff;text-decoration:none;font-size:16px;margin:6px 6px 6px 0;cursor:pointer}' +
    '</style></head><body><h2>Course today: ' + today + '</h2>';
  if (justMarked) h += '<p style="color:#1a7f37"><b>Recorded: ' + esc_(justMarked.cohort) + ', Day ' + esc_(justMarked.day) + ' marked as posted.</b></p>';
  if (!posts.length) h += '<p>Nothing to post today.</p>';
  var n = 0;
  posts.forEach(function (x) {
    h += '<div class="card"><div style="font-size:13px;color:#666">Post in this group only:</div>' +
      '<div class="grp">' + esc_(x.groupName) + '</div><div style="font-size:18px;margin:4px 0 10px">Day ' + x.day +
      (x.day === 0 ? ' (Sunday evening)' : '') + '</div>' +
      '<a class="b" style="background:#25d366" href="' + esc_(x.link) + '" target="_blank">Open this group in WhatsApp</a>';
    x.messages.forEach(function (m, i) {
      n++;
      if (x.messages.length > 1) h += '<p><b>Message ' + (i + 1) + ' of ' + x.messages.length + '</b></p>';
      h += '<div class="txt" id="t' + n + '">' + esc_(m.text) + '</div>' +
        '<button style="background:#c8102e" onclick="cp(' + n + ',this)">Copy message' + (x.messages.length > 1 ? ' ' + (i + 1) : '') + '</button>';
      if (m.voice) h += '<p style="font-size:13px;color:#444"><b>Voice note after this message:</b> ' + esc_(m.voice) + '</p>';
    });
    h += isPosted_(today, x.cohort, x.day) ? '<p style="color:#1a7f37"><b>Marked as posted.</b></p>'
      : '<a class="b" style="background:#333" href="' + markUrl_(today, x.cohort, x.day) + '" target="_top">Mark as posted</a>';
    h += '</div>';
  });
  h += '<script>function cp(n,b){var t=document.getElementById("t"+n).innerText;' +
    'function done(){b.textContent="Copied";setTimeout(function(){b.textContent="Copy message"},2000)}' +
    'if(navigator.clipboard){navigator.clipboard.writeText(t).then(done,function(){fb(n,b)})}else{fb(n,b)}}' +
    'function fb(n,b){var r=document.createRange();r.selectNodeContents(document.getElementById("t"+n));' +
    'var s=window.getSelection();s.removeAllRanges();s.addRange(r);try{document.execCommand("copy");b.textContent="Copied"}' +
    'catch(e){b.textContent="Text selected: copy it now"}}</script></body></html>';
  return HtmlService.createHtmlOutput(h).setTitle('Course today')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function markPosted_(date, cohort, day) {
  if (!date || !cohort || isNaN(day)) return;
  var lg = logSheet_();
  var rows = lg.getLastRow() > 1 ? lg.getRange(2, 1, lg.getLastRow() - 1, 6).getValues() : [];
  for (var i = 0; i < rows.length; i++) {
    if (ymdCell_(rows[i][0]) === date && rows[i][1] === cohort && Number(rows[i][3]) === day) {
      if (!rows[i][4]) lg.getRange(i + 2, 5).setValue(new Date());
      return;
    }
  }
  var c = cohortByName_(cohort);
  lg.appendRow([date, cohort, c ? c.groupName : '', day, new Date(), '']);
}

function isPosted_(date, cohort, day) {
  var lg = logSheet_();
  if (lg.getLastRow() < 2) return false;
  return lg.getRange(2, 1, lg.getLastRow() - 1, 6).getValues().some(function (r) {
    return ymdCell_(r[0]) === date && r[1] === cohort && Number(r[3]) === day && r[4];
  });
}

function logReminder_(date, x) {
  logSheet_().appendRow([date, x.cohort, x.groupName, x.day, '', new Date()]);
}

function logSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var lg = ss.getSheetByName(LOG_SHEET);
  if (!lg) { lg = ss.insertSheet(LOG_SHEET); lg.appendRow(LOG_HEADERS); lg.setFrozenRows(1); }
  return lg;
}

function markUrl_(date, cohort, day) {
  return WEB_APP_URL + '?action=posted&key=' + encodeURIComponent(secret_()) + '&date=' + date +
    '&cohort=' + encodeURIComponent(cohort) + '&day=' + day;
}
function postingPageUrl_() { return WEB_APP_URL + '?action=today&key=' + encodeURIComponent(secret_()); }

// =====================================================================
// People not yet confirmed in their group
// =====================================================================

/** People in a run that starts within 7 days, or is running, with nothing in "On course". */
function unconfirmedPeople_(sh, cohorts, today) {
  var soon = {};
  cohorts.forEach(function (c) {
    var d = dayDiff_(today, ymd_(c.start));
    if (d <= 7 && d >= -9) soon[c.name] = c;
  });
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, HEADERS.length).getValues().filter(function (r) {
    return soon[r[COL['Cohort'] - 1]] && !r[COL['On course'] - 1] && String(r[COL['Status'] - 1]).toLowerCase() !== 'left';
  }).map(function (r) {
    var c = soon[r[COL['Cohort'] - 1]];
    return { name: r[1], whatsapp: String(r[COL['WhatsApp'] - 1]).replace(/^'/, ''), group: c.groupName || c.name };
  });
}

function unconfirmedHtml_(list) {
  var h = '<div style="border:1px solid #ccc;border-radius:10px;padding:14px;margin:18px 0">' +
    '<p><b>Check these people are in their group.</b> Look at the group\'s member list. If they are there, type AT ' +
    '(joined themselves) or MAN (you added them) in the "On course" column of the Sign-ups tab. If not, add them ' +
    'or message them the link.</p><table style="border-collapse:collapse">';
  list.forEach(function (p) {
    h += '<tr><td style="padding:4px 10px 4px 0">' + esc_(p.name) + '</td><td style="padding:4px 10px 4px 0">' +
      esc_(p.whatsapp) + '</td><td style="padding:4px 0">' + esc_(p.group) + '</td></tr>';
  });
  return h + '</table></div>';
}

// =====================================================================
// Cohorts
// =====================================================================

function allCohorts_() {
  var c = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(COHORT_SHEET);
  if (!c || c.getLastRow() < 2) return [];
  return c.getRange(2, 1, c.getLastRow() - 1, 5).getValues().filter(function (r) {
    return r[0] && r[1] instanceof Date && r[2] instanceof Date && isGroupLink_(r[3]);
  }).map(function (r) {
    return { name: String(r[0]), start: r[1], lastSignup: r[2], link: String(r[3]).trim(), groupName: String(r[4] || '').trim() };
  });
}

// The first run (by start date) whose last sign-up date is today or later and that has a real group link.
function currentCohort_() {
  var today = ymd_(new Date());
  var open = allCohorts_().filter(function (c) { return ymd_(c.lastSignup) >= today; })
    .sort(function (a, b) { return a.start - b.start; });
  return open.length ? open[0] : null;
}

function cohortByName_(name) {
  var all = allCohorts_();
  for (var i = 0; i < all.length; i++) if (all[i].name === name) return all[i];
  return null;
}

function cohortCounts_(sh) {
  var counts = {}, last = sh.getLastRow();
  if (last < 2) return counts;
  sh.getRange(2, 1, last - 1, HEADERS.length).getValues().forEach(function (r) {
    if (String(r[COL['Status'] - 1]).toLowerCase() === 'left') return;
    var k = r[COL['Cohort'] - 1];
    if (k) counts[k] = (counts[k] || 0) + 1;
  });
  return counts;
}

function isGroupLink_(v) { return /^https:\/\/chat\.whatsapp\.com\//.test(String(v || '').trim()); }

// =====================================================================
// Small helpers
// =====================================================================

function ensureHeaders_(sh) {
  if (sh.getRange(1, 4).getValue() !== 'Institution') {
    // Sheet made by the first version: add the Institution column in place.
    sh.insertColumnBefore(4);
    sh.getRange(1, 4).setValue('Institution');
  }
  var have = sh.getRange(1, 1, 1, HEADERS.length).getValues()[0];
  HEADERS.forEach(function (h, i) {
    if (have[i] !== h) sh.getRange(1, i + 1).setValue(h);
  });
}

function secret_() {
  var props = PropertiesService.getScriptProperties();
  var k = props.getProperty('POSTING_KEY');
  if (!k) { k = Utilities.getUuid().replace(/-/g, ''); props.setProperty('POSTING_KEY', k); }
  return k;
}

function sourceName_(tag) {
  var t = String(tag || '').toLowerCase().replace(/[^a-z0-9\-]/g, '').slice(0, 40);
  if (!t) return DEFAULT_SOURCE;
  return SOURCE_NAMES[t] || t;
}

function tz_() { return SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(); }
function ymd_(d) { return Utilities.formatDate(d, tz_(), 'yyyy-MM-dd'); }
function ymdCell_(v) { return v instanceof Date ? ymd_(v) : String(v); }

/** Whole days from date string a to date string b (yyyy-MM-dd), ignoring clock changes. */
function dayDiff_(a, b) {
  var p = a.split('-'), q = b.split('-');
  return Math.round((Date.UTC(q[0], q[1] - 1, q[2]) - Date.UTC(p[0], p[1] - 1, p[2])) / 86400000);
}

function btn_(bg) {
  return 'display:inline-block;background:' + bg + ';color:#fff;padding:12px 18px;border-radius:6px;' +
    'text-decoration:none;font-weight:bold;font-family:Arial,sans-serif';
}

function esc_(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Stops text starting with = + - @ being treated as a formula.
function clean_(v) {
  var s = String(v || '').slice(0, 300);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function ok_() {
  return ContentService.createTextOutput(JSON.stringify({ ok: true }))
    .setMimeType(ContentService.MimeType.JSON);
}
