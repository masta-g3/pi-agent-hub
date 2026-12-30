// The glyph tables, with no imports and no environment: the dashboard picks one per process (`src/tui/glyphs.ts`),
// and the web page loads this compiled file as it is and always draws the Nerd Font set from its bundled font.
// Never translate user or producer text.
export const unicode = {
  running: "●", waiting: "◐", idle: "○", error: "×", stopped: "-",
  spinner: "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏",
  ready: "✓", question: "?", blocked: "!", expanded: "▾", collapsed: "▸",
  vertical: "│", treeEnd: "└", treeBranch: "├", horizontal: "─",
  selected: "▌", focus: "▎", filter: "▍", primary: "▶", cursor: "█", attentionBar: "┃",
  worktree: "⎇", worktreeMerge: "⇡", worktreeCheck: "⚠", orchestration: "⊛",
  repos: "⧉", subagents: "↳", activeStep: "◉", pendingStep: "·",
  gatePending: "◇", gateActive: "◈", gateDone: "◆",
  progressFilled: "■", progressEmpty: "□", pinned: "▣", pin: "▢", abandoned: "⊘",
  topLeft: "╭", topRight: "╮", bottomLeft: "╰", bottomRight: "╯",
  up: "↑", down: "↓", left: "←", right: "→", fewer: "⌃", ellipsis: "…",
  quoteLeft: "“", quoteRight: "”", dash: "—", range: "–", artifact: "▤", favorite: "★",
  quotaFilled: "▰", quotaEmpty: "▱", series: "█▓▒░", heatmap: "·░▒▓█", tinyBar: "▁", warning: "⚠", approximate: "≈", chartCursor: "▲", deltaDown: "▼", enter: "↵",
  chevronLeft: "‹", chevronRight: "›", atLeast: "≥", note: "✎",
  requestReady: "⚑", requestQuestion: "?", requestBlocked: "!", ticket: "#", stalled: "▲", failed: "×",
} as const;

export type GlyphSet = { readonly [Key in keyof typeof unicode]: string };

export const ascii: GlyphSet = {
  running: "*", waiting: "~", idle: "o", error: "x", stopped: "-", spinner: "|/-\\",
  ready: "v", question: "?", blocked: "!", expanded: "v", collapsed: ">",
  vertical: "|", treeEnd: "`", treeBranch: "+", horizontal: "-",
  selected: ">", focus: ">", filter: "|", primary: ">", cursor: "_", attentionBar: "|",
  worktree: "@", worktreeMerge: "^", worktreeCheck: "!", orchestration: "%",
  repos: "#", subagents: "+", activeStep: "O", pendingStep: ".",
  gatePending: "=", gateActive: "+", gateDone: "#",
  progressFilled: "#", progressEmpty: ".", pinned: "#", pin: "+", abandoned: "x",
  topLeft: "+", topRight: "+", bottomLeft: "+", bottomRight: "+",
  up: "^", down: "v", left: "<", right: ">", fewer: "^", ellipsis: "...",
  quoteLeft: '"', quoteRight: '"', dash: "--", range: "-", artifact: "#", favorite: "*",
  quotaFilled: "#", quotaEmpty: "-", series: "#=-.", heatmap: ".:-=#", tinyBar: ".", warning: "!", approximate: "~", chartCursor: "^", deltaDown: "v", enter: "Enter",
  chevronLeft: "<", chevronRight: ">", atLeast: ">=", note: "*",
  requestReady: "R", requestQuestion: "?", requestBlocked: "!", ticket: "#", stalled: "^", failed: "x",
};

/**
 * Nerd Font 3.x icons for session state, requests, workflow steps, disclosure and metadata markers. Every icon
 * is one cell wide and each state keeps its own shape, so rows still read without color. Separators, rules,
 * the selection stripe and dialog frames stay Unicode.
 */
export const nerd: GlyphSet = {
  ...unicode,
  running: "\u{F444}", waiting: "\u{F52B}", idle: "\u{F4C3}", error: "\u{F530}", stopped: "\u{F04D}",
  spinner: "\u{EE06}\u{EE07}\u{EE08}\u{EE09}\u{EE0A}\u{EE0B}",
  ready: "\u{F42E}", requestReady: "\u{F4A4}", requestQuestion: "\u{F420}", requestBlocked: "\u{F479}",
  expanded: "\u{F47C}", collapsed: "\u{F460}", activeStep: "\u{F192}", ticket: "\u{F412}",
  worktree: "\u{F418}", worktreeMerge: "\u{F419}", worktreeCheck: "\u{F421}",
  repos: "\u{F401}", subagents: "\u{EBBA}", artifact: "\u{F4A5}", note: "\u{F448}", favorite: "\u{F51F}",
  pinned: "\u{EBA0}", pin: "\u{EB2B}", abandoned: "\u{F468}", warning: "\u{F421}",
};

/**
 * Nerd Font vendor icons for the model badge, enabled by `PI_AGENT_HUB_GLYPHS=nerd`; other sets show text only.
 * The Claude and OpenAI logos exist only in Nerd Fonts 3.5 patched fonts, not in the Symbols fallback font that
 * terminals bundle, so the badge uses a star, a camera iris and a robot that every 3.x font has.
 */
export const nerdModelIcons = { anthropic: "\u{F4F5}", openai: "\u{F0104}", google: "\u{F02AD}", other: "\u{F06A9}" } as const;
export type ModelIcons = typeof nerdModelIcons;

/**
 * Nerd Font icons that add cells instead of replacing a glyph: other sets show the text alone. `fields` and
 * `tools` are keyed by the label they lead; unknown labels take the default.
 */
export const nerdIcons = {
  brand: "\u{F03FF}", group: "\u{F413}",
  /** Rounded ends that turn a painted keycap or mode label into a pill. */
  capLeft: "\u{E0B6}", capRight: "\u{E0B4}",
  tiers: { "needs-you": "\u{F476}", health: "\u{F469}", new: "\u{F51B}", active: "\u{F500}", quiet: "\u{F4EE}", archived: "\u{F411}" },
  /** Request and error labels get a blank slot: the row's state icon already shows them. */
  fields: {
    READY: " ", ASKS: " ", BLOCKED: " ", ERROR: " ", GOAL: "\u{F4DE}", TASK: "\u{F4A0}",
    DOING: "\u{F427}", DONE: "\u{F42E}", QUEUED: "\u{F432}", WHERE: "\u{F450}", NOW: "\u{F0E7}", LOG: "\u{F464}",
    SUB: "\u{EBBA}", WAITING: "\u{EBBA}", AGENT: "\u{F41F}", KEPT: "\u{F448}",
    FOLDER: "\u{F413}", FOLDERS: "\u{F413}", BRANCH: "\u{F418}",
  } as Record<string, string>,
  fieldDefault: "\u{F45E}",
  tools: {
    bash: "\u{F489}", read: "\u{F441}", edit: "\u{F448}", write: "\u{EA7F}", search: "\u{F422}", grep: "\u{F422}",
    find: "\u{F422}", ls: "\u{F413}", fetch: "\u{F484}", subagent: "\u{F477}",
  } as Record<string, string>,
  toolDefault: "\u{F425}",
  /** Left, middle and right cells of a capped meter. */
  meterFilled: ["\u{EE03}", "\u{EE04}", "\u{EE05}"], meterEmpty: ["\u{EE00}", "\u{EE01}", "\u{EE02}"],
} as const;

/**
 * The web page's band and control icons, from the Octicons range the `nerd` set uses. Each is one cell wide and is
 * in the bundled font (`scripts/web-font-chars.txt`).
 */
export const webIcons = {
  search: "\u{F422}", plus: "\u{F44D}", bell: "\u{F49A}", panel: "\u{F4B4}", back: "\u{F47D}", close: "\u{F467}",
  down: "\u{F47C}", up: "\u{F47B}", right: "\u{F460}", more: "\u{22EF}", full: "\u{F50C}",
} as const;
