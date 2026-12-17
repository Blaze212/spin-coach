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

const STAND = /\b(stand|standing|out of the saddle|on your feet)\b/i;
const SIT = /\b(sit|sitting|seated|in the saddle)\b/i;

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
    ...(s.endSec < end ? [{ atSec: s.endSec, position: "seated", text: "Sit back down. Keep the gear on." }] : []),
  ]);
}

function positionAt(track, sec) {
  return (track.standing ?? []).some((s) => sec >= s.startSec && sec < s.endSec) ? "standing" : "seated";
}

const rightWord = (text, position) => (position === "standing" ? STAND : SIT).test(text) && !saysWrongPosition(text, position);

function matchPositions(track, base) {
  const edges = positionEdges(track);
  const nearEdge = (cue) => edges.find((e) => Math.abs(e.atSec - cue.atSec) <= NEAR_EDGE_SEC);
  const [lo, hi] = track.gear;
  let current = gearSteps({ ...track, cues: track.cues.slice(0, 1) }, base)[0].gear;
  const moveOf = (cue) => {
    const called = cue && cue.atSec > LATE_OPENER_SEC ? gearFromCue(cue.text, current, base) : null;
    if (called == null) return "";
    const gear = Math.min(hi, Math.max(lo, called));
    const move = gear === current ? "" : gearMove(current, gear);
    current = gear;
    return move;
  };
  const moments = [...edges.map((edge) => ({ atSec: edge.atSec, edge, cues: track.cues.filter((c) => nearEdge(c) === edge) })), ...track.cues.filter((c) => !nearEdge(c)).map((cue) => ({ atSec: cue.atSec, cues: [cue] }))];
  const cues = moments
    .sort((a, b) => a.atSec - b.atSec)
    .flatMap(({ atSec, edge, cues: said }) => {
      const good = edge ? said.find((c) => rightWord(c.text, edge.position)) : said.find((c) => !saysWrongPosition(c.text, positionAt(track, atSec)));
      const cue = good ?? said.find((c) => gearFromCue(c.text, current, base) != null);
      const move = moveOf(cue);
      const text = good ? good.text : `${move} ${edge?.text ?? ""}`.trim();
      return text ? [{ atSec, text }] : [];
    });
  return { ...track, cues };
}

export function matchPlan(track, base) {
  const late = track.intervals ? setEnd(track.intervals) : 0;
  const own = track.cues.filter((c) => !/\bnext\b/i.test(c.text) && !(track.intervals && c.atSec <= late));
  const opener = own.find((c) => c.atSec <= LATE_OPENER_SEC && !saysWrongPosition(c.text, positionAt(track, 0)));
  const rest = own.filter((c) => c.atSec > LATE_OPENER_SEC);
  const opened = { ...track, cues: [opener ?? { atSec: OPENER_SEC, text: openingCue(track, base) }, ...rest] };
  if (!track.intervals) return matchPositions(opened, base);
  return matchPositions({ ...opened, cues: [...opened.cues, ...sprintCalls(opened, base)] }, base);
}

function headsUp(track, next, base) {
  const end = durationOf(track);
  const done = track.intervals ? setEnd(track.intervals) : 0;
  const late = done > end - HEADS_UP_SEC - MIN_CUE_GAP_SEC;
  const atSec = late ? done : end - HEADS_UP_SEC;
  const { next: what, ready } = PHASES[next.phase];
  const move = gearMove(gearAt(track, end, base), gearAt(next, 0, base));
  const text = `${late ? "Done." : "Fifteen seconds."} Next up, ${what}. ${move} ${next.intervals ? "Stay easy until I say go." : ready}`;
  return { atSec, text };
}

const CLOSING = "That's your ride. Great work today. Stretch before you go.";

export function withHeadsUps(tracks, base) {
  return tracks.map((track, i) => {
    const next = tracks[i + 1];
    const cue = next ? headsUp(track, next, base) : { atSec: durationOf(track) - 20, text: CLOSING };
    if (cue.atSec < OPENER_SEC + MIN_CUE_GAP_SEC) return track;
    return { ...track, cues: [...track.cues.filter((c) => c.atSec <= cue.atSec - MIN_CUE_GAP_SEC), cue] };
  });
}
