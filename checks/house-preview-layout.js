/* Quick regression check: house photo tools must stay outside the estimate card.
   The guided quote hides #sheetCard on the Measure step. If the editor or picker
   lives inside that card, the canvas opens at 0x0 and the house preview looks broken.
   Run: node checks/house-preview-layout.js */
"use strict";
var fs = require("fs");
var path = require("path");
var root = path.join(__dirname, "..");
var html = fs.readFileSync(path.join(root, "index.html"), "utf8");
var css = fs.readFileSync(path.join(root, "app.css"), "utf8");
var sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");

function fail(msg) {
  console.error("FAIL " + msg);
  process.exitCode = 1;
}
function pass(msg) { console.log("PASS " + msg); }

var sheetStart = html.indexOf('id="sheetCard"');
var sheetEnd = html.indexOf("</section>", sheetStart);
if (sheetStart < 0 || sheetEnd < 0) fail("sheetCard section missing");
var sheetChunk = html.slice(sheetStart, sheetEnd);
["houseSheet", "markupEditor", "customerView", "aiProgress", "houseGallery", "houseInput", "housePreviewCard"].forEach(function (id) {
  if (sheetChunk.indexOf('id="' + id + '"') >= 0) fail(id + " is still inside #sheetCard");
  else if (html.indexOf('id="' + id + '"') < 0) fail(id + " is missing");
  else pass(id + " is outside the estimate card");
});

if (html.indexOf('id="housePreviewCard"') < sheetEnd) fail("house preview card should follow the estimate card");
else pass("house preview card follows the estimate card");

if (css.indexOf('data-step="2"] #sheetCard') < 0) fail("step 2 still needs to hide the estimate card");
else pass("step 2 hides the estimate card");

if (css.indexOf("#housePreviewCard") < 0) fail("house preview card has no layout rules");
else pass("house preview card has layout rules");

if (sw.indexOf('delux-gutters-v24') < 0) fail("service worker cache is not delux-gutters-v24");
else pass("service worker cache is delux-gutters-v24");

if (!process.exitCode) console.log("house preview layout check ok");
