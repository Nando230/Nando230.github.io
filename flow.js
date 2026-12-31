(function () {
  "use strict";
  var D = window.Delux;
  if (!D) return;
  var $ = D.$;
  var STEP_KEY = "delux-quote-step-v1";
  var step = 1;

  function setMode(mode) {
    document.body.classList.remove("home-mode", "quotes-mode", "quote-mode", "show-sign");
    document.body.classList.add(mode + "-mode");
    document.querySelectorAll("#tabBar button").forEach(function (btn) {
      btn.classList.toggle("on", btn.dataset.tab === mode || (mode === "quote" && btn.dataset.tab === "home"));
    });
  }
  function paintSteps() {
    $("quoteSteps").hidden = false;
    $("stepCount").hidden = false;
    $("stepCount").textContent = step + " of 4";
    var sheetTitle = document.querySelector("#sheetCard h2");
    if (sheetTitle) sheetTitle.textContent = step === 1 ? "Customer" : "Customer estimate sheet";
    document.body.dataset.step = String(step);
    document.querySelectorAll("#quoteSteps button").forEach(function (btn) {
      var n = +btn.dataset.step;
      btn.classList.toggle("on", n === step);
      btn.disabled = n > step && n !== step;
    });
    $("quoteBackBtn").textContent = step === 1 ? "Home" : "Back";
    $("quoteNextBtn").textContent = step === 4 ? "Send estimate" : "Next";
    $("quoteNextBtn").hidden = step === 4;
    $("quoteNav").classList.toggle("send-step", step === 4);
    if ($("sendEstimateBtn")) $("sendEstimateBtn").hidden = step !== 4;
    if ($("sheetMore")) {
      $("sheetMore").hidden = true;
      if ($("sheetMoreBtn")) $("sheetMoreBtn").setAttribute("aria-expanded", "false");
    }
    try { localStorage.setItem(STEP_KEY, String(step)); } catch (e) {}
    window.scrollTo(0, 0);
  }
  function autosave() {
    var name = $("custName") && $("custName").value.trim();
    var phone = $("custPhone") && $("custPhone").value.replace(/\D/g, "");
    if (!name && !phone) return;
    D.saveEstimate(false);
  }
  function showHome() {
    setMode("home");
    $("quoteSteps").hidden = true;
    $("stepCount").hidden = true;
    $("quoteNav").hidden = true;
    $("savedCard").hidden = true;
    renderRecent();
    window.scrollTo(0, 0);
  }
  function showQuotes() {
    setMode("quotes");
    $("quoteSteps").hidden = true;
    $("stepCount").hidden = true;
    $("quoteNav").hidden = true;
    $("savedCard").hidden = false;
    D.renderSaved();
    window.scrollTo(0, 0);
  }
  function showStep(n) {
    step = Math.max(1, Math.min(4, n));
    setMode("quote");
    $("quoteNav").hidden = false;
    $("savedCard").hidden = true;
    paintSteps();
  }
  function renderRecent() {
    var box = $("recentQuotes");
    if (!box) return;
    var list = D.loadSaved().slice(0, 5);
    if (!list.length) {
      box.innerHTML = '<div class="saved-empty">No quotes yet. Tap New quote.</div>';
      return;
    }
    box.innerHTML = list.map(function (e) {
      var name = (e.cust && e.cust.name) || "No name";
      return '<button type="button" class="recent-quote" data-open-quote="' + e.id + '"><b>' + name + "</b><span>" + D.money(e.grand || 0) + "</span></button>";
    }).join("");
    if ($("quotesBadge")) $("quotesBadge").textContent = String(D.loadSaved().length);
    if ($("leadsTabBadge") && $("leadsBadge")) $("leadsTabBadge").textContent = $("leadsBadge").textContent;
    if ($("jobsTabBadge") && $("jobsBadge")) $("jobsTabBadge").textContent = $("jobsBadge").textContent;
  }
  function openQuote(id) {
    var found = null;
    D.loadSaved().forEach(function (e) { if (e.id === id) found = e; });
    if (!found) return;
    D.loadEstimate(found);
    showStep(4);
  }

  $("newQuoteBtn").addEventListener("click", function () {
    D.startNewQuote();
    showStep(1);
    setTimeout(function () { $("custName").focus(); }, 50);
  });
  $("quoteBackBtn").addEventListener("click", function () {
    if (step === 1) { autosave(); showHome(); return; }
    showStep(step - 1);
  });
  $("quoteNextBtn").addEventListener("click", function () {
    if (step < 4) {
      autosave();
      showStep(step + 1);
      return;
    }
    autosave();
    $("textCustomer").click();
  });
  $("quoteSteps").addEventListener("click", function (ev) {
    var btn = ev.target.closest ? ev.target.closest("button[data-step]") : null;
    if (!btn) return;
    showStep(+btn.dataset.step);
  });
  $("recentQuotes").addEventListener("click", function (ev) {
    var btn = ev.target.closest ? ev.target.closest("[data-open-quote]") : null;
    if (btn) openQuote(btn.dataset.openQuote);
  });
  $("tabBar").addEventListener("click", function (ev) {
    var btn = ev.target.closest ? ev.target.closest("button[data-tab]") : null;
    if (!btn) return;
    var tab = btn.dataset.tab;
    if (tab === "home") showHome();
    else if (tab === "quotes") showQuotes();
    else if (tab === "leads") { showHome(); $("leadsBtn").click(); }
    else if (tab === "jobs") { showHome(); $("jobsBtn").click(); }
    else if (tab === "more") {
      showHome();
      $("toolsDrawer").hidden = false;
    }
  });
  if ($("sendEstimateBtn")) $("sendEstimateBtn").addEventListener("click", function () { $("textCustomer").click(); });
  if ($("saveFromMoreBtn")) $("saveFromMoreBtn").addEventListener("click", function () { $("saveEstimateBtn").click(); });
  if ($("signJumpBtn")) $("signJumpBtn").addEventListener("click", function () {
    document.body.classList.add("show-sign");
    var pad = $("signPad");
    if (pad) pad.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  if ($("scheduleJumpBtn")) $("scheduleJumpBtn").addEventListener("click", function () {
    document.body.classList.add("show-sign");
    if ($("scheduleCard")) $("scheduleCard").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  if ($("addHousePhotoBtn")) $("addHousePhotoBtn").addEventListener("click", function () {
    var preview = document.querySelector('[aria-label="House preview"]');
    var lanai = $("lanaiCard");
    if (preview && lanai && preview.parentNode !== lanai.parentNode) lanai.parentNode.insertBefore(preview, lanai.nextSibling);
    if (preview) {
      preview.hidden = false;
      preview.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    if ($("houseShowBtn")) $("houseShowBtn").click();
  });

  var savedRender = D.renderSaved;
  D.renderSaved = function () {
    savedRender();
    renderRecent();
  };
  window.deluxAfterLoad = function () { showStep(4); };

  var more = $("toolsDrawer");
  if (more && !$("morePastBtn")) {
    var extra = document.createElement("div");
    extra.className = "navrow";
    extra.innerHTML = '<button type="button" id="morePastBtn">New past quote</button><button type="button" id="moreLeadsBtn">Add leads</button>';
    more.appendChild(extra);
    $("morePastBtn").addEventListener("click", function () { $("pastQuoteHomeBtn").click(); });
    $("moreLeadsBtn").addEventListener("click", function () { $("addLeadsHomeBtn").click(); });
  }

  showHome();
})();
