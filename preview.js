(function () {
  "use strict";
  var D = window.Delux;
  if (!D) return;
  var $ = D.$;

  var PHOTO_DB = "delux-gutters-photos";
  var SNAP_KEY = "delux-preview-snap";
  var houseKey = "house:draft";
  var houses = [];
  var showAfter = true;
  var side = "Front";
  var editIndex = -1;
  var tool = "gutter";
  var selected = -1;
  var pending = null;
  var extending = false;
  var undoStack = [];
  var redoStack = [];
  var img = null;
  var baseCanvas = null;
  var view = { scale: 1, x: 0, y: 0 };
  var pointers = {};
  var pinch = null;
  var gesture = null;
  var snapLevel = true;
  var raf = 0;
  var sliderUndo = false;
  var TAP_SLOP = 12;
  var HANDLE_PX = 22;

  var COLORS = {
    white: "#f3f3f1", bronze: "#6d4c35", black: "#1c1c1c",
    almond: "#e4d0ad", grey: "#8b9198", gray: "#8b9198"
  };

  try { snapLevel = localStorage.getItem(SNAP_KEY) !== "0"; } catch (e) {}

  function gutterColor() {
    var name = String((D.getCust() && D.getCust().color) || "White").trim().toLowerCase();
    return COLORS[name] || "#f3f3f1";
  }
  function parseHex(hex) {
    var n = parseInt(String(hex).replace("#", ""), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  function shadeRgb(c, amt) {
    return {
      r: Math.max(0, Math.min(255, c.r + amt)),
      g: Math.max(0, Math.min(255, c.g + amt)),
      b: Math.max(0, Math.min(255, c.b + amt))
    };
  }
  function cssRgb(c, a) {
    return a == null
      ? "rgb(" + c.r + "," + c.g + "," + c.b + ")"
      : "rgba(" + c.r + "," + c.g + "," + c.b + "," + a + ")";
  }
  function clamp01(n) { return Math.max(0, Math.min(1, n)); }
  function hypot(dx, dy) { return Math.sqrt(dx * dx + dy * dy); }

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

  function migratePhoto(photo) {
    if (!photo) return photo;
    if (photo.groundY == null) photo.groundY = 0.9;
    var src = Array.isArray(photo.markup) ? photo.markup : [];
    var next = [];
    src.forEach(function (item) {
      if (!item) return;
      if (item.type === "gutter" && item.points && item.points.length > 2) {
        for (var i = 1; i < item.points.length; i++) {
          next.push({
            id: D.uid(),
            type: "gutter",
            points: [
              { x: item.points[i - 1].x, y: item.points[i - 1].y },
              { x: item.points[i].x, y: item.points[i].y }
            ],
            flip: !!item.flip,
            size: item.size || 1,
            tilt: item.tilt || 0
          });
        }
      } else if (item.type === "gutter" && item.points && item.points.length > 1) {
        next.push({
          id: item.id || D.uid(),
          type: "gutter",
          points: item.points.map(function (p) { return { x: p.x, y: p.y }; }),
          flip: !!item.flip,
          size: item.size || 1,
          tilt: item.tilt || 0
        });
      } else if (item.type === "down") {
        next.push({
          id: item.id || D.uid(),
          type: "down",
          x: item.x,
          topY: item.topY,
          botY: item.botY == null ? photo.groundY : item.botY,
          flip: !!item.flip,
          size: item.size || 1
        });
      }
    });
    photo.markup = next;
    return photo;
  }

  function persistHouses() { return idbSet(houseKey, houses); }
  function loadHouses(key) {
    houseKey = "house:" + (key || "draft");
    return idbGet(houseKey).then(function (list) {
      houses = (Array.isArray(list) ? list : []).map(migratePhoto);
      renderHouseList();
      return persistHouses();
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

  function cacheBaseImage() {
    if (!img) { baseCanvas = null; return; }
    baseCanvas = document.createElement("canvas");
    baseCanvas.width = img.width;
    baseCanvas.height = img.height;
    baseCanvas.getContext("2d").drawImage(img, 0, 0);
  }

  function gutterThick(w, h, item) {
    var size = (item && item.size) || 1;
    return Math.max(11, Math.min(w, h) * 0.034) * size;
  }
  function contrastEdge(color) {
    var lum = 0.3 * color.r + 0.59 * color.g + 0.11 * color.b;
    return lum > 150 ? "rgba(35,32,28,.72)" : "rgba(255,255,255,.28)";
  }
  function downWidth(w, h, item) {
    return Math.max(6, gutterThick(w, h, item) * 0.52);
  }

  function runNormal(a, b, flip) {
    var dx = b.x - a.x, dy = b.y - a.y;
    var len = hypot(dx, dy) || 1;
    var nx = -dy / len, ny = dx / len;
    if (ny < 0 || (ny === 0 && nx < 0)) { nx = -nx; ny = -ny; }
    if (flip) { nx = -nx; ny = -ny; }
    return { x: nx, y: ny, tx: dx / len, ty: dy / len };
  }

  function stationsFor(points, w, h, item) {
    var pts = points.map(function (p) { return { x: p.x * w, y: p.y * h }; });
    var total = 0;
    var segs = [];
    for (var i = 1; i < pts.length; i++) {
      var len = hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      segs.push(len);
      total += len;
    }
    var tilt = (item && item.tilt) || 0;
    var base = gutterThick(w, h, item);
    var out = [];
    var walked = 0;
    for (var s = 1; s < pts.length; s++) {
      var a = pts[s - 1], b = pts[s];
      var n = runNormal(a, b, item && item.flip);
      var steps = Math.max(1, Math.round(segs[s - 1] / 18));
      for (var k = s === 1 ? 0 : 1; k <= steps; k++) {
        var t = k / steps;
        var along = total ? (walked + segs[s - 1] * t) / total : 0;
        var thick = base * (1 + tilt * (along - 0.5) * 0.7);
        out.push({
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          nx: n.x, ny: n.y, tx: n.tx, ty: n.ty,
          thick: Math.max(6, thick)
        });
      }
      walked += segs[s - 1];
    }
    return out;
  }

  function edgePoint(st, frac) {
    return {
      x: st.x + st.nx * st.thick * frac,
      y: st.y + st.ny * st.thick * frac
    };
  }

  function traceBand(ctx, stations, backFrac, frontFrac) {
    if (stations.length < 2) return;
    ctx.beginPath();
    var p = edgePoint(stations[0], backFrac);
    ctx.moveTo(p.x, p.y);
    for (var i = 1; i < stations.length; i++) {
      p = edgePoint(stations[i], backFrac);
      ctx.lineTo(p.x, p.y);
    }
    for (var j = stations.length - 1; j >= 0; j--) {
      p = edgePoint(stations[j], frontFrac);
      ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
  }

  function strokeAlong(ctx, stations, frac) {
    if (stations.length < 2) return;
    ctx.beginPath();
    var p = edgePoint(stations[0], frac);
    ctx.moveTo(p.x, p.y);
    for (var i = 1; i < stations.length; i++) {
      p = edgePoint(stations[i], frac);
      ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
  }

  function drawEndCap(ctx, st, color, outward) {
    var back = edgePoint(st, -0.2);
    var front = edgePoint(st, 0.86);
    var hw = st.thick * 0.16;
    var ox = st.tx * hw * outward;
    var oy = st.ty * hw * outward;
    ctx.beginPath();
    ctx.moveTo(back.x - ox, back.y - oy);
    ctx.lineTo(back.x + ox * 0.2, back.y + oy * 0.2);
    ctx.lineTo(front.x + ox * 0.2, front.y + oy * 0.2);
    ctx.lineTo(front.x - ox, front.y - oy);
    ctx.closePath();
    var g = ctx.createLinearGradient(back.x, back.y, front.x, front.y);
    g.addColorStop(0, cssRgb(shadeRgb(color, -30)));
    g.addColorStop(0.45, cssRgb(shadeRgb(color, 18)));
    g.addColorStop(1, cssRgb(shadeRgb(color, -40)));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = cssRgb(shadeRgb(color, -55), 0.7);
    ctx.lineWidth = Math.max(1, st.thick * 0.06);
    ctx.stroke();
  }

  function drawHangers(ctx, stations, color) {
    if (stations.length < 2) return;
    var dist = 0;
    var nextAt = stations[0].thick * 2.4;
    var spacing = Math.max(28, stations[0].thick * 3.1);
    ctx.fillStyle = cssRgb(shadeRgb(color, -70), 0.85);
    for (var i = 1; i < stations.length; i++) {
      var a = stations[i - 1], b = stations[i];
      var seg = hypot(b.x - a.x, b.y - a.y);
      while (dist + seg >= nextAt) {
        var t = (nextAt - dist) / (seg || 1);
        var st = {
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          nx: a.nx, ny: a.ny, thick: a.thick
        };
        var p1 = edgePoint(st, -0.22);
        var p2 = edgePoint(st, 0.08);
        ctx.save();
        ctx.translate(p1.x, p1.y);
        ctx.rotate(Math.atan2(st.ny, st.nx));
        ctx.fillRect(-st.thick * 0.07, 0, st.thick * 0.14, hypot(p2.x - p1.x, p2.y - p1.y));
        ctx.restore();
        nextAt += spacing;
      }
      dist += seg;
    }
  }

  function drawGutter(ctx, item, w, h, color, selectedOn) {
    var stations = stationsFor(item.points, w, h, item);
    if (stations.length < 2) return;
    var rgb = parseHex(color);
    var mid = stations[Math.floor(stations.length / 2)];
    var back = edgePoint(mid, -0.2);
    var front = edgePoint(mid, 0.88);

    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.5)";
    ctx.shadowBlur = mid.thick * 0.7;
    ctx.shadowOffsetX = mid.nx * mid.thick * 0.42;
    ctx.shadowOffsetY = mid.ny * mid.thick * 0.42;
    traceBand(ctx, stations, -0.16, 0.84);
    ctx.fillStyle = "rgba(20,16,12,.55)";
    ctx.fill();
    ctx.restore();

    traceBand(ctx, stations, -0.24, 0.92);
    ctx.fillStyle = contrastEdge(rgb);
    ctx.fill();

    var body = ctx.createLinearGradient(back.x, back.y, front.x, front.y);
    body.addColorStop(0, cssRgb(shadeRgb(rgb, -55)));
    body.addColorStop(0.1, cssRgb(shadeRgb(rgb, -10)));
    body.addColorStop(0.22, cssRgb(shadeRgb(rgb, 32)));
    body.addColorStop(0.4, cssRgb(rgb));
    body.addColorStop(0.55, cssRgb(shadeRgb(rgb, 26)));
    body.addColorStop(0.7, cssRgb(shadeRgb(rgb, 8)));
    body.addColorStop(0.84, cssRgb(shadeRgb(rgb, -18)));
    body.addColorStop(1, cssRgb(shadeRgb(rgb, -48)));
    traceBand(ctx, stations, -0.18, 0.86);
    ctx.fillStyle = body;
    ctx.fill();

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = cssRgb(shadeRgb(rgb, 62), 0.95);
    ctx.lineWidth = Math.max(1.4, mid.thick * 0.1);
    strokeAlong(ctx, stations, -0.12);

    ctx.strokeStyle = cssRgb(shadeRgb(rgb, -40), 0.35);
    ctx.lineWidth = Math.max(1.6, mid.thick * 0.14);
    strokeAlong(ctx, stations, 0.08);

    ctx.strokeStyle = cssRgb(shadeRgb(rgb, 50), 0.75);
    ctx.lineWidth = Math.max(1.6, mid.thick * 0.13);
    strokeAlong(ctx, stations, 0.3);

    ctx.strokeStyle = cssRgb(shadeRgb(rgb, -42), 0.55);
    ctx.lineWidth = Math.max(1.4, mid.thick * 0.1);
    strokeAlong(ctx, stations, 0.48);

    ctx.strokeStyle = cssRgb(shadeRgb(rgb, 55), 0.85);
    ctx.lineWidth = Math.max(1.5, mid.thick * 0.12);
    strokeAlong(ctx, stations, 0.64);

    ctx.strokeStyle = cssRgb(shadeRgb(rgb, -55), 0.75);
    ctx.lineWidth = Math.max(1.3, mid.thick * 0.09);
    strokeAlong(ctx, stations, 0.82);

    drawHangers(ctx, stations, rgb);
    drawEndCap(ctx, stations[0], rgb, -1);
    drawEndCap(ctx, stations[stations.length - 1], rgb, 1);

    if (selectedOn) {
      ctx.save();
      ctx.strokeStyle = "rgba(232,93,4,.95)";
      ctx.lineWidth = Math.max(2, mid.thick * 0.1);
      ctx.setLineDash([7, 5]);
      traceBand(ctx, stations, -0.28, 0.96);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
  }

  function drawDown(ctx, item, w, h, color, selectedOn) {
    var rgb = parseHex(color);
    var dw = downWidth(w, h, item);
    var x = item.x * w;
    var top = item.topY * h;
    var bot = (item.botY == null ? 0.9 : item.botY) * h;
    if (bot < top + dw * 1.4) bot = top + dw * 1.4;
    var dir = item.flip ? -1 : 1;
    var elbow = dw * 1.15;
    var pipeTop = top + elbow * 0.72;
    var pipeBot = bot - elbow * 0.55;
    var kick = dw * 1.55;

    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.4)";
    ctx.shadowBlur = dw * 0.5;
    ctx.shadowOffsetX = dir * dw * 0.2;
    ctx.shadowOffsetY = dw * 0.14;
    ctx.fillStyle = contrastEdge(rgb);
    ctx.fillRect(x - dw * 0.58, top - dw * 0.28, dw * 1.16, dw * 0.62);
    ctx.fillRect(x + dir * dw * 0.18 - dw * 0.58, pipeTop, dw * 1.16, Math.max(4, pipeBot - pipeTop));
    ctx.restore();

    var outletG = ctx.createLinearGradient(x - dw * 0.5, top, x + dw * 0.5, top);
    outletG.addColorStop(0, cssRgb(shadeRgb(rgb, -40)));
    outletG.addColorStop(0.5, cssRgb(shadeRgb(rgb, 20)));
    outletG.addColorStop(1, cssRgb(shadeRgb(rgb, -35)));
    ctx.fillStyle = outletG;
    ctx.fillRect(x - dw * 0.48, top - dw * 0.22, dw * 0.96, dw * 0.5);
    ctx.strokeStyle = cssRgb(shadeRgb(rgb, -55), 0.7);
    ctx.lineWidth = 1;
    ctx.strokeRect(x - dw * 0.48, top - dw * 0.22, dw * 0.96, dw * 0.5);

    function pipeGradient(x0) {
      var g = ctx.createLinearGradient(x0 - dw / 2, 0, x0 + dw / 2, 0);
      g.addColorStop(0, cssRgb(shadeRgb(rgb, -46)));
      g.addColorStop(0.18, cssRgb(shadeRgb(rgb, 18)));
      g.addColorStop(0.38, cssRgb(rgb));
      g.addColorStop(0.55, cssRgb(shadeRgb(rgb, 26)));
      g.addColorStop(0.78, cssRgb(shadeRgb(rgb, -6)));
      g.addColorStop(1, cssRgb(shadeRgb(rgb, -50)));
      return g;
    }

    ctx.beginPath();
    ctx.moveTo(x, top + dw * 0.18);
    ctx.quadraticCurveTo(x, pipeTop - dw * 0.1, x + dir * dw * 0.18, pipeTop);
    ctx.strokeStyle = pipeGradient(x);
    ctx.lineWidth = dw;
    ctx.lineCap = "butt";
    ctx.stroke();

    var px = x + dir * dw * 0.18;
    ctx.fillStyle = pipeGradient(px);
    ctx.fillRect(px - dw / 2, pipeTop, dw, Math.max(4, pipeBot - pipeTop));
    ctx.strokeStyle = contrastEdge(rgb);
    ctx.lineWidth = Math.max(1, dw * 0.08);
    ctx.strokeRect(px - dw / 2, pipeTop, dw, Math.max(4, pipeBot - pipeTop));

    ctx.save();
    ctx.beginPath();
    ctx.rect(px - dw / 2, pipeTop, dw, Math.max(4, pipeBot - pipeTop));
    ctx.clip();
    for (var r = 1; r <= 4; r++) {
      var rx = px - dw / 2 + (dw * r) / 5;
      ctx.strokeStyle = r % 2 ? "rgba(255,255,255,.28)" : "rgba(0,0,0,.2)";
      ctx.lineWidth = Math.max(0.8, dw * 0.06);
      ctx.beginPath();
      ctx.moveTo(rx, pipeTop);
      ctx.lineTo(rx, pipeBot);
      ctx.stroke();
    }
    ctx.restore();

    ctx.beginPath();
    ctx.moveTo(px, pipeBot);
    ctx.quadraticCurveTo(px, bot, px + dir * kick * 0.35, bot + dw * 0.05);
    ctx.lineTo(px + dir * kick, bot + dw * 0.22);
    ctx.strokeStyle = pipeGradient(px);
    ctx.lineWidth = dw;
    ctx.lineCap = "round";
    ctx.stroke();

    ctx.fillStyle = cssRgb(shadeRgb(rgb, -18));
    ctx.beginPath();
    ctx.ellipse(px + dir * kick, bot + dw * 0.22, dw * 0.42, dw * 0.28, 0, 0, Math.PI * 2);
    ctx.fill();

    var straps = Math.max(2, Math.round((pipeBot - pipeTop) / Math.max(36, h * 0.11)));
    for (var s = 1; s <= straps; s++) {
      var sy = pipeTop + (pipeBot - pipeTop) * (s / (straps + 1));
      ctx.fillStyle = cssRgb(shadeRgb(rgb, -38));
      ctx.fillRect(px - dw * 0.72, sy - dw * 0.12, dw * 1.44, dw * 0.24);
      ctx.fillStyle = cssRgb(shadeRgb(rgb, 30), 0.7);
      ctx.fillRect(px - dw * 0.72, sy - dw * 0.12, dw * 1.44, dw * 0.07);
      ctx.fillStyle = "#3a3a3a";
      ctx.beginPath();
      ctx.arc(px - dw * 0.58, sy, Math.max(1.1, dw * 0.08), 0, Math.PI * 2);
      ctx.arc(px + dw * 0.58, sy, Math.max(1.1, dw * 0.08), 0, Math.PI * 2);
      ctx.fill();
    }

    if (selectedOn) {
      ctx.strokeStyle = "rgba(232,93,4,.95)";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(px - dw * 0.9, top - dw * 0.4, dw * 1.8 + kick, bot - top + dw * 0.9);
      ctx.setLineDash([]);
    }
  }

  function drawHandles(ctx, photo, w, h) {
    if (selected < 0 || !photo.markup[selected]) return;
    var item = photo.markup[selected];
    var r = Math.max(9, Math.min(w, h) * 0.018);
    function handle(x, y) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.lineWidth = Math.max(2, r * 0.22);
      ctx.strokeStyle = "#e85d04";
      ctx.stroke();
    }
    if (item.type === "gutter") {
      item.points.forEach(function (p) { handle(p.x * w, p.y * h); });
    } else if (item.type === "down") {
      handle(item.x * w, item.topY * h);
      handle(item.x * w + (item.flip ? -1 : 1) * downWidth(w, h, item) * 0.18, (item.botY == null ? photo.groundY : item.botY) * h);
    }
  }

  function drawMarkup(ctx, photo, w, h, color, opts) {
    opts = opts || {};
    var items = photo.markup || [];
    items.forEach(function (item, idx) {
      var on = !!opts.selection && idx === selected && editIndex >= 0 && houses[editIndex] === photo;
      if (item.type === "gutter" && item.points && item.points.length > 1) {
        drawGutter(ctx, item, w, h, color, on);
      } else if (item.type === "down") {
        drawDown(ctx, item, w, h, color, on);
      }
    });
    if (opts.selection && pending) {
      ctx.beginPath();
      ctx.arc(pending.x * w, pending.y * h, Math.max(6, Math.min(w, h) * 0.012), 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.strokeStyle = "#e85d04";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (opts.selection) drawHandles(ctx, photo, w, h);
  }

  function renderPhotoCanvas(photo, marked) {
    migratePhoto(photo);
    return new Promise(function (resolve) {
      var image = new Image();
      image.onload = function () {
        var canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        var ctx = canvas.getContext("2d");
        ctx.drawImage(image, 0, 0);
        if (marked) drawMarkup(ctx, photo, canvas.width, canvas.height, gutterColor(), { selection: false });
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
    var ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(rect.width * ratio));
    canvas.height = Math.max(1, Math.round(rect.height * ratio));
    canvas.style.width = rect.width + "px";
    canvas.style.height = rect.height + "px";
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
    if (!img || !currentPhoto() || !baseCanvas) return;
    ctx.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
    ctx.drawImage(baseCanvas, 0, 0);
    drawMarkup(ctx, currentPhoto(), img.width, img.height, gutterColor(), { selection: true });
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
    ctx.beginPath();
    ctx.arc(img.width - 18 / view.scale, gy, 11 / view.scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255,210,80,.95)";
    ctx.font = Math.max(14, 16 / view.scale) + "px sans-serif";
    ctx.fillText("Ground", 8, gy - 6 / view.scale);
    drawLoupe();
  }

  function scheduleDraw() {
    if (raf) return;
    raf = requestAnimationFrame(function () {
      raf = 0;
      drawEditor();
    });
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
      cx: cx, cy: cy,
      clientX: ev.clientX, clientY: ev.clientY
    };
  }

  function screenDist(pt, x, y) {
    var canvas = $("markupCanvas");
    var rect = canvas.getBoundingClientRect();
    var ratio = canvas.width / rect.width;
    var cx = view.x + x * img.width * view.scale;
    var cy = view.y + y * img.height * view.scale;
    return hypot(pt.cx - cx, pt.cy - cy) / ratio;
  }

  function snapshot() {
    var photo = currentPhoto();
    return JSON.stringify({
      markup: photo.markup,
      groundY: photo.groundY,
      pending: pending,
      selected: selected
    });
  }
  function pushUndo() {
    if (!currentPhoto()) return;
    undoStack.push(snapshot());
    if (undoStack.length > 50) undoStack.shift();
    redoStack = [];
    updateButtons();
  }
  function restoreSnap(raw) {
    var data = JSON.parse(raw);
    currentPhoto().markup = data.markup || [];
    currentPhoto().groundY = data.groundY;
    pending = data.pending || null;
    selected = data.selected == null ? -1 : data.selected;
    persistHouses();
    syncSliders();
    updateButtons();
    scheduleDraw();
  }

  function distToSeg(p, a, b) {
    var dx = b.x - a.x, dy = b.y - a.y;
    var len = dx * dx + dy * dy || 1;
    var t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len));
    return hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  function hitHandle(pt) {
    var photo = currentPhoto();
    if (selected < 0 || !photo.markup[selected]) return null;
    var item = photo.markup[selected];
    if (item.type === "gutter") {
      for (var i = 0; i < item.points.length; i++) {
        if (screenDist(pt, item.points[i].x, item.points[i].y) <= HANDLE_PX) {
          return { kind: "end", index: i };
        }
      }
    } else if (item.type === "down") {
      if (screenDist(pt, item.x, item.topY) <= HANDLE_PX) return { kind: "top" };
      var bot = item.botY == null ? photo.groundY : item.botY;
      var bx = item.x + (item.flip ? -1 : 1) * 0.012;
      if (screenDist(pt, bx, bot) <= HANDLE_PX) return { kind: "bot" };
    }
    return null;
  }

  function hitItem(pt) {
    var photo = currentPhoto();
    var items = photo.markup || [];
    var best = -1, bestD = 1e9;
    for (var i = items.length - 1; i >= 0; i--) {
      var item = items[i];
      if (item.type === "down") {
        var bot = item.botY == null ? photo.groundY : item.botY;
        var dx = Math.abs(pt.x - item.x);
        if (dx < 0.04 && pt.y >= item.topY - 0.03 && pt.y <= bot + 0.04) {
          var d = dx;
          if (d < bestD) { bestD = d; best = i; }
        }
      } else if (item.points) {
        for (var s = 1; s < item.points.length; s++) {
          var ds = distToSeg(pt, item.points[s - 1], item.points[s]);
          if (ds < 0.035 && ds < bestD) { bestD = ds; best = i; }
        }
      }
    }
    return best;
  }

  function pointWithScreen(pt) {
    if (pt.cx != null && pt.cy != null && (pt.cx || pt.cy)) return pt;
    var canvas = $("markupCanvas");
    var rect = canvas.getBoundingClientRect();
    var ratio = canvas.width / rect.width;
    return {
      x: pt.x, y: pt.y,
      cx: view.x + pt.x * img.width * view.scale,
      cy: view.y + pt.y * img.height * view.scale,
      clientX: rect.left + (view.x + pt.x * img.width * view.scale) / ratio,
      clientY: rect.top + (view.y + pt.y * img.height * view.scale) / ratio
    };
  }

  function gentleSnapGutter(pt) {
    var photo = currentPhoto();
    var src = pointWithScreen(pt);
    var best = null, bestPx = 11;
    (photo.markup || []).forEach(function (item) {
      if (item.type !== "gutter" || !item.points) return;
      [item.points[0], item.points[item.points.length - 1]].forEach(function (end) {
        var d = screenDist(src, end.x, end.y);
        if (d < bestPx) { bestPx = d; best = end; }
      });
    });
    return best ? { x: best.x, y: best.y } : pt;
  }

  function maybeLevel(a, b) {
    if (!snapLevel) return b;
    var dx = (b.x - a.x) * img.width;
    var dy = (b.y - a.y) * img.height;
    if (Math.abs(dy) <= Math.max(10, Math.abs(dx) * 0.08)) return { x: b.x, y: a.y };
    return b;
  }

  function setHint() {
    var mode = $("markupMode");
    var hint = $("markupHint");
    if (tool === "gutter") {
      mode.textContent = pending
        ? "Mode: GUTTERS — tap the other end of this run"
        : "Mode: GUTTERS — two taps make one separate run";
      hint.textContent = extending
        ? "Extend: tap to add a corner to the selected run."
        : "Each pair of taps is its own gutter. Use SELECT to move, resize, or flip.";
    } else if (tool === "down") {
      mode.textContent = "Mode: DOWNSPOUTS — tap a corner to place one";
      hint.textContent = "The loupe shows the spot under your finger. Drag the Ground handle to set default length.";
    } else {
      mode.textContent = selected >= 0
        ? "Mode: SELECT — drag to move, handles to resize"
        : "Mode: SELECT — tap a gutter or downspout";
      hint.textContent = "Flip changes the gutter face or the downspout kickout. Size is for near vs far walls.";
    }
  }

  function updateButtons() {
    $("markupUndoBtn").disabled = !undoStack.length && !pending;
    $("markupRedoBtn").disabled = !redoStack.length;
    $("markupDelBtn").disabled = selected < 0;
    $("markupFlipBtn").disabled = selected < 0;
    var item = selected >= 0 && currentPhoto() ? currentPhoto().markup[selected] : null;
    $("markupExtendBtn").disabled = !(item && item.type === "gutter");
    $("markupExtendBtn").classList.toggle("on", extending);
    $("markupSnapBtn").classList.toggle("on", snapLevel);
    $("markupSliders").hidden = selected < 0;
    $("markupTiltWrap").hidden = !(item && item.type === "gutter");
    setHint();
  }

  function syncSliders() {
    var item = selected >= 0 && currentPhoto() ? currentPhoto().markup[selected] : null;
    if (!item) return;
    $("markupSize").value = String(Math.round((item.size || 1) * 100));
    $("markupTilt").value = String(Math.round((item.tilt || 0) * 100));
  }

  function selectItem(i) {
    selected = i;
    extending = false;
    syncSliders();
    updateButtons();
    scheduleDraw();
  }

  function placeGutterPoint(pt) {
    var photo = currentPhoto();
    var next = { x: clamp01(pt.x), y: clamp01(pt.y) };
    if (extending && selected >= 0 && photo.markup[selected] && photo.markup[selected].type === "gutter") {
      pushUndo();
      var run = photo.markup[selected];
      var last = run.points[run.points.length - 1];
      run.points.push(maybeLevel(last, next));
      extending = false;
      persistHouses();
      updateButtons();
      scheduleDraw();
      return;
    }
    if (!pending) {
      pending = next;
      selected = -1;
      updateButtons();
      scheduleDraw();
      return;
    }
    pushUndo();
    var end = maybeLevel(pending, next);
    photo.markup.push({
      id: D.uid(),
      type: "gutter",
      points: [pending, end],
      flip: false,
      size: 1,
      tilt: 0
    });
    pending = null;
    selected = photo.markup.length - 1;
    persistHouses();
    syncSliders();
    updateButtons();
    scheduleDraw();
  }

  function placeDownspout(pt) {
    var photo = currentPhoto();
    var spot = gentleSnapGutter({ x: clamp01(pt.x), y: clamp01(pt.y), cx: pt.cx, cy: pt.cy });
    pushUndo();
    photo.markup.push({
      id: D.uid(),
      type: "down",
      x: clamp01(spot.x),
      topY: clamp01(spot.y),
      botY: photo.groundY == null ? 0.9 : photo.groundY,
      flip: false,
      size: 1
    });
    selected = photo.markup.length - 1;
    persistHouses();
    syncSliders();
    updateButtons();
    scheduleDraw();
  }

  function onTap(pt) {
    if (!currentPhoto() || !img) return;
    if (tool === "select") {
      var handle = hitHandle(pt);
      if (handle) return;
      var hit = hitItem(pt);
      selectItem(hit);
      return;
    }
    if (tool === "gutter") {
      placeGutterPoint(pt);
      return;
    }
    placeDownspout(pt);
  }

  function hideLoupe() {
    var loupe = $("markupLoupe");
    if (loupe) loupe.hidden = true;
  }

  function drawLoupe() {
    var loupe = $("markupLoupe");
    if (!loupe || loupe.hidden || !gesture || !img || !baseCanvas) return;
    var stage = $("markupStage");
    var srect = stage.getBoundingClientRect();
    var size = 118;
    var left = gesture.clientX - srect.left - size / 2;
    var top = gesture.clientY - srect.top - size - 28;
    if (top < 8) top = gesture.clientY - srect.top + 28;
    left = Math.max(6, Math.min(srect.width - size - 6, left));
    loupe.style.left = left + "px";
    loupe.style.top = top + "px";
    loupe.hidden = false;
    var ctx = loupe.getContext("2d");
    var zoom = 2.6;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, loupe.width, loupe.height);
    ctx.save();
    ctx.beginPath();
    ctx.arc(loupe.width / 2, loupe.height / 2, loupe.width / 2 - 2, 0, Math.PI * 2);
    ctx.clip();
    var srcX = (gesture.cx - view.x) / view.scale;
    var srcY = (gesture.cy - view.y) / view.scale;
    var srcW = (loupe.width / view.scale) / zoom;
    var srcH = (loupe.height / view.scale) / zoom;
    ctx.drawImage(
      baseCanvas,
      srcX - srcW / 2, srcY - srcH / 2, srcW, srcH,
      0, 0, loupe.width, loupe.height
    );
    ctx.translate(loupe.width / 2, loupe.height / 2);
    ctx.scale(zoom * view.scale, zoom * view.scale);
    ctx.translate(-srcX, -srcY);
    drawMarkup(ctx, currentPhoto(), img.width, img.height, gutterColor(), { selection: false });
    ctx.restore();
    ctx.strokeStyle = "#e85d04";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(loupe.width / 2 - 10, loupe.height / 2);
    ctx.lineTo(loupe.width / 2 + 10, loupe.height / 2);
    ctx.moveTo(loupe.width / 2, loupe.height / 2 - 10);
    ctx.lineTo(loupe.width / 2, loupe.height / 2 + 10);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(loupe.width / 2, loupe.height / 2, loupe.width / 2 - 2, 0, Math.PI * 2);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  function openEditor(i) {
    editIndex = i;
    selected = -1;
    pending = null;
    extending = false;
    undoStack = [];
    redoStack = [];
    tool = "gutter";
    var photo = migratePhoto(houses[i]);
    $("markupEditor").hidden = false;
    $("markupTitle").textContent = photo.label || "House preview";
    setTool("gutter");
    img = new Image();
    img.onload = function () {
      cacheBaseImage();
      fitView();
      drawEditor();
    };
    img.src = photo.dataUrl;
  }
  function closeEditor() {
    pending = null;
    extending = false;
    hideLoupe();
    $("markupEditor").hidden = true;
    persistHouses().then(renderHouseList);
  }
  function setTool(next) {
    tool = next;
    pending = null;
    extending = false;
    hideLoupe();
    document.querySelectorAll("#markupTools button").forEach(function (b) {
      b.classList.toggle("on", b.dataset.tool === tool);
    });
    updateButtons();
    scheduleDraw();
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
  $("markupSnapBtn").addEventListener("click", function () {
    snapLevel = !snapLevel;
    try { localStorage.setItem(SNAP_KEY, snapLevel ? "1" : "0"); } catch (e) {}
    updateButtons();
  });
  $("markupUndoBtn").addEventListener("click", function () {
    if (pending) { pending = null; updateButtons(); scheduleDraw(); return; }
    if (!undoStack.length || !currentPhoto()) return;
    redoStack.push(snapshot());
    restoreSnap(undoStack.pop());
  });
  $("markupRedoBtn").addEventListener("click", function () {
    if (!redoStack.length || !currentPhoto()) return;
    undoStack.push(snapshot());
    restoreSnap(redoStack.pop());
  });
  $("markupDelBtn").addEventListener("click", function () {
    if (selected < 0 || !currentPhoto()) return;
    pushUndo();
    currentPhoto().markup.splice(selected, 1);
    selected = -1;
    persistHouses();
    updateButtons();
    scheduleDraw();
  });
  $("markupFlipBtn").addEventListener("click", function () {
    if (selected < 0 || !currentPhoto()) return;
    pushUndo();
    currentPhoto().markup[selected].flip = !currentPhoto().markup[selected].flip;
    persistHouses();
    scheduleDraw();
  });
  $("markupExtendBtn").addEventListener("click", function () {
    var item = selected >= 0 && currentPhoto() ? currentPhoto().markup[selected] : null;
    if (!item || item.type !== "gutter") return;
    extending = !extending;
    tool = "gutter";
    document.querySelectorAll("#markupTools button").forEach(function (b) {
      b.classList.toggle("on", b.dataset.tool === "gutter");
    });
    updateButtons();
  });
  function bindSlider(id, apply) {
    var el = $(id);
    el.addEventListener("pointerdown", function () {
      if (!sliderUndo) { pushUndo(); sliderUndo = true; }
    });
    el.addEventListener("input", function () {
      if (selected < 0 || !currentPhoto()) return;
      apply(currentPhoto().markup[selected], +el.value);
      persistHouses();
      scheduleDraw();
    });
    el.addEventListener("pointerup", function () { sliderUndo = false; });
    el.addEventListener("change", function () { sliderUndo = false; });
  }
  bindSlider("markupSize", function (item, v) { item.size = Math.max(0.5, Math.min(2, v / 100)); });
  bindSlider("markupTilt", function (item, v) { item.tilt = Math.max(-1, Math.min(1, v / 100)); });

  function pointerIds() { return Object.keys(pointers); }

  function startPinch() {
    var ids = pointerIds();
    if (ids.length < 2) return;
    var a = pointers[ids[0]], b = pointers[ids[1]];
    pinch = {
      dist: hypot(a.x - b.x, a.y - b.y) || 1,
      scale: view.scale,
      x: view.x,
      y: view.y,
      mx: (a.x + b.x) / 2,
      my: (a.y + b.y) / 2
    };
    gesture = { kind: "pinch", moved: true };
    hideLoupe();
  }

  var stage = $("markupStage");
  stage.addEventListener("pointerdown", function (ev) {
    if ($("markupEditor").hidden || !img) return;
    ev.preventDefault();
    stage.setPointerCapture(ev.pointerId);
    pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
    if (pointerIds().length >= 2) {
      startPinch();
      return;
    }
    var pt = canvasPoint(ev);
    var handle = hitHandle(pt);
    var photo = currentPhoto();
    var gy = photo.groundY == null ? 0.9 : photo.groundY;
    var groundHandle = screenDist(pt, 1, gy) <= 24 || (tool !== "gutter" && Math.abs(pt.y - gy) < 0.018 && pt.x > 0.86);
    gesture = {
      kind: "tap",
      id: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      clientX: ev.clientX,
      clientY: ev.clientY,
      cx: pt.cx,
      cy: pt.cy,
      moved: false,
      handle: handle,
      hit: hitItem(pt),
      orig: snapshot()
    };
    if (handle) {
      gesture.kind = "handle";
      pushUndo();
    } else if (groundHandle) {
      gesture.kind = "ground";
      pushUndo();
    } else if (tool === "select" && gesture.hit >= 0) {
      gesture.kind = "move";
      selected = gesture.hit;
      syncSliders();
      updateButtons();
      pushUndo();
    } else if (selected >= 0 && gesture.hit === selected && tool !== "gutter") {
      gesture.kind = "move";
      pushUndo();
    }
    if (tool === "down" && gesture.kind === "tap") {
      $("markupLoupe").hidden = false;
      drawLoupe();
    }
  });

  stage.addEventListener("pointermove", function (ev) {
    if (!pointers[ev.pointerId]) return;
    pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
    if (pointerIds().length >= 2 && pinch) {
      var ids = pointerIds();
      var a = pointers[ids[0]], b = pointers[ids[1]];
      var dist = hypot(a.x - b.x, a.y - b.y) || 1;
      var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      var canvas = $("markupCanvas");
      var rect = canvas.getBoundingClientRect();
      var ratio = canvas.width / rect.width;
      var next = Math.max(view.scale * 0.5, Math.min(8, pinch.scale * (dist / pinch.dist)));
      var cx = (pinch.mx - rect.left) * ratio;
      var cy = (pinch.my - rect.top) * ratio;
      var ix = (cx - pinch.x) / pinch.scale;
      var iy = (cy - pinch.y) / pinch.scale;
      view.scale = next;
      view.x = (mx - rect.left) * ratio - ix * next;
      view.y = (my - rect.top) * ratio - iy * next;
      scheduleDraw();
      return;
    }
    if (!gesture || gesture.id !== ev.pointerId) return;
    gesture.clientX = ev.clientX;
    gesture.clientY = ev.clientY;
    var pt = canvasPoint(ev);
    gesture.cx = pt.cx;
    gesture.cy = pt.cy;
    if (hypot(ev.clientX - gesture.startX, ev.clientY - gesture.startY) > TAP_SLOP) gesture.moved = true;
    var photo = currentPhoto();
    if (gesture.kind === "ground") {
      photo.groundY = clamp01(pt.y);
      scheduleDraw();
      return;
    }
    if (gesture.kind === "handle" && selected >= 0) {
      var item = photo.markup[selected];
      if (item.type === "gutter" && gesture.handle.kind === "end") {
        var idx = gesture.handle.index;
        var other = item.points[idx === 0 ? 1 : 0] || item.points[idx];
        var np = { x: clamp01(pt.x), y: clamp01(pt.y) };
        if (item.points.length === 2) np = maybeLevel(other, np);
        item.points[idx] = np;
      } else if (item.type === "down" && gesture.handle.kind === "top") {
        item.x = clamp01(pt.x);
        item.topY = clamp01(pt.y);
      } else if (item.type === "down" && gesture.handle.kind === "bot") {
        item.botY = clamp01(Math.max(item.topY + 0.04, pt.y));
      }
      scheduleDraw();
      return;
    }
    if (gesture.kind === "move" && selected >= 0) {
      var start = canvasPoint({ clientX: gesture.startX, clientY: gesture.startY });
      var dx = pt.x - start.x, dy = pt.y - start.y;
      var orig = JSON.parse(gesture.orig).markup[selected];
      var cur = photo.markup[selected];
      if (cur.type === "gutter") {
        cur.points = orig.points.map(function (p) {
          return { x: clamp01(p.x + dx), y: clamp01(p.y + dy) };
        });
      } else {
        cur.x = clamp01(orig.x + dx);
        cur.topY = clamp01(orig.topY + dy);
        cur.botY = clamp01((orig.botY == null ? photo.groundY : orig.botY) + dy);
      }
      scheduleDraw();
      return;
    }
    if (gesture.kind === "tap" && gesture.moved && view.scale > 0 && tool === "select") {
      gesture.kind = "pan";
    }
    if (gesture.kind === "pan") {
      var canvas2 = $("markupCanvas");
      var rect2 = canvas2.getBoundingClientRect();
      var ratio2 = canvas2.width / rect2.width;
      view.x += (ev.clientX - gesture.startX) * ratio2;
      view.y += (ev.clientY - gesture.startY) * ratio2;
      gesture.startX = ev.clientX;
      gesture.startY = ev.clientY;
      scheduleDraw();
      return;
    }
    if (tool === "down" && gesture.kind === "tap") {
      $("markupLoupe").hidden = false;
      drawLoupe();
    }
  });

  function endPointer(ev) {
    var idsBefore = pointerIds().length;
    delete pointers[ev.pointerId];
    if (pointerIds().length < 2) pinch = null;
    if (!gesture) { hideLoupe(); return; }
    if (gesture.kind === "pinch" || idsBefore >= 2) {
      if (!pointerIds().length) gesture = null;
      hideLoupe();
      return;
    }
    if (gesture.id !== ev.pointerId) return;
    var kind = gesture.kind;
    var moved = gesture.moved;
    var pt = img ? canvasPoint(ev) : null;
    if (kind === "ground" || kind === "handle" || kind === "move") {
      persistHouses();
      gesture = null;
      hideLoupe();
      scheduleDraw();
      return;
    }
    if (kind === "pan") {
      gesture = null;
      hideLoupe();
      return;
    }
    gesture = null;
    hideLoupe();
    if (!moved && pt && img && !$("markupEditor").hidden) onTap(pt);
  }
  stage.addEventListener("pointerup", endPointer);
  stage.addEventListener("pointercancel", endPointer);
  window.addEventListener("resize", function () {
    if (!$("markupEditor").hidden) { fitView(); drawEditor(); }
  });

  function moveHouseKey(from, to) {
    return idbGet("house:" + from).then(function (list) {
      if (!list || !list.length) return;
      return idbSet("house:" + to, list.map(migratePhoto)).then(function () {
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

  function refreshColor() { renderHouseList(); if (!$("markupEditor").hidden) scheduleDraw(); }
  $("custColor").addEventListener("input", refreshColor);
  $("colorChips").addEventListener("click", function () { setTimeout(refreshColor, 0); });

  window.DeluxPreview = {
    houses: function () { return houses; },
    openEditor: openEditor,
    tapNorm: function (x, y) { onTap({ x: x, y: y, cx: 0, cy: 0 }); },
    setTool: setTool,
    finishRun: function () { pending = null; scheduleDraw(); },
    renderPhotoCanvas: renderPhotoCanvas,
    migratePhoto: migratePhoto,
    getMarkup: function () { return currentPhoto() ? currentPhoto().markup : []; },
    selectedIndex: function () { return selected; },
    flipSelected: function () { $("markupFlipBtn").click(); },
    undo: function () { $("markupUndoBtn").click(); },
    redo: function () { $("markupRedoBtn").click(); },
    view: function () { return { scale: view.scale, x: view.x, y: view.y }; },
    normToClient: function (nx, ny) {
      var canvas = $("markupCanvas");
      var rect = canvas.getBoundingClientRect();
      var ratio = canvas.width / rect.width;
      return {
        x: rect.left + (view.x + nx * img.width * view.scale) / ratio,
        y: rect.top + (view.y + ny * img.height * view.scale) / ratio
      };
    }
  };

  var loupe = $("markupLoupe");
  if (loupe) { loupe.width = 236; loupe.height = 236; }
  updateButtons();
  loadHouses(D.getLoadedId() || "draft");
})();
