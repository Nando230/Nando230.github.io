if (window.navigator.standalone || window.matchMedia("(display-mode: standalone)").matches) {
  document.documentElement.classList.add("standalone");
}
if ("serviceWorker" in navigator) {
  var hadController = !!navigator.serviceWorker.controller;
  var refreshingForUpdate = false;
  function checkForAppUpdate() {
    navigator.serviceWorker.getRegistration().then(function (reg) {
      if (reg) reg.update();
    }).catch(function () {});
  }
  function appUpdateBlocked() {
    var markup = document.getElementById("markupEditor");
    if (markup && !markup.hidden) return true;
    if (typeof window.deluxSignatureBusy === "function" && window.deluxSignatureBusy()) return true;
    return false;
  }
  function applyAppUpdate() {
    if (refreshingForUpdate) return;
    refreshingForUpdate = true;
    try { if (window.Delux && window.Delux.saveDraft) window.Delux.saveDraft(); } catch (e) {}
    window.location.reload();
  }
  function showUpdateBar() {
    var bar = document.getElementById("updateBar");
    if (bar) bar.hidden = false;
  }
  window.addEventListener("load", function () {
    navigator.serviceWorker.register("sw.js").then(function (reg) {
      reg.update();
    }).catch(function () {});
  });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") checkForAppUpdate();
  });
  navigator.serviceWorker.addEventListener("controllerchange", function () {
    if (!hadController) {
      hadController = true;
      return;
    }
    try { if (window.Delux && window.Delux.saveDraft) window.Delux.saveDraft(); } catch (e) {}
    if (appUpdateBlocked()) showUpdateBar();
    else applyAppUpdate();
  });
  document.addEventListener("click", function (ev) {
    var btn = ev.target && ev.target.id === "updateRefreshBtn" ? ev.target : null;
    if (!btn) return;
    applyAppUpdate();
  });
}

(function () {
  "use strict";

  var DROP_FT = 11, MAX_DISC = 7, EXPIRE_DAYS = 60;
  var SAVED_KEY = "delux-gutter-estimates-v1";
  var DRAFT_KEY = "delux-gutter-draft-v1";
  var SETTINGS_KEY = "delux-gutter-settings-v1";
  var LEADS_KEY = "delux-gutter-leads-v1";
  var SEQ_KEY = "delux-gutter-seq-v1";
  var SAVED_TTL = EXPIRE_DAYS * 24 * 60 * 60 * 1000;

  var SETTINGS_DEFAULTS = { defaultDisc: 0, rate6: 7, rate7: 7, lastMode: "runs", hideCut: false, lastLang: "en", zelleTo: "", cardLink: "", aiUrl: "", aiCode: "", formulaOpen: false };
  var clamp = function (n, lo, hi) { return Math.min(hi, Math.max(lo, n)); };
  var settings = loadSettings();

  var DEFAULTS = {
    gutter: 0, corners: 0, drops: 0, stories: 1, disc: settings.defaultDisc,
    diff: false, small: false, screenOn: false, lanaiL: 12, lanaiW: 16,
    screenRate: 8, override: false, overrideAmt: 0, mode: settings.lastMode || "runs",
    size: 6, priceCustom: false, priceCustomAmt: 0
  };

  var state = Object.assign({}, DEFAULTS, { hideCut: !!settings.hideCut });
  var quoteLang = settings.lastLang === "es" ? "es" : "en";
  var quoteSign = null;
  var runs = [], editingRun = -1, runsBackup = null, runsTouched = false;
  var loadedId = null, estimateNo = nextEstimateNo(false);
  var undoSnap = null, undoTimer = null;
  var savedFilter = "all", leadFilter = "all", armedDelete = null, armedLeadDelete = null;
  var savedSearch = "", leadSearch = "";

  var $ = function (id) { return document.getElementById(id); };
  var round10 = function (n) { return Math.round(n / 10) * 10; };
  var cents = function (n) { return Math.round(n * 100) / 100; };
  var money = function (n) { return "$" + Math.round(n).toLocaleString("en-US"); };
  var money2 = function (n) {
    return "$" + cents(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };
  var moneySmart = function (n) {
    n = cents(n);
    return Math.abs(n - Math.round(n)) < 0.001 ? money(n) : money2(n);
  };
  var fmtFt = function (n) { return String(Math.round(n * 100) / 100); };
  var todayIso = function () {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  };
  var uid = function () { return Date.now() + "-" + Math.random().toString(36).slice(2, 8); };

  function rateNow() {
    return state.size === 7 ? Number(settings.rate7) || 7 : Number(settings.rate6) || 7;
  }
  function runsSum() {
    var s = 0;
    for (var i = 0; i < runs.length; i++) s += runs[i];
    return Math.round(s * 100) / 100;
  }
  function syncFromRuns() {
    state.gutter = Math.round(runsSum());
  }

  function calc() {
    var rate = rateNow();
    var effGutter = state.gutter + state.corners;
    var dropFtEach = DROP_FT * state.stories;
    var downFt = state.drops * dropFtEach;
    var totalFt = effGutter + downFt;
    var base = totalFt * rate;
    var calcRegular = round10(state.diff ? base * 1.10 : base);
    var regular = state.priceCustom ? cents(Number(state.priceCustomAmt) || 0) : calcRegular;
    var close = state.priceCustom
      ? cents(regular * (1 - state.disc / 100))
      : round10(regular * (1 - state.disc / 100));
    var sqft = state.lanaiL * state.lanaiW;
    var screenCalc = round10(sqft * state.screenRate);
    var tela = state.screenOn ? (state.override ? state.overrideAmt : screenCalc) : 0;
    var grand = close + tela;
    var deposit = cents(grand * 0.10);
    var cut = cents(grand * 0.10);
    var balance = cents(grand - deposit);
    return {
      totalFt: totalFt, effGutter: effGutter, downFt: downFt, dropFtEach: dropFtEach,
      base: round10(base), regular: regular, calcRegular: calcRegular, close: close, rate: rate,
      sqft: sqft, screenCalc: screenCalc, tela: tela,
      grand: grand, deposit: deposit, balance: balance, cut: cut,
      perFt: totalFt ? close / totalFt : 0
    };
  }

  function scriptText(c) {
    if (isEs()) {
      if (c.tela > 0) {
        if (state.disc > 0) {
          return "El total regular de toda la casa es " + money(c.regular) + " por las canaletas, más " +
            money(c.tela) + " por la tela del lanai. Si lo ponemos en el calendario esta semana, puedo dejar las canaletas en " +
            money(c.close) + " — canaletas y tela juntos " + money(c.grand) +
            ". Solo 10% de depósito, el resto cuando esté terminado. Puede pagar con tarjeta (sin cargo), Zelle o efectivo.";
        }
        return "Toda la casa queda en " + money(c.regular) + " por las canaletas, más " +
          money(c.tela) + " por la tela del lanai — " + money(c.grand) +
          " en total. Solo 10% de depósito, el resto cuando esté terminado. Puede pagar con tarjeta (sin cargo), Zelle o efectivo.";
      }
      if (state.disc > 0) {
        return "El total regular de toda la casa es " + money(c.regular) +
          ". Si lo ponemos en el calendario esta semana, se lo puedo dejar en " + money(c.close) +
          ". Solo 10% de depósito, el resto cuando esté terminado. Puede pagar con tarjeta (sin cargo), Zelle o efectivo.";
      }
      return "El total de toda la casa es " + money(c.grand) +
        ". Solo 10% de depósito, el resto cuando esté terminado. Puede pagar con tarjeta (sin cargo), Zelle o efectivo.";
    }
    if (c.tela > 0) {
      if (state.disc > 0) {
        return "Regular total for the whole house is " + money(c.regular) + " for the gutters, plus " +
          money(c.tela) + " for the lanai screen. If we get you on the schedule this week, I can bring the gutters to " +
          money(c.close) + " — gutters and lanai screen together " + money(c.grand) +
          ". Only 10% down, rest when it's done. Pay by card (no card fees), Zelle, or cash, whatever's easiest.";
      }
      return "The whole house is " + money(c.regular) + " for the gutters, plus " +
        money(c.tela) + " for the lanai screen — " + money(c.grand) +
        " together. Only 10% down, rest when it's done. Pay by card (no card fees), Zelle, or cash, whatever's easiest.";
    }
    if (state.disc > 0) {
      return "Regular total for the whole house is " + money(c.regular) +
        ". If we get you on the schedule this week, I can bring it to " + money(c.close) +
        ". Only 10% down, rest when it's done. Pay by card (no card fees), Zelle, or cash, whatever's easiest.";
    }
    return "The total for the whole house is " + money(c.grand) +
      ". Only 10% down, rest when it's done. Pay by card (no card fees), Zelle, or cash, whatever's easiest.";
  }

  /* --- storage --- */
  function readJson(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      if (!raw) return fallback;
      var v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function writeJson(key, value) {
    window.localStorage.setItem(key, JSON.stringify(value));
  }
  function cleanAiCode(value) {
    return String(value || "")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/[\s"'“”‘’`]/g, "");
  }
  function loadSettings() {
    var s = Object.assign({}, SETTINGS_DEFAULTS, readJson(SETTINGS_KEY, {}));
    s.defaultDisc = clamp(Number(s.defaultDisc) || 0, 0, MAX_DISC);
    if ([0, 3, 5, 7].indexOf(s.defaultDisc) < 0) s.defaultDisc = 0;
    s.rate6 = 7;
    s.rate7 = clamp(Number(s.rate7) || 7, 5, 15);
    s.lastMode = s.lastMode === "total" ? "total" : "runs";
    s.hideCut = !!s.hideCut;
    s.lastLang = s.lastLang === "es" ? "es" : "en";
    s.zelleTo = String(s.zelleTo || "");
    s.cardLink = String(s.cardLink || "");
    s.aiUrl = String(s.aiUrl || "");
    s.aiCode = cleanAiCode(s.aiCode);
    s.formulaOpen = !!s.formulaOpen;
    return s;
  }
  function saveSettings() {
    try { writeJson(SETTINGS_KEY, settings); } catch (e) {}
  }
  function nextEstimateNo(bump) {
    var n = parseInt(readJson(SEQ_KEY, 1), 10);
    if (!n || n < 1) n = 1;
    if (bump) {
      try { writeJson(SEQ_KEY, n + 1); } catch (e) {}
    }
    return n;
  }

  function migrateEstimate(e) {
    if (!e || typeof e !== "object") return null;
    e.state = e.state || {};
    if (e.state.size !== 7) e.state.size = 6;
    if (!e.estimateNo) e.estimateNo = 1;
    if (!e.updatedAt) e.updatedAt = e.savedAt || Date.now();
    if (e.followUp == null) e.followUp = "";
    if (e.status === "sold" && !e.soldAt) e.soldAt = e.updatedAt;
    if (e.deposit == null && e.grand != null) e.deposit = cents(e.grand * 0.10);
    if (e.lang !== "es") e.lang = e.lang === "en" ? "en" : (e.lang || "en");
    return e;
  }
  function isExpired(e) {
    if (!e || e.status === "sold" || e.status === "scheduled" || e.status === "completed") return false;
    if (e.schedule && e.schedule.date) return false;
    var t = e.savedAt || 0;
    return t && (Date.now() - t) >= SAVED_TTL;
  }
  function loadSaved() {
    var list = readJson(SAVED_KEY, []);
    if (!Array.isArray(list)) list = [];
    var kept = [];
    var changed = false;
    for (var i = 0; i < list.length; i++) {
      var e = migrateEstimate(list[i]);
      if (!e) { changed = true; continue; }
      if (isExpired(e)) { changed = true; continue; }
      kept.push(e);
    }
    if (changed) persistSaved(kept, true);
    return kept;
  }
  function persistSaved(list, silent) {
    try {
      writeJson(SAVED_KEY, list);
      if (!silent && typeof renderAlerts === "function") renderAlerts();
      return true;
    } catch (e) {
      if (!silent) savedMsg("Couldn't save on this phone — storage is full or blocked. Screenshot the sheet so you don't lose it.", true);
      return false;
    }
  }
  function loadLeads() {
    var list = readJson(LEADS_KEY, []);
    return Array.isArray(list) ? list : [];
  }
  function persistLeads(list) {
    try {
      writeJson(LEADS_KEY, list);
      if (typeof renderAlerts === "function") renderAlerts();
      return true;
    } catch (e) { leadMsg("Couldn't save leads — storage is full or blocked.", true); return false; }
  }

  function snapshotDraft() {
    return {
      state: {
        gutter: state.gutter, corners: state.corners, drops: state.drops, stories: state.stories,
        disc: state.disc, diff: state.diff, small: state.small, screenOn: state.screenOn,
        lanaiL: state.lanaiL, lanaiW: state.lanaiW, screenRate: state.screenRate,
        override: state.override, overrideAmt: state.overrideAmt, mode: state.mode, size: state.size,
        priceCustom: !!state.priceCustom, priceCustomAmt: Number(state.priceCustomAmt) || 0
      },
      hideCut: state.hideCut,
      runs: runs.slice(),
      runsBackup: runsBackup,
      runsTouched: runsTouched,
      loadedId: loadedId,
      estimateNo: estimateNo,
      lang: quoteLang,
      sign: quoteSign,
      cust: { name: cust.name, phone: cust.phone, addr: cust.addr, city: cust.city, color: cust.color, date: cust.date }
    };
  }
  function saveDraft() {
    try { writeJson(DRAFT_KEY, snapshotDraft()); } catch (e) {}
  }
  function applyDraft(d) {
    if (!d) return;
    state = Object.assign({}, DEFAULTS, d.state || {}, { hideCut: !!d.hideCut });
    if (state.size !== 7) state.size = 6;
    runs = Array.isArray(d.runs) ? d.runs.slice() : [];
    runsBackup = d.runsBackup || null;
    runsTouched = !!d.runsTouched;
    loadedId = d.loadedId || null;
    estimateNo = d.estimateNo || estimateNo;
    quoteLang = d.lang === "es" ? "es" : "en";
    quoteSign = d.sign || null;
    if (d.cust) {
      cust.name = d.cust.name || "";
      cust.phone = d.cust.phone || "";
      cust.addr = d.cust.addr || "";
      cust.city = d.cust.city || "";
      cust.color = d.cust.color || "White";
      cust.date = d.cust.date || cust.date;
    }
  }
  function restoreDraft() {
    var d = readJson(DRAFT_KEY, null);
    if (d && d.state) applyDraft(d);
  }
  function quoteHasWork() {
    if (cust.name.trim() || String(cust.phone).replace(/\D/g, "") || cust.addr.trim()) return true;
    if (runs.length) return true;
    if (state.mode === "runs") return state.gutter > 0 || state.corners > 0 || state.drops > 0;
    return state.gutter !== 200 || state.corners !== 4 || state.drops !== 5 || state.screenOn || state.diff;
  }

  /* --- customer --- */
  var cust = { name: "", phone: "", addr: "", city: "", color: "White", date: "" };
  function initDate() {
    cust.date = todayIso();
    $("custDate").value = cust.date;
  }

  function formatPhone(raw, display) {
    var d = String(raw == null ? "" : raw).replace(/\D/g, "");
    var country = d.charAt(0) === "1";
    if (country) d = d.slice(1);
    d = d.slice(0, 10);
    if (!d) return country && !display ? "+1" : "";
    var out;
    if (d.length <= 3) out = "(" + d + (display && d.length === 3 ? ")" : "");
    else if (d.length <= 6) out = "(" + d.slice(0, 3) + ") " + d.slice(3);
    else out = "(" + d.slice(0, 3) + ") " + d.slice(3, 6) + "-" + d.slice(6);
    return country ? "+1 " + out : out;
  }
  function telHref(phone) {
    var digits = String(phone || "").replace(/\D/g, "");
    if (digits.length === 11 && digits.charAt(0) === "1") digits = digits.slice(1);
    if (digits.length !== 10) return "";
    return "tel:+1" + digits;
  }
  function smsHref(phone, msg) {
    var digits = String(phone || "").replace(/\D/g, "");
    if (digits.length === 11 && digits.charAt(0) === "1") digits = digits.slice(1);
    if (digits.length !== 10) return "";
    return "sms:+1" + digits + "?&body=" + encodeURIComponent(msg);
  }

  function fmtDate(iso) {
    if (!iso) return "";
    var parts = iso.split("-");
    if (parts.length !== 3) return iso;
    var d = new Date(+parts[0], +parts[1] - 1, +parts[2]);
    return d.toLocaleDateString(quoteLang === "es" ? "es-US" : "en-US", { month: "long", day: "numeric", year: "numeric" });
  }
  function isEs() { return quoteLang === "es"; }
  function colorLabel(c) {
    var raw = String(c || "").trim() || "White";
    if (!isEs()) return raw;
    var map = { white: "Blanco", bronze: "Bronce", black: "Negro", almond: "Almendra", grey: "Gris", gray: "Gris" };
    return map[raw.toLowerCase()] || raw;
  }
  function daysLeft(e) {
    return Math.max(0, Math.ceil(((e.savedAt || Date.now()) + SAVED_TTL - Date.now()) / 86400000));
  }
  function dueKind(iso) {
    if (!iso) return "";
    var t = todayIso();
    if (iso < t) return "overdue";
    if (iso === t) return "today";
    return "";
  }
  function statusLabel(st) {
    return st === "sold" ? "Sold" : st === "scheduled" ? "Scheduled" : st === "completed" ? "Completed"
      : st === "not" ? "Not interested" : st === "later" ? "Callback later" : "Open";
  }
  function leadStatusLabel(st) {
    return ({
      new: "New", noanswer: "No answer", voicemail: "Left voicemail", callback: "Callback",
      not: "Not interested", appointment: "Appointment set", quoted: "Quoted",
      scheduled: "Scheduled", texted: "Texted", optedout: "Opted out",
      questions: "Has questions", ready: "Ready"
    })[st] || "New";
  }

  function callbackText(d) {
    var es = (d.lang || quoteLang) === "es";
    var first = String(d.name || "").trim().split(/\s+/)[0];
    var where = [String(d.addr || "").trim(), String(d.city || "").trim()].filter(Boolean).join(", ");
    var size = d.size === 7 ? "7" : "6";
    var dropWord = es ? (d.drops === 1 ? "bajante" : "bajantes") : (d.drops === 1 ? "downspout" : "downspouts");
    var color = es ? colorLabelFor(d.color, true) : (String(d.color || "").trim() || "White");
    var lines = es ? [
      "Hola " + (first || "") + ", soy Fernando — trabajo con Delux Seamless Gutters.",
      "",
      "Le escribo por su estimado" + (where ? " para " + where : "") + ":",
      "• Canaletas seamless de " + size + " pulgadas — " + fmtFt(d.gutter) + " pies lineales",
      "• " + d.drops + " " + dropWord + " (3x4)" + (d.stories === 2 ? ", dos pisos" : ""),
      "• Color: " + color
    ] : [
      "Hi " + (first || "there") + ", this is Fernando — I work with Delux Seamless Gutters.",
      "",
      "Following up on your estimate" + (where ? " for " + where : "") + ":",
      "• " + size + "-inch seamless gutters — " + fmtFt(d.gutter) + " linear feet",
      "• " + d.drops + " " + dropWord + " (3x4)" + (d.stories === 2 ? ", two-story" : ""),
      "• Color: " + color
    ];
    if (d.tela > 0) {
      lines.push(es
        ? ("• Tela de lanai" + (!d.override && d.lanaiL && d.lanaiW ? " — " + d.lanaiL + "×" + d.lanaiW + " ft" : "") + ": " + money(d.tela))
        : ("• Lanai screen" + (!d.override && d.lanaiL && d.lanaiW ? " — " + d.lanaiL + "×" + d.lanaiW + " ft" : "") + ": " + money(d.tela)));
    }
    lines.push(es ? "• Instalación y mano de obra incluidas" : "• Installation & labor included", "");
    if (d.disc > 0 && d.regular > d.grand - d.tela) {
      lines.push(es
        ? ("Total: " + money(d.grand) + " (con descuento, antes " + money(d.regular + d.tela) + ")")
        : ("Total: " + money(d.grand) + " (discounted from " + money(d.regular + d.tela) + ")"));
    } else {
      lines.push("Total: " + money(d.grand));
    }
    var dep = d.deposit != null ? cents(d.deposit) : cents(d.grand * 0.10);
    var bal = cents(d.grand - dep);
    if (es) {
      lines.push(
        "Depósito del 10% para agendar: " + moneySmart(dep),
        "Saldo al terminar: " + moneySmart(bal),
        "Aceptamos todas las tarjetas de crédito principales (sin cargo), Zelle o efectivo, lo que le sea más fácil.",
        "Garantía de 10 años en mano de obra / 20 años en material.",
        "",
        "¿Lo ponemos en el calendario esta semana? Responda aquí o llámeme cuando pueda."
      );
    } else {
      lines.push(
        "10% deposit to schedule: " + moneySmart(dep),
        "Balance when finished: " + moneySmart(bal),
        "We accept all major credit cards (no card fees), Zelle, or cash, whatever's easiest for you.",
        "10-year labor warranty / 20-year material warranty.",
        "",
        "Want me to get you on the schedule this week? Just reply here or call me anytime."
      );
    }
    return lines.join("\n");
  }
  function colorLabelFor(c, es) {
    var raw = String(c || "").trim() || "White";
    if (!es) return raw;
    var map = { white: "Blanco", bronze: "Bronce", black: "Negro", almond: "Almendra", grey: "Gris", gray: "Gris" };
    return map[raw.toLowerCase()] || raw;
  }
  function currentTextData(c) {
    return {
      name: cust.name, addr: cust.addr, city: cust.city, color: cust.color,
      gutter: state.gutter, drops: state.drops, stories: state.stories,
      disc: state.disc, tela: c.tela, override: state.override,
      lanaiL: state.lanaiL, lanaiW: state.lanaiW, size: state.size,
      regular: c.regular, grand: c.grand, deposit: c.deposit, lang: quoteLang
    };
  }

  function escHtml(t) {
    var d = document.createElement("div");
    d.textContent = t == null ? "" : String(t);
    return d.innerHTML;
  }
  function savedMsg(msg, isErr) {
    ["saveStatus", "savedStatus"].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.textContent = msg || "";
      el.classList.toggle("err", !!isErr);
    });
  }
  function leadMsg(msg, isErr) {
    var el = $("leadStatus");
    el.textContent = msg || "";
    el.classList.toggle("err", !!isErr);
  }
  function backupMsg(msg, isErr) {
    var el = $("backupStatus");
    el.textContent = msg || "";
    el.classList.toggle("err", !!isErr);
  }
  function setDlStatus(msg) { $("dlStatus").textContent = msg || ""; }

  function copyPlainText(text, done) {
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) {}
      document.body.removeChild(ta); done(ok);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, fallback);
    } else fallback();
  }

  /* --- chips / table --- */
  [150, 180, 200, 220, 250, 280, 300].forEach(function (v) {
    var b = document.createElement("button"); b.type = "button"; b.textContent = v + " ft"; b.dataset.v = v;
    b.addEventListener("click", function () { state.gutter = v; render(); });
    $("gChips").appendChild(b);
  });
  [4, 5, 6, 7, 8].forEach(function (v) {
    var b = document.createElement("button"); b.type = "button"; b.textContent = v + " drops"; b.dataset.v = v;
    b.addEventListener("click", function () { state.drops = v; render(); });
    $("dChips").appendChild(b);
  });
  [4, 6, 8, 10].forEach(function (v) {
    var b = document.createElement("button"); b.type = "button"; b.textContent = v + " corners"; b.dataset.v = v;
    b.addEventListener("click", function () { state.corners = v; render(); });
    $("cChips").appendChild(b);
  });
  [0, 500, 810, 920, 1200, 1680].forEach(function (v) {
    var b = document.createElement("button"); b.type = "button";
    b.textContent = v === 0 ? "No screen" : money(v); b.dataset.v = v;
    b.addEventListener("click", function () {
      if (v === 0) { state.screenOn = false; state.override = false; }
      else { state.screenOn = true; state.override = true; state.overrideAmt = v; }
      render();
    });
    $("tChips").appendChild(b);
  });
  [[10, 12], [10, 16], [12, 16], [12, 20], [14, 20], [16, 24]].forEach(function (s) {
    var b = document.createElement("button"); b.type = "button";
    b.dataset.l = s[0]; b.dataset.w = s[1];
    b.addEventListener("click", function () {
      state.lanaiL = s[0]; state.lanaiW = s[1];
      state.screenOn = true; state.override = false;
      render();
    });
    $("sizeChips").appendChild(b);
  });
  var discOpts = [{ v: 0, t: "regular" }, { v: 3, t: "soft close" }, { v: 5, t: "schedule it" }, { v: 7, t: "max — owner line" }];
  function fillDiscSeg(el, current, onPick) {
    el.innerHTML = "";
    discOpts.forEach(function (o) {
      var b = document.createElement("button"); b.type = "button"; b.dataset.v = o.v;
      b.innerHTML = o.v + "%<small>" + o.t + "</small>";
      b.setAttribute("aria-label", o.v + " percent closing discount");
      if (o.v === current) { b.classList.add("on"); b.setAttribute("aria-pressed", "true"); }
      b.addEventListener("click", function () { onPick(o.v); });
      el.appendChild(b);
    });
  }
  fillDiscSeg($("discSeg"), state.disc, function (v) { state.disc = clamp(v, 0, MAX_DISC); render(); });
  function refreshDefaultDisc() {
    fillDiscSeg($("defaultDiscSeg"), settings.defaultDisc, function (v) {
      settings.defaultDisc = clamp(v, 0, MAX_DISC);
      saveSettings();
      refreshDefaultDisc();
    });
  }
  refreshDefaultDisc();

  var tblCells = [];
  function buildTable() {
    var rate = rateNow();
    var tbl = $("tbl"), html = "<thead><tr><th>Gutter</th>";
    for (var d = 3; d <= 8; d++) html += "<th>" + d + " drops</th>";
    html += "</tr></thead><tbody>";
    for (var g = 120; g <= 360; g += 20) {
      html += "<tr><th>" + g + " ft</th>";
      for (var dd = 3; dd <= 8; dd++) {
        var amt = round10((g + 4 + dd * DROP_FT) * rate);
        html += '<td><button type="button" data-g="' + g + '" data-d="' + dd + '" aria-label="' + g +
          " gutter feet, 4 corners, " + dd + " drops, one-story regular total " + money(amt) + '">' + money(amt) + "</button></td>";
      }
      html += "</tr>";
    }
    tbl.innerHTML = html + "</tbody>";
    tblCells = tbl.querySelectorAll("td button");
    tblCells.forEach(function (b) {
      b.addEventListener("click", function () {
        state.mode = "total"; runs = []; editingRun = -1; runsBackup = null;
        $("runInput").value = "";
        state.gutter = +b.dataset.g; state.drops = +b.dataset.d;
        state.corners = 4; state.stories = 1; render();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
    $("tableHint").textContent = "Regular totals at $" + rate + "/combined ft, one-story (11 ft per drop, incl. 4 corners internal extra material), before discount. Tap any price to load it.";
  }
  buildTable();

  function bindHold(id, fn) {
    var btn = $(id), timer = null, delay = null;
    function stop() { if (timer) clearInterval(timer); if (delay) clearTimeout(delay); timer = delay = null; }
    btn.addEventListener("pointerdown", function (e) {
      e.preventDefault(); fn(); stop();
      delay = setTimeout(function () { timer = setInterval(fn, 80); }, 420);
    });
    ["pointerup", "pointerleave", "pointercancel"].forEach(function (ev) { btn.addEventListener(ev, stop); });
    btn.addEventListener("contextmenu", function (e) { e.preventDefault(); });
    btn.addEventListener("click", function (e) { if (e.detail === 0) fn(); });
  }
  function bindStepper(inputId, minusId, plusId, key, step, lo, hi) {
    bindHold(minusId, function () { state[key] = clamp(state[key] - step, lo, hi); render(); });
    bindHold(plusId, function () { state[key] = clamp(state[key] + step, lo, hi); render(); });
    $(inputId).addEventListener("input", function (e) {
      var v = parseFloat(e.target.value);
      state[key] = isNaN(v) ? 0 : clamp(v, lo, hi);
      render(true);
    });
    $(inputId).addEventListener("blur", function () { render(); });
  }
  bindStepper("gutter", "gMinus", "gPlus", "gutter", 10, 0, 999);
  function setCorners(v) { state.corners = clamp(Math.round(v), 0, 20); }
  bindHold("cMinus", function () { setCorners(state.corners - 1); render(); });
  bindHold("cPlus", function () { setCorners(state.corners + 1); render(); });
  $("corners").addEventListener("input", function (e) {
    var v = parseFloat(e.target.value);
    setCorners(isNaN(v) ? 0 : v);
    render(true);
  });
  $("corners").addEventListener("blur", function () { render(); });
  function setDrops(v) { state.drops = clamp(Math.round(v), 0, 20); }
  bindHold("dMinus", function () { setDrops(state.drops - 1); render(); });
  bindHold("dPlus", function () { setDrops(state.drops + 1); render(); });
  $("drops").addEventListener("input", function (e) {
    var v = parseFloat(e.target.value);
    setDrops(isNaN(v) ? 0 : v);
    render(true);
  });
  $("drops").addEventListener("blur", function () { render(); });

  function setMode(m) {
    if (state.mode === m) return;
    if (m === "runs") {
      if (!runs.length) {
        runsBackup = { gutter: state.gutter, corners: state.corners, drops: state.drops };
        runsTouched = false;
        state.gutter = 0; state.corners = 0; state.drops = 0;
      }
      state.mode = "runs";
      settings.lastMode = "runs"; saveSettings();
      render();
      $("runInput").focus();
    } else {
      if (!runs.length && runsBackup) {
        state.gutter = runsBackup.gutter;
        state.corners = runsBackup.corners;
        state.drops = runsBackup.drops;
      } else if (runs.length) {
        syncFromRuns();
      }
      runsBackup = null;
      state.mode = "total"; editingRun = -1;
      settings.lastMode = "total"; saveSettings();
      render();
    }
  }
  document.querySelectorAll("#modeSeg button").forEach(function (b) {
    b.addEventListener("click", function () { setMode(b.dataset.mode); });
  });
  document.querySelectorAll("#sizeSeg button").forEach(function (b) {
    b.addEventListener("click", function () {
      state.size = +b.dataset.size === 7 ? 7 : 6;
      buildTable();
      render();
    });
  });
  function runStatus(msg) { $("runStatus").textContent = msg || ""; }
  function addRun() {
    var v = parseFloat($("runInput").value);
    if (isNaN(v) || v <= 0) {
      runStatus("Type the feet for this wall first.");
      $("runInput").focus();
      return;
    }
    if (v > 300) {
      runStatus("That wall is over 300 ft — check the roller and type it again.");
      $("runInput").focus();
      return;
    }
    v = Math.round(v * 100) / 100;
    if (editingRun >= 0 && editingRun < runs.length) runs[editingRun] = v;
    else runs.push(v);
    editingRun = -1; runsTouched = true;
    $("runInput").value = ""; runStatus("");
    render();
    $("runInput").focus();
  }
  $("addRunBtn").addEventListener("click", addRun);
  $("runInput").addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); addRun(); }
  });
  $("runInput").addEventListener("input", function () { runStatus(""); });
  $("cornerHereBtn").addEventListener("click", function () {
    state.corners = clamp(state.corners + 1, 0, 20);
    runsTouched = true;
    render();
    $("runInput").focus();
  });
  $("dropHereBtn").addEventListener("click", function () {
    state.drops = clamp(state.drops + 1, 0, 20);
    runsTouched = true;
    render();
    $("runInput").focus();
  });
  $("runsList").addEventListener("click", function (e) {
    var btn = e.target.closest ? e.target.closest("button[data-act]") : null;
    if (!btn) return;
    var i = +btn.dataset.i;
    if (btn.dataset.act === "del") {
      runs.splice(i, 1);
      if (editingRun === i) { editingRun = -1; $("runInput").value = ""; }
      else if (editingRun > i) editingRun--;
      runsTouched = true; runStatus("");
      render();
    } else {
      editingRun = i;
      $("runInput").value = runs[i];
      runStatus("Fixing run " + (i + 1) + " — tap Save run.");
      render();
      $("runInput").focus();
      $("runInput").select();
    }
  });
  $("undoRunBtn").addEventListener("click", function () {
    if (!runs.length) return;
    runs.pop();
    if (editingRun >= runs.length) { editingRun = -1; $("runInput").value = ""; }
    runsTouched = true; runStatus("");
    render();
    $("runInput").focus();
  });
  $("clearRunsBtn").addEventListener("click", function () {
    runs = []; editingRun = -1; runsTouched = true;
    $("runInput").value = ""; runStatus("");
    render();
    $("runInput").focus();
  });
  document.querySelectorAll("#storySeg button").forEach(function (b) {
    b.addEventListener("click", function () { state.stories = +b.dataset.v; render(); });
  });

  function bindLanai(inputId, minusId, plusId, key, step, lo, hi) {
    function set(v, typing) {
      state[key] = clamp(v, typing ? 0 : lo, hi);
      state.screenOn = true; state.override = false;
    }
    bindHold(minusId, function () { set(state[key] - step); render(); });
    bindHold(plusId, function () { set(state[key] + step); render(); });
    $(inputId).addEventListener("input", function (e) {
      var v = parseFloat(e.target.value);
      set(isNaN(v) ? 0 : v, true);
      render(true);
    });
    $(inputId).addEventListener("blur", function () {
      state[key] = clamp(state[key], lo, hi);
      render();
    });
  }
  bindLanai("lanaiL", "lMinus", "lPlus", "lanaiL", 1, 0, 60);
  bindLanai("lanaiW", "wMinus", "wPlus", "lanaiW", 1, 0, 60);
  bindLanai("screenRate", "rMinus", "rPlus", "screenRate", 0.5, 6, 15);

  function setOverride(v) {
    state.overrideAmt = clamp(Math.round(v), 0, 99999);
    state.override = true;
    state.screenOn = state.overrideAmt > 0;
  }
  bindHold("tMinus", function () { setOverride(calc().tela - 10); render(); });
  bindHold("tPlus", function () { setOverride(calc().tela + 10); render(); });
  $("tela").addEventListener("input", function (e) {
    var v = parseFloat(e.target.value);
    setOverride(isNaN(v) ? 0 : v);
    render(true);
  });
  $("tela").addEventListener("blur", function () { render(); });

  function bindToggle(id, key, after) {
    $(id).addEventListener("click", function () {
      state[key] = !state[key];
      $(id).setAttribute("aria-checked", String(state[key]));
      if (after) after();
      render();
    });
  }
  bindToggle("screenToggle", "screenOn");
  bindToggle("diffToggle", "diff");
  bindToggle("smallToggle", "small", function () {
    $("smallWarn").classList.toggle("show", state.small);
  });

  $("hideCut").addEventListener("click", function () {
    state.hideCut = !state.hideCut;
    settings.hideCut = state.hideCut;
    saveSettings();
    applyHideCut();
    renderStats();
    saveDraft();
  });
  function applyHideCut() {
    $("cutBox").style.visibility = state.hideCut ? "hidden" : "visible";
    $("hideCut").textContent = state.hideCut ? "Show my cut" : "Hide my cut (customer looking)";
    $("hideCut").setAttribute("aria-pressed", String(state.hideCut));
  }

  function fillCustFields() {
    $("custName").value = cust.name;
    $("custPhone").value = formatPhone(cust.phone, true);
    cust.phone = $("custPhone").value;
    $("custAddr").value = cust.addr;
    $("custCity").value = cust.city;
    var place = String(cust.city || "").match(/^(.*?),\s*([A-Za-z]{2})\s+(\d{5})$/);
    if ($("custCityName")) $("custCityName").value = place ? place[1] : (cust.city || "");
    if ($("custState")) $("custState").value = place ? place[2].toUpperCase() : "FL";
    if ($("custZip")) $("custZip").value = place ? place[3] : "";
    $("custColor").value = cust.color;
    $("custDate").value = cust.date;
    syncColorChips();
  }

  function blankQuote() {
    var keepMode = settings.lastMode || "runs";
    state = Object.assign({}, DEFAULTS, {
      hideCut: state.hideCut,
      mode: keepMode,
      disc: settings.defaultDisc,
      size: 6
    });
    if (keepMode === "total") {
      state.gutter = 200; state.corners = 4; state.drops = 5;
    } else {
      state.gutter = 0; state.corners = 0; state.drops = 0;
    }
    runs = []; editingRun = -1; runsBackup = null; runsTouched = false;
    loadedId = null;
    estimateNo = nextEstimateNo(false);
    $("runInput").value = ""; runStatus("");
    cust.name = ""; cust.phone = ""; cust.addr = ""; cust.city = ""; cust.lat = null; cust.lng = null; cust.color = "White";
    cust.date = todayIso();
    quoteLang = settings.lastLang === "es" ? "es" : "en";
    quoteSign = null;
    fillCustFields();
    setDlStatus("");
    if (window.deluxAfterBlank) window.deluxAfterBlank();
  }

  function showUndo() {
    $("undoBar").hidden = false;
    if (undoTimer) clearTimeout(undoTimer);
    undoTimer = setTimeout(function () { $("undoBar").hidden = true; undoSnap = null; }, 8000);
  }
  function requestNewCustomer() {
    if (!quoteHasWork()) {
      blankQuote(); render(); window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    $("confirmModal").hidden = false;
  }
  $("confirmNo").addEventListener("click", function () { $("confirmModal").hidden = true; });
  $("confirmYes").addEventListener("click", function () {
    $("confirmModal").hidden = true;
    undoSnap = snapshotDraft();
    blankQuote();
    render();
    showUndo();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  $("undoBtn").addEventListener("click", function () {
    if (!undoSnap) return;
    applyDraft(undoSnap);
    undoSnap = null;
    $("undoBar").hidden = true;
    fillCustFields();
    render();
  });
  $("newCustBtn").addEventListener("click", requestNewCustomer);

  function jumpCustomer() {
    $("sheetCard").scrollIntoView({ behavior: "smooth", block: "start" });
    setTimeout(function () { $("custName").focus({ preventScroll: true }); }, 450);
  }
  function bindOverflow(btnId, menuId) {
    var btn = $(btnId), menu = $(menuId);
    if (!btn || !menu) return;
    btn.addEventListener("click", function () {
      menu.hidden = !menu.hidden;
      btn.setAttribute("aria-expanded", String(!menu.hidden));
    });
  }
  bindOverflow("sheetMoreBtn", "sheetMore");
  bindOverflow("scheduleMoreBtn", "scheduleMore");
  $("barSheetBtn").addEventListener("click", function () {
    $("sheetCard").scrollIntoView({ behavior: "smooth", block: "start" });
    if (!cust.name.trim()) setTimeout(function () { $("custName").focus({ preventScroll: true }); }, 450);
  });
  $("moreBtn").addEventListener("click", function () {
    var open = $("moreSection").hidden;
    $("moreSection").hidden = !open;
    $("moreBtn").setAttribute("aria-expanded", String(open));
    $("moreBtn").innerHTML = open ? "Less ▴" : "More — what to say, quick table, reminders ▾";
  });
  $("copyBtn").addEventListener("click", function () {
    var text = scriptText(calc()), btn = $("copyBtn");
    copyPlainText(text, function (ok) {
      btn.textContent = ok ? "Copied — go say it" : "Copy didn't work — long-press the text";
      setTimeout(function () { btn.textContent = "Copy the line"; }, 2200);
    });
  });

  initDate();
  function syncCityLine() {
    var city = $("custCityName") ? $("custCityName").value.trim() : "";
    var state = $("custState") ? ($("custState").value.trim().toUpperCase() || "FL") : "FL";
    var zip = $("custZip") ? $("custZip").value.replace(/\D/g, "").slice(0, 5) : "";
    var line = city && zip ? city + ", " + state + " " + zip : [city, state, zip].filter(Boolean).join(" ");
    if ($("custCity")) $("custCity").value = line;
    cust.city = line;
    renderSheet(calc());
    saveDraft();
  }
  ["custCityName", "custState", "custZip"].forEach(function (id) {
    if ($(id)) $(id).addEventListener("input", syncCityLine);
  });
  ["White", "Bronze", "Black", "Almond", "Grey"].forEach(function (col) {
    var b = document.createElement("button"); b.type = "button"; b.textContent = col; b.dataset.v = col;
    b.addEventListener("click", function () { cust.color = col; $("custColor").value = col; render(); });
    $("colorChips").appendChild(b);
  });
  [["custName", "name"], ["custAddr", "addr"], ["custCity", "city"],
   ["custColor", "color"], ["custDate", "date"]].forEach(function (pair) {
    $(pair[0]).addEventListener("input", function (e) {
      cust[pair[1]] = e.target.value;
      if (pair[1] === "addr" || pair[1] === "city") {
        var pick = window.DeluxAddress && window.DeluxAddress.pick(pair[0] === "custAddr" ? "custAddr" : "");
        if (pair[0] === "custAddr" && pick) { cust.lat = pick.lat; cust.lng = pick.lng; }
        else if (pair[0] === "custAddr") { cust.lat = null; cust.lng = null; }
      }
      renderSheet(calc()); syncColorChips(); saveDraft();
    });
  });
  $("custPhone").addEventListener("input", function (e) {
    var el = e.target, start = el.selectionStart;
    var digitsBefore = start == null ? null : el.value.slice(0, start).replace(/\D/g, "").length;
    var formatted = formatPhone(el.value);
    el.value = formatted;
    cust.phone = formatted;
    if (digitsBefore != null) {
      var pos = 0, seen = 0;
      while (pos < formatted.length && seen < digitsBefore) {
        if (/\d/.test(formatted.charAt(pos))) seen++;
        pos++;
      }
      try { el.setSelectionRange(pos, pos); } catch (err) {}
    }
    renderSheet(calc());
    saveDraft();
  });
  $("custPhone").addEventListener("blur", function (e) {
    e.target.value = formatPhone(e.target.value, true);
    cust.phone = e.target.value;
    renderSheet(calc());
    saveDraft();
  });
  $("leadPhone").addEventListener("input", function (e) {
    e.target.value = formatPhone(e.target.value);
  });
  function syncColorChips() {
    document.querySelectorAll("#colorChips button").forEach(function (b) {
      b.classList.toggle("on", b.dataset.v.toLowerCase() === String(cust.color).trim().toLowerCase());
    });
  }

  function applySheetLang() {
    var es = isEs();
    $("shBanner").textContent = es ? "PRESUPUESTO" : "ESTIMATE";
    $("shSub1").textContent = es ? "SERVICIO PROFESIONAL DE CANALETAS" : "PROFESSIONAL GUTTER SERVICE";
    $("shDateLab").textContent = es ? "FECHA:" : "ESTIMATE DATE:";
    $("shTypeLab").textContent = es ? "TIPO DE PROYECTO:" : "PROJECT TYPE:";
    $("shNameLab").textContent = es ? "CLIENTE:" : "CUSTOMER:";
    $("shPhoneLab").textContent = es ? "TELÉFONO:" : "PHONE:";
    $("shAddrLab").textContent = es ? "DIRECCIÓN:" : "ADDRESS:";
    $("shRegCap").textContent = es ? "PRECIO REGULAR:" : "REGULAR PRICE:";
    $("shDiscCap").textContent = es ? "CON DESCUENTO:" : "DISCOUNTED PRICE:";
    $("shTotalCap").textContent = es ? "PRECIO TOTAL:" : "TOTAL PRICE:";
    $("shPayBar").textContent = es ? "CONDICIONES DE PAGO" : "PAYMENT TERMS";
    $("shDepLab").textContent = es ? "Depósito (10%):" : "Deposit (10%):";
    $("shBalLab").textContent = es ? "Saldo (90%):" : "Balance (90%):";
    $("shDepTail").textContent = es ? "para agendar cada proyecto." : "to schedule each project.";
    $("shBalTail").textContent = es ? "al terminar cada instalación." : "after completion of each installation.";
    $("shAcceptLab").textContent = es ? "ACEPTAMOS" : "WE ACCEPT";
    $("shNoFeeText").textContent = es ? "Sin recargo por tarjeta" : "No credit card surcharge";
    $("shWarr1Big").textContent = es ? "10 AÑOS" : "10 YEARS";
    $("shWarr1Small").textContent = es ? "GARANTÍA DE MANO DE OBRA" : "LABOR WARRANTY";
    $("shWarr2Big").textContent = es ? "20 AÑOS" : "20 YEARS";
    $("shWarr2Small").textContent = es ? "GARANTÍA DE MATERIAL" : "MATERIAL WARRANTY";
    $("shWarr2Small2").textContent = es ? "DEL SUPLIDOR" : "THROUGH SUPPLY";
    $("shSignHead").textContent = es ? "APROBACIÓN DEL CLIENTE" : "CUSTOMER APPROVAL";
    $("shSignNameLab").textContent = es ? "NOMBRE:" : "PRINTED NAME:";
    $("shSignDateLab").textContent = es ? "FECHA:" : "DATE:";
    document.querySelectorAll("#langToggle button").forEach(function (b) {
      var on = b.dataset.lang === quoteLang;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });
  }
  function renderSheet(c) {
    applySheetLang();
    $("shDate").textContent = fmtDate(cust.date);
    var hasTela = c.tela > 0;
    $("shProject").textContent = isEs()
      ? (hasTela ? "Canaletas + tela de lanai" : "Instalación de canaletas")
      : (hasTela ? "Gutters + Lanai Screen" : "Gutters Installation");
    $("shProjectHead").textContent = isEs()
      ? (hasTela ? "INSTALACIÓN DE CANALETAS Y TELA" : "INSTALACIÓN COMPLETA DE CANALETAS")
      : (hasTela ? "COMPLETE GUTTER & SCREEN INSTALLATION" : "COMPLETE GUTTER INSTALLATION");
    $("shProjectHead").classList.toggle("long", hasTela || isEs());
    $("shEstNo").textContent = (isEs() ? "PRESUPUESTO #" : "ESTIMATE #") + (estimateNo || 1);
    $("shName").textContent = cust.name.trim() || "\u00a0";
    $("shPhone").textContent = formatPhone(cust.phone, true) || "\u00a0";
    var addr = [cust.addr.trim(), cust.city.trim()].filter(Boolean).join("\n");
    $("shAddr").style.whiteSpace = "pre-line";
    $("shAddr").textContent = addr || "\u00a0";
    var sizeMark = state.size === 7 ? "7\u2033" : "6\u2033";
    var dropWord = isEs()
      ? (state.drops === 1 ? "Bajante" : "Bajantes")
      : (state.drops === 1 ? "Downspout" : "Downspouts");
    var bullets = isEs() ? [
      "Canaletas de metal seamless de " + sizeMark,
      fmtFt(state.gutter) + " pies lineales",
      state.drops + " " + dropWord + " (3x4)" + (state.stories === 2 ? ",\u00a0dos pisos" : ""),
      "Color: " + colorLabel(cust.color)
    ] : [
      sizeMark + " Seamless Metal Gutters",
      fmtFt(state.gutter) + " Linear Feet",
      state.drops + " " + dropWord + " (3x4)" + (state.stories === 2 ? ",\u00a0two\u2011story" : ""),
      "Color: " + (cust.color.trim() || "White")
    ];
    if (hasTela) {
      bullets.push(state.override
        ? ((isEs() ? "Tela de lanai —\u00a0" : "Lanai Screen (tela) —\u00a0") + money(c.tela))
        : ((isEs() ? "Tela de lanai: " : "Lanai Screen: ") + state.lanaiL + "×" + state.lanaiW + "\u00a0ft"));
    }
    bullets.push(isEs() ? "Instalación y mano de obra incluidas" : "Installation & Labor Included");
    $("shBullets").innerHTML = bullets.map(function (t) {
      var d = document.createElement("div"); d.textContent = t; return '<li><span class="bt">' + d.innerHTML + "</span></li>";
    }).join("");
    var regTotal = c.regular + c.tela;
    var hasDisc = state.disc > 0;
    $("shRegBox").hidden = !hasDisc;
    $("shDiscBox").hidden = !hasDisc;
    $("shTotalBox").hidden = hasDisc;
    $("shRegular").textContent = money2(regTotal);
    $("shStrike").style.display = hasDisc ? "block" : "none";
    $("shDisc").textContent = money2(c.grand);
    $("shTotal").textContent = money2(c.grand);
    $("shDeposit").textContent = money2(c.deposit);
    $("shBalance").textContent = money2(c.balance);
    if (quoteSign && quoteSign.png) {
      $("shSign").hidden = false;
      $("shSignName").textContent = quoteSign.name || cust.name || "";
      $("shSignDate").textContent = fmtDate(quoteSign.date || cust.date);
      $("shSignImg").src = quoteSign.png;
    } else {
      $("shSign").hidden = true;
      $("shSignImg").removeAttribute("src");
    }
    var href = smsHref(cust.phone, callbackText(currentTextData(c)));
    $("textCustomer").href = href || "#";
    $("saveAsNewBtn").hidden = !loadedId;
    if ($("saveAsNewFromMoreBtn")) $("saveAsNewFromMoreBtn").hidden = !loadedId;
    $("saveEstimateBtn").textContent = loadedId ? "Update saved estimate" : "Save estimate for callback";
    fitSheet(hasTela);
  }

  function textWidth(el) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    var left = Infinity, right = -Infinity, node;
    while ((node = walker.nextNode())) {
      if (!node.nodeValue.trim()) continue;
      var range = document.createRange();
      range.selectNodeContents(node);
      var rects = range.getClientRects();
      for (var i = 0; i < rects.length; i++) {
        if (rects[i].width > 0) {
          left = Math.min(left, rects[i].left);
          right = Math.max(right, rects[i].right);
        }
      }
    }
    return right >= left ? right - left : 0;
  }
  function fitText(el, max, min, availPx) {
    if (!el) return;
    var s = max;
    el.style.fontSize = s + "cqw";
    var avail = (availPx != null ? availPx : el.clientWidth) - 1;
    var w = textWidth(el);
    if (w <= avail || w === 0) return;
    s = Math.max(min, Math.floor(s * avail / w * 100) / 100);
    el.style.fontSize = s + "cqw";
    var guard = 24;
    while (guard-- > 0 && s > min && textWidth(el) > avail) {
      s = Math.max(min, Math.round((s - 0.02) * 100) / 100);
      el.style.fontSize = s + "cqw";
    }
  }
  function tierSize(len, tiers) {
    for (var i = 0; i < tiers.length; i++) if (len <= tiers[i][0]) return tiers[i][1];
    return tiers[tiers.length - 1][1];
  }
  function fitSheet(hasTela) {
    var sheet = $("sheet");
    if (!sheet || !sheet.clientWidth) return;
    var cqw = sheet.clientWidth / 100;
    fitText($("shBanner"), isEs() ? 5.4 : 6.6, 3.4);
    fitText(sheet.querySelector(".s-sub1"), 3.32, 2.2);
    fitText($("shProjectHead"), (hasTela || isEs()) ? 2.58 : 3.32, 2.0);
    sheet.querySelectorAll(".s-meta .k, .s-meta .v").forEach(function (el) { fitText(el, 2.95, 2.25); });
    sheet.querySelectorAll(".s-info .k").forEach(function (el) { fitText(el, 3.25, 2.5); });
    $("shName").style.fontSize = tierSize(cust.name.trim().length, [[20, 3.25], [28, 2.95], [38, 2.7], [999, 2.45]]) + "cqw";
    var addrLen = cust.addr.trim().length + cust.city.trim().length;
    $("shAddr").style.fontSize = tierSize(addrLen, [[34, 3.25], [48, 2.9], [64, 2.62], [999, 2.38]]) + "cqw";
    fitText($("shPhone"), 3.25, 2.3);
    sheet.querySelectorAll(".s-bullets li").forEach(function (li) {
      var bt = li.querySelector(".bt");
      var avail = li.clientWidth - 4.9 * cqw;
      var s = 3.32, guard = 12;
      li.style.fontSize = s + "cqw";
      while (guard-- > 0 && s > 2.82 && bt.getBoundingClientRect().width > avail + 0.5) {
        s = Math.max(2.82, Math.round((s - 0.09) * 100) / 100);
        li.style.fontSize = s + "cqw";
      }
    });
    [["shRegBox", 6.3], ["shDiscBox", 7.1], ["shTotalBox", 7.1]].forEach(function (pair) {
      var box = $(pair[0]);
      if (box.hidden) return;
      fitText(box.querySelector(".cap"), 3.05, 2.3);
      var amt = box.querySelector(".amt");
      if (pair[0] === "shRegBox") fitText(amt, pair[1], 3.6, box.clientWidth - 4.4 * cqw);
      else fitText(amt, pair[1], 3.6);
    });
    fitText($("shNoFee"), 4.15, 2.9, $("shNoFee").clientWidth - 9.5 * cqw);
    sheet.querySelectorAll(".s-warr .big").forEach(function (el) { fitText(el, 4.7, 3.4); });
    sheet.querySelectorAll(".s-warr .small").forEach(function (el) { fitText(el, 2.62, 2.0); });
    var acc = sheet.querySelector(".s-accept");
    if (acc) {
      var bases = [[".wa", 3.45], [".visa", 3.7], [".amex", 1.62], [".disc", 3.15], [".zelle", 3.9]];
      bases.forEach(function (p) { acc.querySelector(p[0]).style.fontSize = p[1] + "cqw"; });
      var guard = 10;
      while (guard-- > 0 && acc.scrollWidth > acc.clientWidth + 1) {
        bases = bases.map(function (p) { return [p[0], Math.round(p[1] * 0.96 * 100) / 100]; });
        bases.forEach(function (p) { acc.querySelector(p[0]).style.fontSize = p[1] + "cqw"; });
      }
    }
  }
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () { renderSheet(calc()); });
  }

  function sheetFilename(ext) {
    var base = cust.name.trim().replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "");
    if (!base) base = cust.date || "estimate";
    return "Delux-Estimate-" + base + "." + ext;
  }
  function sheetCanvas(scale) {
    var phoneEl = $("custPhone");
    phoneEl.value = formatPhone(phoneEl.value, true);
    cust.phone = phoneEl.value;
    renderSheet(calc());
    if (typeof html2canvas === "undefined") return Promise.reject(new Error("no-html2canvas"));
    return html2canvas($("sheet"), { scale: scale || 3, backgroundColor: "#ffffff", logging: false, useCORS: true });
  }
  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = filename; document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }
  function busy(btn, on, label) {
    if (on) { btn.dataset.label = btn.textContent; btn.textContent = label; btn.disabled = true; }
    else { btn.textContent = btn.dataset.label || btn.textContent; btn.disabled = false; }
  }
  $("dlPng").addEventListener("click", function () {
    var btn = this; busy(btn, true, "Making image…"); setDlStatus("");
    sheetCanvas(3).then(function (canvas) {
      canvas.toBlob(function (blob) {
        busy(btn, false);
        if (blob) { downloadBlob(blob, sheetFilename("jpg")); setDlStatus("Image saved — text it to the customer."); }
        else setDlStatus("Couldn't make the image. Screenshot the preview instead.");
      }, "image/jpeg", 0.88);
    }).catch(function () { busy(btn, false); setDlStatus("Couldn't make the image — try again, or screenshot the preview."); });
  });
  $("dlPdf").addEventListener("click", function () {
    var btn = this; busy(btn, true, "Making PDF…"); setDlStatus("");
    sheetCanvas(2.5).then(function (canvas) {
      if (!window.jspdf || !window.jspdf.jsPDF) {
        busy(btn, false);
        setDlStatus("PDF maker didn't load — use the image.");
        return;
      }
      var img = canvas.toDataURL("image/jpeg", 0.86);
      var w = 612, h = 612 * canvas.height / canvas.width;
      var pdf = new window.jspdf.jsPDF({ unit: "pt", format: [w, h], orientation: h > w ? "portrait" : "landscape" });
      pdf.addImage(img, "JPEG", 0, 0, w, h);
      var finish = function () {
        var blob = pdf.output("blob");
        var file = null;
        try { file = new File([blob], sheetFilename("pdf"), { type: "application/pdf" }); } catch (e) {}
        busy(btn, false);
        if (file && navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
          navigator.share({ files: [file], title: "Delux Seamless Gutters Estimate" }).catch(function () {});
          setDlStatus("PDF ready to share.");
          return;
        }
        pdf.save(sheetFilename("pdf"));
        setDlStatus("PDF saved — send it to the customer.");
      };
      if (window.deluxPdfExtra) {
        Promise.resolve(window.deluxPdfExtra(pdf)).then(finish, finish);
      } else finish();
    }).catch(function () { busy(btn, false); setDlStatus("Couldn't make the PDF — try again, or use the image."); });
  });
  $("shareSheet").addEventListener("click", function () {
    var btn = this; busy(btn, true, "Preparing…"); setDlStatus("");
    sheetCanvas(2.5).then(function (canvas) {
      canvas.toBlob(function (blob) {
        busy(btn, false);
        if (!blob) { setDlStatus("Couldn't make the image. Screenshot the preview instead."); return; }
        var file = null;
        try { file = new File([blob], sheetFilename("jpg"), { type: "image/jpeg" }); } catch (e) {}
        if (file && navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
          navigator.share({ files: [file], title: "Delux Seamless Gutters Estimate" }).catch(function () {});
        } else {
          downloadBlob(blob, sheetFilename("jpg"));
          setDlStatus("Sharing isn't available here, so the image was downloaded instead.");
        }
      }, "image/jpeg", 0.88);
    }).catch(function () { busy(btn, false); setDlStatus("Couldn't prepare the sheet — try again."); });
  });
  $("textCustomer").addEventListener("click", function (ev) {
    ev.preventDefault();
    cust.name = $("custName").value; cust.phone = $("custPhone").value;
    cust.addr = $("custAddr").value; cust.city = $("custCity").value;
    cust.color = $("custColor").value;
    var href = smsHref(cust.phone, callbackText(currentTextData(calc())));
    if (!href) {
      setDlStatus("Add the customer's 10-digit phone first, then tap Text customer.");
      $("custPhone").focus();
      return;
    }
    if (window.DeluxQuo) {
      var current = currentTextData(calc());
      window.DeluxQuo.openText({
        phone: cust.phone,
        kind: "Estimate text",
        lang: quoteLang,
        record: {
          name: cust.name, phone: cust.phone, amount: current.grand, deposit: current.deposit,
          balance: calc().balance, address: [cust.addr, cust.city].filter(Boolean).join(", "),
          quoteDate: cust.date, lang: quoteLang, status: quoteSign ? "sold" : "quoted",
          signed: !!quoteSign, source: "saved"
        },
        onSent: function () { clearFollowUpsForPhone(cust.phone, "Text sent"); }
      });
      return;
    }
    this.href = href;
    setDlStatus("Opening Messages — the estimate text is already written, just tap send.");
  });
  $("copyTextBtn").addEventListener("click", function () {
    cust.name = $("custName").value; cust.addr = $("custAddr").value;
    cust.city = $("custCity").value; cust.color = $("custColor").value;
    copyPlainText(callbackText(currentTextData(calc())), function (ok) {
      setDlStatus(ok ? "Text copied — paste it into Messages." : "Couldn't copy — use Text customer instead.");
    });
  });

  function currentEntry(c) {
    return {
      id: loadedId || uid(),
      savedAt: Date.now(),
      updatedAt: Date.now(),
      status: "open",
      estimateNo: estimateNo,
      followUp: "",
      lang: quoteLang,
      sign: quoteSign,
      cust: { name: cust.name.trim(), phone: cust.phone, addr: cust.addr, city: cust.city, color: cust.color, date: cust.date },
      lat: cust.lat == null ? null : cust.lat,
      lng: cust.lng == null ? null : cust.lng,
      state: {
        gutter: state.gutter, corners: state.corners, drops: state.drops, stories: state.stories,
        disc: state.disc, diff: state.diff, small: state.small, screenOn: state.screenOn,
        lanaiL: state.lanaiL, lanaiW: state.lanaiW, screenRate: state.screenRate,
        override: state.override, overrideAmt: state.overrideAmt, mode: state.mode, size: state.size,
        priceCustom: !!state.priceCustom, priceCustomAmt: Number(state.priceCustomAmt) || 0
      },
      runs: runs.slice(),
      regular: c.regular, tela: c.tela, grand: c.grand, deposit: c.deposit
    };
  }
  function saveEstimate(asNew) {
    var phoneEl = $("custPhone");
    phoneEl.value = formatPhone(phoneEl.value, true);
    cust.phone = phoneEl.value;
    cust.name = $("custName").value;
    if (!cust.name.trim() && !cust.phone.replace(/\D/g, "")) {
      savedMsg("Add a name or phone first, then save.", true);
      $("custName").focus();
      return;
    }
    var c = calc();
    var list = loadSaved();
    if (loadedId && !asNew) {
      var found = false;
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === loadedId) {
          var prev = list[i];
          var entry = currentEntry(c);
          entry.id = prev.id;
          entry.savedAt = prev.savedAt;
          entry.status = prev.status || "open";
          entry.followUp = prev.followUp || "";
          entry.estimateNo = prev.estimateNo || estimateNo;
          entry.soldAt = prev.soldAt;
          entry.followUp = prev.followUp || "";
          if (prev.schedule) entry.schedule = prev.schedule;
          if (prev.jobDoneAt) entry.jobDoneAt = prev.jobDoneAt;
          if (prev.status === "sold" || prev.status === "scheduled" || prev.status === "completed") entry.status = prev.status;
          list[i] = entry;
          found = true;
          break;
        }
      }
      if (!found) asNew = true;
      else {
        if (!persistSaved(list)) return;
        armedDelete = null;
        renderSaved();
        savedMsg("Updated " + (cust.name || "estimate") + ".");
        saveDraft();
        if (window.deluxAfterSave) window.deluxAfterSave(loadedId);
        return;
      }
    }
    estimateNo = nextEstimateNo(true);
    var fresh = currentEntry(c);
    fresh.estimateNo = estimateNo;
    loadedId = fresh.id;
    list.unshift(fresh);
    if (!persistSaved(list)) return;
    armedDelete = null;
    renderSaved();
    savedMsg("Saved — unsold quotes expire in 60 days. Find it under Saved / Callbacks.");
    saveDraft();
    renderSheet(c);
    if (window.deluxAfterSave) window.deluxAfterSave(loadedId);
  }
  function loadEstimate(e) {
    state = Object.assign({}, DEFAULTS, e.state || {}, { hideCut: state.hideCut });
    if (state.size !== 7) state.size = 6;
    runs = Array.isArray(e.runs) ? e.runs.slice() : [];
    editingRun = -1; runsBackup = null; runsTouched = runs.length > 0;
    loadedId = e.id;
    estimateNo = e.estimateNo || 1;
    quoteLang = e.lang === "es" ? "es" : "en";
    quoteSign = e.sign || null;
    $("runInput").value = ""; runStatus("");
    cust.name = e.cust.name || ""; cust.phone = e.cust.phone || "";
    cust.addr = e.cust.addr || ""; cust.city = e.cust.city || "";
    cust.lat = e.lat == null ? null : e.lat; cust.lng = e.lng == null ? null : e.lng;
    cust.color = e.cust.color || "White"; cust.date = e.cust.date || cust.date;
    fillCustFields();
    render();
    savedMsg("Loaded " + (cust.name || "estimate") + " — " + money(e.grand) + ".");
    $("sheetCard").scrollIntoView({ behavior: "smooth", block: "start" });
    if (window.deluxAfterLoad) window.deluxAfterLoad(e);
  }

  function matchesSearch(hay, q) {
    if (!q) return true;
    return String(hay || "").toLowerCase().indexOf(q) >= 0;
  }
  function phoneKeyAlert(phone) {
    var d = String(phone || "").replace(/\D/g, "");
    if (d.length === 11 && d.charAt(0) === "1") d = d.slice(1);
    return d;
  }
  function addDaysIso(iso, days) {
    var p = String(iso || "").split("-");
    var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + days));
    return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");
  }
  function estimateClosed(e) {
    return !e || e.status === "sold" || e.status === "scheduled" || e.status === "completed" || e.status === "not" || e.status === "canceled";
  }
  function leadClosed(e) {
    return !e || e.status === "not" || e.status === "quoted" || e.status === "optedout" || e.status === "scheduled" || e.status === "ready";
  }
  var ALERT_DISMISS_KEY = "delux-alert-dismiss-v1";
  function readDismissals() {
    try { return JSON.parse(localStorage.getItem(ALERT_DISMISS_KEY) || "{}") || {}; }
    catch (e) { return {}; }
  }
  function writeDismissals(map) {
    try { localStorage.setItem(ALERT_DISMISS_KEY, JSON.stringify(map)); } catch (e) {}
  }
  function alertKey(item) {
    if (!item) return "";
    if (item.kind === "job") return "job:" + item.id + ":" + (item.jobDate || "");
    if (item.kind === "expire") return "expire:" + item.id;
    return "follow:" + item.source + ":" + item.id + ":" + (item.followUp || "");
  }
  function alertDismissed(item) {
    return !!readDismissals()[alertKey(item)];
  }
  function alertItems() {
    var today = todayIso();
    var tomorrow = addDaysIso(today, 1);
    var items = [];
    var seen = {};
    loadSaved().forEach(function (e) {
      if (estimateClosed(e)) return;
      var key = phoneKeyAlert(e.cust && e.cust.phone) || ("est:" + e.id);
      var due = dueKind(e.followUp);
      var left = daysLeft(e);
      if (!due && !(left > 0 && left <= 7)) return;
      var item = {
        kind: due ? "follow" : "expire",
        source: "estimate",
        id: e.id,
        followUp: e.followUp || "",
        name: (e.cust && e.cust.name) || "No name",
        due: due,
        detail: due ? (due === "today" ? "Due today" : "Overdue") : (left === 1 ? "Expires in 1 day" : "Expires in " + left + " days")
      };
      if (alertDismissed(item)) return;
      items.push(item);
    });
    loadLeads().forEach(function (e) {
      if (leadClosed(e)) return;
      var due = dueKind(e.followUp);
      if (!due) return;
      var key = phoneKeyAlert(e.phone) || ("lead:" + e.id);
      if (seen[key]) return;
      var item = {
        kind: "follow",
        source: "lead",
        id: e.id,
        followUp: e.followUp || "",
        name: e.name || "No name",
        due: due,
        detail: due === "today" ? "Due today" : "Overdue"
      };
      if (alertDismissed(item)) return;
      seen[key] = true;
      items.push(item);
    });
    loadSaved().forEach(function (e) {
      if (!e.schedule || !e.schedule.date || e.status === "completed" || e.status === "canceled") return;
      if (e.status !== "scheduled" && e.status !== "sold") return;
      if (e.schedule.date !== today && e.schedule.date !== tomorrow) return;
      var when = e.schedule.date === today ? "Today" : "Tomorrow";
      var parts = String(e.schedule.time || "08:00").split(":");
      var clock = new Date(2026, 0, 1, +parts[0], +parts[1] || 0).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
      var jobItem = {
        kind: "job",
        source: "job",
        id: e.id,
        jobDate: e.schedule.date,
        name: (e.cust && e.cust.name) || "Customer",
        detail: when + " " + clock
      };
      if (!alertDismissed(jobItem)) items.push(jobItem);
    });
    return items;
  }
  function alertSummary(items) {
    var overdue = items.filter(function (it) { return it.due === "overdue"; }).length;
    var today = items.filter(function (it) { return it.due === "today"; }).length;
    var jobs = items.filter(function (it) { return it.kind === "job"; }).length;
    var expiring = items.filter(function (it) { return it.kind === "expire"; }).length;
    var bits = [];
    if (overdue) bits.push(overdue + " overdue");
    if (today) bits.push(today === 1 ? "1 due today" : today + " due today");
    if (jobs) bits.push(jobs === 1 ? "1 job today or tomorrow" : jobs + " jobs today or tomorrow");
    if (expiring) bits.push(expiring === 1 ? "1 quote expiring" : expiring + " quotes expiring");
    return bits.join(" · ");
  }
  function alertSnoozed() {
    try { return localStorage.getItem("delux-alert-snooze") === todayIso(); }
    catch (e) { return false; }
  }
  var alertRefreshing = false;
  function renderAlerts() {
    if (!$("alertCard") || alertRefreshing) return;
    alertRefreshing = true;
    try {
      var items = alertSnoozed() ? [] : alertItems();
      var card = $("alertCard");
      if (!items.length) {
        if (!card.hidden) {
          card.classList.add("leaving");
          setTimeout(function () {
            if (!alertItems().length || alertSnoozed()) {
              card.hidden = true;
              card.classList.remove("leaving");
            }
          }, 220);
        } else card.hidden = true;
        return;
      }
      card.classList.remove("leaving");
      card.hidden = false;
      $("alertSummary").textContent = alertSummary(items);
      $("alertRows").innerHTML = items.map(function (it, i) {
        return '<div class="alert-row" data-alert-row="' + i + '"><button type="button" class="alert-open" data-alert-i="' + i + '"><b>' + escHtml(it.name) + "</b><span>" + escHtml(it.detail) + '</span></button><button type="button" class="alert-done" data-alert-done="' + i + '" aria-label="Done">×</button></div>';
      }).join("");
      card._items = items;
    } finally {
      alertRefreshing = false;
    }
  }
  function renderDueStrip() { renderAlerts(); }
  function openAlertItem(item) {
    if (!item) return;
    if (item.source === "estimate" || item.kind === "expire") {
      savedFilter = item.kind === "expire" ? "open" : "due";
      renderSaved();
      var card = document.getElementById("saved-" + item.id);
      (card || $("savedCard")).scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (item.source === "lead") {
      leadFilter = "due";
      renderLeads();
      openPanel("leadsPanel");
      setTimeout(function () {
        var card = document.getElementById("lead-" + item.id);
        if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 50);
      return;
    }
    if (item.source === "job" && window.deluxOpenJob) window.deluxOpenJob(item.id);
  }

  function renderSaved() {
    var list = loadSaved();
    var openCount = list.filter(function (e) { return e.status !== "sold" && e.status !== "scheduled" && e.status !== "completed" && e.status !== "not"; }).length;
    $("callbacksBadge").textContent = openCount;
    $("callbacksBtn").setAttribute("aria-label", "Saved estimates and callbacks, " + openCount + " open");
    document.querySelectorAll("#savedFilters button").forEach(function (b) {
      var on = b.dataset.filter === savedFilter;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });
    var q = savedSearch.trim().toLowerCase();
    var rank = function (e) { return (e.status === "sold" || e.status === "not") ? 1 : 0; };
    var shown = list.filter(function (e) {
      var blob = [e.cust && e.cust.name, e.cust && e.cust.phone, e.cust && e.cust.addr, e.cust && e.cust.city].join(" ");
      if (!matchesSearch(blob, q)) return false;
      if (savedFilter === "open") return rank(e) === 0;
      if (savedFilter === "sold") return e.status === "sold" || e.status === "scheduled" || e.status === "completed";
      if (savedFilter === "not") return e.status === "not";
      if (savedFilter === "due") return !!dueKind(e.followUp) && !estimateClosed(e);
      return true;
    }).sort(function (a, b) {
      return rank(a) - rank(b) || b.savedAt - a.savedAt;
    });
    if (!shown.length) {
      $("savedList").innerHTML = '<div class="saved-empty">' +
        (list.length ? "Nothing in this filter." : "No saved estimates yet. Quote a house, then save it here for the callback.") + "</div>";
      renderDueStrip();
      return;
    }
    $("savedList").innerHTML = shown.map(function (e) {
      var left = daysLeft(e);
      var tel = telHref(e.cust && e.cust.phone);
      var msg = callbackText({
        name: e.cust && e.cust.name, addr: e.cust && e.cust.addr,
        city: e.cust && e.cust.city, color: e.cust && e.cust.color,
        gutter: e.state ? e.state.gutter : 0, drops: e.state ? e.state.drops : 0,
        stories: e.state ? e.state.stories : 1, disc: e.state ? e.state.disc : 0,
        tela: e.tela || 0, override: e.state ? e.state.override : false,
        lanaiL: e.state ? e.state.lanaiL : 0, lanaiW: e.state ? e.state.lanaiW : 0,
        size: e.state && e.state.size === 7 ? 7 : 6,
        lang: e.lang === "es" ? "es" : "en",
        regular: e.regular || 0, grand: e.grand, deposit: e.deposit != null ? e.deposit : cents(e.grand * 0.10)
      });
      var savedDate = new Date(e.savedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
      var dropWord = (e.state && e.state.drops === 1) ? "drop" : "drops";
      var meta = [
        e.cust && e.cust.phone ? formatPhone(e.cust.phone, true) : "",
        e.cust && e.cust.city ? e.cust.city : "",
        fmtFt(e.state ? e.state.gutter : 0) + " ft gutter",
        e.state ? e.state.drops + " " + dropWord : "",
        e.state && e.state.size === 7 ? "7 inch" : "6 inch",
        e.tela > 0 ? "tela " + money(e.tela) : "",
        "saved " + savedDate
      ].filter(Boolean).join(" · ");
      var expire = e.status === "sold"
        ? "Sold — kept in sales history"
        : e.status === "scheduled"
        ? "Scheduled — kept on the calendar"
        : e.status === "completed"
        ? "Completed — kept in sales history"
        : left + (left === 1 ? " day" : " days") + " until this unsold quote expires";
      var due = dueKind(e.followUp);
      var dim = (e.status === "sold" || e.status === "scheduled" || e.status === "completed" || e.status === "not") ? " dim" : "";
      return '<div class="saved-card' + dim + '" id="saved-' + e.id + '">' +
        '<div class="saved-top"><div class="saved-name">' +
          escHtml((e.cust && e.cust.name) || "No name") +
          '<span class="status-chip ' + escHtml(e.status || "open") + '">' + statusLabel(e.status) + "</span>" +
          (due ? '<span class="chip-due' + (due === "today" ? " today" : "") + '">' + (due === "today" ? "Due today" : "Overdue") + "</span>" : "") +
          "</div>" +
          '<div class="saved-price">' + money(e.grand) + "</div></div>" +
        '<div class="saved-meta">' + escHtml(meta) +
          ' · <span class="left' + (e.status !== "sold" && e.status !== "scheduled" && e.status !== "completed" && left <= 5 ? " soon" : "") + '">' + expire + "</span></div>" +
        '<div class="follow"><label>Follow up</label><input type="date" data-saved-follow="' + e.id + '" value="' + escHtml(e.followUp || "") + '" /></div>' +
        '<label class="quo-toggle"><input type="checkbox" data-saved-lanai="' + e.id + '"' + ((e.lanaiOn || Number(e.tela) > 0) ? " checked" : "") + " /> Lanai screen also quoted</label>" +
        '<div class="follow"><input type="text" data-saved-lanaiamt="' + e.id + '" inputmode="decimal" placeholder="Lanai screen amount ($)" value="' + escHtml((e.lanaiAmount || e.tela) ? String(e.lanaiAmount || e.tela) : "") + '"' + ((e.lanaiOn || Number(e.tela) > 0) ? "" : " hidden") + " /></div>" +
        (function () {
          var log = (e.log || []).slice(-4).map(function (row) {
            var when = new Date(row.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
            return "<div>" + escHtml(when + " · " + (row.note || row.outcome || "")) + "</div>";
          }).join("");
          return log ? '<div class="log">' + log + "</div>" : "";
        })() +
        '<div class="saved-actions">' +
          (tel ? '<button type="button" class="act-call" data-saved-call="' + e.id + '">Call</button>' +
                 '<button type="button" class="act-text" data-saved-text="' + e.id + '">Text</button>'
               : '<span class="act-call act-off">Call</span><span class="act-text act-off">Text</span>') +
          '<button type="button" class="act-load" data-saved-act="load" data-id="' + e.id + '">Load</button>' +
          '<button type="button" class="overflow-btn" data-saved-more="' + e.id + '" aria-expanded="false">More</button>' +
        "</div>" +
        '<div class="overflow-menu" id="savedMore-' + e.id + '" hidden>' +
          '<button type="button" class="act-copy" data-saved-act="copy" data-id="' + e.id + '">Copy text</button>' +
          '<button type="button" data-saved-act="sold" data-id="' + e.id + '"' + (e.status === "sold" ? ' class="on"' : "") + ">Mark sold</button>" +
          '<button type="button" data-saved-act="not" data-id="' + e.id + '"' + (e.status === "not" ? ' class="on"' : "") + ">Not interested</button>" +
          '<button type="button" data-saved-act="later" data-id="' + e.id + '"' + (e.status === "later" ? ' class="on"' : "") + ">Callback later</button>" +
          '<button type="button" class="del' + (armedDelete === e.id ? " arm" : "") + '" data-saved-act="delete" data-id="' + e.id + '">' +
            (armedDelete === e.id ? "Tap again to delete" : "Delete") + "</button>" +
        "</div></div>";
    }).join("");
    renderDueStrip();
  }

  $("saveEstimateBtn").addEventListener("click", function () { saveEstimate(false); });
  $("saveAsNewBtn").addEventListener("click", function () { saveEstimate(true); });
  $("callbacksBtn").addEventListener("click", function () {
    renderSaved();
    $("savedCard").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  var alertUndo = null;
  var alertUndoTimer = null;
  function showAlertUndo(text) {
    if ($("alertUndoText")) $("alertUndoText").textContent = text || "Alert cleared.";
    if ($("alertUndoBar")) $("alertUndoBar").hidden = false;
    if (alertUndoTimer) clearTimeout(alertUndoTimer);
    alertUndoTimer = setTimeout(function () {
      alertUndo = null;
      if ($("alertUndoBar")) $("alertUndoBar").hidden = true;
    }, 8000);
  }
  function clearFollowUpRecord(source, id, note) {
    if (source === "estimate") {
      var saved = loadSaved();
      saved.forEach(function (e) {
        if (e.id !== id) return;
        e.followUp = "";
        e.updatedAt = Date.now();
        e.log = e.log || [];
        e.log.push({ at: Date.now(), outcome: "handled", note: note || "Follow-up handled" });
      });
      persistSaved(saved);
    } else {
      var leads = loadLeads();
      leads.forEach(function (e) {
        if (e.id !== id) return;
        e.followUp = "";
        e.updatedAt = Date.now();
        e.log = e.log || [];
        e.log.push({ at: Date.now(), outcome: "handled", note: note || "Follow-up handled" });
      });
      persistLeads(leads);
    }
  }
  function clearFollowUpsForPhone(phone, note) {
    var key = phoneKeyAlert(phone);
    if (!key) return;
    var saved = loadSaved();
    var savedChanged = false;
    saved.forEach(function (e) {
      if (phoneKeyAlert(e.cust && e.cust.phone) !== key || !dueKind(e.followUp)) return;
      e.followUp = "";
      e.updatedAt = Date.now();
      e.log = e.log || [];
      e.log.push({ at: Date.now(), outcome: "handled", note: note || "Follow-up handled" });
      savedChanged = true;
    });
    if (savedChanged) persistSaved(saved);
    var leads = loadLeads();
    var leadChanged = false;
    leads.forEach(function (e) {
      if (phoneKeyAlert(e.phone) !== key || !dueKind(e.followUp)) return;
      e.followUp = "";
      e.updatedAt = Date.now();
      e.log = e.log || [];
      e.log.push({ at: Date.now(), outcome: "handled", note: note || "Follow-up handled" });
      leadChanged = true;
    });
    if (leadChanged) persistLeads(leads);
    renderSaved();
    renderLeads();
    renderAlerts();
  }
  function dismissAlertItem(item, animateRow) {
    if (!item) return;
    var snap = { item: item, followUp: item.followUp || "", dismiss: readDismissals() };
    if (item.kind === "follow") clearFollowUpRecord(item.source, item.id, "Follow-up handled");
    var map = readDismissals();
    map[alertKey(item)] = todayIso();
    writeDismissals(map);
    alertUndo = snap;
    var row = animateRow;
    if (row) row.classList.add("leaving");
    setTimeout(function () { renderAlerts(); }, row ? 180 : 0);
    showAlertUndo(item.kind === "follow" ? "Follow-up done." : "Alert dismissed.");
  }
  if ($("alertRows")) $("alertRows").addEventListener("click", function (ev) {
    var done = ev.target.closest ? ev.target.closest("button[data-alert-done]") : null;
    if (done && $("alertCard")._items) {
      dismissAlertItem($("alertCard")._items[+done.dataset.alertDone], done.closest(".alert-row"));
      return;
    }
    var btn = ev.target.closest ? ev.target.closest("button[data-alert-i]") : null;
    if (!btn || !$("alertCard")._items) return;
    openAlertItem($("alertCard")._items[+btn.dataset.alertI]);
  });
  if ($("alertRows")) $("alertRows").addEventListener("touchstart", function (ev) {
    var row = ev.target.closest ? ev.target.closest(".alert-row") : null;
    if (!row || !ev.touches[0]) return;
    row._swipeX = ev.touches[0].clientX;
  }, { passive: true });
  if ($("alertRows")) $("alertRows").addEventListener("touchend", function (ev) {
    var row = ev.target.closest ? ev.target.closest(".alert-row") : null;
    if (!row || row._swipeX == null || !ev.changedTouches[0] || !$("alertCard")._items) return;
    var dx = ev.changedTouches[0].clientX - row._swipeX;
    row._swipeX = null;
    if (dx < -56) dismissAlertItem($("alertCard")._items[+row.dataset.alertRow], row);
  });
  if ($("alertSnooze")) $("alertSnooze").addEventListener("click", function () {
    var items = ($("alertCard") && $("alertCard")._items) || alertItems();
    var before = readDismissals();
    var map = readDismissals();
    items.forEach(function (item) { map[alertKey(item)] = todayIso(); });
    writeDismissals(map);
    alertUndo = { card: true, dismiss: before };
    renderAlerts();
    showAlertUndo("Alerts dismissed.");
  });
  if ($("alertUndoBtn")) $("alertUndoBtn").addEventListener("click", function () {
    if (!alertUndo) return;
    if (alertUndo.card && alertUndo.items) {
      alertUndo.items.forEach(function (item) {
        if (item.kind !== "follow") return;
        if (item.source === "estimate") {
          var saved = loadSaved();
          saved.forEach(function (e) { if (e.id === item.id) e.followUp = item.followUp || ""; });
          persistSaved(saved);
        } else {
          var leads = loadLeads();
          leads.forEach(function (e) { if (e.id === item.id) e.followUp = item.followUp || ""; });
          persistLeads(leads);
        }
      });
    } else if (alertUndo.item && alertUndo.item.kind === "follow") {
      var item = alertUndo.item;
      if (item.source === "estimate") {
        var savedOne = loadSaved();
        savedOne.forEach(function (e) { if (e.id === item.id) e.followUp = alertUndo.followUp || ""; });
        persistSaved(savedOne);
      } else {
        var leadsOne = loadLeads();
        leadsOne.forEach(function (e) { if (e.id === item.id) e.followUp = alertUndo.followUp || ""; });
        persistLeads(leadsOne);
      }
    }
    if (alertUndo.dismiss) writeDismissals(alertUndo.dismiss);
    alertUndo = null;
    if ($("alertUndoBar")) $("alertUndoBar").hidden = true;
    renderSaved();
    renderLeads();
    renderAlerts();
  });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") renderAlerts();
  });
  function scheduleAlertMidnight() {
    var now = new Date();
    var ny = new Date(now.toLocaleString("en-US", { timeZone: "America/New_York" }));
    var next = new Date(ny.getFullYear(), ny.getMonth(), ny.getDate() + 1, 0, 0, 5);
    var wait = Math.max(1000, next.getTime() - ny.getTime());
    setTimeout(function () { renderAlerts(); scheduleAlertMidnight(); }, wait);
  }
  scheduleAlertMidnight();
  renderAlerts();
  $("savedSearch").addEventListener("input", function (e) {
    savedSearch = e.target.value; renderSaved();
  });
  document.querySelectorAll("#savedFilters button").forEach(function (b) {
    b.addEventListener("click", function () {
      savedFilter = b.dataset.filter;
      armedDelete = null;
      renderSaved();
    });
  });
  $("savedList").addEventListener("change", function (ev) {
    var lanaiBox = ev.target.closest ? ev.target.closest("input[data-saved-lanai], input[data-saved-lanaiamt]") : null;
    if (lanaiBox) {
      var lanaiId = lanaiBox.dataset.savedLanai || lanaiBox.dataset.savedLanaiamt;
      var lanaiList = loadSaved();
      lanaiList.forEach(function (row) {
        if (row.id !== lanaiId) return;
        var box = document.querySelector('input[data-saved-lanai="' + lanaiId + '"]');
        var amt = document.querySelector('input[data-saved-lanaiamt="' + lanaiId + '"]');
        row.lanaiOn = !!(box && box.checked);
        row.lanaiAmount = row.lanaiOn ? (parseFloat(String((amt && amt.value) || "").replace(/[^0-9.]/g, "")) || 0) : 0;
        row.updatedAt = Date.now();
      });
      persistSaved(lanaiList);
      renderSaved();
      return;
    }
    var inp = ev.target.closest ? ev.target.closest("input[data-saved-follow]") : null;
    if (!inp) return;
    var list = loadSaved();
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === inp.dataset.savedFollow) {
        list[i].followUp = inp.value || "";
        list[i].updatedAt = Date.now();
      }
    }
    persistSaved(list);
    renderSaved();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  $("savedList").addEventListener("click", function (ev) {
    var callBtn = ev.target.closest ? ev.target.closest("button[data-saved-call]") : null;
    var textBtn = ev.target.closest ? ev.target.closest("button[data-saved-text]") : null;
    if (callBtn || textBtn) {
      var id = (callBtn || textBtn).dataset.savedCall || (callBtn || textBtn).dataset.savedText;
      var found = null;
      loadSaved().forEach(function (row) { if (row.id === id) found = row; });
      if (!found || !window.DeluxQuo) return;
      if (callBtn) {
        window.DeluxQuo.openCall(found.cust && found.cust.phone);
        clearFollowUpsForPhone(found.cust && found.cust.phone, "Called");
        return;
      }
      window.DeluxQuo.openText({
        phone: found.cust && found.cust.phone,
        kind: "Callback text",
        lang: found.lang === "es" ? "es" : "en",
        record: savedTextRecord(found),
        onSent: function () { clearFollowUpsForPhone(found.cust && found.cust.phone, "Text sent"); }
      });
      return;
    }
    var more = ev.target.closest ? ev.target.closest("button[data-saved-more]") : null;
    if (more) {
      var menu = document.getElementById("savedMore-" + more.dataset.savedMore);
      if (menu) {
        menu.hidden = !menu.hidden;
        more.setAttribute("aria-expanded", String(!menu.hidden));
      }
      return;
    }
    var btn = ev.target.closest ? ev.target.closest("button[data-saved-act]") : null;
    if (!btn) return;
    var list = loadSaved();
    var e = null;
    for (var i = 0; i < list.length; i++) if (list[i].id === btn.dataset.id) e = list[i];
    if (!e) { renderSaved(); return; }
    var act = btn.dataset.savedAct;
    if (act === "load") { armedDelete = null; loadEstimate(e); return; }
    if (act === "copy") {
      copyPlainText(callbackText({
        name: e.cust && e.cust.name, addr: e.cust && e.cust.addr,
        city: e.cust && e.cust.city, color: e.cust && e.cust.color,
        gutter: e.state ? e.state.gutter : 0, drops: e.state ? e.state.drops : 0,
        stories: e.state ? e.state.stories : 1, disc: e.state ? e.state.disc : 0,
        tela: e.tela || 0, override: e.state ? e.state.override : false,
        lanaiL: e.state ? e.state.lanaiL : 0, lanaiW: e.state ? e.state.lanaiW : 0,
        size: e.state && e.state.size === 7 ? 7 : 6,
        lang: e.lang === "es" ? "es" : "en",
        regular: e.regular || 0, grand: e.grand, deposit: e.deposit != null ? e.deposit : cents(e.grand * 0.10)
      }), function (ok) {
        savedMsg(ok ? "Text copied — paste it into Messages." : "Couldn't copy — use the Text button instead.", !ok);
      });
      return;
    }
    if (act === "delete") {
      if (armedDelete !== e.id) { armedDelete = e.id; renderSaved(); return; }
      list = list.filter(function (x) { return x.id !== e.id; });
      armedDelete = null;
      if (persistSaved(list)) savedMsg("Deleted.");
      renderSaved();
      return;
    }
    e.status = (e.status === act) ? "open" : act;
    e.updatedAt = Date.now();
    if (e.status === "sold") e.soldAt = Date.now();
    if (e.status === "sold" || e.status === "scheduled" || e.status === "not") e.followUp = "";
    armedDelete = null;
    if (persistSaved(list)) savedMsg(statusLabel(e.status) + " — " + (e.cust.name || "estimate") + ".");
    renderSaved();
    renderStats();
  });

  /* --- leads --- */
  function openPanel(id) { $(id).hidden = false; }
  function closePanel(id) { $(id).hidden = true; }
  document.querySelectorAll("[data-close]").forEach(function (b) {
    b.addEventListener("click", function () { closePanel(b.dataset.close); });
  });
  $("leadsBtn").addEventListener("click", function () { renderLeads(); openPanel("leadsPanel"); });

  var COLD_DEFAULTS = {
    en: "Hi {first_name}, this is Fernando with Delux Seamless Gutters. We're installing seamless gutters in your area and offering free estimates, with the best prices and options around. We take all major credit cards with no card fees, Zelle, or cash, and only 10% down to schedule. Want me to swing by for a quick quote?",
    es: "Hola {first_name}, soy Fernando de Delux Seamless Gutters. Estamos instalando canaletas seamless en su área y ofrecemos estimados gratis, con los mejores precios y opciones de la zona. Aceptamos todas las tarjetas de crédito principales sin cargo, Zelle o efectivo, y solo 10% de depósito para agendar. ¿Quiere que pase a darle un precio rápido?"
  };
  var FOLLOW_DEFAULTS_OLD = {
    en: "Hi {first_name}, this is Fernando with Delux Seamless Gutters following up on your gutter estimate{amount_phrase}. Any questions I can answer? You can pay with all major credit cards with no card fees, Zelle, or cash, and it's only 10% down to get on the schedule. We give you the best prices and options in the area, plus a 10-year labor and 20-year material warranty. Ready to move forward? I can get you scheduled this week. Reply STOP to opt out.",
    es: "Hola {first_name}, soy Fernando de Delux Seamless Gutters. Le escribo por su estimado de canaletas{amount_phrase}. ¿Tiene alguna pregunta? Puede pagar con todas las tarjetas de crédito principales sin cargo, Zelle o efectivo, y es solo 10% de depósito para agendar. Tenemos los mejores precios y opciones, con 10 años de garantía en mano de obra y 20 en material. ¿Listo para seguir? Lo agendo esta semana. Responda STOP para no recibir más mensajes."
  };
  var FOLLOW_DEFAULTS = {
    en: "Hi {first_name}, this is Fernando with Delux Seamless Gutters following up on your gutter estimate{amount_phrase}{lanai_phrase}. Any questions I can answer? Don't forget you can pay with all major credit cards with no card fees, Zelle, or cash, and it's only 10% down to get on the schedule. We give you the best prices and options in the area, plus a 10-year labor and 20-year material warranty. Ready to move forward? I can get you scheduled this week.",
    es: "Hola {first_name}, soy Fernando de Delux Seamless Gutters. Le escribo por su estimado de canaletas{amount_phrase}{lanai_phrase}. ¿Tiene alguna pregunta? No olvide que puede pagar con todas las tarjetas de crédito principales sin cargo, Zelle o efectivo, y es solo 10% de depósito para agendar. Tenemos los mejores precios y opciones de la zona, además de 10 años de garantía en mano de obra y 20 años en materiales. ¿Listo para seguir? Lo puedo agendar esta semana."
  };
  var intakeLang = settings.lastLang === "es" ? "es" : "en";
  var intakeKind = settings.intakeKind === "past" ? "past" : "cold";
  var intakePhoto = "";
  var intakeScan = {};
  var editingLeadId = null;
  var pendingDeleteId = null;
  var deletedLead = null;
  var deletedLeadTimer = null;
  function coldTemplates() {
    return {
      en: String(settings.coldEn || COLD_DEFAULTS.en),
      es: String(settings.coldEs || COLD_DEFAULTS.es)
    };
  }
  function fillColdSettings() {
    if ($("coldEn")) $("coldEn").value = coldTemplates().en;
    if ($("coldEs")) $("coldEs").value = coldTemplates().es;
    if ($("followEn")) $("followEn").value = followTemplates().en;
    if ($("followEs")) $("followEs").value = followTemplates().es;
  }
  function followTemplates() {
    return {
      en: String(settings.followEn || FOLLOW_DEFAULTS.en),
      es: String(settings.followEs || FOLLOW_DEFAULTS.es)
    };
  }
  function quoteMoney(n) {
    n = Number(n);
    if (!isFinite(n) || n <= 0) return "";
    return moneySmart(n);
  }
  function amountPhrase(lead, es) {
    var amt = quoteMoney(lead.quoteAmount != null ? lead.quoteAmount : lead.amount);
    if (!amt) return "";
    return (es ? " por " : " for ") + amt;
  }
  function lanaiPhrase(record, es) {
    if (!record || !record.lanaiOn) return "";
    var amt = quoteMoney(record.lanaiAmount);
    if (es) return amt ? " y su estimado de tela de lanai por " + amt : " y su estimado de tela de lanai";
    return amt ? " and your lanai screen estimate for " + amt : " and your lanai screen estimate";
  }
  function stripStopLine(text) {
    var body = String(text || "");
    var lines = ["Reply STOP to opt out.", "Responda STOP para no recibir más mensajes."];
    var changed = true;
    while (changed) {
      changed = false;
      var trimmed = body.replace(/\s+$/, "");
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        if (trimmed.length >= line.length && trimmed.slice(-line.length).toLowerCase() === line.toLowerCase()) {
          body = trimmed.slice(0, -line.length).replace(/\s+$/, "");
          changed = true;
        }
      }
    }
    return body;
  }
  function migrateStopLines() {
    var changed = false;
    function clean(value) {
      if (value == null || value === "") return value;
      var next = stripStopLine(value);
      if (next !== String(value)) changed = true;
      return next;
    }
    settings.coldEn = clean(settings.coldEn);
    settings.coldEs = clean(settings.coldEs);
    settings.followEn = clean(settings.followEn);
    settings.followEs = clean(settings.followEs);
    if (Array.isArray(settings.templates)) {
      settings.templates.forEach(function (row) {
        if (!row) return;
        if (row.en) row.en = clean(row.en);
        if (row.es) row.es = clean(row.es);
      });
    }
    if (changed) saveSettings();
  }
  function migrateFollowTemplates() {
    var changed = false;
    if (settings.followEn === FOLLOW_DEFAULTS_OLD.en) { settings.followEn = FOLLOW_DEFAULTS.en; changed = true; }
    if (settings.followEs === FOLLOW_DEFAULTS_OLD.es) { settings.followEs = FOLLOW_DEFAULTS.es; changed = true; }
    if (Array.isArray(settings.templates)) {
      settings.templates.forEach(function (row) {
        if (!row || row.id !== "past") return;
        if (row.en === FOLLOW_DEFAULTS_OLD.en) { row.en = FOLLOW_DEFAULTS.en; changed = true; }
        if (row.es === FOLLOW_DEFAULTS_OLD.es) { row.es = FOLLOW_DEFAULTS.es; changed = true; }
      });
    }
    if (changed) saveSettings();
  }
  function leadPhotoKey(id) { return "lead:" + id; }
  function openLeadDb() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open("delux-gutters-photos", 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains("photos")) db.createObjectStore("photos");
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }
  function saveLeadPhoto(id, dataUrl) {
    if (!id || !dataUrl) return Promise.resolve();
    return openLeadDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("photos", "readwrite");
        tx.objectStore("photos").put({ dataUrl: dataUrl }, leadPhotoKey(id));
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    }).catch(function () {});
  }
  function loadLeadPhoto(id) {
    return openLeadDb().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction("photos", "readonly");
        var req = tx.objectStore("photos").get(leadPhotoKey(id));
        req.onsuccess = function () {
          var row = req.result;
          resolve(row && row.dataUrl ? row.dataUrl : "");
        };
        req.onerror = function () { resolve(""); };
      });
    }).catch(function () { return ""; });
  }
  function deleteLeadPhoto(id) {
    if (!id) return Promise.resolve();
    return openLeadDb().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction("photos", "readwrite");
        tx.objectStore("photos").delete(leadPhotoKey(id));
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { resolve(); };
      });
    }).catch(function () {});
  }
  function compressLeadPhoto(file, max, quality) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        max = max || 1600;
        var w = img.width, h = img.height;
        if (w > max || h > max) {
          var s = Math.min(max / w, max / h);
          w = Math.round(w * s); h = Math.round(h * s);
        }
        var canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL("image/jpeg", quality == null ? 0.78 : quality));
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("bad image")); };
      img.src = url;
    });
  }
  function paintIntakeKind() {
    var past = intakeKind === "past";
    document.querySelectorAll("#intakeKindToggle button").forEach(function (b) {
      b.classList.toggle("on", b.dataset.kind === intakeKind);
    });
    if ($("pastQuoteFields")) $("pastQuoteFields").hidden = !past;
    if ($("pastQuoteMoney")) $("pastQuoteMoney").hidden = !past;
    if ($("intakeKindNow")) $("intakeKindNow").textContent = past ? "Selected: Past quote follow-up" : "Selected: Cold lead";
    if ($("intakeTitle")) $("intakeTitle").textContent = past ? "New past quote" : "Add leads";
    if ($("intakeHint")) $("intakeHint").textContent = past
      ? "Scan the paper quote, check the yellow fields, then save."
      : "Add a cold lead, then text them.";
    if ($("intakeNextBtn")) $("intakeNextBtn").textContent = past ? "Save past quote" : "Save & next";
    if ($("intakeTextBtn")) {
      $("intakeTextBtn").className = past ? "save-as-new" : "save-est";
      $("intakeNextBtn").className = past ? "save-est" : "save-as-new";
    }
  }
  function cityLineOf(city, state, zip) {
    city = String(city || "").trim();
    state = String(state || "FL").trim().toUpperCase() || "FL";
    zip = String(zip || "").replace(/\D/g, "").slice(0, 5);
    if (city && zip) return city + ", " + state + " " + zip;
    if (city) return city + ", " + state;
    if (zip) return state + " " + zip;
    return "";
  }
  function combinedAddress(street, city, state, zip) {
    return [String(street || "").trim(), cityLineOf(city, state, zip)].filter(Boolean).join(", ");
  }
  function splitCity(line) {
    var text = String(line || "").trim();
    var m = text.match(/^(.*?),\s*([A-Za-z]{2})\s+(\d{5})(?:-\d{4})?$/);
    if (m) return { city: m[1].trim(), state: m[2].toUpperCase(), zip: m[3] };
    m = text.match(/^(.*?),\s*([A-Za-z]{2})$/);
    if (m) return { city: m[1].trim(), state: m[2].toUpperCase(), zip: "" };
    return { city: text, state: "FL", zip: "" };
  }
  function leadPlace(lead) {
    if (lead && (lead.cityName || lead.zip || lead.state)) {
      return { city: lead.cityName || "", state: lead.state || "FL", zip: lead.zip || "" };
    }
    return splitCity(lead && lead.city);
  }
  function markCheck(id, on) {
    if ($(id)) $(id).classList.toggle("needs-check", !!on);
  }
  function clearChecks() {
    ["intakeName", "intakePhone", "intakeAddr", "intakeCity", "intakeState", "intakeZip", "intakeAmount", "intakeQuoteDate", "intakeNotes", "intakeLanaiAmt"].forEach(function (id) {
      markCheck(id, false);
    });
  }
  function tomorrowIso() {
    var d = new Date();
    d.setDate(d.getDate() + 1);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function addedTodayCount() {
    var start = new Date();
    start.setHours(0, 0, 0, 0);
    return loadLeads().filter(function (e) { return (e.createdAt || 0) >= start.getTime(); }).length;
  }
  function paintAddedToday() {
    if ($("addedToday")) $("addedToday").textContent = "Added today: " + addedTodayCount();
  }
  function intakeStatus(text, bad) {
    if (!$("intakeStatus")) return;
    $("intakeStatus").textContent = text || "";
    $("intakeStatus").classList.toggle("err", !!bad);
  }
  function clearIntake() {
    $("intakeName").value = "";
    $("intakePhone").value = "";
    $("intakeAddr").value = "";
    if ($("intakeCity")) $("intakeCity").value = "";
    if ($("intakeState")) $("intakeState").value = "FL";
    if ($("intakeZip")) $("intakeZip").value = "";
    $("intakeNotes").value = "";
    $("intakeSource").value = settings.leadSource || "Paper list";
    if ($("intakeAmount")) $("intakeAmount").value = "";
    if ($("intakeQuoteDate")) $("intakeQuoteDate").value = "";
    if ($("intakeLanai")) $("intakeLanai").checked = false;
    if ($("intakeLanaiAmt")) { $("intakeLanaiAmt").value = ""; $("intakeLanaiAmt").hidden = true; }
    intakePhoto = "";
    intakeScan = {};
    if ($("intakeThumb")) { $("intakeThumb").hidden = true; $("intakeThumb").removeAttribute("src"); }
    if ($("intakeCam")) $("intakeCam").value = "";
    if ($("intakeGallery")) $("intakeGallery").value = "";
    if ($("scanStatus")) $("scanStatus").hidden = true;
    clearChecks();
    paintIntakeKind();
    intakeStatus("");
    paintAddedToday();
    $("intakeName").focus();
  }
  function leadLastContact(lead) {
    lead = lead || {};
    var last = Number(lead.textedAt) || 0;
    (lead.log || []).forEach(function (row) {
      if (!row || !row.at) return;
      var note = String(row.note || row.outcome || "").toLowerCase();
      if (/text|call|called/.test(note)) last = Math.max(last, Number(row.at) || 0);
    });
    return last;
  }
  function leadQuietLongEnough(record) {
    record = record || {};
    var created = Number(record.createdAt) || 0;
    var contact = Number(record.lastContactAt || record.textedAt) || 0;
    var stamp = Math.max(created, contact);
    if (!stamp) return false;
    return Date.now() - stamp >= 30 * 24 * 60 * 60 * 1000;
  }
  function leadTextRecord(lead) {
    lead = lead || {};
    return {
      name: lead.name || "",
      phone: lead.phone || "",
      amount: lead.quoteAmount || "",
      lanaiOn: !!lead.lanaiOn,
      lanaiAmount: lead.lanaiAmount || "",
      quoteDate: lead.quoteDate || "",
      address: lead.fullAddr || [lead.addr, lead.city].filter(Boolean).join(", "),
      lang: lead.lang === "es" ? "es" : "en",
      kind: lead.kind || "",
      status: lead.status || "",
      textedAt: lead.textedAt || 0,
      createdAt: lead.createdAt || 0,
      lastContactAt: leadLastContact(lead),
      leadSource: lead.source || "",
      source: "lead"
    };
  }
  function savedTextRecord(entry) {
    entry = entry || {};
    var cust = entry.cust || {};
    var grand = Number(entry.grand) || 0;
    var tela = Number(entry.lanaiAmount || entry.tela) || 0;
    var gutterAmt = tela > 0 && grand > tela ? cents(grand - tela) : grand;
    var deposit = entry.deposit != null ? Number(entry.deposit) : cents(grand * 0.10);
    var schedule = entry.schedule || {};
    return {
      name: cust.name || "",
      phone: cust.phone || "",
      amount: gutterAmt || "",
      lanaiOn: !!(entry.lanaiOn || tela > 0),
      lanaiAmount: tela || "",
      deposit: deposit || "",
      balance: cents(grand - deposit) || "",
      date: schedule.date || "",
      time: schedule.time || "",
      quoteDate: cust.date || "",
      address: [cust.addr, cust.city].filter(Boolean).join(", "),
      lang: entry.lang === "es" ? "es" : "en",
      status: entry.status || "",
      signed: !!entry.sign,
      source: "saved"
    };
  }
  function coldTextFor(lead) {
    var id = lead && lead.kind === "past" ? "past" : "cold";
    return window.DeluxText ? window.DeluxText.render(id, leadTextRecord(lead), lead && lead.lang === "es" ? "es" : intakeLang) : "";
  }
  function findLeadByPhone(phone) {
    var key = phoneKey(phone);
    if (!key) return null;
    var list = loadLeads();
    for (var i = 0; i < list.length; i++) if (phoneKey(list[i].phone) === key) return list[i];
    return null;
  }
  function saveIntakeLead() {
    var name = $("intakeName").value.trim();
    var phone = $("intakePhone").value;
    var addr = $("intakeAddr").value.trim();
    var cityName = $("intakeCity") ? $("intakeCity").value.trim() : "";
    var state = $("intakeState") ? ($("intakeState").value.trim().toUpperCase() || "FL") : "FL";
    var zip = $("intakeZip") ? $("intakeZip").value.replace(/\D/g, "").slice(0, 5) : "";
    var notes = $("intakeNotes").value.trim();
    var source = $("intakeSource").value.trim() || "Paper list";
    settings.leadSource = source;
    saveSettings();
    if (!name && !phoneKey(phone)) { intakeStatus("Add a name or phone first.", true); return null; }
    if (phoneKey(phone) && phoneKey(phone).length !== 10) { intakeStatus("Add a 10-digit phone.", true); return null; }
    if (zip && zip.length !== 5) { intakeStatus("Zip needs 5 digits.", true); if ($("intakeZip")) $("intakeZip").focus(); return null; }
    var existing = findLeadByPhone(phone);
    if (existing) {
      intakeStatus(existing.status === "optedout" ? "That phone opted out. Do not text them." : "That phone is already in the leads list.", true);
      return null;
    }
    var pick = window.DeluxAddress && window.DeluxAddress.pick("intakeAddr");
    var city = cityLineOf(cityName, state, zip);
    var lead = {
      id: uid(),
      name: name,
      phone: formatPhone(phone, true),
      addr: addr,
      city: city,
      cityName: cityName,
      state: state,
      zip: zip,
      fullAddr: combinedAddress(addr, cityName, state, zip),
      lat: (pick && addr === pick.street) ? pick.lat : null,
      lng: (pick && addr === pick.street) ? pick.lng : null,
      notes: notes,
      source: source,
      lang: intakeLang,
      kind: intakeKind === "past" ? "past" : "cold",
      quoteAmount: intakeKind === "past" ? (parseFloat(String($("intakeAmount").value || "").replace(/[^0-9.]/g, "")) || 0) : 0,
      lanaiOn: intakeKind === "past" && $("intakeLanai") && $("intakeLanai").checked,
      lanaiAmount: intakeKind === "past" && $("intakeLanai") && $("intakeLanai").checked ? (parseFloat(String($("intakeLanaiAmt").value || "").replace(/[^0-9.]/g, "")) || 0) : 0,
      quoteDate: intakeKind === "past" ? ($("intakeQuoteDate").value || "") : "",
      gutterSize: intakeKind === "past" ? (intakeScan.gutterSize || "") : "",
      feet: intakeKind === "past" ? (intakeScan.feet || "") : "",
      hasPhoto: intakeKind === "past" && !!intakePhoto,
      status: "new",
      followUp: "",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      log: []
    };
    var list = loadLeads();
    list.unshift(lead);
    if (!persistLeads(list)) return null;
    if (lead.hasPhoto) saveLeadPhoto(lead.id, intakePhoto);
    renderLeads();
    paintAddedToday();
    return lead;
  }
  function markLeadTexted(id) {
    var list = loadLeads();
    list.forEach(function (e) {
      if (e.id !== id) return;
      e.status = "texted";
      e.textedAt = Date.now();
      e.followUp = tomorrowIso();
      e.updatedAt = Date.now();
      e.log = e.log || [];
      e.log.push({ at: Date.now(), outcome: "texted", note: e.kind === "past" ? "Past quote follow-up" : "Cold text" });
    });
    persistLeads(list);
    renderLeads();
  }
  function openAddLeads(kind) {
    $("toolsDrawer").hidden = true;
    if ($("toolsBtn")) { $("toolsBtn").setAttribute("aria-expanded", "false"); $("toolsBtn").textContent = "More tools"; }
    if (kind === "past" || kind === "cold") {
      intakeKind = kind;
      settings.intakeKind = intakeKind;
      saveSettings();
    }
    $("intakeSource").value = settings.leadSource || "Paper list";
    if ($("intakeState") && !$("intakeState").value) $("intakeState").value = "FL";
    paintIntakeKind();
    paintAddedToday();
    document.querySelectorAll("#leadLangToggle button").forEach(function (b) {
      b.classList.toggle("on", b.dataset.lang === intakeLang);
    });
    openPanel("addLeadsPanel");
    setTimeout(function () {
      if (intakeKind === "past" && $("scanQuoteBtn")) $("scanQuoteBtn").focus();
      else $("intakeName").focus();
    }, 50);
  }
  if ($("pastQuoteHomeBtn")) $("pastQuoteHomeBtn").addEventListener("click", function () { openAddLeads("past"); });
  if ($("addLeadsHomeBtn")) $("addLeadsHomeBtn").addEventListener("click", function () { openAddLeads("cold"); });
  if ($("addLeadsBtn")) $("addLeadsBtn").addEventListener("click", function () { openAddLeads(); });
  if ($("intakeInquiryBtn")) $("intakeInquiryBtn").addEventListener("click", function () {
    if ($("intakeSource")) $("intakeSource").value = "New inquiry";
  });
  if ($("intakePhone")) $("intakePhone").addEventListener("input", function (e) {
    e.target.value = formatPhone(e.target.value);
    var existing = findLeadByPhone(e.target.value);
    if (existing) intakeStatus(existing.status === "optedout" ? "That phone opted out. Do not text them." : "That phone is already in the leads list.", true);
    else intakeStatus("");
  });
  document.querySelectorAll("#leadLangToggle button").forEach(function (b) {
    b.addEventListener("click", function () {
      intakeLang = b.dataset.lang === "es" ? "es" : "en";
      document.querySelectorAll("#leadLangToggle button").forEach(function (x) { x.classList.toggle("on", x === b); });
    });
  });
  if ($("intakeNextBtn")) $("intakeNextBtn").addEventListener("click", function () {
    var lead = saveIntakeLead();
    if (!lead) return;
    clearIntake();
    intakeStatus(lead.kind === "past" ? "Past quote saved. Scan the next one, or tap Back." : "Saved. Next lead.");
  });
  if ($("intakeTextBtn")) $("intakeTextBtn").addEventListener("click", function () {
    if (!phoneKey($("intakePhone").value) || phoneKey($("intakePhone").value).length !== 10) {
      intakeStatus("Add a 10-digit phone before texting.", true);
      $("intakePhone").focus();
      return;
    }
    var lead = saveIntakeLead();
    if (!lead) return;
    if (!window.DeluxQuo) {
      clearIntake();
      intakeStatus("Saved. Texting is not ready, so the lead is in the list.", true);
      return;
    }
    window.DeluxQuo.openText({
      phone: lead.phone,
      kind: lead.kind === "past" ? "Past quote follow-up" : "Cold text",
      record: leadTextRecord(lead),
      template: lead.kind === "past" ? "past" : (/angi/i.test(lead.source || "") ? "angi" : (/new inquiry/i.test(lead.source || "") ? "inquiry" : "cold")),
      lang: lead.lang,
      onSent: function () {
        markLeadTexted(lead.id);
        if (window.DeluxQuo.closeText) window.DeluxQuo.closeText();
        $("addLeadsPanel").hidden = false;
        clearIntake();
        intakeStatus("Text sent. Next lead.");
      },
      onCancel: function () {
        $("addLeadsPanel").hidden = false;
        clearIntake();
        intakeStatus("Saved. Text not sent. Open the lead to text.");
      }
    });
  });
  paintIntakeKind();
  fillColdSettings();
  if ($("settingsBtn")) $("settingsBtn").addEventListener("click", fillColdSettings);
  if ($("coldSaveBtn")) $("coldSaveBtn").addEventListener("click", function () {
    settings.coldEn = $("coldEn").value.trim() || COLD_DEFAULTS.en;
    settings.coldEs = $("coldEs").value.trim() || COLD_DEFAULTS.es;
    saveSettings();
    fillColdSettings();
    $("coldStatus").textContent = "Cold text saved.";
  });
  if ($("followSaveBtn")) $("followSaveBtn").addEventListener("click", function () {
    settings.followEn = $("followEn").value.trim() || FOLLOW_DEFAULTS.en;
    settings.followEs = $("followEs").value.trim() || FOLLOW_DEFAULTS.es;
    saveSettings();
    fillColdSettings();
    $("followStatus").textContent = "Follow-up text saved.";
  });
  document.querySelectorAll("#intakeKindToggle button").forEach(function (b) {
    b.addEventListener("click", function () {
      intakeKind = b.dataset.kind === "past" ? "past" : "cold";
      settings.intakeKind = intakeKind;
      saveSettings();
      paintIntakeKind();
    });
  });
  function scanConfidence(confidence, field) {
    if (confidence == null) return null;
    var value = confidence;
    if (typeof confidence === "object") value = confidence[field];
    if (value == null || value === "") return null;
    value = Number(value);
    if (!isFinite(value)) return null;
    return value > 1 ? value / 100 : value;
  }
  function quoteDateValue(raw) {
    var text = String(raw || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    var m = text.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
    if (!m) return "";
    var year = m[3].length === 2 ? "20" + m[3] : m[3];
    return year + "-" + String(m[1]).padStart(2, "0") + "-" + String(m[2]).padStart(2, "0");
  }
  function fillScannedQuote(fields, confidence) {
    fields = fields || {};
    var map = {
      intakeName: fields.customerName,
      intakePhone: fields.phone,
      intakeAddr: fields.address,
      intakeCity: fields.city,
      intakeState: fields.state || "FL",
      intakeZip: fields.zip,
      intakeAmount: fields.amount,
      intakeQuoteDate: quoteDateValue(fields.quoteDate),
      intakeNotes: fields.notes
    };
    var keys = {
      intakeName: "customerName",
      intakePhone: "phone",
      intakeAddr: "address",
      intakeCity: "city",
      intakeState: "state",
      intakeZip: "zip",
      intakeAmount: "amount",
      intakeQuoteDate: "quoteDate",
      intakeNotes: "notes"
    };
    Object.keys(map).forEach(function (id) {
      if (!$(id)) return;
      var value = map[id] == null ? "" : String(map[id]).trim();
      if (id === "intakePhone" && value) value = formatPhone(value, true);
      if (id === "intakeZip") value = value.replace(/\D/g, "").slice(0, 5);
      if (id === "intakeState") value = (value || "FL").toUpperCase().slice(0, 2);
      if (id === "intakeAmount") value = value.replace(/[^0-9.]/g, "");
      $(id).value = value;
      var conf = scanConfidence(confidence, keys[id]);
      markCheck(id, !value || (conf != null && conf < 0.75));
    });
    var lanaiAmt = fields.lanaiAmount || fields.screenAmount || fields.telaAmount || fields.lanai || "";
    if ($("intakeLanai") && lanaiAmt !== "" && lanaiAmt != null) {
      $("intakeLanai").checked = true;
      if ($("intakeLanaiAmt")) {
        $("intakeLanaiAmt").hidden = false;
        $("intakeLanaiAmt").value = String(lanaiAmt).replace(/[^0-9.]/g, "");
        var lanaiConf = scanConfidence(confidence, "lanaiAmount");
        if (lanaiConf == null) lanaiConf = scanConfidence(confidence, "screenAmount");
        markCheck("intakeLanaiAmt", !$("intakeLanaiAmt").value || (lanaiConf != null && lanaiConf < 0.75));
      }
    }
    intakeScan = { gutterSize: fields.gutterSize || "", feet: fields.feet || "" };
    if ((fields.gutterSize || fields.feet) && $("intakeNotes") && !$("intakeNotes").value) {
      $("intakeNotes").value = [fields.gutterSize ? fields.gutterSize + " inch" : "", fields.feet ? fields.feet + " ft" : ""].filter(Boolean).join(", ");
      markCheck("intakeNotes", true);
    }
  }
  function scanPaperQuote(dataUrl) {
    if ($("scanStatus")) $("scanStatus").hidden = false;
    intakeStatus("");
    if (navigator.onLine === false) {
      if ($("scanStatus")) $("scanStatus").hidden = true;
      intakeStatus("No connection. The photo is saved on this form. Type the quote yourself.");
      return;
    }
    var code = String(settings.aiCode || "");
    fetch("https://delux-render.apps.grok.bot/api/quote/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-delux-code": code },
      body: JSON.stringify({ image: dataUrl })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        return { ok: res.ok, body: body };
      });
    }).then(function (result) {
      if ($("scanStatus")) $("scanStatus").hidden = true;
      if (!result.ok || !result.body || result.body.ok === false || !result.body.fields) {
        intakeStatus("Could not read that quote. The photo is still here. Type the details yourself.");
        return;
      }
      fillScannedQuote(result.body.fields, result.body.confidence);
      intakeStatus("Check the yellow fields, then tap Save past quote.");
    }).catch(function () {
      if ($("scanStatus")) $("scanStatus").hidden = true;
      intakeStatus("Could not read that quote. The photo is still here. Type the details yourself.");
    });
  }
  function takeIntakePhoto(input) {
    var file = input.files && input.files[0];
    if (!file) return;
    compressLeadPhoto(file, 1600, 0.78).then(function (dataUrl) {
      intakePhoto = dataUrl;
      $("intakeThumb").src = dataUrl;
      $("intakeThumb").hidden = false;
      if (intakeKind === "past") scanPaperQuote(dataUrl);
    }).catch(function () { intakeStatus("Couldn't read that photo.", true); });
  }
  if ($("scanQuoteBtn")) $("scanQuoteBtn").addEventListener("click", function () {
    if ($("intakeCam")) $("intakeCam").click();
  });
  if ($("intakeCam")) $("intakeCam").addEventListener("change", function () { takeIntakePhoto(this); });
  if ($("intakeGallery")) $("intakeGallery").addEventListener("change", function () { takeIntakePhoto(this); });
  if ($("intakeLanai")) $("intakeLanai").addEventListener("change", function () {
    if ($("intakeLanaiAmt")) $("intakeLanaiAmt").hidden = !$("intakeLanai").checked;
  });
  ["intakeName", "intakePhone", "intakeAddr", "intakeCity", "intakeState", "intakeZip", "intakeAmount", "intakeQuoteDate", "intakeNotes", "intakeLanaiAmt"].forEach(function (id) {
    if (!$(id)) return;
    $(id).addEventListener("input", function () { markCheck(id, false); });
  });
  if ($("intakeZip")) $("intakeZip").addEventListener("input", function () {
    $("intakeZip").value = $("intakeZip").value.replace(/\D/g, "").slice(0, 5);
  });
  if ($("intakeState")) $("intakeState").addEventListener("input", function () {
    $("intakeState").value = $("intakeState").value.replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 2);
  });
  $("statsBtn").addEventListener("click", function () { renderStats(); openPanel("statsPanel"); });
  $("settingsBtn").addEventListener("click", function () { openPanel("settingsPanel"); });
  if ($("toolsBtn")) $("toolsBtn").addEventListener("click", function () {
    var open = $("toolsDrawer").hidden;
    $("toolsDrawer").hidden = !open;
    $("toolsBtn").setAttribute("aria-expanded", String(open));
    $("toolsBtn").textContent = open ? "Hide tools" : "More tools";
  });
  document.querySelectorAll(".flow [data-jump]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var target = $(btn.getAttribute("data-jump"));
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  function phoneKey(p) {
    var d = String(p || "").replace(/\D/g, "");
    if (d.length === 11 && d.charAt(0) === "1") d = d.slice(1);
    return d;
  }
  function addLead(obj) {
    var list = loadLeads();
    var key = phoneKey(obj.phone);
    if (key) {
      for (var i = 0; i < list.length; i++) {
        if (phoneKey(list[i].phone) === key) return false;
      }
    }
    list.unshift({
      id: uid(),
      name: obj.name || "",
      phone: formatPhone(obj.phone || "", true),
      addr: obj.addr || "",
      city: obj.city || "",
      lat: obj.lat == null ? null : obj.lat,
      lng: obj.lng == null ? null : obj.lng,
      notes: obj.notes || "",
      status: "new",
      followUp: obj.followUp || "",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      log: []
    });
    persistLeads(list);
    return true;
  }
  $("addLeadBtn").addEventListener("click", function () {
    var name = $("leadName").value.trim();
    var phone = $("leadPhone").value;
    if (!name && !phoneKey(phone)) { leadMsg("Add a name or phone first.", true); return; }
    var leadPick = window.DeluxAddress && window.DeluxAddress.pick("leadAddr");
    if (!addLead({ name: name, phone: phone, addr: $("leadAddr").value.trim(), city: $("leadCity").value.trim(), lat: leadPick ? leadPick.lat : null, lng: leadPick ? leadPick.lng : null })) {
      leadMsg("That phone is already in the leads list.", true); return;
    }
    $("leadName").value = $("leadPhone").value = $("leadAddr").value = $("leadCity").value = "";
    leadMsg("Lead saved.");
    renderLeads();
  });
  function parseLeadLines(text) {
    var rows = [];
    String(text || "").split(/\r?\n/).forEach(function (line) {
      line = line.trim();
      if (!line) return;
      var parts = line.split(/,|\t|;/).map(function (p) { return p.trim().replace(/^"|"$/g, ""); });
      if (/^name$/i.test(parts[0]) && /phone/i.test(parts[1] || "")) return;
      var phone = "", name = "", addr = "";
      parts.forEach(function (p) {
        if (!phone && p.replace(/\D/g, "").length >= 10) phone = p;
        else if (!name) name = p;
        else addr = addr ? addr + ", " + p : p;
      });
      if (!name && !phone) name = line;
      rows.push({ name: name, phone: phone, addr: addr });
    });
    return rows;
  }
  $("importLeadsBtn").addEventListener("click", function () {
    var rows = parseLeadLines($("leadPaste").value);
    var added = 0, skipped = 0;
    rows.forEach(function (r) {
      if (addLead(r)) added++; else skipped++;
    });
    $("leadPaste").value = "";
    leadMsg("Imported " + added + (skipped ? " · skipped " + skipped + " duplicates" : "") + ".");
    renderLeads();
  });
  $("leadSearch").addEventListener("input", function (e) { leadSearch = e.target.value; renderLeads(); });
  document.querySelectorAll("#leadFilters button").forEach(function (b) {
    b.addEventListener("click", function () { leadFilter = b.dataset.filter; renderLeads(); });
  });

  function renderLeads() {
    var list = loadLeads();
    var openCount = list.filter(function (e) { return e.status !== "not" && e.status !== "quoted" && e.status !== "optedout"; }).length;
    $("leadsBadge").textContent = openCount;
    document.querySelectorAll("#leadFilters button").forEach(function (b) {
      b.classList.toggle("on", b.dataset.filter === leadFilter);
    });
    var q = leadSearch.trim().toLowerCase();
    var shown = list.filter(function (e) {
      var blob = [e.name, e.phone, e.addr, e.city, e.notes].join(" ");
      if (!matchesSearch(blob, q)) return false;
      if (e.status === "optedout" && leadFilter !== "all") return false;
      if (leadFilter === "due") return !!dueKind(e.followUp) && !leadClosed(e);
      if (leadFilter === "open") return e.status !== "not" && e.status !== "quoted" && e.status !== "optedout";
      if (leadFilter === "appt") return e.status === "appointment";
      if (leadFilter === "queue") return !!e.textedAt && e.status !== "not" && e.status !== "quoted" && e.status !== "ready" && e.status !== "appointment" && e.status !== "optedout";
      if (leadFilter === "older") {
        var created = Number(e.createdAt) || 0;
        return created > 0 && Date.now() - created >= 30 * 24 * 60 * 60 * 1000 && e.status !== "not" && e.status !== "quoted" && e.status !== "optedout" && e.status !== "scheduled" && e.status !== "ready";
      }
      return e.status !== "optedout" || leadFilter === "all";
    }).sort(function (a, b) {
      if (leadFilter !== "queue") return 0;
      return (a.textedAt || 0) - (b.textedAt || 0);
    });
    if (!shown.length) {
      var empty = "No leads yet. Tap Add leads, or New past quote on the home screen.";
      if (list.length && leadFilter === "queue") empty = "No one to call yet. Text a lead first, then they show up here.";
      else if (list.length) empty = "Nothing in this filter.";
      $("leadList").innerHTML = '<div class="saved-empty">' + empty + "</div>";
      renderDueStrip();
      return;
    }
    $("leadList").innerHTML = shown.map(function (e) {
      var tel = telHref(e.phone);
      var due = dueKind(e.followUp);
      var past = e.kind === "past";
      var amount = past && e.quoteAmount ? moneySmart(e.quoteAmount) : "";
      var place = leadPlace(e);
      var where = e.fullAddr || [e.addr, e.city].filter(Boolean).join(", ");
      var edit = editingLeadId === e.id ? (
        '<div class="lead-edit">' +
          '<input type="text" data-lead-name="' + e.id + '" placeholder="Name" value="' + escHtml(e.name || "") + '" />' +
          '<input type="tel" data-lead-phone="' + e.id + '" placeholder="Phone" value="' + escHtml(e.phone || "") + '" />' +
          '<input type="text" data-lead-addr="' + e.id + '" placeholder="Street address" value="' + escHtml(e.addr || "") + '" />' +
          '<input type="text" data-lead-city="' + e.id + '" placeholder="City" value="' + escHtml(place.city || "") + '" />' +
          '<input type="text" data-lead-state="' + e.id + '" placeholder="State" maxlength="2" value="' + escHtml(place.state || "FL") + '" />' +
          '<input type="text" data-lead-zip="' + e.id + '" placeholder="Zip" inputmode="numeric" maxlength="5" value="' + escHtml(place.zip || "") + '" />' +
          (past ? '<input type="text" data-lead-amount="' + e.id + '" placeholder="Quote amount" inputmode="decimal" value="' + escHtml(e.quoteAmount ? String(e.quoteAmount) : "") + '" />' : "") +
          (past ? '<label class="quo-toggle"><input type="checkbox" data-lead-lanai="' + e.id + '"' + (e.lanaiOn ? " checked" : "") + " /> Lanai screen also quoted</label>" : "") +
          (past ? '<input type="text" data-lead-lanaiamt="' + e.id + '" placeholder="Lanai screen amount ($)" inputmode="decimal" value="' + escHtml(e.lanaiAmount ? String(e.lanaiAmount) : "") + '"' + (e.lanaiOn ? "" : " hidden") + " />" : "") +
          (past ? '<input type="date" data-lead-quotedate="' + e.id + '" value="' + escHtml(e.quoteDate || "") + '" />' : "") +
          '<input type="text" data-lead-note="' + e.id + '" placeholder="Notes" value="' + escHtml(e.notes || "") + '" />' +
          '<button type="button" class="save-est" data-lead-save="' + e.id + '">Save changes</button>' +
        "</div>"
      ) : "";
      var more = '<button type="button" class="overflow-btn" data-lead-more="' + e.id + '" aria-expanded="false">More</button>' +
        '<div class="overflow-menu" id="leadMore-' + e.id + '" hidden>' +
          '<button type="button" data-lead-edit="' + e.id + '">Edit</button>' +
          '<button type="button" class="act-copy" data-lead-act="schedule" data-id="' + e.id + '">Schedule</button>' +
          '<button type="button" data-lead-act="optedout" data-id="' + e.id + '">Opted out</button>' +
          '<button type="button" class="act-copy del" data-lead-act="delete" data-id="' + e.id + '">Delete</button>' +
        "</div>";
      if (leadFilter === "queue") {
        var textedWhen = e.textedAt ? new Date(e.textedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
        return '<div class="lead-card" id="lead-' + e.id + '">' +
          '<div class="saved-top"><div class="saved-name">' + escHtml(e.name || "No name") +
            '<span class="status-chip">' + leadStatusLabel(e.status) + "</span>" +
            (past ? '<span class="past-tag">Past quote' + (amount ? " · " + amount : "") + "</span>" : "") +
          "</div></div>" +
          '<div class="saved-meta">' + escHtml([formatPhone(e.phone, true), where, e.quoteDate ? "Quoted " + fmtDate(e.quoteDate) : "", textedWhen ? "Texted " + textedWhen : ""].filter(Boolean).join(" · ")) + "</div>" +
          (past && e.hasPhoto ? '<img class="quote-thumb" data-lead-photo="' + e.id + '" alt="Paper quote" />' : "") +
          edit +
          '<div class="queue-actions">' +
            (tel ? '<button type="button" class="act-call" data-lead-call="' + e.id + '">Call</button>' : "") +
            (tel ? '<button type="button" class="act-text" data-lead-text="' + e.id + '">Text</button>' : "") +
            '<button type="button" data-lead-act="noanswer" data-id="' + e.id + '">No answer</button>' +
            (past ? '<button type="button" data-lead-act="questions" data-id="' + e.id + '">Has questions</button>' : "") +
            '<button type="button" data-lead-act="callback" data-id="' + e.id + '">Callback</button>' +
            '<button type="button" data-lead-act="not" data-id="' + e.id + '">Not interested</button>' +
            (past
              ? '<button type="button" data-lead-act="ready" data-id="' + e.id + '">Ready</button>'
              : '<button type="button" data-lead-act="quote" data-id="' + e.id + '">Set appointment</button>') +
          "</div>" + more + "</div>";
      }
      var log = (e.log || []).slice(-4).map(function (row) {
        var when = new Date(row.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
        return "<div>" + escHtml(when + " · " + leadStatusLabel(row.outcome) + (row.note ? " · " + row.note : "")) + "</div>";
      }).join("");
      return '<div class="lead-card" id="lead-' + e.id + '">' +
        '<div class="saved-top"><div class="saved-name">' + escHtml(e.name || "No name") +
          '<span class="status-chip">' + leadStatusLabel(e.status) + "</span>" +
          (past ? '<span class="past-tag">Past quote' + (amount ? " · " + amount : "") + "</span>" : "") +
          (due ? '<span class="chip-due' + (due === "today" ? " today" : "") + '">' + (due === "today" ? "Due today" : "Overdue") + "</span>" : "") +
        "</div></div>" +
        '<div class="saved-meta">' + escHtml([formatPhone(e.phone, true), where, e.quoteDate ? "Quoted " + fmtDate(e.quoteDate) : ""].filter(Boolean).join(" · ")) + "</div>" +
        (past && e.hasPhoto ? '<img class="quote-thumb" data-lead-photo="' + e.id + '" alt="Paper quote" />' : "") +
        edit +
        (editingLeadId === e.id ? '<button type="button" class="addr-locate" data-lead-locate="' + e.id + '">Use my location</button>' : "") +
        '<div class="saved-actions">' +
          (tel ? '<button type="button" class="act-call" data-lead-call="' + e.id + '">Call</button>' +
                 '<button type="button" class="act-text" data-lead-text="' + e.id + '">Text</button>'
               : '<span class="act-call act-off">Call</span><span class="act-text act-off">Text</span>') +
          '<button type="button" class="act-load" data-lead-act="quote" data-id="' + e.id + '">Make quote</button>' +
          more +
        "</div>" +
        '<div class="outcome-row">' +
          '<button type="button" data-lead-act="noanswer" data-id="' + e.id + '"' + (e.status === "noanswer" ? ' class="on"' : "") + ">No answer</button>" +
          '<button type="button" data-lead-act="voicemail" data-id="' + e.id + '"' + (e.status === "voicemail" ? ' class="on"' : "") + ">Left voicemail</button>" +
          '<button type="button" data-lead-act="callback" data-id="' + e.id + '"' + (e.status === "callback" ? ' class="on"' : "") + ">Callback</button>" +
          '<button type="button" data-lead-act="not" data-id="' + e.id + '"' + (e.status === "not" ? ' class="on"' : "") + ">Not interested</button>" +
          '<button type="button" data-lead-act="appointment" data-id="' + e.id + '"' + (e.status === "appointment" ? ' class="on"' : "") + ">Appointment set</button>" +
        "</div>" +
        '<div class="follow"><label>Follow up</label><input type="date" data-lead-follow="' + e.id + '" value="' + escHtml(e.followUp || "") + '" /></div>' +
        (log ? '<div class="log">' + log + "</div>" : "") +
      "</div>";
    }).join("");
    if (window.DeluxAddress && window.DeluxAddress.bindLeadInputs) window.DeluxAddress.bindLeadInputs();
    document.querySelectorAll("#leadList img[data-lead-photo]").forEach(function (img) {
      loadLeadPhoto(img.dataset.leadPhoto).then(function (src) {
        if (src) img.src = src;
        else img.hidden = true;
      });
    });
    renderDueStrip();
  }
  function saveLeadEdit(id) {
    var list = loadLeads();
    var card = null;
    list.forEach(function (e) {
      if (e.id !== id) return;
      card = e;
      var name = document.querySelector('input[data-lead-name="' + id + '"]');
      var phone = document.querySelector('input[data-lead-phone="' + id + '"]');
      var addr = document.querySelector('input[data-lead-addr="' + id + '"]');
      var city = document.querySelector('input[data-lead-city="' + id + '"]');
      var state = document.querySelector('input[data-lead-state="' + id + '"]');
      var zip = document.querySelector('input[data-lead-zip="' + id + '"]');
      var amount = document.querySelector('input[data-lead-amount="' + id + '"]');
      var quoteDate = document.querySelector('input[data-lead-quotedate="' + id + '"]');
      var note = document.querySelector('input[data-lead-note="' + id + '"]');
      if (name) e.name = name.value.trim();
      if (phone) e.phone = formatPhone(phone.value, true);
      if (addr) e.addr = addr.value.trim();
      if (city) e.cityName = city.value.trim();
      if (state) e.state = (state.value.trim().toUpperCase() || "FL");
      if (zip) e.zip = zip.value.replace(/\D/g, "").slice(0, 5);
      e.city = cityLineOf(e.cityName, e.state, e.zip);
      e.fullAddr = combinedAddress(e.addr, e.cityName, e.state, e.zip);
      if (amount) e.quoteAmount = parseFloat(String(amount.value || "").replace(/[^0-9.]/g, "")) || 0;
      var lanai = document.querySelector('input[data-lead-lanai="' + id + '"]');
      var lanaiAmt = document.querySelector('input[data-lead-lanaiamt="' + id + '"]');
      if (lanai) e.lanaiOn = !!lanai.checked;
      if (lanaiAmt) e.lanaiAmount = e.lanaiOn ? (parseFloat(String(lanaiAmt.value || "").replace(/[^0-9.]/g, "")) || 0) : 0;
      if (quoteDate) e.quoteDate = quoteDate.value || "";
      if (note) e.notes = note.value;
      var pick = window.DeluxAddress && window.DeluxAddress.pick(id);
      if (pick && e.addr === pick.street) { e.lat = pick.lat; e.lng = pick.lng; }
      else if (addr && (!pick || e.addr !== pick.street)) { e.lat = e.lat; }
      e.updatedAt = Date.now();
    });
    if (!card) return;
    persistLeads(list);
  }
  $("leadList").addEventListener("change", function (ev) {
    var follow = ev.target.closest ? ev.target.closest("input[data-lead-follow]") : null;
    var editField = ev.target.closest ? ev.target.closest("input[data-lead-name], input[data-lead-phone], input[data-lead-addr], input[data-lead-city], input[data-lead-state], input[data-lead-zip], input[data-lead-amount], input[data-lead-lanai], input[data-lead-lanaiamt], input[data-lead-quotedate], input[data-lead-note]") : null;
    var list = loadLeads();
    if (editField) {
      var leadId = editField.dataset.leadName || editField.dataset.leadPhone || editField.dataset.leadAddr || editField.dataset.leadCity || editField.dataset.leadState || editField.dataset.leadZip || editField.dataset.leadAmount || editField.dataset.leadQuotedate || editField.dataset.leadNote;
      saveLeadEdit(leadId);
      return;
    }
    if (follow) {
      list.forEach(function (e) { if (e.id === follow.dataset.leadFollow) { e.followUp = follow.value || ""; e.updatedAt = Date.now(); } });
      persistLeads(list); renderLeads();
    }
  });
  $("leadList").addEventListener("click", function (ev) {
    var call = ev.target.closest ? ev.target.closest("button[data-lead-call]") : null;
    if (call) {
      var leadCall = null;
      loadLeads().forEach(function (e) { if (e.id === call.dataset.leadCall) leadCall = e; });
      if (leadCall && window.DeluxQuo) window.DeluxQuo.openCall(leadCall.phone);
      if (leadCall) clearFollowUpsForPhone(leadCall.phone, "Called");
      return;
    }
    var leadText = ev.target.closest ? ev.target.closest("button[data-lead-text]") : null;
    if (leadText) {
      var leadRow = null;
      loadLeads().forEach(function (e) { if (e.id === leadText.dataset.leadText) leadRow = e; });
      if (leadRow && leadRow.status === "optedout") {
        leadMsg("This person opted out. Do not text them.", true);
        return;
      }
      if (leadRow && window.DeluxQuo) {
        window.DeluxQuo.openText({
          phone: leadRow.phone,
          kind: "Lead text",
          record: leadTextRecord(leadRow),
          onSent: function () { clearFollowUpsForPhone(leadRow.phone, "Text sent"); }
        });
      }
      return;
    }
    var editLead = ev.target.closest ? ev.target.closest("button[data-lead-edit]") : null;
    if (editLead) {
      editingLeadId = editLead.dataset.leadEdit;
      renderLeads();
      return;
    }
    var saveLeadBtn = ev.target.closest ? ev.target.closest("button[data-lead-save]") : null;
    if (saveLeadBtn) {
      saveLeadEdit(saveLeadBtn.dataset.leadSave);
      editingLeadId = null;
      renderLeads();
      leadMsg("Lead updated.");
      return;
    }
    var moreLead = ev.target.closest ? ev.target.closest("button[data-lead-more]") : null;
    if (moreLead) {
      var leadMenu = document.getElementById("leadMore-" + moreLead.dataset.leadMore);
      if (leadMenu) {
        leadMenu.hidden = !leadMenu.hidden;
        moreLead.setAttribute("aria-expanded", String(!leadMenu.hidden));
      }
      return;
    }
    var btn = ev.target.closest ? ev.target.closest("button[data-lead-act]") : null;
    if (!btn) return;
    var list2 = loadLeads();
    var e = null;
    for (var i = 0; i < list2.length; i++) if (list2[i].id === btn.dataset.id) e = list2[i];
    if (!e) return;
    var act = btn.dataset.leadAct;
    if (act === "schedule") {
      if (window.deluxScheduleLead) window.deluxScheduleLead(e);
      return;
    }
    if (act === "delete") {
      pendingDeleteId = e.id;
      $("leadDeleteText").textContent = e.kind === "past" ? "Delete this past quote?" : "Delete this lead?";
      $("leadDeleteModal").hidden = false;
      return;
    }
    if (act === "quote" || act === "ready") {
      blankQuote();
      cust.name = e.name || "";
      cust.phone = e.phone || "";
      cust.addr = e.addr || "";
      cust.city = e.city || "";
      cust.lat = e.lat == null ? null : e.lat;
      cust.lng = e.lng == null ? null : e.lng;
      fillCustFields();
      if (act === "ready" && Number(e.quoteAmount) > 0) {
        state.priceCustom = true;
        state.priceCustomAmt = cents(Number(e.quoteAmount));
      }
      if (act === "ready" && e.lanaiOn) {
        state.screenOn = true;
        state.override = true;
        state.overrideAmt = cents(Number(e.lanaiAmount) || 0);
      }
      e.status = act === "ready" ? "ready" : "quoted";
      e.updatedAt = Date.now();
      e.log = e.log || [];
      e.log.push({ at: Date.now(), outcome: e.status, note: act === "ready" ? "Ready — opened estimate" : "" });
      persistLeads(list2);
      closePanel("leadsPanel");
      render();
      saveDraft();
      jumpCustomer();
      return;
    }
    if (act === "questions") {
      var note = window.prompt("What questions do they have?", e.notes || "");
      if (note == null) return;
      e.notes = String(note).trim();
      e.status = "questions";
      e.updatedAt = Date.now();
      e.log = e.log || [];
      e.log.push({ at: Date.now(), outcome: "questions", note: e.notes });
      persistLeads(list2);
      renderLeads();
      return;
    }
    e.status = act;
    e.updatedAt = Date.now();
    e.log = e.log || [];
    e.log.push({ at: Date.now(), outcome: act, note: "" });
    if (act === "callback" && !e.followUp) e.followUp = todayIso();
    if (act === "noanswer" && e.textedAt) e.status = "texted";
    if (act === "optedout") e.followUp = "";
    if (act === "noanswer" || act === "voicemail" || act === "callback" || act === "not" || act === "appointment" || act === "questions") {
      if (dueKind(e.followUp)) e.followUp = "";
    }
    persistLeads(list2);
    renderLeads();
  });

  function showLeadUndo(lead) {
    deletedLead = lead;
    if ($("leadUndoText")) $("leadUndoText").textContent = (lead.kind === "past" ? "Past quote" : "Lead") + " deleted.";
    if ($("leadUndoBar")) $("leadUndoBar").hidden = false;
    if (deletedLeadTimer) clearTimeout(deletedLeadTimer);
    deletedLeadTimer = setTimeout(function () {
      if (deletedLead && deletedLead.hasPhoto) deleteLeadPhoto(deletedLead.id);
      deletedLead = null;
      if ($("leadUndoBar")) $("leadUndoBar").hidden = true;
    }, 8000);
  }
  if ($("leadDeleteCancel")) $("leadDeleteCancel").addEventListener("click", function () {
    pendingDeleteId = null;
    $("leadDeleteModal").hidden = true;
  });
  if ($("leadDeleteConfirm")) $("leadDeleteConfirm").addEventListener("click", function () {
    var id = pendingDeleteId;
    pendingDeleteId = null;
    $("leadDeleteModal").hidden = true;
    if (!id) return;
    var list = loadLeads();
    var gone = null;
    list.forEach(function (e) { if (e.id === id) gone = e; });
    if (!gone) return;
    persistLeads(list.filter(function (e) { return e.id !== id; }));
    if (editingLeadId === id) editingLeadId = null;
    renderLeads();
    showLeadUndo(gone);
    if ($("leadsPanel")) $("leadsPanel").hidden = true;
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  if ($("leadUndoBtn")) $("leadUndoBtn").addEventListener("click", function () {
    if (!deletedLead) return;
    var list = loadLeads();
    list.unshift(deletedLead);
    persistLeads(list);
    deletedLead = null;
    if (deletedLeadTimer) clearTimeout(deletedLeadTimer);
    if ($("leadUndoBar")) $("leadUndoBar").hidden = true;
    renderLeads();
  });

  function renderStats() {
    var list = loadSaved();
    var quotes = list.length;
    var sold = list.filter(function (e) { return e.status === "sold"; });
    var soldN = sold.length;
    var totalSold = sold.reduce(function (s, e) { return s + (e.grand || 0); }, 0);
    var commission = cents(totalSold * 0.10);
    var close = quotes ? Math.round(soldN / quotes * 100) : 0;
    var boxes = [
      [quotes, "Quotes made"],
      [soldN, "Sold"],
      [close + "%", "Close rate"],
      [money(totalSold), "Total sold"]
    ];
    if (!state.hideCut) boxes.push([moneySmart(commission), "Commission earned"]);
    var pastLeads = loadLeads().filter(function (e) { return e.kind === "past" && e.textedAt; });
    var soldPhones = {};
    list.forEach(function (e) {
      if (e.status === "sold" || e.status === "scheduled" || e.status === "completed") {
        var key = phoneKey(e.cust && e.cust.phone);
        if (key) soldPhones[key] = true;
      }
    });
    var pastSold = pastLeads.filter(function (e) { return soldPhones[phoneKey(e.phone)]; }).length;
    boxes.push([pastLeads.length, "Past quotes followed up"]);
    boxes.push([pastSold, "Past quotes sold"]);
    $("statGrid").innerHTML = boxes.map(function (b) {
      return '<div class="box"><div class="n">' + b[0] + '</div><div class="l">' + b[1] + "</div></div>";
    }).join("");
  }

  function fillAiSettings() {
    if ($("aiUrl")) $("aiUrl").value = settings.aiUrl || "";
    if ($("aiCode")) $("aiCode").value = settings.aiCode || "";
  }
  function saveAiSettings() {
    settings.aiUrl = String(($("aiUrl") && $("aiUrl").value) || "").trim();
    settings.aiCode = cleanAiCode(($("aiCode") && $("aiCode").value) || "");
    if ($("aiCode")) $("aiCode").value = settings.aiCode;
    saveSettings();
    if (window.DeluxPreview && window.DeluxPreview.refreshAi) window.DeluxPreview.refreshAi();
  }
  fillAiSettings();
  if ($("aiUrl")) $("aiUrl").addEventListener("change", saveAiSettings);
  if ($("aiCode")) $("aiCode").addEventListener("change", saveAiSettings);
  if ($("aiTestBtn")) $("aiTestBtn").addEventListener("click", function () {
    saveAiSettings();
    var status = $("aiStatus");
    var base = String(settings.aiUrl || "").replace(/\/+$/, "");
    if (!base || !settings.aiCode) {
      status.textContent = "Enter the API URL and access code first.";
      return;
    }
    status.textContent = "Checking…";
    fetch(base + "/api/health", { method: "GET" }).then(function (res) {
      return res.json().then(function (body) {
        if (!(res.ok && body && body.ok)) {
          status.textContent = "The server answered, but it is not ready.";
          return null;
        }
        return fetch(base + "/api/render", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-delux-code": settings.aiCode },
          body: "{}"
        });
      });
    }).then(function (res) {
      if (!res) return;
      if (res.status === 401) status.textContent = "Server reached, but the access code was not accepted.";
      else status.textContent = "Connected. The access code was accepted.";
    }).catch(function () {
      status.textContent = navigator.onLine === false ? "No connection. Try again when the phone is online." : "Could not reach the AI render service.";
    });
  });
  if ($("aiCodeEye")) $("aiCodeEye").addEventListener("click", function () {
    var input = $("aiCode");
    var hide = input.type === "text";
    input.type = hide ? "password" : "text";
    $("aiCodeEye").textContent = hide ? "Show" : "Hide";
    $("aiCodeEye").setAttribute("aria-pressed", String(hide));
  });
  $("settingsBtn").addEventListener("click", fillAiSettings);
  function applyFormulaOpen() {
    var open = !!settings.formulaOpen;
    if ($("formulaCard")) $("formulaCard").hidden = !open;
    if ($("formulaToggle")) {
      $("formulaToggle").setAttribute("aria-expanded", String(open));
      $("formulaToggle").textContent = open ? "Hide pricing" : "Pricing";
    }
  }
  applyFormulaOpen();
  if ($("formulaToggle")) $("formulaToggle").addEventListener("click", function () {
    settings.formulaOpen = !settings.formulaOpen;
    saveSettings();
    applyFormulaOpen();
  });

  /* --- settings / backup --- */
  function setRate7(v) {
    settings.rate7 = clamp(Math.round(v * 2) / 2, 5, 15);
    $("rate7").value = settings.rate7;
    saveSettings();
    if (state.size === 7) { buildTable(); render(); }
  }
  $("rate7").value = settings.rate7;
  bindHold("rate7Minus", function () { setRate7(settings.rate7 - 0.5); });
  bindHold("rate7Plus", function () { setRate7(settings.rate7 + 0.5); });
  $("rate7").addEventListener("change", function () { setRate7(parseFloat($("rate7").value) || 7); });

  function backupPayload() {
    return {
      version: 2,
      exportedAt: Date.now(),
      settings: settings,
      estimates: loadSaved(),
      leads: loadLeads(),
      seq: readJson(SEQ_KEY, 1),
      draft: snapshotDraft()
    };
  }
  function downloadBackup() {
    var ready = window.deluxBackupExtra ? window.deluxBackupExtra(backupPayload()) : Promise.resolve(backupPayload());
    return Promise.resolve(ready).then(function (payload) {
      var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      downloadBlob(blob, "Delux-Gutters-Backup-" + todayIso() + ".json");
      backupMsg("Backup downloaded.");
      return blob;
    });
  }
  $("backupBtn").addEventListener("click", function () { downloadBackup(); });
  $("shareBackupBtn").addEventListener("click", function () {
    var ready = window.deluxBackupExtra ? window.deluxBackupExtra(backupPayload()) : Promise.resolve(backupPayload());
    Promise.resolve(ready).then(function (payload) {
      var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      var file = null;
      try { file = new File([blob], "Delux-Gutters-Backup-" + todayIso() + ".json", { type: "application/json" }); } catch (e) {}
      if (file && navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
        navigator.share({ files: [file], title: "Delux Gutters backup" }).catch(function () {});
      } else downloadBackup();
    });
  });
  function mergeById(existing, incoming) {
    var map = {};
    existing.forEach(function (e) { if (e && e.id) map[e.id] = e; });
    var added = 0, updated = 0;
    (incoming || []).forEach(function (e) {
      if (!e || !e.id) return;
      if (!map[e.id]) { map[e.id] = e; added++; }
      else {
        var a = map[e.id].updatedAt || map[e.id].savedAt || 0;
        var b = e.updatedAt || e.savedAt || 0;
        if (b > a) { map[e.id] = e; updated++; }
      }
    });
    return { list: Object.keys(map).map(function (k) { return map[k]; }), added: added, updated: updated };
  }
  $("restoreFile").addEventListener("change", function (ev) {
    var file = ev.target.files && ev.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(reader.result);
        var estIn = Array.isArray(data) ? data : (data.estimates || []);
        var leadIn = data.leads || [];
        var m1 = mergeById(loadSaved(), estIn.map(migrateEstimate).filter(Boolean));
        persistSaved(m1.list);
        var m2 = mergeById(loadLeads(), leadIn);
        persistLeads(m2.list);
        if (data.settings) {
          settings = Object.assign({}, settings, data.settings);
          settings.rate6 = 7;
          saveSettings();
          $("rate7").value = settings.rate7;
          fillAiSettings();
          applyFormulaOpen();
          refreshDefaultDisc();
        }
        if (data.seq) {
          var cur = parseInt(readJson(SEQ_KEY, 1), 10) || 1;
          writeJson(SEQ_KEY, Math.max(cur, parseInt(data.seq, 10) || 1));
        }
        var done = function () {
          backupMsg("Restored · estimates +" + m1.added + " · leads +" + m2.added + ".");
          renderSaved(); renderLeads(); renderStats();
        };
        if (window.deluxRestoreExtra) Promise.resolve(window.deluxRestoreExtra(data)).then(done, done);
        else done();
      } catch (e) {
        backupMsg("That file isn't a Delux backup.", true);
      }
      ev.target.value = "";
    };
    reader.readAsText(file);
  });

  function paintPriceChip(c) {
    var chip = $("priceChip");
    if (!chip) return;
    if (!state.priceCustom) { chip.hidden = true; return; }
    chip.hidden = false;
    chip.textContent = "Custom price · Reset to " + money(c.calcRegular);
  }
  function openPriceModal() {
    var c = calc();
    var prefill = state.priceCustom ? state.priceCustomAmt : c.calcRegular;
    $("priceCustomInput").value = String(prefill);
    $("priceCalcNote").textContent = "Calculated price is " + money(c.calcRegular) + ".";
    $("priceModal").hidden = false;
    setTimeout(function () { $("priceCustomInput").focus(); $("priceCustomInput").select(); }, 50);
  }
  function saveCustomPrice() {
    var raw = String($("priceCustomInput").value || "").replace(/[^0-9.]/g, "");
    var n = parseFloat(raw);
    if (!isFinite(n) || n < 0) {
      $("priceCalcNote").textContent = "Type a price, then tap Save.";
      return;
    }
    state.priceCustom = true;
    state.priceCustomAmt = cents(n);
    $("priceModal").hidden = true;
    render();
    saveDraft();
  }
  if ($("grandAmt")) $("grandAmt").addEventListener("click", openPriceModal);
  if ($("barTotal")) $("barTotal").addEventListener("click", openPriceModal);
  if ($("priceChip")) $("priceChip").addEventListener("click", function () {
    state.priceCustom = false;
    state.priceCustomAmt = 0;
    render();
    saveDraft();
  });
  if ($("priceCancelBtn")) $("priceCancelBtn").addEventListener("click", function () { $("priceModal").hidden = true; });
  if ($("priceSaveBtn")) $("priceSaveBtn").addEventListener("click", saveCustomPrice);

  function render(keepFocus) {
    if (state.mode === "runs") syncFromRuns();
    var c = calc();
    var rate = c.rate;

    $("formulaSub").textContent = (state.size === 7 ? "7″" : "6″") +
      " seamless · corners internal only · downspout 11 ft (two-story 22 ft)";
    $("formulaRate").textContent = "$" + rate;
    $("size7Warn").hidden = state.size !== 7;
    document.querySelectorAll("#sizeSeg button").forEach(function (b) {
      var on = +b.dataset.size === state.size;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });

    document.querySelectorAll("#modeSeg button").forEach(function (b) {
      var on = b.dataset.mode === state.mode;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });
    $("totalMode").hidden = state.mode !== "total";
    $("runsMode").hidden = state.mode !== "runs";
    if (state.mode === "runs") {
      $("runsSummary").textContent =
        runs.length + (runs.length === 1 ? " run" : " runs") + " = " + fmtFt(runsSum()) +
        " ft gutter · " + state.corners + (state.corners === 1 ? " corner" : " corners") +
        " · " + state.drops + (state.drops === 1 ? " downspout" : " downspouts");
      $("runsSummarySub").textContent = !runs.length
        ? "Roll wall 1 corner to corner, type the feet, tap Add run."
        : (runsSum() !== state.gutter
            ? "Quote + sheet use " + state.gutter + " ft (nearest whole foot). Next wall: roll it, type the feet, tap Add run."
            : "Next wall: roll it, type the feet, tap Add run.");
      $("addRunBtn").textContent = editingRun >= 0 ? "Save run " + (editingRun + 1) : "+ Add run";
      $("cornerHereBtn").textContent = "+ Corner" + (state.corners ? " · " + state.corners : "");
      $("dropHereBtn").textContent = "+ Downspout here" + (state.drops ? " · " + state.drops : "");
      $("undoRunBtn").disabled = !runs.length;
      $("clearRunsBtn").disabled = !runs.length;
      $("runsList").innerHTML = runs.length ? runs.map(function (v, i) {
        return '<div class="run-chip' + (i === editingRun ? " editing" : "") + '">' +
          '<button type="button" class="main" data-act="edit" data-i="' + i + '" aria-label="Edit run ' + (i + 1) + ", " + fmtFt(v) + ' feet">' +
          "Run " + (i + 1) + " — " + fmtFt(v) + " ft<small>tap to fix</small></button>" +
          '<button type="button" class="del" data-act="del" data-i="' + i + '" aria-label="Delete run ' + (i + 1) + '">×</button></div>';
      }).join("")
        : '<div class="runs-empty">No walls yet. Roll the first wall, type the feet, then tap Add run.</div>';
    }
    if (!keepFocus || document.activeElement !== $("gutter")) $("gutter").value = state.gutter;
    if (!keepFocus || document.activeElement !== $("corners")) $("corners").value = state.corners;
    if (!keepFocus || document.activeElement !== $("drops")) $("drops").value = state.drops;
    if (!keepFocus || document.activeElement !== $("lanaiL")) $("lanaiL").value = state.lanaiL;
    if (!keepFocus || document.activeElement !== $("lanaiW")) $("lanaiW").value = state.lanaiW;
    if (!keepFocus || document.activeElement !== $("screenRate")) $("screenRate").value = state.screenRate;
    if (!keepFocus || document.activeElement !== $("tela")) $("tela").value = c.tela;

    $("screenToggle").setAttribute("aria-checked", String(state.screenOn));
    $("diffToggle").setAttribute("aria-checked", String(state.diff));
    $("smallToggle").setAttribute("aria-checked", String(state.small));
    $("smallWarn").classList.toggle("show", state.small);
    $("smallScreenWarn").classList.toggle("show", state.screenOn && !state.override && c.sqft > 0 && c.sqft < 100);
    $("screenBox").classList.toggle("off", !state.screenOn);
    $("screenTotal").textContent = money(state.override && state.screenOn ? c.tela : c.screenCalc);
    $("screenEq").textContent = state.override && state.screenOn
      ? "owner's exact tela — size math overridden"
      : state.lanaiL + " × " + state.lanaiW + " ft = " + c.sqft + " sq ft × $" + state.screenRate +
        (state.screenOn ? "" : " — not added yet");
    $("sizeNote").textContent = "Tap to load — priced at $" + state.screenRate + "/sq ft.";
    document.querySelectorAll("#sizeChips button").forEach(function (b) {
      var l = +b.dataset.l, w = +b.dataset.w;
      b.innerHTML = l + " × " + w + " ft<small>" + (l * w) + " sq ft · " + money(round10(l * w * state.screenRate)) + "</small>";
      var on = state.screenOn && !state.override && l === state.lanaiL && w === state.lanaiW;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });

    $("cornerNote").textContent = state.mode === "runs"
      ? "Tap + Corner as you walk. +1 ft each, in the price only — sheet shows " + fmtFt(state.gutter) + " Linear Feet."
      : "+1 ft each, in the price only — sheet shows " + fmtFt(state.gutter) + " Linear Feet.";
    var dropWord = state.drops === 1 ? "drop" : "drops";
    $("dropNote").textContent = state.stories === 2
      ? state.drops + " " + dropWord + " × 2 connections × 11 ft = " + c.downFt + " ft of downspout"
      : state.drops + " " + dropWord + " × 11 ft = " + c.downFt + " ft of downspout";
    document.querySelectorAll("#storySeg button").forEach(function (b) {
      var on = +b.dataset.v === state.stories;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });
    document.querySelectorAll("#gChips button").forEach(function (b) {
      var on = +b.dataset.v === state.gutter;
      b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on));
    });
    document.querySelectorAll("#dChips button").forEach(function (b) {
      var on = +b.dataset.v === state.drops;
      b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on));
    });
    document.querySelectorAll("#cChips button").forEach(function (b) {
      var on = +b.dataset.v === state.corners;
      b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on));
    });
    document.querySelectorAll("#tChips button").forEach(function (b) {
      var v = +b.dataset.v;
      b.classList.toggle("on", v === 0 ? !state.screenOn : (state.screenOn && state.override && v === state.overrideAmt));
    });
    document.querySelectorAll("#discSeg button").forEach(function (b) {
      var on = +b.dataset.v === state.disc;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });

    $("eq").innerHTML = (state.corners > 0
        ? "<b>" + fmtFt(state.gutter) + " ft</b> + <b>" + state.corners + (state.corners === 1 ? " corner" : " corners") +
          "</b> extra material (internal, not on sheet) = <b>" + fmtFt(c.effGutter) + " ft</b> gutter for pricing + "
        : "<b>" + fmtFt(state.gutter) + " ft</b> gutter + ") +
      "<b>" + state.drops + " " + dropWord + " × " + (state.stories === 2 ? "2 × 11 ft" : "11 ft") + "</b> = <b>" +
      fmtFt(c.totalFt) + " combined ft</b> × $" + rate + (state.diff ? " + 10% difficulty" : "") +
      (c.tela > 0 ? "<br>" + (state.override
        ? "lanai screen (tela) <b>" + money(c.tela) + "</b> — owner's number"
        : "lanai <b>" + state.lanaiL + " × " + state.lanaiW + " ft</b> = <b>" + c.sqft + " sq ft</b> × $" +
          state.screenRate + " = <b>" + money(c.tela) + "</b> tela") : "");
    var showMoney = state.priceCustom ? moneySmart : money;
    $("regAmt").innerHTML = state.disc > 0 ? '<span class="strike">' + showMoney(c.regular) + "</span>" : showMoney(c.regular);
    $("discLine").hidden = state.disc <= 0;
    $("discText").textContent = "Schedule-this-week price (−" + state.disc + "%)";
    $("closeAmt").textContent = showMoney(c.close);
    $("telaLine").hidden = c.tela <= 0;
    $("telaText").textContent = state.override
      ? "+ Lanai screen (tela, owner's number)"
      : "+ Lanai screen (tela) · " + c.sqft + " sq ft";
    $("telaAmt").textContent = money(c.tela);
    $("grandCap").textContent = c.tela > 0 ? "Bundle total · gutters + screen" : "Grand total";
    $("barCap").textContent = c.tela > 0 ? "Bundle total" : "Grand total";
    $("grandAmt").textContent = showMoney(c.grand);
    paintPriceChip(c);
    $("perFt").textContent = c.totalFt ? "gutters work out to $" + c.perFt.toFixed(2) + " per combined ft" : "";
    $("depAmt").textContent = moneySmart(c.deposit);
    $("cutAmt").textContent = moneySmart(c.cut);
    $("barTotal").textContent = showMoney(c.grand);
    $("barDep").textContent = moneySmart(c.deposit);

    $("script").textContent = scriptText(c);
    renderSheet(c);

    var nearestG = clamp(Math.round(state.gutter / 20) * 20, 120, 360);
    tblCells.forEach(function (b) {
      b.classList.toggle("hl", +b.dataset.g === nearestG && +b.dataset.d === state.drops);
      b.classList.toggle("colhl", +b.dataset.d === state.drops && +b.dataset.g !== nearestG);
    });
    saveDraft();
  }

  restoreDraft();
  if (!readJson(DRAFT_KEY, null)) blankQuote();
  fillCustFields();
  applyHideCut();
  renderSaved();
  renderLeads();
  render();

  var INQUIRY_DEFAULTS = {
    en: "Hi {first_name}, thanks for reaching out to Delux Seamless Gutters! This is Fernando. We install seamless 6\" and 7\" gutters all over Central Florida, with free estimates and the best prices and options in the area, plus a 10-year labor and 20-year material warranty. We take all major credit cards with no card fees, Zelle, or cash, and it's only 10% down to get on the schedule. Are you still interested in gutters? When's a good time for me to come by for a free quote?",
    es: "Hola {first_name}, ¡gracias por contactar a Delux Seamless Gutters! Soy Fernando. Instalamos canaletas seamless de 6\" y 7\" en todo el Centro de Florida, con estimados gratis y los mejores precios y opciones de la zona, además de 10 años de garantía en mano de obra y 20 años en materiales. Aceptamos todas las tarjetas de crédito principales sin cargo, Zelle o efectivo, y es solo 10% de depósito para agendar. ¿Todavía le interesan las canaletas? ¿Cuándo es un buen momento para pasar a darle un estimado gratis?"
  };
  var TEMPLATE_DEFAULTS = [
    { id: "inquiry", name: "New inquiry", builtin: true, en: INQUIRY_DEFAULTS.en, es: INQUIRY_DEFAULTS.es },
    { id: "angi", name: "Angi lead", builtin: true,
      en: "Hi {first_name}, This is Fernando with Delux Seamless Gutters. I just received your request for an estimate.\n\nI'd be happy to stop by, measure everything at no cost, and provide you with one exact total price in writing, hard to beat. We offer a 10-year labor warranty and are rated 5.0 stars on Google.\n\nWould today or tomorrow work better for you?",
      es: "Hola {first_name}, soy Fernando de Delux Seamless Gutters. Acabo de recibir su solicitud de estimado.\n\nCon gusto puedo pasar, medir todo sin costo y darle un precio total exacto por escrito, difícil de superar. Ofrecemos 10 años de garantía en mano de obra y tenemos 5.0 estrellas en Google.\n\n¿Le funciona mejor hoy o mañana?" },
    { id: "cold", name: "Cold intro", builtin: true, en: COLD_DEFAULTS.en, es: COLD_DEFAULTS.es },
    { id: "coldFollow", name: "Cold follow-up", builtin: true,
      en: "Hi {first_name}, this is Fernando with Delux Seamless Gutters. Just checking in after my last text. Want me to come by for a quick quote?",
      es: "Hola {first_name}, soy Fernando de Delux Seamless Gutters. Le escribo para dar seguimiento a mi mensaje anterior. ¿Quiere que pase a darle un precio rápido?" },
    { id: "checkin", name: "Lead check-in", builtin: true,
      en: "Hi {first_name}, this is Fernando with Delux Seamless Gutters. I'm following up on your gutter inquiry from a while back. Were you able to get the right estimate and get the work done? If not, we're available and happy to help, with free estimates, the best prices and options in the area, and a 10-year labor and 20-year material warranty. Want me to stop by for a quick quote?",
      es: "Hola {first_name}, soy Fernando de Delux Seamless Gutters. Le escribo para dar seguimiento a su consulta de canaletas de hace un tiempo. ¿Pudo conseguir el estimado correcto y hacer el trabajo? Si no, estamos disponibles y con gusto le ayudamos, con estimados gratis, los mejores precios y opciones de la zona, y 10 años de garantía en mano de obra y 20 años en materiales. ¿Quiere que pase a darle un precio rápido?" },
    { id: "past", name: "Past quote follow-up", builtin: true, en: FOLLOW_DEFAULTS.en, es: FOLLOW_DEFAULTS.es },
    { id: "quote", name: "Quote follow-up", builtin: true,
      en: "Hi {first_name}, this is Fernando with Delux Seamless Gutters following up on your gutter estimate for {amount}. Any questions I can answer? You can pay with all major credit cards with no card fees, Zelle, or cash, and it's only 10% down to get on the schedule. Ready to move forward?",
      es: "Hola {first_name}, soy Fernando de Delux Seamless Gutters. Le escribo por su estimado de canaletas por {amount}. ¿Tiene alguna pregunta? Puede pagar con todas las tarjetas de crédito principales sin cargo, Zelle o efectivo, y es solo 10% de depósito para agendar. ¿Listo para seguir?" },
    { id: "deposit", name: "Deposit request", builtin: true,
      en: "Hi {first_name}, thanks for approving your Delux Seamless Gutters estimate! The 10% deposit to get you on the schedule is {deposit}, and the balance of {balance} is due when the job is finished. We accept all major credit cards (no card fees), Zelle, or cash, whatever's easiest for you. Just let me know how you'd like to pay and I'll get you scheduled.",
      es: "Hola {first_name}, ¡gracias por aprobar su estimado de Delux Seamless Gutters! El depósito del 10% para agendarlo es {deposit}, y el saldo de {balance} se paga cuando termine el trabajo. Aceptamos todas las tarjetas de crédito principales (sin cargo), Zelle o efectivo, lo que le sea más fácil. Dígame cómo prefiere pagar y lo agendo." },
    { id: "confirm", name: "Appointment confirmation", builtin: true,
      en: "Hi {first_name}, this is Fernando with Delux Seamless Gutters. Your gutter installation is scheduled for {date} at {time}. We'll text before we arrive. You can pay by card (no card fees), Zelle, or cash, whatever's easiest. Questions: (407) 686-7931.",
      es: "Hola {first_name}, soy Fernando de Delux Seamless Gutters. Su instalación de canaletas está programada para el {date} a las {time}. Le escribimos antes de llegar. Puede pagar con tarjeta (sin cargo), Zelle o efectivo, lo que le sea más fácil. Preguntas: (407) 686-7931." },
    { id: "reminder", name: "Day-before reminder", builtin: true,
      en: "Hi {first_name}, this is Fernando with Delux Seamless Gutters. Reminder: your gutter installation is tomorrow, {date} at {time}. We'll text before we arrive. Questions: (407) 686-7931.",
      es: "Hola {first_name}, soy Fernando de Delux Seamless Gutters. Recordatorio: su instalación es mañana, {date} a las {time}. Le escribimos antes de llegar. Preguntas: (407) 686-7931." },
    { id: "balance", name: "Balance due", builtin: true,
      en: "Hi {first_name}, thank you. The remaining balance of {balance} is due when the job is finished. You can pay by card (no card fees), Zelle, or cash, whatever's easiest. Delux Seamless Gutters, (407) 686-7931.",
      es: "Hola {first_name}, gracias. El saldo restante de {balance} se paga cuando termine el trabajo. Puede pagar con tarjeta (sin cargo), Zelle o efectivo, lo que le sea más fácil. Delux Seamless Gutters, (407) 686-7931." },
    { id: "thanks", name: "Thank you", builtin: true,
      en: "Hi {first_name}, thank you for choosing Delux Seamless Gutters. If the work looks good, a quick review helps a lot. Questions: (407) 686-7931.",
      es: "Hola {first_name}, gracias por elegir Delux Seamless Gutters. Si quedó contento con el trabajo, una reseña rápida ayuda mucho. Preguntas: (407) 686-7931." },
    { id: "blank", name: "Blank", builtin: true, en: "", es: "" }
  ];
  var editingTemplateId = "cold";
  var tplFocus = "tplEn";
  function templateList() {
    var saved = Array.isArray(settings.templates) ? settings.templates : [];
    var byId = {};
    saved.forEach(function (row) { if (row && row.id) byId[row.id] = row; });
    var list = TEMPLATE_DEFAULTS.map(function (base) {
      var row = byId[base.id] || {};
      var en = row.en || (base.id === "cold" ? settings.coldEn : "") || (base.id === "past" ? settings.followEn : "") || base.en;
      var es = row.es || (base.id === "cold" ? settings.coldEs : "") || (base.id === "past" ? settings.followEs : "") || base.es;
      return { id: base.id, name: row.name || base.name, builtin: true, en: stripStopLine(en), es: stripStopLine(es) };
    });
    saved.forEach(function (row) {
      if (!row || !row.id || TEMPLATE_DEFAULTS.some(function (base) { return base.id === row.id; })) return;
      list.splice(list.length - 1, 0, { id: row.id, name: row.name || "Custom", builtin: false, en: stripStopLine(row.en || ""), es: stripStopLine(row.es || "") });
    });
    return list;
  }
  function saveTemplateList(list) {
    settings.templates = list.map(function (row) {
      return { id: row.id, name: row.name, en: row.en, es: row.es, builtin: !!row.builtin };
    });
    var cold = list.filter(function (row) { return row.id === "cold"; })[0];
    var past = list.filter(function (row) { return row.id === "past"; })[0];
    if (cold) { settings.coldEn = cold.en; settings.coldEs = cold.es; }
    if (past) { settings.followEn = past.en; settings.followEs = past.es; }
    saveSettings();
  }
  function moneyOrBlank(n) {
    n = Number(n);
    if (!isFinite(n) || n <= 0) return "";
    return moneySmart(n);
  }
  function dateOrBlank(iso, es) {
    if (!iso) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
      var p = iso.split("-");
      var d = new Date(+p[0], +p[1] - 1, +p[2]);
      return d.toLocaleDateString(es ? "es-US" : "en-US", { weekday: "long", month: "short", day: "numeric" });
    }
    return String(iso);
  }
  function timeOrBlank(time, es) {
    if (!time) return "";
    var parts = String(time).split(":");
    var d = new Date(2026, 0, 1, +parts[0], +parts[1] || 0);
    return d.toLocaleTimeString(es ? "es-US" : "en-US", { hour: "numeric", minute: "2-digit" }).replace(/\.$/, "");
  }
  function dropPlaceholder(text, key, value) {
    var token = "\\{" + key + "\\}";
    if (value) return text.replace(new RegExp(token, "g"), value);
    text = text.replace(new RegExp("\\s+(for|on|at|of|por|del|a las)\\s+" + token, "gi"), "");
    return text.replace(new RegExp(token, "g"), "");
  }
  function renderTemplate(id, record, lang) {
    record = record || {};
    var es = lang === "es" || record.lang === "es";
    var tpl = templateList().filter(function (row) { return row.id === id; })[0];
    if (!tpl || id === "blank") return "";
    var text = es ? (tpl.es || tpl.en) : (tpl.en || tpl.es);
    var first = String(record.name || "").trim().split(/\s+/)[0] || (es ? "" : "there");
    var amount = moneyOrBlank(record.amount);
    var quoteDate = record.quoteDate ? fmtDate(record.quoteDate) : "";
    text = dropPlaceholder(text, "first_name", first);
    text = dropPlaceholder(text, "my_name", "Fernando");
    text = dropPlaceholder(text, "amount", amount);
    text = dropPlaceholder(text, "deposit", moneyOrBlank(record.deposit));
    text = dropPlaceholder(text, "balance", moneyOrBlank(record.balance));
    text = dropPlaceholder(text, "date", dateOrBlank(record.date, es));
    text = dropPlaceholder(text, "time", timeOrBlank(record.time, es));
    text = dropPlaceholder(text, "address", String(record.address || "").trim());
    text = dropPlaceholder(text, "quote_date", quoteDate);
    text = dropPlaceholder(text, "amount_phrase", amountPhrase({ quoteAmount: record.amount, amount: record.amount }, es));
    text = dropPlaceholder(text, "lanai_phrase", lanaiPhrase(record, es));
    text = text.replace(/[ \t]{2,}/g, " ").replace(/ \./g, ".").replace(/ ,/g, ",").replace(/\s+([,.!?])/g, "$1").trim();
    return stripStopLine(text);
  }
  function defaultTemplateId(record) {
    record = record || {};
    if (record.status === "completed") return "balance";
    if (record.status === "scheduled" || record.date) return "confirm";
    if (record.status === "sold" || record.signed) return "deposit";
    if (record.kind === "past") return "past";
    if (record.source === "lead" && leadQuietLongEnough(record) && record.status !== "sold" && record.status !== "scheduled" && record.status !== "completed" && record.status !== "quoted" && record.status !== "ready" && record.status !== "appointment" && record.status !== "optedout") return "checkin";
    if (/angi/i.test(record.leadSource || "") && !record.textedAt) return "angi";
    if (/new inquiry/i.test(record.leadSource || "") && !record.textedAt) return "inquiry";
    if (record.kind === "cold" && record.textedAt) return "coldFollow";
    if (record.kind === "cold") return "cold";
    return "quote";
  }
  function paintTemplateSettings() {
    var list = templateList();
    if ($("tplList")) {
      $("tplList").innerHTML = list.filter(function (row) { return row.id !== "blank"; }).map(function (row) {
        return '<button type="button" data-tpl-edit="' + row.id + '"' + (row.id === editingTemplateId ? ' class="on"' : "") + ">" + escHtml(row.name) + "</button>";
      }).join("");
    }
    var current = list.filter(function (row) { return row.id === editingTemplateId; })[0] || list[0];
    if (!current) return;
    editingTemplateId = current.id;
    if ($("tplName")) $("tplName").value = current.name;
    if ($("tplEn")) $("tplEn").value = current.en;
    if ($("tplEs")) $("tplEs").value = current.es;
    if ($("tplDeleteBtn")) $("tplDeleteBtn").hidden = !!current.builtin;
    if ($("tplHints") && !$("tplHints").dataset.ready) {
      $("tplHints").dataset.ready = "1";
      $("tplHints").innerHTML = ["first_name", "amount", "amount_phrase", "lanai_phrase", "deposit", "balance", "date", "time", "address", "quote_date"].map(function (key) {
        return '<button type="button" data-tpl-hint="' + key + '">{' + key + "}</button>";
      }).join("");
    }
  }
  window.DeluxText = {
    list: function () { return templateList().map(function (row) { return { id: row.id, name: row.name }; }); },
    render: renderTemplate,
    defaultId: defaultTemplateId
  };
  if ($("settingsBtn")) $("settingsBtn").addEventListener("click", paintTemplateSettings);
  if ($("tplList")) $("tplList").addEventListener("click", function (ev) {
    var btn = ev.target.closest ? ev.target.closest("button[data-tpl-edit]") : null;
    if (!btn) return;
    editingTemplateId = btn.dataset.tplEdit;
    paintTemplateSettings();
  });
  if ($("tplHints")) $("tplHints").addEventListener("click", function (ev) {
    var btn = ev.target.closest ? ev.target.closest("button[data-tpl-hint]") : null;
    if (!btn) return;
    var box = $(tplFocus) || $("tplEn");
    if (!box) return;
    var token = "{" + btn.dataset.tplHint + "}";
    var start = box.selectionStart == null ? box.value.length : box.selectionStart;
    box.value = box.value.slice(0, start) + token + box.value.slice(box.selectionEnd == null ? start : box.selectionEnd);
    box.focus();
  });
  ["tplEn", "tplEs"].forEach(function (id) {
    if ($(id)) $(id).addEventListener("focus", function () { tplFocus = id; });
  });
  if ($("tplAddBtn")) $("tplAddBtn").addEventListener("click", function () {
    var list = templateList();
    var id = "custom-" + uid();
    list.splice(list.length - 1, 0, { id: id, name: "New template", builtin: false, en: "Hi {first_name}, ", es: "Hola {first_name}, " });
    saveTemplateList(list);
    editingTemplateId = id;
    paintTemplateSettings();
    $("tplStatus").textContent = "New template added. Edit it, then save.";
  });
  if ($("tplSaveBtn")) $("tplSaveBtn").addEventListener("click", function () {
    var list = templateList();
    list.forEach(function (row) {
      if (row.id !== editingTemplateId) return;
      row.name = $("tplName").value.trim() || row.name;
      row.en = $("tplEn").value.trim();
      row.es = $("tplEs").value.trim();
    });
    saveTemplateList(list);
    paintTemplateSettings();
    $("tplStatus").textContent = "Template saved.";
  });
  if ($("tplDeleteBtn")) $("tplDeleteBtn").addEventListener("click", function () {
    var list = templateList();
    var current = list.filter(function (row) { return row.id === editingTemplateId; })[0];
    if (!current || current.builtin) {
      $("tplStatus").textContent = "Built-in templates can be edited, not deleted.";
      return;
    }
    saveTemplateList(list.filter(function (row) { return row.id !== editingTemplateId; }));
    editingTemplateId = "cold";
    paintTemplateSettings();
    $("tplStatus").textContent = "Template deleted.";
  });
  if ($("tplResetBtn")) $("tplResetBtn").addEventListener("click", function () {
    var base = TEMPLATE_DEFAULTS.filter(function (row) { return row.id === editingTemplateId; })[0];
    if (!base) {
      $("tplStatus").textContent = "Only built-in templates can be reset.";
      return;
    }
    var list = templateList();
    list.forEach(function (row) {
      if (row.id !== base.id) return;
      row.name = base.name;
      row.en = base.en;
      row.es = base.es;
    });
    saveTemplateList(list);
    paintTemplateSettings();
    $("tplStatus").textContent = "Template reset to the default.";
  });
  migrateFollowTemplates();
  migrateStopLines();
  paintTemplateSettings();

  window.Delux = {
    $: $,
    calc: calc,
    getState: function () { return state; },
    getCust: function () { return cust; },
    getSettings: function () { return settings; },
    saveSettings: saveSettings,
    getLang: function () { return quoteLang; },
    setLang: function (lang) {
      quoteLang = lang === "es" ? "es" : "en";
      settings.lastLang = quoteLang;
      saveSettings();
      render();
    },
    getSign: function () { return quoteSign; },
    setSign: function (sign) { quoteSign = sign; saveDraft(); render(); },
    getLoadedId: function () { return loadedId; },
    setLoadedId: function (id) { loadedId = id; },
    loadSaved: loadSaved,
    persistSaved: persistSaved,
    loadLeads: loadLeads,
    persistLeads: persistLeads,
    renderSaved: renderSaved,
    renderLeads: renderLeads,
    render: render,
    saveEstimate: saveEstimate,
    startNewQuote: function () { blankQuote(); render(); },
    loadEstimate: loadEstimate,
    smsHref: smsHref,
    telHref: telHref,
    formatPhone: formatPhone,
    money: money,
    money2: money2,
    moneySmart: moneySmart,
    cents: cents,
    todayIso: todayIso,
    uid: uid,
    callbackText: callbackText,
    leadTextRecord: leadTextRecord,
    savedTextRecord: savedTextRecord,
    currentTextData: currentTextData,
    saveDraft: saveDraft,
    sheetCanvas: sheetCanvas,
    sheetFilename: sheetFilename,
    downloadBlob: downloadBlob,
    dueKind: dueKind,
    renderAlerts: renderAlerts,
    clearFollowUpsForPhone: clearFollowUpsForPhone
  };
})();
