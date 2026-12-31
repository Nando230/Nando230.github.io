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
  var snapGround = false;
  var raf = 0;
  var sliderUndo = false;
  var TAP_SLOP = 12;
  var HANDLE_PX = 22;
  var HIT_PX = 28;
  var SNAP_PX = 56;
  var MIN_DOWN_LEN = 0.025;
  var pendingDown = null;

  var COLORS = {
    white: "#f3f3f1", bronze: "#6d4c35", black: "#1c1c1c",
    almond: "#e4d0ad", grey: "#8b9198", gray: "#8b9198"
  };

  try { snapLevel = localStorage.getItem(SNAP_KEY) !== "0"; } catch (e) {}
  try { snapGround = localStorage.getItem("delux-preview-snap-ground") === "1"; } catch (e) {}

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
    if (!photo.lightDir) photo.lightDir = "auto";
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
          size: item.size || 1,
          manualLen: item.manualLen !== false
        });
      }
    });
    photo.markup = next;
    if (photo.aiImage && !photo.previewView) photo.previewView = "ai";
    return photo;
  }

  function cleanAiCode(value) {
    return String(value || "")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/[\s"'“”‘’`]/g, "");
  }
  function aiSettings() {
    var s = D.getSettings() || {};
    return {
      url: String(s.aiUrl || "").trim().replace(/\/+$/, ""),
      code: cleanAiCode(s.aiCode)
    };
  }
  function aiReady() {
    var s = aiSettings();
    return !!(s.url && s.code);
  }
  function markupSig(photo) {
    var cust = D.getCust() || {};
    var st = D.getState() || {};
    return JSON.stringify({
      markup: photo.markup || [],
      groundY: photo.groundY,
      color: cust.color || "White",
      size: st.size === 7 ? 7 : 6
    });
  }
  function aiOutdated(photo) {
    return !!(photo && photo.aiImage && photo.aiSig && photo.aiSig !== markupSig(photo));
  }
  function aiMessage(kind) {
    var es = D.getLang() === "es";
    if (kind === "offline") return es ? "Sin conexión. El dibujo se quedó guardado." : "No connection. The drawing is still saved.";
    if (kind === "401") return es ? "El código de acceso no es correcto." : "That access code was not accepted.";
    if (kind === "limit") return es ? "Se alcanzó el límite diario de vistas de IA." : "The daily AI preview limit has been reached.";
    if (kind === "503") return es ? "La vista de IA todavía no está lista." : "AI preview is not set up yet.";
    if (kind === "timeout") return es ? "La vista de IA tardó demasiado. El dibujo se quedó guardado." : "The AI preview took too long. The drawing is still saved.";
    if (kind === "cancel") return es ? "Vista de IA cancelada. El dibujo se quedó guardado." : "AI preview canceled. The drawing is still saved.";
    if (kind === "setup") return es ? "Primero ponga la URL y el código de IA en Ajustes." : "Set the AI render URL and access code in Settings first.";
    return es ? "No se pudo hacer la vista de IA. El dibujo se quedó guardado." : "Could not make the AI preview. The drawing is still saved.";
  }
  function stripDataUrl(url) {
    var s = String(url || "");
    var i = s.indexOf(",");
    return i >= 0 ? s.slice(i + 1) : s;
  }
  function canvasJpeg(canvas, quality) {
    return canvas.toDataURL("image/jpeg", quality);
  }
  function fitCanvas(source, maxEdge) {
    var scale = Math.min(1, maxEdge / Math.max(source.width, source.height));
    var canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var image = new Image();
      image.onload = function () { resolve(image); };
      image.onerror = function () { reject(new Error("image")); };
      image.src = src;
    });
  }
  function buildGuidePair(photo) {
    return renderPhotoCanvas(photo, true).then(function (marked) {
      return loadImage(photo.dataUrl).then(function (original) {
        var raw = document.createElement("canvas");
        raw.width = marked.width;
        raw.height = marked.height;
        raw.getContext("2d").drawImage(original, 0, 0, raw.width, raw.height);
        var photoFit = fitCanvas(raw, 1536);
        var guideFit = fitCanvas(marked, 1536);
        return {
          photo: stripDataUrl(canvasJpeg(photoFit, 0.85)),
          guide: stripDataUrl(canvasJpeg(guideFit, 0.85))
        };
      });
    });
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

  var sampleCanvas = null;
  var sampleCtx = null;
  var grainCanvas = null;
  var drawPhoto = null;
  var sampleNoise = 0.06;

  function cacheBaseImage() {
    if (!img) { baseCanvas = null; sampleCanvas = null; return; }
    baseCanvas = document.createElement("canvas");
    baseCanvas.width = img.width;
    baseCanvas.height = img.height;
    baseCanvas.getContext("2d").drawImage(img, 0, 0);
    prepareSample(baseCanvas);
  }

  function prepareSample(source) {
    var scale = Math.min(1, 360 / source.width);
    sampleCanvas = document.createElement("canvas");
    sampleCanvas.width = Math.max(1, Math.round(source.width * scale));
    sampleCanvas.height = Math.max(1, Math.round(source.height * scale));
    sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });
    sampleCtx.drawImage(source, 0, 0, sampleCanvas.width, sampleCanvas.height);
    sampleNoise = measureNoise();
  }

  function sampleAt(nx, ny) {
    if (!sampleCtx || !sampleCanvas) return { r: 150, g: 150, b: 150, lum: 0.55 };
    var x = Math.max(0, Math.min(sampleCanvas.width - 1, Math.round(nx * (sampleCanvas.width - 1))));
    var y = Math.max(0, Math.min(sampleCanvas.height - 1, Math.round(ny * (sampleCanvas.height - 1))));
    var d = sampleCtx.getImageData(x, y, 1, 1).data;
    return { r: d[0], g: d[1], b: d[2], lum: (0.3 * d[0] + 0.59 * d[1] + 0.11 * d[2]) / 255 };
  }

  function sampleAround(nx, ny) {
    var pts = [[0, 0.01], [0.016, 0.02], [-0.016, 0.02], [0, 0.034], [0.01, 0.028], [-0.01, 0.028]];
    var acc = { r: 0, g: 0, b: 0, lum: 0 };
    pts.forEach(function (p) {
      var s = sampleAt(nx + p[0], ny + p[1]);
      acc.r += s.r; acc.g += s.g; acc.b += s.b; acc.lum += s.lum;
    });
    return { r: acc.r / pts.length, g: acc.g / pts.length, b: acc.b / pts.length, lum: acc.lum / pts.length };
  }

  function estimateLight() {
    if (!sampleCtx) return "top";
    var left = 0, right = 0, n = 0;
    for (var y = 0.34; y < 0.7; y += 0.05) {
      left += sampleAt(0.22, y).lum;
      right += sampleAt(0.78, y).lum;
      n++;
    }
    var dl = left / n, dr = right / n;
    if (dl > dr + 0.045) return "left";
    if (dr > dl + 0.045) return "right";
    return "top";
  }

  function lightVector(photo) {
    var dir = (photo && photo.lightDir) || "auto";
    if (dir === "auto") dir = (photo && photo._autoLight) || estimateLight();
    if (dir === "left") return { x: -0.86, y: -0.32, name: "left" };
    if (dir === "right") return { x: 0.86, y: -0.32, name: "right" };
    return { x: 0.04, y: -1, name: "top" };
  }

  function tonePaint(hex, sample) {
    var paint = parseHex(hex);
    var paintLum = (0.3 * paint.r + 0.59 * paint.g + 0.11 * paint.b) / 255;
    var bright = paintLum > 0.72;
    var shade = bright ? (0.84 + sample.lum * 0.14) : (0.64 + sample.lum * 0.38);
    var mix = bright ? 0.035 : 0.07;
    var warm = (sample.r - sample.b) * 0.04;
    return {
      r: Math.max(16, Math.min(248, Math.round(paint.r * shade * (1 - mix) + sample.r * mix + warm))),
      g: Math.max(16, Math.min(248, Math.round(paint.g * shade * (1 - mix) + sample.g * mix))),
      b: Math.max(16, Math.min(248, Math.round(paint.b * shade * (1 - mix) + sample.b * mix - warm * 0.4)))
    };
  }

  function storyCount(photo, roofY) {
    var quoted = D.getState() && +D.getState().stories === 2 ? 2 : 1;
    var span = (photo && photo.groundY != null ? photo.groundY : 0.9) - roofY;
    if (span >= 0.5) return 2;
    if (span >= 0.38 && quoted === 2) return 2;
    return 1;
  }

  function autoFacePx(photo, item, w, h) {
    var roofY = 0.35;
    if (item && item.type === "gutter" && item.points && item.points.length) {
      roofY = (item.points[0].y + item.points[item.points.length - 1].y) / 2;
    } else if (item && item.topY != null) {
      roofY = item.topY;
    }
    var ground = photo && photo.groundY != null ? photo.groundY : 0.9;
    var wall = Math.max(0.16, ground - roofY) * h;
    var stories = storyCount(photo, roofY);
    var physical = wall / (9.4 * stories) * 0.58;
    var floor = h * 0.0205;
    var cap = h * 0.027;
    return Math.max(floor, Math.min(cap, physical));
  }

  function gutterThick(w, h, item, photo) {
    var size = (item && item.size) || 1;
    return autoFacePx(photo || drawPhoto || currentPhoto(), item, w, h) * size;
  }
  function downWidth(w, h, item, photo) {
    return Math.max(h * 0.0092, gutterThick(w, h, item, photo) * 0.46);
  }

  function measureNoise() {
    if (!sampleCtx) return 0.06;
    var acc = 0, n = 0;
    for (var i = 0; i < 36; i++) {
      var x = 0.18 + (i % 6) * 0.11;
      var y = 0.4 + Math.floor(i / 6) * 0.07;
      var a = sampleAt(x, y);
      var b = sampleAt(Math.min(0.99, x + 0.006), y);
      acc += Math.abs(a.lum - b.lum);
      n++;
    }
    return Math.max(0.03, Math.min(0.12, (acc / n) * 2.4));
  }

  function ensureGrain() {
    if (grainCanvas) return grainCanvas;
    grainCanvas = document.createElement("canvas");
    grainCanvas.width = 96;
    grainCanvas.height = 96;
    var g = grainCanvas.getContext("2d");
    var data = g.createImageData(96, 96);
    for (var i = 0; i < data.data.length; i += 4) {
      var n = 108 + Math.random() * 40;
      data.data[i] = data.data[i + 1] = data.data[i + 2] = n;
      data.data[i + 3] = 255;
    }
    g.putImageData(data, 0, 0);
    return grainCanvas;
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
    var base = gutterThick(w, h, item, drawPhoto);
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
          thick: Math.max(8, thick)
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

  function drawEndCap(ctx, st, metal, light, outward) {
    var back = edgePoint(st, -0.02);
    var shoulder = edgePoint(st, 0.28);
    var belly = edgePoint(st, 0.62);
    var front = edgePoint(st, 1.02);
    var hw = Math.max(1.4, st.thick * 0.16);
    var ox = st.tx * hw * outward;
    var oy = st.ty * hw * outward;
    var lit = (outward < 0 && light.name === "left") || (outward > 0 && light.name === "right") || light.name === "top";
    ctx.beginPath();
    ctx.moveTo(back.x, back.y);
    ctx.lineTo(back.x + ox, back.y + oy);
    ctx.lineTo(shoulder.x + ox * 1.05, shoulder.y + oy * 1.05);
    ctx.quadraticCurveTo(belly.x + ox * 1.25, belly.y + oy * 1.25, front.x + ox * 0.7, front.y + oy * 0.7);
    ctx.lineTo(front.x, front.y);
    ctx.quadraticCurveTo(belly.x - ox * 0.15, belly.y - oy * 0.15, back.x, back.y);
    ctx.closePath();
    var g = ctx.createLinearGradient(back.x, back.y, front.x, front.y);
    g.addColorStop(0, cssRgb(shadeRgb(metal, -16)));
    g.addColorStop(0.35, cssRgb(shadeRgb(metal, lit ? 10 : -4)));
    g.addColorStop(0.68, cssRgb(shadeRgb(metal, lit ? 18 : 4)));
    g.addColorStop(1, cssRgb(shadeRgb(metal, -22)));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = cssRgb(shadeRgb(metal, -40), 0.38);
    ctx.lineWidth = Math.max(0.7, st.thick * 0.035);
    ctx.stroke();
  }

  function drawGutter(ctx, item, photo, w, h, color, selectedOn) {
    var stations = stationsFor(item.points, w, h, item);
    if (stations.length < 2) return;
    var mid = stations[Math.floor(stations.length / 2)];
    var sample = sampleAround(mid.x / w, Math.min(0.96, mid.y / h));
    var metal = tonePaint(color, sample);
    var light = lightVector(photo);
    var back = edgePoint(mid, 0.02);
    var front = edgePoint(mid, 1.0);
    var shadeA = 0.26 + (1 - sample.lum) * 0.16;

    ctx.save();
    ctx.shadowColor = "rgba(16,14,12," + shadeA + ")";
    ctx.shadowBlur = mid.thick * 0.72;
    ctx.shadowOffsetX = -light.x * mid.thick * 0.16;
    ctx.shadowOffsetY = mid.thick * 0.48;
    traceBand(ctx, stations, 0.22, 1.04);
    ctx.fillStyle = "rgba(22,18,14,.40)";
    ctx.fill();
    ctx.restore();

    var body = ctx.createLinearGradient(back.x, back.y, front.x, front.y);
    var topLit = light.name === "top" ? 6 : 0;
    body.addColorStop(0, cssRgb(shadeRgb(metal, -34)));
    body.addColorStop(0.07, cssRgb(shadeRgb(metal, -14 + topLit)));
    body.addColorStop(0.2, cssRgb(shadeRgb(metal, 8 + topLit)));
    body.addColorStop(0.36, cssRgb(shadeRgb(metal, -4)));
    body.addColorStop(0.5, cssRgb(shadeRgb(metal, -24)));
    body.addColorStop(0.64, cssRgb(shadeRgb(metal, light.name === "top" ? 30 : 16)));
    body.addColorStop(0.76, cssRgb(shadeRgb(metal, 14)));
    body.addColorStop(0.9, cssRgb(shadeRgb(metal, -8)));
    body.addColorStop(1, cssRgb(shadeRgb(metal, -36)));
    traceBand(ctx, stations, -0.01, 1.02);
    ctx.fillStyle = body;
    ctx.fill();

    if (light.name !== "top") {
      var a = stations[0], b = stations[stations.length - 1];
      var side = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
      var leftLit = light.name === "left";
      side.addColorStop(0, leftLit ? "rgba(255,255,255,.16)" : "rgba(20,16,12,.16)");
      side.addColorStop(1, leftLit ? "rgba(20,16,12,.16)" : "rgba(255,255,255,.16)");
      traceBand(ctx, stations, 0, 1);
      ctx.fillStyle = side;
      ctx.fill();
    }

    ctx.lineCap = "butt";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "rgba(28,24,20,.42)";
    ctx.lineWidth = Math.max(0.8, mid.thick * 0.055);
    strokeAlong(ctx, stations, 0.0);

    ctx.strokeStyle = cssRgb(shadeRgb(metal, light.name === "top" ? 26 : 12), 0.55);
    ctx.lineWidth = Math.max(0.7, mid.thick * 0.06);
    strokeAlong(ctx, stations, 0.16);

    ctx.strokeStyle = "rgba(30,26,22,.22)";
    ctx.lineWidth = Math.max(0.8, mid.thick * 0.09);
    strokeAlong(ctx, stations, 0.5);

    ctx.strokeStyle = cssRgb(shadeRgb(metal, 28), 0.62);
    ctx.lineWidth = Math.max(0.8, mid.thick * 0.07);
    strokeAlong(ctx, stations, 0.7);

    ctx.strokeStyle = cssRgb(shadeRgb(metal, -34), 0.45);
    ctx.lineWidth = Math.max(0.7, mid.thick * 0.045);
    strokeAlong(ctx, stations, 0.98);

    drawEndCap(ctx, stations[0], metal, light, -1);
    drawEndCap(ctx, stations[stations.length - 1], metal, light, 1);

    if (selectedOn) {
      ctx.save();
      ctx.strokeStyle = "rgba(232,93,4,.95)";
      ctx.lineWidth = Math.max(1.5, mid.thick * 0.08);
      ctx.setLineDash([7, 5]);
      traceBand(ctx, stations, -0.1, 1.1);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
  }

  function pipeGradient(ctx, metal, light, x0, dw) {
    var fromLeft = light.name !== "right";
    var g = ctx.createLinearGradient(x0 - dw / 2, 0, x0 + dw / 2, 0);
    if (light.name === "top") {
      g.addColorStop(0, cssRgb(shadeRgb(metal, -18)));
      g.addColorStop(0.28, cssRgb(shadeRgb(metal, 8)));
      g.addColorStop(0.55, cssRgb(shadeRgb(metal, 16)));
      g.addColorStop(0.78, cssRgb(shadeRgb(metal, 2)));
      g.addColorStop(1, cssRgb(shadeRgb(metal, -22)));
    } else if (fromLeft) {
      g.addColorStop(0, cssRgb(shadeRgb(metal, 18)));
      g.addColorStop(0.22, cssRgb(shadeRgb(metal, 10)));
      g.addColorStop(0.55, cssRgb(metal));
      g.addColorStop(0.82, cssRgb(shadeRgb(metal, -12)));
      g.addColorStop(1, cssRgb(shadeRgb(metal, -26)));
    } else {
      g.addColorStop(0, cssRgb(shadeRgb(metal, -26)));
      g.addColorStop(0.2, cssRgb(shadeRgb(metal, -12)));
      g.addColorStop(0.5, cssRgb(metal));
      g.addColorStop(0.78, cssRgb(shadeRgb(metal, 12)));
      g.addColorStop(1, cssRgb(shadeRgb(metal, 18)));
    }
    return g;
  }

  function drawDown(ctx, item, photo, w, h, color, selectedOn) {
    var botN = item.botY == null ? (photo.groundY == null ? 0.9 : photo.groundY) : item.botY;
    var sample = sampleAround(item.x, (item.topY + botN) / 2);
    var metal = tonePaint(color, sample);
    var light = lightVector(photo);
    var dw = downWidth(w, h, item, photo);
    var face = gutterThick(w, h, item, photo);
    var x = item.x * w;
    var top = item.topY * h;
    var bot = botN * h;
    if (bot < top + dw * 3) bot = top + dw * 3;
    var dir = item.flip ? -1 : 1;
    var px = x + dir * dw * 0.38;
    var outletTop = top + face * 0.72;
    var outletBot = outletTop + dw * 0.48;
    var pipeTop = outletBot + dw * 0.95;
    var elbowBot = bot - dw * 0.08;
    var pipeBot = elbowBot - dw * 0.92;
    var kick = dw * 1.55;

    ctx.save();
    ctx.shadowColor = "rgba(14,12,10," + (0.28 + (1 - sample.lum) * 0.12) + ")";
    ctx.shadowBlur = dw * 0.85;
    ctx.shadowOffsetX = -light.x * dw * 0.42;
    ctx.shadowOffsetY = dw * 0.1;
    ctx.fillStyle = "rgba(18,16,14,.28)";
    ctx.fillRect(px - dw * 0.52, pipeTop, dw * 1.04, Math.max(4, pipeBot - pipeTop));
    ctx.restore();

    ctx.fillStyle = pipeGradient(ctx, metal, light, x, dw * 0.78);
    ctx.fillRect(x - dw * 0.36, outletTop, dw * 0.72, outletBot - outletTop);
    ctx.fillStyle = "rgba(20,16,12,.28)";
    ctx.fillRect(x - dw * 0.36, outletTop, dw * 0.72, Math.max(1, dw * 0.08));

    ctx.beginPath();
    ctx.moveTo(x - dw * 0.34, outletBot - dw * 0.04);
    ctx.lineTo(x + dw * 0.34, outletBot - dw * 0.04);
    ctx.lineTo(px + dw * 0.46, pipeTop);
    ctx.lineTo(px - dw * 0.46, pipeTop);
    ctx.closePath();
    ctx.fillStyle = pipeGradient(ctx, metal, light, (x + px) / 2, dw);
    ctx.fill();
    ctx.strokeStyle = cssRgb(shadeRgb(metal, -28), 0.35);
    ctx.lineWidth = Math.max(0.6, dw * 0.04);
    ctx.stroke();

    ctx.fillStyle = pipeGradient(ctx, metal, light, px, dw);
    ctx.fillRect(px - dw / 2, pipeTop - 0.4, dw, Math.max(4, pipeBot - pipeTop + 0.8));

    var hi = light.name === "right" ? px + dw * 0.22 : px - dw * 0.22;
    ctx.strokeStyle = cssRgb(shadeRgb(metal, 24), 0.35);
    ctx.lineWidth = Math.max(0.6, dw * 0.08);
    ctx.beginPath();
    ctx.moveTo(hi, pipeTop + 1);
    ctx.lineTo(hi, pipeBot - 1);
    ctx.stroke();

    ctx.fillStyle = pipeGradient(ctx, metal, light, px, dw);
    ctx.fillRect(px - dw / 2, pipeBot - dw * 0.08, dw, dw * 0.98);
    var kickX = dir > 0 ? px - dw * 0.08 : px - kick + dw * 0.08;
    ctx.fillRect(kickX, elbowBot - dw * 0.78, kick, dw * 0.78);
    ctx.fillStyle = cssRgb(shadeRgb(metal, -30), 0.7);
    var mouth = dir > 0 ? px + kick - dw * 0.16 : px - kick;
    ctx.fillRect(mouth, elbowBot - dw * 0.7, dw * 0.14, dw * 0.62);

    var straps = Math.max(2, Math.round((pipeBot - pipeTop) / Math.max(36, h * 0.11)));
    for (var s = 1; s <= straps; s++) {
      var sy = pipeTop + (pipeBot - pipeTop) * (s / (straps + 1));
      var sh = Math.max(1.3, dw * 0.16);
      ctx.fillStyle = "rgba(16,14,12,.22)";
      ctx.fillRect(px - dw * 0.7, sy + sh * 0.35, dw * 1.4, sh * 0.55);
      ctx.fillStyle = cssRgb(shadeRgb(metal, -14), 0.92);
      ctx.fillRect(px - dw * 0.66, sy - sh / 2, dw * 1.32, sh);
      ctx.fillStyle = cssRgb(shadeRgb(metal, 16), 0.45);
      ctx.fillRect(px - dw * 0.66, sy - sh / 2, dw * 1.32, Math.max(0.6, sh * 0.28));
    }

    if (selectedOn) {
      ctx.strokeStyle = "rgba(232,93,4,.95)";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(Math.min(x, px, kickX) - dw * 0.4, top, Math.abs(px - x) + kick + dw * 1.3, bot - top + dw * 0.3);
      ctx.setLineDash([]);
    }
  }

  function handleRadiusImage(w, h) {
    var canvas = $("markupCanvas");
    var rect = canvas ? canvas.getBoundingClientRect() : null;
    var ratio = rect && rect.width ? canvas.width / rect.width : 1;
    var scale = view.scale || 1;
    return Math.max(12, 15 * ratio / scale);
  }

  function downHandleNorm(item, photo, w, h) {
    var bot = item.botY == null ? (photo.groundY == null ? 0.9 : photo.groundY) : item.botY;
    var dir = item.flip ? -1 : 1;
    var ox = downWidth(w, h, item, photo) * 0.42 / w;
    return {
      top: { x: item.x, y: item.topY },
      bot: { x: item.x + dir * ox, y: bot }
    };
  }

  function drawHandles(ctx, photo, w, h) {
    var base = handleRadiusImage(w, h);
    function handle(x, y, on) {
      var r = on ? base : Math.max(9, base * 0.72);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.lineWidth = Math.max(2.5, r * 0.18);
      ctx.strokeStyle = on ? "#d0121a" : "rgba(16,32,51,.85)";
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, Math.max(3, r * 0.28), 0, Math.PI * 2);
      ctx.fillStyle = on ? "#d0121a" : "#102033";
      ctx.fill();
    }
    (photo.markup || []).forEach(function (item, idx) {
      var on = idx === selected;
      if (item.type === "gutter" && item.points) {
        item.points.forEach(function (p) { handle(p.x * w, p.y * h, on); });
      } else if (item.type === "down") {
        var ends = downHandleNorm(item, photo, w, h);
        handle(ends.top.x * w, ends.top.y * h, on);
        handle(ends.bot.x * w, ends.bot.y * h, on);
      }
    });
  }

  function drawMarkup(ctx, photo, w, h, color, opts) {
    opts = opts || {};
    drawPhoto = photo;
    if (!photo._autoLight) photo._autoLight = estimateLight();
    var layer = document.createElement("canvas");
    layer.width = w;
    layer.height = h;
    var lctx = layer.getContext("2d");
    var items = photo.markup || [];
    items.forEach(function (item, idx) {
      var on = !!opts.selection && idx === selected && editIndex >= 0 && houses[editIndex] === photo;
      if (item.type === "gutter" && item.points && item.points.length > 1) {
        drawGutter(lctx, item, photo, w, h, color, on);
      } else if (item.type === "down") {
        drawDown(lctx, item, photo, w, h, color, on);
      }
    });
    lctx.save();
    lctx.globalCompositeOperation = "source-atop";
    lctx.globalAlpha = sampleNoise;
    var grain = ensureGrain();
    for (var gy = 0; gy < h; gy += grain.height) {
      for (var gx = 0; gx < w; gx += grain.width) lctx.drawImage(grain, gx, gy);
    }
    lctx.restore();
    ctx.save();
    ctx.filter = "blur(0.35px)";
    ctx.drawImage(layer, 0, 0);
    ctx.restore();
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
        if (marked) {
          prepareSample(canvas);
          drawMarkup(ctx, photo, canvas.width, canvas.height, gutterColor(), { selection: false });
        }
        resolve(canvas);
      };
      image.src = photo.dataUrl;
    });
  }

  function cardView(photo) {
    if (photo.aiImage && !aiOutdated(photo)) return "ai";
    return "drawn";
  }

  function paintCard(photo, canvas) {
    var view = cardView(photo);
    if (view === "ai" && photo.aiImage) {
      return loadImage(photo.aiImage).then(function (image) {
        canvas.width = image.width;
        canvas.height = image.height;
        canvas.getContext("2d").drawImage(image, 0, 0);
      });
    }
    return renderPhotoCanvas(photo, view !== "original").then(function (drawn) {
      canvas.width = drawn.width;
      canvas.height = drawn.height;
      canvas.getContext("2d").drawImage(drawn, 0, 0);
    });
  }

  function renderHouseList() {
    var box = $("houseList");
    if (!houses.length) { box.innerHTML = ""; return; }
    box.innerHTML = houses.map(function (p, i) {
      migratePhoto(p);
      var note = "";
      if (p.aiError) note = '<p class="house-note is-warn">' + String(p.aiError).replace(/</g, "&lt;") + "</p>";
      else if (aiOutdated(p)) note = '<p class="house-note is-warn">Marks changed. Open it and tap Done to refresh.</p>';
      return '<div class="house-card" data-house="' + i + '">' +
        '<canvas data-house-canvas="' + i + '" data-house-open="' + i + '"></canvas>' +
        note +
        '<div class="house-meta"><b>' + String(p.label || "Front").replace(/</g, "&lt;") + "</b>" +
        '<button type="button" class="house-del" data-house-del="' + i + '">Remove</button></div></div>';
    }).join("");
    houses.forEach(function (p, i) {
      var dest = box.querySelector('canvas[data-house-canvas="' + i + '"]');
      if (dest) paintCard(p, dest);
    });
  }

  var aiAbort = null;
  var aiTimer = null;

  function setAiProgress(on, photo) {
    var box = $("aiProgress");
    if (box) box.hidden = !on;
    if (!on || !photo) return;
    renderPhotoCanvas(photo, true).then(function (drawn) {
      var canvas = $("aiProgressCanvas");
      if (!canvas || $("aiProgress").hidden) return;
      var stageW = window.innerWidth;
      var stageH = window.innerHeight;
      var ratio = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(stageW * ratio);
      canvas.height = Math.round(stageH * ratio);
      var ctx = canvas.getContext("2d");
      ctx.fillStyle = "#0b141d";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      var scale = Math.min(canvas.width / drawn.width, canvas.height / drawn.height);
      var w = drawn.width * scale;
      var h = drawn.height * scale;
      ctx.drawImage(drawn, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    });
  }

  function finishAi() {
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
    aiAbort = null;
    setAiProgress(false);
  }

  function runAiRender(index, thenCustomer) {
    var photo = houses[index];
    if (!photo) return;
    function done() {
      if (thenCustomer) openCustomerView(index);
      else renderHouseList();
    }
    if (!aiReady()) {
      photo.aiError = aiMessage("setup");
      done();
      return;
    }
    if (navigator.onLine === false) {
      photo.aiError = aiMessage("offline");
      done();
      return;
    }
    if (aiAbort) return;
    photo.aiError = "";
    setAiProgress(true, photo);
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    aiAbort = ctrl;
    var timedOut = false;
    aiTimer = setTimeout(function () {
      timedOut = true;
      if (ctrl) ctrl.abort();
    }, 90000);
    var settings = aiSettings();
    var sig = markupSig(photo);
    buildGuidePair(photo).then(function (pair) {
      var st = D.getState() || {};
      var cust = D.getCust() || {};
      return fetch(settings.url + "/api/render", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-delux-code": settings.code
        },
        body: JSON.stringify({
          photo: pair.photo,
          guide: pair.guide,
          color: cust.color || "White",
          size: st.size === 7 ? "7in" : "6in"
        }),
        signal: ctrl ? ctrl.signal : undefined
      });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (!res.ok) {
          var err = new Error((body && body.error) || "render");
          err.status = res.status;
          err.detail = body && body.error;
          throw err;
        }
        if (!body || !body.image) throw new Error("empty");
        photo.aiImage = "data:image/jpeg;base64," + String(body.image).replace(/^data:image\/\w+;base64,/, "");
        photo.aiSig = sig;
        photo.aiAt = Date.now();
        photo.previewView = "ai";
        photo.aiError = "";
        return persistHouses();
      });
    }).then(function () {
      finishAi();
      done();
    }).catch(function (err) {
      var kind = "other";
      if (timedOut) kind = "timeout";
      else if (err && err.name === "AbortError") kind = "cancel";
      else if (navigator.onLine === false || (err && err.message === "Failed to fetch")) kind = "offline";
      else if (err && err.status === 401) kind = "401";
      else if (err && err.status === 503) kind = "503";
      else if (err && (err.status === 429 || /limit/i.test(String(err.detail || "")))) kind = "limit";
      photo.aiError = aiMessage(kind);
      finishAi();
      persistHouses().then(done);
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
    var fineOpen = $("markupFine") && !$("markupFine").hidden;
    if (tool === "down" || fineOpen) {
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
    }
    if (pendingDown) {
      ctx.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
      var px = pendingDown.x * img.width;
      var top = pendingDown.topY * img.height;
      var bot = (pendingDown.previewBot == null ? pendingDown.topY : pendingDown.previewBot) * img.height;
      ctx.strokeStyle = "#e85d04";
      ctx.lineWidth = 4 / view.scale;
      ctx.beginPath();
      ctx.moveTo(px, top);
      ctx.lineTo(px, Math.max(top + 8, bot));
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(px, top, 10 / view.scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    drawLoupe();
    placeTrash();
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
    if (!photo || !img) return null;
    var order = [];
    if (selected >= 0) order.push(selected);
    (photo.markup || []).forEach(function (_, i) { if (i !== selected) order.push(i); });
    for (var n = 0; n < order.length; n++) {
      var idx = order[n];
      var item = photo.markup[idx];
      if (!item) continue;
      if (item.type === "gutter" && item.points) {
        for (var i = 0; i < item.points.length; i++) {
          if (screenDist(pt, item.points[i].x, item.points[i].y) <= HANDLE_PX) {
            return { kind: "end", index: i, item: idx };
          }
        }
      } else if (item.type === "down") {
        var ends = downHandleNorm(item, photo, img.width, img.height);
        if (screenDist(pt, ends.bot.x, ends.bot.y) <= HANDLE_PX) return { kind: "bot", item: idx };
        if (screenDist(pt, ends.top.x, ends.top.y) <= HANDLE_PX) return { kind: "top", item: idx };
      }
    }
    return null;
  }

  function hitItem(pt) {
    var photo = currentPhoto();
    pt = pointWithScreen(pt);
    var items = photo.markup || [];
    var best = -1, bestD = 1e9;
    for (var i = items.length - 1; i >= 0; i--) {
      var item = items[i];
      if (item.type === "down") {
        var bot = item.botY == null ? photo.groundY : item.botY;
        var pipeX = item.x + (item.flip ? -1 : 1) * 0.008;
        var dHit = Math.min(
          screenDist(pt, item.x, Math.max(item.topY, Math.min(bot, pt.y))),
          screenDist(pt, pipeX, Math.max(item.topY, Math.min(bot, pt.y)))
        );
        if (pt.y >= item.topY - 0.04 && pt.y <= bot + 0.04 && dHit <= HIT_PX && dHit < bestD) {
          bestD = dHit;
          best = i;
        }
      } else if (item.points) {
        for (var s = 1; s < item.points.length; s++) {
          var a = item.points[s - 1], b = item.points[s];
          var dx = b.x - a.x, dy = b.y - a.y;
          var len = dx * dx + dy * dy || 1;
          var t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / len));
          var ds = screenDist(pt, a.x + t * dx, a.y + t * dy);
          if (ds <= HIT_PX && ds < bestD) { bestD = ds; best = i; }
        }
      }
    }
    return best;
  }

  function downHit(pt) {
    var photo = currentPhoto();
    var hit = hitItem(pt);
    if (hit >= 0 && photo.markup[hit] && photo.markup[hit].type === "down") return hit;
    return -1;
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
    var best = null, bestPx = SNAP_PX;
    (photo.markup || []).forEach(function (item) {
      if (item.type !== "gutter" || !item.points) return;
      [item.points[0], item.points[item.points.length - 1]].forEach(function (end) {
        var d = screenDist(src, end.x, end.y);
        if (d < bestPx) { bestPx = d; best = { x: end.x, y: end.y }; }
      });
    });
    if (best) return best;
    var line = null, linePx = 28;
    (photo.markup || []).forEach(function (item) {
      if (item.type !== "gutter" || !item.points) return;
      for (var s = 1; s < item.points.length; s++) {
        var a = item.points[s - 1], b = item.points[s];
        var dx = b.x - a.x, dy = b.y - a.y;
        var len = dx * dx + dy * dy || 1;
        var t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / len));
        var spot = { x: a.x + t * dx, y: a.y + t * dy };
        var d = screenDist(src, spot.x, spot.y);
        if (d < linePx) { linePx = d; line = spot; }
      }
    });
    return line || pt;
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
    if (!mode || !hint) return;
    if (tool === "down") {
      mode.textContent = pendingDown ? "Tap where the downspout meets the ground." : "Tap the gutter, then tap the ground.";
      hint.textContent = "Drag a downspout to move it. Drag the top along the gutter, or the bottom to change length.";
    } else {
      mode.textContent = pending ? "Tap the other end of this gutter." : "Tap both ends of a gutter.";
      hint.textContent = extending
        ? "Tap to add a corner to the selected gutter."
        : "Drag a mark to move it. Drag a round handle to stretch or shrink.";
    }
  }

  function updateButtons() {
    $("markupUndoBtn").disabled = !undoStack.length && !pending;
    $("markupRedoBtn").disabled = !redoStack.length;
    if ($("markupDelBtn")) $("markupDelBtn").disabled = selected < 0;
    if ($("markupDeleteBtn")) $("markupDeleteBtn").disabled = selected < 0;
    placeTrash();
    $("markupFlipBtn").disabled = selected < 0;
    var item = selected >= 0 && currentPhoto() ? currentPhoto().markup[selected] : null;
    $("markupExtendBtn").disabled = !(item && item.type === "gutter");
    $("markupExtendBtn").classList.toggle("on", extending);
    $("markupSnapBtn").classList.toggle("on", snapLevel);
    $("markupSliders").hidden = selected < 0;
    $("markupTiltWrap").hidden = !(item && item.type === "gutter");
    $("markupNudge").hidden = selected < 0;
    $("markupLength").hidden = !(item && item.type === "down");
    var downBtn = $("markupDownBtn");
    var photo = currentPhoto();
    var hasGutter = !!(photo && (photo.markup || []).some(function (m) { return m.type === "gutter"; }));
    if (downBtn) downBtn.hidden = false;
    var overlay = $("markupHintOverlay");
    if (overlay) {
      var seen = false;
      try { seen = localStorage.getItem("delux-preview-hint-v1") === "1"; } catch (e) {}
      if (pendingDown) {
        overlay.hidden = false;
        overlay.textContent = "Tap where the downspout meets the ground.";
      } else if (tool === "down") {
        overlay.hidden = false;
        overlay.textContent = "Tap the gutter, then tap the ground.";
      } else {
        overlay.textContent = "Tap both ends of a gutter.";
        overlay.hidden = seen || hasGutter || tool !== "gutter";
      }
    }
    var snapGroundBtn = $("markupSnapGroundBtn");
    if (snapGroundBtn) snapGroundBtn.classList.toggle("on", snapGround);
    var lightBtn = $("markupLightBtn");
    if (lightBtn && currentPhoto()) {
      var dir = currentPhoto().lightDir || "auto";
      lightBtn.textContent = "Light: " + dir.charAt(0).toUpperCase() + dir.slice(1);
    }
    setHint();
  }

  function syncSliders() {
    var item = selected >= 0 && currentPhoto() ? currentPhoto().markup[selected] : null;
    if (!item) return;
    $("markupSize").value = String(Math.round((item.size || 1) * 100));
    $("markupTilt").value = String(Math.round((item.tilt || 0) * 100));
  }

  function placeTrash() {
    var btn = $("markupTrash");
    if (!btn) return;
    var photo = currentPhoto();
    var item = selected >= 0 && photo ? photo.markup[selected] : null;
    if (!item || !img || $("markupEditor").hidden) { btn.hidden = true; return; }
    var nx, ny;
    if (item.type === "down") {
      nx = item.x;
      ny = item.topY;
    } else {
      nx = (item.points[0].x + item.points[item.points.length - 1].x) / 2;
      ny = (item.points[0].y + item.points[item.points.length - 1].y) / 2;
    }
    var canvas = $("markupCanvas");
    var rect = canvas.getBoundingClientRect();
    var stage = $("markupStage").getBoundingClientRect();
    var ratio = canvas.width / rect.width;
    var left = rect.left - stage.left + (view.x + nx * img.width * view.scale) / ratio + 18;
    var top = rect.top - stage.top + (view.y + ny * img.height * view.scale) / ratio - 58;
    btn.hidden = false;
    btn.style.left = Math.max(8, Math.min(stage.width - 168, left)) + "px";
    btn.style.top = Math.max(8, Math.min(stage.height - 56, top)) + "px";
  }
  function deleteSelected() {
    if (selected < 0 || !currentPhoto()) return;
    pushUndo();
    currentPhoto().markup.splice(selected, 1);
    selected = -1;
    persistHouses();
    updateButtons();
    scheduleDraw();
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
    try { localStorage.setItem("delux-preview-hint-v1", "1"); } catch (e) {}
    persistHouses();
    syncSliders();
    updateButtons();
    scheduleDraw();
  }

  function placeDownspout(pt) {
    var photo = currentPhoto();
    if (!pendingDown) {
      var spot = gentleSnapGutter({ x: clamp01(pt.x), y: clamp01(pt.y), cx: pt.cx, cy: pt.cy });
      pendingDown = { x: clamp01(spot.x), topY: clamp01(spot.y) };
      selected = -1;
      updateButtons();
      scheduleDraw();
      return;
    }
    finishDownspout(pt.y);
  }
  function finishDownspout(botY) {
    var photo = currentPhoto();
    if (!photo || !pendingDown) return;
    var bot = clamp01(Math.max(pendingDown.topY + MIN_DOWN_LEN, botY));
    pushUndo();
    photo.markup.push({
      id: D.uid(),
      type: "down",
      x: pendingDown.x,
      topY: pendingDown.topY,
      botY: bot,
      manualLen: true,
      flip: false,
      size: 1
    });
    photo.groundY = bot;
    pendingDown = null;
    selected = photo.markup.length - 1;
    persistHouses();
    syncSliders();
    updateButtons();
    scheduleDraw();
  }

  function onTap(pt) {
    if (!currentPhoto() || !img) return;
    if (pendingDown) {
      finishDownspout(pt.y);
      return;
    }
    var handle = hitHandle(pt);
    var hit = hitItem(pt);
    if (handle) {
      selectItem(handle.item);
      return;
    }
    if (hit >= 0) {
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
    pendingDown = null;
    var photo = migratePhoto(houses[i]);
    if ($("customerView")) $("customerView").hidden = true;
    if ($("markupFine")) $("markupFine").hidden = true;
    $("markupEditor").hidden = false;
    pushPreviewHistory();
    $("markupTitle").textContent = photo.label || "Front";
    setTool("gutter");
    img = new Image();
    img.onload = function () {
      cacheBaseImage();
      photo._autoLight = estimateLight();
      fitView();
      drawEditor();
      updateButtons();
      requestAnimationFrame(function () {
        if ($("markupEditor").hidden) return;
        fitView();
        drawEditor();
      });
    };
    img.src = photo.dataUrl;
  }
  var previewHistory = false;
  function pushPreviewHistory() {
    if (previewHistory) return;
    previewHistory = true;
    try { history.pushState({ deluxHouse: 1 }, ""); } catch (e) {}
  }
  function leavePreview() {
    pending = null;
    pendingDown = null;
    extending = false;
    hideLoupe();
    if ($("markupEditor")) $("markupEditor").hidden = true;
    if ($("customerView")) $("customerView").hidden = true;
    if ($("aiProgress")) $("aiProgress").hidden = true;
    previewHistory = false;
    persistHouses().then(function () { renderHouseList(); });
  }
  function requestClosePreview() {
    if (previewHistory) history.back();
    else leavePreview();
  }
  function closeEditor() {
    pending = null;
    extending = false;
    hideLoupe();
    $("markupEditor").hidden = true;
    persistHouses().then(function () {
      renderHouseList();
    });
  }
  function finishMarks() {
    var index = editIndex;
    closeEditor();
    var photo = houses[index];
    if (!photo) return;
    var needs = aiReady() && photo.markup && photo.markup.length && (!photo.aiImage || aiOutdated(photo));
    if (needs) runAiRender(index, true);
    else openCustomerView(index);
  }
  function setTool(next) {
    tool = next;
    pending = null;
    pendingDown = null;
    extending = false;
    hideLoupe();
    document.querySelectorAll("#markupEditor [data-tool]").forEach(function (b) {
      b.classList.toggle("on", b.dataset.tool === tool);
    });
    updateButtons();
    scheduleDraw();
  }

  function nextSideLabel() {
    var used = {};
    houses.forEach(function (p) { used[p.label] = true; });
    var order = ["Front", "Left", "Right", "Back"];
    for (var i = 0; i < order.length; i++) if (!used[order[i]]) return order[i];
    return "Front";
  }
  $("houseSideRow").addEventListener("click", function (ev) {
    var btn = ev.target.closest ? ev.target.closest("button[data-side]") : null;
    if (!btn) return;
    side = btn.dataset.side;
    var photo = currentPhoto();
    if (photo) {
      photo.label = side;
      $("markupTitle").textContent = side;
      persistHouses();
    }
    document.querySelectorAll("#houseSideRow button").forEach(function (b) { b.classList.toggle("on", b === btn); });
  });
  function showHouseSheet() {
    if ($("houseSheet")) $("houseSheet").hidden = false;
  }
  function hideHouseSheet() {
    if ($("houseSheet")) $("houseSheet").hidden = true;
  }
  if ($("houseShowBtn")) $("houseShowBtn").addEventListener("click", showHouseSheet);
  if ($("houseCamBtn")) $("houseCamBtn").addEventListener("click", function () {
    hideHouseSheet();
    $("houseInput").click();
  });
  if ($("houseGalBtn")) $("houseGalBtn").addEventListener("click", function () {
    hideHouseSheet();
    $("houseGallery").click();
  });
  if ($("houseSheetCancel")) $("houseSheetCancel").addEventListener("click", hideHouseSheet);
  if ($("markupFineBtn")) $("markupFineBtn").addEventListener("click", function () {
    var fine = $("markupFine");
    fine.hidden = !fine.hidden;
    $("markupFineBtn").classList.toggle("on", !fine.hidden);
    fitView();
    scheduleDraw();
  });
  function addHouseFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return Promise.resolve();
    hideHouseSheet();
    var file = files[0];
    var label = houses.length ? nextSideLabel() : "Front";
    side = label;
    return compressImage(file).then(function (dataUrl) {
      houses.push({ id: D.uid(), label: label, dataUrl: dataUrl, groundY: 0.9, markup: [], createdAt: Date.now() });
      renderHouseList();
      return persistHouses();
    }).then(function () {
      openEditor(houses.length - 1);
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
    var del = ev.target.closest ? ev.target.closest("button[data-house-del]") : null;
    var open = ev.target.closest ? ev.target.closest("[data-house-open]") : null;
    if (del) {
      houses.splice(+del.dataset.houseDel, 1);
      renderHouseList();
      persistHouses();
      return;
    }
    if (open) openCustomerView(+open.dataset.houseOpen);
  });
  if ($("aiCancelBtn")) $("aiCancelBtn").addEventListener("click", function () {
    if (aiAbort) aiAbort.abort();
  });
  $("houseList").addEventListener("input", function (ev) {
    var inp = ev.target.closest ? ev.target.closest("input[data-house-label]") : null;
    if (!inp) return;
    var i = +inp.dataset.houseLabel;
    if (houses[i]) { houses[i].label = inp.value; persistHouses(); }
  });

  document.querySelectorAll("#markupEditor [data-tool]").forEach(function (b) {
    b.addEventListener("click", function () { setTool(b.dataset.tool); });
  });
  $("markupDoneBtn").addEventListener("click", finishMarks);
  $("markupSnapBtn").addEventListener("click", function () {
    snapLevel = !snapLevel;
    try { localStorage.setItem(SNAP_KEY, snapLevel ? "1" : "0"); } catch (e) {}
    updateButtons();
  });
  $("markupSnapGroundBtn").addEventListener("click", function () {
    snapGround = !snapGround;
    try { localStorage.setItem("delux-preview-snap-ground", snapGround ? "1" : "0"); } catch (e) {}
    updateButtons();
  });
  function changeDownLength(delta) {
    var photo = currentPhoto();
    var item = selected >= 0 && photo ? photo.markup[selected] : null;
    if (!item || item.type !== "down" || !img) return;
    var bot = item.botY == null ? photo.groundY : item.botY;
    pushUndo();
    item.botY = clamp01(Math.max(item.topY + MIN_DOWN_LEN, Math.min(1, bot + delta)));
    item.manualLen = true;
    persistHouses();
    scheduleDraw();
  }
  $("markupLength").addEventListener("click", function (ev) {
    var reset = ev.target.closest ? ev.target.closest("#markupGroundReset") : null;
    var btn = ev.target.closest ? ev.target.closest("button[data-length]") : null;
    var photo = currentPhoto();
    var item = selected >= 0 && photo ? photo.markup[selected] : null;
    if (!item || item.type !== "down") return;
    if (reset) {
      pushUndo();
      item.botY = photo.groundY == null ? 0.9 : photo.groundY;
      item.manualLen = false;
      persistHouses();
      scheduleDraw();
      return;
    }
    if (!btn || !img) return;
    var canvas = $("markupCanvas");
    var rect = canvas.getBoundingClientRect();
    var ratio = canvas.width / rect.width;
    var step = (8 * ratio / view.scale) / img.height;
    changeDownLength(btn.dataset.length === "shorter" ? -step : step);
  });
  $("markupLightBtn").addEventListener("click", function () {
    var photo = currentPhoto();
    if (!photo) return;
    var order = ["auto", "left", "right", "top"];
    var cur = photo.lightDir || "auto";
    photo.lightDir = order[(order.indexOf(cur) + 1) % order.length];
    persistHouses();
    updateButtons();
    scheduleDraw();
  });
  $("markupNudge").addEventListener("click", function (ev) {
    var btn = ev.target.closest ? ev.target.closest("button[data-nudge]") : null;
    if (!btn || selected < 0 || !currentPhoto() || !img) return;
    var canvas = $("markupCanvas");
    var rect = canvas.getBoundingClientRect();
    var ratio = canvas.width / rect.width;
    var step = 2 * ratio / view.scale;
    var dx = btn.dataset.nudge === "left" ? -step / img.width : btn.dataset.nudge === "right" ? step / img.width : 0;
    var dy = btn.dataset.nudge === "up" ? -step / img.height : btn.dataset.nudge === "down" ? step / img.height : 0;
    pushUndo();
    var item = currentPhoto().markup[selected];
    if (item.type === "gutter") {
      item.points = item.points.map(function (p) {
        return { x: clamp01(p.x + dx), y: clamp01(p.y + dy) };
      });
    } else {
      item.x = clamp01(item.x + dx);
      item.topY = clamp01(item.topY + dy);
      item.botY = clamp01((item.botY == null ? currentPhoto().groundY : item.botY) + dy);
    }
    persistHouses();
    scheduleDraw();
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
  if ($("markupDelBtn")) $("markupDelBtn").addEventListener("click", deleteSelected);
  if ($("markupDeleteBtn")) $("markupDeleteBtn").addEventListener("click", deleteSelected);
  if ($("markupTrash")) {
    $("markupTrash").addEventListener("pointerdown", function (ev) { ev.stopPropagation(); });
    $("markupTrash").addEventListener("click", function (ev) { ev.stopPropagation(); });
  }
  if ($("markupCloseBtn")) $("markupCloseBtn").addEventListener("click", requestClosePreview);
  if ($("customerCloseBtn")) $("customerCloseBtn").addEventListener("click", requestClosePreview);
  window.addEventListener("popstate", function () {
    var editorOpen = $("markupEditor") && !$("markupEditor").hidden;
    var customerOpen = $("customerView") && !$("customerView").hidden;
    var progressOpen = $("aiProgress") && !$("aiProgress").hidden;
    if (editorOpen || customerOpen || progressOpen) leavePreview();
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
    var handle = pendingDown ? null : hitHandle(pt);
    var photo = currentPhoto();
    var gy = photo.groundY == null ? 0.9 : photo.groundY;
    var groundHandle = !pendingDown && (screenDist(pt, 1, gy) <= 24 || (tool !== "gutter" && Math.abs(pt.y - gy) < 0.018 && pt.x > 0.86));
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
      hit: pendingDown ? -1 : hitItem(pt),
      orig: snapshot()
    };
    if (handle) {
      gesture.kind = "handle";
      selected = handle.item;
      syncSliders();
      updateButtons();
      pushUndo();
    } else if (groundHandle) {
      gesture.kind = "ground";
      pushUndo();
    } else if (gesture.hit >= 0) {
      gesture.kind = "move";
      selected = gesture.hit;
      syncSliders();
      updateButtons();
      pushUndo();
    } else if (pendingDown) {
      gesture.kind = "downlen";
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
        var botNow = item.botY == null ? photo.groundY : item.botY;
        var slid = gentleSnapGutter({ x: clamp01(pt.x), y: clamp01(pt.y), cx: pt.cx, cy: pt.cy });
        item.x = clamp01(slid.x);
        item.topY = clamp01(Math.min(slid.y, botNow - MIN_DOWN_LEN));
        item.manualLen = true;
      } else if (item.type === "down" && gesture.handle.kind === "bot") {
        item.botY = clamp01(Math.max(item.topY + MIN_DOWN_LEN, pt.y));
        item.manualLen = true;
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
    if (gesture.kind === "downlen" && pendingDown) {
      pendingDown.previewBot = clamp01(pt.y);
      scheduleDraw();
      return;
    }
    if (gesture.kind === "tap" && gesture.moved && gesture.hit >= 0) {
      gesture.kind = "move";
      selected = gesture.hit;
      pushUndo();
    }
    if (gesture.kind === "move" && selected >= 0 && gesture.moved) {
      var startMove = canvasPoint({ clientX: gesture.startX, clientY: gesture.startY });
      var mdx = pt.x - startMove.x, mdy = pt.y - startMove.y;
      var origMove = JSON.parse(gesture.orig).markup[selected];
      var curMove = photo.markup[selected];
      if (origMove && curMove) {
        if (curMove.type === "gutter") {
          curMove.points = origMove.points.map(function (p) {
            return { x: clamp01(p.x + mdx), y: clamp01(p.y + mdy) };
          });
        } else {
          curMove.x = clamp01(origMove.x + mdx);
          curMove.topY = clamp01(origMove.topY + mdy);
          curMove.botY = clamp01((origMove.botY == null ? photo.groundY : origMove.botY) + mdy);
        }
        scheduleDraw();
        return;
      }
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
    if (kind === "downlen") {
      var endY = pt ? pt.y : (pendingDown && pendingDown.previewBot);
      gesture = null;
      hideLoupe();
      if (endY != null) finishDownspout(endY);
      else scheduleDraw();
      return;
    }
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
  stage.addEventListener("touchmove", function (ev) { ev.preventDefault(); }, { passive: false });
  window.addEventListener("resize", function () {
    if ($("customerView") && !$("customerView").hidden && custAfter) {
      fitCustomer();
      drawCustomer();
    }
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
    var note = es ? "Vista previa de IA, la instalación final puede variar un poco" : "AI preview, final install may vary slightly";
    return Promise.all(houses.map(function (p) {
      migratePhoto(p);
      if (p.aiImage) {
        return loadImage(p.aiImage).then(function (image) {
          var canvas = document.createElement("canvas");
          canvas.width = image.width;
          canvas.height = image.height + 36;
          var ctx = canvas.getContext("2d");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(image, 0, 0);
          ctx.fillStyle = "#334155";
          ctx.font = "16px sans-serif";
          ctx.fillText(note, 12, image.height + 24);
          return { label: p.label || "", canvas: canvas, title: title, ai: true };
        });
      }
      return renderPhotoCanvas(p, true).then(function (canvas) {
        return { label: p.label || "", canvas: canvas, title: title, ai: false };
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
          if (page.ai) {
            pdf.setFontSize(10);
            pdf.text(D.getLang() === "es" ? "Vista previa de IA, la instalación final puede variar un poco" : "AI preview, final install may vary slightly", 36, 54);
          }
          var imgData = page.canvas.toDataURL("image/jpeg", 0.84);
          var maxW = 540, maxH = 700;
          var scale = Math.min(maxW / page.canvas.width, maxH / page.canvas.height);
          var w = page.canvas.width * scale, h = page.canvas.height * scale;
          pdf.addImage(imgData, "JPEG", (612 - w) / 2, page.ai ? 64 : 56, w, h);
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

  var custIndex = -1;
  var custSplit = 1;
  var custZoom = { scale: 1, x: 0, y: 0 };
  var custBefore = null;
  var custAfter = null;
  var custPointers = {};
  var custPinch = null;
  var custDrag = null;

  function customerAfter(photo) {
    if (photo.aiImage && !aiOutdated(photo)) {
      return loadImage(photo.aiImage).then(function (image) {
        var canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        canvas.getContext("2d").drawImage(image, 0, 0);
        return canvas;
      });
    }
    return renderPhotoCanvas(photo, true);
  }

  function fitCustomer() {
    var stage = $("customerStage");
    var canvas = $("customerCanvas");
    if (!stage || !canvas || !custAfter) return;
    var rect = stage.getBoundingClientRect();
    var ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(rect.width * ratio));
    canvas.height = Math.max(1, Math.round(rect.height * ratio));
    var sx = canvas.width / custAfter.width;
    var sy = canvas.height / custAfter.height;
    custZoom.scale = Math.min(sx, sy);
    custZoom.x = (canvas.width - custAfter.width * custZoom.scale) / 2;
    custZoom.y = (canvas.height - custAfter.height * custZoom.scale) / 2;
  }

  function drawCustomer() {
    var canvas = $("customerCanvas");
    if (!canvas || !custAfter || !custBefore) return;
    var ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(custZoom.scale, 0, 0, custZoom.scale, custZoom.x, custZoom.y);
    ctx.drawImage(custAfter, 0, 0);
    var splitX = custSplit * custAfter.width;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, splitX, custAfter.height);
    ctx.clip();
    ctx.drawImage(custBefore, 0, 0, custAfter.width, custAfter.height);
    ctx.restore();
    var lineX = custZoom.x + splitX * custZoom.scale;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(lineX, 0);
    ctx.lineTo(lineX, canvas.height);
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(lineX, canvas.height / 2, 16, 0, Math.PI * 2);
    ctx.fill();
  }

  function setCustomerMode(mode) {
    custSplit = mode === "before" ? 1 : 0;
    document.querySelectorAll("#customerToggle button").forEach(function (b) {
      b.classList.toggle("on", b.dataset.cust === mode);
    });
    drawCustomer();
  }

  function openCustomerView(index) {
    var photo = houses[index];
    if (!photo || !$("customerView")) return;
    custIndex = index;
    $("customerView").hidden = false;
    pushPreviewHistory();
    var note = $("customerNote");
    if (note) {
      note.hidden = !photo.aiError;
      note.textContent = photo.aiError || "";
    }
    Promise.all([
      renderPhotoCanvas(photo, false),
      customerAfter(photo)
    ]).then(function (pair) {
      if (custIndex !== index) return;
      custBefore = pair[0];
      custAfter = pair[1];
      custSplit = 0;
      document.querySelectorAll("#customerToggle button").forEach(function (b) {
        b.classList.toggle("on", b.dataset.cust === "after");
      });
      fitCustomer();
      drawCustomer();
    });
  }

  function closeCustomerView() {
    custIndex = -1;
    if ($("customerView")) $("customerView").hidden = true;
    renderHouseList();
  }

  function customerPoint(ev) {
    var canvas = $("customerCanvas");
    var rect = canvas.getBoundingClientRect();
    var ratio = canvas.width / rect.width;
    return { x: (ev.clientX - rect.left) * ratio, y: (ev.clientY - rect.top) * ratio };
  }

  if ($("customerToggle")) $("customerToggle").addEventListener("click", function (ev) {
    var btn = ev.target.closest ? ev.target.closest("button[data-cust]") : null;
    if (btn) setCustomerMode(btn.dataset.cust);
  });
  if ($("customerEditBtn")) $("customerEditBtn").addEventListener("click", function () {
    var index = custIndex;
    closeCustomerView();
    if (index >= 0) openEditor(index);
  });
  if ($("customerSideBtn")) $("customerSideBtn").addEventListener("click", function () {
    closeCustomerView();
    showHouseSheet();
  });
  if ($("customerTextBtn")) $("customerTextBtn").addEventListener("click", function () {
    var photo = houses[custIndex];
    if (!photo) return;
    var sharePhoto = function () {
      customerAfter(photo).then(function (canvas) {
        canvas.toBlob(function (blob) {
          if (!blob) return;
          var file = new File([blob], "Delux-Preview-" + (photo.label || "Front") + ".jpg", { type: "image/jpeg" });
          if (navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
            navigator.share({ files: [file], title: "Your new gutters" }).catch(function () {});
          } else if (D.downloadBlob) {
            D.downloadBlob(blob, file.name);
          }
        }, "image/jpeg", 0.86);
      });
    };
    var link = photo.shareUrl || photo.publicUrl || "";
    if (window.DeluxQuo) {
      var cust = D.getCust();
      var es = D.getLang() === "es";
      var first = String(cust.name || "").trim().split(/\s+/)[0];
      var text = es
        ? ("Hola " + (first || "") + ", soy Fernando con Delux Seamless Gutters. Aquí está la vista de sus canaletas nuevas.")
        : ("Hi " + (first || "there") + ", this is Fernando with Delux Seamless Gutters. Here is a preview of your new gutters.");
      window.DeluxQuo.openText({
        phone: cust.phone,
        text: text,
        kind: "House preview text",
        keepText: true,
        template: "blank",
        lang: D.getLang(),
        record: { name: cust.name, phone: cust.phone, address: [cust.addr, cust.city].filter(Boolean).join(", "), lang: D.getLang() },
        photo: true,
        photoLink: /^https?:\/\//i.test(link) ? link : "",
        photoFallback: sharePhoto,
        onNeedPhone: function () { sharePhoto(); }
      });
      return;
    }
    sharePhoto();
  });
  if ($("customerStage")) {
    $("customerStage").addEventListener("pointerdown", function (ev) {
      $("customerStage").setPointerCapture(ev.pointerId);
      custPointers[ev.pointerId] = customerPoint(ev);
      var ids = Object.keys(custPointers);
      if (ids.length === 2) {
        var a = custPointers[ids[0]];
        var b = custPointers[ids[1]];
        custPinch = { dist: hypot(a.x - b.x, a.y - b.y), scale: custZoom.scale, x: custZoom.x, y: custZoom.y };
        custDrag = null;
        return;
      }
      custDrag = { x: ev.clientX, y: ev.clientY, split: custSplit, panX: custZoom.x, panY: custZoom.y, moved: false };
    });
    $("customerStage").addEventListener("pointermove", function (ev) {
      if (!custPointers[ev.pointerId]) return;
      custPointers[ev.pointerId] = customerPoint(ev);
      var ids = Object.keys(custPointers);
      if (custPinch && ids.length === 2 && custAfter) {
        var a = custPointers[ids[0]];
        var b = custPointers[ids[1]];
        var dist = hypot(a.x - b.x, a.y - b.y);
        var next = Math.max(0.6, Math.min(4, custPinch.scale * (dist / Math.max(1, custPinch.dist))));
        var cx = (a.x + b.x) / 2;
        var cy = (a.y + b.y) / 2;
        custZoom.x = cx - (cx - custPinch.x) * (next / custPinch.scale);
        custZoom.y = cy - (cy - custPinch.y) * (next / custPinch.scale);
        custZoom.scale = next;
        drawCustomer();
        return;
      }
      if (!custDrag || !custAfter) return;
      var canvas = $("customerCanvas");
      var rect = canvas.getBoundingClientRect();
      var dx = ev.clientX - custDrag.x;
      if (Math.abs(dx) > 4) custDrag.moved = true;
      if (custZoom.scale > Math.min(canvas.width / custAfter.width, canvas.height / custAfter.height) * 1.05) {
        var ratio = canvas.width / rect.width;
        custZoom.x = custDrag.panX + dx * ratio;
        custZoom.y = custDrag.panY + (ev.clientY - custDrag.y) * ratio;
        drawCustomer();
        return;
      }
      var imgLeft = custZoom.x;
      var imgW = custAfter.width * custZoom.scale;
      var px = customerPoint(ev).x;
      custSplit = Math.max(0, Math.min(1, (px - imgLeft) / Math.max(1, imgW)));
      drawCustomer();
    });
    function endCust(ev) {
      delete custPointers[ev.pointerId];
      if (Object.keys(custPointers).length < 2) custPinch = null;
      if (!Object.keys(custPointers).length) custDrag = null;
    }
    $("customerStage").addEventListener("pointerup", endCust);
    $("customerStage").addEventListener("pointercancel", endCust);
  }

  function refreshColor() { renderHouseList(); if (!$("markupEditor").hidden) scheduleDraw(); if ($("customerView") && !$("customerView").hidden) openCustomerView(custIndex); }
  $("custColor").addEventListener("input", refreshColor);
  $("colorChips").addEventListener("click", function () { setTimeout(refreshColor, 0); });

  window.DeluxPreview = {
    houses: function () { return houses; },
    openEditor: openEditor,
    tapNorm: function (x, y) { onTap({ x: x, y: y, cx: 0, cy: 0 }); },
    setTool: setTool,
    finishRun: function () { pending = null; scheduleDraw(); },
    renderPhotoCanvas: renderPhotoCanvas,
    refreshAi: function () { renderHouseList(); },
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
