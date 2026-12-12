// Styles and script for the shopping tools (Find My Ride, compare, saved units, payment estimator).
// Served by the Worker (inline <style>, /s.js) so nothing in public/ changes.

export const SHOP_CSS = `
.tools{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.tool-btn{display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:6px 12px;border:1px solid var(--line-2);border-radius:8px;background:var(--bg-2);color:var(--text);font:inherit;font-size:.86rem;cursor:pointer}
.tool-btn[aria-pressed=true]{border-color:var(--blue);background:rgba(20,136,255,.16);color:#fff}
.card .tools{margin:0;padding:0 14px 12px}.card .tool-btn{min-height:36px;flex:1;justify-content:center}
details.tool{border:1px solid var(--line);border-radius:10px;margin-top:10px;background:var(--surface)}
details.tool>summary{cursor:pointer;padding:12px 14px;font-weight:600;list-style-position:inside}
details.tool>div{padding:0 14px 14px;display:grid;gap:10px}
.pay-out{font-size:1.5rem;font-weight:800;color:#fff}
.tray{position:fixed;left:12px;bottom:calc(76px + env(safe-area-inset-bottom));z-index:40;display:flex;gap:8px}
.tray a{display:inline-flex;align-items:center;min-height:40px;padding:6px 14px;border-radius:99px;background:var(--blue);color:#fff;font-weight:700;font-size:.86rem;box-shadow:0 6px 20px rgba(0,0,0,.5)}
.tray a.alt{background:var(--surface-2);border:1px solid var(--line-2)}
@media(min-width:900px){.tray{bottom:16px}}
.cmp-wrap{overflow-x:auto;border:1px solid var(--line);border-radius:12px}
.cmp{border-collapse:collapse;width:100%;min-width:calc(150px + var(--n,2)*220px)}
.cmp th,.cmp td{padding:10px 12px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;font-size:.94rem}
.cmp th[scope=row]{position:sticky;left:0;background:var(--bg-2);width:150px;min-width:120px;color:var(--muted);font-weight:600;z-index:1}
@media(max-width:600px){.cmp th[scope=row]{width:96px;min-width:96px;font-size:.82rem;padding:10px 8px}.cmp{min-width:calc(96px + var(--n,2)*200px)}}
.cmp img{width:100%;max-width:240px;aspect-ratio:4/3;object-fit:cover;border-radius:8px;display:block;margin-bottom:8px}
.cmp ul{margin:0;padding-left:18px}.unk{color:var(--dim);font-style:italic}
.q{border:0;padding:0;margin:0 0 18px}.q legend{font-weight:700;font-size:1.05rem;margin-bottom:8px;padding:0;color:var(--text)}
.q .row{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}
.q label{position:relative;display:flex;align-items:center;justify-content:center;text-align:center;min-height:48px;padding:8px 10px;border:1px solid var(--line-2);border-radius:8px;background:var(--bg-2);cursor:pointer}
.q input{position:absolute;opacity:0;inset:0;width:100%;height:100%;margin:0;cursor:pointer}
.q label:has(input:checked){border-color:var(--blue);background:rgba(20,136,255,.16);color:#fff}
.q label:has(input:focus-visible){outline:2px solid var(--blue-hi);outline-offset:2px}
.match{display:grid;gap:14px;grid-template-columns:1fr}.match .why-list{margin:8px 0 0;padding-left:18px;color:#d9dee6;font-size:.94rem}
@media(min-width:900px){.match{grid-template-columns:repeat(3,1fr)}}
.match .ask{color:var(--warn,#f5b942);font-size:.9rem;margin:8px 0 0}
.linkcards{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}
.linkcards a{display:block;padding:18px;border:1px solid var(--line);border-radius:12px;background:var(--surface);color:var(--text)}
.linkcards b{display:block;font-size:1.1rem;margin-bottom:4px;color:#fff}.linkcards span{color:var(--muted);font-size:.92rem}
`.trim();

export const SHOP_JS = `(function () {
  'use strict';
  var MAX = { rwb_saved: 30, rwb_compare: 3 };
  var GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  function get(k) { try { var a = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(a) ? a.filter(function (g) { return GUID.test(g); }) : []; } catch (e) { return []; } }
  function set(k, a) { try { localStorage.setItem(k, JSON.stringify(a.slice(0, MAX[k]))); } catch (e) {} }
  var here = location.pathname, param = (new URLSearchParams(location.search).get('u') || '').split(',').filter(function (g) { return GUID.test(g); });
  // The compare page's address is the list being compared; keep the stored list in step with it.
  if (here === '/compare' && param.length) set('rwb_compare', param);
  if (here === '/saved' && !param.length && get('rwb_saved').length) { location.replace('/saved?u=' + get('rwb_saved').join(',')); return; }

  function paint() {
    [['rwb_saved', 'save', 'Saved', 'Save'], ['rwb_compare', 'compare', 'Comparing', 'Compare']].forEach(function (d) {
      var list = get(d[0]);
      document.querySelectorAll('[data-' + d[1] + ']').forEach(function (b) {
        var on = list.indexOf(b.getAttribute('data-' + d[1])) >= 0;
        b.hidden = false; b.setAttribute('aria-pressed', on ? 'true' : 'false');
        var s = b.querySelector('span'); if (s) s.textContent = on ? d[2] : d[3];
      });
    });
    var tray = document.querySelector('[data-tray]'); if (!tray) return;
    var c = get('rwb_compare'), s = get('rwb_saved'), h = '';
    if (c.length >= 2 && here !== '/compare') h += '<a href="/compare?u=' + c.join(',') + '">Compare (' + c.length + ')</a>';
    else if (c.length === 1 && here !== '/compare') h += '<a class="alt" href="/compare?u=' + c[0] + '">Compare: add 1 more</a>';
    if (s.length && here !== '/saved') h += '<a class="alt" href="/saved?u=' + s.join(',') + '">Saved (' + s.length + ')</a>';
    tray.innerHTML = h; tray.hidden = !h;
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-save],[data-compare]'); if (!b) return;
    e.preventDefault();
    var isSave = b.hasAttribute('data-save'), k = isSave ? 'rwb_saved' : 'rwb_compare', g = b.getAttribute(isSave ? 'data-save' : 'data-compare');
    var list = get(k), i = list.indexOf(g);
    if (i >= 0) list.splice(i, 1);
    else { if (list.length >= MAX[k]) { if (isSave) list.shift(); else { alert('You can compare up to three at a time. Remove one first.'); return; } } list.push(g); }
    set(k, list);
    if (here === '/saved' && isSave) { location.replace(list.length ? '/saved?u=' + list.join(',') : '/saved'); return; }
    paint();
  });
  paint();

  // Payment estimator: plain arithmetic on what the visitor types. Nothing is sent anywhere.
  document.querySelectorAll('[data-pay]').forEach(function (box) {
    var out = box.querySelector('[data-pay-out]');
    function num(n) { var v = String(box.querySelector('[name=' + n + ']').value).replace(/[$,\\s]/g, ''); return v === '' ? NaN : Number(v); }
    function calc() {
      var p = num('pay_price') - (num('pay_down') || 0), apr = num('pay_apr'), m = Math.round(num('pay_months'));
      if (!(p > 0) || !(m > 0) || !(apr >= 0)) { out.textContent = 'Enter a price, a rate and a term to see an estimate.'; return; }
      var r = apr / 1200, pay = r === 0 ? p / m : p * r / (1 - Math.pow(1 + r, -m));
      out.innerHTML = '<span class="pay-out">$' + pay.toFixed(2).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',') + '</span> a month for ' + m + ' months (estimate)';
    }
    box.addEventListener('input', calc); calc();
  });

  // Carry first-touch attribution on the tool forms, the same way the main lead form does.
  document.querySelectorAll('form[data-attr]').forEach(function (f) {
    try { if (f.attribution) f.attribution.value = localStorage.getItem('rwb_attr') || ''; if (f.page_url) f.page_url.value = location.href.slice(0, 300); } catch (e) {}
  });
})();`;
