/* ════════════════════════════════════════════════════════════
   AGS search — the keyboard affordance for the header field.
   The form itself is a normal GET to /ags/?q=…; this only focuses
   it from anywhere on the page.
   ════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var input = document.getElementById('agsSearch');
  if (!input) return;

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && document.activeElement === input) {
      input.blur();
      return;
    }
    if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
    var target = event.target;
    if (target && (
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable
    )) return;
    event.preventDefault();
    input.focus();
    input.select();
  });
})();
