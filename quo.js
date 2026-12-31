(function () {
  "use strict";
  var D = window.Delux;
  if (!D) return;
  var $ = D.$;

  var QUO_STORE = "https://apps.apple.com/us/app/quo-formerly-openphone/id1241817309";
  var status = { configured: false, numbers: [], checked: false, error: "" };
  var pending = null;
  var sending = false;

  function settings() { return D.getSettings() || {}; }
  function apiBase() { return String(settings().aiUrl || "").trim().replace(/\/+$/, ""); }
  function apiCode() { return String(settings().aiCode || ""); }

  function digits(phone) {
    var d = String(phone || "").replace(/\D/g, "");
    if (d.length === 11 && d.charAt(0) === "1") d = d.slice(1);
    return d.length === 10 ? d : "";
  }
  function e164(phone) {
    var d = digits(phone);
    return d ? "+1" + d : "";
  }
  function quoNumber() {
    var row = status.numbers && status.numbers[0];
    return row && row.phoneNumber ? String(row.phoneNumber) : "";
  }
  function quoDigits() {
    var d = String(quoNumber() || "").replace(/\D/g, "");
    if (d.length === 11 && d.charAt(0) === "1") d = d.slice(1);
    return d;
  }
  function wantsBusiness() {
    if (!status.configured) return false;
    return settings().smsFromBusiness !== false;
  }
  function plainError(err, fallback) {
    var text = String(err || "").trim();
    if (!text) return fallback;
    if (/commission/i.test(text)) return fallback;
    if (text.length > 180) return fallback;
    return text;
  }

  function refreshStatus() {
    var base = apiBase();
    var code = apiCode();
    if (!base || !code) {
      status = { configured: false, numbers: [], checked: true, error: "Set the AI render URL and access code first." };
      paintSettings();
      return Promise.resolve(status);
    }
    return fetch(base + "/api/sms/status", { headers: { "x-delux-code": code } }).then(function (res) {
      if (res.status === 401 || res.status === 403) {
        status = { configured: false, numbers: [], checked: true, error: "The access code was not accepted." };
        return status;
      }
      if (!res.ok) {
        status = { configured: false, numbers: [], checked: true, error: "Could not check the business number." };
        return status;
      }
      return res.json().then(function (body) {
        var numbers = Array.isArray(body && body.numbers) ? body.numbers : [];
        status = {
          configured: !!(body && body.configured && numbers.length),
          numbers: numbers,
          checked: true,
          error: ""
        };
        if (status.configured && settings().smsFromBusiness == null) {
          settings().smsFromBusiness = true;
          D.saveSettings();
        }
        return status;
      });
    }).catch(function () {
      status = {
        configured: false,
        numbers: [],
        checked: true,
        error: navigator.onLine === false ? "No connection. Try again when the phone is online." : "Could not reach the business number service."
      };
      return status;
    }).then(function (next) {
      paintSettings();
      return next;
    });
  }

  function paintSettings() {
    var line = $("quoStatus");
    var num = $("quoNumber");
    var toggle = $("quoSendToggle");
    if (!line) return;
    line.classList.toggle("bad", !!(status.checked && (status.error || !status.configured)));
    if (!status.checked) line.textContent = "Checking the business number…";
    else if (status.error) line.textContent = status.error;
    else if (status.configured) line.textContent = "Business texting is ready.";
    else line.textContent = "Business texting is not set up yet.";
    if (num) {
      var shown = quoNumber();
      num.textContent = shown ? ("Quo number: " + (D.formatPhone(shown, true) || shown)) : "Quo number: not available yet";
    }
    if (toggle) {
      toggle.checked = wantsBusiness() || (status.configured && settings().smsFromBusiness !== false);
      toggle.disabled = !status.configured;
    }
  }

  function logCustomer(phone, note) {
    var key = digits(phone);
    if (!key || !note) return;
    var saved = D.loadSaved();
    var savedHit = false;
    saved.forEach(function (e) {
      if (digits(e.cust && e.cust.phone) !== key) return;
      e.log = e.log || [];
      e.log.push({ at: Date.now(), note: note });
      e.updatedAt = Date.now();
      savedHit = true;
    });
    if (savedHit) {
      D.persistSaved(saved);
      D.renderSaved();
    }
    var leads = D.loadLeads();
    var leadHit = false;
    leads.forEach(function (e) {
      if (digits(e.phone) !== key) return;
      e.log = e.log || [];
      e.log.push({ at: Date.now(), outcome: e.status || "new", note: note });
      e.updatedAt = Date.now();
      leadHit = true;
    });
    if (leadHit) {
      D.persistLeads(leads);
      D.renderLeads();
    }
  }

  function sheet() { return $("quoSheet"); }
  function closeSheet(cancelled) {
    var cancel = cancelled && pending && !pending.sent && pending.onCancel;
    if ($("quoSheetText")) $("quoSheetText").blur();
    if (sheet()) sheet().hidden = true;
    pending = null;
    sending = false;
    if ($("quoSendBtn")) {
      $("quoSendBtn").disabled = false;
      $("quoSendBtn").textContent = "Send from business number";
    }
    if (cancel) cancel();
  }
  function setSheetStatus(text, bad) {
    var el = $("quoSheetStatus");
    if (!el) return;
    el.textContent = text || "";
    el.classList.toggle("bad", !!bad);
  }

  function photoNote(opts) {
    if (!opts || !opts.photo) return "";
    if (opts.photoLink) return "Photo link included.";
    return "Photo not included. The business text is words only. Use Messages if the customer needs the photo.";
  }

  function paintTemplates(opts) {
    var box = $("quoTemplates");
    if (!box) return;
    if (!window.DeluxText || opts.call) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    var record = opts.record || {};
    var lang = opts.lang || record.lang || (D.getLang && D.getLang()) || "en";
    var selected = opts.template || window.DeluxText.defaultId(record);
    var list = window.DeluxText.list();
    box.hidden = false;
    box.innerHTML = list.map(function (tpl) {
      return '<button type="button" data-tpl="' + tpl.id + '"' + (tpl.id === selected ? ' class="on"' : "") + ">" + String(tpl.name || "").replace(/[&<>"']/g, "") + "</button>";
    }).join("");
    if (selected && selected !== "blank") opts.text = window.DeluxText.render(selected, record, lang);
    else if (selected === "blank" && !opts.keepText) opts.text = "";
    setTimeout(function () {
      var on = box.querySelector("button.on");
      if (!on) return;
      var left = on.getBoundingClientRect().left - box.getBoundingClientRect().left + box.scrollLeft;
      box.scrollLeft = Math.max(0, left - 8);
    }, 0);
    box.onclick = function (ev) {
      var btn = ev.target.closest ? ev.target.closest("button[data-tpl]") : null;
      if (!btn) return;
      var id = btn.dataset.tpl;
      box.querySelectorAll("button").forEach(function (b) { b.classList.toggle("on", b === btn); });
      $("quoSheetText").value = id === "blank" ? "" : window.DeluxText.render(id, record, lang);
      if (pending) pending.kind = btn.textContent;
    };
  }

  function openText(opts) {
    opts = opts || {};
    var phone = digits(opts.phone);
    if (!phone) {
      if (opts.onNeedPhone) opts.onNeedPhone();
      return;
    }
    paintTemplates(opts);
    var text = String(opts.text || "");
    if (opts.photo && opts.photoLink && text.indexOf(opts.photoLink) < 0) {
      text = (text ? text + "\n" : "") + opts.photoLink;
    }
    pending = {
      phone: phone,
      kind: opts.kind || "Text",
      photo: !!opts.photo,
      photoFallback: opts.photoFallback || null,
      onSent: opts.onSent || null,
      onCancel: opts.onCancel || null
    };
    $("quoSheetTitle").textContent = "Text customer";
    $("quoSheetTo").textContent = "To " + (D.formatPhone(phone, true) || phone);
    $("quoSheetText").hidden = false;
    $("quoSheetText").value = text;
    $("quoPhotoNote").hidden = !opts.photo;
    $("quoPhotoNote").textContent = photoNote(opts);
    $("quoSendBtn").hidden = !wantsBusiness();
    $("quoSendBtn").disabled = false;
    $("quoSendBtn").textContent = "Send from business number";
    if ($("quoSentNote")) $("quoSentNote").hidden = true;
    $("quoMessagesBtn").hidden = false;
    $("quoCallQuoBtn").hidden = true;
    $("quoCallPhoneBtn").hidden = true;
    $("quoCopyBtn").hidden = true;
    var warn = $("quoPersonalWarn");
    if (!status.checked) {
      warn.hidden = false;
      warn.textContent = "Checking whether the business number is ready. Messages would come from your personal number.";
    } else if (!status.configured) {
      warn.hidden = false;
      warn.textContent = "Business texting is not set up. Messages would come from your personal number.";
    } else if (!wantsBusiness()) {
      warn.hidden = false;
      warn.textContent = "Business texts are turned off. Messages would come from your personal number.";
    } else {
      warn.hidden = true;
      warn.textContent = "";
    }
    setSheetStatus("");
    sheet().hidden = false;
    if (!status.checked) {
      refreshStatus().then(function () {
        if (!pending || pending.phone !== phone) return;
        openText(opts);
      });
    }
  }

  function openCall(phone) {
    var d = digits(phone);
    if (!d) return;
    if (status.configured || quoNumber()) {
      logCustomer(d, "Called from Quo business number");
      window.location.href = dialUrl(d);
      return;
    }
    pending = { phone: d, kind: "Call", call: true };
    $("quoSheetTitle").textContent = "Call customer";
    $("quoSheetTo").textContent = D.formatPhone(d, true) || d;
    $("quoSheetText").value = "";
    $("quoSheetText").hidden = true;
    $("quoPhotoNote").hidden = true;
    $("quoSendBtn").hidden = true;
    $("quoMessagesBtn").hidden = true;
    $("quoCallQuoBtn").hidden = false;
    $("quoCallPhoneBtn").hidden = false;
    $("quoCopyBtn").hidden = false;
    $("quoPersonalWarn").hidden = false;
    $("quoPersonalWarn").textContent = "Call from my phone shows your personal number.";
    setSheetStatus(quoNumber() ? ("Quo will call from " + (D.formatPhone(quoNumber(), true) || quoNumber()) + ".") : "Quo will use the business number selected in the Quo app.");
    sheet().hidden = false;
  }

  function dialUrl(phone) {
    var d = digits(phone);
    if (!d) return "";
    var url = "openphone://dial?number=" + encodeURIComponent("+1" + d) + "&action=call";
    var from = quoDigits();
    if (from) url += "&from=" + encodeURIComponent(from);
    return url;
  }

  function openMessages() {
    if (!pending) return;
    var text = $("quoSheetText").value;
    var href = D.smsHref(pending.phone, text);
    if (!href) return;
    logCustomer(pending.phone, pending.kind + " opened in Messages (personal number)");
    pending.sent = true;
    if (pending.onSent) pending.onSent("messages");
    if (pending.photo && pending.photoFallback) {
      var fallback = pending.photoFallback;
      closeSheet();
      fallback();
      return;
    }
    if (sheet()) sheet().dataset.leftForMessages = "1";
    closeSheet(false);
    window.location.href = href;
  }

  function sendBusiness() {
    if (!pending || sending || pending.sent) return;
    if ($("quoSheetText")) $("quoSheetText").blur();
    var text = String($("quoSheetText").value || "").trim();
    if (!text) {
      setSheetStatus("Write the message first.", true);
      return;
    }
    var base = apiBase();
    var code = apiCode();
    if (!base || !code || !status.configured) {
      setSheetStatus("Business texting is not set up. Use Messages instead, or set it up in Settings.", true);
      $("quoPersonalWarn").hidden = false;
      $("quoPersonalWarn").textContent = "Messages would come from your personal number.";
      return;
    }
    sending = true;
    $("quoSendBtn").disabled = true;
    $("quoSendBtn").textContent = "Sending…";
    setSheetStatus("");
    var payload = { to: e164(pending.phone), text: text };
    if (quoNumber()) payload.from = quoNumber();
    fetch(base + "/api/sms/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-delux-code": code },
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        return { res: res, body: body || {} };
      });
    }).then(function (out) {
      sending = false;
      $("quoSendBtn").disabled = false;
      $("quoSendBtn").textContent = "Send from business number";
      if (out.res.ok && out.body.ok) {
        pending.sent = true;
        logCustomer(pending.phone, pending.kind + " sent from business number");
        if (pending.onSent) pending.onSent("business");
        if ($("quoSentNote")) $("quoSentNote").hidden = false;
        setSheetStatus("");
        $("quoSendBtn").hidden = true;
        $("quoMessagesBtn").hidden = true;
        setTimeout(function () { if (pending && pending.sent) closeSheet(false); }, 1000);
        return;
      }
      var why = plainError(out.body && out.body.error, "");
      if (out.res.status === 401 || out.res.status === 403) why = "The access code was not accepted.";
      if (!why) why = "The business text did not send.";
      setSheetStatus(why + " You can open Messages instead. That would come from your personal number.", true);
      $("quoPersonalWarn").hidden = false;
      $("quoPersonalWarn").textContent = "Messages would come from your personal number.";
    }).catch(function () {
      sending = false;
      $("quoSendBtn").disabled = false;
      $("quoSendBtn").textContent = "Send from business number";
      setSheetStatus((navigator.onLine === false ? "No connection. " : "Could not reach the business number. ") + "You can open Messages instead. That would come from your personal number.", true);
      $("quoPersonalWarn").hidden = false;
      $("quoPersonalWarn").textContent = "Messages would come from your personal number.";
    });
  }

  function copyAndOpenQuo() {
    if (!pending) return;
    var shown = D.formatPhone(pending.phone, true) || pending.phone;
    var done = function () {
      setSheetStatus("Number copied. Opening Quo.");
      window.location.href = dialUrl(pending.phone) || QUO_STORE;
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(shown).then(done, done);
    } else done();
  }

  function bind() {
    if (!$("quoSheet")) return;
    $("quoSheetClose").addEventListener("click", function () {
      $("quoSheetText").hidden = false;
      closeSheet(true);
    });
    $("quoSendBtn").addEventListener("click", sendBusiness);
    $("quoMessagesBtn").addEventListener("click", openMessages);
    $("quoCallQuoBtn").addEventListener("click", function () {
      if (!pending) return;
      logCustomer(pending.phone, "Called from Quo business number");
      window.location.href = dialUrl(pending.phone);
    });
    $("quoCopyBtn").addEventListener("click", copyAndOpenQuo);
    $("quoCallPhoneBtn").addEventListener("click", function () {
      if (!pending) return;
      var href = D.telHref(pending.phone);
      if (!href) return;
      logCustomer(pending.phone, "Called from personal phone");
      window.location.href = href;
    });
    if ($("quoSendToggle")) {
      $("quoSendToggle").addEventListener("change", function () {
        settings().smsFromBusiness = !!$("quoSendToggle").checked;
        D.saveSettings();
        paintSettings();
      });
    }
    if ($("settingsBtn")) $("settingsBtn").addEventListener("click", function () { refreshStatus(); });
    refreshStatus();
  }

  window.DeluxQuo = {
    refresh: refreshStatus,
    openText: openText,
    closeText: function (cancelled) {
      if ($("quoSheetText")) $("quoSheetText").hidden = false;
      closeSheet(cancelled !== false);
    },
    openCall: openCall,
    wantsBusiness: wantsBusiness,
    status: function () { return status; }
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();
})();
