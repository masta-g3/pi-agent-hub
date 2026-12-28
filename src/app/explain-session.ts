import { errorMessage } from "../core/atomic-json.js";
import { shownMessage, type LastWords } from "../core/conversation.js";
import type { InteractionTarget } from "../core/session-interaction.js";
import { conversationText, plainTerminalText } from "../core/terminal-text.js";
import { unfinishedTurn } from "../core/turn.js";
import { loadRegistry } from "../core/registry.js";
import { applyComputedStatus, computeStatus, isFreshHeartbeat } from "../core/status.js";
import type { ManagedSession, RuntimeSession, SessionsRegistry, WorkflowModeDisplay } from "../core/types.js";
import { buildRenderModel, type RenderSession } from "../tui/render-model.js";
import { statusEvidenceFields, type StatusEvidenceField } from "../tui/status-evidence.js";
import { interactionTarget, loadSessionInteractionState } from "./session-interaction.js";
import { observeSessions, type SessionObservation } from "./session-observation.js";

export interface ExplainSessionDeps {
  load?: () => Promise<SessionsRegistry>;
  observe?: (sessions: readonly ManagedSession[]) => Promise<Map<string, SessionObservation>>;
  words?: (target: InteractionTarget) => Promise<LastWords>;
  now?: () => number;
}

/** The agent's latest message, read live from its bridge, under the labels the session card uses. */
async function latestMessage(session: RuntimeSession, words: NonNullable<ExplainSessionDeps["words"]>): Promise<string | undefined> {
  const target = interactionTarget(session);
  if (!target) return;
  try {
    const state = await words(target);
    const shown = shownMessage(state);
    return shown && `${shown.earlier ? "EARLIER" : state.writing ? "SAID (still writing)" : "SAID"}  ${conversationText(shown.text)}`;
  } catch (error) {
    return `SAID  unavailable: ${plainTerminalText(errorMessage(error))}`;
  }
}

export async function explainSession(query: string, deps: ExplainSessionDeps = {}): Promise<string> {
  const registry = await (deps.load ?? loadRegistry)();
  const selected = resolveSessionId(registry.sessions, query);
  const now = deps.now?.() ?? Date.now();
  const observations = await (deps.observe ?? observeSessions)(registry.sessions);
  const runtime = registry.sessions.map((session) => observedRuntimeSession(session, observations.get(session.id), now));
  // Unfolded and revealed: the model selects its first listed row in place of one it hides.
  const rendered = buildRenderModel({
    sessions: runtime, selectedId: selected.id, revealedSessionId: selected.id,
    expandedProjectParentIds: new Set(runtime.map((session) => session.id)), width: 120, now,
  }).selected;
  if (rendered?.id !== selected.id) throw new Error(`Session disappeared during inspection: ${selected.id}`);
  const said = await latestMessage(runtime.find((session) => session.id === selected.id)!, deps.words ?? loadSessionInteractionState);
  return [formatSessionExplanation(rendered, now), ...(said ? [said] : [])].join("\n");
}

export function resolveSessionId(sessions: readonly ManagedSession[], query: string): ManagedSession {
  const value = query.trim();
  if (!value) throw new Error("Session id is empty");
  const exact = sessions.find((session) => session.id === value);
  if (exact) return exact;
  const matches = sessions.filter((session) => session.id.startsWith(value));
  if (matches.length === 1) return matches[0]!;
  if (!matches.length) throw new Error(`Session not found: ${value}`);
  const choices = matches.slice(0, 5).map((session) => `${session.id} (${session.title})`).join(", ");
  const more = matches.length > 5 ? `, +${matches.length - 5} more` : "";
  throw new Error(`Ambiguous session prefix ${JSON.stringify(value)}: ${choices}${more}`);
}

export function formatSessionExplanation(session: RenderSession, now: number): string {
  const fields = statusEvidenceFields(session, now);
  const lines = [`${session.id}\t${session.title}`];
  for (const field of fields) lines.push(formatField(field));
  return lines.join("\n");
}

function formatField(field: StatusEvidenceField): string {
  const label = field.label.padEnd(10);
  if (field.kind === "result") {
    return `${label}${field.marker} ${field.status} · ${field.tier.toUpperCase().replace("-", " ")} · ${field.reason}`;
  }
  return `${label}${field.marker} ${field.value}`;
}

function observedRuntimeSession(session: ManagedSession, observation: SessionObservation | undefined, now: number): RuntimeSession {
  if (!observation) return session;
  const computed = computeStatus({
    session,
    tmux: observation,
    heartbeat: observation.heartbeat,
    now,
  });
  const updated = applyComputedStatus(session, computed, now, observation.heartbeat);
  const context = observation.heartbeat?.context;
  const activeMode: WorkflowModeDisplay | undefined = observation.presence === "present" && isFreshHeartbeat(observation.heartbeat, now)
    ? observation.heartbeat.workflow?.activeMode
    : undefined;
  const workflow = activeMode && updated.workflow ? { ...updated.workflow, activeMode } : updated.workflow;
  const turnEnd = observation.presence === "present" && isFreshHeartbeat(observation.heartbeat, now) ? unfinishedTurn(observation.heartbeat.turn) : undefined;
  const interaction = observation.presence === "present" && isFreshHeartbeat(observation.heartbeat, now) ? observation.heartbeat.interaction : undefined;
  const piName = isFreshHeartbeat(observation.heartbeat, now) ? observation.heartbeat.piSessionName?.trim() : undefined;
  return {
    ...updated,
    ...(piName ? { title: piName } : {}),
    ...(context ? { context } : {}),
    ...(interaction ? { interaction } : {}),
    ...(turnEnd ? { turnEnd } : {}),
    workflow,
    statusEvidence: computed.evidence,
  };
}
