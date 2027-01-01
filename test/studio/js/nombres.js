// TrueGlide Studio - Copyright (C) 2026 TalkTrueFPV.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Cases de nombre : la virgule et le point sont la décimale, quelle que soit la langue du navigateur (avant : case du
// navigateur, « 7,5 » tapé dans Chrome en anglais donnait 75 sans rien dire). Une saisie pas comprise ne change rien, et
// c'est dit.
(function (root) {
  'use strict';
  var ESPACES = /[\s\u00A0\u202F'’]/g;
  var SIMPLE = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/;
  var MILLIERS = /^[+-]?\d{1,3}(?:(,)\d{3}(?:,\d{3})*\.\d+|(\.)\d{3}(?:\.\d{3})*,\d+)$/;
  // « 1,234 » dans une case de nombres entiers : 1234 ou 1,234 ?
  var DOUTEUX = /^[+-]?\d{1,3}[.,]\d{3}$/;

  function lire(texte, entier) {
    var t = String(texte).replace(ESPACES, '').replace('−', '-');
    if (entier && DOUTEUX.test(t)) return null;
    var m = MILLIERS.exec(t);
    if (m) t = t.split(m[1] || m[2]).join('');
    return SIMPLE.test(t) ? Number(t.replace(',', '.')) : null;
  }
  // les très petits et très grands nombres sans exposant
  function ecrire(n) { var s = String(n); return /e/i.test(s) ? n.toFixed(12).replace(/\.?0+$/, '') : s; }
  function pas(el) { var p = Number(el.getAttribute('step') || 1); return p > 0 ? p : 1; }

  function preparer(el) {
    el.setAttribute('type', 'text');
    el.setAttribute('inputmode', 'decimal');
    el.setAttribute('data-nombre', '');
  }
  function estNombre(el) { return Boolean(el && el.hasAttribute && el.hasAttribute('data-nombre')); }

  function valider(el) {
    if (!el.value.trim()) { el.value = ''; return true; }
    var n = lire(el.value, pas(el) % 1 === 0);
    if (n !== null) { el.value = ecrire(n); return true; }
    var tape = el.value, avant = el.getAttribute('data-avant') || '';
    el.value = avant;
    el.setCustomValidity(DOUTEUX.test(tape.replace(ESPACES, ''))
      ? '« ' + tape + ' » peut se lire de deux façons : écrire le nombre sans séparateur de milliers. La valeur reste ' + (avant || 'vide') + '.'
      : '« ' + tape + ' » n\'est pas un nombre : la valeur reste ' + (avant || 'vide') + '.');
    el.reportValidity();
    return false;
  }

  function installer(doc) {
    Array.prototype.forEach.call(doc.querySelectorAll('input[type=number]'), preparer);
    doc.addEventListener('focusin', function (ev) { if (estNombre(ev.target)) ev.target.setAttribute('data-avant', ev.target.value); }, true);
    doc.addEventListener('input', function (ev) { if (estNombre(ev.target)) ev.target.setCustomValidity(''); }, true);
    // avant les écouteurs de la page : elle lit toujours un nombre écrit avec un point
    doc.addEventListener('change', function (ev) {
      if (!estNombre(ev.target)) return;
      if (valider(ev.target)) ev.target.setAttribute('data-avant', ev.target.value);
      // rien n'a changé : la page ne redessine pas la case, et le message reste à l'écran
      else ev.stopImmediatePropagation();
    }, true);
    // flèches haut et bas, comme la case du navigateur
    doc.addEventListener('keydown', function (ev) {
      var el = ev.target, sens = ev.key === 'ArrowUp' ? 1 : ev.key === 'ArrowDown' ? -1 : 0;
      if (!sens || !estNombre(el)) return;
      ev.preventDefault();
      if (!valider(el)) return;
      var p = pas(el), decimales = (ecrire(p).split('.')[1] || '').length;
      var n = Number(((Number(el.value) || 0) + sens * p).toFixed(Math.max(decimales, (el.value.split('.')[1] || '').length)));
      var min = el.getAttribute('min'), max = el.getAttribute('max');
      if (min !== null && n < Number(min)) n = Number(min);
      if (max !== null && n > Number(max)) n = Number(max);
      el.value = ecrire(n);
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, true);
  }

  root.TFNombres = { lire: lire, installer: installer };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TFNombres;
})(typeof window !== 'undefined' ? window : this);
