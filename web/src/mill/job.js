// "Your own job": load a PathPilot program (and optionally the finished part as STL), set stock, workholding,
// program zero and tools, verify the whole program, then run it on the simulated PCNC 440.
// Files are read in the browser; nothing is uploaded anywhere.
import { THREE } from './view.js';
import { MATERIALS, FIXTURE } from './cut.js';
import { MM } from './gcode.js';
import { parseSTL, parseTools, toolDefaults, placePart, buildTarget } from './jobfile.js';
import sampleOk from '../../samples/bracket.ngc?raw';
import sampleBad from '../../samples/bracket_mistakes.ngc?raw';
import sampleStl from '../../samples/bracket.stl?url';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ZEROS = { tc: 'Top centre of the stock', fl: 'Top front-left corner', fr: 'Top front-right corner', bl: 'Top back-left corner', br: 'Top back-right corner' };
const hms = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };

/** api: { m, view, loadProgram(name, text), setupRefd(mat), freeMode(text), clearFx() } */
export function initJob(api) {
  const { m, view } = api;
  const dlg = $('jobDlg');
  let draft = null;     // job being edited in the dialog
  let job = null;       // job applied to the machine
  let result = null, worker = null, preview = false;

  // ------------------------------------------------------------------ dialog
  function open(files) {
    draft ??= { name: '', text: '', stl: null, stlName: '', stlUnits: 'mm', place: 'fit', mat: 'pine', size: [114.3, 88.9, 38.1], fixture: 'vise', zero: 'tc', tol: 0.05, measured: true, flagOutside: false, tools: {}, used: [], units: 'in' };
    render();
    if (!dlg.open) dlg.showModal();
    if (files) takeFiles(files);
  }
  async function takeFiles(list) {
    const files = [...list];
    // a different program replaces the job: the previous job's part model no longer applies unless a new one comes with it
    const prog = files.find(f => !/\.stl$/i.test(f.name));
    if (prog && draft.text && prog.name !== draft.name && !files.some(f => /\.stl$/i.test(f.name))) { draft.stl = null; draft.stlName = ''; draft.stlErr = ''; }
    for (const f of files) {
      if (/\.stl$/i.test(f.name)) setStl(await f.arrayBuffer(), f.name);
      else setProgram(await f.text(), f.name);
    }
  }
  function setProgram(text, name) {
    const info = parseTools(text);
    draft.text = text; draft.name = name; draft.units = info.units; draft.used = info.used;
    draft.tools = {};
    for (const n of info.used) draft.tools[n] = toolDefaults(n, info.tools[n]);
    render();
  }
  function setStl(buf, name) {
    try { draft.stl = parseSTL(buf); draft.stlName = name; draft.stlErr = ''; }
    catch (e) { draft.stl = null; draft.stlName = ''; draft.stlErr = e.message; }
    render();
  }
  async function sample(bad) {
    draft = null; open();
    const stl = await (await fetch(sampleStl)).arrayBuffer();   // part first: the program enables "Set up"
    setStl(stl, 'bracket.stl');
    draft.place = 'origin'; draft.zero = 'tc';
    setProgram(bad ? sampleBad : sampleOk, bad ? 'bracket_mistakes.ngc' : 'bracket.ngc');
  }

  function render() {
    const d = draft, u = d.units, k = u === 'in' ? MM : 1, f = v => +(v / k).toFixed(u === 'in' ? 4 : 3);   // the controller's 0.0001 in / 0.001 mm
    const tRows = Object.entries(d.tools).map(([n, t]) => `<tr data-t="${n}">
      <th scope="row">T${n}</th>
      <td><select data-k="type" aria-label="T${n} type">${['flat', 'ball', 'drill'].map(x => `<option ${t.type === x ? 'selected' : ''}>${x}</option>`).join('')}</select></td>
      ${['dia', 'flute', 'stick', 'holder', 'len'].map(key => `<td><input data-k="${key}" inputmode="decimal" aria-label="T${n} ${key}" value="${f(t[key])}"></td>`).join('')}
      <td class="note">${t.assumed ? 'estimated: measure it' : 'trainer library'}</td></tr>`).join('');
    dlg.innerHTML = `<form method="dialog" class="jobform">
      <header><h2 id="jobTitle">Load your own job</h2><p class="small">PathPilot runs LinuxCNC G-code. Post from your CAM with the Tormach PathPilot post and cutter compensation set to “In computer”. Your files stay in this browser.</p></header>
      <div class="jgrid">
        <div class="jleft">
          <label class="drop" id="jDrop" tabindex="0">
            <input type="file" id="jFiles" multiple accept=".nc,.ngc,.tap,.txt,.gcode,.cnc,.stl" hidden>
            <b>${d.name ? esc(d.name) : 'Choose or drop your program (.nc .ngc .tap)'}</b>
            <span class="small">${d.text ? `${d.text.split('\n').length} lines · ${u === 'in' ? 'inch (G20)' : 'metric (G21)'} · tools ${d.used.map(n => 'T' + n).join(', ') || 'none found'}` : 'Add the finished part as .stl as well, to check gouges and stock left on.'}</span>
            <span class="small">${d.stlName ? `Part model: ${esc(d.stlName)} · ${d.stl.length / 9} triangles` : d.stlErr ? `<span class="bad">${esc(d.stlErr)}</span>` : 'No part model: collisions and limits are still checked.'}</span>
          </label>
          <div class="samples"><span class="kicker">Or try a sample</span>
            <button type="button" class="pill ghost sm" id="jSampleOk">Bracket, correct</button>
            <button type="button" class="pill ghost sm" id="jSampleBad">Bracket, 3 mistakes</button></div>
        </div>
        <fieldset><legend>Stock (${u})</legend>
          <label>Material <select id="jMat">${Object.entries(MATERIALS).map(([key, v]) => `<option value="${key}" ${d.mat === key ? 'selected' : ''}>${v.name}</option>`).join('')}</select></label>
          <div class="row3">${['X', 'Y', 'Z'].map((a, i) => `<label>${a} <input id="jS${a}" inputmode="decimal" value="${f(d.size[i])}"></label>`).join('')}</div>
          <label>Workholding <select id="jFix"><option value="vise" ${d.fixture === 'vise' ? 'selected' : ''}>4" CNC vise on parallels</option><option value="clamps" ${d.fixture === 'clamps' ? 'selected' : ''}>Toe clamps on the table</option></select></label>
          <label>Program zero (G54) <select id="jZero">${Object.entries(ZEROS).map(([key, v]) => `<option value="${key}" ${d.zero === key ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        </fieldset>
        <fieldset><legend>Part model</legend>
          <label>STL units <select id="jStlU"><option value="mm" ${d.stlUnits === 'mm' ? 'selected' : ''}>mm</option><option value="in" ${d.stlUnits === 'in' ? 'selected' : ''}>inch</option></select></label>
          <label>Placement <select id="jPlace"><option value="fit" ${d.place === 'fit' ? 'selected' : ''}>Centre on the stock, top flush</option><option value="origin" ${d.place === 'origin' ? 'selected' : ''}>Model origin is program zero</option></select></label>
          <label>Tolerance, mm <input id="jTol" inputmode="decimal" value="${d.tol}"></label>
          <label class="chk"><input type="checkbox" id="jOut" ${d.flagOutside ? 'checked' : ''}> Stock outside the part should be cut away</label>
        </fieldset>
      </div>
      <fieldset class="tools"><legend>Tools (${u}) · stick-out: tip to holder face · length: tip to gauge line</legend>
        ${tRows ? `<table class="jtools"><thead><tr><th>T</th><th>Type</th><th>Ø</th><th>Flute</th><th>Stick-out</th><th>Holder Ø</th><th>Length</th><th></th></tr></thead><tbody>${tRows}</tbody></table>` : '<p class="small">Tools appear here when a program is loaded.</p>'}
        <label class="chk"><input type="checkbox" id="jMeas" ${d.measured ? 'checked' : ''}> Tool lengths are measured (Touch Z done). Untick to see what an unmeasured tool does.</label>
      </fieldset>
      <footer><span class="small bad" id="jErr" role="alert"></span><button value="cancel" class="pill ghost">Cancel</button><button type="button" id="jGo" class="pill go" ${d.text ? '' : 'disabled'}>Set up and verify</button></footer>
    </form>`;
    const num = id => parseFloat($(id).value) * k;
    $('jDrop').onclick = e => { if (e.target.id !== 'jFiles') $('jFiles').click(); };
    $('jDrop').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('jFiles').click(); } };
    $('jFiles').onchange = e => takeFiles(e.target.files);
    $('jSampleOk').onclick = () => sample(false); $('jSampleBad').onclick = () => sample(true);
    const sync = () => {
      d.mat = $('jMat').value; d.fixture = $('jFix').value; d.zero = $('jZero').value; d.stlUnits = $('jStlU').value; d.place = $('jPlace').value;
      d.size = ['X', 'Y', 'Z'].map(a => num('jS' + a)); d.tol = parseFloat($('jTol').value); d.flagOutside = $('jOut').checked; d.measured = $('jMeas').checked;
      for (const tr of dlg.querySelectorAll('tr[data-t]')) {
        const t = d.tools[tr.dataset.t];
        t.type = tr.querySelector('[data-k=type]').value;
        for (const key of ['dia', 'flute', 'stick', 'holder', 'len']) t[key] = parseFloat(tr.querySelector(`[data-k=${key}]`).value) * k;
      }
    };
    dlg.querySelector('form').oninput = sync;
    $('jGo').onclick = () => {
      sync();
      const bad = d.size.some(v => !(v > 1)) ? 'Stock sizes must be positive numbers.'
        : Object.values(d.tools).find(t => ['dia', 'flute', 'stick', 'holder', 'len'].some(key => !(t[key] > 0)) || t.stick < t.flute || t.len <= t.stick || t.holder < t.dia)
          ? 'Check the tool table: every size above 0, stick-out at least the flute length, length more than stick-out, holder Ø at least the cutter Ø.'
          : !(d.tol > 0) ? 'Tolerance must be a positive number.' : '';
      if (bad) { $('jErr').textContent = bad; return; }
      dlg.close(); apply(structuredClone({ ...d, stl: null }), d.stl);
    };
  }

  // ------------------------------------------------------------------ apply to the machine
  function apply(d, stl) {
    api.setupRefd(d.mat);
    m.stock.setup(d.mat, d.size, d.fixture);
    view.setCompare(null); view.setStock(m.stock); api.clearFx?.();
    for (const [n, t] of Object.entries(d.tools)) {
      m.tools[n] = { ...t, n: +n, name: String(t.name).replace(/[<>&"]/g, ''), flutes: t.flutes || 2, E: t.E || 600e3, sMax: t.sMax || 2000 };
      m.toolLen[n] = d.measured ? t.len : 0;
    }
    const s = m.stock, [vx, vy] = FIXTURE.viseCenter, x0 = vx - d.size[0] / 2, x1 = vx + d.size[0] / 2, y0 = vy - d.size[1] / 2, y1 = vy + d.size[1] / 2;
    const Z = { tc: [vx, vy], fl: [x0, y0], fr: [x1, y0], bl: [x0, y1], br: [x1, y1] }[d.zero];
    m.offsets.G54 = [Z[0] - 127, Z[1] - 105.875, s.top - 305];
    m.interp.units = d.units;
    m.place({ x: vx - 127, y: vy - 105.875, z: 0 });
    const t0 = d.used[0] ?? 0;
    if (t0 && m.tools[t0]) { m.changeTool(t0); view.setTool(m.tools[t0]); } else { m.changeTool(0); view.setTool(null); }
    api.loadProgram(d.name || 'job.ngc', d.text);
    api.freeMode(`Your job: ${d.name}. Read the verification under the 3D view, then press Cycle start to watch it cut.`);
    job = { ...d, target: null };
    if (stl) {
      const placed = placePart(stl, { units: d.stlUnits, mode: d.place }, s, m.offsets.G54);
      job.target = { ...buildTarget(placed.tri, { nx: s.nx, ny: s.ny, x0: s.x0, y0: s.y0, cell: s.cell, bottom: s.bottom }, d.tol), flagOutside: d.flagOutside };
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(placed.tri, 3));
      view.setPartGhost(g);
    } else view.setPartGhost(null);
    preview = false; $('vPreview').textContent = 'Show finished part';
    $('vcard').hidden = false;
    $('vCmp').disabled = !job.target; $('vCmp').checked = !!job.target;
    view.setCompare($('vCmp').checked ? job.target : null);
    verify();
  }

  // ------------------------------------------------------------------ verification
  function verify() {
    if (!m.prog) return;
    const req = {
      text: m.prog.lines.join('\n'), units: job?.units || m.units, offsets: m.offsets, g30: m.g30, toolLen: { ...m.toolLen }, tools: { ...m.tools },
      tool: m.tool, tlo: m.tlo, tloOn: m.tloOn, start: [m.pos.x, m.pos.y, m.pos.z],
      stock: { mat: m.stock.matKey, size: m.stock.size, fixture: m.stock.fixture },
      target: job?.target ? { lo: job.target.lo, hi: job.target.hi, mask: job.target.mask } : undefined, tol: job?.tol ?? 0.05, flagOutside: job?.target?.flagOutside,
    };
    worker?.terminate();
    worker = new Worker(new URL('./verify.worker.js', import.meta.url), { type: 'module' });
    $('vcard').hidden = false;
    $('vStatus').textContent = 'Verifying…'; $('vStatus').className = 'vstatus'; $('vList').innerHTML = ''; $('vSum').innerHTML = '';
    worker.onmessage = e => {
      if (e.data.progress !== undefined) { $('vStatus').textContent = `Verifying… ${Math.round(e.data.progress * 100)} %`; return; }
      worker.terminate(); worker = null;
      if (e.data.error) { $('vStatus').textContent = 'Verification failed: ' + e.data.error; return; }
      result = e.data.result; report();
    };
    worker.postMessage(req);
  }

  function report() {
    const r = result, S = r.stats, u = job?.units || m.units;
    const nErr = r.issues.filter(i => i.sev === 'error').length, nWarn = r.issues.length - nErr;
    $('vStatus').textContent = nErr ? `${nErr} problem${nErr > 1 ? 's' : ''} to fix before cutting${nWarn ? `, ${nWarn} warning${nWarn > 1 ? 's' : ''}` : ''}`
      : nWarn ? `No crashes or gouges · ${nWarn} warning${nWarn > 1 ? 's' : ''}` : 'Clean: no crashes, limits, gouges or warnings';
    $('vStatus').className = 'vstatus ' + (nErr ? 'bad' : nWarn ? 'warn' : 'ok');
    const ext = a => isFinite(S.wmin[a]) ? `${S.wmin[a].toFixed(u === 'in' ? 3 : 1)} to ${S.wmax[a].toFixed(u === 'in' ? 3 : 1)}` : '–';   // already in program units
    const chips = [
      ['Cycle time', hms(S.time), 'estimate: no acceleration, 30 s per tool change'],
      ['Cutting', hms(S.cutTime), ''],
      ['Tools', S.tools.map(n => 'T' + n).join(' ') || '–', `${S.toolChanges} change${S.toolChanges === 1 ? '' : 's'}`],
      ['Removed', (S.removed / 1000).toFixed(1) + ' cm³', ''],
      ['X range', ext(0), u], ['Y range', ext(1), u], ['Z range', ext(2), u],
    ];
    if (r.cmp) {
      const tot = r.cmp.okArea + r.cmp.gougeArea + r.cmp.excessArea;
      chips.push(['In tolerance', (100 * r.cmp.okArea / Math.max(tot, 1e-9)).toFixed(1) + ' %', `± ${job.tol} mm`]);
      chips.push(['Gouged', r.cmp.gougeArea ? `${r.cmp.gougeArea.toFixed(0)} mm²` : 'none', r.cmp.gougeArea ? `${r.cmp.gougeMax.toFixed(2)} mm deep` : '']);
      chips.push(['Left on', r.cmp.excessArea ? `${r.cmp.excessArea.toFixed(0)} mm²` : 'none', r.cmp.excessArea ? `up to ${r.cmp.excessMax.toFixed(2)} mm` : '']);
    }
    $('vSum').innerHTML = chips.map(([a, b, c]) => `<div class="chip"><span>${a}</span><b>${esc(b)}</b>${c ? `<small>${esc(c)}</small>` : ''}</div>`).join('');
    $('vList').innerHTML = r.issues.length ? r.issues.map((i, n) => `<li><button type="button" data-n="${n}" class="${i.sev}" aria-pressed="false">
      <span class="sev">${i.sev === 'error' ? '✕ Error' : '! Warning'}</span><span class="ln">Line ${i.line + 1}</span><span class="tx">${esc(i.text)}</span></button></li>`).join('')
      : '<li class="none">Nothing to fix. Press <b>Cycle start</b> to watch it cut.</li>';
    $('vList').querySelectorAll('button').forEach(b => b.onclick = () => focus(+b.dataset.n));
    view.setMarkers(r.issues.map(i => ({ at: i.at, sev: i.sev })));
  }
  function focus(n) {
    const i = result.issues[n];
    $('vList').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.n === n));
    view.setMarkers(result.issues.map((x, j) => ({ at: x.at, sev: x.sev, active: j === n })));
    const ol = $('glist'), li = ol.children[i.line];
    ol.querySelectorAll('li.sel').forEach(x => x.classList.remove('sel'));
    if (li) { li.classList.add('sel'); ol.scrollTop = li.offsetTop - ol.clientHeight / 2; }
  }

  // ------------------------------------------------------------------ report controls
  $('btnJob').onclick = () => open();
  $('btnVerify').onclick = () => { if (!m.prog) return m.warn('Load a program first.'); verify(); };
  $('vRerun').onclick = verify;
  $('vCmp').onchange = e => view.setCompare(e.target.checked && job?.target ? job.target : null);
  $('vPreview').onclick = () => {
    const s = m.stock;
    if (!preview && result && result.h.length === s.h.length) {
      s.h.set(result.h); s.cut.set(result.cut); s.dirty = { x0: 0, y0: 0, x1: s.nx - 1, y1: s.ny - 1 };
      view.stockMesh.update(true, null); preview = true;
    } else { s.setup(s.matKey, s.size, s.fixture); view.setStock(s); api.clearFx?.(); preview = false; }
    $('vPreview').textContent = preview ? 'Reset stock' : 'Show finished part';
    $('vPreview').setAttribute('aria-pressed', preview);
  };
  // drop files anywhere on the page
  addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  addEventListener('drop', e => { if (!e.dataTransfer.files.length) return; e.preventDefault(); open(e.dataTransfer.files); });
  return { verify, open, sample, get result() { return result; }, get job() { return job; } };
}
