import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { getCapabilities, hyperlink, Text } from "@earendil-works/pi-tui";
import { isObject } from "../core/atomic-json.js";
import { DRAWING_BYTES, DRAWING_TITLE_CHARS, drawingError, drawingLink } from "../core/drawing.js";
import { plainTerminalText } from "../core/terminal-text.js";
import type { phoneInboxAddress } from "../app/web-inbox.js";

/** Where the web app shows this call full screen; its conversation when the call is not on the branch yet. */
export function drawingAddress(address: string, sessionId: string, branch: readonly unknown[], toolCallId: string): string {
  const conversation = `${address}/#/s/${sessionId}`;
  for (const entry of [...branch].reverse()) {
    const content = isObject(entry) && isObject(entry.message) && entry.message.role === "assistant" ? entry.message.content : undefined;
    const index = Array.isArray(content) ? content.findIndex((block) => isObject(block) && block.type === "toolCall" && block.id === toolCallId) : -1;
    if (index >= 0) return `${conversation}/w/${(entry as { id: string }).id}:${index}`;
  }
  return conversation;
}

/** `show_widget`: the agent draws, and the drawing shows in Hub's web conversation. It opens nothing and stores nothing. */
export function showWidgetTool(sessionId: string, findAddress?: typeof phoneInboxAddress): ToolDefinition {
  return {
    name: "show_widget",
    label: "Visual",
    description: [
      "Show the user an interactive visual: a chart, a diagram or a small tool with working controls. It shows inside the conversation in pi-hub's web app; in the terminal the user sees only its title and a link, so your reply must carry the main point.",
      `widget_code is one SVG, or an HTML fragment with inline CSS and JavaScript, at most ${DRAWING_BYTES / 1024} KB. Nothing loads from the internet: no CDN libraries, web fonts or remote images.`,
      "Size: fill the width you get and never set a fixed page width. It is about 640px on a desktop and 330px on a phone, and must work at 260px. Give an SVG a viewBox and width 100%, with text readable at phone width. Set no page height and no 100vh: the frame fits the content. Aim for under about 500px; put more in a second visual.",
      "Colors: keep the background transparent and use the CSS variables --text, --muted, --band (quiet fill), --edge (lines), --accent with --on-accent for text on it, and --success, --warning and --error for text and lines, never behind text. They follow the user's light or dark theme.",
    ].join("\n"),
    promptSnippet: "Show an interactive visual (chart, diagram or small tool) in the user's web conversation",
    parameters: {
      type: "object", required: ["title", "widget_code"], additionalProperties: false,
      properties: {
        title: { type: "string", minLength: 1, maxLength: DRAWING_TITLE_CHARS, description: "What it shows, on one line" },
        widget_code: { type: "string", minLength: 1, description: "The SVG or HTML fragment" },
      },
    } as unknown as ToolDefinition["parameters"],
    async execute(toolCallId, params, _signal, _onUpdate, ctx) {
      const { title, widget_code: markup } = params as { title: string; widget_code: string };
      if (!markup.trim()) throw new Error("widget_code is empty");
      const bytes = Buffer.byteLength(markup);
      if (bytes > DRAWING_BYTES) throw new Error(`This visual is ${Math.ceil(bytes / 1024)} KB and the limit is ${DRAWING_BYTES / 1024} KB. Simplify it or split it in two.`);
      const web = await (findAddress ?? (await import("../app/web-inbox.js")).phoneInboxAddress)();
      const link = web && drawingAddress(web.address, sessionId, ctx.sessionManager.getBranch(), toolCallId);
      const text = link ? "The visual is in the user's web conversation. In the terminal they see only its title and a link."
        : "The user's web app is not running, so they see only the title for now. Put what the visual says in your reply.";
      return { content: [{ type: "text", text }], details: { title, ...(link ? { link } : {}) } };
    },
    renderCall(args, theme) {
      const { title } = args as { title?: unknown };
      const name = typeof title === "string" ? plainTerminalText(title).trim() : "";
      return new Text(theme.fg("toolTitle", theme.bold("Visual")) + (name ? theme.fg("muted", " · ") + theme.fg("text", name) : ""), 0, 0);
    },
    renderResult(result, { isPartial }, theme, { isError }) {
      if (isPartial) return new Text("", 0, 0);
      if (isError) return new Text(theme.fg("error", drawingError(result.content.map((part) => part.type === "text" ? part.text : "").join("\n"))), 0, 0);
      const link = drawingLink(result.details);
      if (!link) return new Text(theme.fg("muted", "Run pi-hub web to see it"), 0, 0);
      return new Text(theme.fg("accent", getCapabilities().hyperlinks ? hyperlink("Open in browser", link) : link), 0, 0);
    },
  };
}
