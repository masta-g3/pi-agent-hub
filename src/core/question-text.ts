import type { PendingQuestion } from "./session-interaction.js";

type Question = PendingQuestion["params"]["questions"][number];
type Option = Question["options"][number];

/** Splits a question into its asking sentence, numbered conditions and context; ambiguous text stays whole. */
export function formatQuestionText(original: string): { ask: string; conditions: string[]; context: string; original: string } {
  const unchanged = { ask: original, conditions: [], context: "", original };
  // Quoted/code punctuation and URL queries can make sentence boundaries ambiguous.
  if (/(?:`[^`]*(?:\?|[.!]\s)[^`]*`|"[^"]*(?:\?|[.!]\s)[^"]*"|(?<![\p{L}\p{N}])'[^'\n]*(?:\?|[.!]\s)[^'\n]*'(?![\p{L}\p{N}])|\S*:\/\/\S*\?\S*)/u.test(original)) return unchanged;
  const ends = [...original.matchAll(/[.!?](?=\s|$)/gu)].reverse();
  const end = ends.find(match => match[0] === "?");
  if (!end) return unchanged;
  const start = (ends.find(match => match.index < end.index)?.index ?? -1) + 1;
  const before = original.slice(0, start).trimEnd();
  if (/\b(?:\S*\.[\p{L}\p{N}]+|Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|approx|dept|Inc|Ltd)\.$/iu.test(before)
    || /\([^)]*[.!?]\s[^)]*\)/u.test(original)) return unchanged;
  const ask = original.slice(start, end.index + 1).trim();
  const context = [original.slice(0, start).trim(), original.slice(end.index + 1).trim()].filter(Boolean).join(" ");
  if (/\(\d+\)/u.test(context)) return unchanged;
  const markers = [...ask.matchAll(/\((\d+)\)\s*/gu)];
  if (!markers.length) return { ask, conditions: [], context, original };
  if (markers.some((match, index) => Number(match[1]) !== index + 1)) return unchanged;
  return { ask: ask.slice(0, markers[0]!.index).trim(), conditions: markers.map((match, index) => ask.slice(match.index, markers[index + 1]?.index).trim()), context, original };
}

const recommendationMarker = /(?<!\S)(?:\(recommended\)|\[recommended\])(?=\s|$|[.,;:!?])/giu;
/** An option without its explicit `(Recommended)`/`[Recommended]` marker, and whether it had one. */
export function displayOption(option: Option): { label: string; description: string; recommended: boolean } {
  const label = option.label.replace(recommendationMarker, "").trim();
  const description = option.description.replace(recommendationMarker, "").trim();
  return { label, description, recommended: label !== option.label.trim() || description !== option.description.trim() };
}

/** A single trailing catch-all ("Other", "Tell me what to change") that shares its row with the typed answer. */
export function coLocateCatchAll(question: Question): boolean {
  const normalize = (value: string) => value.trim().toLowerCase().replace(/\.$/u, "");
  const catchAll = (label: string) => ["other", "change something first", "tell me what to change"].includes(normalize(label));
  const last = question.options.at(-1)!;
  return !question.multiSelect && question.options.filter(option => catchAll(option.label)).length === 1 && catchAll(last.label)
    && !last.preview && last.hasPreview !== true && !displayOption(last).recommended
    && ["", "tell me what to change"].includes(normalize(last.description));
}
