import type { RuleBook, SimState } from '../sim/types';
import { RULE_IDS, type RuleDef, type RuleDetail, type RuleId, type RulePack } from './types';

/** Index a pack by rule id. Throws if the pack is missing a rule or lists one twice. */
export function makeRuleBook(pack: RulePack): RuleBook {
  const byId: Partial<Record<RuleId, RuleDef>> = {};
  for (const rule of pack.rules) {
    if (byId[rule.id]) throw new Error(`Rule pack ${pack.province}: duplicate rule "${rule.id}"`);
    byId[rule.id] = rule;
  }
  for (const id of RULE_IDS) {
    if (!byId[id]) throw new Error(`Rule pack ${pack.province}: missing rule "${id}"`);
  }
  return { pack, byId: byId as Record<RuleId, RuleDef> };
}

export function formatLabel(label: string, detail?: RuleDetail): string {
  if (!detail) return label;
  return label.replace(/\{(\w+)\}/g, (whole, key: string) => {
    const value = detail[key];
    return value === undefined ? whole : String(value);
  });
}

/** Name of the route section the car is in, for the score sheet's "Where" column. */
export function sectionAt(s: SimState): string {
  const sections = s.world.routeSections;
  for (const section of sections) {
    if (section.minZ === null || s.car.z > section.minZ) return section.label;
  }
  return sections[sections.length - 1]?.label ?? '';
}

/** Record that a rule was broken. Points are added, or the automatic fail is set.
    Ending the test after an automatic fail is the caller's job (see sim/step.ts). */
export function record(s: SimState, ruleId: RuleId, place?: string, detail?: RuleDetail): void {
  const rule = s.rules.byId[ruleId];
  const label = formatLabel(rule.label, detail);
  const where = place ?? sectionAt(s);
  if (rule.autoFail) {
    // A road test ends at its first automatic fail. A free drive goes on, and every one is marked.
    if (s.autoFail && !s.free) return;
    s.autoFail ??= label;
    s.events.push({ ruleId, label, pts: null, where, t: s.t, auto: true, detail });
    return;
  }
  s.events.push({ ruleId, label, pts: rule.points, where, t: s.t, auto: false, detail });
  s.points += rule.points;
}

export function isPass(s: SimState): boolean {
  return s.outcome === 'finished' && !s.autoFail && s.points <= s.rules.pack.passMax;
}
