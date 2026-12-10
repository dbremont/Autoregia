/* ════════════════════════════════════════════════════════════
   MAD Command Palette — Ctrl+K Universal Command Interface
   ════════════════════════════════════════════════════════════ */
MAD.CommandPalette = {
  open(initialQuery) {
    const overlay = document.getElementById('cmdPalette');
    overlay.classList.remove('hidden');
    const input = document.getElementById('cmdInput');
    input.setAttribute('aria-expanded','true');
    input.value = initialQuery || '';
    input.focus();
    this.renderResults('');
  },
  close() {
    try { document.getElementById('cmdInput').setAttribute('aria-expanded','false'); } catch(e){}
    document.getElementById('cmdPalette').classList.add('hidden');
  },
  renderResults(query) {
    const el = document.getElementById('cmdResults');
    const q = (query||'').toLowerCase();
    // Commands
    const commands = [
      {icon:'plus',title:'New Record',sub:'Create a new record',action:()=>MAD.record.openEditor()},
      {icon:'pencil-line',title:'Quick Capture',sub:'Open scratchpad for quick capture',action:()=>MAD.scratchpad.open()},
      {icon:'gauge',title:'Go to Dashboard',sub:'Navigate to dashboard view',action:()=>{this.close();MAD.navigate('dashboard');}},
      {icon:'list',title:'Browse All Records',sub:'View the records table',action:()=>{this.close();MAD.navigate('records');}},
      {icon:'layout-grid',title:'Activity Heatmap',sub:'Record creation activity heatmap',action:()=>{this.close();MAD.navigate('heatmap');}},
      {icon:'share-2',title:'Relationship Graph',sub:'Visualize record relationships',action:()=>{this.close();MAD.navigate('graph');}},
      {icon:'chart-spline',title:'Record Study',sub:'Temporal and recurrence views',action:()=>{this.close();MAD.navigate('study');}},
      {icon:'clipboard-list',title:'Record Summary',sub:'Period digest of the archive',action:()=>{this.close();MAD.navigate('summary');}},
      {icon:'download',title:'Export Records',sub:'Download every record as JSON',action:()=>{this.close();window.location='/mad/api/export';}},
      {icon:'search',title:'Search Records...',sub:'Search by content, tags, or ID',action:()=>{this.close();document.getElementById('globalSearch').focus();}}
    ];
    let html = '<div class="cmd-group-label">Commands</div>';
    commands.filter(c => !q || c.title.toLowerCase().includes(q) || c.sub.toLowerCase().includes(q))
      .forEach(c => {
        html += `<div class="cmd-result-item" data-action="cmd">
          <span class="cmd-result-icon">${MAD.icon(c.icon,17)}</span>
          <div class="cmd-result-text"><div class="cmd-result-title">${c.title}</div><div class="cmd-result-subtitle">${c.sub}</div></div>
        </div>`;
      });
    // Record results
    if (q.length > 1) {
      const results = MAD.Store.search(q).slice(0,8);
      if (results.length) {
        html += '<div class="cmd-group-label">Records</div>';
        results.forEach(r => {
          html += `<div class="cmd-result-item" onclick="MAD.CommandPalette.close();MAD.record.showDetail('${r.id}')">
            <span class="cmd-result-icon">${MAD.icon('file-text',16)}</span>
            <div class="cmd-result-text"><div class="cmd-result-title">${MAD.record.esc(r.content).substring(0,60)}</div><div class="cmd-result-subtitle">${MAD.record.esc(r.record_type)} · ${r.id} · ${MAD.record.esc(r.domain || '—')}</div></div>
          </div>`;
        });
      }
    }
    el.innerHTML = html;
    el.querySelectorAll('.cmd-result-item').forEach((it, i) => {
      it.id = 'cmd-opt-' + i;
      it.setAttribute('role', 'option');
      it.setAttribute('aria-selected', it.classList.contains('active') ? 'true' : 'false');
    });
    // Bind click handlers
    el.querySelectorAll('.cmd-result-item[data-action]').forEach((item) => {
      item.addEventListener('click', () => {
        this.close();
        commands.find(c => c.title === item.querySelector('.cmd-result-title').textContent)?.action?.();
      });
    });
  }
};

document.addEventListener('DOMContentLoaded',() => {
  const cmdInput = document.getElementById('cmdInput');
  if (cmdInput) {
    cmdInput.addEventListener('input', (e) => MAD.CommandPalette.renderResults(e.target.value));
    cmdInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') MAD.CommandPalette.close();
      if (e.key === 'Enter') {
        const first = document.querySelector('#cmdResults .cmd-result-item.active') || document.querySelector('#cmdResults .cmd-result-item');
        if (first) first.click();
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const items = [...document.querySelectorAll('#cmdResults .cmd-result-item')];
        const cur = items.findIndex(i=>i.classList.contains('active'));
        items[cur]?.classList.remove('active');
        const next = e.key==='ArrowDown'?Math.min(cur+1,items.length-1):Math.max(cur-1,0);
        items[next]?.classList.add('active');
        items.forEach((it,i)=>it.setAttribute('aria-selected', i===next ? 'true' : 'false'));
        if (items[next]) { items[next].scrollIntoView({block:'nearest'}); cmdInput.setAttribute('aria-activedescendant', items[next].id); }
      }
    });
  }
});
