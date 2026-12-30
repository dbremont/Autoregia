/* ════════════════════════════════════════════════════════════
   GDS Icons — thin adapter over the shared registry (/ui/js/icons.js).
   ════════════════════════════════════════════════════════════ */
window.GDS = window.GDS || {};

GDS.icon = function (name, size) { return AUTOREGIA.icon(name, size, 'gds-icon'); };
GDS._icons = AUTOREGIA.ICONS;
AUTOREGIA.defineIconElement('gds-icon', 'gds-icon');
