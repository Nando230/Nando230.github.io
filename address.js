(function () {
  "use strict";
  var D = window.Delux;
  if (!D) return;
  var $ = D.$;

  var BBOX = { minLat: 27.6, maxLat: 29.3, minLng: -82.3, maxLng: -80.5 };
  var picks = {};
  var timers = {};
  var controllers = {};
  var activeInput = null;

  function inBox(lat, lng) {
    return lat >= BBOX.minLat && lat <= BBOX.maxLat && lng >= BBOX.minLng && lng <= BBOX.maxLng;
  }
  function isFlorida(state) {
    var s = String(state || "").toLowerCase();
    return s === "florida" || s === "fl";
  }
  function streetOf(props, typedNumber) {
    var street = props.street || props.name || "";
    var num = props.housenumber || typedNumber || "";
    if (num && street && street.indexOf(num + " ") !== 0) return num + " " + street;
    return street || props.name || "";
  }
  function cityLine(props) {
    var city = props.city || props.town || props.village || props.district || props.county || "";
    var zip = props.postcode || "";
    return [city, "FL", zip].filter(Boolean).join(" ").replace(" FL ", ", FL ");
  }
  function formatPick(props, coords, typedNumber) {
    var street = streetOf(props, typedNumber);
    var city = props.city || props.town || props.village || "";
    if (!city && props.county) city = /county$/i.test(props.county) ? props.county : props.county + " County";
    var zip = props.postcode || "";
    var cityField = [city, "FL", zip].filter(Boolean).join(" ").replace(/^FL /, "FL ");
    if (city && zip) cityField = city + ", FL " + zip;
    else if (city) cityField = city + ", FL";
    else if (zip) cityField = "FL " + zip;
    var full = [street, cityField].filter(Boolean).join(", ");
    return {
      street: street,
      city: cityField,
      cityName: city,
      stateCode: "FL",
      zip: zip,
      full: full,
      lat: coords[1],
      lng: coords[0],
      needsCity: !(props.city || props.town || props.village)
    };
  }
  function typedNumber(q) {
    var m = String(q || "").trim().match(/^(\d+[A-Za-z]?)\s+/);
    return m ? m[1] : "";
  }
  function streetQuery(q) {
    return String(q || "").trim().replace(/^\d+[A-Za-z]?\s+/, "");
  }

  function photonUrl(q) {
    return "https://photon.komoot.io/api/?q=" + encodeURIComponent(q) +
      "&bbox=-82.3,27.6,-80.5,29.3&lat=28.54&lon=-81.38&limit=8&lang=en";
  }
  function fetchPhoton(q, signal) {
    return fetch(photonUrl(q), { signal: signal }).then(function (res) {
      if (!res.ok) return [];
      return res.json().then(function (body) { return body.features || []; });
    });
  }
  function usable(feature) {
    var props = feature.properties || {};
    var coords = feature.geometry && feature.geometry.coordinates;
    if (!coords || !isFlorida(props.state)) return false;
    if (!inBox(coords[1], coords[0])) return false;
    var kind = props.type || "";
    if (kind === "other" || props.osm_key === "waterway") return false;
    return !!(props.street || props.name || props.housenumber);
  }

  function dropdown() {
    var el = $("addrSuggest");
    if (el) return el;
    el = document.createElement("div");
    el.id = "addrSuggest";
    el.className = "addr-suggest";
    el.hidden = true;
    document.body.appendChild(el);
    return el;
  }
  function hideSuggest() {
    var el = $("addrSuggest");
    if (el) el.hidden = true;
    activeInput = null;
  }
  function placeSuggest(input) {
    var el = dropdown();
    var rect = input.getBoundingClientRect();
    el.style.left = Math.max(8, rect.left) + "px";
    el.style.top = (rect.bottom + 4) + "px";
    el.style.width = Math.min(rect.width, window.innerWidth - 16) + "px";
  }
  function showSuggest(input, rows) {
    var el = dropdown();
    activeInput = input;
    if (!rows.length) { el.hidden = true; return; }
    el.innerHTML = rows.map(function (row, i) {
      return '<button type="button" class="addr-row" data-addr-i="' + i + '">' +
        "<b>" + escapeHtml(row.street) + "</b>" +
        "<span>" + escapeHtml(row.city || "Florida") + "</span></button>";
    }).join("");
    el._rows = rows;
    placeSuggest(input);
    el.hidden = false;
  }
  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }

  function cityInputFor(input) {
    if (!input) return null;
    if (input.id === "custAddr" || input.id === "jobAddr") return $("custCity");
    if (input.id === "editJobAddr") return $("editJobCity");
    if (input.id === "leadAddr") return $("leadCity");
    if (input.id === "intakeAddr") return $("intakeCity");
    if (input.dataset && input.dataset.leadAddr) {
      return document.querySelector('input[data-lead-city="' + input.dataset.leadAddr + '"]');
    }
    return null;
  }
  function splitFields(input) {
    if (!input) return null;
    if (input.id === "intakeAddr" && $("intakeCity") && $("intakeState") && $("intakeZip")) {
      return { city: $("intakeCity"), state: $("intakeState"), zip: $("intakeZip") };
    }
    if (input.dataset && input.dataset.leadAddr) {
      var id = input.dataset.leadAddr;
      var city = document.querySelector('input[data-lead-city="' + id + '"]');
      var state = document.querySelector('input[data-lead-state="' + id + '"]');
      var zip = document.querySelector('input[data-lead-zip="' + id + '"]');
      if (city && state && zip) return { city: city, state: state, zip: zip };
    }
    return null;
  }
  var applying = false;
  function applyPick(input, row) {
    if (!input || !row) return;
    if (row.needsCity && row.lat != null) {
      fetch("https://photon.komoot.io/reverse?lat=" + encodeURIComponent(row.lat) + "&lon=" + encodeURIComponent(row.lng) + "&limit=5&lang=en")
        .then(function (res) { return res.ok ? res.json() : { features: [] }; })
        .then(function (body) {
          var features = body.features || [];
          for (var i = 0; i < features.length; i++) {
            var props = features[i].properties || {};
            if (!(props.city || props.town || props.village)) continue;
            var better = formatPick(props, [row.lng, row.lat], "");
            if (better.city) {
              row.city = better.city;
              row.cityName = better.cityName || row.cityName;
              row.stateCode = better.stateCode || "FL";
              row.zip = better.zip || row.zip;
              row.full = [row.street, row.city].filter(Boolean).join(", ");
              row.needsCity = false;
              break;
            }
          }
          finishPick(input, row);
        }).catch(function () { finishPick(input, row); });
      return;
    }
    finishPick(input, row);
  }
  function finishPick(input, row) {
    applying = true;
    var cityEl = cityInputFor(input);
    if (input.id === "jobAddr" || input.id === "custAddr") {
      $("custAddr").value = row.street;
      if ($("jobAddr")) $("jobAddr").value = row.street;
      if (cityEl) cityEl.value = row.city;
      if ($("custCity")) $("custCity").value = row.city;
      if ($("custCityName")) $("custCityName").value = row.cityName || "";
      if ($("custState")) $("custState").value = row.stateCode || "FL";
      if ($("custZip")) $("custZip").value = row.zip || "";
    } else if (input.id === "editJobAddr") {
      input.value = row.street;
      if (cityEl) cityEl.value = row.city;
    } else if (splitFields(input)) {
      var parts = splitFields(input);
      input.value = row.street;
      parts.city.value = row.cityName || "";
      parts.state.value = row.stateCode || "FL";
      parts.zip.value = row.zip || "";
      parts.city.dispatchEvent(new Event("input", { bubbles: true }));
      parts.state.dispatchEvent(new Event("input", { bubbles: true }));
      parts.zip.dispatchEvent(new Event("input", { bubbles: true }));
      parts.city.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (cityEl) {
      input.value = row.street;
      cityEl.value = row.city;
    } else {
      input.value = row.full;
    }
    picks[input.id || input.dataset.leadAddr] = row;
    if (input.id === "jobAddr" || input.id === "custAddr") {
      picks.custAddr = row;
      picks.jobAddr = row;
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    if (input.id === "jobAddr") $("custAddr").dispatchEvent(new Event("input", { bubbles: true }));
    if (cityEl) cityEl.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    if (cityEl) cityEl.dispatchEvent(new Event("change", { bubbles: true }));
    applying = false;
    hideSuggest();
  }

  function search(input) {
    var q = String(input.value || "").trim();
    if (q.length < 4 || navigator.onLine === false) { hideSuggest(); return; }
    var key = input.id || input.dataset.leadAddr || "addr";
    if (controllers[key]) controllers[key].abort();
    var ctrl = new AbortController();
    controllers[key] = ctrl;
    var num = typedNumber(q);
    fetchPhoton(q, ctrl.signal).then(function (features) {
      var rows = features.filter(usable).map(function (f) {
        var props = f.properties || {};
        return formatPick(props, f.geometry.coordinates, props.housenumber ? "" : num);
      });
      if (rows.length || !num || streetQuery(q).length < 4) return rows;
      return fetchPhoton(streetQuery(q), ctrl.signal).then(function (more) {
        return more.filter(usable).map(function (f) {
          return formatPick(f.properties || {}, f.geometry.coordinates, num);
        });
      });
    }).then(function (rows) {
      if (controllers[key] !== ctrl) return;
      var seen = {};
      var uniq = [];
      (rows || []).forEach(function (row) {
        if (!row.street || seen[row.full]) return;
        seen[row.full] = true;
        uniq.push(row);
      });
      if (String(input.value || "").trim() === q) showSuggest(input, uniq.slice(0, 6));
    }).catch(function () {});
  }

  function bindInput(input) {
    if (!input || input.dataset.addrBound) return;
    input.dataset.addrBound = "1";
    input.setAttribute("autocomplete", "off");
    input.addEventListener("input", function () {
      var key = input.id || input.dataset.leadAddr || "addr";
      if (applying) return;
      picks[key] = null;
      clearTimeout(timers[key]);
      timers[key] = setTimeout(function () { search(input); }, 300);
    });
    input.addEventListener("blur", function () {
      setTimeout(function () {
        if (!$("addrSuggest") || $("addrSuggest").contains(document.activeElement)) return;
        hideSuggest();
      }, 180);
    });
  }

  function useLocation(input) {
    if (!input || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(function (pos) {
      var lat = pos.coords.latitude;
      var lng = pos.coords.longitude;
      fetch("https://photon.komoot.io/reverse?lat=" + encodeURIComponent(lat) + "&lon=" + encodeURIComponent(lng) + "&limit=6&lang=en")
        .then(function (res) { return res.ok ? res.json() : { features: [] }; })
        .then(function (body) {
          var features = (body.features || []).filter(usable);
          var feature = features.filter(function (row) { return row.properties && row.properties.housenumber; })[0] || features[0];
          if (!feature) return;
          applyPick(input, formatPick(feature.properties || {}, feature.geometry.coordinates, ""));
        }).catch(function () {});
    }, function () {}, { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 });
  }

  function addLocate(input) {
    if (!input || input.dataset.locateBound) return;
    input.dataset.locateBound = "1";
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "addr-locate";
    btn.textContent = "Use my location";
    btn.addEventListener("click", function () { useLocation(input); });
    input.insertAdjacentElement("afterend", btn);
  }

  function bindAll() {
    ["custAddr", "intakeAddr", "leadAddr", "jobAddr", "editJobAddr"].forEach(function (id) {
      if (!$(id)) return;
      bindInput($(id));
      addLocate($(id));
    });
  }

  document.addEventListener("focusin", function (ev) {
    var input = ev.target;
    if (!input || !input.matches) return;
    if (input.matches("input[data-lead-addr]")) {
      bindInput(input);
    }
  });
  document.addEventListener("click", function (ev) {
    var row = ev.target.closest ? ev.target.closest("#addrSuggest .addr-row") : null;
    if (row && activeInput && $("addrSuggest") && $("addrSuggest")._rows) {
      applyPick(activeInput, $("addrSuggest")._rows[+row.dataset.addrI]);
      return;
    }
    var locate = ev.target.closest ? ev.target.closest("button[data-lead-locate]") : null;
    if (locate) {
      var input = document.querySelector('input[data-lead-addr="' + locate.dataset.leadLocate + '"]');
      useLocation(input);
    }
  });
  window.addEventListener("scroll", function () {
    if (activeInput && $("addrSuggest") && !$("addrSuggest").hidden) placeSuggest(activeInput);
  }, true);

  window.DeluxAddress = {
    pick: function (key) { return picks[key] || null; },
    bindLeadInputs: function () {
      document.querySelectorAll("input[data-lead-addr]").forEach(bindInput);
    }
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindAll);
  else bindAll();
})();
