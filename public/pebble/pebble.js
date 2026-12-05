/* Pebble: Coreguard's website assistant.
 * Phone verification by Firebase SMS OTP, answers by Claude through /api/pebble/*.
 * Config lives in pebble-config.js (loaded first). Pebble stays hidden until it is filled in.
 */
(function () {
  'use strict';
  var CFG = window.PEBBLE_CONFIG || {};
  var FB = CFG.firebase || {};
  if (!FB.apiKey || !FB.projectId || window.__pebble) return;
  window.__pebble = true;

  var FB_VER = '10.14.1';
  var WA = '919819330556';
  var WA_TXT = '+91 98193 30556';
  var KEY = 'pebble.v1';
  var CHIPS = [
    'My terrace leaks every monsoon',
    'Epoxy or PU for a showroom floor?',
    'Is permeable paving right for my driveway?',
    'What is microcement?',
    'Basement walls have white salt marks'
  ];
  // sr: speech-recognition locale for the mic.
  var LANGS = [
    { c: '', n: 'Any language', sr: 'en-IN' }, { c: 'en', n: 'English', sr: 'en-IN' }, { c: 'hi', n: 'हिंदी', sr: 'hi-IN' },
    { c: 'mr', n: 'मराठी', sr: 'mr-IN' }, { c: 'te', n: 'తెలుగు', sr: 'te-IN' }, { c: 'ta', n: 'தமிழ்', sr: 'ta-IN' },
    { c: 'kn', n: 'ಕನ್ನಡ', sr: 'kn-IN' }, { c: 'gu', n: 'ગુજરાતી', sr: 'gu-IN' }, { c: 'bn', n: 'বাংলা', sr: 'bn-IN' },
    { c: 'ml', n: 'മലയാളം', sr: 'ml-IN' }, { c: 'pa', n: 'ਪੰਜਾਬੀ', sr: 'pa-IN' }, { c: 'ur', n: 'اردو', sr: 'ur-IN' }
  ];
  // Greetings Pebble cycles through while waiting to be noticed: [headline, line].
  var HOOK = {
    '/building-protection.html': 'Seeing damp patches or leaks? I can help you understand why.',
    '/designed-surfaces.html': 'Epoxy, microcement or terrazzo? Ask me which suits your space.',
    '/permeable-surfaces.html': 'Wondering if a permeable driveway suits your site? Ask me.'
  };
  var GREETS = [
    ['Namaste! I’m Pebble.', HOOK[location.pathname] || 'Planning a floor, fixing a leak or paving a path? Ask me.'],
    ['नमस्ते!', 'मुझसे कुछ भी पूछिए।'],
    ['नमस्कार!', 'मला काहीही विचारा.'],
    ['నమస్కారం!', 'నన్ను ఏదైనా అడగండి.'],
    ['வணக்கம்!', 'என்னிடம் எதையும் கேளுங்கள்.'],
    ['Type or speak.', 'English, हिंदी, मराठी, తెలుగు and more. Tap me!']
  ];
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var TAGS = [
    [/leak|seep|damp|waterproof|terrace|roof|bathroom|basement|podium|joint|monsoon|salt|efflorescence|parking deck|टपक|गळती|सीलन/i, 'Building protection'],
    [/floor|epoxy|\bpu\b|microcement|terrazzo|quartz|flake|polished|wall finish|showroom|tile/i, 'Designed surfaces'],
    [/permeable|driveway|pathway|path\b|resin|outdoor|landscape|paving|garden/i, 'Permeable surfaces'],
    [/price|cost|rate|quote|budget|sq ?ft|kitna|किती|कितना/i, 'Wants a quote'],
    [/home|flat|apartment|villa|bungalow|house|ghar|घर/i, 'Residential'],
    [/office|hotel|restaurant|showroom|factory|warehouse|hospital|school|commercial/i, 'Commercial']
  ];

  /* ---------- state (kept for this browser tab, across pages) ---------- */
  var st = load() || { step: 'intro', name: '', phone: '', session: '', vphone: '', msgs: [], qs: [], tags: [], summarised: 0, callback: false, open: false };
  var confirmation = null, fbReady = null, busy = false, verifier = null, resendAt = 0, tick = 0;
  function load() { try { return JSON.parse(sessionStorage.getItem(KEY)); } catch (e) { return null; } }
  function save() { try { sessionStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* private mode */ } }

  /* ---------- DOM helpers ---------- */
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function $(s) { return root.querySelector(s); }

  var SVG = '<svg viewBox="0 0 120 140" aria-hidden="true" focusable="false"><ellipse cx="60" cy="136" rx="32" ry="3.5" fill="#000" opacity=".18"/><rect x="38" y="116" width="18" height="15" rx="6" fill="#202326"/><rect x="64" y="116" width="18" height="15" rx="6" fill="#202326"/><rect class="pb-arm" x="101" y="62" width="10" height="28" rx="5" fill="#dbd4c8"/><rect x="9" y="84" width="10" height="24" rx="5" fill="#dbd4c8"/><path d="M60 40c26 0 44 18 44 44s-18 40-44 40-44-14-44-40 18-44 44-44z" fill="#ebe6de" stroke="#b9b0a3" stroke-width="1.5"/><circle cx="28" cy="100" r="3" fill="#8a8277"/><circle cx="90" cy="102" r="3.5" fill="#b07a4a"/><circle cx="42" cy="112" r="2.2" fill="#3a3e43"/><circle cx="78" cy="114" r="2.4" fill="#3f9fcb"/><circle cx="96" cy="84" r="2" fill="#d63b25"/><circle cx="24" cy="78" r="2.2" fill="#b07a4a"/><circle cx="60" cy="116" r="2" fill="#8a8277"/><path d="M20 54Q22 18 60 16q38 2 40 38z" fill="#e8a032"/><rect x="55" y="17" width="10" height="36" rx="4" fill="#f2b955"/><rect x="12" y="50" width="96" height="10" rx="5" fill="#b97b1e"/><circle cx="46" cy="80" r="8" fill="#fff"/><circle cx="74" cy="80" r="8" fill="#fff"/><circle class="pb-eye" cx="47" cy="81" r="4.2" fill="#131416"/><circle class="pb-eye" cx="75" cy="81" r="4.2" fill="#131416"/><path class="pb-mouth" d="M51 96Q60 103 69 96" stroke="#131416" stroke-width="3.5" fill="none" stroke-linecap="round"/><circle cx="36" cy="92" r="4" fill="#d63b25" opacity=".22"/><circle cx="84" cy="92" r="4" fill="#d63b25" opacity=".22"/></svg>';

  /* ---------- styles ---------- */
  var css = '' +
    '#pebble{--pk:#131416;--pp:#fbfaf7;--pm:#5d5852;--pl:rgba(19,20,22,.14);--ps:#ebe6de;--pr:#d63b25;font-family:Geist,system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--pk);font-size:15px;line-height:1.5}' +
    '#pebble *{box-sizing:border-box}' +
    '#pebble .pb-mono{font-family:"Geist Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.1em;text-transform:uppercase}' +
    '#pebble .pb-launch{position:fixed;right:18px;bottom:18px;z-index:55;display:flex;align-items:flex-end;gap:6px;background:none;border:0;padding:0;cursor:pointer;color:var(--pk)}' +
    '#pebble .pb-launch svg{width:84px;height:98px;filter:drop-shadow(0 10px 14px rgba(0,0,0,.28));animation:pb-bob 3.2s ease-in-out infinite}' +
    '#pebble .pb-say{position:relative;background:var(--pp);border:1px solid var(--pk);padding:9px 34px 9px 12px;font-size:14px;max-width:220px;margin-bottom:64px;text-align:left;box-shadow:0 10px 24px -14px rgba(0,0,0,.45)}' +
    '#pebble .pb-say b{display:block;font-weight:600}' +
    '#pebble .pb-sayx{position:absolute;top:2px;right:2px;width:28px;height:28px;border:0;background:none;cursor:pointer;font-size:16px;color:var(--pm)}' +
    '#pebble .pb-panel{position:fixed;right:18px;bottom:18px;z-index:61;width:min(400px,calc(100vw - 36px));height:min(640px,calc(100vh - 100px));background:var(--pp);border:1px solid var(--pk);display:flex;flex-direction:column;box-shadow:0 30px 70px -24px rgba(0,0,0,.5)}' +
    '#pebble .pb-head{display:flex;align-items:center;gap:10px;padding:10px 10px 10px 12px;background:#0e0f10;color:#f4f1ec}' +
    '#pebble .pb-head svg{width:44px;height:52px;flex:none}' +
    '#pebble .pb-head b{display:block;font-size:17px;font-weight:600;letter-spacing:-.02em}' +
    '#pebble .pb-head small{display:block;color:#b9b0a3}' +
    '#pebble .pb-x{margin-left:auto;width:44px;height:44px;border:1px solid rgba(236,231,222,.2);background:none;color:inherit;font-size:22px;line-height:1;cursor:pointer;flex:none}' +
    '#pebble .pb-body{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:10px}' +
    '#pebble form.pb-form{display:flex;flex-direction:column;gap:14px;margin:4px 0 0}' +
    '#pebble .pb-form label{display:flex;flex-direction:column;gap:4px;color:var(--pm)}' +
    '#pebble .pb-form input[type=text],#pebble .pb-form input[type=tel]{font:inherit;font-size:17px;padding:8px 0 10px;border:0;border-bottom:1px solid var(--pl);background:transparent;color:var(--pk);border-radius:0;outline:none;width:100%}' +
    '#pebble .pb-form input:focus{border-bottom-color:var(--pk)}' +
    '#pebble .pb-tel{display:flex;gap:10px;align-items:baseline}#pebble .pb-tel span{font-size:17px;color:var(--pk)}' +
    '#pebble .pb-otp{letter-spacing:.5em;font-size:24px!important;text-align:center}' +
    '#pebble .pb-chk{flex-direction:row!important;gap:10px!important;font-size:13.5px;align-items:flex-start}' +
    '#pebble .pb-chk input{width:20px;height:20px;margin:1px 0 0;accent-color:var(--pk);flex:none}' +
    '#pebble .pb-chk a{color:var(--pk)}' +
    '#pebble .pb-err{color:var(--pr);font-size:13.5px;min-height:1.2em;margin:0}' +
    '#pebble .pb-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:48px;padding:0 18px;border:1px solid var(--pk);background:var(--pk);color:#f4f1ec;cursor:pointer;font-family:"Geist Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.1em;text-transform:uppercase}' +
    '#pebble .pb-btn:disabled{opacity:.5;cursor:default}' +
    '#pebble .pb-btn.pb-ghost{background:transparent;color:var(--pk)}' +
    '#pebble .pb-row{display:flex;justify-content:space-between;gap:8px}' +
    '#pebble .pb-link{background:none;border:0;padding:0 2px;min-height:44px;cursor:pointer;color:var(--pk);text-decoration:underline;font:inherit;font-size:14px}' +
    '#pebble .pb-link:disabled{color:var(--pm);text-decoration:none;cursor:default}' +
    '#pebble .pb-m{max-width:88%;padding:9px 12px;white-space:pre-wrap;overflow-wrap:anywhere}' +
    '#pebble .pb-b{background:var(--ps);align-self:flex-start}' +
    '#pebble .pb-u{background:#202326;color:#f4f1ec;align-self:flex-end}' +
    '#pebble .pb-note{font-size:12.5px;color:var(--pm);align-self:center;text-align:center}' +
    '#pebble .pb-chips{display:flex;gap:8px;overflow-x:auto;padding:0 12px 10px;flex:none;scrollbar-width:thin}' +
    '#pebble .pb-chips button{flex:none;border:1px solid var(--pl);background:transparent;color:var(--pk);padding:0 12px;height:40px;font:inherit;font-size:13.5px;cursor:pointer}' +
    '#pebble .pb-chips button:hover{border-color:var(--pk)}' +
    '#pebble .pb-chips .pb-cb{border-color:var(--pr);color:var(--pr)}' +
    '#pebble .pb-send{display:flex;gap:8px;padding:10px 12px;border-top:1px solid var(--pl);flex:none}' +
    '#pebble .pb-send input{flex:1;font:inherit;font-size:16px;padding:0 12px;height:48px;border:1px solid var(--pl);background:#fff;color:var(--pk);border-radius:0;outline:none}' +
    '#pebble .pb-send input:focus{border-color:var(--pk)}' +
    '#pebble .pb-send .pb-btn{width:48px;padding:0}' +
    '#pebble .pb-foot{font-size:11.5px;color:var(--pm);padding:0 12px 9px;text-align:center;flex:none}' +
    '#pebble :focus-visible{outline:2px solid var(--pr);outline-offset:2px}' +
    '#pebble .pb-eye{transform-box:fill-box;transform-origin:center;animation:pb-blink 4.8s infinite}' +
    '#pebble .pb-arm{transform-box:fill-box;transform-origin:50% 100%;animation:pb-wave 3s ease-in-out infinite}' +
    '#pebble .pb-talk .pb-mouth{transform-box:fill-box;transform-origin:center;animation:pb-talk .2s infinite alternate}' +
    '@keyframes pb-bob{50%{transform:translateY(-5px)}}' +
    '@keyframes pb-blink{0%,94%,100%{transform:scaleY(1)}96%{transform:scaleY(.1)}}' +
    '@keyframes pb-wave{0%,62%,100%{transform:rotate(0)}72%,90%{transform:rotate(-24deg)}81%{transform:rotate(14deg)}}' +
    '@keyframes pb-talk{to{transform:scaleY(2.3)}}' +
    '#pebble .pb-hop svg{animation:pb-hop .9s cubic-bezier(.3,.7,.4,1)}' +
    '@keyframes pb-hop{0%{transform:translateY(0) scale(1,1)}12%{transform:translateY(2px) scale(1.08,.9)}40%{transform:translateY(-26px) scale(.95,1.06) rotate(-4deg)}62%{transform:translateY(0) scale(1.06,.93)}78%{transform:translateY(-7px) scale(1,1) rotate(2deg)}100%{transform:translateY(0) scale(1,1)}}' +
    '#pebble .pb-say{transition:opacity .25s}#pebble .pb-say.pb-fade{opacity:0}' +
    '#pebble .pb-launch:hover svg{animation:pb-hop .9s cubic-bezier(.3,.7,.4,1)}' +
    '#pebble .pb-lang{display:flex;align-items:center;gap:8px;padding:6px 12px;border-bottom:1px solid var(--pl);flex:none;font-size:13px;color:var(--pm)}' +
    '#pebble .pb-lang select{flex:1;min-width:0;font:inherit;font-size:14px;color:var(--pk);background:transparent;border:0;border-bottom:1px solid var(--pl);padding:6px 0;border-radius:0;cursor:pointer}' +
    '#pebble .pb-mic{width:48px;height:48px;flex:none;border:1px solid var(--pk);background:transparent;color:var(--pk);cursor:pointer;display:flex;align-items:center;justify-content:center}' +
    '#pebble .pb-mic.pb-on{background:var(--pr);border-color:var(--pr);color:#fff;animation:pb-pulse 1.2s ease-in-out infinite}' +
    '@keyframes pb-pulse{50%{box-shadow:0 0 0 6px rgba(214,59,37,.2)}}' +
    '#pebble .pb-listen .pb-head svg{animation:pb-bob 1s ease-in-out infinite}' +
    '@media (max-width:700px){#pebble .pb-launch{bottom:68px;right:10px}#pebble .pb-launch svg{width:68px;height:80px}#pebble .pb-say{margin-bottom:52px;max-width:190px}' +
    '#pebble .pb-panel{inset:0;width:auto;height:auto;border:0;z-index:70}}' +
    '@media (prefers-reduced-motion:reduce){#pebble *{animation:none!important}}' +
    '#pebble-recaptcha{position:fixed;left:-9999px;bottom:0}';

  var style = el('style'); style.textContent = css; document.head.appendChild(style);
  var root = el('div'); root.id = 'pebble'; document.body.appendChild(root);
  var rc = el('div'); rc.id = 'pebble-recaptcha'; document.body.appendChild(rc);

  /* ---------- launcher ---------- */
  var launch = el('button', 'pb-launch'); launch.type = 'button';
  launch.setAttribute('aria-label', 'Open Pebble, the Coreguard assistant');
  var say = el('span', 'pb-say');
  var sayB = el('b'), sayT = el('span');
  say.appendChild(sayB); say.appendChild(sayT);
  var sayx = el('span', 'pb-sayx', '×'); sayx.setAttribute('role', 'button'); sayx.setAttribute('aria-label', 'Hide message');
  say.appendChild(sayx);
  launch.appendChild(say);
  launch.insertAdjacentHTML('beforeend', SVG);
  root.appendChild(launch);
  say.style.display = 'none';
  var sayHidden = false; try { sayHidden = sessionStorage.getItem(KEY + '.say') === '0'; } catch (e) {}
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var gi = 0, hops = 0, hopT = 0;
  function greet(i) { sayB.textContent = GREETS[i][0]; sayT.textContent = ' ' + GREETS[i][1]; }
  function hop() {
    if (st.open) return;
    if (!reduced) { launch.classList.remove('pb-hop'); void launch.offsetWidth; launch.classList.add('pb-hop'); }
    if (!sayHidden) {
      say.classList.add('pb-fade');
      setTimeout(function () { greet(gi); gi = (gi + 1) % GREETS.length; say.style.display = ''; say.classList.remove('pb-fade'); }, hops ? 250 : 0);
    }
    hops++;
    // Lively at first, then calmer: every 7s for the first round of greetings, then every 25s.
    hopT = setTimeout(hop, hops < GREETS.length ? 7000 : 25000);
  }
  if (!st.open) hopT = setTimeout(hop, 2500);
  sayx.addEventListener('click', function (e) { e.stopPropagation(); sayHidden = true; say.style.display = 'none'; try { sessionStorage.setItem(KEY + '.say', '0'); } catch (err) {} });
  launch.addEventListener('click', function () { clearTimeout(hopT); st.open = true; save(); render(); });

  var panel = el('div', 'pb-panel'); panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Pebble, Coreguard assistant');
  root.appendChild(panel);

  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && st.open) close(); });
  function close() { stopMic(); st.open = false; save(); render(); launch.focus(); clearTimeout(hopT); hopT = setTimeout(hop, 25000); }

  /* ---------- Firebase (loaded on first use) ---------- */
  function script(src) {
    return new Promise(function (res, rej) { var s = document.createElement('script'); s.src = src; s.async = true; s.onload = res; s.onerror = function () { rej(new Error('load')); }; document.head.appendChild(s); });
  }
  function firebaseReady() {
    if (fbReady) return fbReady;
    var base = 'https://www.gstatic.com/firebasejs/' + FB_VER + '/';
    fbReady = script(base + 'firebase-app-compat.js').then(function () { return script(base + 'firebase-auth-compat.js'); }).then(function () {
      var app = window.firebase.apps.length ? window.firebase.app() : window.firebase.initializeApp(FB);
      var auth = app.auth(); auth.languageCode = 'en';
      return auth;
    });
    fbReady.catch(function () { fbReady = null; });
    return fbReady;
  }
  function getVerifier() {
    if (!verifier) verifier = new window.firebase.auth.RecaptchaVerifier('pebble-recaptcha', { size: 'invisible' });
    return verifier;
  }
  function fbError(e) {
    var c = (e && e.code) || '';
    if (c === 'auth/invalid-phone-number') return 'That mobile number doesn’t look right.';
    if (c === 'auth/too-many-requests' || c === 'auth/quota-exceeded') return 'Too many attempts. Please try again later, or WhatsApp us on ' + WA_TXT + '.';
    if (c === 'auth/invalid-verification-code') return 'That code doesn’t match. Please check the SMS.';
    if (c === 'auth/code-expired') return 'That code has expired. Tap “Resend code”.';
    if (c === 'auth/captcha-check-failed' || c === 'auth/network-request-failed') return 'We couldn’t reach the verification service. Check your connection and try again.';
    return 'Something went wrong sending the code. Please try again, or WhatsApp us on ' + WA_TXT + '.';
  }

  /* ---------- render ---------- */
  function render() {
    launch.style.display = st.open ? 'none' : '';
    panel.style.display = st.open ? '' : 'none';
    clearInterval(tick);
    if (!st.open) return;
    say.style.display = 'none';
    panel.textContent = '';

    var head = el('div', 'pb-head');
    head.insertAdjacentHTML('beforeend', SVG);
    var t = el('div'); t.appendChild(el('b', null, 'Pebble'));
    t.appendChild(el('small', null, st.step === 'chat' ? 'Coreguard assistant · verified ' + mask(st.vphone) : 'Coreguard assistant'));
    head.appendChild(t);
    var x = el('button', 'pb-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = close;
    head.appendChild(x);
    panel.appendChild(head);

    var lb = el('label', 'pb-lang'); lb.appendChild(el('span', 'pb-mono', 'Talk in'));
    var sel = el('select'); sel.setAttribute('aria-label', 'Language');
    LANGS.forEach(function (L) { var o = el('option', null, L.n); o.value = L.c; if ((st.lang || '') === L.c) o.selected = true; sel.appendChild(o); });
    sel.onchange = function () {
      st.lang = sel.value; save();
      if (st.step === 'chat') {
        var L = langObj();
        addMsg('n', L.c ? 'Pebble will reply in ' + L.n + '.' + (SR ? ' Tap the mic to speak.' : '') : 'Pebble will reply in whichever language you use.');
      }
    };
    lb.appendChild(sel); panel.appendChild(lb);

    if (st.step === 'intro') renderIntro();
    else if (st.step === 'otp') renderOtp();
    else renderChat();
  }
  function langObj() { for (var i = 0; i < LANGS.length; i++) if (LANGS[i].c === (st.lang || '')) return LANGS[i]; return LANGS[0]; }
  function mask(p) { p = String(p || '').replace(/^\+91/, ''); return p ? '+91 ' + p.slice(0, 2) + '••••••' + p.slice(-2) : ''; }

  function renderIntro() {
    var body = el('div', 'pb-body'); panel.appendChild(body);
    body.appendChild(el('div', 'pb-m pb-b', 'Namaste! I’m Pebble, Coreguard’s assistant. Dreaming up a new floor? Worried about a leak or damp wall? Planning a driveway? Tell me about it.\n\nType or speak in English, हिंदी, मराठी, తెలుగు, தமிழ் or your own language. First, a quick one-time check of your mobile number.'));
    var f = el('form', 'pb-form'); f.noValidate = true;
    var l1 = el('label'); l1.appendChild(el('span', 'pb-mono', 'Your name'));
    var nm = el('input'); nm.type = 'text'; nm.autocomplete = 'name'; nm.value = st.name; nm.maxLength = 60; l1.appendChild(nm);
    var l2 = el('label'); l2.appendChild(el('span', 'pb-mono', 'Mobile number'));
    var tel = el('div', 'pb-tel'); tel.appendChild(el('span', null, '+91'));
    var ph = el('input'); ph.type = 'tel'; ph.inputMode = 'numeric'; ph.autocomplete = 'tel-national'; ph.maxLength = 10; ph.placeholder = '98XXXXXXXX'; ph.value = st.phone; tel.appendChild(ph); l2.appendChild(tel);
    var l3 = el('label', 'pb-chk'); var cs = el('input'); cs.type = 'checkbox';
    var cst = el('span'); cst.appendChild(document.createTextNode('Coreguard may contact me about my enquiry. I have read the '));
    var a = el('a', null, 'privacy notice'); a.href = '/privacy.html'; a.target = '_blank'; a.rel = 'noopener'; cst.appendChild(a); cst.appendChild(document.createTextNode('.'));
    l3.appendChild(cs); l3.appendChild(cst);
    var err = el('p', 'pb-err'); err.setAttribute('role', 'alert');
    var go = el('button', 'pb-btn', 'Send code'); go.type = 'submit';
    var small = el('p', 'pb-note', 'We’ll send a 6-digit code by SMS. Prefer not to? WhatsApp us on ' + WA_TXT + '.');
    [l1, l2, l3, err, go, small].forEach(function (n) { f.appendChild(n); });
    body.appendChild(f);
    f.addEventListener('input', function () { err.textContent = ''; });
    f.onsubmit = function (e) {
      e.preventDefault();
      st.name = nm.value.trim(); st.phone = ph.value.replace(/\D/g, '').slice(-10); save();
      if (st.name.length < 2) { err.textContent = 'Please enter your name.'; nm.focus(); return; }
      if (!/^[6-9]\d{9}$/.test(st.phone)) { err.textContent = 'Please enter a 10-digit Indian mobile number.'; ph.focus(); return; }
      if (!cs.checked) { err.textContent = 'Please tick the box so the team can contact you.'; return; }
      go.disabled = true; go.textContent = 'Sending…'; err.textContent = '';
      sendCode().then(function () { st.step = 'otp'; save(); render(); }, function (e2) { go.disabled = false; go.textContent = 'Send code'; err.textContent = fbError(e2); });
    };
    setTimeout(function () { (st.name ? ph : nm).focus(); }, 30);
  }

  function sendCode() {
    return firebaseReady().then(function (auth) {
      auth.languageCode = st.lang || 'en'; // SMS text in the chosen language where Firebase supports it
      return auth.signInWithPhoneNumber('+91' + st.phone, getVerifier());
    }).then(function (c) { confirmation = c; resendAt = Date.now() + 30000; }, function (e) {
      try { if (verifier) { verifier.clear(); verifier = null; } } catch (x) {}
      throw e;
    });
  }

  function renderOtp() {
    if (!confirmation) { st.step = 'intro'; save(); return render(); } // page changed mid-way: start again
    var body = el('div', 'pb-body'); panel.appendChild(body);
    body.appendChild(el('div', 'pb-m pb-b', 'I’ve sent a 6-digit code by SMS to ' + mask(st.phone) + '. Enter it below.'));
    var f = el('form', 'pb-form'); f.noValidate = true;
    var l = el('label'); l.appendChild(el('span', 'pb-mono', 'Code'));
    var oc = el('input', 'pb-otp'); oc.type = 'text'; oc.inputMode = 'numeric'; oc.autocomplete = 'one-time-code'; oc.maxLength = 6; l.appendChild(oc);
    var err = el('p', 'pb-err'); err.setAttribute('role', 'alert');
    var go = el('button', 'pb-btn', 'Verify'); go.type = 'submit';
    var row = el('div', 'pb-row');
    var rs = el('button', 'pb-link', 'Resend code'); rs.type = 'button';
    var ch = el('button', 'pb-link', 'Change number'); ch.type = 'button';
    row.appendChild(rs); row.appendChild(ch);
    [l, err, go, row].forEach(function (n) { f.appendChild(n); });
    body.appendChild(f);
    function upd() { var s = Math.ceil((resendAt - Date.now()) / 1000); rs.disabled = s > 0; rs.textContent = s > 0 ? 'Resend in ' + s + 's' : 'Resend code'; }
    upd(); tick = setInterval(upd, 1000);
    rs.onclick = function () { rs.disabled = true; sendCode().then(function () { err.textContent = 'A new code is on its way.'; upd(); }, function (e) { err.textContent = fbError(e); upd(); }); };
    ch.onclick = function () { confirmation = null; st.step = 'intro'; save(); render(); };
    oc.addEventListener('input', function () { oc.value = oc.value.replace(/\D/g, '').slice(0, 6); if (oc.value.length === 6) f.requestSubmit ? f.requestSubmit() : go.click(); });
    f.onsubmit = function (e) {
      e.preventDefault();
      if (busy) return;
      if (!/^\d{6}$/.test(oc.value)) { err.textContent = 'Enter the 6-digit code.'; return; }
      busy = true; go.disabled = true; go.textContent = 'Checking…'; err.textContent = '';
      confirmation.confirm(oc.value).then(function (cred) { return cred.user.getIdToken(); }).then(function (idToken) {
        return api('session', { idToken: idToken, name: st.name, consent: true, page: location.pathname });
      }).then(function (r) {
        busy = false;
        if (!r || !r.session) throw { pebble: r && r.error };
        st.session = r.session; st.vphone = r.phone; st.step = 'chat';
        st.msgs = [{ r: 'b', t: 'Thanks, ' + st.name.split(' ')[0] + '! You’re all set. So, tell me: what’s going on with your space? A floor you’re imagining, a patch of damp that won’t go away, an outdoor area to redo? Describe it in your own words' + (SR ? ', or tap the mic and just talk.' : '.') }];
        save(); render();
        firebaseReady().then(function (auth) { auth.signOut(); });
      }).catch(function (e2) {
        busy = false; go.disabled = false; go.textContent = 'Verify';
        err.textContent = e2 && e2.code ? fbError(e2) : 'Verified, but Pebble couldn’t start a chat. Please try again, or WhatsApp us on ' + WA_TXT + '.';
      });
    };
    setTimeout(function () { oc.focus(); }, 30);
  }

  function renderChat() {
    var log = el('div', 'pb-body'); log.setAttribute('aria-live', 'polite'); panel.appendChild(log);
    st.msgs.forEach(function (m) { log.appendChild(el('div', 'pb-m ' + (m.r === 'u' ? 'pb-u' : m.r === 'n' ? 'pb-note' : 'pb-b'), m.t)); });
    var chips = el('div', 'pb-chips');
    if (!st.callback) { var cb = el('button', 'pb-cb', 'Request a callback'); cb.type = 'button'; cb.onclick = callback; chips.appendChild(cb); }
    var wa = el('button', null, 'Send photos on WhatsApp'); wa.type = 'button';
    wa.onclick = function () { window.open('https://wa.me/' + WA + '?text=' + encodeURIComponent('Hi Coreguard, I’m ' + st.name + '. I was chatting with Pebble on your website. Sharing photos of my site:'), '_blank', 'noopener'); };
    chips.appendChild(wa);
    if (st.qs.length < 2) CHIPS.forEach(function (c) { var b = el('button', null, c); b.type = 'button'; b.onclick = function () { ask(c); }; chips.appendChild(b); });
    panel.appendChild(chips);
    var f = el('form', 'pb-send');
    var q = el('input'); q.type = 'text'; q.placeholder = 'Ask Pebble…'; q.setAttribute('aria-label', 'Your question'); q.maxLength = 1500; q.autocomplete = 'off';
    var s = el('button', 'pb-btn'); s.type = 'submit'; s.setAttribute('aria-label', 'Send');
    s.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11.5 21 3l-7 18-2.6-7.4z" fill="currentColor"/></svg>';
    f.appendChild(q);
    if (SR) {
      var mic = el('button', 'pb-mic'); mic.type = 'button'; mic.setAttribute('aria-label', 'Speak your question');
      mic.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>';
      mic.onclick = function () { rec ? stopMic() : startMic(q, mic); };
      f.appendChild(mic);
    }
    f.appendChild(s); panel.appendChild(f);
    panel.appendChild(el('div', 'pb-foot', 'Pebble can make mistakes. Final specifications come from a Coreguard site assessment.'));
    f.onsubmit = function (e) { e.preventDefault(); stopMic(); var v = q.value.trim(); if (v) { q.value = ''; ask(v); } };
    log.scrollTop = log.scrollHeight;
    setTimeout(function () { q.focus(); }, 30);
    // A gentle nudge if the visitor opens the chat but doesn't start.
    clearTimeout(nudgeT);
    if (!st.qs.length && !st.nudged) nudgeT = setTimeout(function () {
      if (st.qs.length || !st.open || st.step !== 'chat' || busy || q.value) return;
      st.nudged = true;
      addMsg('b', 'Not sure where to start? You could say something like “the wall behind my bathroom has damp patches” or “I want a seamless floor for my living room”. Any language is fine.');
      save();
    }, 20000);
  }

  /* ---------- voice input (Chrome, Edge, Android, Safari) ---------- */
  var rec = null, nudgeT = 0;
  function startMic(input, btn) {
    try {
      rec = new SR();
      rec.lang = langObj().sr; rec.interimResults = true; rec.continuous = false;
      var base = input.value ? input.value.trim() + ' ' : '', finalText = '';
      rec.onresult = function (e) {
        var interim = '';
        for (var i = e.resultIndex; i < e.results.length; i++) {
          if (e.results[i].isFinal) finalText += e.results[i][0].transcript; else interim += e.results[i][0].transcript;
        }
        input.value = base + finalText + interim;
      };
      rec.onerror = function (e) {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') addMsg('n', 'Microphone access is blocked. Allow it in your browser, or type instead.');
        else if (e.error === 'no-speech') addMsg('n', 'I didn’t catch that. Tap the mic and try again.');
      };
      rec.onend = function () {
        btn.classList.remove('pb-on'); panel.classList.remove('pb-listen'); rec = null;
        var v = input.value.trim();
        if (finalText && v) { input.value = ''; ask(v); }
      };
      rec.start();
      btn.classList.add('pb-on'); panel.classList.add('pb-listen');
      if (!st.lang && !st.micTip) { st.micTip = true; save(); addMsg('n', 'Listening in English. To speak another language, choose it in “Talk in” above.'); }
    } catch (err) { rec = null; addMsg('n', 'Voice input isn’t available in this browser. Please type instead.'); }
  }
  function stopMic() { if (rec) { try { rec.stop(); } catch (e) {} } }
  function logEl() { return panel.querySelector('.pb-body'); }
  function addMsg(r, t) {
    var m = { r: r, t: t }; st.msgs.push(m);
    var n = el('div', 'pb-m ' + (r === 'u' ? 'pb-u' : r === 'n' ? 'pb-note' : 'pb-b'), t);
    var l = logEl(); if (l) { l.appendChild(n); l.scrollTop = l.scrollHeight; }
    return { m: m, n: n };
  }
  function tagIt(q) { TAGS.forEach(function (p) { if (p[0].test(q) && st.tags.indexOf(p[1]) < 0) st.tags.push(p[1]); }); }

  function ask(q) {
    if (busy || !st.session) return;
    busy = true;
    addMsg('u', q); st.qs.push(q); tagIt(q); save();
    var history = st.msgs.filter(function (m) { return m.r === 'u' || m.r === 'b'; }).slice(1).map(function (m) { return { role: m.r === 'u' ? 'user' : 'assistant', content: m.t }; });
    var b = addMsg('b', '…');
    panel.classList.add('pb-talk');
    fetch('/api/pebble/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: st.session, messages: history, lang: st.lang || '' }) })
      .then(function (r) {
        if (r.status === 401) throw { kind: 'session' };
        if (r.status === 429) throw { kind: 'limit' };
        if (!r.ok || !r.body) throw { kind: 'other' };
        var reader = r.body.getReader(), dec = new TextDecoder(), text = '';
        function pump() {
          return reader.read().then(function (x) {
            if (x.done) return text;
            text += dec.decode(x.value, { stream: true });
            b.n.textContent = text.replace(/\*\*/g, '');
            var l = logEl(); if (l) l.scrollTop = l.scrollHeight;
            return pump();
          });
        }
        return pump();
      })
      .then(function (text) {
        text = (text || '').replace(/\*\*/g, '').trim();
        if (!text) throw { kind: 'other' };
        b.m.t = text; b.n.textContent = text; done();
      })
      .catch(function (e) {
        var msg = e && e.kind === 'limit' ? 'That’s all I can answer in one go. The team would be glad to help directly: tap “Request a callback” or WhatsApp ' + WA_TXT + '.'
          : e && e.kind === 'session' ? 'Your session has ended. Please verify your number again to keep chatting.'
          : 'Sorry, I couldn’t answer just now. Please try again, or WhatsApp us on ' + WA_TXT + '.';
        b.m.t = msg; b.n.textContent = msg;
        if (e && e.kind === 'session') { st.session = ''; st.step = 'intro'; }
        done(e && e.kind === 'session');
      });
    function done(rerender) { busy = false; panel.classList.remove('pb-talk'); save(); if (rerender || st.qs.length === 2) render(); }
  }

  function callback() {
    if (st.callback) return;
    st.callback = true; save();
    api('lead', { session: st.session, event: 'callback', questions: st.qs, tags: st.tags, page: location.pathname }).then(function (r) {
      if (r && r.ok) {
        addMsg('b', 'Done. I’ve asked the Coreguard team to call you on ' + mask(st.vphone) + '. They’re available Monday to Saturday, 10:00 to 18:00. If you have photos of the area, sending them on WhatsApp ' + WA_TXT + ' helps them prepare.');
      } else {
        st.callback = false;
        addMsg('b', 'I couldn’t pass that on just now. Please call or WhatsApp ' + WA_TXT + ' and the team will help.');
      }
      save(); render();
    });
  }

  /* ---------- conversation summary when the visitor leaves ---------- */
  function summarise() {
    if (!st.session || st.qs.length <= st.summarised) return;
    var body = JSON.stringify({ session: st.session, event: 'summary', questions: st.qs, tags: st.tags, page: location.pathname });
    var ok = false;
    try { ok = navigator.sendBeacon && navigator.sendBeacon('/api/pebble/lead', new Blob([body], { type: 'text/plain' })); } catch (e) { ok = false; }
    if (!ok) { try { fetch('/api/pebble/lead', { method: 'POST', body: body, keepalive: true, headers: { 'content-type': 'application/json' } }); } catch (e) {} }
    st.summarised = st.qs.length; save();
  }
  window.addEventListener('pagehide', summarise);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') summarise(); });

  function api(path, data) {
    return fetch('/api/pebble/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
      .then(function (r) { return r.json().catch(function () { return { error: 'http_' + r.status }; }); })
      .catch(function () { return { error: 'network' }; });
  }

  if (st.step === 'otp') { st.step = 'intro'; save(); } // an OTP in progress can't survive a page change
  render();
})();
