(function () {
  "use strict";
  var D = window.Delux;
  if (!D) return;
  var $ = D.$;

  var PHOTO_DB = "delux-gutters-photos";
  var houseKey = "house:draft";
  var houses = [];
  var showAfter = true;
  var side = "Front";
  var editIndex = -1;
  var tool = "gutter";
  var selected = -1;
  var run = [];
  var undoStack = [];
  var img = null;
  var view = { scale: 1, x: 0, y: 0 };
  var pointers = {};
  var pinch = null;
  var dragGround = false;
  var lastTap = 0;
  var lastTapPt = null;

  var COLORS = {
    white: "#f3f3f1", bronze: "#6d4c35", black: "#1c1c1c",
    almond: "#e4d0ad", grey: "#8b9198", gray: "#8b9198"
  };

  function gutterColor() {
    var name = String((D.getCust() && D.getCust().color) || "White").trim().toLowerCase();
    return COLORS[name] || "#f3f3f1";
  }
  function shade(hex, amt) {
    var n = parseInt(hex.slice(1), 16);
    var r = Math.max(0, Math.min(255, (n >> 16) + amt));
    var g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
    var b = Math.max(0, Math.min(255, (n & 255) + amt));
    return "rgb(" + r + "," + g + "," + b + ")";
  }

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

  function persistHouses() { return idbSet(houseKey, houses); }
  function loadHouses(key) {
    houseKey = "house:" + (key || "draft");
    return idbGet(houseKey).then(function (list) {
      houses = Array.isArray(list) ? list : [];
      renderHouseList();
    });
  }

  function compressImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var image = new Image();
      image.onload = function () {
        var max = 1400;
        var w = image.width, h = image.height;
        if (w > max || h > max) {
          var s = Math.min(max / w, max / h);
          w = Math.round(w * s); h = Math.round(h * s);
        }
        var canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        canvas.getContext("2d").drawImage(image, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL("image/jpeg", 0.74));
      };
      image.onerror = function () { URL.revokeObjectURL(url); reject(new Error("bad image")); };
      image.src = url;
    });
  }

  function drawMarkup(ctx, photo, w, h, color) {
    var items = photo.markup || [];
    var thick = Math.max(7, Math.round(Math.min(w, h) * 0.018));
    items.forEach(function (item, idx) {
      var on = idx === selected && editIndex >= 0 && houses[editIndex] === photo;
      if (item.type === "gutter" && item.points && item.points.length > 1) {
        drawGutter(ctx, item.points, w, h, thick, color, on);
      } else if (item.type === "down") {
        drawDown(ctx, item, photo.groundY, w, h, thick, color, on);
      }
    });
    if (run.length) {
      drawGutter(ctx, run, w, h, thick, color, true);
      run.forEach(function (p) {
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, Math.max(5, thick * 0.45), 0, Math.PI * 2);
        ctx.fillStyle = "#fff";
        ctx.fill();
      });
    }
  }

  function drawGutter(ctx, points, w, h, thick, color, selectedOn) {
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    points.forEach(function (p, i) {
      var x = p.x * w, y = p.y * h;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = shade(color, -55);
    ctx.lineWidth = thick + 3;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = thick;
    ctx.stroke();
    ctx.beginPath();
    points.forEach(function (p, i) {
      var x = p.x * w, y = p.y * h - thick * 0.28;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = "rgba(255,255,255,.55)";
    ctx.lineWidth = Math.max(1.5, thick * 0.18);
    ctx.stroke();
    if (selectedOn) {
      ctx.beginPath();
      points.forEach(function (p, i) {
        var x = p.x * w, y = p.y * h;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = "rgba(232,93,4,.9)";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  function drawDown(ctx, item, groundY, w, h, thick, color, selectedOn) {
    var x = item.x * w;
    var top = item.topY * h;
    var bot = (groundY == null ? 0.9 : groundY) * h;
    var dw = Math.max(5, thick * 0.72);
    ctx.fillStyle = shade(color, -50);
    ctx.fillRect(x - dw / 2 - 1, top, dw + 2, Math.max(8, bot - top));
    ctx.fillStyle = color;
    ctx.fillRect(x - dw / 2, top, dw, Math.max(8, bot - top));
    ctx.fillStyle = "rgba(255,255,255,.4)";
    ctx.fillRect(x - dw / 2 + 1, top, Math.max(1.5, dw * 0.22), Math.max(8, bot - top));
    var kick = dw * 1.6;
    ctx.beginPath();
    ctx.moveTo(x, bot - dw);
    ctx.lineTo(x, bot);
    ctx.lineTo(x + kick, bot + kick * 0.35);
    ctx.strokeStyle = color;
    ctx.lineWidth = dw;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
    if (selectedOn) {
      ctx.strokeStyle = "rgba(232,93,4,.95)";
      ctx.lineWidth = 2;
      ctx.strokeRect(x - dw, top - 2, dw * 2, bot - top + kick);
    }
  }

  function renderPhotoCanvas(photo, marked) {
    return new Promise(function (resolve) {
      var image = new Image();
      image.onload = function () {
        var canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        var ctx = canvas.getContext("2d");
        ctx.drawImage(image, 0, 0);
        if (marked) drawMarkup(ctx, photo, canvas.width, canvas.height, gutterColor());
        resolve(canvas);
      };
      image.src = photo.dataUrl;
    });
  }

  function renderHouseList() {
    var box = $("houseList");
    if (!houses.length) { box.innerHTML = ""; return; }
    box.innerHTML = houses.map(function (p, i) {
      return '<div class="house-card" data-house="' + i + '">' +
        '<canvas data-house-canvas="' + i + '"></canvas>' +
        '<div class="house-meta"><input data-house-label="' + i + '" maxlength="40" value="' +
        String(p.label || "").replace(/"/g, "&quot;") + '" /></div>' +
        '<div class="house-btns"><button type="button" class="house-mark" data-house-edit="' + i + '">Mark gutters</button>' +
        '<button type="button" class="house-del" data-house-del="' + i + '">Remove</button></div></div>';
    }).join("");
    houses.forEach(function (p, i) {
      renderPhotoCanvas(p, showAfter).then(function (canvas) {
        var dest = box.querySelector('canvas[data-house-canvas="' + i + '"]');
        if (!dest) return;
        dest.width = canvas.width;
        dest.height = canvas.height;
        dest.getContext("2d").drawImage(canvas, 0, 0);
      });
    });
  }

  function currentPhoto() { return houses[editIndex]; }

  function fitView() {
    var stage = $("markupStage");
    var canvas = $("markupCanvas");
    var rect = stage.getBoundingClientRect();
    var ratio = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(rect.width * ratio));
    canvas.height = Math.max(1, Math.round(rect.height * ratio));
    if (!img) return;
    var sx = canvas.width / img.width;
    var sy = canvas.height / img.height;
    view.scale = Math.min(sx, sy);
    view.x = (canvas.width - img.width * view.scale) / 2;
    view.y = (canvas.height - img.height * view.scale) / 2;
  }

  function drawEditor() {
    var canvas = $("markupCanvas");
    var ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!img || !currentPhoto()) return;
    ctx.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
    ctx.drawImage(img, 0, 0);
    drawMarkup(ctx, currentPhoto(), img.width, img.height, gutterColor());
    var gy = (currentPhoto().groundY == null ? 0.9 : currentPhoto().groundY) * img.height;
    ctx.strokeStyle = "rgba(255, 210, 80, .95)";
    ctx.lineWidth = 3 / view.scale;
    ctx.setLineDash([10 / view.scale, 8 / view.scale]);
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(img.width, gy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(255,210,80,.95)";
    ctx.font = Math.max(14, 16 / view.scale) + "px sans-serif";
    ctx.fillText("Ground", 8, gy - 6 / view.scale);
  }

  function canvasPoint(ev) {
    var canvas = $("markupCanvas");
    var rect = canvas.getBoundingClientRect();
    var ratio = canvas.width / rect.width;
    var cx = (ev.clientX - rect.left) * ratio;
    var cy = (ev.clientY - rect.top) * ratio;
    return {
      x: (cx - view.x) / view.scale / img.width,
      y: (cy - view.y) / view.scale / img.height,
      cx: cx, cy: cy
    };
  }

  function pushUndo() {
    var photo = currentPhoto();
    undoStack.push(JSON.stringify({ markup: photo.markup, groundY: photo.groundY, run: run }));
    if (undoStack.length > 40) undoStack.shift();
  }

  function hitItem(pt) {
    var photo = currentPhoto();
    var items = photo.markup || [];
    for (var i = items.length - 1; i >= 0; i--) {
      var item = items[i];
      if (item.type === "down") {
        if (Math.abs(pt.x - item.x) < 0.035 && pt.y >= item.topY - 0.03 && pt.y <= (photo.groundY || 0.9) + 0.04) return i;
      } else if (item.points) {
        for (var s = 1; s < item.points.length; s++) {
          if (distToSeg(pt, item.points[s - 1], item.points[s]) < 0.03) return i;
        }
      }
    }
    return -1;
  }
  function distToSeg(p, a, b) {
    var dx = b.x - a.x, dy = b.y - a.y;
    var len = dx * dx + dy * dy || 1;
    var t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len));
    var x = a.x + t * dx, y = a.y + t * dy;
    return Math.hypot(p.x - x, p.y - y);
  }

  function snapGutterEnd(pt) {
    var photo = currentPhoto();
    var best = null, bestD = 0.045;
    (photo.markup || []).forEach(function (item) {
      if (item.type !== "gutter" || !item.points) return;
      [item.points[0], item.points[item.points.length - 1]].forEach(function (end) {
        var d = Math.hypot(pt.x - end.x, pt.y - end.y);
        if (d < bestD) { bestD = d; best = end; }
      });
    });
    return best ? { x: best.x, y: best.y } : pt;
  }

  function finishRun() {
    if (run.length > 1) {
      pushUndo();
      currentPhoto().markup.push({ id: D.uid(), type: "gutter", points: run.slice() });
      persistHouses();
    }
    run = [];
    drawEditor();
  }

  function onTap(pt) {
    var photo = currentPhoto();
    var now = Date.now();
    var dbl = lastTapPt && now - lastTap < 320 && Math.hypot(pt.x - lastTapPt.x, pt.y - lastTapPt.y) < 0.04;
    lastTap = now;
    lastTapPt = pt;

    if (Math.abs(pt.y - (photo.groundY == null ? 0.9 : photo.groundY)) < 0.025 && tool !== "gutter") {
      return;
    }

    var hit = hitItem(pt);
    var hitItemData = hit >= 0 ? photo.markup[hit] : null;
    var selectOnly = hit >= 0 && run.length === 0 && (tool === "gutter" || (hitItemData && hitItemData.type === "down"));
    if (selectOnly) {
      selected = hit;
      $("markupHint").textContent = "Selected. Tap Delete to remove it.";
      drawEditor();
      return;
    }
    selected = -1;

    if (tool === "gutter") {
      if (dbl && run.length) { finishRun(); return; }
      var next = { x: clamp01(pt.x), y: clamp01(pt.y) };
      if (run.length) {
        var prev = run[run.length - 1];
        if (Math.abs(next.y - prev.y) < 0.03) next.y = prev.y;
      }
      run.push(next);
      if (run.length >= 2) {
        $("markupHint").textContent = "Gutter placed. Tap again to continue around a corner, or Finish run.";
      } else {
        $("markupHint").textContent = "Tap the other end of this roof edge.";
      }
      drawEditor();
      return;
    }

    var top = snapGutterEnd(pt);
    pushUndo();
    photo.markup.push({ id: D.uid(), type: "down", x: clamp01(top.x), topY: clamp01(top.y) });
    persistHouses();
    $("markupHint").textContent = "Downspout placed to the ground line.";
    drawEditor();
  }

  function clamp01(n) { return Math.max(0, Math.min(1, n)); }

  function openEditor(i) {
    editIndex = i;
    selected = -1;
    run = [];
    undoStack = [];
    tool = "gutter";
    var photo = houses[i];
    if (photo.groundY == null) photo.groundY = 0.9;
    $("markupEditor").hidden = false;
    $("markupTitle").textContent = photo.label || "House preview";
    setTool("gutter");
    img = new Image();
    img.onload = function () { fitView(); drawEditor(); };
    img.src = photo.dataUrl;
  }
  function closeEditor() {
    if (run.length > 1) finishRun();
    else run = [];
    $("markupEditor").hidden = true;
    persistHouses().then(renderHouseList);
  }
  function setTool(next) {
    tool = next;
    document.querySelectorAll("#markupTools button").forEach(function (b) {
      b.classList.toggle("on", b.dataset.tool === tool);
    });
    $("markupHint").textContent = tool === "gutter"
      ? "Tap the start and end of the roof edge. Tap again to go around a corner."
      : "Drag the ground line once. Then tap a corner to drop a downspout.";
  }

  $("houseSideRow").addEventListener("click", function (ev) {
    var btn = ev.target.closest ? ev.target.closest("button[data-side]") : null;
    if (!btn) return;
    side = btn.dataset.side;
    document.querySelectorAll("#houseSideRow button").forEach(function (b) { b.classList.toggle("on", b === btn); });
  });
  $("previewToggle").addEventListener("click", function (ev) {
    var btn = ev.target.closest ? ev.target.closest("button[data-view]") : null;
    if (!btn) return;
    showAfter = btn.dataset.view === "after";
    document.querySelectorAll("#previewToggle button").forEach(function (b) { b.classList.toggle("on", b === btn); });
    renderHouseList();
  });
  function addHouseFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return Promise.resolve();
    return files.reduce(function (chain, file) {
      return chain.then(function () {
        return compressImage(file).then(function (dataUrl) {
          houses.push({ id: D.uid(), label: side, dataUrl: dataUrl, groundY: 0.9, markup: [], createdAt: Date.now() });
        });
      });
    }, Promise.resolve()).then(function () {
      renderHouseList();
      return persistHouses();
    });
  }
  function bindHouseInput(id) {
    $(id).addEventListener("change", function (ev) {
      var files = Array.prototype.slice.call(ev.target.files || []);
      ev.target.value = "";
      addHouseFiles(files);
    });
  }
  bindHouseInput("houseInput");
  bindHouseInput("houseGallery");
  $("houseList").addEventListener("click", function (ev) {
    var edit = ev.target.closest ? ev.target.closest("button[data-house-edit]") : null;
    var del = ev.target.closest ? ev.target.closest("button[data-house-del]") : null;
    if (edit) openEditor(+edit.dataset.houseEdit);
    if (del) {
      houses.splice(+del.dataset.houseDel, 1);
      renderHouseList();
      persistHouses();
    }
  });
  $("houseList").addEventListener("input", function (ev) {
    var inp = ev.target.closest ? ev.target.closest("input[data-house-label]") : null;
    if (!inp) return;
    var i = +inp.dataset.houseLabel;
    if (houses[i]) { houses[i].label = inp.value; persistHouses(); }
  });

  document.querySelectorAll("#markupTools button").forEach(function (b) {
    b.addEventListener("click", function () { setTool(b.dataset.tool); });
  });
  $("markupDoneBtn").addEventListener("click", closeEditor);
  $("markupDoneBtn2").addEventListener("click", function () {
    if (run.length) finishRun();
    else closeEditor();
  });
  $("markupUndoBtn").addEventListener("click", function () {
    if (run.length) { run.pop(); drawEditor(); return; }
    var prev = undoStack.pop();
    if (!prev || !currentPhoto()) return;
    var data = JSON.parse(prev);
    currentPhoto().markup = data.markup || [];
    currentPhoto().groundY = data.groundY;
    run = data.run || [];
    persistHouses();
    drawEditor();
  });
  $("markupDelBtn").addEventListener("click", function () {
    if (selected < 0 || !currentPhoto()) return;
    pushUndo();
    currentPhoto().markup.splice(selected, 1);
    selected = -1;
    persistHouses();
    drawEditor();
  });

  var stage = $("markupStage");
  stage.addEventListener("pointerdown", function (ev) {
    if ($("markupEditor").hidden || !img) return;
    stage.setPointerCapture(ev.pointerId);
    pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
    var ids = Object.keys(pointers);
    if (ids.length === 2) {
      var a = pointers[ids[0]], b = pointers[ids[1]];
      pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), scale: view.scale, x: view.x, y: view.y };
      return;
    }
    var pt = canvasPoint(ev);
    var gy = currentPhoto().groundY == null ? 0.9 : currentPhoto().groundY;
    if (Math.abs(pt.y - gy) < 0.03) {
      dragGround = true;
      pushUndo();
    }
  });
  stage.addEventListener("pointermove", function (ev) {
    if (!pointers[ev.pointerId]) return;
    pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
    var ids = Object.keys(pointers);
    if (ids.length === 2 && pinch) {
      var a = pointers[ids[0]], b = pointers[ids[1]];
      var dist = Math.hypot(a.x - b.x, a.y - b.y);
      var next = Math.max(0.4, Math.min(6, pinch.scale * (dist / (pinch.dist || 1))));
      view.scale = next;
      drawEditor();
      return;
    }
    if (dragGround && currentPhoto()) {
      currentPhoto().groundY = clamp01(canvasPoint(ev).y);
      drawEditor();
    }
  });
  function endPointer(ev) {
    var wasDrag = dragGround;
    var count = Object.keys(pointers).length;
    delete pointers[ev.pointerId];
    if (Object.keys(pointers).length < 2) pinch = null;
    if (wasDrag) {
      dragGround = false;
      persistHouses();
      return;
    }
    if (count === 1 && img && !$("markupEditor").hidden) onTap(canvasPoint(ev));
  }
  stage.addEventListener("pointerup", endPointer);
  stage.addEventListener("pointercancel", endPointer);
  window.addEventListener("resize", function () {
    if (!$("markupEditor").hidden) { fitView(); drawEditor(); }
  });

  function moveHouseKey(from, to) {
    return idbGet("house:" + from).then(function (list) {
      if (!list || !list.length) return;
      return idbSet("house:" + to, list).then(function () {
        if (String(from).indexOf("draft") === 0) return idbDel("house:" + from);
      });
    });
  }
  var prevSave = window.deluxAfterSave;
  window.deluxAfterSave = function (id) {
    var prev = houseKey.replace(/^house:/, "");
    if (prevSave) prevSave(id);
    houseKey = "house:" + id;
    persistHouses().then(function () {
      if (prev && prev !== id) return moveHouseKey(prev, id);
    });
  };
  var prevLoad = window.deluxAfterLoad;
  window.deluxAfterLoad = function (e) {
    if (prevLoad) prevLoad(e);
    loadHouses(e && e.id ? e.id : "draft");
  };
  var prevBlank = window.deluxAfterBlank;
  window.deluxAfterBlank = function () {
    if (prevBlank) prevBlank();
    houses = [];
    houseKey = "house:draft-" + Date.now();
    renderHouseList();
  };
  var prevRestore = window.deluxRestoreExtra;
  window.deluxRestoreExtra = function (data) {
    var ready = prevRestore ? prevRestore(data) : Promise.resolve();
    return Promise.resolve(ready).then(function () {
      return loadHouses(D.getLoadedId() || houseKey.replace(/^house:/, ""));
    });
  };

  function markedPages() {
    var es = D.getLang() === "es";
    var title = es ? "Sus nuevas canaletas" : "Your new gutters";
    return Promise.all(houses.map(function (p) {
      return renderPhotoCanvas(p, true).then(function (canvas) {
        return { label: p.label || "", canvas: canvas, title: title };
      });
    }));
  }
  var prevPdf = window.deluxPdfExtra;
  window.deluxPdfExtra = function (pdf) {
    var first = prevPdf ? Promise.resolve(prevPdf(pdf)) : Promise.resolve();
    return first.then(function () {
      if (!houses.length) return;
      return markedPages().then(function (pages) {
        pages.forEach(function (page) {
          pdf.addPage([612, 792], "portrait");
          pdf.setFontSize(16);
          pdf.text(page.title + (page.label ? " — " + page.label : ""), 36, 40);
          var imgData = page.canvas.toDataURL("image/jpeg", 0.84);
          var maxW = 540, maxH = 700;
          var scale = Math.min(maxW / page.canvas.width, maxH / page.canvas.height);
          var w = page.canvas.width * scale, h = page.canvas.height * scale;
          pdf.addImage(imgData, "JPEG", (612 - w) / 2, 56, w, h);
        });
      });
    });
  };

  $("dlPng").addEventListener("click", function () {
    if (!houses.length) return;
    markedPages().then(function (pages) {
      pages.forEach(function (page, i) {
        page.canvas.toBlob(function (blob) {
          if (blob) D.downloadBlob(blob, "Delux-Preview-" + (page.label || (i + 1)) + ".jpg");
        }, "image/jpeg", 0.86);
      });
    });
  });

  function refreshColor() { renderHouseList(); if (!$("markupEditor").hidden) drawEditor(); }
  $("custColor").addEventListener("input", refreshColor);
  $("colorChips").addEventListener("click", function () { setTimeout(refreshColor, 0); });

  window.DeluxPreview = {
    houses: function () { return houses; },
    openEditor: openEditor,
    tapNorm: function (x, y) { onTap({ x: x, y: y }); },
    setTool: setTool,
    finishRun: finishRun,
    renderPhotoCanvas: renderPhotoCanvas
  };

  loadHouses(D.getLoadedId() || "draft");
})();
