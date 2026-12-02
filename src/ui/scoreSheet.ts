import type { SimState } from '../sim/types';
import { byId, el } from './dom';

/* The examiner's score sheet shown when a test ends. */

type Tone = 'pass' | 'fail' | 'open';

function verdictFor(sim: SimState): { word: string; tone: Tone; note: string } {
  if (sim.passed) return { word: 'Pass', tone: 'pass', note: 'Route completed within the demerit limit.' };
  if (sim.autoFail) return { word: 'Fail', tone: 'fail', note: `Automatic fail: ${sim.autoFail}.` };
  if (sim.outcome === 'finished') return { word: 'Fail', tone: 'fail', note: 'Route completed, but over the demerit limit.' };
  if (sim.outcome === 'offroute') {
    return { word: 'Incomplete', tone: 'open', note: 'You left the route. The examiner asked you to drive straight through the intersection.' };
  }
  return { word: 'Incomplete', tone: 'open', note: 'The test ended before the pull-over point.' };
}

export function showScoreSheet(sim: SimState): void {
  const { word, tone, note } = verdictFor(sim);
  const verdict = byId('verdict');
  verdict.textContent = word;
  verdict.className = `verdict ${tone}`;
  byId('verdictSub').textContent = note;
  byId('total').textContent = String(sim.points);
  byId('limitNote').textContent = `of ${sim.rules.pack.passMax} allowed`;
  const mins = Math.floor(sim.t / 60), secs = Math.floor(sim.t % 60);
  byId('duration').textContent = `${mins}:${String(secs).padStart(2, '0')}`;

  const body = byId('sheet');
  body.textContent = '';
  if (sim.events.length === 0) {
    const row = el('tr');
    const cell = el('td', 'clean', 'No errors recorded.');
    cell.colSpan = 3;
    row.appendChild(cell);
    body.appendChild(row);
  }
  for (const ev of sim.events) {
    const tr = el('tr', ev.auto ? 'auto' : '');
    tr.appendChild(el('td', 'place', ev.where));
    tr.appendChild(el('td', '', ev.label));
    tr.appendChild(el('td', 'num', ev.auto ? 'Fail' : `+${ev.pts}`));
    body.appendChild(tr);
  }
  byId('report').hidden = false;
  byId('againBtn').focus();
}

export function hideScoreSheet(): void {
  byId('report').hidden = true;
}
