// Styles and script added after the static files in public/ were last published. They are served by
// the Worker itself (inline <style>, /x.js) so a code-only deploy carries them; public/ is unchanged.

export const EXTRA_CSS = `
.opts{border:0;padding:0;margin:0;display:grid;gap:8px}
.opts legend{font-family:var(--head,inherit);font-size:.78rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);padding:0;margin-bottom:6px}
.opts .row{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.opts label{display:flex;align-items:center;justify-content:center;text-align:center;min-height:46px;padding:6px 8px;border:1px solid var(--line-2);border-radius:8px;background:var(--bg-2);font-size:.92rem;cursor:pointer;position:relative}
.opts input{position:absolute;opacity:0;inset:0;width:100%;height:100%;margin:0;cursor:pointer;min-height:0}
.opts label:has(input:checked){border-color:var(--blue);background:rgba(20,136,255,.16);color:#fff}
.opts label:has(input:focus-visible){outline:2px solid var(--blue-hi);outline-offset:2px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.fine{font-size:.82rem;color:var(--muted);line-height:1.45;margin:0}
.hero-byron{display:block;position:relative;z-index:1;width:100%;height:min(62vw,300px);object-fit:cover;object-position:50% 14%;-webkit-mask-image:linear-gradient(#000 62%,transparent);mask-image:linear-gradient(#000 62%,transparent)}
.hero.has-byron .wrap{padding-top:6px}
@media(max-width:899px){.hero.has-byron::after{background:linear-gradient(0deg,var(--bg) 0%,transparent 30%)}}
@media(min-width:900px){.hero-byron{position:absolute;top:0;right:0;bottom:0;height:100%;width:min(46%,640px);object-position:50% 16%;-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 34%);mask-image:linear-gradient(90deg,transparent 0,#000 34%)}
.hero.has-byron .wrap{padding-top:clamp(44px,9vw,110px)}.hero.has-byron h1{max-width:12ch}.hero.has-byron p{max-width:44ch}}
.mbar.two-up{grid-template-columns:1fr 1.2fr}
.buy-cta .btn-primary.wide{min-height:56px;font-size:1.15rem}
.otd-note{font-size:.84rem;color:var(--muted);margin:8px 0 0;line-height:1.45}
`.trim();

// Runs after public/js/site.js. Owns lead-form behaviour that script predates: quote and visit fields,
// keeping the chosen unit through a reload, the confirmation the server words, and making sure a contact
// button on a page that already shows the form goes to that form instead of opening a second copy.
export const EXTRA_JS = `(function () {
  'use strict';
  var cfg = {}; try { cfg = JSON.parse(document.getElementById('rwb-config').textContent); } catch (e) {}
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var store = { get: function (k) { try { return JSON.parse(sessionStorage.getItem(k) || 'null'); } catch (e) { return null; } }, set: function (k, v) { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  var dlg = $('[data-dialog]');
  var LABEL = { quote: 'Get My Out-the-Door Price', visit: 'Request This Visit' };

  function sync(form) {
    if (!form || !form.intent) return;
    var i = form.intent.value;
    $$('[data-quote]', form).forEach(function (el) { el.hidden = i !== 'quote'; });
    $$('[data-when]', form).forEach(function (el) { el.hidden = i !== 'visit'; });
    var b = $('button[type=submit]', form); if (b && !b.disabled) b.textContent = LABEL[i] || 'Send to Byron';
  }
  // what the buyer already typed survives a reload (this tab only; never sent anywhere but the form itself)
  var KEEP = ['name', 'phone', 'email', 'zip', 'message'];
  function restore(form) {
    var d = store.get('rwb_draft'); if (!d) return;
    KEEP.forEach(function (k) { if (form[k] && !form[k].value && d[k]) form[k].value = d[k]; });
    if (d.trade_in) { var r = $('input[name=trade_in][value="' + d.trade_in + '"]', form); if (r) r.checked = true; }
  }
  document.addEventListener('input', function (e) {
    var f = e.target.form; if (!f || !f.matches('[data-leadform]')) return;
    var d = {}; KEEP.forEach(function (k) { if (f[k]) d[k] = f[k].value; });
    var t = $('input[name=trade_in]:checked', f); if (t) d.trade_in = t.value;
    store.set('rwb_draft', d);
  });
  document.addEventListener('change', function (e) { if (e.target.name === 'intent' && e.target.form) sync(e.target.form); });
  $$('[data-leadform]').forEach(function (f) { sync(f); restore(f); });

  // A page that already shows the form: contact buttons go to it rather than stacking a dialog on top.
  document.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-lead]') : null; if (!b) return;
    var inline = $('main [data-leadform]'); if (!inline) return;
    e.preventDefault(); e.stopPropagation();
    inline.intent.value = b.getAttribute('data-lead'); sync(inline);
    inline.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(function () { inline.name.focus(); }, 250);
  }, true);
  // The dialog was just opened by site.js: show the right fields and remember which unit it is for.
  document.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-lead]') : null;
    if (!b || !dlg || !dlg.open) return;
    var form = $('form', dlg); if (!form) return;
    sync(form); restore(form);
    store.set('rwb_open', { p: location.pathname, intent: b.getAttribute('data-lead'), guid: b.getAttribute('data-guid') || '', t: Date.now() });
  });
  if (dlg) dlg.addEventListener('close', function () { store.set('rwb_open', null); });
  var open = store.get('rwb_open');
  if (open && dlg && open.p === location.pathname && Date.now() - open.t < 30 * 60000) {
    var again = $$('[data-lead="' + open.intent + '"]').filter(function (b) { return (b.getAttribute('data-guid') || '') === open.guid; })[0];
    if (again) again.click();
  }

  function converted(intent) {
    var ok = false; try { ok = localStorage.getItem('rwb_consent') === 'yes'; } catch (e) {}
    if (!ok) return;
    if (window.gtag) { window.gtag('event', 'generate_lead', { lead_type: intent }); if (cfg.ads && cfg.adsLead) window.gtag('event', 'conversion', { send_to: cfg.ads + '/' + cfg.adsLead }); }
    if (window.fbq) window.fbq('track', 'Lead', { lead_type: intent });
  }
  // Sending. (Capture phase: this replaces the older handler in site.js, which words every reply the same way.)
  document.addEventListener('submit', function (e) {
    var form = e.target; if (!form.matches || !form.matches('[data-leadform]')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    var err = $('[data-form-error]', form), btn = $('button[type=submit]', form), intent = form.intent.value;
    var say = function (m, field) { err.textContent = m; if (field && field.focus) field.focus(); };
    err.textContent = '';
    if (form.name.value.trim().length < 2) return say('Please add your first name.', form.name);
    if (form.phone.value.replace(/\\D/g, '').length < 10) return say('Please add a 10-digit mobile number.', form.phone);
    if (intent === 'quote') {
      if (!/^\\d{5}/.test(form.zip.value.trim())) return say('Please add your 5-digit ZIP code so Byron can work out tax and registration.', form.zip);
      if (!$('input[name=trade_in]:checked', form)) return say('Let Byron know whether you have a trade-in.', $('input[name=trade_in]', form));
    }
    if (!form.consent.checked) return say('Please check the box so Byron can contact you.', form.consent);
    btn.disabled = true; btn.textContent = 'Sending…';
    var body = {}; new FormData(form).forEach(function (v, k) { body[k] = v; });
    var reset = function (m) { btn.disabled = false; sync(form); say(m); };
    fetch('/lead', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (!res.ok) return reset((res.j && (res.j.message || Object.values(res.j.errors || {})[0])) || 'That didn’t go through. Please try again in a moment.');
        converted(intent); store.set('rwb_draft', null); store.set('rwb_open', null);
        var d = document.createElement('div'); d.className = 'done'; d.setAttribute('role', 'status'); d.tabIndex = -1;
        var h = document.createElement('h3'), p = document.createElement('p');
        h.textContent = res.j.title || 'Message sent'; p.textContent = res.j.message || 'It went straight to Byron. He’ll reach out personally, usually the same business day.';
        d.appendChild(h); d.appendChild(p); form.replaceWith(d); d.focus();
      })
      .catch(function () { reset('Couldn’t send — check your connection and try again. Nothing was lost; your details are still here.'); });
  }, true);
})();`;
