# The Unknown Machine: working prototype

A browser prototype of the flagship experience from the *Human Physical Intelligence Research Platform* proposal. A participant explores an unlabelled, working fluid-circulation rig through touch (a virtual haptic glove), force, spatial sound and text/speech. They then work through six stages: discovery, hidden-variable perception, causal prediction, emergent fault diagnosis, counterfactual branching and transfer.

![Cycles render](web/public/models/preview.png)

## Run it

```powershell
cd unknown-machine/web
npm install
npx vite --port 5174
```

Open http://localhost:5174 and pick a starting profile. Headphones help. A gamepad with rumble, or a phone's vibration motor, is used as a stand-in glove output. Otherwise the on-screen glove shows what each actuator would do.

Rebuild the 3D model (Blender 5.2, headless):

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" -b -P blender/build_machine.py -- web/public/models --render
```

## What's in it

| Layer | File | What it does |
|---|---|---|
| 3D model | `blender/build_machine.py` | Procedural rig: reservoir with sight glass and bolted lid; end-suction centrifugal pump with finned motor, coupling guard and baseplate; DN65 piping with filleted elbows, flanges and hex bolts; ball valve with lever; pressure gauge; Y-strainer; electromagnetic flow meter; supports; checker-plate skid. PBR materials. Exports `machine.glb` with named, animatable nodes (`Valve_Handle`, `Gauge_Needle`, `Pump_Shaft`, `Reservoir_Fluid`), pipe centrelines (`flow_path.json`), the `.blend` source and a Cycles render. |
| Physics | `web/src/sim.js` | Reduced-order hydraulics: pump curve × speed², equal-percentage-like valve, strainer loss, inertia lag, leak, air entrainment, bearing vibration. Five injectable faults that develop over time. Deterministic fixed step with a **timeline** you can freeze, rewind (non-destructive), branch and compare. |
| Sensory compiler | `web/src/sensory.js` | Maps physical state plus what is being touched to cues on 7 glove sites, force (lever torque, 15° detents, end-stops, seized wall), HRTF spatial audio, sonification and speech. Every cue is labelled **naturalistic / substitution / augmentation** and **task / symbolic / instruction / safety**. Applies the profile's intensity cap and cue-load limit, and falls back to another channel when one is off. |
| Workflows | `web/src/workflows.js` | 6 stages, 23 steps. Each has a goal, an accessible instruction, a per-channel sensory breakdown, the evidence captured, and an automatic completion check, question or *predict, then act, then measure* loop. |
| Learner model | `web/src/learner.js` | Consent-gated event log, Beta-posterior competency estimates with 90% intervals, and competing error hypotheses (spatial / causal model / ambiguous cue / experimentation) with a suggested experience to tell them apart. JSON export. |
| 3D scene | `web/src/scene.js` | three.js renderer, live gauge-dial and LCD textures, animated lever, needle, shaft and sight glass, X-ray mode with pressure-coloured flow particles moving at a scaled fluid speed, highlight and touch marker. |
| UI | `web/index.html`, `web/src/main.js` | Workflow panel; Perception lab (glove, tactile score, audio scene, physical state, learner); timeline with branch traces; Participant / Observer modes; fully keyboard-operable with screen-reader live regions. |

## Keyboard (works without the 3D view)

`← →` move between parts in flow order · `Enter` touch · `Esc` let go · `D` describe · `G` guide me · `[ ]` valve one detent · `M` motor · `− =` speed · `1–5` answer · `N` noticed a change · `F/R/B` freeze / rewind / branch · `C` compare histories · `V` X-ray · `H` help

## Verified

- Physics spot-checks (Node): closing the valve drops flow from 135 to 35 L/min and raises gauge pressure from 102 to 322 kPa. Each fault has its own symptom signature. 60% speed leaves 41% of the gauge pressure.
- All 23 workflow steps were driven end to end in the browser; each completed and was graded correctly. Stages 4–6 ran at 10× simulation speed.
- Production build passes (`vite build`).

## Honest limits

- **Toy physics.** Plausible magnitudes, not a calibrated or validated fluid model.
- **No real glove.** Output goes to the on-screen glove, gamepad rumble or phone vibration. Actuator frequencies, force rendering and perceptibility are design hypotheses until tested on hardware with participants.
- **Untested with users.** The cue codes (tap counts, ripple direction, palm-pulse rate, strainer ΔP comparison) are proposals. They should be co-designed and validated with blind, deaf and deafblind participants, including Protactile users, before any claim about learning.
- **One machine geometry.** Stage 6 tests transfer with a new control (a variable-speed drive) on the same rig. A geometrically different second machine is the next asset.
- **Probabilistic, not diagnostic.** Competency and hypothesis estimates are heuristic and describe task evidence only.
