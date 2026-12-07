export const COCKPIT_RELEASE_CUE = {
  id: "cockpit-inbox-loop-v1",
  label: "NEW DAILY LOOP",
  text: "Tab opens an answer; p writes a reply; Enter opens Pi.\nEsc leaves answer focus without declining the question.\nAlt+W finds the next request while inside Pi.",
} as const;

/** Shown in the cue's place while first-run coaching runs; dismissing it completes coaching. */
export const COCKPIT_COACHING_CUE = {
  id: "cockpit-coaching-v1",
  label: "GETTING STARTED",
  text: "Enter opens a session in Pi; Ctrl+Q comes back here.\nThis ends after your first open and return.",
} as const;

export type CockpitOnboardingState =
  | { cohort: "new"; phase: "learning" }
  | { cohort: "new"; phase: "awaiting-return"; sessionId: string }
  | { cohort: "new"; phase: "complete" };

export function normalizeCockpitOnboarding(value: unknown): CockpitOnboardingState | undefined {
  if (!isRecord(value) || value.cohort !== "new") return undefined;
  if (value.phase === "learning" || value.phase === "complete") return { cohort: "new", phase: value.phase };
  if (value.phase !== "awaiting-return" || !boundedId(value.sessionId)) return undefined;
  return { cohort: "new", phase: "awaiting-return", sessionId: value.sessionId };
}

/** A successful open of any session starts the trip; the next typed return completes it. */
export function startReturnTrip(state: CockpitOnboardingState | undefined, sessionId: string): CockpitOnboardingState | undefined {
  if (state?.phase !== "learning" || !boundedId(sessionId)) return state;
  return { cohort: "new", phase: "awaiting-return", sessionId };
}

export function completeReturnTrip(state: CockpitOnboardingState | undefined): CockpitOnboardingState | undefined {
  return state?.phase === "awaiting-return" ? { cohort: "new", phase: "complete" } : state;
}

/** The coaching cue's dismiss key. */
export function dismissCoaching(state: CockpitOnboardingState | undefined): CockpitOnboardingState | undefined {
  return coachingActive(state) ? { cohort: "new", phase: "complete" } : state;
}

export function coachingActive(state: CockpitOnboardingState | undefined): boolean {
  return state?.phase === "learning" || state?.phase === "awaiting-return";
}

export interface GuidanceCue { id: string; label: string; text: string }

/** The one guidance cue the fleet shows: coaching while it runs, then the daily-loop cue until dismissed. */
export function guidanceCue(state: CockpitOnboardingState | undefined, dismissedCueId: string | undefined, releaseCueEnabled: boolean): GuidanceCue | undefined {
  if (coachingActive(state)) return COCKPIT_COACHING_CUE;
  return releaseCueEnabled && releaseCueVisible(state, dismissedCueId) ? COCKPIT_RELEASE_CUE : undefined;
}

export function releaseCueVisible(state: CockpitOnboardingState | undefined, dismissedCueId: string | undefined): boolean {
  return !coachingActive(state) && dismissedCueId !== COCKPIT_RELEASE_CUE.id;
}

function boundedId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 64;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
