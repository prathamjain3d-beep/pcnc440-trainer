// The Unknown Machine: six-stage learning workflow (proposal §3), each step
// broken down by sensory channel. Step kinds:
//   explore  - complete(ctx) becomes true through exploration/actions
//   action   - complete(ctx) on a physical state change
//   question - answer from options; correct may be static or computed
//   predict  - commit a prediction, perform the action, outcome resolved from
//              measured state before vs after (prediction is scored, not the action)
//
// Sensory rows: [channel, class, intent, what the participant perceives]

const N = 'naturalistic', S = 'substitution', A = 'augmentation';
const pct = (x) => Math.round(x * 100);

export const COMPETENCIES = {
  object_recognition: 'Object recognition',
  spatial_reasoning: 'Spatial reasoning',
  hidden_variables: 'Hidden-variable perception',
  causal_reasoning: 'Causal reasoning',
  fault_diagnosis: 'Fault diagnosis',
  transfer: 'Skill transfer',
};

const FAULT_SYMPTOMS = {
  strainer_clog: ['flow_down', 'p_up'],
  impeller_wear: ['flow_down', 'p_down'],
  flange_leak: ['level_down', 'flow_down'],
  bearing_wear: ['vibration'],
};

export const STAGES = [
  {
    id: 'discovery', title: '1. Discovery', purpose: 'Active perception and spatial understanding',
    steps: [
      {
        id: '1.1', kind: 'explore', title: 'Find the edges of the machine',
        goal: 'Build a first spatial frame: where things are and how big the machine is.',
        instruction: 'Explore freely. Touch at least three different parts (click them, or use ← → to move between parts and Enter to touch). Names are hidden: you will work out what each part does.',
        focusComps: [],
        sensory: [
          ['Spatial audio', N, 'task', 'The running machine hums from one place on the skid. Turn the view (or your head with headphones) until the hum is centred: that is the rotating machine.'],
          ['Vibrotactile', N, 'task', 'Each contact plays that surface\'s real vibration: strong even hum on the rotating machine, a faint carried hum on the vessel, almost nothing on pipes.'],
          ['Speech / Braille', S, 'symbolic', 'On contact you get size, shape and material only (e.g. "Upright cylinder about 70 cm across"). No names or functions.'],
          ['Force', N, 'task', 'If you touch the lever, it resists and clicks every 15°.'],
          ['Visual', S, 'symbolic', 'Touched part gets a high-contrast outline. Optional for low-vision use.'],
          ['Guidance (on request)', S, 'instruction', '"Guide me" taps the side of the hand that faces an unexplored part. Every request is logged as assistance.'],
        ],
        evidence: 'Order of exploration, dwell time per part, revisits, assistance requests.',
        complete: (c) => c.explored.size >= 3,
        competency: 'spatial_reasoning',
      },
      {
        id: '1.2', kind: 'explore', title: 'Survey every part',
        goal: 'Complete coverage of all nine parts before forming explanations.',
        instruction: 'Touch every remaining part. The panel counts how many you have found. Dwell on each one for a few seconds so its vibration pattern becomes familiar.',
        focusComps: [],
        sensory: [
          ['Vibrotactile', N, 'task', 'Learn the "signature" of each part: pump = hum + higher vane buzz; valve = hiss when partly closed; pipes = faint wall turbulence.'],
          ['Vibrotactile', A, 'symbolic', 'Pipes also carry a learned ripple across the fingers. Notice it now; its meaning is taught in Stage 2.'],
          ['Spatial audio', N, 'task', 'Flow noise comes from the pipes and hiss from the lever fitting: they help locate parts.'],
          ['Speech / Braille', S, 'symbolic', 'Press D to describe the part under your hand again.'],
        ],
        evidence: 'Coverage %, time to full coverage, path efficiency.',
        complete: (c) => c.explored.size >= 9,
        progress: (c) => `${c.explored.size} / 9 parts explored`,
        competency: 'object_recognition',
      },
      {
        id: '1.3', kind: 'question', title: 'What drives the fluid?',
        goal: 'Identify the component that adds energy, from evidence and not from labels.',
        question: 'Which part makes the fluid move around the loop?',
        options: [['vessel', 'Tall cylindrical vessel'], ['machine', 'Rotating machine'], ['yfit', 'Y-shaped fitting'], ['dial', 'Round dial on a stem']],
        correct: 'machine', competency: 'object_recognition', focusComps: ['COMP_Pump'],
        explain: 'The rotating machine is a centrifugal pump driven by an electric motor. Its hum and vane buzz are the only sources of energy you can feel.',
        sensory: [
          ['Vibrotactile', N, 'task', 'Compare the strong hum of the rotating machine with the still vessel.'],
          ['Speech / Braille', S, 'symbolic', 'Question and options are read in full. Answer with keys 1–4.'],
        ],
      },
      {
        id: '1.4', kind: 'question', title: 'Where does fluid leave the vessel?',
        goal: 'Relate the vessel to the rest of the loop spatially.',
        question: 'Fluid leaves the vessel through which pipe?',
        options: [['low', 'Low horizontal pipe at knee height'], ['high', 'High overhead pipe'], ['rise', 'Rising pipe and header']],
        correct: 'low', competency: 'spatial_reasoning', focusComps: ['COMP_SuctionPipe', 'COMP_Reservoir'],
        explain: 'The low pipe leaves the vessel side and runs straight into the end of the pump casing. That is the suction line.',
        sensory: [
          ['Vibrotactile', A, 'symbolic', 'Touch the low pipe: the ripple runs thumb → little finger, which means flow towards your right, away from the vessel.'],
          ['Spatial audio', N, 'task', 'Flow noise in the low pipe is quieter than in the waist-height pipe.'],
        ],
      },
      {
        id: '1.5', kind: 'question', title: 'Trace the path after the machine',
        goal: 'Reconstruct the sequence of parts the fluid passes.',
        question: 'Leaving the rotating machine, which part does the fluid reach FIRST?',
        options: [['lever', 'Bulge with a red lever'], ['dial', 'Round dial on a stem (its branch)'], ['blue', 'Blue sleeve with a white box'], ['yfit', 'Y-shaped fitting']],
        correct: 'dial', competency: 'spatial_reasoning', focusComps: ['COMP_DischargePipe', 'COMP_Gauge'],
        explain: 'Order: pump → discharge pipe → gauge tapping → ball valve → riser and flow meter → Y-strainer → return line → reservoir.',
        sensory: [
          ['Guidance (on request)', S, 'instruction', '"Guide me" points from the rotating machine towards the dial.'],
          ['Visual', S, 'symbolic', 'Observer view can show the flow path in X-ray mode (V).'],
        ],
        onComplete: 'revealNames',
      },
    ],
  },
  {
    id: 'perception', title: '2. Beyond natural perception', purpose: 'Sensory augmentation of hidden variables',
    steps: [
      {
        id: '2.1', kind: 'action', title: 'Calibrate the flow code',
        goal: 'Learn the augmented flow pattern by contrasting flow with no flow.',
        instruction: 'Touch the discharge line (waist-height pipe) while the pump runs. Then stop the motor (M) and keep touching it. Feel the ripple fade as the flow coasts down.',
        focusComps: ['COMP_DischargePipe'],
        sensory: [
          ['Vibrotactile', A, 'symbolic', 'Ripple thumb → little = flow to the right. Ripple speed is fluid speed (about 0.4 to 0.7 m/s here). Strength is volume flow.'],
          ['Vibrotactile', N, 'task', 'Faint wall turbulence. This is all a real pipe would give you, which is why augmentation is needed.'],
          ['Sonification', A, 'symbolic', 'Optional tone: pitch rises with the touched variable (flow or pressure).'],
          ['Visual', A, 'symbolic', 'X-ray (V) shows particles moving at a scaled fluid speed.'],
        ],
        evidence: 'Contact maintained across the transition; time to stop.',
        complete: (c) => c.flags.touchedDisFlow && c.flags.touchedDisNoFlow,
        progress: (c) => `${c.flags.touchedDisFlow ? '✓' : '○'} felt flow   ${c.flags.touchedDisNoFlow ? '✓' : '○'} felt no flow`,
        competency: 'hidden_variables',
      },
      {
        id: '2.2', kind: 'action', title: 'Restart and feel the lag',
        goal: 'Notice that flow builds up gradually because the fluid has inertia.',
        instruction: 'Restart the motor (M) while touching the discharge line. Notice how many ripples pass before it reaches full strength.',
        focusComps: ['COMP_DischargePipe'],
        sensory: [
          ['Vibrotactile', N, 'task', 'Motor hum (felt through the pipe stand) rises over about 2 s as the soft-starter ramps up.'],
          ['Vibrotactile', A, 'symbolic', 'The flow ripple strengthens over about 1–2 s after the hum: the fluid takes time to accelerate.'],
          ['Spatial audio', N, 'task', 'Motor pitch sweeps up; flow noise follows.'],
        ],
        evidence: 'Whether contact was held during start-up.',
        complete: (c) => c.o.pumpOn && c.o.Q > 100,
        competency: 'hidden_variables',
      },
      {
        id: '2.3', kind: 'question', title: 'Which way in the overhead pipe?',
        goal: 'Use the flow code on a new pipe to infer direction.',
        question: 'Touch the high return pipe. Which way is fluid moving in it?',
        options: [['left', 'Towards the vessel (left)'], ['right', 'Towards the blue sleeve (right)'], ['none', 'Not moving']],
        correct: 'left', competency: 'hidden_variables', focusComps: ['COMP_ReturnPipe'],
        explain: 'The ripple runs little → thumb: leftward, back to the reservoir. The loop is closed.',
        sensory: [
          ['Vibrotactile', A, 'symbolic', 'Ripple direction little → thumb = leftward flow.'],
          ['Speech / Braille', S, 'symbolic', 'Fallback when vibration is off: "flow, leftward, medium".'],
        ],
        evidenceNote: 'We log whether the pipe was touched before answering (inference vs. guess).',
      },
      {
        id: '2.4', kind: 'question', title: 'Read the gauge without seeing it',
        goal: 'Decode the tap-count substitution code for the gauge.',
        question: 'Touch the dial. About what pressure does it show?',
        options: [['a', 'Below 100 kPa (1 bar)'], ['b', '100–200 kPa'], ['c', '200–300 kPa'], ['d', 'Above 300 kPa']],
        correct: (c) => { const p = c.o.pDischarge; return p < 100 ? 'a' : p < 200 ? 'b' : p < 300 ? 'c' : 'd'; },
        competency: 'hidden_variables', focusComps: ['COMP_Gauge'],
        explain: 'Each tap on the index fingertip = 50 kPa. Count the taps in one group (groups repeat every 3 s).',
        sensory: [
          ['Vibrotactile', S, 'symbolic', 'Tap count on the index fingertip: n taps × 50 kPa.'],
          ['Sonification', A, 'symbolic', 'Tone pitch: about 220 Hz at 0 kPa, rising by two octaves to 400 kPa.'],
          ['Speech / Braille', S, 'symbolic', 'Press D for an exact spoken or Braille reading (logged as assistance).'],
          ['Visual', N, 'task', 'Dial 0–4 bar with a red needle.'],
        ],
      },
      {
        id: '2.5', kind: 'question', title: 'Where is pressure lowest?',
        goal: 'Compare an augmented variable across locations.',
        question: 'Compare the palm pulse rate on different pipes. Where is pressure lowest?',
        options: [['suc', 'Low pipe into the pump (suction)'], ['dis', 'Waist-height pipe after the pump'], ['gauge', 'At the dial']],
        correct: 'suc', competency: 'hidden_variables', focusComps: ['COMP_SuctionPipe', 'COMP_DischargePipe'],
        explain: 'Suction is only a few kPa: the head of fluid in the tank. The pump raises it to hundreds of kPa.',
        sensory: [
          ['Vibrotactile', A, 'symbolic', 'Palm pulse rate ∝ pressure: slow on the suction pipe, fast on the discharge pipe.'],
          ['Sonification', A, 'symbolic', 'Lower tone on suction, higher on discharge.'],
        ],
      },
    ],
  },
  {
    id: 'causal', title: '3. Causal reasoning', purpose: 'Physical causality rather than memorization',
    steps: [
      {
        id: '3.1', kind: 'predict', title: 'Predict: close the valve → flow?',
        goal: 'Commit to a prediction, intervene, observe.',
        question: 'The lever is two-thirds open. You will close it three detents, to one-sixth open. What will the flow meter do?',
        options: [['down', 'Flow decreases'], ['up', 'Flow increases'], ['same', 'No change']],
        action: 'Now close the valve three detents (focus the valve, then press [ three times: one 15° click each), or use the slider. Wait for the reading to settle.',
        actionDone: (c) => c.o.valveCmd <= 0.2,
        settle: 2.5, measure: (o) => o.Qmeter, fmt: (v) => `${v.toFixed(0)} L/min`,
        resolve: (b, a) => (a < b * 0.95 ? 'down' : a > b * 1.05 ? 'up' : 'same'),
        competency: 'causal_reasoning', focusComps: ['COMP_Valve', 'COMP_FlowMeter'],
        setup: (sim) => { sim.valveCmd = 4 / 6; },
        sensory: [
          ['Force', N, 'task', 'The lever stiffens as you close it: more pressure is held back by the ball. Clicks every 15°; a dull stop at the ends.'],
          ['Vibrotactile', N, 'task', 'The valve body starts to hiss under your fingers as the gap narrows.'],
          ['Vibrotactile', S, 'symbolic', 'At the meter, fewer taps (each tap = 20 L/min).'],
          ['Spatial audio', N, 'task', 'Hiss appears at the valve; flow noise in the pipes drops.'],
        ],
      },
      {
        id: '3.2', kind: 'predict', title: 'Predict: open fully → hiss?',
        goal: 'Link throttling (pressure loss) to a sensation you can feel naturally.',
        question: 'Touch the valve body: it is hissing. You will open the valve fully. The hiss will…',
        options: [['less', 'Get weaker'], ['more', 'Get stronger'], ['same', 'Stay the same']],
        action: 'Keep your hand on the valve and open it fully (press ] until the end-stop, or use the slider).',
        actionDone: (c) => c.o.valveCmd >= 0.95,
        settle: 2, measure: (o) => (o.dpValve / 250) * (o.Q / 100), fmt: (v) => `hiss intensity ${Math.round(v * 100)}%`,
        resolve: (b, a) => (a < b * 0.9 ? 'less' : a > b * 1.1 ? 'more' : 'same'),
        competency: 'causal_reasoning', focusComps: ['COMP_Valve'],
        sensory: [
          ['Vibrotactile', N, 'task', 'The hiss crackle across your fingertips fades as the ball opens: less pressure is being lost in the gap.'],
          ['Force', N, 'task', 'Resistance falls with each click; the open end-stop gives a dull thunk.'],
          ['Spatial audio', N, 'task', 'Hiss at the valve fades while flow noise in the pipes grows.'],
        ],
      },
      {
        id: '3.3', kind: 'predict', title: 'Predict: close completely → gauge?',
        goal: 'Confront a common misconception: closing a valve downstream RAISES pressure upstream.',
        question: 'The gauge is between the pump and the valve. If you close the valve completely, the gauge pressure will…',
        options: [['up', 'Rise'], ['down', 'Fall'], ['same', 'Stay the same']],
        action: 'Close the valve completely (press [ until the closed end-stop), then touch the gauge and count the taps.',
        actionDone: (c) => c.o.valveCmd <= 0.001,
        settle: 2.5, measure: (o) => o.pDischarge, fmt: (v) => `${v.toFixed(0)} kPa`,
        resolve: (b, a) => (a > b * 1.02 ? 'up' : a < b * 0.98 ? 'down' : 'same'),
        competency: 'causal_reasoning', focusComps: ['COMP_Gauge', 'COMP_Valve'],
        sensory: [
          ['Force', N, 'task', 'The lever gets stiffer with every click as more pressure is held back by the ball. Closed end-stop: dull thunk.'],
          ['Vibrotactile', S, 'symbolic', 'Gauge tap count rises from about 2 taps to 6 (each tap = 50 kPa).'],
          ['Vibrotactile', A, 'symbolic', 'Discharge pipe: the flow ripple stops, but the palm pulse speeds up (pressure up, flow zero).'],
          ['Speech / Braille', S, 'symbolic', 'Safety note after the step: a real pump must not run against a closed valve for long (it overheats).'],
        ],
      },
      {
        id: '3.4', kind: 'question', title: 'Explain what you observed',
        goal: 'Check for a causal explanation, not just a remembered outcome.',
        question: 'Why did the gauge pressure rise when you closed the valve?',
        options: [
          ['curve', 'When less fluid can get through, the pump builds more pressure'],
          ['back', 'The valve pushes fluid backwards towards the pump'],
          ['flow', 'The gauge actually measures flow, not pressure'],
        ],
        correct: 'curve', competency: 'causal_reasoning', focusComps: ['COMP_Pump', 'COMP_Gauge'],
        explain: 'A centrifugal pump trades flow for pressure along its curve: less flow means more head. The valve adds resistance, the operating point moves, and pressure upstream rises. Fully closed, the pump "dead-heads" at its maximum pressure. Real pumps overheat if left like that.',
        sensory: [['Speech / Braille', S, 'symbolic', 'All options are read in full; answer with keys 1–3.']],
      },
    ],
  },
  {
    id: 'failure', title: '4. Emergent failure', purpose: 'Generalisable problem-solving',
    steps: [
      {
        id: '4.1', kind: 'action', title: 'Something will change…',
        goal: 'Detect an unseen fault from changed behaviour, with no tutorial.',
        instruction: 'The machine is back at its normal operating point. At some moment in the next minute a hidden fault will start to develop. Keep exploring and comparing with what you learned. When you notice a change, press N ("I noticed a change"). False alarms are fine and are logged as such.',
        setup: 'injectFault',
        focusComps: [],
        sensory: [
          ['All channels', N, 'task', 'Nothing announces the fault. Only the physics changes: vibration, flow ripple, tap counts, level, sound.'],
          ['Speech / Braille', S, 'symbolic', 'No hints are given unless you ask (logged).'],
        ],
        evidence: 'Detection latency from fault onset; parts touched after onset; whether you went back to your calibration (Stage 2).',
        complete: (c) => c.flags.noticed,
        competency: 'fault_diagnosis',
      },
      {
        id: '4.2', kind: 'question', title: 'What changed?',
        goal: 'Describe the symptom before guessing a cause.',
        question: 'What did you notice? (Choose the clearest symptom.)',
        options: [['flow_down', 'Flow dropped'], ['p_up', 'Gauge pressure rose'], ['p_down', 'Gauge pressure fell'], ['vibration', 'New rough vibration or knock at the machine'], ['level_down', 'Vessel level is falling']],
        correct: (c) => FAULT_SYMPTOMS[c.fault] || [],
        competency: 'fault_diagnosis', focusComps: [],
        explain: 'Symptoms are measurable changes, not causes. Several faults share some symptoms (e.g. "flow dropped"); combining two symptoms separates them.',
        sensory: [['Speech / Braille', S, 'symbolic', 'Options read in full; answer with keys 1–5.']],
      },
      {
        id: '4.3', kind: 'question', title: 'Diagnose the source',
        goal: 'Localise the fault by discriminating tests.',
        question: 'Which part is the source of the fault?',
        options: [['COMP_Pump', 'Pump and motor'], ['COMP_Valve', 'Ball valve'], ['COMP_Strainer', 'Y-strainer'], ['COMP_FlowMeter', 'Flow meter'], ['COMP_Reservoir', 'Reservoir']],
        correct: (c) => c.faultComponent,
        competency: 'fault_diagnosis', focusComps: [],
        explain: 'Strainer: little-finger side buzzes harder (ΔP); flow down, pressure up. Impeller wear: flow AND pressure down. Leak: drip code at the valve flange, falling level. Bearing: rhythmic knock at the motor end.',
        sensory: [
          ['Vibrotactile', A, 'symbolic', 'Strainer ΔP: compare little-finger (upstream) with thumb (downstream).'],
          ['Vibrotactile', N, 'task', 'Bearing knock: rough rhythm under the smooth hum, strongest at the palm heel.'],
          ['Vibrotactile', S, 'symbolic', 'Leak: slow drip taps on the palm heel near the valve.'],
          ['Force', N, 'task', 'Stiff lever + flow drop + pressure rise = restriction downstream of the pump.'],
        ],
      },
    ],
  },
  {
    id: 'counterfactual', title: '5. Counterfactual exploration', purpose: 'Learning through intervention and comparison',
    steps: [
      {
        id: '5.1', kind: 'action', title: 'Freeze time',
        goal: 'Stop the world to inspect a state.',
        instruction: 'Press F (or ❚❚) to freeze the simulation. Touch any part: the cues freeze too, so you can inspect at leisure.',
        focusComps: [],
        sensory: [
          ['Vibrotactile', S, 'symbolic', 'A frozen state keeps every pattern repeating exactly. Ripples continue, encoding the frozen speed.'],
          ['Spatial audio', N, 'task', 'Machine sound holds steady at the frozen operating point.'],
          ['Speech / Braille', S, 'symbolic', '"Time frozen at 1 min 42 s."'],
        ],
        complete: (c) => c.paused,
        competency: 'causal_reasoning',
      },
      {
        id: '5.2', kind: 'action', title: 'Rewind to before the fault',
        goal: 'Return to a healthy state.',
        instruction: 'Press R to rewind 5 s at a time (or drag the timeline) until you are before the moment the fault began (marked on the timeline).',
        focusComps: [],
        sensory: [
          ['Sonification', S, 'symbolic', 'A rising-falling sweep each rewind; a chime once you pass fault onset.'],
          ['Speech / Braille', S, 'symbolic', 'Spoken time after every rewind.'],
          ['Visual', S, 'symbolic', 'Red marker on the timeline at fault onset.'],
        ],
        complete: (c) => c.faultT != null && c.t < c.faultT,
        competency: 'causal_reasoning',
      },
      {
        id: '5.3', kind: 'action', title: 'Branch and let it run',
        goal: 'Create an alternative history in which the fault never happens.',
        instruction: 'Press B to branch here (or simply resume with F, which branches automatically), then let the new branch run until it reaches the moment where the original history ends. Tip: set Speed to 4×. The original history is kept for comparison.',
        focusComps: [],
        sensory: [
          ['Vibrotactile', N, 'task', 'In this branch the machine feels as it did before the fault.'],
          ['Sonification', S, 'symbolic', 'A chime sounds when the branch catches up with the end of the original history.'],
          ['Visual', S, 'symbolic', 'Timeline shows both branches; trace chart overlays flow and pressure for A and B.'],
        ],
        complete: (c) => c.branches >= 2 && !c.paused && c.t >= c.aEndT,
        progress: (c) => c.branches >= 2 ? `Branch at ${c.t.toFixed(0)} s / original ends at ${c.aEndT.toFixed(0)} s` : 'Not branched yet',
        competency: 'causal_reasoning',
      },
      {
        id: '5.4', kind: 'question', title: 'Compare the two histories',
        goal: 'Quantify the effect of the fault by comparing worlds.',
        question: 'Compare the original history (with the fault) with your branch (without it). At the moment where the original ends, the original\'s FLOW is…',
        options: [['lower', 'Lower than the branch'], ['same', 'About the same'], ['higher', 'Higher than the branch']],
        correct: (c) => c.compareFlow(),
        competency: 'causal_reasoning', focusComps: [],
        explain: 'The trace chart shows both. A bearing fault changes vibration but not flow. Restrictions, wear and leaks all cost flow.',
        sensory: [
          ['Sonification', A, 'symbolic', 'Press C to play both histories as tones (A then B); a lower pitch means less flow.'],
          ['Speech / Braille', S, 'symbolic', 'Press C again for a spoken numeric comparison.'],
        ],
      },
    ],
  },
  {
    id: 'transfer', title: '6. Generalisation', purpose: 'Transfer of the causal model to a modified machine',
    steps: [
      {
        id: '6.1', kind: 'predict', title: 'New drive: predict slower speed',
        goal: 'Apply the pump model to a control you have never used.',
        question: 'A variable-speed drive has been fitted. You will slow the motor to 60%. The gauge pressure will…',
        options: [['down', 'Fall'], ['up', 'Rise'], ['same', 'Stay the same']],
        action: 'Use − / = keys (or the speed slider) to set speed to 60% or less, then let it settle.',
        actionDone: (c) => c.o.speedCmd <= 0.62,
        settle: 3, measure: (o) => o.pDischarge, fmt: (v) => `${v.toFixed(0)} kPa`,
        resolve: (b, a) => (a < b * 0.97 ? 'down' : a > b * 1.03 ? 'up' : 'same'),
        setup: 'transferSetup',
        competency: 'transfer', focusComps: ['COMP_Pump', 'COMP_Gauge'],
        sensory: [
          ['Vibrotactile', N, 'task', 'The hum lowers in frequency (shaft speed) and the vane buzz drops.'],
          ['Spatial audio', N, 'task', 'Motor pitch falls.'],
          ['Vibrotactile', S, 'symbolic', 'Gauge tap count drops.'],
        ],
      },
      {
        id: '6.2', kind: 'predict', title: 'Same principle, new conditions',
        goal: 'Check the valve/pressure principle still holds at a new speed.',
        question: 'At 60% speed you will close the valve four detents, to one-third open. Gauge pressure will…',
        options: [['up', 'Rise'], ['down', 'Fall'], ['same', 'Stay the same']],
        action: 'Close the valve four detents (press [ four times on the valve) or set the slider to about 33%.',
        actionDone: (c) => c.o.valveCmd <= 0.34,
        settle: 2.5, measure: (o) => o.pDischarge, fmt: (v) => `${v.toFixed(0)} kPa`,
        resolve: (b, a) => (a > b * 1.02 ? 'up' : a < b * 0.98 ? 'down' : 'same'),
        competency: 'transfer', focusComps: ['COMP_Valve', 'COMP_Gauge'],
        sensory: [['Force', N, 'task', 'The lever is less stiff than before: the slower pump holds back less pressure.']],
      },
      {
        id: '6.3', kind: 'question', title: 'Scale of the effect',
        goal: 'Quantitative transfer (affinity law intuition).',
        question: 'At full valve opening, slowing the pump to 60% leaves roughly what fraction of the original gauge pressure?',
        options: [['60', 'About 60%: same as the speed'], ['36', 'About a third: speed × speed'], ['90', 'About 90%: hardly changes']],
        correct: '36', competency: 'transfer', focusComps: [],
        explain: 'Pump head scales with speed squared: 0.6² ≈ 0.36. Flow scales with speed, power with speed cubed.',
        sensory: [['Speech / Braille', S, 'symbolic', 'Options read in full.']],
        note: 'A geometrically different second machine (new layout, same physics) is the next asset in the research plan.',
      },
    ],
  },
];

export const ALL_STEPS = STAGES.flatMap((st) => st.steps.map((s) => ({ ...s, stage: st })));
