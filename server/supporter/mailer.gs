// Kiwi's code mailer: a free Google Apps Script web app that emails a donor
// their supporter code from your Gmail (up to 100 a day). The Worker calls it
// after a Ko-fi donation raises their tier. Setup is in README.md.
//
// Script properties (Project Settings > Script properties):
//   SECRET  the same random text you give the Worker as MAIL_SECRET

function doPost(e) {
  var d = JSON.parse(e.postData.contents);
  var secret = PropertiesService.getScriptProperties().getProperty("SECRET");
  if (!secret || d.secret !== secret || !/^[^@\s]+@[^@\s]+$/.test(d.to) || !/^KIWI-[\w-]+$/.test(d.code)) {
    return ContentService.createTextOutput("no");
  }
  var name = String(d.name).replace(/[<>&]/g, "");
  MailApp.sendEmail({
    to: d.to,
    name: "Kiwi",
    subject: "Your " + name + " code for Kiwi",
    htmlBody:
      '<div style="font-family:Segoe UI,Arial,sans-serif;max-width:480px;color:#23301f">' +
      "<h2 style=\"margin:0 0 8px\">Thank you for supporting Kiwi!</h2>" +
      "<p>You unlocked <b>" + name + "</b>. If you put your Kiwi ID in your donation, it's already on.</p>" +
      "<p>Keep this email. Here's your code:</p>" +
      '<p style="font:16px Consolas,monospace;background:#f3f7ea;border:1px solid #cfe3a8;border-radius:8px;padding:12px;word-break:break-all">' +
      d.code + "</p>" +
      "<p><b>To use it on any computer:</b> open Kiwi, go to Settings, then Support, then <i>Have a code?</i> " +
      "Enter this email address and the code, and click Unlock.</p>" +
      '<p style="color:#6b7562;font-size:13px">The code works on one computer at a time and can move to a new one once every 30 days.</p>' +
      "</div>",
  });
  return ContentService.createTextOutput("ok");
}
