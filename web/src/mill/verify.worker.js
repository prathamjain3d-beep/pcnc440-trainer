// Runs verifyProgram off the main thread so long CAM programs don't freeze the 3D view.
import { verifyProgram } from './verify.js';

self.onmessage = e => {
  try {
    const r = verifyProgram(e.data, p => self.postMessage({ progress: p }));
    const transfer = [r.h.buffer, r.cut.buffer]; if (r.dev) transfer.push(r.dev.buffer);
    self.postMessage({ result: r }, transfer);
  } catch (err) { self.postMessage({ error: String(err?.msg || err?.message || err) }); }
};
