import { visibleWidth } from "@earendil-works/pi-tui";
import type { WorkflowLensStage, WorkflowRuntimeSnapshot } from "./types.js";

/** The marks a stepper draws: a node and a gate in each state, and the mark of a cut label. Each is one cell. */
export interface StepperMarks {
  ready: string; activeStep: string; pendingStep: string;
  gateDone: string; gateActive: string; gatePending: string;
  ellipsis: string;
}

/**
 * The stepper of a positioned workflow: the nodes inside its current step, under that step's name (its label,
 * else its short). A lens published without a workflow position has no step to name and no stepper.
 */
export function workflowStepper(workflow: WorkflowRuntimeSnapshot | undefined): { label: string; stages: WorkflowLensStage[]; pass?: number } | undefined {
  const step = workflow?.steps[workflow.activeIndex];
  const stages = step ? workflow!.lens?.stages : undefined;
  if (!step || !stages?.length) return undefined;
  return { label: (step.label ?? step.short).toUpperCase(), stages, ...(workflow!.lens?.pass ? { pass: workflow!.lens.pass } : {}) };
}

export type StepperTone = "text" | "muted" | "accent" | "dim";
/** One run of same-toned text. `start` marks the first part of a node, where a line may break. */
export interface StepperPart { text: string; tone: StepperTone; start?: true }

const STEPPER_RUN = 3;
const STEPPER_LABEL_MIN = 4;

/**
 * The nodes of one workflow step, fitted to `room` cells. Each rung gives up the least useful text first:
 * pending labels, done labels, long runs of one state (a glyph and a number), the `pass`, the active
 * label's tail, an inactive gate's count, the active label, the node order on each side of the active node
 * (a count per state), then those sides. The active node's count is the last thing to go, and an active
 * gate is an active node. `form` picks the first rung: the card starts with every label, a list row with
 * labels on the active node only.
 */
export function fitStepper(stages: readonly WorkflowLensStage[], pass: number | undefined, room: number, form: "full" | "compact", glyphs: StepperMarks): StepperPart[] {
  const glyphOf = (stage: WorkflowLensStage) => stage.gate
    ? stage.state === "done" ? glyphs.gateDone : stage.state === "active" ? glyphs.gateActive : glyphs.gatePending
    : stage.state === "done" ? glyphs.ready : stage.state === "active" ? glyphs.activeStep : glyphs.pendingStep;
  const glyphTone = (stage: WorkflowLensStage): StepperTone => stage.state === "done" ? "text" : stage.state === "active" ? "accent" : "dim";
  const labelTone = (stage: WorkflowLensStage): StepperTone => stage.state === "done" ? "muted" : stage.state === "active" ? "accent" : "dim";
  const countOf = (stage: WorkflowLensStage) => stage.progress ? `${stage.progress.completed}/${stage.progress.total}` : "";
  const activeAt = stages.findIndex((stage) => stage.state === "active");
  interface Rung { pending: boolean; done: boolean; runs: boolean; pass: boolean; activeLabel: number; gateCount: boolean; sides: "nodes" | "counts" | "none" }
  const render = (rung: Rung): StepperPart[] => {
    const parts: StepperPart[] = [];
    // Two labelled nodes sit two cells apart, so a label never reads as part of the next node.
    let lastLabelled = false;
    const node = (labelled: boolean, pieces: [string, StepperTone][]) => {
      const shown = pieces.filter(([text]) => text);
      shown.forEach(([text, tone], index) => parts.push({ text: `${index ? " " : parts.length ? lastLabelled && labelled ? "  " : " " : ""}${text}`, tone, ...(index ? {} : { start: true as const }) }));
      lastLabelled = labelled;
    };
    // A node without a label is a bare glyph; neighbours of one state join into a run.
    let run: { state: string; count: number; glyph: string; tone: StepperTone } | undefined;
    const flush = () => {
      if (!run) return;
      node(false, [[rung.runs && run.count > STEPPER_RUN ? `${run.glyph}${run.count}` : run.glyph.repeat(run.count), run.tone]]);
      run = undefined;
    };
    const bare = (stage: WorkflowLensStage) => {
      if (run && run.state !== stage.state) flush();
      run = { state: stage.state, count: (run?.count ?? 0) + 1, glyph: glyphOf(stage), tone: glyphTone(stage) };
    };
    const side = (from: number, to: number) => {
      const nodes = stages.slice(from, to).filter((stage) => !stage.gate);
      if (rung.sides === "none") return;
      if (rung.sides === "counts") {
        for (const state of ["done", "pending"] as const) {
          const same = nodes.filter((stage) => stage.state === state);
          if (same.length) node(false, [[`${glyphOf(same[0]!)}${same.length > 1 ? same.length : ""}`, glyphTone(same[0]!)]]);
        }
        return;
      }
      for (const stage of nodes) {
        if (!(stage.state === "done" ? rung.done : rung.pending)) { bare(stage); continue; }
        flush();
        node(true, [[glyphOf(stage), glyphTone(stage)], [stage.label, labelTone(stage)]]);
      }
      flush();
    };
    side(0, activeAt < 0 ? stages.length : activeAt);
    const active = stages[activeAt];
    if (active) {
      const label = rung.activeLabel >= labelCells ? active.label : rung.activeLabel ? cutToCells(active.label, rung.activeLabel, glyphs.ellipsis) : "";
      node(Boolean(label), [[glyphOf(active), "accent"], [label, "accent"], [countOf(active), "accent"], [rung.pass && pass ? `pass ${pass}` : "", "muted"]]);
      side(activeAt + 1, stages.length);
    }
    for (const stage of stages.filter((candidate) => candidate.gate && candidate.state !== "active")) {
      const labelled = stage.state === "done" ? rung.done : rung.pending;
      node(labelled, [[glyphOf(stage), glyphTone(stage)], [labelled ? stage.label : "", labelTone(stage)], [rung.gateCount ? countOf(stage) : "", "muted"]]);
    }
    return parts;
  };
  const whole = Number.MAX_SAFE_INTEGER;
  const activeLabel = activeAt < 0 ? "" : stages[activeAt]!.label;
  const labelCells = visibleWidth(activeLabel);
  // The shortest cut keeps four cells, or one whole character and the ellipsis when that is wider.
  const labelMin = Math.min(labelCells, Math.max(STEPPER_LABEL_MIN, visibleWidth([...activeLabel][0] ?? "") + visibleWidth(glyphs.ellipsis)));
  const base = { runs: true, pass: false, gateCount: true, sides: "nodes" as const, pending: false, done: false };
  const rungs: Rung[] = [
    ...(form === "full" ? [
      { ...base, pending: true, done: true, runs: false, pass: true, activeLabel: whole },
      { ...base, done: true, runs: false, pass: true, activeLabel: whole },
    ] : []),
    { ...base, runs: false, pass: true, activeLabel: whole },
    { ...base, pass: true, activeLabel: whole },
    { ...base, activeLabel: whole },
    ...Array.from({ length: Math.max(0, labelCells - labelMin) }, (_, index) => ({ ...base, activeLabel: labelCells - 1 - index })),
    { ...base, gateCount: false, activeLabel: labelMin },
    { ...base, gateCount: false, activeLabel: 0 },
    { ...base, gateCount: false, activeLabel: 0, sides: "counts" },
    { ...base, gateCount: false, activeLabel: 0, sides: "none" },
  ];
  let parts: StepperPart[] = [];
  for (const rung of rungs) {
    parts = render(rung);
    if (parts.reduce((sum, part) => sum + visibleWidth(part.text), 0) <= room) break;
  }
  return parts;
}

/** The start of `text` that fits `cells` with the ellipsis after it; empty when not even one character fits. */
function cutToCells(text: string, cells: number, ellipsis: string): string {
  let kept = "";
  for (const char of text) {
    if (visibleWidth(kept + char) + visibleWidth(ellipsis) > cells) break;
    kept += char;
  }
  return kept ? `${kept}${ellipsis}` : "";
}
