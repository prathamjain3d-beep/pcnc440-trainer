// PCNC 440 trainer: UI, lessons (following operator's manual UM10372), dashboard, loop.
import { Mill, SPEC } from './machine.js';
import { swReady } from '../pack/sw-register.js';
import { MATERIALS, TOOLS, FIXTURE } from './cut.js';
import { Interp, splitProgram, circularPocket, engrave, MM } from './gcode.js';
import { MillView, heatColor, THREE } from './view.js';
import { FX } from './fx.js';
import { MillAudio } from './audio.js';
import { createAmbience } from './ambience.js';
import { PRESETS } from './presets.js';
import { initSettings } from './settings.js';
import { buildMakerspace } from './makerspace.js';
import { createCinema } from './cinema.js';
import { dockTips, quickGuide } from './help.js';
import { createIsolate } from './isolate.js';
import { initJob } from './job.js';
import { fitTextures, stepDown } from './device.js';
import { createGuides, GUIDES } from './guides.js';
import { Electrical, buildCabinet, buildSchematic, FAULTS } from './electrical.js';

const $ = id => document.getElementById(id);
function fatal(msg) {
  const el = $('loading'); el.hidden = false;
  el.innerHTML = '<div class="fatal"><div class="kicker">PCNC 440 trainer</div><p></p></div>'; el.querySelector('p').textContent = msg;
}
// three.js needs WebGL 2; say so plainly instead of failing silently
{ const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) { fatal('This browser has WebGL 2 turned off or unsupported, so the 3D machine cannot be drawn. Update the browser, turn on hardware acceleration, or use a current Chrome, Edge, Firefox or Safari.'); throw new Error('WebGL 2 unavailable'); }
  gl.getExtension('WEBGL_lose_context')?.loseContext(); }
const m = new Mill();
const elec = new Electrical();
m.elec = elec;
const view = new MillView($('c'));
const audio = new MillAudio();
let fx = null, schem = null, cinema = null, guides = null, iso = null, job = null;

// ------------------------------------------------------------------ programs
const PROGRAMS = {
  'first_part.ngc': {
    mat: 'pine',
    text: [...circularPocket({ title: 'first_part_pocket', tool: 1, rpm: 5000, feed: 60, zfeed: 30, zclear: 0.1, dia: 3.25, toolDia: 0.375, stepover: 0.25 * 0.375, zdoc: 0.1, zstart: 0, zend: -0.1, cx: 0, cy: 0 }),
      ...engrave({ text: 'PCNC', tool: 2, rpm: 5000, feed: 60, zfeed: 30, zclear: 0.1, height: 0.75, xbase: 0, ybase: -0.35, zstart: -0.1, depth: 0.05 }), 'M5', 'G53 G0 Z0', 'M30'].join('\n'),
    note: "Manual 5.1.8: 3.25\" circular pocket 0.1\" deep (T1), then engrave PCNC (T2).",
  },
  'aluminium_slot_drill.ngc': {
    mat: 'al6061',
    text: `(Aluminium 6061: two slots with a 1/2" carbide end mill, then peck drill)
G20 G90 G94 G17 G40 G80
G54
T4 M6 G43 H4
S8000 M3
G0 X-2.3 Y0.6
G0 Z0.1
G1 Z-0.05 F15
G1 X2.3 F30
G0 Z0.1
G0 X-2.3 Y-0.6
G1 Z-0.05 F15
G1 X2.3 F30
G0 Z0.5
M9
T3 M6 G43 H3
S2500 M3
G0 X-1.2 Y0
G98 G83 X-1.2 Y0 Z-0.5 R0.1 Q0.1 F4
X0
X1.2
G80
G0 Z1
M5 M9
G53 G0 Z0
M30`,
    note: '1/2" 3-flute carbide at 8000 RPM, 30 IPM, 0.05" deep slot: about 60 % spindle load.',
  },
  'steel_slot.ngc': {
    mat: 's1018',
    text: `(Mild steel 1018: gentle slot, LO belt range)
G20 G90 G94 G17 G40 G80
G54
T1 M6 G43 H1
S1200 M3
M8
G0 X-2.3 Y0
G0 Z0.1
G1 Z-0.03 F1
G1 X2.3 F3
G0 Z0.5
M5 M9
G53 G0 Z0
M30`,
    note: 'Steel needs the LO belt range for torque. Set the range to LO before running.',
  },
  'crash_rapid.ngc': {
    mat: 'pine',
    text: `(DANGER demo: a G0 rapid that ends inside the block)
G20 G90 G54
T1 M6 G43 H1
S5000 M3
G0 X0 Y0
G0 Z0.1
G0 Z-0.2   (should have been G1 with a feed)
G0 Z1
M30`,
    note: 'Shows what a rapid move into material does.',
  },
  ...PRESETS,
};

// --------------------------------------------------------------- setups
const C = { x: -127 + FIXTURE.viseCenter[0], y: -79.375 + (FIXTURE.viseCenter[1] - 26.5) };
function setupOff(mat = 'pine') {
  m.hardReset();
  elec.faults.clear(); if (document.querySelector('#faults input')) setFault('', false); m.beltBroken = false; m.spindleDoorOpen = false; setMaterial(mat, false);
  m.offsets.G54 = [0, 0, 0];
  view.setTool(null); fx?.clear();
}
function setupPowered(mat) { setupOff(mat); m.disconnect = true; m.estop = false; m.drives = true; m.needReset = false; }
function setupRefd(mat) { setupPowered(mat); m.refd = { x: true, y: true, z: true }; m.pos = { x: -40, y: -20, z: 0 }; }
function setupReady(mat, tools) {
  setupRefd(mat);
  m.offsets.G54 = [C.x, C.y, m.stock.top - SPEC.noseToTableMax];
  for (const t of tools) m.toolLen[t] = m.tools[t].len;
  m.pos = { x: C.x, y: C.y, z: 0 };
  m.changeTool(tools[0]); view.setTool(m.tools[tools[0]]);
}
function setMaterial(mat, rebuild = true) {
  const size = mat === 'pine' ? [114.3, 88.9, 38.1] : [101.6, 63.5, 25.4];
  m.stock.setup(mat, size);
  $('matSel').value = mat;
  if (rebuild && view.tableFrame) { view.setStock(m.stock); fx?.clear(); }
}

// ---------------------------------------------------------------- lessons
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const LESSONS = [
  {
    title: 'Meet the PCNC 440', shots: ['ballscrew', 'belt'], sub: 'What moves, what stays still', setup: () => { setupOff(); },
    steps: [
      { say: 'Drag to look around. <b>Click the table</b>, the ground cast-iron plate that holds the work. It moves left and right: that is the <b>X axis</b>.', done: E => E.pick(p => p.mat === 'table') },
      { say: 'The table rides on the <b>saddle</b>, which moves toward and away from you: the <b>Y axis</b>. Now <b>click the head</b>, the white casting that carries the spindle up and down: the <b>Z axis</b>.', done: E => E.pick(p => p.grp === 'Z' || p.grp === 'S') },
      { say: '<b>Click the electrical cabinet</b> on the left. The Main Disconnect switch is on its side.', done: E => E.pick(p => p.mat === 'cabinet') },
      { say: 'Switch the view to <b>X-ray</b>. You can see the ballscrews that turn motor rotation into table movement, and the belt from the motor to the spindle.', hl: '[data-mode="xray"]', done: () => view.mode === 'xray' },
      { say: 'Try <b>Cutaway</b> too: the orange faces are where the section plane cuts the solid castings.', hl: '[data-mode="cutaway"]', done: () => view.mode === 'cutaway' },
    ],
  },
  {
    title: 'Power on', shots: ['cabinet', 'screen'], sub: 'Manual 3.5, Power On procedure', setup: () => { setupOff(); view.setMode('real'); syncMode(); },
    steps: [
      { say: 'Everything is off. Turn the <b>Main Disconnect</b> to ON.', hl: '#btnDisc', done: () => m.disconnect },
      { say: 'The E-stop is pressed in. <b>Twist the red E-stop</b> to release it (click it).', hl: '#btnEstop', done: () => !m.estop },
      { say: 'Press the green <b>Start</b> button on the operator box. It powers the axis drives.', hl: '#btnStart', done: () => m.drives },
      { say: 'Click the blinking <b>Reset</b> on PathPilot. The Machine OK light comes on.', hl: '#btnReset', done: () => m.state === 'READY' },
    ],
  },
  {
    title: 'Reference the mill', shots: ['ballscrew', 'stepper'], sub: 'Manual 4.2.1 and 5.1.1', setup: () => { setupPowered(); m.needReset = false; },
    steps: [
      { say: 'Without a reference the mill does not know where it is, so it has no soft limits. Click <b>REF Z first</b>: it lifts the tool as far as possible from the work.', hl: '#refz', done: () => m.refd.z,
        check: E => E.has('refStart', e => e.zFirst) ? 'You referenced X or Y before Z. With a tool in the spindle that can drag it through the work. Always Ref Z first.' : null },
      { say: 'Now <b>REF X</b> and <b>REF Y</b>. Watch the table run to its limit switches.', hl: '#refx', done: () => m.refd.x && m.refd.y },
    ],
  },
  {
    title: 'Jog the axes', shots: ['ballscrew', 'tslots'], sub: 'Manual 4.3, keyboard and jog buttons', setup: () => { setupRefd(); m.pos = { x: -127, y: -79.375, z: -30 }; },
    steps: [
      { say: 'Hold <b>→</b> (or X+) to jog X plus. Look closely: the <b>table moves left</b>, the tool stays put.', hl: '[data-jog="x,1"]', done: E => E.has('jog', e => e.axis === 'x' && e.dir > 0) && m.pos.x > -120 },
      { say: 'Hold <b>↑</b> (Y+). The table comes <b>toward you</b>.', hl: '[data-jog="y,1"]', done: E => E.has('jog', e => e.axis === 'y' && e.dir > 0) && m.pos.y > -70 },
      { say: 'Hold <b>Page Down</b> (Z−). The spindle comes <b>down</b>.', hl: '[data-jog="z,-1"]', done: E => E.has('jog', e => e.axis === 'z' && e.dir < 0) && m.pos.z < -45 },
      { say: 'Pick the <b>.001</b> step and tap Z− once. Each tap moves exactly 0.001 in: this is how you creep up to a surface.', hl: '[data-step="0.001"]', done: E => E.has('jog', e => e.step) },
    ],
  },
  {
    title: 'Run the spindle', shots: ['belt', 'nose'], sub: 'Manual 4.4, spindle and belt range', setup: () => { setupRefd(); m.changeTool(1); view.setTool(m.tools[1]); m.pos = { x: -127, y: -79.375, z: -20 }; },
    steps: [
      { say: 'The belt is on the <b>HI</b> pulleys (650 to 10,000 RPM). LO (300 to 4500) gives more torque for steel. Type <b>3000</b> in RPM and press Enter.', hl: '#rpmIn', done: () => m.rpmSet === 3000 },
      { say: 'Click <b>FWD</b>. Listen to the spindle and watch the RPM climb.', hl: '#btnFwd', done: () => m.rpm > 2900 },
      { say: 'Click <b>Stop</b>. Always wait for the spindle to stop before you reach in.', hl: '#btnSStop', done: () => m.spinDir === 0 && m.rpm < 5 },
    ],
  },
  {
    title: 'Set the work offset', shots: ['nose', 'tslots'], sub: 'Manual 5.1.6, touch off with paper', setup: () => { setupRefd(); m.pos = { x: C.x + 12, y: C.y - 9, z: -150 }; view.setTool(null); },
    steps: [
      { say: 'The work offset tells the mill where your part is. Type <b>0</b> in T and click <b>M6 G43</b>: the spindle is empty, so no tool length is applied.', hl: '#btnM6', done: E => E.has('tool', e => e.t === 0) },
      { say: 'Jog Z down until the <b>spindle nose pinches the paper</b> on top of the block. Finish with .001 steps. The light under the view turns green when the paper is pinched.', hl: '[data-jog="z,-1"]', done: () => { const g = m.gap(); return g !== null && g <= 0.1 && g >= -0.03; } },
      { say: 'Click <b>Zero Z</b>. Work Z = 0 is now the top of the block.', hl: '#zeroz', done: E => E.has('zero', e => e.axis === 'z' && e.gap !== null && e.gap <= 0.12 && e.gap >= -0.04),
        check: E => E.has('zero', e => e.axis === 'z' && (e.gap === null || e.gap > 0.12)) ? 'Z was zeroed with an air gap. Every cut will be that much too shallow. Jog down to the paper and Zero Z again.' : null },
      { say: 'Jog Z up a little, then jog X and Y until the spindle is over the <b>centre of the block</b>. Click <b>Zero X</b> and <b>Zero Y</b>.', hl: '#zerox', done: () => near(m.offsets.G54[0], C.x, 1.5) && near(m.offsets.G54[1], C.y, 1.5) && m.events !== null,
        check: E => E.has('zero', e => (e.axis === 'x' && !near(m.offsets.G54[0], C.x, 1.5)) || (e.axis === 'y' && !near(m.offsets.G54[1], C.y, 1.5))) ? 'That zero is more than 1.5 mm off the centre. Jog closer, then zero again.' : null },
    ],
  },
  {
    title: 'Measure tool lengths', shots: ['nose', 'macroCut'], sub: 'Manual 5.1.7, Touch Z', setup: () => { setupRefd(); m.offsets.G54 = [C.x, C.y, m.stock.top - SPEC.noseToTableMax]; m.pos = { x: C.x, y: C.y, z: -60 }; },
    steps: [
      { say: 'Type <b>1</b> in T and click <b>M6 G43</b>. Tool 1 is the 3/8" end mill in its TTS holder.', hl: '#btnM6', done: () => m.tool === 1 },
      { say: 'Jog down until the <b>tool tip pinches the paper</b>. Use the .001 step at the end.', hl: '[data-jog="z,-1"]', done: () => { const g = m.gap(); return g !== null && g <= 0.1 && g >= -0.03; } },
      { say: 'Click <b>Touch Z</b>. PathPilot stores the tool length. Check it in the tool table: about 3.22 in.', hl: '#btnTouch', done: E => E.has('touch', e => e.tool === 1 && Math.abs(e.len - m.tools[1].len) < 0.15) },
      { say: 'Jog up, load <b>Tool 2</b> (1/8" end mill), touch it off the same way and click <b>Touch Z</b>.', hl: '#toolIn', done: E => E.has('touch', e => e.tool === 2 && Math.abs(e.len - m.tools[2].len) < 0.15) },
    ],
  },
  {
    title: 'Make your first part', shots: ['macroCut', 'chips'], sub: 'Manual 5.1.8: pocket, then engrave PCNC', setup: () => { setupReady('pine', [1, 2]); loadProgram('first_part.ngc'); },
    steps: [
      { say: 'The pocket and engrave program is loaded (blue lines show the path). Drag <b>Maxvel</b> down to <b>0 %</b>: the program will start but nothing will move.', hl: '#ovMax', done: () => m.maxvel <= 0.01 },
      { say: 'Click <b>Cycle start</b>. The spindle starts.', hl: '#btnCycle', done: E => E.has('cycleStart') },
      { say: 'Now raise <b>Maxvel</b> slowly. As the tool comes down, check that the DRO Z reads about 0.1 when the tool is 0.1 in above the block. If it looks wrong, press Stop.', hl: '#ovMax', done: () => m.maxvel >= 0.5 && m.load.cutting },
      { say: 'At the tool change PathPilot stops and asks for <b>Tool 2</b>. Put it in and click <b>Cycle start</b> to confirm.', hl: '#btnCycle', done: E => E.has('cycleStart', e => e.resume) && m.tool === 2 },
      { say: 'Let it finish. Watch the chips and the hot spots in the <b>Heat</b> view.', done: E => E.has('programEnd') },
    ],
  },
  {
    title: 'Feeds, speeds and heat', shots: ['chips', 'macroCut'], sub: 'Aluminium 6061 with a carbide end mill', setup: () => { setupReady('al6061', [4, 3]); loadProgram('aluminium_slot_drill.ngc'); },
    steps: [
      { say: 'Switch to the <b>Heat</b> view, then click <b>Cycle start</b>.', hl: '[data-mode="heat"]', done: E => view.mode === 'heat' && E.has('cycleStart') },
      { say: 'While it slots, push the <b>Feed</b> override to <b>150 %</b>. Watch spindle load climb toward the 0.75 hp limit.', hl: '#ovFeed', done: () => m.feedOv >= 1.45 && m.load.cutting && m.load.loadPct > 70,
        check: E => E.has('alarm', e => e.code === 'STALL') ? 'That stalled the spindle: more torque than 0.75 hp can give. Reset, Ref, and keep load under about 90 %.' : null },
      { say: 'Bring Feed back to 100 % and turn <b>Coolant</b> on. The tool tip temperature drops.', hl: '#btnCool', done: () => m.coolant && m.feedOv <= 1.05 },
      { say: 'Let the program finish: it changes to the 1/4" drill and peck-drills three holes (G83).', done: E => E.has('programEnd') },
    ],
  },
  {
    title: 'Stop a crash', shots: ['glass', 'hero'], sub: 'E-stop, recover, reference again', setup: () => { setupReady('pine', [1]); m.toolLen[1] = 0; m.tlo = 0; m.interp.tlo = 0; loadProgram('first_part.ngc'); },
    steps: [
      { say: 'Someone forgot to measure Tool 1: its length is 0 in the tool table, so the mill thinks the tip is 3.2 in higher than it is. Look at the toolpath: it dives into the vise. Set <b>Maxvel to 10 %</b> and click <b>Cycle start</b>.', hl: '#ovMax', done: E => E.has('cycleStart') && m.maxvel <= 0.15 },
      { say: 'Watch the tool come down. Before it hits, press the <b>E-stop</b>.', hl: '#btnEstop', done: E => E.has('estop', e => e.pressed) && !E.has('crash'),
        check: E => E.has('crash') ? 'Too late: it crashed. In real life that is a broken tool and maybe a damaged spindle. The lesson restarts.' : null, restartOn: 'crash' },
      { say: 'E-stop de-references the mill. Release the E-stop, press <b>Start</b>, click <b>Reset</b>, then <b>Ref Z, X, Y</b> again.', hl: '#btnEstop', done: () => m.state === 'READY' && m.refd.x && m.refd.y && m.refd.z },
      { say: 'Fix the cause: load <b>T1</b>, touch it off on the block (<b>Touch Z</b>). The toolpath moves back up where it belongs.', hl: '#btnTouch', done: E => E.has('touch', e => e.tool === 1 && Math.abs(e.len - m.tools[1].len) < 0.15) },
    ],
  },
  {
    title: 'Spindle won\'t turn', shots: ['cabinet', 'belt'], sub: 'Troubleshooting, Tormach knowledge base', setup: () => { setupReady('pine', [1]); setFault('F1', true); },
    steps: [
      { say: 'The operator says the spindle will not start. Set RPM to 2000 and click <b>FWD</b>. Watch the RPM readout.', hl: '#btnFwd', done: E => m.spinDir !== 0 && m.rpm < 5 && E.has('spindle', e => e.on) },
      { say: 'Axes jog, so 48 V and the MX3660 are fine. Switch to the <b>Engineering</b> view and scroll to the live schematic: follow the spindle supply from the disconnect to the BLDC drive.', hl: '[data-mode="engineering"]', done: () => view.mode === 'engineering' },
      { say: 'Find the dead link: click the part that interrupts the spindle supply (in the schematic or in 3D).', done: E => E.pick(p => p.comp === 'F1') || E.has('schemPick', e => e.id === 'F1'),
        check: E => E.pick(p => p.comp && p.comp !== 'F1') || E.has('schemPick', e => e.id !== 'F1') ? 'Not that one. The BLDC drive shows "no power": trace its L1 feed back toward the fuses.' : null },
      { say: 'F1 (6 A) is blown. Before you open the cabinet, turn the <b>Main Disconnect OFF</b> (manual: electrical shock hazard).', hl: '#btnDisc', done: () => !m.disconnect },
      { say: 'Replace the fuse: untick <b>Fuse F1 blown</b> in Fault injection.', hl: '#faults', done: () => !elec.has('F1') },
      { say: 'Power up the normal way (disconnect, release E-stop, Start, Reset, Ref) and run the spindle at 2000 RPM.', done: () => m.rpm > 1800 },
    ],
  },
];
function setFault(id, on) {
  if (on) elec.faults.add(id); else elec.faults.delete(id);
  m.beltBroken = elec.has('BELT'); m.spindleDoorOpen = elec.has('DOOR');
  document.querySelectorAll('#faults input').forEach(i => { i.checked = elec.has(i.value); i.parentElement.classList.toggle('on', i.checked); });
}

const L = { i: 0, step: 0, ev: [], done: new Set(), mistakes: 0, tipShown: null };
const E = {
  has: (type, pred = () => true) => L.ev.some(e => e.type === type && pred(e)),
  pick: pred => L.ev.some(e => e.type === 'pick' && pred(e.info)),
};
function startLesson(i) {
  L.i = (i + LESSONS.length) % LESSONS.length; L.step = 0; L.ev = []; L.tipShown = null;
  const les = LESSONS[L.i];
  if (view.tableFrame) { view.setCompare(null); view.setPartGhost(null); view.setMarkers([]); $('vcard').hidden = true; }   // leave "your job" mode
  if (cinema?.active) endCine();
  les.setup();
  // controls the lesson never asks for stay parked; the Controls chip overrides
  L.parkManual = false;
  park(!les.steps.some(s => s.hl && [...document.querySelectorAll(s.hl)].some(e => e.closest('.rail.right'))));
  m.phys = { ...m.pos };
  view.setStock(m.stock); view.setTool(m.tools[m.tool] || null);
  if (!PROGRAMS[m.prog?.name]) { m.prog = null; renderProgram(); }
  syncControls(); renderLesson(); renderLessons(); refreshBackplot();
  logEvent({ type: 'lesson', text: les.title });
}
function renderLesson() {
  const les = LESSONS[L.i], st = les.steps[L.step];
  $('lessonTitle').textContent = les.title;
  $('lessonSub').textContent = les.sub;
  $('coachKicker').textContent = `Lesson ${L.i + 1}`;
  if (st) {
    $('stepCount').textContent = `Step ${L.step + 1} of ${les.steps.length}`;
    $('coach').innerHTML = st.say;
  } else {
    $('stepCount').textContent = 'Complete';
    $('coach').innerHTML = `Lesson complete. <b>${L.mistakes ? L.mistakes + ' warning' + (L.mistakes > 1 ? 's' : '') : 'No mistakes'}</b>. Go on to the next lesson, go back, or keep practising here.`;
  }
  // finished: offer previous / next lesson right on the card
  $('lessonNav').hidden = !!st;
  $('btnPrevLesson').hidden = L.i === 0;
  $('btnNextLesson').hidden = L.i === LESSONS.length - 1;
  $('stepBar').style.width = `${(L.step / les.steps.length) * 100}%`;
  document.querySelectorAll('.hl').forEach(e => e.classList.remove('hl'));
  if (st?.hl) document.querySelectorAll(st.hl).forEach(e => e.classList.add('hl'));
  guides?.show(st ? GUIDES[les.title]?.[L.step] || null : null);
  syncDock(); renderWatch();
}
const TRACKS = [['Basics', 0, 5], ['Setup', 5, 7], ['Cutting', 7, 9], ['Recovery', 9, 11]];
function renderLessons() {
  const nav = $('lessons');
  if (!nav.children.length) TRACKS.forEach(([name, a, b]) => {
    const g = document.createElement('div'); g.className = 'track';
    g.innerHTML = `<span class="tn">${name}</span><div class="tl"></div>`;
    LESSONS.slice(a, b).forEach((l, j) => {
      const btn = document.createElement('button'); btn.className = 'p'; btn.title = `${a + j + 1}. ${l.title}`; btn.setAttribute('aria-label', btn.title);
      btn.onclick = () => startLesson(a + j); g.lastChild.appendChild(btn);
    });
    nav.appendChild(g);
  });
  nav.querySelectorAll('.p').forEach((b, i) => { b.classList.toggle('cur', i === L.i); b.classList.toggle('done', L.done.has(i)); });
  nav.querySelectorAll('.track').forEach((g, k) => {
    const [name, a, b] = TRACKS[k], cur = L.i >= a && L.i < b;
    g.classList.toggle('cur', cur); g.firstChild.textContent = cur ? `${name} · ${L.i + 1} of ${LESSONS.length}` : name;
  });
}
/** Park the machine-control rail (true) or open it. */
function park(on) {
  document.body.classList.toggle('park', on);
  $('btnControls').setAttribute('aria-pressed', String(!on));
  $('modsState').textContent = on ? 'Parked' : 'Open';
}
/** Dock follows the lesson: a step that asks for a view rings that mode and names it. */
function syncDock() {
  const want = document.querySelector('#modes .hl');
  const tag = $('dockTag');
  tag.hidden = !want || want.getAttribute('aria-checked') === 'true';
  if (!tag.hidden) tag.textContent = `Lesson: switch to ${want.getAttribute('aria-label')}`;
}
const shotName = s => s.name.replace(/^[^:]+:\s*/, '').replace(/^./, c => c.toUpperCase());
/** "Watch it up close": the lesson's first cinema shot, one click from the coach. */
function renderWatch() {
  const id = LESSONS[L.i].shots?.[0], s = cinema?.SHOTS.find(q => q.id === id), w = $('watch');
  w.hidden = !s; if (!s) return;
  w.innerHTML = `<i class="thumb ${SHOT_GROUP[id]}" ${shotImg(id)}><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></i><span><b>Watch it up close</b><small>Cinema · ${shotName(s)}</small></span>`;
  w.onclick = () => playShot(id);
}
/** Step feedback: a check pop + soft two-note chime on success, a shake on a mistake. */
function feedback(kind) {
  const c = document.querySelector('.coach'); c.classList.remove('pop', 'shake'); void c.offsetWidth; c.classList.add(kind === 'ok' ? 'pop' : 'shake');
  const ac = audio.ctx; if (!ac || !audio.on) return;
  const notes = kind === 'ok' ? [880, 1318.5] : [220, 196];
  notes.forEach((f, i) => { const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + i * 0.09;
    o.type = kind === 'ok' ? 'sine' : 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.09, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.35);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + 0.4); });
}
function tip(text, kind = 'warn') {
  const t = $('tip'); t.hidden = !text; t.textContent = text || ''; t.className = 'tip ' + kind;
}
function judge() {
  const les = LESSONS[L.i], st = les.steps[L.step];
  if (!st) return;
  if (st.check) { const w = st.check(E); if (w && w !== L.tipShown) { L.tipShown = w; L.mistakes++; tip(w); feedback('bad'); if (st.restartOn && E.has(st.restartOn)) setTimeout(() => startLesson(L.i), 3500); return; } }
  if (st.done(E)) {
    L.step++; L.ev = []; L.tipShown = null; tip(null); feedback('ok');
    if (L.step >= les.steps.length) { L.done.add(L.i); renderLessons(); tip('Done. Use Next lesson below to carry on.', 'ok'); }
    renderLesson();
  }
}

// ---------------------------------------------------------------- program UI
/** Showcase programs run straight away: power on, home, clamp the right block and measure the tools the program calls. */
function prepareShowcase(name) {
  const p = PRESETS[name], tools = [...new Set([...p.text.matchAll(/T(\d+)\s*M6/g)].map(x => +x[1]))];
  if (view.tableFrame) { view.setCompare(null); view.setPartGhost(null); view.setMarkers([]); $('vcard').hidden = true; }
  if (cinema?.active) endCine();
  setupReady(p.mat, tools);
  m.phys = { ...m.pos };
  view.setStock(m.stock); view.setTool(m.tools[m.tool] || null); fx?.clear();
  loadProgram(name);
  L.parkManual = true; park(false);   // show the controls so Cycle start is in reach
  syncControls(); refreshBackplot();
  toast(`Ready: ${p.mat === 'pine' ? 'pine' : 'aluminium'} block clamped, ${tools.map(t => 'T' + t).join(', ')} measured. Press Cycle start.`);
}
function loadProgram(name, text) {
  const p = PROGRAMS[name];
  const src = text ?? p.text;
  if (p && p.mat && p.mat !== m.stock.matKey && !text) setMaterial(p.mat);
  m.loadProgram(src, name);
  $('progSel').value = PROGRAMS[name] ? name : '';
  $('progName').textContent = p?.note || '';
  $('gedit').value = src;
  renderProgram(); refreshBackplot();
}
function renderProgram() {
  const ol = $('glist'); ol.innerHTML = '';
  if (!m.prog) return;
  const frag = document.createDocumentFragment();
  m.prog.lines.forEach(l => { const li = document.createElement('li'); li.textContent = l || ' '; if (/^\s*\(/.test(l)) li.className = 'c'; frag.appendChild(li); });
  ol.appendChild(frag);
  lastLine = -2;
}
let lastLine = -2;
function updateProgramLine() {
  const ln = m.prog ? m.prog.line : -1;
  if (ln === lastLine) return;
  const ol = $('glist');
  ol.children[lastLine]?.classList.remove('cur');
  const li = ol.children[ln];
  if (li) { li.classList.add('cur'); const top = li.offsetTop - ol.clientHeight / 2; ol.scrollTop = top; }
  lastLine = ln;
}
/** Dry-run the program for the backplot, using what the controller *believes* (offsets, measured lengths) and
 *  the physical tool lengths, so a wrong offset shows up as a path going into the work. */
function refreshBackplot() {
  if (!m.prog || !$('plot').checked) { view.setBackplot(null); return; }
  let tool = m.tool;
  // a copy of the offsets: G10 / G92 in the program must not change the machine while plotting
  const ip = new Interp({ offsets: JSON.parse(JSON.stringify(m.offsets)), g30: [...m.g30], toolLen: h => m.toolLen[h] ?? 0, toolInSpindle: () => tool });
  ip.tlo = m.tlo; ip.tloOn = m.tloOn; ip.units = m.units;
  let cur = [m.pos.x, m.pos.y, 0];
  const pts = [];
  const tip = (p, t) => [p[0] + 127, p[1] + 105.875, SPEC.noseToTableMax + p[2] - (t ? m.tools[t].len : 0)];
  pts.push({ p: tip(cur, tool), rapid: true });
  for (let i = 0; i < m.prog.lines.length && pts.length < 60000; i++) {
    let acts; try { acts = ip.exec(m.prog.lines[i], i, cur); } catch { break; }
    for (const a of acts) {
      if (a.k === 'tool') tool = a.t;
      if (a.k === 'move') { cur = a.to; pts.push({ p: tip(cur, tool), rapid: a.rapid }); }
      if (a.k === 'end') i = 1e9;
    }
  }
  view.setBackplot(pts);
}

// ---------------------------------------------------------------- DRO
function buildDRO() {
  const d = $('dro');
  for (const ax of ['x', 'y', 'z']) {
    d.insertAdjacentHTML('beforeend', `<span class="ax">${ax.toUpperCase()}</span><span class="v" id="dro${ax}">0.0000<small id="mach${ax}"></small></span>
      <button id="ref${ax}" title="Reference ${ax.toUpperCase()}">REF ${ax.toUpperCase()}</button><button id="zero${ax}" title="Zero ${ax.toUpperCase()} (set work offset)">ZERO</button>`);
  }
  for (const ax of ['x', 'y', 'z']) {
    $('ref' + ax).onclick = () => m.ref(ax);
    $('zero' + ax).onclick = () => { m.zeroAxis(ax); refreshBackplot(); };
  }
}
const fmt = (mm, u = m.units) => u === 'in' ? (mm / MM).toFixed(4) : mm.toFixed(3);

// ---------------------------------------------------------------- controls
let jogStep = 0;
function bind() {
  $('btnDisc').onclick = () => { m.setDisconnect(!m.disconnect); };
  $('btnEstop').onclick = () => { m.estop ? m.releaseEStop() : m.pressEStop(); };
  $('btnStart').onclick = () => m.pressStart();
  $('btnReset').onclick = () => m.clickReset();
  $('btnCycle').onclick = () => { m.cycleStart(); if (m.tool !== (view.toolDef?.n ?? 0)) view.setTool(m.tools[m.tool] || null); };
  $('btnHold').onclick = () => m.feedHold();
  $('btnStopP').onclick = () => m.stopProgram();
  $('btnCool').onclick = () => { if (!m.ready()) return m.warn('Machine is not ready.'); m.coolant = !m.coolant; m.emit('coolant', { on: m.coolant }); };
  const ov = (id, key, f) => { $(id).oninput = e => { m[key] = e.target.value / 100; $(id + 'V').textContent = e.target.value + '%'; f?.(); }; };
  ov('ovFeed', 'feedOv'); ov('ovRpm', 'rpmOv'); ov('ovMax', 'maxvel');
  $('jogPct').oninput = e => { m.jogPct = e.target.value / 100; $('jogPctV').textContent = e.target.value + '%'; };
  document.querySelectorAll('#steps button').forEach(b => b.onclick = () => {
    jogStep = parseFloat(b.dataset.step);
    document.querySelectorAll('#steps button').forEach(x => x.setAttribute('aria-pressed', x === b));
    $('jogMode').textContent = jogStep ? `Step ${b.textContent} in` : 'Continuous';
  });
  document.querySelectorAll('.jog button').forEach(b => {
    const [ax, d] = b.dataset.jog.split(','); const dir = +d;
    b.onpointerdown = e => { e.preventDefault(); b.setPointerCapture(e.pointerId); doJog(ax, dir); };
    b.onpointerup = b.onpointercancel = () => { if (!jogStep) m.jogStop(); };
  });
  $('rpmIn').onchange = e => { const v = parseInt(e.target.value, 10); if (v >= 0) m.setRpm(v); };
  $('rpmIn').onkeydown = e => { if (e.key === 'Enter') e.target.onchange(e); };
  $('btnFwd').onclick = () => { const v = parseInt($('rpmIn').value, 10); if (v !== m.rpmSet) m.setRpm(v); m.spindleFwd(); };
  $('btnSStop').onclick = () => m.spindleStop();
  document.querySelectorAll('#range button').forEach(b => b.onclick = () => m.setRange(b.dataset.range));
  $('btnM6').onclick = () => {
    const t = parseInt($('toolIn').value, 10) || 0;
    if (!m.ready()) return m.warn('Machine is not ready.');
    if (m.changeTool(t)) { view.setTool(m.tools[t] || null); refreshBackplot(); }
  };
  $('btnTouch').onclick = () => { m.touchZ(0); refreshBackplot(); };
  $('mdi').onkeydown = e => { if (e.key === 'Enter' && e.target.value.trim()) { m.mdi(e.target.value.trim()); logEvent({ type: 'mdi', text: e.target.value.trim() }); e.target.value = ''; } };
  document.querySelectorAll('#modes button').forEach(b => b.onclick = () => { view.setMode(b.dataset.mode); syncMode(); });
  const camMenu = open => { $('cams').hidden = !open; $('btnCam').setAttribute('aria-expanded', open); };
  $('btnCam').onclick = () => camMenu($('cams').hidden);
  document.querySelectorAll('#cams button').forEach(b => b.onclick = () => { setCam(b.dataset.cam); $('camName').textContent = b.textContent; camMenu(false); });
  addEventListener('pointerdown', e => { if (!e.target.closest('.dockcam')) camMenu(false); });
  dockTips();
  $('doors').onchange = e => view.setDoors(e.target.checked);
  $('isolate').onchange = e => iso?.set(e.target.checked);
  $('plot').onchange = refreshBackplot;
  $('btnControls').onclick = () => { L.parkManual = true; park(!document.body.classList.contains('park')); };
  // sound button opens the mixer: master on/off (machine + makerspace), makerspace level, music level
  const mixOpen = open => { $('mixer').hidden = !open; $('btnSound').setAttribute('aria-expanded', open); };
  $('btnPrevLesson').onclick = () => startLesson(L.i - 1);
  $('btnNextLesson').onclick = () => startLesson(L.i + 1);
  $('btnSound').onclick = () => { if ($('mixer').hidden) startSound(); mixOpen($('mixer').hidden); };
  addEventListener('pointerdown', e => { if (!e.target.closest('#mixer, #btnSound')) mixOpen(false); });
  $('mxOn').onchange = e => { audio.on = e.target.checked; ambience?.set('on', audio.on); $('btnSound').setAttribute('aria-pressed', audio.on); };
  $('mxRoom').oninput = e => ambience?.set('room', +e.target.value);
  $('mxMusic').oninput = e => ambience?.set('music', +e.target.value);
  const sel = $('progSel');
  const opts = names => names.map(n => `<option>${n}</option>`).join('');
  sel.innerHTML = '<option value="">Load program…</option>'
    + `<optgroup label="Lessons">${opts(Object.keys(PROGRAMS).filter(n => !PRESETS[n]))}</optgroup>`
    + `<optgroup label="Showcase">${opts(Object.keys(PRESETS))}</optgroup>`;
  sel.onchange = () => { if (PRESETS[sel.value]) prepareShowcase(sel.value); else if (sel.value) loadProgram(sel.value); };
  $('btnEdit').onclick = () => {
    const ed = $('gedit'), editing = !ed.hidden;
    if (editing) { loadProgram(m.prog?.name || 'edited.ngc', ed.value); }
    ed.hidden = editing; $('glist').hidden = !editing; $('btnEdit').textContent = editing ? 'Edit' : 'Apply';
  };
  $('matSel').onchange = e => { setMaterial(e.target.value); };
  // keyboard jog (manual 4.3.1)
  const keys = { ArrowRight: ['x', 1], ArrowLeft: ['x', -1], ArrowUp: ['y', 1], ArrowDown: ['y', -1], PageUp: ['z', 1], PageDown: ['z', -1] };
  addEventListener('keydown', e => {
    if (e.target.closest('input, textarea, select')) return;
    const k = keys[e.key]; if (!k) return;
    e.preventDefault(); if (e.repeat && jogStep) return; if (e.repeat) return;
    doJog(k[0], k[1]);
  });
  addEventListener('keyup', e => { if (keys[e.key] && !jogStep) m.jogStop(); });
  // picking
  let down = null;
  $('c').addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
  $('c').addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
    const info = view.pick(e); if (info) { L.ev.push({ type: 'pick', info, t: m.t }); showHover(e, info, true); }
  });
  let hoverT = 0;
  $('c').addEventListener('pointermove', e => { const now = performance.now(); if (now - hoverT < 90) return; hoverT = now; const info = view.pick(e); showHover(e, info); });
  $('c').addEventListener('pointerleave', () => { $('hover').hidden = true; });
}
function doJog(ax, dir) { audio.start(); m.jog(ax, dir, jogStep ? jogStep * MM : undefined); if (jogStep) m.events.push({ type: 'jog', axis: ax, dir, step: jogStep, t: m.t }); }

const FRIENDLY = info => {
  if (!info) return null;
  const P = (info.part || '').replace(/\?+/g, '').replace(/_+$/, '').trim();
  const by = {
    table: 'Table · X axis (cast iron, 18 × 6.3 in, three T-slots)', glass: 'Polycarbonate window', stand: 'Stand', pan: 'Chip tub',
    bellows: 'Way cover', cabinet: 'Electrical cabinet · Main Disconnect on its side', enclosure: 'Enclosure panel', motor: 'Stepper motor',
    stock: 'Workpiece', vise: '4 in CNC vise', tool: info.part, handle: 'Handle',
  };
  let label = by[info.mat];
  if (info.mat === 'motor') label = info.grp === 'X' ? 'X-axis stepper motor (moves with the table)' : /Z|04-002/.test(P) ? 'Z-axis stepper motor' : 'Y-axis stepper motor';
  if (!label && info.grp === 'Y') label = 'Saddle · Y axis';
  if (!label && (info.grp === 'Z' || info.grp === 'S')) label = info.grp === 'S' ? 'Spindle nose · R8 taper (rotates)' : info.mat === 'headcover' ? 'Head cover (motor and belt inside)' : 'Head · Z axis (spindle cartridge)';
  if (info.mat === 'internal') return { label: info.name, part: `PN ${info.pn} · ${info.asm} · ${info.src}` };
  if (!label && info.mat === 'casting') label = (info.cy ?? 0) > 1.0 ? 'Column' : 'Base';
  if (!label) label = 'Hardware';
  return { label, part: P };
};
function showHover(e, info, sticky) {
  const h = $('hover'), f = FRIENDLY(info);
  if (!f) { h.hidden = true; return; }
  const r = $('c').getBoundingClientRect();
  h.innerHTML = `<b>${f.label}</b>${f.part && !/^NAUO/.test(f.part) ? `<span class="small">${f.part}</span>` : ''}`;
  h.style.left = e.clientX - r.left + 'px'; h.style.top = e.clientY - r.top + 'px'; h.hidden = false;
}

const NOTES = {
  real: 'Tormach CAD with PBR materials. Hover any part for its name.',
  xray: 'Covers turn to glass. Ballscrews, ball nuts and the spindle belt drive are shown (lead ASSUMED 5 mm).',
  heat: 'False colour by temperature. Workpiece range rescales to the hottest point; machine parts 20 to 80 °C.',
  cutaway: 'Section plane through the spindle axis. Orange faces are cut solid material.',
  forces: 'Tool bending drawn 400× larger than real so you can see it. Values are in the dashboard.',
  engineering: 'Every shell is glass. Ballscrews, nuts, bearings, steppers (coil current), BLDC (phases, halls), belt, lube lines and the wired cabinet run live. Hover any part for its part number.',
};
function syncMode() {
  document.querySelectorAll('#modes button').forEach(b => b.setAttribute('aria-checked', b.dataset.mode === view.mode));
  $('legend').hidden = view.mode !== 'heat';
  $('modeNote').textContent = view.mode === 'real' ? '' : NOTES[view.mode];
  syncDock();
  m.stock.dirty = { x0: 0, y0: 0, x1: m.stock.nx - 1, y1: m.stock.ny - 1 };
  view.stockMesh?.update(true, view.mode === 'heat' ? heatRange() : null);
}
const CAMS = {
  overview: { pos: [1.75, 1.95, -2.75], tgt: [0.08, 0.92, 0.1] },
  operator: { pos: [-0.35, 1.55, -1.55], tgt: [0.25, 1.05, 0.1] },
  head: { pos: [0.5, 1.62, -0.4], tgt: [0.0, 1.32, 0.2] },
};
function setCam(c) {
  view.follow = c === 'cut';
  if (c === 'cut') view.cut(); else view.frame(CAMS[c]);
}
function heatRange() { return { lo: 20, hi: Math.max(60, Math.ceil(m.stock.maxTemp() / 20) * 20) }; }

function syncControls() {
  $('btnDisc').setAttribute('aria-pressed', m.disconnect); $('btnDisc').querySelector('span').textContent = m.disconnect ? 'ON' : 'OFF';
  $('btnEstop').setAttribute('aria-pressed', m.estop);
  $('btnStart').classList.toggle('lit', m.drives);
  $('btnReset').classList.toggle('blink', m.disconnect && !m.estop && m.drives && m.needReset);
  const st = m.state; const s = $('state'); s.textContent = st;
  s.className = 'state ' + (st === 'READY' ? 'ready' : st === 'ESTOP' ? 'estop' : st === 'ALARM' ? 'alarm' : st === 'RESET' ? 'reset' : '');
  $('ledOk').classList.toggle('on', st === 'READY');
  $('ledRef').classList.toggle('on', m.refd.x && m.refd.y && m.refd.z);
  $('units').textContent = m.units === 'in' ? 'G20 inch' : 'G21 mm';
  for (const ax of ['x', 'y', 'z']) $('ref' + ax).classList.toggle('refd', m.refd[ax]);
  document.querySelectorAll('#range button').forEach(b => b.setAttribute('aria-checked', b.dataset.range === m.range));
  $('btnCool').setAttribute('aria-pressed', m.coolant);
  $('ovMax').value = Math.round(m.maxvel * 100); $('ovMaxV').textContent = Math.round(m.maxvel * 100) + '%';
  $('ovFeed').value = Math.round(m.feedOv * 100); $('ovFeedV').textContent = Math.round(m.feedOv * 100) + '%';
}

// ---------------------------------------------------------------- dashboard
const hist = { load: [], force: [], tool: [], stock: [] };
const HN = 240;
let tSample = 0;
function sample(dt) {
  tSample += dt; if (tSample < 0.25) return; tSample = 0;
  const push = (k, v) => { hist[k].push(v); if (hist[k].length > HN) hist[k].shift(); };
  push('load', m.load.loadPct); push('force', m.load.Fc); push('tool', m.temps.tool); push('stock', m.stock.maxTemp());
}
function drawTrend(id, data, lo, hiMin, ref) {
  const cv = $(id), dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== w * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  const hi = Math.max(hiMin, ...data, ref || 0) * 1.1;
  const y = v => h - 6 - (v - lo) / (hi - lo) * (h - 14);
  g.strokeStyle = 'rgba(255,255,255,.06)'; g.lineWidth = 1;
  for (let i = 1; i < 4; i++) { const yy = 4 + i * (h - 10) / 4; g.beginPath(); g.moveTo(0, yy); g.lineTo(w, yy); g.stroke(); }
  if (ref) { g.strokeStyle = 'rgba(242,163,58,.6)'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(0, y(ref)); g.lineTo(w, y(ref)); g.stroke(); g.setLineDash([]); }
  g.fillStyle = 'rgba(255,255,255,.35)'; g.font = '10px Manrope, sans-serif'; g.fillText(Math.round(hi / 1.1), 4, 12);
  if (data.length < 2) return;
  g.strokeStyle = '#7f9c30'; g.lineWidth = 2; g.beginPath();
  data.forEach((v, i) => { const x = (i / (HN - 1)) * w; i ? g.lineTo(x, y(v)) : g.moveTo(x, y(v)); });
  g.stroke();
}
function gauge(k, v, unit, cls = '') { return `<div class="gauge ${cls}"><div class="k">${k}</div><div class="v">${v}<small>${unit}</small></div></div>`; }
function renderDash() {
  const Ld = m.load, tool = m.tools[m.tool], inch = m.units === 'in';
  const lp = Ld.loadPct;
  const fz = Ld.fz || 0;
  const sfm = tool ? Math.PI * tool.dia * m.rpm / 1000 : 0; // m/min
  $('gauges').innerHTML = [
    gauge('Spindle load', lp.toFixed(0), '%', lp > 95 ? 'bad' : lp > 80 ? 'warn' : Ld.cutting ? 'ok' : ''),
    gauge('Cutting power', Ld.Pc.toFixed(0), 'W'),
    gauge('Chip load', inch ? (fz / MM).toFixed(4) : fz.toFixed(3), inch ? 'in/tooth' : 'mm/tooth', Ld.cutting && Ld.hm < 0.012 ? 'warn' : ''),
    gauge('Removal rate', inch ? (Ld.mrr * 60 / 16387).toFixed(2) : (Ld.mrr * 60 / 1000).toFixed(1), inch ? 'in³/min' : 'cm³/min'),
    gauge('Cutting force', Ld.Fc.toFixed(0), 'N'),
    gauge('Tool deflection', (Ld.defl * 1000).toFixed(0), 'µm', Ld.defl > 0.05 ? 'warn' : ''),
    gauge('Surface speed', inch ? (sfm * 3.281).toFixed(0) : sfm.toFixed(0), inch ? 'SFM' : 'm/min'),
    gauge('Bending stress', Ld.stress.toFixed(0), `MPa / ${tool ? tool.sMax : '—'}`, tool && Ld.stress > tool.sMax * 0.7 ? 'bad' : ''),
  ].join('');
  $('tvLoad').textContent = lp.toFixed(0) + ' %'; $('tvForce').textContent = Ld.Fc.toFixed(0) + ' N';
  $('tvTool').textContent = m.temps.tool.toFixed(0) + ' °C'; $('tvStock').textContent = m.stock.maxTemp().toFixed(0) + ' °C';
  drawTrend('trLoad', hist.load, 0, 100, 100); drawTrend('trForce', hist.force, 0, 50);
  drawTrend('trTool', hist.tool, 20, 60); drawTrend('trStock', hist.stock, 20, 60, isFinite(m.stock.mat.char) ? m.stock.mat.char : 0);
  // tool table
  $('ttable').querySelector('tbody').innerHTML = [0, ...Object.keys(m.tools).map(Number)].map(n => {
    const t = m.tools[n]; const len = m.toolLen[n] ?? 0;
    return `<tr class="${n === m.tool ? 'cur' : ''}"><td>${n}</td><td>${t ? t.name : 'Empty spindle (nose)'}</td><td>${t ? (inch ? (t.dia / MM).toFixed(4) : t.dia.toFixed(2)) : ''}</td><td class="${t && !len ? 'unset' : ''}">${t ? (len ? fmt(len) : 'not set') : fmt(0)}</td></tr>`;
  }).join('');
  const T = m.temps, rows = [['Way oil film', 20 + m.wayOil * 60, `${Math.round(m.wayOil * 100)} %`], ['Lube reservoir', 20 + m.lubeTank * 60, `${Math.round(m.lubeTank * 100)} %`], ['Spindle bearings', T.spindle], ['Spindle motor', T.motor], ['X stepper', T.mx], ['Y stepper', T.my], ['Z stepper', T.mz], ['Drives / cabinet', T.drive]];
  $('mtemps').innerHTML = rows.map(([k, v, txt]) => `<div><span><i style="background:${'#' + heatColor(v, 20, 80).getHexString()}"></i>${k}</span><b>${txt ?? v.toFixed(1) + ' °C'}</b></div>`).join('');
}
const evs = [];
function logEvent(e) {
  const map = {
    alarm: ['bad', e.text], crash: ['bad', `Collision: ${e.part || 'tool'} hit ${e.what}`], toolBreak: ['bad', `Tool ${e.tool} broke`], warn: ['warn', e.text],
    estop: [e.pressed ? 'bad' : '', e.pressed ? 'E-stop pressed' : 'E-stop released'], start: ['', 'Drives powered (Start)'], reset: ['good', 'Reset: machine OK'],
    ref: ['good', `${e.axis?.toUpperCase()} referenced`], deref: ['warn', 'Axes de-referenced'], tool: ['', `Tool ${e.t} loaded (M6 G43)`],
    zero: ['', `Zero ${e.axis?.toUpperCase()}`], touch: ['good', `Tool ${e.tool} length ${fmt(e.len)}`], cycleStart: ['', e.resume ? 'Cycle start (resume)' : 'Cycle start'],
    programEnd: ['good', 'Program end'], toolRequest: ['warn', `Insert tool ${e.t}, then Cycle start`], load: ['', 'Program loaded: ' + e.name],
    disconnect: ['', 'Main disconnect ' + (e.on ? 'ON' : 'OFF')], spindle: ['', e.on ? `Spindle FWD ${e.rpm} RPM` : 'Spindle stop'],
    lesson: ['', 'Lesson: ' + e.text], mdi: ['', 'MDI ' + e.text], feedhold: ['warn', 'Feedhold'], stop: ['', 'Program stopped'], coolant: ['', 'Coolant ' + (e.on ? 'on' : 'off')],
    pause: ['warn', e.why], oil: ['good', 'Way oil pumped to all slides and ball nuts'], fault: [e.on ? 'bad' : 'good', (e.on ? 'Fault injected: ' : 'Fault cleared: ') + e.label],
  }[e.type];
  if (!map) return;
  evs.unshift({ t: m.t, cls: map[0], text: map[1] });
  if (evs.length > 120) evs.pop();
  $('evList').innerHTML = evs.map(x => `<li class="${x.cls}"><span>${fmtT(x.t)}</span><span>${x.text}</span></li>`).join('');
  $('evCount').textContent = evs.length + ' events';
}
const fmtT = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
let toastT = 0;
function toast(text) { const t = $('toast'); t.textContent = text; t.hidden = false; toastT = 4; }

// ---------------------------------------------------------------- loop
function handleEvents() {
  for (const e of m.drain()) {
    L.ev.push(e);
    logEvent(e);
    if (e.type === 'warn') toast(e.text);
    if (e.type === 'crash' || e.type === 'toolBreak') { audio.thump(); }
    if (e.type === 'crash' && m.crashAt) view.setMarkers([{ at: m.crashAt, sev: 'error', active: true }]);
    if (e.type === 'tool' || e.type === 'toolRequest') { if (e.type === 'tool') view.setTool(m.tools[e.t] || null); }
    if (e.type === 'touch' || e.type === 'zero' || e.type === 'tool') refreshBackplot();
  }
  const a = m.alarm;
  $('alarm').hidden = !a;
  if (a) { $('alarmCode').textContent = a.code; $('alarmText').textContent = a.text; }
}
let last = performance.now(), uiT = 0, heatT = 0;
function loop(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  // simulate in <=1/30 s chunks so slow frames still integrate correctly
  let rem = dt; while (rem > 1e-6) { const h = Math.min(rem, 1 / 30); m.step(h); rem -= h; }
  handleEvents();
  judge();
  view.pose(m, dt);
  fx.update(dt, m);
  view.ms?.update(m, dt);
  iso?.update(dt);
  cinema?.update(dt);
  view.cinemaActive = !!cinema?.active;
  if (guides) { document.querySelector('.guide')?.classList.toggle('off', view.cinemaActive); guides.update(dt); }
  if (schem && (loop.schT = (loop.schT || 0) + dt) > 0.1) { loop.schT = 0; elec.limits = Object.entries(view.internals.limits || {}).filter(([, v]) => v).map(([k]) => k); schem.update(m); $('elecSum').textContent = `Line ${(elec.lineCurrent || 0).toFixed(2)} A · 48 V ${elec.st.v48 ? 'ON' : 'off'} · C1 ${elec.st.c1 ? 'in' : 'out'}`; }
  if (view.toolObj && m.toolBroken && view.toolObj.userData.flutes) view.toolObj.userData.flutes.visible = false;
  heatT += dt;
  const heat = view.mode === 'heat';
  if (heat && heatT > 0.1) { heatT = 0; view.stockMesh.update(true, heatRange()); view.heatParts(m); $('legHi').textContent = heatRange().hi + '°C'; }
  else if (!heat) view.stockMesh.update(false, null);
  if (view.follow) {
    const t = m.tipTable(); const w = view.tableToWorld(t[0], t[1], Math.max(t[2], m.stock.top));
    const d = w.clone().sub(view.controls.target).multiplyScalar(Math.min(1, dt * 4));
    if (!view.camGoal) view.controls.target.add(d); // re-aim only; the camera stays outside the enclosure
  }
  audio.update(m);
  sample(dt);
  uiT += dt;
  if (uiT > 1 / 15) {
    uiT = 0;
    syncControls();
    const w = m.workPos();
    for (const [i, ax] of ['x', 'y', 'z'].entries()) {
      $('dro' + ax).firstChild.nodeValue = (m.units === 'in' ? w[i].toFixed(4) : w[i].toFixed(3));
      $('mach' + ax).textContent = 'mach ' + fmt(m.pos[ax]);
    }
    $('rpmAct').textContent = `${Math.round(m.rpm)} RPM${m.spinDir ? ` · cmd ${Math.round(m.clampedRpm())}` : ''}`;
    $('toolLen').textContent = 'Length ' + fmt(m.toolLen[m.tool] ?? 0);
    $('toolName').textContent = m.tool ? m.tools[m.tool].name + (m.toolBroken ? ' · BROKEN' : '') : 'Empty spindle';
    const g = m.gap();
    const showGap = g !== null && g < 6 && !m.load.cutting;
    $('gapRead').hidden = !showGap;
    if (showGap) {
      $('gapV').textContent = m.units === 'in' ? (g / MM).toFixed(4) + ' in' : g.toFixed(3) + ' mm';
      $('paper').className = g <= 0.1 && g >= -0.03 ? 'pinch' : g < -0.03 ? 'crush' : '';
    }
    updateProgramLine();
    if (toastT > 0) { toastT -= 1 / 15 * 1; if (toastT <= 0) $('toast').hidden = true; }
    if (m.spinDir && view.doorOpen > 0.3) toast('Close the enclosure doors before running the spindle: chips and coolant will fly out.');
  }
  if (now - (loop.dashT || 0) > 500) { loop.dashT = now; renderDash(); }
  view.render(dt);
  requestAnimationFrame(loop);
}

// ---------------------------------------------------------------- environment
/** NYU Makerspace CNC corner (rebuilt from the Matterport tour) vs. the minimal studio shop. */
let wantRoom = false;
function setEnvironment(ms) {
  const L = view.look, sc = view.scene;
  // the room is built on first use: light profiles start in the studio and never download it unless asked
  if (ms && !view.ms) view.ms = buildMakerspace(view);
  wantRoom = !!ms;
  // until every room asset has arrived, the studio shows; switchRoom() then swaps the whole room in at once
  if (ms && !view.ms.attached) { view.ms.pending ??= view.ms.ready.then(switchRoom); ms = false; }
  view.ms?.setVisible(ms);
  // the volumetric sun shaft suits the dark studio; indoors it slices through the machine, so it is off there
  view.cfg.shaft = !ms; view.setMode(view.mode);
  for (const o of [L.floor, L.outer, L.wall, ...(L.tubes || []), ...(L.housings || []), ...(L.areas || [])]) if (o) o.visible = !ms;
  if (ms) {
    // daylight through the far window wall (+X), so the mullions throw real shadows across the corner
    Object.assign(L.sunAim, { az: -1.42, el: 0.5, dist: 9.4 }); L.aimSun();   // windows are on -X after the mirror
    L.sun.intensity = 14; L.sun.color.set(0xfff1dc);
    // the scanned university-workshop HDRI is both the reflections and the room beyond this corner
    const ms = view.ms;
    if (ms.env) { sc.environment = ms.env; sc.background = ms.env; sc.backgroundBlurriness = 0.015; sc.backgroundIntensity = 0.55; }
    else { ms.onEnv = () => setEnvironment(view.ms.root.visible); sc.background = new THREE.Color(0x6f6c67); }
    sc.fog && (sc.fog.color.set(0x77736c), sc.fog.density = 0.012);
    sc.environmentIntensity = 0.5; L.hemi.intensity = 0.08; L.sun.intensity = 9;
    view.renderer.toneMappingExposure = 0.8;
    view.post.dof.uniforms.aperture.value = 0.0006; view.post.dof.uniforms.maxblur.value = 0.003;   // gentle, working-view defocus
  } else {
    Object.assign(L.sunAim, { az: -1.86, el: 0.62, dist: 5.9 }); L.aimSun();
    L.sun.intensity = 22; L.sun.color.set(0xffdcb0);
    if (view.studioEnv) sc.environment = view.studioEnv;
    sc.background = sc.environment; sc.backgroundBlurriness = 0.42; sc.backgroundIntensity = 0.16; sc.fog && (sc.fog.color.set(0x0e0f11), sc.fog.density = 0.085);
    sc.environmentIntensity = 0.55; L.hemi.intensity = 0.12;
  }
}
// the settings "room" toggle leaves the isolated world first, so the two never fight over lights
window.__setEnvironment = v => { if (iso?.active) { iso.set(false); $('isolate').checked = false; } withCompile(() => setEnvironment(v)); };
/** The room arrived complete: put it in the scene and switch to it (if still wanted) with shaders built off-frame. */
function switchRoom() {
  view.ms.attach();
  fitTextures(view.ms.root, view.profile.roomTex);
  return withCompile(() => setEnvironment(wantRoom));
}
/**
 * Applies a scene change whose new shaders (lights, environment, materials) would otherwise compile inside the next
 * frame and freeze the page for seconds on Windows/ANGLE. The last frame stays on screen while they build in the
 * background; the UI keeps running.
 */
async function withCompile(change) {
  view.hold = true;
  try { change(); await view.precompile(); } finally { view.hold = false; }
  iso?.warm();   // isolate's variants for this environment, in the background
}

// ---------------------------------------------------------------- cinema UI
// Cinema is a mode: the rails and dock step aside and its controls sit in the letterbox bars.
// Shots that belong to the current lesson come first.
const shotImg = id => `style="background-image:url(${import.meta.env.BASE_URL}shots/${id}.webp)"`;   // real frames captured from each shot (public/shots)
const SHOT_GROUP = { macroCut: 'macro', chips: 'macro', nose: 'detail', tslots: 'detail', ballscrew: 'inside', belt: 'inside', stepper: 'inside', cabinet: 'inside', screen: 'wide', hero: 'wide', overhead: 'wide', glass: 'wide' };
function renderShots(active) {
  const les = LESSONS[L.i].shots || [], card = s => `<button data-shot="${s.id}" class="${s.id === active ? 'on' : ''}" title="${s.fl} mm  f/${s.f}"><i class="thumb ${SHOT_GROUP[s.id]}" ${shotImg(s.id)}></i><small>${shotName(s)}</small></button>`;
  const group = (name, list, cls = '') => list.length ? `<div class="sg ${cls}"><span class="kicker">${name}</span><div>${list.map(card).join('')}</div></div>` : '';
  const rest = cinema.SHOTS.filter(s => !les.includes(s.id));
  $('shots').innerHTML = group('For this lesson', les.map(id => cinema.SHOTS.find(s => s.id === id)).filter(Boolean), 'les')
    + ['macro', 'detail', 'inside', 'wide'].map(g => group(g, rest.filter(s => SHOT_GROUP[s.id] === g))).join('');
}
function playShot(id) {
  const s = cinema.SHOTS.find(q => q.id === id); if (!s) return;
  cinema.play(id);
  document.body.classList.add('cine');
  $('cineFrom').textContent = `Cinema · from lesson ${L.i + 1}`;
  $('cineTitle').textContent = shotName(s);
  $('cineBackText').textContent = `Seen it? Back to ${LESSONS[L.i].title}`;
  renderShots(id);
}
function endCine() { cinema.stop(); document.body.classList.remove('cine'); }
function buildCinemaUI() {
  $('shots').onclick = e => { const b = e.target.closest('[data-shot]'); if (b) playShot(b.dataset.shot); };
  $('btnCine').onclick = () => playShot(LESSONS[L.i].shots?.[0] || 'hero');
  $('cineExit').onclick = $('cineContinue').onclick = endCine;
  addEventListener('keydown', e => { if (e.key === 'Escape' && cinema.active) endCine(); });
  $('cineRig').onchange = e => { cinema.rigStyle = e.target.value; };
  $('cineBox').onchange = e => { cinema.letterbox = e.target.checked; document.body.classList.toggle('letterbox', !!cinema.active && cinema.letterbox); };
  $('cineLens').onchange = e => { cinema.lens = e.target.checked; };
  const shoot = () => cinema.photo(`${cinema.active?.id || 'free'}_${Date.now().toString(36)}`);
  $('cinePhoto').onclick = shoot;
  addEventListener('keydown', e => { if (e.key === 'p' && !e.target.closest('input, textarea, select')) shoot(); });
  $('c').addEventListener('pointerdown', () => { if (cinema.active) endCine(); });
}

// ---------------------------------------------------------------- engineering UI
function buildFaults() {
  $('faults').innerHTML = FAULTS.map(f => `<label><input type="checkbox" value="${f.id}"><span>${f.label}</span><small>${f.symptom}</small></label>`).join('');
  $('faults').querySelectorAll('input').forEach(i => i.onchange = () => {
    const inCab = ['F1', 'F3', 'F6', 'F10', 'LSW', 'P309', 'H405', 'DB25'].includes(i.value);
    if (!i.checked && inCab && m.disconnect) toast('Electrical shock hazard: turn the Main Disconnect OFF before working in the cabinet (manual 3.4).');
    setFault(i.value, i.checked);
    m.emit('fault', { on: i.checked, label: FAULTS.find(f => f.id === i.value).label });
  });
  $('btnOil').onclick = () => { m.pumpOiler(); view.internals.pumpOiler(); };
}
let hiBox = null;
function focusObj(obj) {
  if (!obj) return;
  if (view.mode !== 'engineering' && (obj.userData?.mat === 'internal' || obj.children?.some(c => c.userData?.mat === 'internal') || view.cab.parts.some(p => p.obj === obj))) { view.setMode('engineering'); syncMode(); }
  const b = new THREE.Box3().setFromObject(obj), c = b.getCenter(new THREE.Vector3()), r = Math.max(0.05, b.getSize(new THREE.Vector3()).length());
  view.follow = false;
  view.camGoal = { pos: c.clone().add(new THREE.Vector3(r * 1.2 + 0.12, r * 0.6 + 0.08, -r * 1.6 - 0.2)), tgt: c };
  if (hiBox) view.scene.remove(hiBox);
  hiBox = new THREE.Box3Helper(b, 0xd6ef6c); view.scene.add(hiBox);
  clearTimeout(focusObj.t); focusObj.t = setTimeout(() => { view.scene.remove(hiBox); hiBox = null; }, 4000);
  document.getElementById('top').scrollIntoView({ behavior: 'smooth' });
}
function focusComp(id) {
  const map = { M1: view.internals.bldc, MX_: view.internals.xMotor, MY: view.internals.yMotor, MZ: view.internals.zMotor, LS: view.internals.LS2, LS5: view.internals.LS5, OUT: view.cab.term.CR, CORD: view.cab.term.DISC };
  focusObj(map[id] || view.cab.term[id]);
}
function buildBOM() {
  const items = [];
  const seen = new Set();
  for (const o of view.meshes) {
    const u = o.userData, name = (u.part || '').replace(/\?+/g, '').trim();
    if (!name || seen.has(name)) continue; seen.add(name);
    items.push({ pn: (name.match(/^(\d{5})/) || [, 'CAD'])[1], name: FRIENDLY(u)?.label + ' · ' + name, asm: 'Tormach CAD (STEP)', obj: o });
  }
  for (const p of [...view.internals.parts, ...view.cab.parts]) items.push({ pn: p.pn, name: p.name, asm: p.asm, src: p.src, obj: p.obj });
  const render = q => {
    q = q.trim().toLowerCase();
    const groups = {};
    for (const it of items) if (!q || (it.name + ' ' + it.pn + ' ' + it.asm).toLowerCase().includes(q)) (groups[it.asm] ||= []).push(it);
    const ol = $('bomList'); ol.innerHTML = '';
    let n = 0;
    for (const [asm, list] of Object.entries(groups)) {
      const h = document.createElement('li'); h.className = 'h'; h.textContent = `${asm} · ${list.length}`; ol.appendChild(h);
      for (const it of list) { const li = document.createElement('li'); li.innerHTML = `<b>${it.pn}</b><span>${it.name}</span>${it.src ? `<small>${it.src}</small>` : ''}`; li.onclick = () => focusObj(it.obj); ol.appendChild(li); n++; }
    }
    $('bomCount').textContent = `${n} of ${items.length} items`;
  };
  $('bomQ').oninput = e => render(e.target.value);
  render('');
}

// ---------------------------------------------------------------- boot
async function boot() {
  buildDRO(); bind();
  await swReady();   // production: big files then arrive compressed and are cached (see build/pack-assets.js)
  await view.load(p => { $('loadBar').style.width = (p * 100).toFixed(0) + '%'; });
  for (const o of view.meshes) { const b = new THREE.Box3().setFromObject(o); o.userData.cy = (b.min.y + b.max.y) / 2; }
  fx = new FX(view);
  cinema = createCinema(view, m, { onMode: () => syncMode(), save: (name, blob) => fetch(`${import.meta.env.BASE_URL}__render?name=${name}`, { method: 'POST', body: blob }).then(r => { if (!r.ok) throw 0; toast('Saved renders/' + name + '.png'); }).catch(() => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name + '.png'; a.click(); }) });
  view.afterControls = () => { if (cinema.active) { view.camera.rotateZ(cinema.roll || 0); view.camera.rotateX(cinema.tilt || 0); } };
  buildCinemaUI();
  guides = createGuides(view, m, document.querySelector('.view'));
  view.studioEnv = view.scene.environment;
  setEnvironment(view.profile.room);
  iso = createIsolate(view, { restoreEnv: setEnvironment });
  job = initJob({ m, view, loadProgram, setupRefd, clearFx: () => fx?.clear(),
    freeMode: text => {
      L.step = LESSONS[L.i].steps.length; L.ev = []; L.tipShown = null; renderLesson(); tip(null);
      $('lessonTitle').textContent = 'Your own job'; $('lessonSub').textContent = 'Verify it, then run it on the mill';
      $('coachKicker').textContent = 'Free practice'; $('stepCount').textContent = ''; $('coach').textContent = text; $('stepBar').style.width = '100%';
    } });
  initSettings(view, $('lookPanel'), $('btnLook'));
  view.cab = buildCabinet(view, elec);
  view.elec = { update: (mm, dt) => { elec.update(mm, dt); view.cab.update(mm, dt); } };
  view.cab.parts.forEach(p => p.obj.traverse(o => { if (o.isMesh) view.picks.push(o); }));
  schem = buildSchematic($('schem'), elec, id => { L.ev.push({ type: 'schemPick', id, t: m.t }); focusComp(id); });
  buildFaults(); buildBOM();
  view.setStock(m.stock);
  fitTextures(view.scene, view.profile.roomTex);   // procedural maps too, before anything is uploaded
  // build every shader in the background while the loading screen is still up, then draw one frame behind it
  // (post-pass variants), so the first visible frames are smooth and the camera fly-in actually animates
  await view.precompile();
  view.render(0);
  $('loading').hidden = true;
  iso.warm();
  startLesson(0);
  setCam('overview');
  syncMode();
  requestAnimationFrame(t => { last = t; loop(t); });
  if (import.meta.env.DEV) window.__mill = { m, view, fx, startLesson, renderLesson, loadProgram, L, setMaterial, iso, job };
}
let ambience = null;
/** Starts machine audio and the makerspace ambience (needs a user gesture for the AudioContext). */
function startSound() {
  audio.start();
  if (!ambience) { ambience = createAmbience(audio.ctx); $('mxRoom').value = ambience.room; $('mxMusic').value = ambience.music; ambience.set('on', audio.on); ambience.start().catch(err => console.warn('ambience', err)); }
}
$('btnBegin').onclick = () => { $('welcome').hidden = true; startSound(); setTimeout(quickGuide, 400); };
// If the GPU runs out of memory the browser drops the context: remember one profile lighter and reload,
// instead of leaving a frozen black canvas.
view.renderer.domElement.addEventListener('webglcontextlost', e => {
  e.preventDefault();
  const next = stepDown(view.tier);
  try { localStorage.removeItem('pcnc440.look.v1'); } catch { /* storage blocked */ }   // saved look settings may be what overloaded it
  if (next === view.tier) { fatal('The graphics device stopped responding. Close other heavy tabs or apps, then reload this page.'); return; }   // already lightest: no reload loop
  fatal(`This device ran out of graphics memory. Reloading with the lighter “${next}” profile…`);
  // drop any ?tier= override, or the reload would come straight back to the profile that just failed
  setTimeout(() => { const u = new URL(location.href); u.searchParams.delete('tier'); location.replace(u); }, 1500);
});
boot().catch(err => { console.error(err); fatal(`Something failed while loading (${err?.message || err}). Check the connection and reload.`); });
