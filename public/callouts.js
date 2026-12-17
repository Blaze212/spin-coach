import { spokenGear } from "./gears.js";
import { SHORT_REST_SEC } from "./intervals.js";
import { PHASES, capitalize } from "./phases.js";
import { gearFromCue, gearSteps, stepAt, targetsAt } from "./targets.js";

export const OPENER_SEC = 2;
export const HEADS_UP_SEC = 15;
export const MIN_CUE_GAP_SEC = 12;
const LATE_OPENER_SEC = 5;
const NEAR_EDGE_SEC = 3;

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

export function spell(n) {
  if (n < 20) return ONES[n];
  return n % 10 ? `${TENS[Math.floor(n / 10)]}-${ONES[n % 10]}` : TENS[n / 10];
}

export function gearMove(from, to) {
  if (from === to) return "Same gear.";
  return `${to > from ? "Up" : "Down"} ${spell(Math.abs(to - from))}, gear ${to}.`;
}

export function gearAt(track, sec, base) {
  const now = targetsAt(track, gearSteps(track, base), sec, base);
  return now.period && now.gear !== track.gear ? now.gear[1] : now.steps[stepAt(now.steps, sec)].gear;
}

const STAND = /\b(stand|standing|out of the (saddle|seat)|on your feet)\b/i;
const SIT = /\b(sit(?! (in the legs|with))|sitting|seated|in the saddle)\b/i;

export function saysWrongPosition(text, position) {
  return (position === "standing" ? SIT : STAND).test(text);
}

const durationOf = (track) => Math.floor(track.durationMs / 1000);

export function openingCue(track, base) {
  const { intervals, phase, cadence, gearOffset } = track;
  const gear = spokenGear([gearOffset[0], gearOffset[0]], base);
  if (!intervals) return PHASES[phase].open(gear, `${cadence[0]} to ${cadence[1]}`);
  return `Sprints. ${capitalize(spell(intervals.workSec))} seconds hard, ${spell(intervals.restSec)} easy. When I say go, ${gear}.`;
}

export function sprintCalls(track, base) {
  const { startSec, workSec, restSec, rounds } = track.intervals;
  const work = gearAt(track, startSec, base);
  const rest = gearAt(track, 0, base);
  const push = `${capitalize(spell(workSec))} seconds, push past ${track.cadence[0] + 10}.`;
  const shortRest = restSec < SHORT_REST_SEC;
  return Array.from({ length: rounds }, (_, k) => startSec + k * (workSec + restSec)).flatMap((at, k) => {
    const go = { atSec: at, text: shortRest && k > 0 ? `Go! ${push}` : `Go! ${gearMove(rest, work)} ${push}` };
    if (shortRest && k < rounds - 1) return [go];
    return [go, { atSec: at + workSec, text: `Recover. ${gearMove(work, rest)} Easy legs, big breath.` }];
  });
}

function setEnd({ startSec, workSec, restSec, rounds }) {
  return startSec + rounds * (workSec + restSec) - restSec;
}

function positionEdges(track) {
  const end = durationOf(track);
  return (track.standing ?? []).flatMap((s) => [
    { atSec: s.startSec, position: "standing", text: "Stand up, hips over the pedals." },
    ...(s.endSec < end ? [{ atSec: s.endSec, position: "seated", text: "Sit back down. Keep the gear on.", moving: "Sit back down." }] : []),
  ]);
}

function positionAt(track, sec) {
  return (track.standing ?? []).some((s) => sec >= s.startSec && sec < s.endSec) ? "standing" : "seated";
}

const rightWord = (text, position) => (position === "standing" ? STAND : SIT).test(text) && !saysWrongPosition(text, position);

function sprintStarts(intervals) {
  if (!intervals) return [];
  const { startSec, workSec, restSec, rounds } = intervals;
  return Array.from({ length: rounds }, (_, k) => startSec + k * (workSec + restSec));
}

function standingEdges(standing) {
  return (standing ?? []).flatMap((s) => [s.startSec, s.endSec]);
}

export function spaceCues(cues, durationSec, intervals = null, standing = null) {
  const last = Math.max(0, durationSec - 3);
  const starts = [...sprintStarts(intervals), ...standingEdges(standing)];
  const isGo = (cue) => starts.some((s) => Math.abs(cue.atSec - s) <= 1);
  const sorted = cues
    .map((c) => ({ ...c, atSec: clamp(c.atSec, 0, last) }))
    .sort((a, b) => a.atSec - b.atSec);
  const kept = [];
  for (const cue of sorted) {
    const prev = kept[kept.length - 1];
    if (prev && cue.atSec - prev.atSec < MIN_CUE_GAP_SEC) {
      if (isGo(cue) && !isGo(prev)) kept[kept.length - 1] = cue;
      continue;
    }
    kept.push(cue);
  }
  return kept;
}

function resolveCues(track, base, calls) {
  const edges = positionEdges(track);
  const nearEdge = (cue) => edges.find((e) => Math.abs(e.atSec - cue.atSec) <= NEAR_EDGE_SEC);
  const changesGear = (cue) => gearFromCue(cue.text, track.gear[0], base) != null;
  const atEdges = edges.map((edge) => {
    const said = track.cues.filter((c) => nearEdge(c) === edge);
    const good = said.find((c) => rightWord(c.text, edge.position));
    return { atSec: edge.atSec, edge, good: Boolean(good), text: (good ?? said.find(changesGear))?.text ?? "" };
  });
  const between = track.cues
    .filter((c) => !nearEdge(c))
    .map((c) => ({ ...c, good: !saysWrongPosition(c.text, positionAt(track, c.atSec)) }))
    .filter((c) => c.good || changesGear(c));
  const limit = goodbyeAt(track).atSec - MIN_CUE_GAP_SEC;
  return spaceCues([...atEdges, ...between, ...calls], durationOf(track), track.intervals, track.standing).filter((c) => limit < OPENER_SEC || c.atSec <= limit);
}

function speakGears(track, base, resolved) {
  const [lo, hi] = track.gear;
  const fit = (g) => Math.min(hi, Math.max(lo, g));
  let current = lo;
  return resolved.flatMap((cue) => {
    if (cue.call) return [{ atSec: cue.atSec, text: cue.text }];
    const called = gearFromCue(cue.text, current, base);
    const gear = called == null ? current : fit(called);
    const inRange = called == null || called === gear;
    const move = gear === current ? "" : gearMove(current, gear);
    current = gear;
    if (cue.good && inRange) return [{ atSec: cue.atSec, text: cue.text }];
    if (cue.atSec === OPENER_SEC) return [{ atSec: cue.atSec, text: openingCue({ ...track, gearOffset: [gear - base, gear - base] }, base) }];
    const text = `${move} ${(move && cue.edge?.moving) || cue.edge?.text || ""}`.trim();
    return text ? [{ atSec: cue.atSec, text }] : [];
  });
}

export function matchPlan(track, base) {
  const setOver = track.intervals ? setEnd(track.intervals) : 0;
  const own = track.cues.filter((c) => !/\bnext\b/i.test(c.text) && !(track.intervals && c.atSec <= setOver));
  const opener = own.find((c) => c.atSec <= LATE_OPENER_SEC && !saysWrongPosition(c.text, positionAt(track, 0)));
  const first = { atSec: OPENER_SEC, text: opener?.text ?? openingCue(track, base) };
  const opened = { ...track, cues: [first, ...own.filter((c) => c.atSec > LATE_OPENER_SEC)] };
  const calls = track.intervals ? sprintCalls(opened, base).map((c) => ({ ...c, call: true })) : [];
  return { ...track, cues: speakGears(track, base, resolveCues(opened, base, calls)) };
}

function goodbyeAt(track) {
  const end = durationOf(track);
  const done = track.intervals ? setEnd(track.intervals) : 0;
  const late = done > end - HEADS_UP_SEC - MIN_CUE_GAP_SEC;
  return { atSec: late ? done : end - HEADS_UP_SEC, late };
}

function headsUp(track, next, base) {
  const { atSec, late } = goodbyeAt(track);
  const { next: what, ready } = PHASES[next.phase];
  const move = gearMove(gearAt(track, atSec - 1, base), gearAt(next, 0, base));
  return { atSec, text: `${late ? "Done." : "Fifteen seconds."} Next up, ${what}. ${move} ${next.intervals ? "Stay easy until I say go." : ready}` };
}

const CLOSING = "That's your ride. Great work today. Stretch before you go.";

function goodbye(track, base) {
  const { atSec, late } = goodbyeAt(track);
  return { atSec, text: late ? `Done. ${gearMove(gearAt(track, atSec - 1, base), gearAt(track, atSec, base))} ${CLOSING}` : CLOSING };
}

export function withHeadsUps(tracks, base) {
  return tracks.map((track, i) => {
    const { atSec } = goodbyeAt(track);
    if (atSec < OPENER_SEC + MIN_CUE_GAP_SEC) return track;
    const kept = { ...track, cues: track.cues.filter((c) => c.atSec <= atSec - MIN_CUE_GAP_SEC) };
    const cue = tracks[i + 1] ? headsUp(kept, tracks[i + 1], base) : goodbye(kept, base);
    return { ...kept, cues: [...kept.cues, cue] };
  });
}

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}
