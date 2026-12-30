import { isObject } from "./atomic-json.js";
import { isDrawing } from "./tool-action.js";

/** The most HTML or SVG one drawing may hold. */
export const DRAWING_BYTES = 64 * 1024;
export const DRAWING_TITLE_CHARS = 80;

/** The HTML or SVG a `show_widget` call draws, exact; undefined for any other call and for one Hub does not show. */
export function drawingMarkup(block: unknown): string | undefined {
  if (!isObject(block) || typeof block.name !== "string" || !isDrawing(block.name) || !isObject(block.arguments)) return undefined;
  const markup = block.arguments.widget_code;
  return typeof markup === "string" && markup.trim() && Buffer.byteLength(markup) <= DRAWING_BYTES ? markup : undefined;
}

/** A link to a drawing as its call recorded it: only a web address. */
export function drawingLink(details: unknown): string | undefined {
  const link = isObject(details) ? details.link : undefined;
  return typeof link === "string" && link.length <= 1_000 && /^https?:\/\/[^\s\p{Cc}]+$/u.test(link) ? link : undefined;
}

/** Why a drawing call failed, without the arguments Pi repeats after its reason: they hold the markup. */
export const drawingError = (text: string): string => text.split("\n\nReceived arguments:\n", 1)[0]!;

/** Why a drawing cannot show; the page words each. */
export type DrawingFailure = "changed" | "gone" | "stopped" | "failed";

/**
 * What confines a drawing: its own opaque origin, scripts of its own and nothing from anywhere else. The document has
 * its own address because a `srcdoc` frame would inherit the page's policy, which allows no inline script.
 */
export const DRAWING_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
};

const DRAWING_STYLE = `:root { --mono: ui-monospace, "SF Mono", Menlo, monospace; } html { background: transparent; -webkit-text-size-adjust: 100%; } *, ::before, ::after { box-sizing: border-box; }
body { display: flow-root; margin: 0; padding: 12px; color: var(--text); font: 14px/1.45 var(--mono); accent-color: var(--accent); overflow-wrap: break-word; }
body > svg { display: block; max-width: 100%; }`;

/** No policy covers WebRTC, so it goes before the markup runs. The body is measured: the document is
 * never shorter than its frame. A frame below the screen can load before it has a width, and its observer waits until it is near. */
const DRAWING_SCRIPT = `for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"]) Object.defineProperty(window, name, { value: undefined });
addEventListener("DOMContentLoaded", () => {
  const report = () => !innerWidth ? setTimeout(report, 50) : parent.postMessage({ drawing: "height", height: Math.ceil(Math.max(document.body.getBoundingClientRect().height, document.body.scrollHeight)) }, "*");
  new ResizeObserver(report).observe(document.body);
  addEventListener("load", report);
});`;

const drawingPage = (head: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${head}</head><body>${body}</body></html>`;

/** A drawing as its frame loads it; `colors` are the page's tokens. */
export const drawingDocument = (markup: string, colors: string) => drawingPage(`<style>${colors}\n${DRAWING_STYLE}</style><script>${DRAWING_SCRIPT}</script>`, `\n${markup}\n`);

/** Tells the page why there is no drawing: it cannot read what its frame was answered. */
export const drawingFailure = (reason: DrawingFailure) => drawingPage(`<script>parent.postMessage({ drawing: "failed", reason: "${reason}" }, "*");</script>`, "");
