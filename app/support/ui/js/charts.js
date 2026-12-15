/* ════════════════════════════════════════════════════════════
   Autoregia Chart Accessibility Bridge (shared — /ui/js/charts.js)
   ECharts renders to canvas; this thin wrapper turns on the
   library's aria description for every chart created after load
   (ui.spec §10.1, WCAG 1.1.1 / 1.3.1). Load immediately after
   echarts.min.js.
   ════════════════════════════════════════════════════════════ */
(function () {
  function patch(ec) {
    if (!ec || ec.__a11yPatched || typeof ec.init !== 'function') return;
    var origInit = ec.init;
    ec.init = function () {
      var chart = origInit.apply(this, arguments);
      if (chart && typeof chart.getDom === 'function') {
        var dom = chart.getDom();
        if (dom && !dom.getAttribute('role')) dom.setAttribute('role', 'img');
      }
      if (chart && typeof chart.setOption === 'function' && !chart.__a11yPatched) {
        var origSet = chart.setOption;
        chart.setOption = function (option) {
          if (option && typeof option === 'object') {
            if (!option.aria) option.aria = { enabled: true };
            else if (option.aria.enabled === undefined) option.aria.enabled = true;
          }
          return origSet.apply(this, arguments);
        };
        chart.__a11yPatched = true;
      }
      return chart;
    };
    ec.__a11yPatched = true;
  }
  patch(window.echarts);
})();
