(function () {
  "use strict";
  var D = window.Delux;
  if (!D) return;
  var $ = D.$;

  var PHOTO_DB = "delux-gutters-photos";
  var GEO_KEY = "delux-gutter-geo-v1";
  var photoKey = "draft";
  var photos = [];
  var drawing = false;
  var signedInk = false;
  var stormQueue = [];
  var stormIndex = 0;
  var stormTpl = "hurricane";
  var map = null;
  var markers = [];
  var movingId = null;
  var nearMe = false;
  var myPos = null;
  var geoBusy = false;

  var STORM_DEFAULTS = {
    hurricane: {
      en: "Hi {name}, this is Fernando with Delux Seamless Gutters. Hurricane season is here — clogged or loose gutters overflow fast in a storm. Want me to stop by and check yours at {addr}?",
      es: "Hola {name}, soy Fernando de Delux Seamless Gutters. Ya empezó la temporada de huracanes — las canaletas tapadas o sueltas se desbordan rápido con la tormenta. ¿Quiere que pase a revisar las de {addr}?"
    },
    rain: {
      en: "Hi {name}, this is Fernando with Delux Seamless Gutters. Heavy rain is coming this week. If your gutters are overflowing or pulling loose, I can come take a look at {addr}.",
      es: "Hola {name}, soy Fernando de Delux Seamless Gutters. Esta semana viene lluvia fuerte. Si sus canaletas se están desbordando o soltando, puedo pasar a verlas en {addr}."
    },
    season: {
      en: "Hi {name}, this is Fernando with Delux Seamless Gutters. Florida rainy season is tough on gutters. I can check yours at {addr} and give you a straight answer on repair or replacement.",
      es: "Hola {name}, soy Fernando de Delux Seamless Gutters. La temporada de lluvias en Florida castiga las canaletas. Puedo revisar las de {addr} y decirle claro si hace falta reparar o cambiar."
    }
  };

  function settings() { return D.getSettings(); }
  function stormTemplates() {
    var s = settings();
    s.storm = s.storm || {};
    ["hurricane", "rain", "season"].forEach(function (k) {
      s.storm[k] = s.storm[k] || {};
      if (!s.storm[k].en) s.storm[k].en = STORM_DEFAULTS[k].en;
      if (!s.storm[k].es) s.storm[k].es = STORM_DEFAULTS[k].es;
    });
    return s.storm;
  }

  /* --- photos in IndexedDB --- */
  function openDb() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(PHOTO_DB, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains("photos")) db.createObjectStore("photos");
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }
  function idbGet(key) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("photos", "readonly");
        var req = tx.objectStore("photos").get(key);
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { reject(req.error); };
      });
    }).catch(function () { return []; });
  }
  function idbSet(key, value) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("photos", "readwrite");
        tx.objectStore("photos").put(value, key);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }
  function idbDel(key) {
    return openDb().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction("photos", "readwrite");
        tx.objectStore("photos").delete(key);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { resolve(); };
      });
    }).catch(function () {});
  }
  function idbAll() {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("photos", "readonly");
        var store = tx.objectStore("photos");
        var out = {};
        var req = store.openCursor();
        req.onsuccess = function () {
          var cur = req.result;
          if (!cur) { resolve(out); return; }
          out[cur.key] = cur.value;
          cur.continue();
        };
        req.onerror = function () { reject(req.error); };
      });
    }).catch(function () { return {}; });
  }

  function compressImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var max = 1280;
        var w = img.width, h = img.height;
        if (w > max || h > max) {
          var s = Math.min(max / w, max / h);
          w = Math.round(w * s); h = Math.round(h * s);
        }
        var canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL("image/jpeg", 0.72));
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("bad image")); };
      img.src = url;
    });
  }

  function renderPhotos() {
    var box = $("photoList");
    if (!photos.length) { box.innerHTML = ""; return; }
    box.innerHTML = photos.map(function (p, i) {
      return '<div class="photo-card"><img src="' + p.dataUrl + '" alt="Job photo ' + (i + 1) + '" />' +
        '<input data-photo-cap="' + i + '" maxlength="80" placeholder="Caption (optional)" value="' +
        String(p.caption || "").replace(/"/g, "&quot;") + '" />' +
        '<button type="button" data-photo-del="' + i + '">Remove</button></div>';
    }).join("");
  }
  function persistPhotos() {
    return idbSet(photoKey, photos);
  }
  function loadPhotosFor(key) {
    photoKey = key || "draft";
    return idbGet(photoKey).then(function (list) {
      photos = Array.isArray(list) ? list : [];
      renderPhotos();
    });
  }

  window.deluxAfterSave = function (id) {
    if (!id) return;
    var prev = photoKey;
    photoKey = id;
    persistPhotos().then(function () {
      if (prev && prev !== id && prev.indexOf("draft") === 0) return idbDel(prev);
    });
  };
  window.deluxAfterLoad = function (e) {
    loadPhotosFor(e && e.id ? e.id : "draft");
    fillSignPad();
  };
  window.deluxAfterBlank = function () {
    photos = [];
    photoKey = "draft-" + Date.now();
    renderPhotos();
    clearPad();
  };

  function purgeOrphanPhotos() {
    var keep = { draft: true };
    D.loadSaved().forEach(function (e) { keep[e.id] = true; });
    if (D.getLoadedId()) keep[D.getLoadedId()] = true;
    return idbAll().then(function (all) {
      return Promise.all(Object.keys(all).map(function (k) {
        if (keep[k] || String(k).indexOf("draft") === 0 || String(k).indexOf("lead:") === 0 || String(k).indexOf("house:") === 0 && (keep[String(k).slice(6)] || String(k).indexOf("house:draft") === 0)) return null;
        return idbDel(k);
      }));
    });
  }

  window.deluxBackupExtra = function (payload) {
    return idbAll().then(function (all) {
      payload.version = 3;
      payload.photos = all;
      return payload;
    });
  };
  window.deluxRestoreExtra = function (data) {
    var photosIn = data && data.photos ? data.photos : {};
    return Promise.all(Object.keys(photosIn).map(function (k) {
      return idbSet(k, photosIn[k]);
    })).then(function () {
      return loadPhotosFor(D.getLoadedId() || photoKey);
    });
  };

  function buildPhotoPage() {
    var page = $("photoPage");
    var grid = $("photoPageGrid");
    var es = D.getLang() === "es";
    $("photoPageHead").textContent = es ? "FOTOS DEL TRABAJO" : "JOB PHOTOS";
    grid.className = "photo-page-grid";
    grid.innerHTML = photos.map(function (p) {
      return "<figure><img src=\"" + p.dataUrl + "\" alt=\"\" /><figcaption>" +
        String(p.caption || "").replace(/</g, "&lt;") + "</figcaption></figure>";
    }).join("");
    page.hidden = false;
    page.style.left = "0";
    page.style.position = "fixed";
    page.style.left = "-9999px";
    return page;
  }
  window.deluxPdfExtra = function (pdf) {
    if (!photos.length || typeof html2canvas === "undefined") return Promise.resolve();
    var page = buildPhotoPage();
    return html2canvas(page, { scale: 2, backgroundColor: "#ffffff", logging: false }).then(function (canvas) {
      var img = canvas.toDataURL("image/jpeg", 0.84);
      pdf.addPage([612, 792], "portrait");
      var h = 612 * canvas.height / canvas.width;
      pdf.addImage(img, "JPEG", 0, 0, 612, Math.min(792, h));
      page.hidden = true;
    }).catch(function () { page.hidden = true; });
  };

  function addPhotoFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return Promise.resolve();
    return files.reduce(function (chain, file) {
      return chain.then(function () {
        return compressImage(file).then(function (dataUrl) {
          photos.push({ id: D.uid(), caption: "", dataUrl: dataUrl, createdAt: Date.now() });
        });
      });
    }, Promise.resolve()).then(function () {
      renderPhotos();
      return persistPhotos();
    }).catch(function () {
      $("signStatus").textContent = "Couldn't read that photo.";
    });
  }
  function bindPhotoInput(id) {
    $(id).addEventListener("change", function (ev) {
      var files = Array.prototype.slice.call(ev.target.files || []);
      ev.target.value = "";
      addPhotoFiles(files);
    });
  }
  bindPhotoInput("photoInput");
  bindPhotoInput("photoGallery");
  $("photoList").addEventListener("input", function (ev) {
    var inp = ev.target.closest ? ev.target.closest("input[data-photo-cap]") : null;
    if (!inp) return;
    var i = +inp.dataset.photoCap;
    if (photos[i]) { photos[i].caption = inp.value; persistPhotos(); }
  });
  $("photoList").addEventListener("click", function (ev) {
    var btn = ev.target.closest ? ev.target.closest("button[data-photo-del]") : null;
    if (!btn) return;
    photos.splice(+btn.dataset.photoDel, 1);
    renderPhotos();
    persistPhotos();
  });

  /* --- signature --- */
  var pad = $("signPad");
  var ctx = pad.getContext("2d");
  function sizePad() {
    var rect = pad.getBoundingClientRect();
    var ratio = window.devicePixelRatio || 1;
    pad.width = Math.max(320, Math.round(rect.width * ratio));
    pad.height = Math.round(160 * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#111";
  }
  function clearPad() {
    sizePad();
    ctx.clearRect(0, 0, pad.width, pad.height);
    signedInk = false;
  }
  function fillSignPad() {
    clearPad();
    var sign = D.getSign();
    if (!sign || !sign.png) return;
    var img = new Image();
    img.onload = function () {
      var rect = pad.getBoundingClientRect();
      ctx.drawImage(img, 8, 8, rect.width - 16, 144);
      signedInk = true;
    };
    img.src = sign.png;
  }
  function padPos(ev) {
    var rect = pad.getBoundingClientRect();
    var t = ev.touches ? ev.touches[0] : ev;
    return { x: t.clientX - rect.left, y: t.clientY - rect.top };
  }
  function startDraw(ev) {
    ev.preventDefault();
    drawing = true;
    var p = padPos(ev);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  }
  function moveDraw(ev) {
    if (!drawing) return;
    ev.preventDefault();
    var p = padPos(ev);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    signedInk = true;
  }
  function endDraw() { drawing = false; }
  pad.addEventListener("pointerdown", startDraw);
  pad.addEventListener("pointermove", moveDraw);
  pad.addEventListener("pointerup", endDraw);
  pad.addEventListener("pointerleave", endDraw);
  $("signClearBtn").addEventListener("click", function () {
    clearPad();
    D.setSign(null);
    $("signStatus").textContent = "";
  });

  function markSold() {
    var id = D.getLoadedId();
    if (!id) {
      D.saveEstimate(false);
      id = D.getLoadedId();
    } else {
      D.saveEstimate(false);
    }
    var list = D.loadSaved();
    list.forEach(function (e) {
      if (e.id === id) {
        e.status = (e.schedule && e.schedule.date) ? "scheduled" : "sold";
        e.soldAt = Date.now();
        e.approved = true;
        e.sign = D.getSign();
        e.lang = D.getLang();
        e.updatedAt = Date.now();
      }
    });
    D.persistSaved(list);
    D.renderSaved();
  }

  $("signApproveBtn").addEventListener("click", function () {
    var cust = D.getCust();
    if (!cust.name.trim()) {
      $("signStatus").textContent = "Add the customer name first.";
      $("custName").focus();
      return;
    }
    if (!signedInk && !(D.getSign() && D.getSign().png)) {
      $("signStatus").textContent = "Ask the customer to sign on the pad first.";
      return;
    }
    var png = pad.toDataURL("image/png");
    D.setSign({ png: png, name: cust.name.trim(), date: D.todayIso() });
    markSold();
    $("signStatus").textContent = "Approved and marked sold. Tap Text deposit request next.";
    updateDepositBtn();
  });

  function depositText() {
    var c = D.calc();
    var cust = D.getCust();
    var es = D.getLang() === "es";
    var first = String(cust.name || "").trim().split(/\s+/)[0];
    var s = settings();
    var lines = es ? [
      "Hola " + (first || "") + ", ¡gracias por aprobar su estimado de Delux Seamless Gutters! El depósito del 10% para agendarlo es " + D.moneySmart(c.deposit) + ", y el saldo de " + D.moneySmart(c.balance) + " se paga cuando termine el trabajo. Aceptamos todas las tarjetas de crédito principales (sin cargo), Zelle o efectivo, lo que le sea más fácil. Dígame cómo prefiere pagar y lo agendo."
    ] : [
      "Hi " + (first || "there") + ", thanks for approving your Delux Seamless Gutters estimate! The 10% deposit to get you on the schedule is " + D.moneySmart(c.deposit) + ", and the balance of " + D.moneySmart(c.balance) + " is due when the job is finished. We accept all major credit cards (no card fees), Zelle, or cash, whatever's easiest for you. Just let me know how you'd like to pay and I'll get you scheduled."
    ];
    if (s.zelleTo) lines.push("Zelle: " + s.zelleTo);
    if (s.cardLink) lines.push(es ? ("Pagar con tarjeta: " + s.cardLink) : ("Pay by card: " + s.cardLink));
    return lines.join("\n");
  }
  function updateDepositBtn() {
    var cust = D.getCust();
    var href = D.smsHref(cust.phone, depositText());
    $("depositSmsBtn").href = href || "#";
  }
  $("depositSmsBtn").addEventListener("click", function (ev) {
    ev.preventDefault();
    var cust = D.getCust();
    if (!D.getSign()) {
      $("signStatus").textContent = "Get the customer signature first.";
      return;
    }
    if (!settings().zelleTo) {
      $("signStatus").textContent = "Set the Zelle recipient in Settings before you rely on this text.";
    }
    updateDepositBtn();
    var href = D.smsHref(cust.phone, depositText());
    if (!href) {
      $("signStatus").textContent = "Add the customer's 10-digit phone first.";
      $("custPhone").focus();
      return;
    }
    if (window.DeluxQuo) {
      var c = D.calc();
      window.DeluxQuo.openText({
        phone: cust.phone,
        kind: "Deposit request",
        template: "deposit",
        lang: D.getLang(),
        record: {
          name: cust.name, phone: cust.phone, amount: c.grand, deposit: c.deposit, balance: c.balance,
          address: [cust.addr, cust.city].filter(Boolean).join(", "), lang: D.getLang(),
          status: "sold", signed: true, source: "saved"
        }
      });
      return;
    }
    this.href = href;
    $("signStatus").textContent = "Opening Messages with the deposit request.";
  });

  /* --- language --- */
  document.querySelectorAll("#langToggle button").forEach(function (b) {
    b.addEventListener("click", function () { D.setLang(b.dataset.lang); updateDepositBtn(); });
  });

  /* --- settings --- */
  function fillPaySettings() {
    $("zelleTo").value = settings().zelleTo || "";
    $("cardLink").value = settings().cardLink || "";
    var tpls = stormTemplates();
    var key = $("stormTpl").value || "hurricane";
    $("stormEn").value = tpls[key].en;
    $("stormEs").value = tpls[key].es;
  }
  $("paySaveBtn").addEventListener("click", function () {
    settings().zelleTo = $("zelleTo").value.trim();
    settings().cardLink = $("cardLink").value.trim();
    D.saveSettings();
    $("payStatus").textContent = settings().zelleTo ? "Payment settings saved." : "Saved. Zelle recipient is still blank.";
    updateDepositBtn();
  });
  $("stormTpl").addEventListener("change", fillPaySettings);
  $("stormSaveBtn").addEventListener("click", function () {
    var key = $("stormTpl").value;
    var tpls = stormTemplates();
    tpls[key].en = $("stormEn").value.trim() || STORM_DEFAULTS[key].en;
    tpls[key].es = $("stormEs").value.trim() || STORM_DEFAULTS[key].es;
    D.saveSettings();
  });
  $("settingsBtn").addEventListener("click", fillPaySettings);

  /* --- storm queue --- */
  function firstName(n) { return String(n || "").trim().split(/\s+/)[0] || ""; }
  function fillStorm(tpl, person) {
    var es = person.lang === "es";
    var text = (stormTemplates()[tpl] || STORM_DEFAULTS[tpl])[es ? "es" : "en"];
    return text
      .replace(/\{name\}/g, firstName(person.name) || (es ? "" : "there"))
      .replace(/\{addr\}/g, person.addr || (es ? "su casa" : "your house"));
  }
  function buildStormQueue() {
    var q = [];
    D.loadSaved().forEach(function (e) {
      if (e.status === "sold" || e.status === "not") return;
      q.push({
        kind: "estimate", id: e.id, name: e.cust && e.cust.name, phone: e.cust && e.cust.phone,
        addr: [e.cust && e.cust.addr, e.cust && e.cust.city].filter(Boolean).join(", "),
        lang: e.lang === "es" ? "es" : "en"
      });
    });
    D.loadLeads().forEach(function (e) {
      if (e.status === "not" || e.status === "quoted" || e.status === "optedout") return;
      q.push({
        kind: "lead", id: e.id, name: e.name, phone: e.phone,
        addr: [e.addr, e.city].filter(Boolean).join(", "),
        lang: e.lang === "es" ? "es" : "en"
      });
    });
    return q;
  }
  function renderStorm() {
    var person = stormQueue[stormIndex];
    $("stormProgress").textContent = stormQueue.length
      ? ("Customer " + (stormIndex + 1) + " of " + stormQueue.length)
      : "No open quotes or leads to text.";
    if (!person) { $("stormCard").innerHTML = "<p>You're caught up.</p>"; return; }
    var msg = fillStorm(stormTpl, person);
    $("stormCard").innerHTML = '<div class="storm-name">' + (person.name || "No name") + "</div>" +
      "<p>" + (D.formatPhone(person.phone, true) || "No phone") + (person.addr ? " · " + person.addr : "") + "</p>" +
      "<p>" + (person.lang === "es" ? "Español" : "English") + " · " + (person.kind === "lead" ? "Lead" : "Quote") + "</p>" +
      '<p class="script">' + msg.replace(/</g, "&lt;") + "</p>";
  }
  $("stormBtn").addEventListener("click", function () {
    stormQueue = buildStormQueue();
    stormIndex = 0;
    renderStorm();
    $("stormPanel").hidden = false;
  });
  document.querySelectorAll("#stormTplPick button").forEach(function (b) {
    b.addEventListener("click", function () {
      stormTpl = b.dataset.tpl;
      document.querySelectorAll("#stormTplPick button").forEach(function (x) { x.classList.toggle("on", x === b); });
      renderStorm();
    });
  });
  function markStormTexted(person) {
    if (person.kind === "lead") {
      var leads = D.loadLeads();
      leads.forEach(function (e) {
        if (e.id === person.id) {
          e.log = e.log || [];
          e.log.push({ at: Date.now(), outcome: e.status || "new", note: "Storm text: " + stormTpl });
          e.updatedAt = Date.now();
        }
      });
      D.persistLeads(leads);
      D.renderLeads();
    } else {
      var list = D.loadSaved();
      list.forEach(function (e) {
        if (e.id === person.id) {
          e.log = e.log || [];
          e.log.push({ at: Date.now(), note: "Storm text: " + stormTpl });
          e.updatedAt = Date.now();
        }
      });
      D.persistSaved(list);
    }
  }
  $("stormSendBtn").addEventListener("click", function () {
    var person = stormQueue[stormIndex];
    if (!person) return;
    var href = D.smsHref(person.phone, fillStorm(stormTpl, person));
    if (!href) { $("stormProgress").textContent = "This customer needs a 10-digit phone."; return; }
    if (window.DeluxQuo) {
      window.DeluxQuo.openText({
        phone: person.phone,
        text: fillStorm(stormTpl, person),
        kind: "Storm text",
        keepText: true,
        template: "blank",
        record: { name: person.name, phone: person.phone, address: person.addr || "", lang: person.lang },
        onSent: function () { markStormTexted(person); }
      });
      return;
    }
    markStormTexted(person);
    window.location.href = href;
  });
  $("stormNextBtn").addEventListener("click", function () {
    if (stormIndex < stormQueue.length - 1) stormIndex++;
    renderStorm();
  });

  /* --- map --- */
  function geoCache() {
    try { return JSON.parse(localStorage.getItem(GEO_KEY) || "{}") || {}; }
    catch (e) { return {}; }
  }
  function saveGeo(cache) {
    try { localStorage.setItem(GEO_KEY, JSON.stringify(cache)); } catch (e) {}
  }
  function addrKey(addr, city) {
    return String([addr, city].filter(Boolean).join(", ")).trim().toLowerCase();
  }
  function mapItems() {
    var items = [];
    D.loadLeads().forEach(function (e) {
      if (e.status === "not") return;
      var due = D.dueKind(e.followUp);
      items.push({
        kind: "lead", id: e.id, name: e.name, phone: e.phone, addr: e.addr, city: e.city,
        status: due ? "due" : (e.status === "quoted" ? "quoted" : "lead"),
        lat: e.lat, lng: e.lng
      });
    });
    D.loadSaved().forEach(function (e) {
      if (e.status === "not") return;
      var due = D.dueKind(e.followUp);
      items.push({
        kind: "estimate", id: e.id, name: e.cust && e.cust.name, phone: e.cust && e.cust.phone,
        addr: e.cust && e.cust.addr, city: e.cust && e.cust.city,
        status: e.status === "sold" ? "sold" : (due ? "due" : "quoted"),
        lat: e.lat, lng: e.lng
      });
    });
    return items;
  }
  function colorFor(st) {
    return st === "sold" ? "#0e7a4f" : st === "due" ? "#d40000" : st === "quoted" ? "#0f2233" : "#e85d04";
  }
  function ensureMap() {
    if (map || typeof L === "undefined") return;
    map = L.map("leadMap").setView([28.29, -81.41], 10);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap"
    }).addTo(map);
    map.on("click", function (ev) {
      if (!movingId) return;
      setPin(movingId.kind, movingId.id, ev.latlng.lat, ev.latlng.lng);
      movingId = null;
      $("mapStatus").textContent = "Pin moved.";
      drawPins();
    });
  }
  function setPin(kind, id, lat, lng) {
    if (kind === "lead") {
      var leads = D.loadLeads();
      leads.forEach(function (e) { if (e.id === id) { e.lat = lat; e.lng = lng; e.updatedAt = Date.now(); } });
      D.persistLeads(leads);
    } else {
      var list = D.loadSaved();
      list.forEach(function (e) { if (e.id === id) { e.lat = lat; e.lng = lng; e.updatedAt = Date.now(); } });
      D.persistSaved(list);
    }
  }
  function drawPins() {
    if (!map) return;
    markers.forEach(function (m) { map.removeLayer(m); });
    markers = [];
    var items = mapItems();
    var bounds = [];
    items.forEach(function (it) {
      if (it.lat == null || it.lng == null) return;
      if (nearMe && myPos) {
        var d = map.distance(myPos, [it.lat, it.lng]);
        if (d > 8000) return;
      }
      var icon = L.divIcon({
        className: "",
        html: '<div style="width:18px;height:18px;border-radius:50%;background:' + colorFor(it.status) +
          ';border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></div>',
        iconSize: [18, 18], iconAnchor: [9, 9]
      });
      var m = L.marker([it.lat, it.lng], { icon: icon }).addTo(map);
      m.on("click", function () { showPick(it); });
      markers.push(m);
      bounds.push([it.lat, it.lng]);
    });
    if (myPos) {
      var me = L.circleMarker(myPos, { radius: 8, color: "#1d4ed8", fillOpacity: 0.9 }).addTo(map);
      markers.push(me);
      bounds.push(myPos);
    }
    if (bounds.length) map.fitBounds(bounds, { padding: [24, 24], maxZoom: 14 });
    setTimeout(function () { map.invalidateSize(); }, 200);
  }
  function showPick(it) {
    var box = $("mapPick");
    box.hidden = false;
    var tel = D.telHref(it.phone);
    box.innerHTML = "<b>" + (it.name || "No name") + "</b><div>" +
      [it.addr, it.city].filter(Boolean).join(", ") + "</div>" +
      '<div class="saved-actions">' +
      (tel ? '<button type="button" class="act-call" id="mapCallBtn">Call</button><button type="button" class="act-text" id="mapTextBtn">Text</button>' : "") +
      '<button type="button" class="act-load" id="mapOpenBtn">Open</button>' +
      '<button type="button" class="act-copy" id="mapMoveBtn">Move pin</button></div>';
    if ($("mapCallBtn")) $("mapCallBtn").onclick = function () {
      if (window.DeluxQuo) window.DeluxQuo.openCall(it.phone);
    };
    if ($("mapTextBtn")) $("mapTextBtn").onclick = function () {
      if (window.DeluxQuo) window.DeluxQuo.openText({
        phone: it.phone,
        kind: "Map text",
        record: { name: it.name, phone: it.phone, address: [it.addr, it.city].filter(Boolean).join(", "), status: it.status, source: it.kind === "estimate" ? "saved" : "lead" }
      });
    };
    $("mapOpenBtn").onclick = function () {
      $("mapPanel").hidden = true;
      if (it.kind === "estimate") {
        var list = D.loadSaved();
        for (var i = 0; i < list.length; i++) if (list[i].id === it.id) D.loadEstimate(list[i]);
      } else {
        $("leadsPanel").hidden = false;
        D.renderLeads();
      }
    };
    $("mapMoveBtn").onclick = function () {
      movingId = { kind: it.kind, id: it.id };
      $("mapStatus").textContent = "Tap the map to place this pin.";
    };
  }
  function geocodeOne(query) {
    var url = "https://nominatim.openstreetmap.org/search?format=json&limit=1&q=" + encodeURIComponent(query);
    return fetch(url, { headers: { Accept: "application/json" } }).then(function (r) { return r.json(); }).then(function (rows) {
      if (!rows || !rows[0]) return null;
      return { lat: +rows[0].lat, lng: +rows[0].lon };
    });
  }
  function geocodeMissing() {
    if (geoBusy) return;
    geoBusy = true;
    var cache = geoCache();
    var items = mapItems().filter(function (it) { return (it.lat == null || it.lng == null) && addrKey(it.addr, it.city); });
    var i = 0;
    $("mapStatus").textContent = items.length ? "Looking up addresses, one per second…" : "All addresses already have pins.";
    function next() {
      if (i >= items.length) {
        geoBusy = false;
        $("mapStatus").textContent = "Address lookup finished.";
        drawPins();
        return;
      }
      var it = items[i++];
      var key = addrKey(it.addr, it.city);
      var cached = cache[key];
      var wait = Promise.resolve(cached);
      if (!cached) {
        wait = geocodeOne(key + ", Florida").then(function (pt) {
          if (pt) { cache[key] = pt; saveGeo(cache); }
          return pt;
        }).catch(function () { return null; });
      }
      wait.then(function (pt) {
        if (pt) setPin(it.kind, it.id, pt.lat, pt.lng);
        setTimeout(next, cached ? 0 : 1100);
      });
    }
    next();
  }
  $("mapBtn").addEventListener("click", function () {
    $("mapPanel").hidden = false;
    $("mapStatus").textContent = navigator.onLine ? "" : "Map needs a connection. The rest of the app still works offline.";
    ensureMap();
    drawPins();
  });
  $("mapGeoBtn").addEventListener("click", geocodeMissing);
  $("mapAllBtn").addEventListener("click", function () {
    nearMe = false;
    $("mapAllBtn").classList.add("on");
    $("mapNearBtn").classList.remove("on");
    drawPins();
  });
  $("mapNearBtn").addEventListener("click", function () {
    if (!navigator.geolocation) { $("mapStatus").textContent = "This phone can't share location."; return; }
    $("mapStatus").textContent = "Getting your location…";
    navigator.geolocation.getCurrentPosition(function (pos) {
      myPos = [pos.coords.latitude, pos.coords.longitude];
      nearMe = true;
      $("mapNearBtn").classList.add("on");
      $("mapAllBtn").classList.remove("on");
      $("mapStatus").textContent = "Showing pins within about 5 miles.";
      drawPins();
    }, function () {
      $("mapStatus").textContent = "Location permission is needed for Near me.";
    }, { enableHighAccuracy: true, timeout: 10000 });
  });

  document.querySelectorAll("[data-close]").forEach(function (b) {
    b.addEventListener("click", function () { $(b.dataset.close).hidden = true; });
  });

  window.deluxSignatureBusy = function () {
    var approved = D.getSign() && D.getSign().png;
    return drawing || (signedInk && !approved);
  };

  fillPaySettings();
  sizePad();
  loadPhotosFor(D.getLoadedId() || "draft").then(purgeOrphanPhotos);
  fillSignPad();
  updateDepositBtn();
})();
