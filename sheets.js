(function () {
  "use strict";
  var stack = [];
  var ignorePop = false;
  var swipe = null;

  function blurFields() {
    var active = document.activeElement;
    if (active && active.blur) active.blur();
  }
  function previewOpen() {
    var editor = document.getElementById("markupEditor");
    var customer = document.getElementById("customerView");
    var progress = document.getElementById("aiProgress");
    return (editor && !editor.hidden) || (customer && !customer.hidden) || (progress && !progress.hidden);
  }
  function closeNode(el, cancelled) {
    if (!el) return;
    blurFields();
    if (el.id === "quoSheet" && window.DeluxQuo && window.DeluxQuo.closeText) {
      window.DeluxQuo.closeText(cancelled !== false);
      return;
    }
    if (el.id === "houseSheet") {
      el.hidden = true;
      return;
    }
    el.hidden = true;
    document.body.style.overflow = "";
  }
  function topOverlay() {
    var nodes = [];
    document.querySelectorAll(".modal-back, .panel, #houseSheet").forEach(function (el) {
      if (!el.hidden) nodes.push(el);
    });
    nodes.sort(function (a, b) {
      return (parseInt(getComputedStyle(a).zIndex, 10) || 0) - (parseInt(getComputedStyle(b).zIndex, 10) || 0);
    });
    return nodes.length ? nodes[nodes.length - 1] : null;
  }
  function remember(el) {
    if (!el || stack.some(function (row) { return row.id === el.id; })) return;
    stack.push({ id: el.id });
    try { history.pushState({ deluxSheet: el.id }, ""); } catch (e) {}
  }
  function forget(id, fromPop) {
    var i = stack.length - 1;
    while (i >= 0 && stack[i].id !== id) i--;
    if (i < 0) return;
    stack.splice(i, 1);
    if (!fromPop) {
      ignorePop = true;
      try { history.back(); } catch (e) { ignorePop = false; }
    }
  }
  function watch(el) {
    if (!el || el.dataset.sheetWatch) return;
    el.dataset.sheetWatch = "1";
    var wasHidden = el.hidden;
    new MutationObserver(function () {
      if (wasHidden && !el.hidden) remember(el);
      if (!wasHidden && el.hidden) forget(el.id, false);
      wasHidden = el.hidden;
    }).observe(el, { attributes: true, attributeFilter: ["hidden"] });
    if (!el.hidden) remember(el);
  }
  function bindBackdrop(el) {
    if (!el || el.dataset.sheetBack) return;
    el.dataset.sheetBack = "1";
    el.addEventListener("click", function (ev) {
      if (ev.target === el) closeNode(el, true);
    });
  }
  function bindSwipe(card, overlay) {
    if (!card || card.dataset.sheetSwipe) return;
    card.dataset.sheetSwipe = "1";
    card.addEventListener("pointerdown", function (ev) {
      var box = card.getBoundingClientRect();
      swipe = { id: overlay.id, y: ev.clientY, top: ev.clientY - box.top < 78 };
    });
    card.addEventListener("pointerup", function (ev) {
      if (!swipe || swipe.id !== overlay.id || !swipe.top) { swipe = null; return; }
      var dy = ev.clientY - swipe.y;
      swipe = null;
      if (dy > 70) closeNode(overlay, true);
    });
  }

  document.querySelectorAll(".modal-back, .panel, #houseSheet").forEach(function (el) {
    watch(el);
    if (el.classList.contains("modal-back") || el.id === "houseSheet") {
      bindBackdrop(el);
      var card = el.querySelector(".modal, .house-sheet-card") || el;
      bindSwipe(card, el);
    }
  });

  document.addEventListener("click", function (ev) {
    if (ev.target.closest && ev.target.closest("[data-hide-sign]")) {
      document.body.classList.remove("show-sign");
    }
    var openMenus = document.querySelectorAll(".overflow-menu:not([hidden])");
    if (!openMenus.length) return;
    if (ev.target.closest && (ev.target.closest(".overflow-menu") || ev.target.closest(".overflow-btn") || ev.target.closest("#sheetMoreBtn") || ev.target.closest("#scheduleMoreBtn"))) return;
    openMenus.forEach(function (menu) {
      menu.hidden = true;
      var btn = document.querySelector('[aria-controls="' + menu.id + '"]');
      if (btn) btn.setAttribute("aria-expanded", "false");
    });
  });

  window.addEventListener("popstate", function () {
    if (ignorePop) { ignorePop = false; return; }
    if (previewOpen()) return;
    var top = stack.pop();
    if (!top) return;
    var el = document.getElementById(top.id);
    closeNode(el, true);
  });

  window.addEventListener("pageshow", function () {
    var sheet = document.getElementById("quoSheet");
    if (sheet && sheet.dataset.leftForMessages === "1") {
      sheet.dataset.leftForMessages = "";
      closeNode(sheet, false);
    }
  });

  window.DeluxSheets = {
    closeTop: function () {
      var el = topOverlay();
      if (el) closeNode(el, true);
    },
    blurFields: blurFields
  };
})();
