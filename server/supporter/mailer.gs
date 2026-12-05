// Kiwiti's helper in the Kiwiti Google account: a free Apps Script web app.
//  1. Emails a donor their supporter code (up to 100 a day) when a Ko-fi
//     donation raises their tier.
//  2. Keeps the "Kiwiti donors" Google Sheet in that account up to date: the
//     Worker sends everything after each donation, refund or note, and hourly.
// Setup is in README.md.
//
// Script properties (Project Settings > Script properties):
//   SECRET    the same random text you give the Worker as MAIL_SECRET
//   SHEET_ID  set by itself the first time (the sheet it made)

var TIERS = ["", "Supporter", "Silver", "Golden", "Diamond"];

function doPost(e) {
  var d = JSON.parse(e.postData.contents);
  var secret = PropertiesService.getScriptProperties().getProperty("SECRET");
  if (!secret || d.secret !== secret) return out("no");
  if (d.action === "sync") return out(sync(d));
  if (!/^[^@\s]+@[^@\s]+$/.test(d.to) || !/^KIWI-[\w-]+$/.test(d.code)) return out("no");
  var name = String(d.name).replace(/[<>&]/g, "");
  MailApp.sendEmail({
    to: d.to,
    name: "Kiwiti",
    subject: "Your " + name + " code for Kiwiti",
    htmlBody:
      '<div style="font-family:Segoe UI,Arial,sans-serif;max-width:480px;color:#23301f">' +
      "<h2 style=\"margin:0 0 8px\">Thank you for supporting Kiwiti!</h2>" +
      "<p>You unlocked <b>" + name + "</b>. If you put your Kiwiti ID in your donation, it's already on.</p>" +
      "<p>Keep this email. Here's your code:</p>" +
      '<p style="font:16px Consolas,monospace;background:#f3f7ea;border:1px solid #cfe3a8;border-radius:8px;padding:12px;word-break:break-all">' +
      d.code + "</p>" +
      "<p><b>To use it on any computer:</b> open Kiwiti, go to Settings, then Support, then <i>Have a code?</i> " +
      "Enter this email address and the code, and click Unlock.</p>" +
      '<p style="color:#6b7562;font-size:13px">The code works on one computer at a time and can move to a new one once every 30 days. ' +
      "Changed your mind? Reply within 7 days for a refund.</p>" +
      "</div>",
  });
  return out("ok");
}

function out(s) {
  return ContentService.createTextOutput(s);
}

/** The sheet this script made (or a new one, the first time). */
function book() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("SHEET_ID");
  if (id) {
    try {
      return SpreadsheetApp.openById(id);
    } catch (e) {}
  }
  var ss = SpreadsheetApp.create("Kiwiti donors");
  props.setProperty("SHEET_ID", ss.getId());
  return ss;
}

function tab(ss, name) {
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

function table(sh, head, rows) {
  sh.clearContents();
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight("bold").setBackground("#e8f2d8");
  if (rows.length) sh.getRange(2, 1, rows.length, head.length).setValues(rows);
  sh.setFrozenRows(1);
}

function sync(d) {
  var ss = book();
  var list = d.donations || [];
  var s = d.stats || {};
  var when = function (t) { return t ? String(t).slice(0, 16).replace("T", " ") : ""; };

  // Every donation, newest first.
  table(tab(ss, "Donations"),
    ["When (UTC)", "Kiwiti ID", "Email", "Name", "Amount", "Currency", "Type", "Message", "Tier", "Code email", "Status", "Refunded (UTC)", "Your note", "Ko-fi transaction"],
    list.map(function (r) {
      return [when(r.at), r.kiwi_id || "(none)", r.email || "", r.name || "", r.amount || 0, r.currency || "", r.type || "", r.message || "",
        TIERS[r.tier || 0] || "", r.mailed || "", r.status, when(r.refunded_at), r.note || "", r.tx];
    }));

  // Totals.
  var paid = {}, refunded = {}, donors = {}, perEmail = {}, sent = 0, failed = 0, noId = 0, open = 0;
  var weekAgo = Date.now() - 7 * 86400000;
  list.forEach(function (r) {
    var cur = r.currency || "USD";
    var bucket = r.status === "refunded" ? refunded : paid;
    bucket[cur] = (bucket[cur] || 0) + (r.amount || 0);
    if (r.status !== "refunded" && r.email) {
      donors[r.email] = 1;
      perEmail[r.email] = (perEmail[r.email] || 0) + (r.amount || 0);
      if (Date.parse(r.at) > weekAgo) open++;
    }
    if (r.mailed === "sent") sent++;
    if (r.mailed === "failed" || r.mailed === "sending") failed++;
    if (!r.kiwi_id && r.status !== "refunded") noId++;
  });
  var money = function (o) {
    var k = Object.keys(o);
    return k.length ? k.map(function (c) { return o[c].toFixed(2) + " " + c; }).join(", ") : "0";
  };
  var tiers = [0, 0, 0, 0, 0];
  Object.keys(perEmail).forEach(function (e) {
    var u = perEmail[e];
    tiers[u >= 100 ? 4 : u >= 50 ? 3 : u >= 10 ? 2 : u >= 1 ? 1 : 0]++;
  });

  var costs = ss.getSheetByName("Costs");
  if (!costs) {
    // Made once; yours to edit (this script never overwrites it).
    costs = ss.insertSheet("Costs");
    table(costs, ["What", "Per month (USD)", "Paid so far (USD)", "Note"], [
      ["Cloudflare Worker, KV, D1 database", 0, 0, "Free plan. Limits are on the Summary tab."],
      ["Google Apps Script, Gmail, this sheet", 0, 0, "Free (100 code emails a day)."],
      ["Ko-fi", 0, 0, "Free plan: Ko-fi takes 0% of donations. PayPal/Stripe take their usual fee before the money reaches you."],
      ["GitHub (code, releases, updates)", 0, 0, "Free for public repos."],
      ["Domain, code signing, anything else", "", "", "Add a row when you pay for something."],
    ]);
  }

  var rows = [
    ["Updated", when(new Date().toISOString()) + " UTC", "Updates after every donation, refund or note, and every hour."],
    ["", "", ""],
    ["USERS", "", ""],
    ["Kiwiti users", s.users || 0, "Computers that have been given a Kiwiti ID (each one is unique)."],
    ["Active in the last 7 days", s.active7 || 0, "Seen online at least once this week."],
    ["New in the last 7 days", s.new7 || 0, ""],
    ["New in the last 24 hours", s.new1 || 0, ""],
    ["", "", ""],
    ["MONEY", "", ""],
    ["Donated so far", money(paid), "Not counting refunds. Before PayPal/Stripe fees."],
    ["Refunded so far", money(refunded), ""],
    ["Costs so far (USD)", "", "From the Costs tab."],
    ["Donations", list.length, "Including refunded ones."],
    ["Donors", Object.keys(donors).length, "Different emails."],
    ["Diamond / Golden / Silver / Supporter", tiers[4] + " / " + tiers[3] + " / " + tiers[2] + " / " + tiers[1], "By each donor's total."],
    ["", "", ""],
    ["CODES AND EMAILS", "", ""],
    ["Code emails sent", sent, ""],
    ["Code emails that failed", failed, failed ? "Look for 'failed' on the Donations tab; send them their code (node scripts/supporter-code.mjs)." : ""],
    ["Codes made", s.codes || 0, ""],
    ["Codes switched off (refunds)", s.revoked || 0, ""],
    ["", "", ""],
    ["NEEDS A LOOK", "", ""],
    ["Donations without a Kiwiti ID", noId, noId ? "They still got their code by email. If one asks, run: node scripts/donors.mjs give <email> <ID>" : "None."],
    ["Still inside the 7-day refund window", open, "Refund the money on Ko-fi, then: node scripts/donors.mjs refund <transaction>"],
    ["", "", ""],
    ["GOOD TO KNOW: FREE LIMITS", "", ""],
    ["Cloudflare Worker", "100,000 requests a day", "Each running Kiwiti asks about 4 to 8 times a day, so roughly 15,000 daily users before it's full."],
    ["Cloudflare KV", "1,000 writes a day", "Used only for donations and code moves."],
    ["Cloudflare D1 database", "100,000 writes, 5 GB", "Plenty."],
    ["Gmail from this script", "100 emails a day", "One per donor who reaches a new tier."],
    ["Refunds", "7 days (your policy)", "Ko-fi leaves refunds to you; it allows full refunds for 180 days."],
  ];
  var sum = tab(ss, "Summary");
  sum.clear();
  sum.getRange(1, 1, rows.length, 3).setValues(rows);
  sum.getRange(12, 2).setFormula("=SUM(Costs!C2:C)");
  rows.forEach(function (r, i) {
    if (r[0] && r[0] === r[0].toUpperCase() && !r[1]) sum.getRange(i + 1, 1).setFontWeight("bold").setFontColor("#4a7a1f");
  });
  sum.setColumnWidth(1, 300).setColumnWidth(2, 220).setColumnWidth(3, 560);
  ss.setActiveSheet(sum);
  ss.moveActiveSheet(1);
  var blank = ss.getSheetByName("Sheet1");
  if (blank && ss.getSheets().length > 1) ss.deleteSheet(blank);
  return "ok";
}
