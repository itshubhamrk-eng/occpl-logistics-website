/* OCCPL Logistics website: menu, tracking (OCCPL courier platform public API), scan to track, calculators. */
(function () {
  'use strict';
  var cfg = window.OCCPL_CONFIG || {};
  var API = (cfg.apiBase || '/api/v1').replace(/\/$/, '');
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function clean(v) { return String(v || '').trim().toUpperCase().replace(/\s+/g, ''); }
  // Several numbers may be typed at once, separated by commas (or semicolons / new lines).
  var MAX_TRACK = 25;
  function numbers(v) {
    var seen = {};
    return String(v || '').split(/[,;\n]+/).map(clean).filter(function (n) { return n && !seen[n] && (seen[n] = true); });
  }

  // ---- menu
  var hd = $('#hd'), menu = $('.menu');
  if (menu) menu.addEventListener('click', function () {
    var open = hd.classList.toggle('open');
    menu.setAttribute('aria-expanded', String(open));
    menu.textContent = open ? '✕' : '☰';
  });

  // ---- years in business, counted from the year the company started
  $$('[data-since]').forEach(function (e) { var y = new Date().getFullYear() - +e.getAttribute('data-since'); if (y > 0) e.textContent = y + '+'; });

  // ---- WhatsApp: phones open the app from the wa.me link; computers go straight to WhatsApp Web
  var onPhone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  $$('a[href^="https://wa.me/"]').forEach(function (a) {
    if (onPhone) { a.removeAttribute('target'); return; }
    a.href = a.href.replace(/^https:\/\/wa\.me\/(\d+)\?/, 'https://web.whatsapp.com/send?phone=$1&');
  });

  // ---- any "track" form: go to the Track page with the number
  $$('form[data-track-form]').forEach(function (f) {
    f.querySelector('input').addEventListener('input', function () { this.setCustomValidity(''); });
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var input = f.querySelector('input'), list = numbers(input.value), n = list.join(',');
      if (!n) { input.focus(); return; }
      if (list.length > MAX_TRACK) { input.setCustomValidity('Track up to ' + MAX_TRACK + ' numbers at a time. You entered ' + list.length + '.'); input.reportValidity(); return; }
      if ($('#track-app') && f.hasAttribute('data-inline')) { history.replaceState(null, '', '?awb=' + encodeURIComponent(n)); show(list); }
      else location.href = '/track/?awb=' + encodeURIComponent(n);
    });
  });

  // ---- scan to track: the camera reads a barcode / QR and tracks its number
  var scan = $('#scan'), video = $('#scan-video'), msg = $('#scan-msg'), stream = null, stop = false;
  function detectorFactory() {
    if ('BarcodeDetector' in window) return Promise.resolve(window.BarcodeDetector);
    // Browsers without a built-in reader (e.g. iPhone Safari): a reader based on ZXing, loaded only when needed.
    return import('https://cdn.jsdelivr.net/npm/barcode-detector@2.3.1/pure/+esm').then(function (m) { return m.BarcodeDetector; });
  }
  function numberFrom(raw) {
    var v = String(raw || '').trim();
    try { var u = new URL(v); var p = u.searchParams.get('awb') || u.searchParams.get('number') || u.searchParams.get('q'); if (p) return clean(p); var seg = u.pathname.split('/').filter(Boolean).pop(); if (seg) return clean(seg); } catch (e) { /* not a link */ }
    return clean(v);
  }
  function closeScan() {
    stop = true;
    if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
    stream = null;
    if (scan) scan.classList.remove('open');
  }
  function openScan() {
    if (!scan) return;
    stop = false;
    scan.classList.add('open');
    msg.textContent = 'Starting the camera…';
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg.textContent = 'This browser cannot use the camera. Type the number instead.'; return; }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }).then(function (s) {
      stream = s; video.srcObject = s; return video.play();
    }).then(detectorFactory).then(function (Detector) {
      var det = new Detector({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'codabar', 'itf', 'data_matrix', 'pdf417'] });
      msg.textContent = 'Point the camera at the barcode or QR on your receipt or shipment label.';
      (function loop() {
        if (stop) return;
        det.detect(video).then(function (codes) {
          var hit = codes && codes[0] && numberFrom(codes[0].rawValue);
          if (hit) {
            msg.textContent = '✓ Read ' + hit + ' · opening…';
            closeScan();
            if ($('#track-app')) { history.replaceState(null, '', '?awb=' + encodeURIComponent(hit)); $$('form[data-track-form] input').forEach(function (i) { i.value = hit; }); track(hit); }
            else location.href = '/track/?awb=' + encodeURIComponent(hit);
          } else setTimeout(loop, 250);
        }).catch(function () { setTimeout(loop, 400); });
      })();
    }).catch(function (e) {
      msg.textContent = e && e.name === 'NotAllowedError'
        ? 'Camera permission was refused. Allow the camera for this site, or type the number.'
        : 'Scanning on this device is under development. Type the number instead.';
    });
  }
  $$('[data-scan]').forEach(function (b) { b.addEventListener('click', openScan); });
  $$('[data-scan-close]').forEach(function (b) { b.addEventListener('click', closeScan); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && scan && scan.classList.contains('open')) closeScan(); });

  // ---- tracking page
  var STEPS = [
    ['BOOKED', 'Booked', 'Shipment booked at the branch'],
    ['READY_FOR_MANIFEST', 'Ready for dispatch', 'Packed and added to the load sheet'],
    ['MANIFEST_CREATED', 'Manifested', 'Assigned to a vehicle'],
    ['DISPATCHED', 'In transit', 'On the way to the delivery branch'],
    ['IN_SCAN', 'Reached delivery branch', 'Received at the destination branch'],
    ['OUT_FOR_DELIVERY', 'Out for delivery', 'With our delivery partner today'],
    ['DELIVERED', 'Delivered', 'Handed over to the receiver']
  ];
  var LABEL = {}; STEPS.forEach(function (s) { LABEL[s[0]] = s[1]; });
  LABEL.RETURNED = 'Returned to sender'; LABEL.CANCELLED = 'Cancelled';
  var BADGE = { DELIVERED: 'p-green', RETURNED: 'p-amber', CANCELLED: 'p-red' };
  function fmtDate(d) { if (!d) return '—'; var x = new Date(d + (String(d).length === 10 ? 'T00:00:00' : '')); return isNaN(x) ? d : x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function fmtTime(t) { if (!t) return ''; var x = new Date(t); return isNaN(x) ? '' : x.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); }
  var TIMEOUT_MS = 15000, OLD_TIMEOUT_MS = 30000; // cover the whole request, including reading the body
  function api(path, opts) { return request(API + path, opts, TIMEOUT_MS); }
  function request(url, opts, ms) {
    var ctl = new AbortController(), timer = setTimeout(function () { ctl.abort(); }, ms);
    function done() { clearTimeout(timer); }
    var p = fetch(url, Object.assign({ headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, signal: ctl.signal }, opts || {}))
      .then(function (r) {
        return r.json().catch(function (e) { if (ctl.signal.aborted) throw e; return {}; })
          .then(function (j) { return { ok: r.ok, status: r.status, body: j }; });
      });
    p.then(done, done);
    return p;
  }
  function slow(e) { return !!e && e.name === 'AbortError'; }
  // Anything that is not working right now is shown as under development, with a way to reach us.
  var DEV_MSG = 'This feature is under development. Please call 93703 21219 or WhatsApp 97639 21219.';
  function devNote(what) {
    return '<div class="dev" role="status"><span class="pill p-amber">Under development</span><p>' + esc(what ? what + ' is under development.' : 'This feature is under development.') +
      ' Please call or WhatsApp us.</p><p class="dev-btns"><a class="btn btn--red" href="tel:+919370321219">Call 93703 21219</a>' +
      '<a class="btn btn--soft" href="https://wa.me/919763921219?text=Hello%20OCCPL%20Logistics%2C%20I%20need%20help%20with%20a%20shipment." rel="noopener">WhatsApp 97639 21219</a></p></div>';
  }
  // A message from the service about what was typed (4xx) is kept; anything else means the service is not working.
  function userMsg(r) { return r && r.status >= 400 && r.status < 500 && r.status !== 404 && r.status !== 429 && r.body && r.body.message; }
  var app = $('#track-app'), current = null;
  function track(n) {
    if (!app) return;
    current = n;
    app.innerHTML = '<div class="skel" aria-label="Loading"></div>';
    api('/track/' + encodeURIComponent(n)).then(function (r) {
      if (current !== n) return;
      if (r.status === 404) return trackOld(n);
      if (!r.ok) {
        app.innerHTML = r.status === 429 ? '<div class="err" role="alert">Too many searches. Please wait a minute and try again.</div>' : userMsg(r) ? '<div class="err" role="alert">' + esc(userMsg(r)) + '</div>' : devNote('Tracking');
        return;
      }
      render(r.body.data || r.body);
    }).catch(function (e) {
      if (current !== n) return;
      app.innerHTML = devNote('Tracking') + '<p><button class="btn btn--line" type="button" id="retry">Try again</button></p>';
      $('#retry').addEventListener('click', function () { track(n); });
    });
  }
  // Shipments booked in the old system (what the old website tracked): asked only when the courier platform has no such number.
  function trackOld(n) {
    var none = '<div class="err" role="alert">' + esc('No shipment found for ' + n + '. Check the AWB / docket number on your receipt.') + '</div>';
    if (!/^[A-Z0-9_-]{4,30}$/.test(n)) { app.innerHTML = none; return; }
    return request('/api/old-track/' + n, {}, OLD_TIMEOUT_MS).then(function (r) {
      if (current !== n) return;
      if (r.status === 404) { app.innerHTML = none; return; }
      if (!r.ok || !r.body || (!r.body.internal_status && !r.body.shipway_status)) {
        app.innerHTML = r.status === 429 ? '<div class="err" role="alert">Too many searches. Please wait a minute and try again.</div>' : devNote('Tracking');
        return;
      }
      renderOld(r.body, n);
    });
  }
  function renderOld(d, n) {
    var o = d.internal_status, s = d.shipway_status, photo = '', carrier = '<p class="hint">No shipment data available.</p>';
    function rows(list) { return '<div class="kv">' + list.map(function (x) { return '<div><small>' + x[0] + '</small><span>' + (x[1] ? esc(x[1]) : 'N/A') + '</span></div>'; }).join('') + '</div>'; }
    var order = o ? rows([['Awb No', o.awb_no], ['Consignor', o.consignor], ['Consignee', o.consignee], ['Consignee Address', o.consignee_address],
      ['Consignee City', o.consignee_city], ['Consignee Contact', o.consignee_contact], ['Forwarding Associate', o.forwarding_associate],
      ['Forwarding No', o.forwarding_no], ['Action', o.action], ['Booking Date', o.booking_date], ['Status Date', o.status_date],
      ['Proof', o.proof], ['Remarks', o.remarks]]) : '<p class="hint">No data available.</p>';
    if (o && /^[A-Za-z0-9+/=\s]+$/.test(o.photo_base64 || '')) photo = '<h3 style="font-size:16px;margin-top:16px">Proof of delivery</h3><img src="data:image/jpeg;base64,' + o.photo_base64.replace(/\s+/g, '') + '" alt="Proof of delivery" style="margin-top:10px;border-radius:12px">';
    if (s && !s.error) {
      var x = s.extra_fields || {}, list = [['AWB No', s.awbno], ['Order ID', s.order_id], ['Carrier', s.carrier], ['Pickup Date', s.pickup_date], ['Current Status', s.current_status]];
      if (s.extra_fields) list.push(['Recipient', x.reciever], ['Last Center Name', x.lastCenterName], ['Last Center Phone', x.lastCenterph], ['Expected Delivery Date', x.expected_delivery_date]);
      carrier = rows(list) + (/^https?:\/\//i.test(s.tracking_url || '') ? '<p style="margin:14px 0 0"><a class="btn btn--soft" href="' + esc(s.tracking_url) + '" target="_blank" rel="noopener noreferrer">Track with the carrier</a></p>' : '');
      if (Array.isArray(s.scan) && s.scan.length) carrier += '<h3 style="font-size:16px;margin-top:20px">Scan events</h3>' + rows(s.scan.map(function (e) { return [esc(fmtTime(e.time) || e.time), (e.status_detail || '') + (e.location ? ' at ' + e.location : '')]; }));
    }
    app.innerHTML = backLink() + '<div class="tgrid old"><div class="panel"><div class="awb"><small>AWB number</small><div>' + esc((o && o.awb_no) || n) + '</div></div>' +
      (o && o.action ? '<p style="margin:12px 0 0"><span class="pill p-info" style="white-space:normal;overflow-wrap:anywhere">' + esc(o.action) + '</span></p>' : '') +
      '<h2 style="font-size:18px;margin-top:22px">Order details</h2>' + order + photo + '</div>' +
      '<div style="display:grid;gap:24px"><div class="panel"><h2 style="font-size:18px">Shipment details</h2>' + carrier + '</div>' +
      '<div class="panel help"><h2 style="font-size:18px">Need help?</h2><a href="tel:+919370321219">Call customer care <span style="color:var(--primary-strong)">93703 21219</span></a><a href="mailto:info@occpllogistics.com">Email us <span>info@occpllogistics.com</span></a></div></div></div>';
  }
  // Proof of delivery and every proof photo, from the details answer.
  function podPanel(t, x) {
    var pod = x.pod, photos = (pod && pod.proofPhotos) || [];
    if (!pod) return t.status === 'DELIVERED' && !t.carrier ? '<div class="panel"><h2 style="font-size:18px">Proof of delivery</h2><p class="hint">Proof of delivery is not available for this shipment yet.</p></div>' : '';
    function img(url, alt, note) { return /^(https?:|data:image\/)/i.test(url || '') ? '<a href="' + esc(url) + '" target="_blank" rel="noopener"><img src="' + esc(url) + '" alt="' + alt + '"></a>' + (note ? '<small>' + esc(note) + '</small>' : '') : ''; }
    var facts = [];
    if (pod.deliveredAt) facts.push('Delivered ' + esc(fmtTime(pod.deliveredAt)));
    if (pod.receivedBy) facts.push('Received by ' + esc(pod.receivedBy));
    if (pod.deliveredBy) facts.push('Delivered by ' + esc(pod.deliveredBy));
    var main = img(pod.photoUrl, 'Delivery photo') + img(pod.signatureUrl, 'Receiver signature');
    var proofs = photos.map(function (p) { return '<span class="pod-item">' + img(p.url, 'Proof photo', p.capturedAt ? fmtTime(p.capturedAt) : '') + '</span>'; }).join('');
    return '<div class="panel"><h2 style="font-size:18px">' + (t.status === 'DELIVERED' ? 'Proof of delivery' : 'Delivery photos') + '</h2>' +
      (facts.length ? '<p class="hint">' + facts.join(' · ') + '</p>' : '') +
      (main ? '<div class="pod">' + main + '</div>' : '') +
      (proofs ? '<h3 style="font-size:16px;margin-top:16px">Proof photos</h3><div class="pod">' + proofs + '</div>' : '') +
      (!main && !proofs ? '<p class="hint">No delivery photo was uploaded for this shipment.</p>' : '') + '</div>';
  }
  // Sender and receiver, shown to anyone with the number: names and addresses, plus the receiver's pincode and phone.
  // The sender's phone is never shown.
  function partiesPanel(w) {
    function phone(n) { var d = String(n || '').replace(/[^\d+]/g, ''); return d ? '<br><a href="tel:' + esc(d) + '">' + esc(n) + '</a>' : ''; }
    function who(name, addr, pin, tel) {
      return name || addr || pin || tel ? '<span>' + esc(name || '—') + (addr ? '<br>' + esc(addr) : '') +
        (pin ? '<br>Pincode ' + esc(pin) : '') + phone(tel) + '</span>' : '<span>—</span>';
    }
    return '<div class="panel"><h2 style="font-size:18px">Shipment details</h2><div class="kv" style="margin-top:12px">' +
      '<div><small>From (sender)</small>' + who(w.senderName, w.senderAddress) + '</div>' +
      '<div><small>To (receiver)</small>' + who(w.receiverName, w.receiverAddress, w.receiverPincode, w.receiverContact) + '</div></div></div>';
  }
  // Sender, receiver and delivery photos load right after the status; partner couriers' bookings have none.
  function loadDetails(t) {
    var n = current, box = $('#private');
    if (t.carrier || !box) return;
    box.innerHTML = '<div class="skel" aria-label="Loading"></div>';
    api('/track/' + encodeURIComponent(n) + '/details').then(function (r) {
      if (current !== n || !document.body.contains(box)) return;
      if (r.ok) { var x = r.body.data || r.body; box.innerHTML = partiesPanel(x) + podPanel(t, x); return; }
      box.innerHTML = r.status === 429 ? '<div class="err" role="alert">Too many searches. Please wait a minute and try again.</div>' : userMsg(r) ? '<div class="err" role="alert">' + esc(userMsg(r)) + '</div>' : devNote('Shipment details');
    }).catch(function () {
      if (current !== n || !document.body.contains(box)) return;
      box.innerHTML = devNote('Shipment details');
    });
  }
  // Our shipments show the shipment number. For a partner courier's, shipmentNumber is only the booking reference, so show its tracking number.
  function shownNumber(t) {
    return t.carrier ? { label: 'Tracking No', value: t.trackingNumber || t.shipmentNumber } : { label: 'Shipment No', value: t.shipmentNumber || t.trackingNumber };
  }
  // An OCCPL shipment handed to an outside courier: that courier's status, place and scans, as it last reported them. The courier and its number are not shown.
  // The courier's own words for its newest scan ("Arrived at hub"), when they say more than its status ("In Transit").
  function detailStatus(p) {
    var text = p && p.scans && p.scans[0] && p.scans[0].status;
    return text && text.trim().toLowerCase() !== (p.status || '').trim().toLowerCase() ? text.trim() : '';
  }
  function courierPanel(p) {
    if (!p) return '';
    function when(v) { return fmtTime(v) || v || ''; }
    var facts = [['Status', p.status || 'Waiting for the first update'],
      ['Detailed status', detailStatus(p)], ['Last update', when(p.statusAt)], [p.withCourier ? 'Current location' : 'Last location', p.location], ['Expected by the courier', p.expectedOn && fmtDate(p.expectedOn)]];
    return '<div id="courier"><h2 style="font-size:18px;margin:28px 0 0">Courier details</h2><div class="kv">' +
      facts.filter(function (f) { return f[1]; }).map(function (f) { return '<div><small>' + f[0] + '</small><span>' + esc(f[1]) + '</span></div>'; }).join('') + '</div>' +
      (p.scans && p.scans.length ? '' : '<p class="hint">Our courier partner has not sent any scans yet. Please check again later.</p>') + '</div>';
  }
  // A failed delivery, a new try or a return: the fixed list of steps has room for one try only, so every step is listed instead.
  function hasExtraSteps(t) { return (t.timeline || []).some(function (e) { return e.step; }); }
  // The status in words: "Undelivered (attempt 2)" or "Returning to sender (RTO)" while that is what is happening.
  function statusText(t) { return t.currentTitle || LABEL[t.status] || t.status; }
  // A parcel going back to the sender has no delivery to expect.
  function expectedText(t) { return t.status === 'DELIVERED' ? 'Delivered' : t.status === 'RETURNED' || t.currentStep === 'RTO_MOVING' ? '—' : fmtDate(t.expectedDeliveryDate); }
  function badgeOf(t) { return t.currentStep === 'UNDELIVERED' ? 'p-red' : t.currentStep ? 'p-amber' : BADGE[t.status] || 'p-info'; }
  // Every step, newest first: our own and, for a shipment that went to an outside courier, the courier's scans.
  function historyPanel(t) {
    var p = t.partner || {}, ours = (t.timeline || []).slice(), scans = (p.scans || []).slice(), handed = -1;
    function readable(v) { return /^\d{4}-\d\d-\d\dT/.test(v || '') && !isNaN(new Date(v)); }
    if (t.partner) ours.forEach(function (e, i) { if (!/^RTO_/.test(e.step || '') && (e.status === 'DISPATCHED' || e.status === 'OUT_FOR_DELIVERY')) handed = i; });
    // The courier's own "Delivered" has the real time and place, so ours is not listed a second time.
    if (scans.some(function (e) { return /^(shipment )?delivered\.?$/i.test((e.status || '').trim()); })) ours = ours.filter(function (e) { return e.status !== 'DELIVERED'; });
    var mine = ours.map(function (e, i) {
      var step = STEPS.filter(function (x) { return x[0] === e.status; })[0];
      if (e.title) return { at: e.changedAt, title: e.title, note: e.reason, bad: e.step === 'UNDELIVERED' };
      return i === handed ? { at: e.changedAt, title: 'Handed to our courier partner' } : { at: e.changedAt, title: LABEL[e.status] || e.status, note: step ? step[2] : '' };
    });
    var theirs = scans.map(function (e) { return { at: e.at, title: e.status || 'Scanned', note: e.location }; }).reverse(); // oldest first, like ours
    var all = mine.slice(0, handed + 1).concat(theirs, mine.slice(handed + 1));
    // A courier's time that cannot be read cannot be placed by time: its scans then stay between the hand-over and what follows.
    if (all.every(function (e) { return readable(e.at); })) all = all.map(function (e, i) { return [new Date(e.at).getTime(), i, e]; }).sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; }).map(function (x) { return x[2]; });
    return all.reverse().map(function (e, i) {
      var now = !i && t.status !== 'DELIVERED' && t.status !== 'RETURNED';
      return '<div><span class="dot ' + (e.bad ? 'bad' : now ? 'now' : '') + '">' + (e.bad ? '!' : now ? '●' : '✓') + '</span><span><b>' + esc(e.title) + '</b>' + (e.note ? '<br><span>' + esc(e.note) + '</span>' : '') + '</span><time>' + esc(readable(e.at) ? fmtTime(e.at) : e.at || '') + '</time></div>';
    }).join('');
  }
  // Where it is now: the courier's last place, "handed to" until the courier scans it, else our branch.
  function nowAt(t) {
    var p = t.partner, place = t.currentLocation;
    if (t.status === 'DELIVERED') return '';
    var text = p && p.withCourier
      ? (p.location ? 'Now at <b>' + esc(p.location) + '</b>' : 'Handed to <b>our courier partner</b>' + (place ? ' from ' + esc(place) : ''))
      : place ? 'Now at <b>' + esc(place) + '</b>' : '';
    var detail = p && p.withCourier ? detailStatus(p) : '';
    if (detail) text += '<br>Latest status: <b>' + esc(detail) + '</b>' + (fmtTime(p.scans[0].at) ? ', ' + esc(fmtTime(p.scans[0].at)) : '');
    return text ? '<p class="note" style="margin-top:16px">' + text + '</p>' : '';
  }
  function render(t) {
    var shown = shownNumber(t);
    var back = backLink();
    var status = t.status, idx = -1;
    STEPS.forEach(function (s, i) { if (s[0] === status) idx = i; });
    var when = {}; (t.timeline || []).forEach(function (e) { when[e.status] = e.changedAt; });
    var listAll = !!t.partner || hasExtraSteps(t);
    var bad = status === 'CANCELLED' || status === 'RETURNED';
    var pct = status === 'DELIVERED' ? 100 : idx < 0 ? 8 : Math.round((idx + 0.5) / STEPS.length * 100);
    var steps = STEPS.map(function (s, i) {
      var done = idx >= 0 && i < idx || status === 'DELIVERED', now = i === idx && status !== 'DELIVERED';
      var cls = done ? '' : now ? 'now' : 'todo';
      return '<div class="' + (done ? '' : 'todo') + '"><span class="dot ' + cls + '">' + (done ? '✓' : now ? '●' : '') + '</span><span><b' + (cls === 'todo' ? ' style="color:var(--muted)"' : '') + '>' + s[1] + '</b><br><span>' + s[2] + '</span></span><time>' + esc(fmtTime(when[s[0]])) + '</time></div>';
    }).join('');
    if (bad) steps += '<div><span class="dot bad">!</span><span><b>' + LABEL[status] + '</b><br><span>' + (status === 'RETURNED' ? 'The shipment went back to the sender' : 'This booking was cancelled') + '</span></span><time>' + esc(fmtTime(when[status])) + '</time></div>';
    var partner = t.carrier ? '<p class="note" style="margin-top:16px">Delivered by our partner <b>' + esc(t.carrier) + '</b>' + (t.latestStatus ? ': ' + esc(t.latestStatus) + (t.latestLocation ? ' · ' + esc(t.latestLocation) : '') : '') + '</p>' : '';
    app.innerHTML = back +
      '<div class="tgrid"><div class="panel">' +
        '<div class="st-top"><div class="awb"><small>' + shown.label + '</small><div>' + esc(shown.value) + '</div>' + (t.carrier && t.shipmentNumber && t.shipmentNumber !== shown.value ? '<small>Reference ' + esc(t.shipmentNumber) + '</small>' : '') + '</div>' +
        '<span class="pill ' + badgeOf(t) + '">● ' + esc(statusText(t)) + '</span></div>' +
        '<div class="route"><div><small>From</small><b>' + esc(t.fromCity || '—') + '</b></div><div class="prog" aria-hidden="true"><span style="width:' + pct + '%"></span></div><div style="text-align:right"><small>To</small><b>' + esc(t.toCity || '—') + '</b></div></div>' +
        '<div class="meta"><div><small>Booked on</small><b>' + fmtDate(t.bookingDate) + '</b></div><div><small>Expected delivery</small><b style="color:var(--success)">' + expectedText(t) + '</b></div><div><small>Current status</small><b>' + esc(statusText(t)) + '</b></div></div>' +
        (t.currentReason ? '<p class="note" style="margin-top:16px">Not delivered: <b>' + esc(t.currentReason) + '</b></p>' : '') +
        partner + nowAt(t) + courierPanel(t.partner) +
        '<h2 style="font-size:18px;margin:28px 0 16px">' + (listAll ? 'Shipment history' : 'Shipment journey') + '</h2><div class="tl" id="history">' + (listAll ? historyPanel(t) : steps) + '</div></div>' +
      '<div style="display:grid;gap:24px"><div id="private" style="display:grid;gap:24px"></div><div class="panel help"><h2 style="font-size:18px">Need help?</h2><a href="#" id="complain">Raise a complaint about this shipment <span>→</span></a><div id="detail"></div><a href="tel:+919370321219">Call customer care <span style="color:var(--primary-strong)">93703 21219</span></a><a href="mailto:info@occpllogistics.com">Email us <span>info@occpllogistics.com</span></a></div></div></div>';
    loadDetails(t);
    $('#complain').addEventListener('click', function (e) { e.preventDefault(); if (!$('#detail form')) complaintForm(); });
  }
  function complaintForm() {
    var d = $('#detail');
    var box = document.createElement('form'); box.className = 'form'; box.style.marginTop = '16px';
    box.innerHTML = '<h3 style="font-size:16px">Raise a complaint</h3><label>Last 4 digits of the receiver\'s mobile<input class="input" name="last4" inputmode="numeric" maxlength="4" pattern="\\d{4}" placeholder="e.g. 4321" required></label><label>Subject<input class="input" name="subject" maxlength="150" required></label><label>Message<textarea class="input" name="message" rows="4" maxlength="2000" required></textarea></label><button class="btn btn--red" type="submit">Send</button><div class="out"></div>';
    d.appendChild(box);
    box.addEventListener('submit', function (e) {
      e.preventDefault();
      var out = box.querySelector('.out'), btn = box.querySelector('button');
      btn.disabled = true;
      out.innerHTML = '<p class="hint">Sending…</p>';
      api('/track/' + encodeURIComponent(current) + '/tickets', { method: 'POST', body: JSON.stringify({ phoneLast4: box.last4.value.trim(), subject: box.subject.value.trim(), message: box.message.value.trim() }) }).then(function (r) {
        var k = r.body && (r.body.data || r.body);
        out.innerHTML = r.ok ? '<p class="pill p-green">✓ Complaint registered' + (k && k.ticketNumber ? ': ' + esc(k.ticketNumber) : '') + '. Our customer care will contact you within 3 working days.</p>' : userMsg(r) ? '<div class="err">' + esc(userMsg(r)) + '</div>' : devNote('Online complaints');
        btn.disabled = r.ok;
      }).catch(function () {
        btn.disabled = false;
        out.innerHTML = '<div class="err" role="alert">We could not confirm your complaint was received. To avoid sending it twice, please call 93703 21219 before sending it again.</div>';
      });
    });
  }
  // ---- several numbers: one summary row each; a row opens the full single-shipment view
  var listFrom = '';
  function backLink() {
    return listFrom ? '<p style="margin:0 0 16px"><a class="btn btn--soft" href="/track/?awb=' + encodeURIComponent(listFrom) + '">← All ' + listFrom.split(',').length + ' shipments</a></p>' : '';
  }
  function show(list) {
    if (list.length === 1) { listFrom = ''; track(list[0]); } else trackMany(list);
  }
  // One number's summary: the courier platform first, then the old system, like single tracking.
  function lookup(n) {
    return api('/track/' + encodeURIComponent(n)).then(function (r) {
      if (r.ok) {
        var t = r.body.data || r.body;
        return { found: true, number: shownNumber(t), status: statusText(t), badge: badgeOf(t), from: t.fromCity, to: t.toCity,
          booked: fmtDate(t.bookingDate), expected: expectedText(t) };
      }
      if (r.status !== 404) return { error: userMsg(r) || (r.status === 429 ? 'Too many searches. Please wait a minute and try again.' : DEV_MSG) };
      if (!/^[A-Z0-9_-]{4,30}$/.test(n)) return { none: true };
      return request('/api/old-track/' + n, {}, OLD_TIMEOUT_MS).then(function (o) {
        if (o.status === 404) return { none: true };
        var d = o.body && o.body.internal_status, s = o.body && o.body.shipway_status;
        if (!o.ok || (!d && !s)) return { error: o.status === 429 ? 'Too many searches. Please wait a minute and try again.' : DEV_MSG };
        return { found: true, status: (d && d.action) || (s && s.current_status) || 'See details', badge: 'p-info', from: '', to: d && d.consignee_city,
          booked: fmtDate((d && d.booking_date) || (s && s.pickup_date)), expected: (s && s.extra_fields && s.extra_fields.expected_delivery_date) || '—' };
      });
    }).catch(function () { return { error: DEV_MSG }; });
  }
  function trackMany(list) {
    var key = list.join(',');
    current = key; listFrom = '';
    app.innerHTML = '<div class="panel"><div class="mt-head"><h2 style="font-size:18px">Tracking ' + list.length + ' shipments</h2><span class="hint" id="mt-count" style="margin:0">Checking…</span></div>' +
      '<ul class="mt">' + list.map(function (n, i) { return '<li id="mt-' + i + '"><div class="mt-awb"><small>AWB number</small><b>' + esc(n) + '</b></div><span class="pill p-grey">Checking…</span></li>'; }).join('') + '</ul></div>';
    var next = 0, left = list.length, found = 0;
    function row(i, x) {
      var n = list[i], li = $('#mt-' + i), head = '<div class="mt-awb"><small>AWB number</small><b>' + esc(n) + '</b></div>';
      if (x.found) {
        found++;
        if (x.number && x.number.value) head = '<div class="mt-awb"><small>' + x.number.label + '</small><b>' + esc(x.number.value) + '</b></div>';
        li.innerHTML = '<a class="mt-link" href="/track/?awb=' + encodeURIComponent(n) + '&list=' + encodeURIComponent(key) + '">' + head +
          '<span class="pill ' + x.badge + '" style="white-space:normal;overflow-wrap:anywhere">● ' + esc(x.status) + '</span>' +
          '<div class="mt-route">' + (x.from ? '<small>From → To</small><span>' + esc(x.from) + ' → ' + esc(x.to || '—') + '</span>' : '<small>To</small><span>' + esc(x.to || '—') + '</span>') + '</div>' +
          '<div><small>Booked on</small><span>' + esc(x.booked) + '</span></div><div><small>Expected delivery</small><span>' + esc(x.expected) + '</span></div>' +
          '<span class="mt-go">Details →</span></a>';
      } else if (x.none) {
        li.innerHTML = head + '<span class="pill p-red">No shipment found</span><span class="hint mt-wide" style="margin:0">Check the number on your receipt.</span>';
      } else {
        li.innerHTML = head + '<span class="pill p-amber">Under development</span><span class="hint mt-wide" style="margin:0">' + esc(x.error) + '</span><button class="btn btn--soft mt-retry" type="button">Try again</button>';
        li.querySelector('button').addEventListener('click', function () { li.innerHTML = head + '<span class="pill p-grey">Checking…</span>'; left++; lookup(n).then(function (y) { if (current === key) row(i, y); }); });
      }
      left--;
      $('#mt-count').textContent = left > 0 ? 'Checking… ' + (list.length - left) + ' of ' + list.length : found + ' of ' + list.length + ' found';
    }
    // a few at a time, so a long list doesn't flood the tracking service
    function worker() {
      if (current !== key || next >= list.length) return;
      var i = next++;
      return lookup(list[i]).then(function (x) { if (current === key) { row(i, x); return worker(); } });
    }
    for (var w = 0; w < 4; w++) worker();
  }
  if (app) {
    var qs = new URLSearchParams(location.search), q = numbers(qs.get('awb')).slice(0, MAX_TRACK), from = numbers(qs.get('list'));
    if (q.length) {
      $$('form[data-track-form] input').forEach(function (i) { i.value = q.join(', '); });
      if (q.length === 1 && from.length > 1 && from.indexOf(q[0]) >= 0) { listFrom = from.slice(0, MAX_TRACK).join(','); track(q[0]); }
      else show(q);
    }
  }

  // ---- rate calculator: the courier platform's zone tariff (public rates API)
  var rc = $('#rate-calc');
  if (rc) {
    var rout = $('#rate-out'), rbtn = rc.querySelector('button[type=submit]'), rseq = 0, rlast = null;
    var inr = function (v) { return '₹' + Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
    // The platform flags document rates; older responses only have the package code (DOC, DOCUMENT vs NON-DOC)
    var isDoc = function (o) { return typeof o.document === 'boolean' ? o.document : /^doc/i.test(o.packageType || ''); };
    var rerr = function (m) { rout.innerHTML = '<div class="err" role="alert" style="margin-top:18px">' + esc(m) + '</div>'; };

    // Where each pincode is (area - city - district), from the courier platform's pincode master
    var places = {}, pseq = {};
    var place = function (name) {
      var out = rc.querySelector('[data-place="' + name + '"]'), v = clean(rc.elements[name].value), my = pseq[name] = (pseq[name] || 0) + 1;
      var show = function (p) {
        if (pseq[name] !== my) return;
        out.classList.toggle('miss', !!p && !p.matched);
        out.innerHTML = !p ? '<span class="pill p-amber">Under development</span> Area lookup'
          : p.matched ? esc([p.area, p.city, p.district].filter(Boolean).join(' - ') || p.state || '') : 'Pincode not found';
      };
      if (!/^[1-9][0-9]{5}$/.test(v)) { out.textContent = ''; out.classList.remove('miss'); return; }
      if (places[v]) return show(places[v]);
      out.textContent = 'Finding area…';
      api('/public/rates/pincodes/' + v).then(function (r) {
        var d = r.ok && r.body && (r.body.data || r.body);
        if (d && typeof d.matched === 'boolean') { places[v] = d; show(d); } else show(null);
      }, function () { show(null); });
    };

    // Document / non-document filter over the last rates, without asking the platform again
    var render = function () {
      if (!rlast) return;
      var kind = rc.elements.kind.value;
      var list = rlast.filter(function (o) { return !kind || (kind === 'DOC') === isDoc(o); });
      if (!list.length) return rerr('No ' + (kind === 'DOC' ? 'document' : 'non-document') + ' rate for this shipment. Choose All to see the other rates.');
      rout.innerHTML = '<div class="rate-grid">' + list.map(function (o, i) {
        var row = function (a, b) { return '<tr><td>' + esc(a) + '</td><td>' + inr(b) + '</td></tr>'; };
        return '<article class="rate-card"><div class="rate-top"><h3>' + esc(o.service) + '</h3>' + (i === 0 ? '<span class="pill p-green">Lowest</span>' : '') + '</div>' +
          '<p>' + (isDoc(o) ? 'Document' : 'Non-document') + (o.deliveryDays == null ? '' : ' · about ' + (o.deliveryDays === 0 ? 'same day' : esc(o.deliveryDays) + (o.deliveryDays === 1 ? ' day' : ' days'))) + (o.remoteArea ? ' · remote area' : '') + '</p>' +
          '<strong>' + inr(o.total) + '</strong><small>' + esc(o.chargeableWeightKg) + ' kg chargeable · including GST</small>' +
          '<details><summary>View breakup</summary><table>' + row('Freight', o.freight) + o.charges.map(function (c) { return row(c.name, c.amount); }).join('') +
          o.taxes.map(function (t) { return row(t.code + ' ' + t.percent + '%', t.amount); }).join('') + (+o.roundOff ? row('Round off', o.roundOff) : '') + '<tr class="sum"><td>Total</td><td>' + inr(o.total) + '</td></tr></table></details></article>';
      }).join('') + '</div><p class="hint">Estimated rates for today. The weight, size and service at booking decide the final charge and delivery date.</p>';
    };

    rc.addEventListener('input', function (e) {
      if (e.target.name === 'kind') return render();
      if (e.target.name === 'from' || e.target.name === 'to') place(e.target.name);
      rseq++; rlast = null; rout.innerHTML = ''; rbtn.disabled = false; rbtn.textContent = 'Check rates';
    });
    rc.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = rc.elements, pin = /^[1-9][0-9]{5}$/, num = function (n) { return f[n].value === '' ? null : +f[n].value; };
      var bad = function (n, m) { rerr(m); f[n].focus(); };
      f.from.value = clean(f.from.value); f.to.value = clean(f.to.value);
      if (!pin.test(f.from.value)) return bad('from', 'Enter a 6-digit from pincode.');
      if (!pin.test(f.to.value)) return bad('to', 'Enter a 6-digit to pincode.');
      if (!(num('kg') > 0) || !f.kg.checkValidity()) return bad('kg', 'Enter the weight in kg, above 0, with up to 3 decimals.');
      if (num('value') === null || !f.value.checkValidity()) return bad('value', 'Enter the value of the goods in rupees.');
      if (!f.pieces.checkValidity()) { rc.querySelector('details').open = true; return bad('pieces', 'Enter the number of boxes, 1 to 999.'); }
      var my = ++rseq;
      rbtn.disabled = true; rbtn.textContent = 'Checking…';
      rout.innerHTML = '<div class="skel" style="margin-top:18px" aria-label="Loading"></div>';
      api('/public/rates', { method: 'POST', body: JSON.stringify({ originPincode: f.from.value, destinationPincode: f.to.value, actualWeightKg: num('kg'), declaredValue: num('value'),
        pieces: num('pieces') || 1, cod: f.cod.checked }) }).then(function (r) {
        if (my !== rseq) return;
        var d = r.body && (r.body.data || r.body);
        if (!r.ok || !d || !Array.isArray(d.rates)) {
          if (r.status === 429) rerr('Too many rate checks. Please wait a minute and try again.'); else if (userMsg(r)) rerr(userMsg(r)); else rout.innerHTML = devNote('The online rate check');
          return;
        }
        rlast = d.rates;
        render();
      }).catch(function () { if (my === rseq) rout.innerHTML = devNote('The online rate check'); })
        .then(function () { if (my === rseq) { rbtn.disabled = false; rbtn.textContent = 'Check rates'; } });
    });
  }

  // ---- volumetric weight calculator: L x W x H (cm) / divisor, for every service type
  // Each service's divisor comes from the courier platform's service types (the same divisor its rates use).
  var vol = $('#vol-calc'), volServices = null;
  if (vol) {
    var title = function (s) { return s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s; };
    var calc = function () {
      if (!volServices) return;
      if (!volServices.length) { $('#vol-out').innerHTML = devNote('Volumetric weight by service'); return; }
      var l = +vol.l.value || 0, w = +vol.w.value || 0, h = +vol.h.value || 0, n = Math.max(1, +vol.n.value || 1), a = +vol.a.value || 0;
      var kg = function (x) { return x.toFixed(2) + ' kg'; };
      $('#vol-out').innerHTML = '<table class="vt"><caption>Actual weight: ' + kg(a) + '</caption><thead><tr><th scope="col">Service</th><th scope="col">Volumetric</th><th scope="col">Chargeable</th></tr></thead><tbody>' +
        volServices.map(function (s) {
          var v = l * w * h / s.divisor * n;
          // Cargo and Surface Cargo are weighed by volume in cubic feet: (L x B x H cm / 27000) x CFT factor (kg per CFT)
          var cft = /^(surface )?cargo$/i.test(s.service.trim()) ? '<small class="vt-cft">' + (l * w * h * n / 27000).toFixed(2) + ' CFT</small>' : '';
          return '<tr><th scope="row">' + esc(title(s.service)) + cft + '</th><td>' + kg(v) + '</td><td><b>' + kg(Math.max(v, a)) + '</b></td></tr>';
        }).join('') + '</tbody></table>';
    };
    vol.addEventListener('input', calc);
    $('#vol-out').innerHTML = '<div class="skel" style="margin-top:18px" aria-label="Loading"></div>';
    api('/public/rates').then(function (r) {
      var d = r.ok && r.body && (r.body.data || r.body);
      volServices = d && Array.isArray(d.divisors) ? d.divisors.filter(function (s) { return s && s.service && s.divisor > 0; }) : [];
    }, function () { volServices = []; }).then(calc);
  }
  var conv = $('#conv');
  if (conv) {
    var cv = function () { var v = +conv.v.value || 0, k = conv.u.value; var r = k === 'kg-lb' ? v * 2.20462 : k === 'lb-kg' ? v / 2.20462 : k === 'cm-in' ? v / 2.54 : v * 2.54; $('#conv-out').textContent = r.toFixed(3); };
    conv.addEventListener('input', cv); cv();
  }

  // ---- join with us: franchise partner application (courier platform's public partner-applications API)
  var jf = $('#join-form');
  if (jf) {
    var f = jf.elements, jstep = 1, JSTEPS = $$('fieldset[data-step]', jf).length, jplaces = {}, jseq = {}, jbusy = false;
    var PIN = /^[1-9][0-9]{5}$/;
    var SERVICES = [['DOCUMENT', 'Premium / Document delivery & pickup'], ['PARCEL', 'Non-document / Parcel delivery & pickup'], ['REVERSE_PICKUP', 'Reverse pickup']];
    var SHORT = { DOCUMENT: 'Premium / Document', PARCEL: 'Parcel', REVERSE_PICKUP: 'Reverse pickup' };
    var TYPES = { SUPER: 'Super Franchise', FRANCHISE: 'Franchise (under a Super Franchise)', BOOKING: 'Booking Franchise', DELIVERY: 'Delivery Franchise', BOOKING_COUNTER: 'Booking Counter' };
    var jerr = function (m) { $('#join-err').innerHTML = m ? '<div class="err" role="alert">' + esc(m) + '</div>' : ''; };
    var mobileOf = function (v) { var d = String(v || '').replace(/\D/g, ''); if (d.length === 12 && d.indexOf('91') === 0) d = d.slice(2); else if (d.length === 11 && d[0] === '0') d = d.slice(1); return /^[6-9][0-9]{9}$/.test(d) ? d : null; };
    var radio = function (name) { var r = jf.querySelector('[name=' + name + ']:checked'); return r ? r.value : ''; };
    var int = function (el) { return el.value === '' ? null : Math.round(+el.value); };
    var time12 = function (t) { var m = /^(\d{1,2}):(\d{2})/.exec(t || ''); if (!m) return ''; var h = +m[1]; return (h % 12 || 12) + ':' + m[2] + (h < 12 ? ' AM' : ' PM'); };
    $('#join-bar').innerHTML = new Array(JSTEPS + 1).join('<li></li>');

    // Zone, state, district, taluka and area of a PIN code, from the courier platform's pincode master
    var geoText = function (p) { return [p.area, p.taluka || p.city, p.district, p.state, p.zone ? p.zone + ' zone' : ''].filter(function (x, i, a) { return x && a.indexOf(x) === i; }).join(' · '); };
    var lookup = function (v, key, show) {
      var my = jseq[key] = (jseq[key] || 0) + 1, done = function (p) { if (jseq[key] === my) show(p); };
      if (!PIN.test(v)) return show(undefined);
      if (jplaces[v]) return done(jplaces[v]);
      show('loading');
      api('/public/rates/pincodes/' + v).then(function (r) {
        var d = r.ok && r.body && (r.body.data || r.body);
        if (d && typeof d.matched === 'boolean') { jplaces[v] = d; done(d); } else done(null);
      }, function () { done(null); });
    };
    var officeGeo = function (p) {
      var out = $('[data-geo=office]', jf);
      if (p === undefined) { out.innerHTML = ''; return; }
      if (p === 'loading') { out.innerHTML = '<span class="hint" style="margin:0">Finding the area…</span>'; return; }
      if (!p || !p.matched) { out.innerHTML = '<span class="pin-place miss">' + (p ? 'PIN code not found. Check it, or continue if it is correct.' : 'Could not look up the area just now. You can continue.') + '</span>'; return; }
      out.innerHTML = [['Zone', p.zone], ['State', p.state], ['District', p.district], ['Taluka', p.taluka || p.city], ['Post office / area', p.area]]
        .map(function (x) { return '<div><small>' + x[0] + '</small><span>' + esc(x[1] || '—') + '</span></div>'; }).join('');
    };
    f.officePincode.addEventListener('input', function () { f.officePincode.value = f.officePincode.value.replace(/\D/g, '').slice(0, 6); lookup(f.officePincode.value, 'office', officeGeo); });

    // Office / vehicles: the follow-up fields only when the answer is Yes
    var toggles = function () { $$('[data-if]', jf).forEach(function (el) { el.hidden = radio(el.getAttribute('data-if')) !== 'true'; }); };
    // An error is about the field being fixed: clear it as soon as the applicant types or picks again.
    jf.addEventListener('input', function () { if ($('#join-err').innerHTML) jerr(''); });
    jf.addEventListener('change', function (e) { if (e.target.name === 'hasOffice' || e.target.name === 'hasVehicles') toggles(); if (e.target.name === 'consent' && e.target.checked) jerr(''); });
    toggles();
    f.reason.addEventListener('input', function () { $('#join-reason-count').textContent = f.reason.value.length + ' / 2000'; });

    // Serviceable PIN code rows: services each; Premium / Document asks for two cut-off times
    var pinRow = function () {
      var row = document.createElement('div'), n = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      row.className = 'join-pin';
      row.innerHTML = '<div class="join-pin-top"><label>PIN code<input class="input" data-pin inputmode="numeric" maxlength="6" placeholder="6 digits" autocomplete="off"></label>' +
        '<button type="button" class="rm" aria-label="Remove this PIN code">Remove</button></div><small class="pin-place" data-pin-geo aria-live="polite"></small>' +
        '<fieldset class="join-svcs" aria-label="Services at this PIN code">' + SERVICES.map(function (s) { return '<label><input type="checkbox" value="' + s[0] + '" name="svc-' + n + '"> ' + esc(s[1]) + '</label>'; }).join('') + '</fieldset>' +
        '<div class="two join-cut" hidden><label>First delivery cut-off *<input class="input" type="time" data-cut="1"></label><label>Second delivery cut-off *<input class="input" type="time" data-cut="2"></label></div>';
      var input = row.querySelector('[data-pin]'), geo = row.querySelector('[data-pin-geo]');
      input.addEventListener('input', function () {
        input.value = input.value.replace(/\D/g, '').slice(0, 6);
        lookup(input.value, n, function (p) {
          geo.classList.toggle('miss', !!p && p !== 'loading' && !p.matched);
          geo.textContent = p === undefined ? '' : p === 'loading' ? 'Finding area…' : !p ? '' : p.matched ? geoText(p) : 'PIN code not found. Check it, or continue if it is correct.';
        });
      });
      row.querySelector('input[value=DOCUMENT]').addEventListener('change', function () { row.querySelector('.join-cut').hidden = !this.checked; });
      row.querySelector('.rm').addEventListener('click', function () { row.remove(); if (!$('#join-pins').children.length) pinRow(); });
      $('#join-pins').appendChild(row);
      return input;
    };
    var pins = function () {
      return $$('.join-pin', jf).map(function (row) {
        var svc = $$('.join-svcs input:checked', row).map(function (c) { return c.value; }), doc = svc.indexOf('DOCUMENT') >= 0;
        return { pincode: row.querySelector('[data-pin]').value.trim(), services: svc, firstCutoff: doc ? row.querySelector('[data-cut="1"]').value : '',
          secondCutoff: doc ? row.querySelector('[data-cut="2"]').value : '', row: row };
      });
    };
    $('#join-add-pin').addEventListener('click', function () { if (pins().length >= 50) return jerr('You can add up to 50 PIN codes.'); pinRow().focus(); });

    // Checks one step; returns false (and says why) when something is missing
    var check = function (s) {
      var bad = function (el, m) { jerr(m); if (el && el.focus) el.focus(); return false; };
      if (s === 1) {
        if (!PIN.test(f.officePincode.value)) return bad(f.officePincode, 'Enter your office’s 6-digit PIN code.');
        if (f.officeAddress.value.trim().length < 10) return bad(f.officeAddress, 'Enter the full office address: building / shop number, street, locality and landmark.');
      }
      if (s === 2) {
        if (f.ownerName.value.trim().length < 2) return bad(f.ownerName, 'Enter the applicant / owner name.');
        if (!mobileOf(f.mobile.value)) return bad(f.mobile, 'Enter a valid 10-digit mobile number.');
        if (f.whatsapp.value.trim() && !mobileOf(f.whatsapp.value)) return bad(f.whatsapp, 'Enter a valid 10-digit WhatsApp number, or leave it empty.');
        if (f.email.value.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.value.trim())) return bad(f.email, 'Enter a valid email ID, or leave it empty.');
        if (f.gstNumber.value.trim() && !/^[0-9]{2}[A-Z0-9]{13}$/i.test(f.gstNumber.value.trim())) return bad(f.gstNumber, 'A GST number has 15 characters, e.g. 27ABCDE1234F1Z5.');
        if (!f.businessExperience.value) return bad(f.businessExperience, 'Select your previous business experience.');
        if (!f.logisticsExperience.value) return bad(f.logisticsExperience, 'Tell us if you have logistics / courier experience.');
        if (!f.monthlyTurnover.value) return bad(f.monthlyTurnover, 'Select your monthly business turnover.');
        if (!f.annualIncome.value) return bad(f.annualIncome, 'Select your annual income.');
      }
      if (s === 3 && !radio('franchiseType')) return bad(jf.querySelector('[name=franchiseType]'), 'Choose a franchise type.');
      if (s === 4) {
        if (!radio('hasOffice')) return bad(jf.querySelector('[name=hasOffice]'), 'Tell us whether you have an office.');
        if (radio('hasOffice') === 'true' && !(int(f.officeAreaSqft) >= 1 && int(f.officeAreaSqft) <= 1000000)) return bad(f.officeAreaSqft, 'Enter the office area in square feet.');
        if (!radio('hasVehicles')) return bad(jf.querySelector('[name=hasVehicles]'), 'Tell us whether you have vehicles.');
        if (radio('hasVehicles') === 'true') {
          var v = [f.twoWheelers, f.threeWheelers, f.fourWheelers];
          for (var k = 0; k < v.length; k++) if (v[k].value !== '' && !(int(v[k]) >= 0 && int(v[k]) <= 9999)) return bad(v[k], 'Enter each number of vehicles from 0 to 9999.');
          if (!((int(f.twoWheelers) || 0) + (int(f.threeWheelers) || 0) + (int(f.fourWheelers) || 0))) return bad(f.twoWheelers, 'Enter how many 2-, 3- or 4-wheelers you have.');
        }
        if (f.staffCount.value === '' || !(int(f.staffCount) >= 0 && int(f.staffCount) <= 99999)) return bad(f.staffCount, 'Enter the number of staff you have now (0 if none).');
      }
      if (s === 5) {
        var list = pins(), seen = {};
        if (!list.length) return bad(null, 'Add at least one PIN code.');
        for (var i = 0; i < list.length; i++) {
          var p = list[i], input = p.row.querySelector('[data-pin]');
          if (!PIN.test(p.pincode)) return bad(input, 'Enter a 6-digit PIN code in row ' + (i + 1) + '.');
          if (seen[p.pincode]) return bad(input, 'PIN code ' + p.pincode + ' is added twice.');
          if (!p.services.length) return bad(p.row.querySelector('.join-svcs input'), 'Tick at least one service for PIN code ' + p.pincode + '.');
          if (p.services.indexOf('DOCUMENT') >= 0) {
            if (!p.firstCutoff) return bad(p.row.querySelector('[data-cut="1"]'), 'Enter the first Premium delivery cut-off for PIN code ' + p.pincode + '.');
            if (!p.secondCutoff) return bad(p.row.querySelector('[data-cut="2"]'), 'Enter the second Premium delivery cut-off for PIN code ' + p.pincode + '.');
            if (p.secondCutoff <= p.firstCutoff) return bad(p.row.querySelector('[data-cut="2"]'), 'For PIN code ' + p.pincode + ', the second cut-off must be later than the first.');
          }
          seen[p.pincode] = true;
        }
      }
      if (s === 6 && f.reason.value.trim().length < 10) return bad(f.reason, 'Tell us why you have chosen OCCPL Logistics and this franchise type.');
      jerr('');
      return true;
    };

    var review = function () {
      var kv = function (rows) { return '<div class="kv">' + rows.filter(function (r) { return r[1] !== '' && r[1] != null; }).map(function (r) { return '<div><small>' + r[0] + '</small><span>' + esc(r[1]) + '</span></div>'; }).join('') + '</div>'; };
      var sec = function (title, step, body) { return '<section><div class="join-rv-h"><h3>' + title + '</h3><button type="button" class="join-edit" data-edit="' + step + '">Edit</button></div>' + body + '</section>'; };
      var place = jplaces[f.officePincode.value], yes = function (v) { return v === 'true' ? 'Yes' : 'No'; };
      var veh = radio('hasVehicles') === 'true' ? 'Yes · 2-wheelers ' + (int(f.twoWheelers) || 0) + ', 3-wheelers ' + (int(f.threeWheelers) || 0) + ', 4-wheelers ' + (int(f.fourWheelers) || 0) : 'No';
      $('#join-review').innerHTML =
        sec('Primary office location', 1, kv([['PIN code', f.officePincode.value], ['Area', place && place.matched ? geoText(place) : ''], ['Address', f.officeAddress.value.trim()]])) +
        sec('Applicant details', 2, kv([['Name', f.ownerName.value.trim()], ['Firm', f.firmName.value.trim()], ['Mobile', mobileOf(f.mobile.value)], ['WhatsApp', mobileOf(f.whatsapp.value) || ''], ['Email', f.email.value.trim()]])) +
        sec('Business details', 2, kv([['Udyam', f.udyamNumber.value.trim().toUpperCase()], ['GST', f.gstNumber.value.trim().toUpperCase()], ['Experience', f.businessExperience.value], ['Logistics', yes(f.logisticsExperience.value)],
          ['Monthly turnover', f.monthlyTurnover.value], ['Annual income', f.annualIncome.value]])) +
        sec('Franchise type', 3, kv([['Type', TYPES[radio('franchiseType')]]])) +
        sec('Office, vehicles &amp; staff', 4, kv([['Office', radio('hasOffice') === 'true' ? 'Yes · ' + int(f.officeAreaSqft) + ' sq ft' : 'No'], ['Vehicles', veh], ['Staff', String(int(f.staffCount))]])) +
        sec('Serviceable PIN codes (' + pins().length + ')', 5, kv(pins().map(function (p) {
          var cut = p.services.indexOf('DOCUMENT') >= 0 ? ' · cut-offs ' + time12(p.firstCutoff) + ' and ' + time12(p.secondCutoff) : '';
          var g = jplaces[p.pincode];
          return [p.pincode, p.services.map(function (s) { return SHORT[s]; }).join(', ') + cut + (g && g.matched ? ' (' + [g.area, g.district].filter(Boolean).join(', ') + ')' : '')];
        }))) +
        sec('Why OCCPL', 6, '<p class="join-reason">' + esc(f.reason.value.trim()) + '</p>');
    };
    $('#join-review').addEventListener('click', function (e) { var b = e.target.closest('[data-edit]'); if (b) go(+b.getAttribute('data-edit')); });

    var go = function (s, quiet) {
      jstep = s;
      $$('fieldset[data-step]', jf).forEach(function (fs) { fs.hidden = +fs.getAttribute('data-step') !== s; });
      $$('#join-bar li').forEach(function (li, i) { li.classList.toggle('on', i < s); });
      $('#join-step').textContent = 'Step ' + s + ' of ' + JSTEPS;
      $('#join-title').textContent = jf.querySelector('fieldset[data-step="' + s + '"]').getAttribute('data-title');
      $('#join-back').hidden = s === 1;
      $('#join-back').textContent = s === JSTEPS ? 'Edit details' : 'Back';
      $('#join-next').textContent = s === JSTEPS ? 'Submit application' : s === JSTEPS - 1 ? 'Review application' : 'Continue';
      if (s === JSTEPS) review();
      jerr('');
      if (!quiet) $('#apply').scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    go(1, true);
    $('#join-back').addEventListener('click', function () { if (jstep > 1) go(jstep - 1); });

    var failed = function (r, what) {
      if (r && r.status === 429) return jerr('Too many attempts. Please wait a few minutes and try again.');
      if (userMsg(r)) return jerr(userMsg(r));
      jerr(what + ' did not work just now. Please try again, or call +91 93711 21219.');
    };

    jf.addEventListener('submit', function (e) {
      e.preventDefault();
      if (jbusy) return;
      if (jstep < JSTEPS) { if (check(jstep)) go(jstep + 1); return; }
      for (var s = 1; s < JSTEPS; s++) if (!check(s)) return go(s), check(s);
      if (!f.consent.checked) { jerr('Please tick the box to confirm your details.'); return f.consent.focus(); }
      var opt = function (v) { v = String(v || '').trim(); return v || null; };
      var office = radio('hasOffice') === 'true', vehicles = radio('hasVehicles') === 'true';
      var body = {
        mobile: mobileOf(f.mobile.value), franchiseType: radio('franchiseType'),
        ownerName: f.ownerName.value.trim(), firmName: opt(f.firmName.value), whatsapp: mobileOf(f.whatsapp.value), email: opt(f.email.value),
        officePincode: f.officePincode.value, officeAddress: f.officeAddress.value.trim(),
        businessExperience: opt(f.businessExperience.value), logisticsExperience: f.logisticsExperience.value === 'true',
        monthlyTurnover: opt(f.monthlyTurnover.value), annualIncome: opt(f.annualIncome.value),
        gstNumber: opt(f.gstNumber.value.toUpperCase()), udyamNumber: opt(f.udyamNumber.value.toUpperCase()),
        hasOffice: office, officeAreaSqft: office ? int(f.officeAreaSqft) : null,
        hasVehicles: vehicles, twoWheelers: vehicles ? int(f.twoWheelers) || 0 : null, threeWheelers: vehicles ? int(f.threeWheelers) || 0 : null,
        fourWheelers: vehicles ? int(f.fourWheelers) || 0 : null, staffCount: int(f.staffCount),
        pincodes: pins().map(function (p) { return { pincode: p.pincode, services: p.services, firstCutoff: p.firstCutoff || null, secondCutoff: p.secondCutoff || null }; }),
        reason: f.reason.value.trim(),
        // Spam trap: a field people never see. Named hp_x7 so browser autofill (which fills "website") leaves it empty.
        consent: true, website: f.hp_x7.value
      };
      var btn = $('#join-next');
      jbusy = true; btn.disabled = true; btn.textContent = 'Submitting…'; jerr('');
      api('/public/partner-applications', { method: 'POST', body: JSON.stringify(body) }).then(function (r) {
        var d = r.body && (r.body.data || r.body);
        if (!r.ok || !d || !d.referenceNo) return failed(r, 'Submitting the application');
        $('#join-app').innerHTML = '<div class="join-done" role="status"><span class="pill p-green">' + (d.alreadyApplied ? 'Already received' : 'Application received') + '</span>' +
          '<h2 style="font-size:28px">' + (d.alreadyApplied ? 'You have already applied' : 'Thank you for applying') + '</h2><p style="margin:0;color:var(--muted)">Your reference number</p><div class="ref">' + esc(d.referenceNo) + '</div>' +
          '<p style="max-width:560px;margin:0;color:var(--muted)">' + (d.alreadyApplied ? 'We already have an application from this mobile number and our team is working on it.' : 'Please note it down.') +
          ' Our franchise team will call you within 2–3 working days. Keep the reference number handy when you contact us.</p>' +
          '<p class="dev-btns" style="justify-content:center"><a class="btn btn--line" href="tel:+919371121219">Call +91 93711 21219</a><a class="btn btn--soft" href="mailto:info@occpllogistics.com?subject=' + encodeURIComponent('Franchise application ' + d.referenceNo) + '">Email us</a></p></div>';
        $('#apply').scrollIntoView({ behavior: 'smooth', block: 'start' });
      }).catch(function () { failed(null, 'Submitting the application'); })
        .then(function () { jbusy = false; if (document.body.contains(btn)) { btn.disabled = false; btn.textContent = 'Submit application'; } });
    });

    pinRow();
  }

})();
