import { km, segDist } from './util.js';

const distTo = (p, line) => line.reduce((best, b, i) => (i ? Math.min(best, segDist(p, line[i - 1], b)) : best), Infinity);

/** which step of the route the skier is on now; never goes backwards */
export function follow(steps, idx, p) {
  const step = steps[idx];
  if (!step) return idx;
  if (idx < steps.length - 1 && km(p, step.line.at(-1)) < 0.05) return idx + 1;
  if (distTo(p, step.line) > 0.06) {
    for (let k = idx + 1; k <= Math.min(idx + 2, steps.length - 1); k++) if (distTo(p, steps[k].line) < 0.03) return k;
  }
  return idx;
}

export const offRoute = (steps, idx, p) => !!steps[idx] && distTo(p, steps[idx].line) > 0.15 && !(steps[idx + 1] && distTo(p, steps[idx + 1].line) < 0.1);
