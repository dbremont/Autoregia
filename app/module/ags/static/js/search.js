/* ════════════════════════════════════════════════════════════
   AGS search — the masthead field and its document autocomplete.

   The form is a normal GET to /ags/?q=…; this script adds the
   `/` keyboard affordance and a combobox listbox that shows the
   document set being searched (all documents when empty) and
   filters it as the query changes. Selecting a row opens the
   document directly; Enter with no active row runs the search.
   ════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var input = document.getElementById('agsSearch');
  if (!input) return;

  var dataEl = document.getElementById('agsDocsData');
  var panel = document.querySelector('[data-search-panel]');
  var list = document.getElementById('agsSearchList');
  var count = document.querySelector('[data-search-count]');
  var form = input.form;
  var docs = [];
  if (dataEl) {
    try { docs = JSON.parse(dataEl.textContent) || []; } catch (e) { docs = []; }
  }

  var active = -1;
  var visible = [];

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function terms() {
    return input.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  }

  function matches(doc) {
    var ts = terms();
    if (!ts.length) return true;
    var tags = (doc.meta || []).join(' ').toLowerCase() +
      ' ' + (doc.keywords || []).join(' ').toLowerCase();
    var haystack = [doc.title, doc.summary, tags].join(' ').toLowerCase();
    return ts.every(function (t) {
      if (t.charAt(0) === '@') return tags.indexOf(t.slice(1)) !== -1;
      return haystack.indexOf(t) !== -1;
    });
  }

  function optionHtml(doc, index) {
    return '<svg class="ags-search-option-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"></path>' +
        '<path d="M14 3v5h5"></path><path d="M9 13h6"></path><path d="M9 17h4"></path></svg>' +
      '<span class="ags-search-option-body">' +
        '<span class="ags-search-option-title">' + esc(doc.title) + '</span>' +
        '<span class="ags-search-option-summary">' + esc(doc.summary) + '</span>' +
      '</span>' +
      '<span class="ags-search-option-meta">' + esc((doc.meta || []).join(' · ')) + '</span>';
  }

  function setActive(index) {
    active = index;
    var rows = list.querySelectorAll('.ags-search-option');
    rows.forEach(function (row, i) {
      var on = i === active;
      row.classList.toggle('is-active', on);
      row.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (active >= 0 && rows[active]) {
      input.setAttribute('aria-activedescendant', rows[active].id);
      rows[active].scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  function openPanel() {
    if (!panel || !list || !docs.length) return;
    var q = input.value.trim();
    visible = docs.filter(matches);
    active = -1;
    list.innerHTML = visible.map(function (doc, i) {
      return '<li class="ags-search-option" role="option" aria-selected="false" id="agsOpt-' + i + '" data-slug="' + esc(doc.slug) + '">' +
        optionHtml(doc, i) + '</li>';
    }).join('');
    if (!visible.length) {
      list.innerHTML = '<li class="ags-search-option-empty" role="presentation">No documents match.</li>';
    }
    list.querySelectorAll('.ags-search-option').forEach(function (row, i) {
      row.addEventListener('mousedown', function (event) { event.preventDefault(); });
      row.addEventListener('click', function () {
        window.location.href = '/ags/policy/' + encodeURIComponent(row.getAttribute('data-slug'));
      });
      row.addEventListener('mousemove', function () {
        if (active !== i) setActive(i);
      });
    });
    if (count) {
      count.textContent = q
        ? visible.length + ' of ' + docs.length + ' matches'
        : docs.length + ' document' + (docs.length === 1 ? '' : 's');
    }
    panel.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    setActive(-1);
  }

  function closePanel() {
    if (!panel) return;
    panel.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  }

  function choose(index) {
    if (!visible[index]) return;
    window.location.href = '/ags/policy/' + encodeURIComponent(visible[index].slug);
  }

  input.addEventListener('focus', openPanel);
  input.addEventListener('click', openPanel);
  input.addEventListener('input', openPanel);

  input.addEventListener('keydown', function (event) {
    if (event.key === 'ArrowDown') {
      if (!panel || panel.hidden) { openPanel(); }
      if (visible.length) {
        event.preventDefault();
        setActive(active < visible.length - 1 ? active + 1 : 0);
      }
    } else if (event.key === 'ArrowUp') {
      if (!panel || panel.hidden) openPanel();
      if (visible.length) {
        event.preventDefault();
        setActive(active > 0 ? active - 1 : visible.length - 1);
      }
    } else if (event.key === 'Enter') {
      if (active >= 0 && visible[active]) {
        event.preventDefault();
        choose(active);
      } else {
        closePanel();
      }
    } else if (event.key === 'Escape') {
      if (panel && !panel.hidden) {
        event.preventDefault();
        closePanel();
      } else if (document.activeElement === input) {
        input.blur();
      }
    } else if (event.key === 'Tab') {
      closePanel();
    }
  });

  if (form) {
    form.addEventListener('submit', function () { closePanel(); });
  }

  document.addEventListener('mousedown', function (event) {
    if (!event.target.closest('.ags-search-wrap')) closePanel();
  });

  document.addEventListener('keydown', function (event) {
    if (event.defaultPrevented) return;
    if (event.key === 'Escape' && document.activeElement === input) {
      if (panel && !panel.hidden) { closePanel(); return; }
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
    openPanel();
  });
})();
