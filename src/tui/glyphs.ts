// Choose once per dashboard process. Never translate user or producer text.
import { ascii, nerd, nerdIcons, nerdModelIcons, unicode, type GlyphSet, type ModelIcons } from "../core/glyph-sets.js";

export { ascii, nerd, nerdIcons, nerdModelIcons, unicode, type ModelIcons };

const mode = process.env.PI_AGENT_HUB_GLYPHS;
export const glyphs: GlyphSet = mode === "ascii" ? ascii : mode === "nerd" ? nerd : unicode;

/**
 * QR code half blocks: exact module data, not decoration, so no set replaces them. They are undefined in ASCII
 * mode, where the terminal may lack them and the dialog shows no QR code.
 */
export const qrBlocks: { full: string; upper: string; lower: string } | undefined = mode === "ascii" ? undefined : { full: "\u2588", upper: "\u2580", lower: "\u2584" };

export const modelIcons: ModelIcons | undefined = mode === "nerd" ? nerdModelIcons : undefined;

export const icons: typeof nerdIcons | undefined = mode === "nerd" ? nerdIcons : undefined;

/** One cell of a task or quota meter; Nerd Font meters cap their first and last cells. */
export function meterCell(index: number, width: number, filled: boolean): string {
  if (!icons) return filled ? glyphs.quotaFilled : glyphs.quotaEmpty;
  return (filled ? icons.meterFilled : icons.meterEmpty)[index === 0 ? 0 : index === width - 1 ? 2 : 1]!;
}

/** Core lifecycle markers are stable data; only the TUI projection changes glyphs. */
export function worktreeGlyph(marker: string | undefined): string | undefined {
  const key = (["worktree", "worktreeMerge", "worktreeCheck"] as const)
    .find(key => unicode[key] === marker);
  return key ? glyphs[key] : undefined;
}

/** Words core shares with the web, with their separators and ellipsis in this terminal's glyph set. */
export const plainMarks = (text: string): string => text.replaceAll(unicode.pendingStep, glyphs.pendingStep).replaceAll(unicode.ellipsis, glyphs.ellipsis);
