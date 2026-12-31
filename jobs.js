(function () {
  "use strict";
  var D = window.Delux;
  if (!D) return;
  var $ = D.$;
  var SYNC_KEY = "delux-gutter-job-sync-v1";
  var monthCursor = new Date();
  monthCursor.setDate(1);
  var editTarget = null;
  var doneJobId = null;
  var flushing = false;

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function isoDate(d) {
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  function addDays(iso, n) {
    var p = iso.split("-");
    var d = new Date(+p[0], +p[1] - 1, +p[2] + n);
    return isoDate(d);
  }
  function phoneKey(p) {
    var d = String(p || "").replace(/\D/g, "");
    if (d.length === 11 && d.charAt(0) === "1") d = d.slice(1);
    return d;
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }
  function money(n) { return D.moneySmart(n || 0); }
  function settings() { return D.getSettings() || {}; }
  function apiBase() { return String(settings().aiUrl || "").trim().replace(/\/+$/, ""); }
  function apiCode() { return String(settings().aiCode || ""); }

  function nyParts(ms) {
    var fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
      hourCycle: "h23"
    });
    var map = {};
    fmt.formatToParts(new Date(ms)).forEach(function (p) { map[p.type] = p.value; });
    return map.year + "-" + map.month + "-" + map.day + "T" + map.hour + ":" + map.minute + ":" + map.second;
  }
  function nyIso(date, time) {
    var local = date + "T" + (time || "08:00") + ":00";
    var utc = Date.parse(local + "Z");
    for (var i = 0; i < 4; i++) {
      var shown = nyParts(utc);
      utc += Date.parse(local + "Z") - Date.parse(shown + "Z");
    }
    var offsetMin = Math.round((Date.parse(local + "Z") - utc) / 60000);
    var sign = offsetMin >= 0 ? "+" : "-";
    var abs = Math.abs(offsetMin);
    return local + sign + pad(Math.floor(abs / 60)) + ":" + pad(abs % 60);
  }
  function startMs(job) {
    return Date.parse(nyIso(job.schedule.date, job.schedule.time || "08:00"));
  }
  function durationMin(job) {
    var n = job.schedule && +job.schedule.duration;
    return n > 0 ? n : 480;
  }

  function jobFromEstimate(e) {
    if (!e || !e.schedule || !e.schedule.date) return null;
    if (e.status === "canceled") return null;
    var cust = e.cust || {};
    var st = e.state || {};
    return {
      id: e.id,
      source: "estimate",
      status: e.status === "completed" ? "completed" : "scheduled",
      name: cust.name || "",
      phone: cust.phone || "",
      addr: cust.addr || "",
      city: cust.city || "",
      lat: e.lat == null ? null : e.lat,
      lng: e.lng == null ? null : e.lng,
      lang: e.lang === "es" ? "es" : "en",
      schedule: e.schedule,
      size: st.size === 7 ? 7 : 6,
      feet: st.gutter || 0,
      total: e.grand || 0,
      deposit: e.deposit != null ? e.deposit : D.cents((e.grand || 0) * 0.10),
      estimate: e
    };
  }
  function allJobs() {
    return D.loadSaved().map(jobFromEstimate).filter(Boolean).sort(function (a, b) {
      return (a.schedule.date + a.schedule.time).localeCompare(b.schedule.date + b.schedule.time);
    });
  }
  function activeJobs() {
    return allJobs().filter(function (j) { return j.status === "scheduled"; });
  }
  function findEstimate(id) {
    var list = D.loadSaved();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function findByPhone(phone) {
    var key = phoneKey(phone);
    if (!key) return null;
    var list = D.loadSaved();
    for (var i = 0; i < list.length; i++) {
      if (phoneKey(list[i].cust && list[i].cust.phone) === key) return list[i];
    }
    return null;
  }

  function readForm(prefix) {
    prefix = prefix || "job";
    var dateEl = $(prefix === "job" ? "jobDate" : "editJobDate");
    var timeEl = $(prefix === "job" ? "jobTime" : "editJobTime");
    var durEl = $(prefix === "job" ? "jobDuration" : "editJobDuration");
    var crewEl = $(prefix === "job" ? "jobCrew" : "editJobCrew");
    return {
      date: dateEl.value,
      time: timeEl.value || "08:00",
      duration: +durEl.value || 480,
      notes: (crewEl.value || "").trim()
    };
  }
  function fillForm(schedule) {
    $("jobDate").value = schedule && schedule.date ? schedule.date : "";
    $("jobTime").value = schedule && schedule.time ? schedule.time : "08:00";
    $("jobDuration").value = String(schedule && schedule.duration ? schedule.duration : 480);
    $("jobCrew").value = schedule && schedule.notes ? schedule.notes : "";
    var ready = !!(schedule && schedule.date);
    $("scheduleActions").hidden = !ready;
    if (ready) refreshScheduleLinks();
  }
  function currentScheduleRecord() {
    var id = D.getLoadedId();
    return id ? findEstimate(id) : null;
  }

  function markLeadScheduled(phone) {
    var key = phoneKey(phone);
    if (!key) return;
    var leads = D.loadLeads();
    var changed = false;
    leads.forEach(function (lead) {
      if (phoneKey(lead.phone) === key && lead.status !== "scheduled") {
        lead.status = "scheduled";
        lead.updatedAt = Date.now();
        changed = true;
      }
    });
    if (changed) {
      D.persistLeads(leads);
      D.renderLeads();
    }
  }

  function saveScheduleToEstimate(entry, schedule) {
    var list = D.loadSaved();
    var found = false;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === entry.id) {
        list[i].schedule = schedule;
        list[i].status = list[i].status === "completed" ? "completed" : "scheduled";
        list[i].updatedAt = Date.now();
        entry = list[i];
        found = true;
        break;
      }
    }
    if (!found) {
      entry.schedule = schedule;
      entry.status = "scheduled";
      list.unshift(entry);
    }
    if (!D.persistSaved(list)) return null;
    markLeadScheduled(entry.cust && entry.cust.phone);
    queueUpsert(jobFromEstimate(entry));
    renderJobsUi();
    return entry;
  }

  function ensureCurrentEstimate() {
    var cust = D.getCust();
    if (!String(cust.name || "").trim() && !phoneKey(cust.phone)) {
      $("scheduleStatus").textContent = "Add a name or phone first, then save the schedule.";
      $("custName").focus();
      return null;
    }
    if (!D.getLoadedId()) D.saveEstimate(false);
    var id = D.getLoadedId();
    var entry = id ? findEstimate(id) : null;
    if (!entry) {
      D.saveEstimate(false);
      id = D.getLoadedId();
      entry = id ? findEstimate(id) : null;
    }
    return entry;
  }

  function saveCurrentSchedule() {
    var schedule = readForm("job");
    if (!schedule.date) {
      $("scheduleStatus").textContent = "Pick the job date first.";
      $("jobDate").focus();
      return;
    }
    var entry = ensureCurrentEstimate();
    if (!entry) return;
    if ($("jobAddr") && $("jobAddr").value.trim()) {
      var cust = D.getCust();
      var typed = $("jobAddr").value.trim();
      cust.addr = typed;
      if ($("custAddr")) $("custAddr").value = typed;
      if ($("custCity")) cust.city = $("custCity").value.trim();
      var jobPick = window.DeluxAddress && window.DeluxAddress.pick("jobAddr");
      var prevAddr = entry.cust && entry.cust.addr;
      if (jobPick && (typed === jobPick.street || typed === jobPick.full)) {
        cust.lat = jobPick.lat;
        cust.lng = jobPick.lng;
      } else if (typed !== prevAddr) {
        cust.lat = null;
        cust.lng = null;
      }
      var saved = D.loadSaved();
      for (var i = 0; i < saved.length; i++) {
        if (saved[i].id !== entry.id) continue;
        saved[i].cust = saved[i].cust || {};
        saved[i].cust.addr = cust.addr;
        saved[i].cust.city = cust.city || "";
        saved[i].lat = cust.lat == null ? null : cust.lat;
        saved[i].lng = cust.lng == null ? null : cust.lng;
        saved[i].updatedAt = Date.now();
        entry = saved[i];
        break;
      }
      D.persistSaved(saved);
    }
    entry = saveScheduleToEstimate(entry, schedule);
    if (!entry) {
      $("scheduleStatus").textContent = "Could not save the schedule on this phone.";
      return;
    }
    fillForm(entry.schedule);
    $("scheduleStatus").textContent = "Scheduled. It is on the Jobs calendar.";
    $("scheduleCard").classList.add("ready");
  }

  function dayLabel(iso, lang) {
    var p = iso.split("-");
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return d.toLocaleDateString(lang === "es" ? "es-US" : "en-US", { weekday: "long", month: "short", day: "numeric" });
  }
  function timeLabel(time, lang) {
    var parts = String(time || "08:00").split(":");
    var d = new Date(2026, 0, 1, +parts[0], +parts[1] || 0);
    return d.toLocaleTimeString(lang === "es" ? "es-US" : "en-US", { hour: "numeric", minute: "2-digit" }).replace(/\.$/, "");
  }
  function firstName(name) {
    return String(name || "").trim().split(/\s+/)[0] || "";
  }
  function jobTextRecord(job) {
    job = job || {};
    var total = Number(job.total) || 0;
    var deposit = Number(job.deposit) || 0;
    return {
      name: job.name || "",
      phone: job.phone || "",
      amount: total || "",
      deposit: deposit || "",
      balance: D.cents(total - deposit) || "",
      date: job.schedule && job.schedule.date,
      time: job.schedule && job.schedule.time,
      address: jobAddress(job),
      lang: job.lang === "es" ? "es" : "en",
      status: job.status || "scheduled",
      source: "job"
    };
  }
  function confirmText(job) {
    var es = job.lang === "es";
    var name = firstName(job.name);
    var when = dayLabel(job.schedule.date, job.lang);
    var at = timeLabel(job.schedule.time, job.lang);
    if (es) {
      return "Hola " + (name || "") + ", soy Fernando de Delux Seamless Gutters. Su instalación de canaletas está programada para el " + when + " a las " + at + ". Le escribimos antes de llegar. Puede pagar con tarjeta (sin cargo), Zelle o efectivo, lo que le sea más fácil. Preguntas: (407) 686-7931.";
    }
    return "Hi " + (name || "there") + ", this is Fernando with Delux Seamless Gutters. Your gutter installation is scheduled for " + when + " at " + at + ". We'll text before we arrive. You can pay by card (no card fees), Zelle, or cash, whatever's easiest. Questions: (407) 686-7931.";
  }
  function reminderText(job) {
    var es = job.lang === "es";
    var name = firstName(job.name);
    var when = dayLabel(job.schedule.date, job.lang);
    var at = timeLabel(job.schedule.time, job.lang);
    if (es) {
      return "Hola " + (name || "") + ", soy Fernando de Delux Seamless Gutters. Recordatorio: su instalación es mañana, " + when + " a las " + at + ". Le escribimos antes de llegar. Preguntas: (407) 686-7931.";
    }
    return "Hi " + (name || "there") + ", this is Fernando with Delux Seamless Gutters. Reminder: your gutter installation is tomorrow, " + when + " at " + at + ". We'll text before we arrive. Questions: (407) 686-7931.";
  }
  function balanceText(job) {
    var bal = D.cents((job.total || 0) - (job.deposit || 0));
    var name = firstName(job.name);
    if (job.lang === "es") {
      return "Hola " + (name || "") + ", gracias. El saldo restante de " + money(bal) + " se paga cuando termine el trabajo. Puede pagar con tarjeta (sin cargo), Zelle o efectivo, lo que le sea más fácil. Delux Seamless Gutters, (407) 686-7931.";
    }
    return "Hi " + (name || "there") + ", thank you. The remaining balance of " + money(bal) + " is due when the job is finished. You can pay by card (no card fees), Zelle, or cash, whatever's easiest. Delux Seamless Gutters, (407) 686-7931.";
  }

  function icsEscape(s) {
    return String(s || "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
  }
  function icsStamp(ms) {
    var d = new Date(ms);
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + "T" + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + "Z";
  }
  function localStamp(date, time) {
    return date.replace(/-/g, "") + "T" + String(time || "08:00").replace(":", "") + "00";
  }
  function endStamp(job) {
    var start = startMs(job);
    var end = new Date(start + durationMin(job) * 60000);
    var partsDate = nyParts(end.getTime());
    return partsDate.slice(0, 10).replace(/-/g, "") + "T" + partsDate.slice(11, 16).replace(":", "") + "00";
  }
  function eveningBeforeStamp(job) {
    var prev = addDays(job.schedule.date, -1);
    return prev.replace(/-/g, "") + "T180000";
  }
  function jobNotes(job) {
    var bits = [];
    if (job.phone) bits.push("Phone: " + D.formatPhone(job.phone, true));
    bits.push((job.size === 7 ? "7" : "6") + " inch gutter");
    if (job.feet) bits.push(job.feet + " ft");
    bits.push("Total: " + money(job.total));
    if (job.schedule.notes) bits.push(job.schedule.notes);
    return bits.join("\n");
  }
  function jobAddress(job) {
    return [job.addr, job.city].filter(Boolean).join(", ");
  }
  function buildIcs(job) {
    var title = "Gutter install – " + (job.name || "customer");
    var lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Delux Seamless Gutters//Jobs//EN",
      "CALSCALE:GREGORIAN",
      "BEGIN:VEVENT",
      "UID:" + job.id + "@delux-gutters",
      "DTSTAMP:" + icsStamp(Date.now()),
      "DTSTART;TZID=America/New_York:" + localStamp(job.schedule.date, job.schedule.time),
      "DTEND;TZID=America/New_York:" + endStamp(job),
      "SUMMARY:" + icsEscape(title),
      "LOCATION:" + icsEscape(jobAddress(job)),
      "DESCRIPTION:" + icsEscape(jobNotes(job)),
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "DESCRIPTION:" + icsEscape(title + " tomorrow"),
      "TRIGGER;TZID=America/New_York;VALUE=DATE-TIME:" + eveningBeforeStamp(job),
      "END:VALARM",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "DESCRIPTION:" + icsEscape(title),
      "TRIGGER:-PT1H",
      "END:VALARM",
      "END:VEVENT",
      "END:VCALENDAR"
    ];
    return lines.join("\r\n") + "\r\n";
  }
  function downloadIcs(job) {
    var blob = new Blob([buildIcs(job)], { type: "text/calendar" });
    var name = "gutter-install-" + (job.schedule.date || "job") + ".ics";
    if (D.downloadBlob) D.downloadBlob(blob, name);
    else {
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
    }
  }
  function googleUrl(job) {
    var start = localStamp(job.schedule.date, job.schedule.time);
    var end = endStamp(job);
    return "https://calendar.google.com/calendar/render?action=TEMPLATE" +
      "&text=" + encodeURIComponent("Gutter install – " + (job.name || "customer")) +
      "&dates=" + start + "/" + end +
      "&details=" + encodeURIComponent(jobNotes(job)) +
      "&location=" + encodeURIComponent(jobAddress(job));
  }
  function refreshScheduleLinks() {
    var entry = currentScheduleRecord();
    var job = entry ? jobFromEstimate(entry) : null;
    if (job) job.lang = D.getLang() === "es" ? "es" : "en";
    if (!job) {
      var schedule = readForm("job");
      if (!schedule.date) return;
      var cust = D.getCust();
      var c = D.calc();
      job = {
        id: D.getLoadedId() || "draft",
        name: cust.name, phone: cust.phone, addr: cust.addr, city: cust.city,
        lang: D.getLang(), schedule: schedule,
        size: D.getState().size === 7 ? 7 : 6, feet: D.getState().gutter || 0,
        total: c.grand, deposit: c.deposit
      };
    }
    $("jobGoogleBtn").href = googleUrl(job);
    var href = D.smsHref(job.phone, confirmText(job));
    $("jobConfirmBtn").href = href || "#";
  }

  function syncPayload(job) {
    return {
      id: job.id,
      customer: job.name || "",
      phone: job.phone || "",
      address: jobAddress(job),
      start: nyIso(job.schedule.date, job.schedule.time || "08:00"),
      durationMinutes: durationMin(job),
      gutterSize: job.size === 7 ? 7 : 6,
      feet: job.feet || 0,
      total: job.total || 0,
      notes: (job.schedule && job.schedule.notes) || "",
      status: job.status === "completed" ? "completed" : job.status === "canceled" ? "canceled" : "scheduled"
    };
  }
  function readQueue() {
    try {
      var raw = localStorage.getItem(SYNC_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }
  function writeQueue(list) {
    try { localStorage.setItem(SYNC_KEY, JSON.stringify(list)); } catch (e) {}
  }
  function queueUpsert(job) {
    if (!job) return;
    var list = readQueue().filter(function (item) { return item.id !== job.id; });
    list.push({ op: "upsert", id: job.id, body: syncPayload(job) });
    writeQueue(list);
    flushQueue();
  }
  function queueDelete(id) {
    var list = readQueue().filter(function (item) { return item.id !== id; });
    list.push({ op: "delete", id: id, body: { id: id } });
    writeQueue(list);
    flushQueue();
  }
  function flushQueue() {
    if (flushing) return;
    var base = apiBase();
    var code = apiCode();
    if (!base || !code) return;
    var list = readQueue();
    if (!list.length) return;
    flushing = true;
    var item = list[0];
    var url = base + (item.op === "delete" ? "/api/jobs/delete" : "/api/jobs/upsert");
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-delux-code": code },
      body: JSON.stringify(item.body)
    }).then(function (res) {
      flushing = false;
      if (!res.ok) return;
      writeQueue(readQueue().filter(function (row, idx) { return !(idx === 0 && row.id === item.id && row.op === item.op); }));
      flushQueue();
    }).catch(function () { flushing = false; });
  }

  function renderBanner() {
    var today = D.todayIso();
    var tomorrow = addDays(today, 1);
    var jobs = activeJobs().filter(function (j) { return j.schedule.date === today || j.schedule.date === tomorrow; });
    var badge = String(activeJobs().length);
    if ($("jobsBadge")) $("jobsBadge").textContent = badge;
    if (!$("jobStrip")) return;
    if (!jobs.length) { $("jobStrip").hidden = true; return; }
    $("jobStrip").hidden = false;
    $("jobStrip").childNodes[0].textContent = "Today and tomorrow · " + jobs.length + " ";
    $("jobStripSub").textContent = jobs.map(function (j) {
      var when = j.schedule.date === today ? "Today" : "Tomorrow";
      return when + " " + timeLabel(j.schedule.time, "en") + " · " + (j.name || "Customer");
    }).join(" · ");
  }

  function renderCalendar() {
    var y = monthCursor.getFullYear();
    var m = monthCursor.getMonth();
    $("jobMonthLabel").textContent = monthCursor.toLocaleDateString("en-US", { month: "long", year: "numeric" });
    var first = new Date(y, m, 1).getDay();
    var days = new Date(y, m + 1, 0).getDate();
    var marks = {};
    activeJobs().forEach(function (j) { marks[j.schedule.date] = (marks[j.schedule.date] || 0) + 1; });
    var html = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(function (d) {
      return '<div class="job-dow">' + d + "</div>";
    }).join("");
    for (var i = 0; i < first; i++) html += '<div class="job-day empty"></div>';
    var today = D.todayIso();
    for (var day = 1; day <= days; day++) {
      var iso = y + "-" + pad(m + 1) + "-" + pad(day);
      html += '<button type="button" class="job-day' + (iso === today ? " today" : "") + '" data-job-day="' + iso + '">' +
        day + (marks[iso] ? '<i class="job-dot" aria-hidden="true"></i>' : "") + "</button>";
    }
    $("jobCal").innerHTML = html;
  }

  function jobCard(job) {
    var tel = D.telHref(job.phone);
    var addr = jobAddress(job);
    var dest = (job.lat != null && job.lng != null) ? (job.lat + "," + job.lng) : addr;
    var mapsApple = dest ? "https://maps.apple.com/?daddr=" + encodeURIComponent(dest) : "";
    var mapsGoogle = dest ? "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(dest) : "";
    var remind = D.smsHref(job.phone, reminderText(job));
    return '<article class="lead-card job-card" data-job-open="' + esc(job.id) + '">' +
      '<div class="saved-top"><div class="saved-name">' + esc(job.name || "No name") + "</div>" +
        '<div class="saved-price">' + money(job.total) + "</div></div>" +
      '<div class="saved-meta"><b>' + esc(dayLabel(job.schedule.date, "en")) + " · " + esc(timeLabel(job.schedule.time, "en")) + "</b><br>" +
        esc([job.phone ? D.formatPhone(job.phone, true) : "", addr].filter(Boolean).join(" · ")) + "</div>" +
      '<div class="saved-actions">' +
        (tel ? '<button type="button" class="act-call" data-job-call="' + esc(job.id) + '">Call</button><button type="button" class="act-text" data-job-text="' + esc(job.id) + '">Text</button>' : '<span class="act-call act-off">Call</span><span class="act-text act-off">Text</span>') +
        (mapsApple ? '<a class="act-load" href="' + mapsApple + '">Directions</a>' : "") +
        '<button type="button" class="act-copy" data-job-act="open" data-id="' + esc(job.id) + '">Open</button>' +
        '<button type="button" class="overflow-btn" data-job-more="' + esc(job.id) + '" aria-expanded="false">More</button>' +
      "</div>" +
      '<div class="overflow-menu" id="jobMore-' + esc(job.id) + '" hidden>' +
        (mapsGoogle ? '<a href="' + mapsGoogle + '">Google Maps</a>' : "") +
        '<button type="button" data-job-act="reschedule" data-id="' + esc(job.id) + '">Reschedule</button>' +
        '<button type="button" data-job-act="complete" data-id="' + esc(job.id) + '">Completed</button>' +
        (remind ? '<button type="button" class="job-remind" data-job-remind="' + esc(job.id) + '">Reminder text</button>' : "") +
      "</div></article>";
  }

  function renderUpcoming(dayFilter) {
    var today = D.todayIso();
    var weekEnd = addDays(today, 6);
    var jobs = activeJobs().filter(function (j) {
      if (dayFilter) return j.schedule.date === dayFilter;
      return j.schedule.date >= today && j.schedule.date <= weekEnd;
    });
    if (!jobs.length) {
      $("jobUpcoming").innerHTML = '<div class="saved-empty">' + (dayFilter ? "No jobs on this day." : "No jobs today or this week.") + "</div>";
      return;
    }
    $("jobUpcoming").innerHTML = jobs.map(jobCard).join("");
  }

  function renderJobsUi() {
    renderBanner();
    if ($("jobsPanel") && !$("jobsPanel").hidden) {
      renderCalendar();
      renderUpcoming();
    }
  }

  function openJobs() {
    $("jobsPanel").hidden = false;
    renderCalendar();
    renderUpcoming();
    flushQueue();
    pullRemoteJobs();
  }

  function pullRemoteJobs() {
    var base = apiBase();
    var code = apiCode();
    if (!base || !code) return;
    fetch(base + "/api/jobs", { headers: { "x-delux-code": code } }).then(function (res) {
      if (!res.ok) return null;
      return res.json();
    }).then(function (body) {
      if (!body || !Array.isArray(body.jobs)) return;
      var list = D.loadSaved();
      var changed = false;
      body.jobs.forEach(function (remote) {
        if (!remote || !remote.id) return;
        var local = null;
        for (var i = 0; i < list.length; i++) if (list[i].id === remote.id) local = list[i];
        if (local) return;
        var start = String(remote.start || "");
        var date = start.slice(0, 10);
        var time = start.slice(11, 16) || "08:00";
        if (!date) return;
        list.unshift({
          id: remote.id,
          savedAt: Date.now(),
          updatedAt: Date.now(),
          status: remote.status === "completed" ? "completed" : remote.status === "canceled" ? "canceled" : "scheduled",
          lang: "en",
          cust: { name: remote.customer || "", phone: remote.phone || "", addr: remote.address || "", city: "", color: "White", date: date },
          state: { size: remote.gutterSize === 7 ? 7 : 6, gutter: remote.feet || 0 },
          grand: remote.total || 0,
          schedule: { date: date, time: time, duration: remote.durationMinutes || 480, notes: remote.notes || "" }
        });
        changed = true;
      });
      if (changed) {
        D.persistSaved(list);
        renderJobsUi();
        renderCalendar();
        renderUpcoming();
      }
    }).catch(function () {});
  }

  function openEditor(job) {
    editTarget = job;
    $("jobEditCard").hidden = false;
    $("jobEditTitle").textContent = "Reschedule " + (job.name || "job");
    $("editJobDate").value = job.schedule.date || "";
    $("editJobTime").value = job.schedule.time || "08:00";
    $("editJobDuration").value = String(job.schedule.duration || 480);
    $("editJobCrew").value = job.schedule.notes || "";
    if ($("editJobAddr")) $("editJobAddr").value = job.addr || "";
    if ($("editJobCity")) $("editJobCity").value = job.city || "";
    $("jobEditCard").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function shareCalendar() {
    var status = $("shareCalStatus");
    var base = apiBase();
    var code = apiCode();
    $("shareCalLinks").hidden = true;
    if (!base || !code) {
      status.textContent = "Sharing not set up";
      return;
    }
    status.textContent = "Getting the share links…";
    fetch(base + "/api/calendar/share", { headers: { "x-delux-code": code } }).then(function (res) {
      if (!res.ok) throw new Error("share");
      return res.json();
    }).then(function (body) {
      if (!body || !body.icsUrl || !body.viewUrl) throw new Error("share");
      var webcal = String(body.icsUrl).replace(/^https:/, "webcal:").replace(/^http:/, "webcal:");
      var msg = "Delux job calendar\nView: " + body.viewUrl + "\nSubscribe on iPhone/Google Calendar: " + webcal;
      $("shareCalLinks").hidden = false;
      $("shareCalLinks").innerHTML = '<p><a href="' + esc(body.viewUrl) + '">View calendar</a></p><p><a href="' + esc(webcal) + '">Subscribe on iPhone/Google Calendar</a></p>';
      if (navigator.share) {
        return navigator.share({ title: "Delux job calendar", text: msg }).then(function () {
          status.textContent = "Share sheet opened.";
        });
      }
      status.textContent = "Share links are ready.";
    }).catch(function () {
      status.textContent = "Sharing not set up";
    });
  }

  $("saveScheduleBtn").addEventListener("click", saveCurrentSchedule);
  $("jobIcsBtn").addEventListener("click", function () {
    var entry = currentScheduleRecord();
    var job = entry && jobFromEstimate(entry);
    if (!job) { $("scheduleStatus").textContent = "Save the schedule first."; return; }
    downloadIcs(job);
    $("scheduleStatus").textContent = "Calendar file ready. Open it to add the job.";
  });
  $("jobConfirmBtn").addEventListener("click", function (ev) {
    ev.preventDefault();
    refreshScheduleLinks();
    var entry = currentScheduleRecord();
    var job = entry ? jobFromEstimate(entry) : null;
    if (!job || !D.smsHref(job.phone, confirmText(job))) {
      $("scheduleStatus").textContent = "Add the customer's 10-digit phone first.";
      return;
    }
    if (window.DeluxQuo) {
      window.DeluxQuo.openText({ phone: job.phone, kind: "Schedule confirmation", template: "confirm", record: jobTextRecord(job) });
      return;
    }
    window.location.href = D.smsHref(job.phone, confirmText(job));
  });
  $("jobsBtn").addEventListener("click", openJobs);
  $("jobStrip").addEventListener("click", openJobs);
  $("jobPrevMonth").addEventListener("click", function () {
    monthCursor.setMonth(monthCursor.getMonth() - 1);
    renderCalendar();
  });
  $("jobNextMonth").addEventListener("click", function () {
    monthCursor.setMonth(monthCursor.getMonth() + 1);
    renderCalendar();
  });
  $("jobCal").addEventListener("click", function (ev) {
    var btn = ev.target.closest ? ev.target.closest("[data-job-day]") : null;
    if (!btn) return;
    renderUpcoming(btn.dataset.jobDay);
  });
  $("shareCalBtn").addEventListener("click", shareCalendar);
  $("editJobCancelBtn").addEventListener("click", function () { $("jobEditCard").hidden = true; editTarget = null; });
  $("editJobSaveBtn").addEventListener("click", function () {
    if (!editTarget) return;
    var schedule = readForm("edit");
    if (!schedule.date) return;
    var entry = findEstimate(editTarget.id);
    if (!entry) return;
    saveScheduleToEstimate(entry, schedule);
    if ($("editJobAddr")) {
      entry.cust = entry.cust || {};
      entry.cust.addr = $("editJobAddr").value.trim();
      entry.cust.city = $("editJobCity") ? $("editJobCity").value.trim() : (entry.cust.city || "");
      var editPick = window.DeluxAddress && window.DeluxAddress.pick("editJobAddr");
      entry.lat = editPick ? editPick.lat : null;
      entry.lng = editPick ? editPick.lng : null;
      var saved = D.loadSaved();
      saved.forEach(function (row, i) { if (row.id === entry.id) saved[i] = entry; });
      D.persistSaved(saved);
    }
    $("jobEditCard").hidden = true;
    editTarget = null;
    renderCalendar();
    renderUpcoming();
  });
  $("jobUpcoming").addEventListener("click", function (ev) {
    var moreJob = ev.target.closest ? ev.target.closest("[data-job-more]") : null;
    var jobCall = ev.target.closest ? ev.target.closest("[data-job-call]") : null;
    if (jobCall) {
      var callJob = jobFromEstimate(findEstimate(jobCall.dataset.jobCall));
      if (callJob && window.DeluxQuo) window.DeluxQuo.openCall(callJob.phone);
      return;
    }
    var jobText = ev.target.closest ? ev.target.closest("[data-job-text]") : null;
    if (jobText) {
      var textJob = jobFromEstimate(findEstimate(jobText.dataset.jobText));
      if (textJob && window.DeluxQuo) window.DeluxQuo.openText({ phone: textJob.phone, kind: "Job text", record: jobTextRecord(textJob) });
      return;
    }
    var jobRemind = ev.target.closest ? ev.target.closest("[data-job-remind]") : null;
    if (jobRemind) {
      var remindJob = jobFromEstimate(findEstimate(jobRemind.dataset.jobRemind));
      if (remindJob && window.DeluxQuo) {
        window.DeluxQuo.openText({ phone: remindJob.phone, kind: "Day-before reminder", template: "reminder", record: jobTextRecord(remindJob) });
      }
      return;
    }
    if (moreJob) {
      var jobMenu = document.getElementById("jobMore-" + moreJob.dataset.jobMore);
      if (jobMenu) {
        jobMenu.hidden = !jobMenu.hidden;
        moreJob.setAttribute("aria-expanded", String(!jobMenu.hidden));
      }
      return;
    }
    if (ev.target.closest && ev.target.closest("a")) return;
    var btn = ev.target.closest ? ev.target.closest("[data-job-act]") : null;
    if (!btn) return;
    var entry = findEstimate(btn.dataset.id);
    var job = entry ? jobFromEstimate(entry) : null;
    if (!job) return;
    if (btn.dataset.jobAct === "open") {
      $("jobsPanel").hidden = true;
      D.loadEstimate(entry);
      return;
    }
    if (btn.dataset.jobAct === "reschedule") { openEditor(job); return; }
    if (btn.dataset.jobAct === "complete") {
      var list = D.loadSaved();
      list.forEach(function (e) {
        if (e.id === job.id) {
          e.status = "completed";
          e.jobDoneAt = Date.now();
          e.updatedAt = Date.now();
        }
      });
      D.persistSaved(list);
      var done = jobFromEstimate(findEstimate(job.id));
      if (done) {
        done.status = "completed";
        queueUpsert(done);
      }
      renderJobsUi();
      renderCalendar();
      renderUpcoming();
      doneJobId = job.id;
      var href = D.smsHref(job.phone, balanceText(job));
      $("jobDoneYes").href = href || "#";
      $("jobDoneModal").hidden = false;
    }
  });
  $("jobDoneNo").addEventListener("click", function () { $("jobDoneModal").hidden = true; });
  $("jobDoneYes").addEventListener("click", function (ev) {
    ev.preventDefault();
    $("jobDoneModal").hidden = true;
    var job = doneJobId ? jobFromEstimate(findEstimate(doneJobId)) : null;
    if (job && window.DeluxQuo) {
      window.DeluxQuo.openText({ phone: job.phone, kind: "Balance text", template: "balance", record: jobTextRecord(job) });
    }
  });

  window.deluxScheduleLead = function (lead) {
    if (!lead) return;
    $("leadsPanel").hidden = true;
    var existing = findByPhone(lead.phone);
    if (existing) {
      D.loadEstimate(existing);
    } else {
      D.loadEstimate({
        id: D.uid(),
        savedAt: Date.now(),
        status: "open",
        lang: "en",
        cust: { name: lead.name || "", phone: lead.phone || "", addr: lead.addr || "", city: lead.city || "", color: "White", date: D.todayIso() },
        state: {},
        grand: 0
      });
    }
    $("scheduleCard").scrollIntoView({ behavior: "smooth", block: "start" });
  };

  var prevLoad = window.deluxAfterLoad;
  window.deluxAfterLoad = function (e) {
    if (prevLoad) prevLoad(e);
    fillForm(e && e.schedule);
    $("scheduleCard").classList.toggle("ready", !!(e && ((e.schedule && e.schedule.date) || e.status === "sold" || e.soldAt)));
  };
  var prevBlank = window.deluxAfterBlank;
  window.deluxAfterBlank = function () {
    if (prevBlank) prevBlank();
    fillForm(null);
    $("scheduleCard").classList.remove("ready");
    $("scheduleStatus").textContent = "";
  };
  var prevSave = window.deluxAfterSave;
  window.deluxAfterSave = function (id) {
    if (prevSave) prevSave(id);
    var entry = findEstimate(id);
    if (entry && entry.schedule && entry.schedule.date) fillForm(entry.schedule);
  };

  var signBtn = $("signApproveBtn");
  if (signBtn) signBtn.addEventListener("click", function () {
    setTimeout(function () {
      if (D.getSign()) {
        $("scheduleCard").classList.add("ready");
        $("scheduleHint").textContent = "Sold. Set the install day and time. It goes on the Jobs calendar, not on the customer estimate.";
      }
    }, 0);
  });

  document.querySelectorAll("#langToggle button").forEach(function (b) {
    b.addEventListener("click", function () { refreshScheduleLinks(); });
  });

  window.addEventListener("online", flushQueue);
  fillForm(currentScheduleRecord() && currentScheduleRecord().schedule);
  if ($("jobAddr") && !$("jobAddr").value) $("jobAddr").value = (D.getCust() && D.getCust().addr) || "";
  renderBanner();
  flushQueue();
})();
