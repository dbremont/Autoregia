/* ════════════════════════════════════════════════════════════
   PKTS Workflow & Expertise — state machine, classifiers, fluency
   ════════════════════════════════════════════════════════════ */
window.PKTS = window.PKTS || {};
PKTS.Workflow = {
  render() {
    const v = PKTS.view;
    const arch = PKTS.Store.taskArchetypes();
    const dominant = arch.length ? arch.sort((a,b)=>b.value-a.value)[0].name : '—';
    return `
    ${v.header('Process mining', 'Workflow &amp; Expertise', `<span class="text-sm text-muted">Dominant task: ${dominant}</span>`)}
    <div class="chart-grid-2">
      <div class="chart-card animate-in">
        <div class="chart-head"><div><span class="eyebrow">Finite state machine</span><h3>Workflow state machine</h3></div></div>
        <div class="chart-sub">Discrete state occupancy: idle → planning → composing → revising → searching.</div>
        <div class="chart-box" id="chartStates"></div>
      </div>
      <div class="chart-card animate-in">
        <div class="chart-head"><div><span class="eyebrow">Stochastic matrix</span><h3>State transition matrix</h3></div></div>
        <div class="chart-sub">Empirical transition probabilities between workflow states.</div>
        <div class="chart-box" id="chartWMatrix"></div>
      </div>
    </div>
    <div class="chart-grid-2">
      ${v.chartCard('chartArchetypes','Classifier output','Task archetype classifier','Projection of keystroke patterns onto task types (coding, writing, chat, search).')}
      ${v.chartCard('chartCmd','Behavioral profile','Command fluency','Shortcut/chord usage &amp; modifier fluency.')}
    </div>
    <div class="meta-section animate-in">
      <div class="meta-section-header"><span class="chevron">${PKTS.icon('chevron-right', 16)}</span> Expertise classifier &amp; navigation rhythm</div>
      <div class="meta-section-body">
        <p class="text-sm text-muted measure">
          The <strong>Expertise classifier</strong> projects typing regularity, revision structure, and command fluency onto a proficiency ordinal.
          The <strong>Human–machine interaction trace</strong> composes keystrokes, interface events, editor commands, and navigation into a
          composite ordered encoding for HCI optimization and interaction mining.
        </p>
      </div>
    </div>`;
  },
  afterRender() {
    const st = PKTS.Store.workflowStates();
    PKTS.Charts.donut('chartStates', st);
    const wm = PKTS.Store.workflowMatrix();
    const data=[]; wm.states.forEach((a,i)=>wm.states.forEach((b,j)=>{ if(wm.m[a][b]>0.01) data.push([i,j,wm.m[a][b]]); }));
    PKTS.Charts.heatmap('chartWMatrix', wm.states, wm.states, data, {fmt:true, precision:2});
    const arch = PKTS.Store.taskArchetypes();
    PKTS.Charts.donut('chartArchetypes', arch);
    const mod = PKTS.Store.modifierStrain();
    PKTS.Charts.hbar('chartCmd', mod.map(m=>({label:m.mod, value:m.count})), {});
  }
};
