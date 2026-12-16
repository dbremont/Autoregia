/* ════════════════════════════════════════════════════════════
   AGS index — fit the page to the viewport.

   The server sends every note card. This script keeps one full row
   (never zero) and paginates the rest in the browser, so the index
   uses the height the reader actually has instead of a fixed page
   size. Without JavaScript every card is visible and the pager stays
   hidden.
   ════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var grid = document.querySelector('[data-note-grid]');
  var pager = document.querySelector('[data-note-pager]');
  if (!grid || !pager) return;

  var cards = Array.prototype.slice.call(grid.querySelectorAll('.note-card'));
  if (!cards.length) return;

  var prev = pager.querySelector('[data-page-prev]');
  var next = pager.querySelector('[data-page-next]');
  var status = pager.querySelector('[data-page-status]');
  var page = 1;
  var frame = 0;

  function columns() {
    var value = window.getComputedStyle(grid).gridTemplateColumns;
    if (!value || value === 'none') return 1;
    return Math.max(1, value.trim().split(/\s+/).length);
  }

  function rowGap() {
    return parseFloat(window.getComputedStyle(grid).rowGap) || 0;
  }

  function firstVisibleCard() {
    for (var i = 0; i < cards.length; i++) {
      if (!cards[i].hidden) return cards[i];
    }
    return cards[0];
  }

  function cardHeight() {
    var card = firstVisibleCard();
    return card ? card.getBoundingClientRect().height : 0;
  }

  function pagerHeight() {
    var wasHidden = pager.hidden;
    if (wasHidden) {
      pager.hidden = false;
      pager.style.visibility = 'hidden';
    }
    var height = pager.getBoundingClientRect().height;
    var margin = parseFloat(window.getComputedStyle(pager).marginTop) || 0;
    if (wasHidden) {
      pager.hidden = true;
      pager.style.visibility = '';
    }
    return height + margin;
  }

  function footerHeight() {
    var footer = document.querySelector('.ags-footer');
    return footer ? footer.getBoundingClientRect().height : 0;
  }

  function rowsThatFit() {
    var top = Math.max(0, grid.getBoundingClientRect().top);
    var available = window.innerHeight - top - pagerHeight() - footerHeight() - 24;
    var height = cardHeight();
    var gap = rowGap();
    if (height <= 0) return 1;
    return Math.max(1, Math.floor((available + gap) / (height + gap)));
  }

  function pageSize() {
    var cols = columns();
    var rows = rowsThatFit();
    if (cols === 1) return Math.max(4, rows);
    return cols * Math.max(1, rows);
  }

  function pageCount() {
    return Math.max(1, Math.ceil(cards.length / pageSize()));
  }

  function render() {
    var size = pageSize();
    var count = Math.max(1, Math.ceil(cards.length / size));
    if (page > count) page = count;

    var start = (page - 1) * size;
    var end = start + size;
    cards.forEach(function (card, index) {
      card.hidden = index < start || index >= end;
    });

    pager.hidden = count <= 1;
    if (status) status.textContent = (start + 1) + '–' + Math.min(end, cards.length) + ' of ' + cards.length;
    if (prev) prev.disabled = page <= 1;
    if (next) next.disabled = page >= count;
  }

  function schedule() {
    if (frame) window.cancelAnimationFrame(frame);
    frame = window.requestAnimationFrame(function () {
      frame = 0;
      render();
    });
  }

  if (prev) {
    prev.addEventListener('click', function () {
      if (page > 1) {
        page -= 1;
        render();
      }
    });
  }
  if (next) {
    next.addEventListener('click', function () {
      if (page < pageCount()) {
        page += 1;
        render();
      }
    });
  }

  window.addEventListener('resize', schedule);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', schedule);
  }
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(schedule);
  }
  window.addEventListener('load', schedule);
  render();
})();
