/* ════════════════════════════════════════════════════════════
   GSS Icons — thin adapter over the shared registry (/ui/js/icons.js).
   ════════════════════════════════════════════════════════════ */
window.GSS = window.GSS || {};

GSS.icon = function (name, size) { return AUTOREGIA.icon(name, size, 'gss-icon'); };
GSS._icons = AUTOREGIA.ICONS;
AUTOREGIA.defineIconElement('gss-icon', 'gss-icon');
