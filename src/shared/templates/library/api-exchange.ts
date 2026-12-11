import { z } from "zod";
import { codeField, highlightLines, parseLineRange } from "../code.js";
import { cls, counter, defineTemplate, line, num, reveal, rich, richLine, scopedStyle, text } from "../kit.js";

/*
 * Layout: an optional headline, then one grid. Row 1 holds the request head
 * (method and path), the connector and the response head (status), so the
 * connector always sits on the line between the two heads; row 2 holds the two
 * card bodies, each as tall as its own content, and the note under the shorter
 * one. Code size and line height are the largest that fit the content, worked
 * out in px at render time; the fill is refused when it cannot fit at 22px.
 */
const CONTENT_H = 780;
const REQ_W = 680;
const LINK_W = 184;
const RES_W = 816;
const PAD_X = 34;
const PAD_Y = 22;
const NOTE_LH = 36;

const css = `
.t-api-exchange {
& .t-head { font-size: var(--hfs); line-height: 1.1; max-width: 1500px; margin-bottom: 40px; }
& .t-stage {
display: grid; grid-template-columns: ${REQ_W}px ${LINK_W}px ${RES_W}px; align-items: start;
font: 400 var(--fs)/var(--lh) var(--dm-mono); font-variant-ligatures: none; color: var(--dm-ink-3);
}
& .t-hd, & .t-bd {
--tone: var(--dm-accent); --hl: var(--dm-accent);
background: color-mix(in srgb, var(--dm-bg-deep) 78%, transparent); border: 1px solid var(--dm-line);
padding: ${PAD_Y}px ${PAD_X}px; border-radius: calc(var(--dm-radius)*.8);
}
& .t-hd { align-self: stretch; display: flex; align-items: center; }
& .t-hd:not(.is-solo) { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
& .t-bd { border-top: 0; border-top-left-radius: 0; border-top-right-radius: 0; }
& .is-res { border-color: color-mix(in srgb, var(--tone) 38%, var(--dm-line)); }
& .is-bad { --tone: var(--dm-warn); --hl: var(--dm-warn); }
& .is-info { --tone: var(--dm-ink-2); }
& .t-path { margin: 0; font-size: var(--pfs); line-height: 1.38; color: var(--dm-ink); overflow-wrap: anywhere; }
& .t-path i { font-style: normal; color: var(--dm-ink-2); }
& .t-path b { font-weight: inherit; white-space: nowrap; }
& .t-verb {
display: inline-block; margin-right: .55em; padding: 6px 12px; border-radius: 8px; vertical-align: 2px;
font-size: calc(var(--pfs)*.78); line-height: 1.2; font-weight: 700; letter-spacing: .04em; color: var(--dm-bg); background: var(--dm-accent);
}
& .t-status {
display: inline-flex; align-items: center; gap: 12px; padding: 6px 18px 6px 14px; border-radius: 999px;
font-size: calc(var(--pfs)*.92); line-height: 1.3; font-weight: 700; color: var(--tone);
background: color-mix(in srgb, var(--tone) 14%, transparent); border: 1px solid color-mix(in srgb, var(--tone) 42%, transparent);
}
& .t-status::before { content: ""; width: 10px; height: 10px; border-radius: 50%; background: currentColor; }
& .t-status span { font-weight: 400; color: var(--dm-ink-2); }
& .t-meta > div { padding-left: 2ch; text-indent: -2ch; overflow-wrap: anywhere; color: var(--dm-ink-2); }
& .t-meta b { font-weight: 400; color: var(--dm-ink-3); }
& .t-meta u { text-decoration: none; white-space: nowrap; }
& .t-meta:not(:last-child) { margin-bottom: calc(var(--lh)*.5 - 1px); padding-bottom: calc(var(--lh)*.5); border-bottom: 1px dashed var(--dm-line); }
& .t-code { position: relative; isolation: isolate; white-space: pre; --dm-focus-dim: .3; }
& .t-code > div { height: var(--lh); --dm-anim-duration: 440ms; }
& .tk-p { color: var(--dm-ink-2); }
& .tk-s { color: var(--dm-ink); }
& .tk-n, & .tk-k { color: var(--dm-accent); }
& .t-code > .is-on { color: var(--dm-ink-2); font-weight: 700; }
& .is-on .tk-p { color: var(--dm-ink); }
& .t-band {
position: absolute; left: -${PAD_X}px; right: -${PAD_X}px; z-index: -1;
background: color-mix(in srgb, var(--hl) 18%, transparent); box-shadow: inset 4px 0 0 var(--hl);
}
& .t-link { position: relative; align-self: center; }
& .t-wire { display: block; width: ${LINK_W}px; height: 40px; overflow: visible; fill: none; stroke-linecap: round; stroke-linejoin: round; }
& .t-track { stroke: color-mix(in srgb, var(--dm-ink-3) 55%, transparent); stroke-width: 2; }
& .t-flow, & .t-tip { stroke: var(--dm-accent); stroke-width: 3; }
& .t-dot { fill: var(--dm-ink-3); }
& .t-lat { position: absolute; left: 0; right: 0; bottom: 100%; margin-bottom: 6px; text-align: center; font-size: 30px; line-height: 1; font-weight: 700; color: var(--dm-ink); }
& .t-lat small { font-size: 20px; font-weight: 400; color: var(--dm-ink-3); }
& .t-note { margin: 30px 0 0; padding-top: 20px; max-width: 640px; position: relative; font: 400 26px/${NOTE_LH}px var(--dm-font); color: var(--dm-ink-2); text-wrap: pretty; }
& .t-note::before { content: ""; position: absolute; left: 0; top: 0; width: 48px; height: 3px; background: var(--dm-accent); }
& .t-note em { font-style: normal; color: var(--dm-accent); white-space: nowrap; }
}
`;

/** Drops optional whitespace: the CSS travels with every slide. */
const CSS = scopedStyle(css.trim().replace(/([{;:,])[ ]+/g, "$1").replace(/[ ]+([{}])/g, "$1").replace(/\n/g, ""));

const STATUS_TEXT: Record<number, string> = {
  200: "OK", 201: "Created", 202: "Accepted", 204: "No Content", 301: "Moved Permanently", 302: "Found", 303: "See Other", 304: "Not Modified", 307: "Temporary Redirect", 308: "Permanent Redirect",
  400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed", 409: "Conflict",
  410: "Gone", 412: "Precondition Failed", 415: "Unsupported Media Type", 422: "Unprocessable Content", 429: "Too Many Requests",
  500: "Internal Server Error", 502: "Bad Gateway", 503: "Service Unavailable", 504: "Gateway Timeout",
};

const header = z.object({
  name: line(32, "Header name, e.g. 'Authorization' or 'Idempotency-Key'."),
  value: line(64, "Header value. Never paste a real secret: shorten tokens, e.g. 'Bearer sk_test_…'."),
});

const RANGE = /^\s*\d+(\s*-\s*\d+)?(\s*,\s*\d+(\s*-\s*\d+)?)*\s*$/;

const fill = z
  .object({
    headline: richLine(110, "The point of the exchange as a full sentence, at most two lines.").optional(),
    request: z
      .object({
        method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]).describe("HTTP method."),
        url: line(
          120,
          "Path, or a full URL: '/v1/permits?status=open' or 'https://api.example.org/v1/permits'. The host of a full URL is shown as the Host header.",
        ),
        headers: z.array(header).max(4).optional().describe("Up to four request headers that matter for the story (auth, idempotency, content type)."),
        body: codeField(14, 44, "JSON request body, formatted, up to 14 lines of at most 44 characters.").optional(),
      })
      .describe("The request, shown on the left."),
    response: z
      .object({
        status: z.number().int().min(100).max(599).describe("HTTP status code, e.g. 201. 2xx is drawn in the accent, 4xx and 5xx in the warning color."),
        statusText: line(32, "Reason phrase; defaults to the standard one, e.g. 'Created' for 201.").optional(),
        headers: z.array(header).max(3).optional().describe("Up to three response headers that matter, e.g. Location or Retry-After."),
        body: codeField(14, 52, "JSON response body, formatted, up to 14 lines of at most 52 characters. Leave out for 204 No Content.").optional(),
        highlight: z
          .string()
          .regex(RANGE, 'Use line numbers of the response body: "4", "4-5" or "2, 6-7"')
          .optional()
          .describe('Lines of the response body that matter, counted from 1 at the first line of the body: "4" or "4-5".'),
      })
      .describe("The response, shown on the right."),
    latencyMs: z.number().positive().max(600000).optional().describe("Round-trip time in milliseconds, counted up on the connector, e.g. 84."),
    note: richLine(140, "One sentence on what to take away, shown under the shorter card.").optional(),
    reveal: reveal.describe(
      '"click": the request on the first click, the connector and response on the second, the highlighted lines in a spotlight on the third. "auto" plays it all with the slide.',
    ),
  })
  .superRefine((f, ctx) => {
    const lines = f.response.body ? f.response.body.split("\n").length : 0;
    if (f.response.highlight) {
      if (!lines) ctx.addIssue({ code: "custom", path: ["response", "highlight"], message: "highlight needs a response body." });
      else if (!parseLineRange(f.response.highlight, lines).length) {
        ctx.addIssue({ code: "custom", path: ["response", "highlight"], message: `The response body has ${lines} lines; highlight lines between 1 and ${lines}.` });
      }
    }
    if (!layout(f)) {
      ctx.addIssue({
        code: "custom",
        path: ["response", "body"],
        message:
          "Too much for one slide even at the smallest code size (22px). Cut body lines that do not matter, drop headers, or shorten the headline or note.",
      });
    }
  });

type Fill = z.output<typeof fill>;

const plain = (s: string) => s.replace(/<[^>]+>/g, "");

function splitUrl(url: string): { host: string; path: string } {
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)(.*)$/i.exec(url.trim());
  return m ? { host: m[1], path: m[2] || "/" } : { host: "", path: url.trim() };
}

type Header = { name: string; value: string };

/** Mono characters per row in a card of `width` px at `fs` px. */
const colsAt = (width: number, fs: number) => Math.floor((width - 2 * PAD_X - 2) / (0.6 * fs));

/** Header pieces up to this length never break inside (they stay on one row, see valueHtml). */
const KEEP = 40;

/**
 * A header value in the pieces it may wrap between: words, and in URL-like
 * values the parts after each / , or ; with the scheme kept on its host
 * ("https://files.example.org/", "decisions/", "A-7Q2X.pdf").
 */
function atoms(value: string): string[] {
  const out: string[] = [];
  for (const word of value.match(/\S+\s*/g) ?? [value]) {
    for (const part of word.match(/[^/,;]*[/,;]+\s*|[^/,;]+\s*$/g) ?? [word]) {
      if (out.length && /:\/\/$/.test(out[out.length - 1])) out[out.length - 1] += part;
      else out.push(part);
    }
  }
  return out;
}

/** Rows the headers take in a column of `cols` characters: "Name: " then pieces, wrapping between them with a 2ch hanging indent. */
function metaRows(items: Header[], cols: number): number {
  let total = 0;
  for (const h of items) {
    let used = h.name.length + 2;
    total++;
    for (const a of atoms(h.value)) {
      const w = a.trimEnd().length;
      if (used + w <= cols) {
        used += a.length;
        continue;
      }
      total++;
      if (2 + w <= cols) {
        used = 2 + a.length;
        continue;
      }
      const extra = Math.ceil(w / (cols - 2)) - 1;
      total += extra;
      used = 2 + w - extra * (cols - 2);
    }
  }
  return total;
}

/** The widest piece that must stay on one row, with its indent. */
function keepWidth(items: Header[]): number {
  return Math.max(0, ...items.flatMap((h) => atoms(h.value).map((a) => a.trimEnd().length).filter((w) => w <= KEEP))) + 2;
}

/**
 * Sizes in px, or null when nothing fits. Code is set as large as it fits;
 * a size that wraps headers more than 22px would costs 2.5px per extra row,
 * so a header stays on one line unless keeping it there shrinks the code a lot.
 */
function layout(f: Fill) {
  const headline = f.headline ? plain(f.headline) : "";
  const hfs = headline.length > 64 ? 46 : 52;
  const headLines = headline ? (headline.length > (hfs === 52 ? 50 : 58) ? 2 : 1) : 0;
  const headH = headLines ? Math.ceil(headLines * hfs * 1.1) + 40 : 0;

  const { host, path } = splitUrl(f.request.url);
  const reqMeta: Header[] = [...(host ? [{ name: "Host", value: host }] : []), ...(f.request.headers ?? [])];
  const resMeta: Header[] = f.response.headers ?? [];
  const reqCode = f.request.body ? f.request.body.split("\n") : [];
  const resCode = f.response.body ? f.response.body.split("\n") : [];
  const widest = (code: string[]) => Math.max(0, ...code.map((l) => l.length));

  // The path wraps after the method pill, then under it, only between its parts (see pathParts).
  const parts = pathParts(path);
  const inner = REQ_W - 2 * PAD_X;
  const pathRows = (size: number) => {
    const pill = f.request.method.length * 0.64 * 0.78 * size + 24 + 0.55 * size;
    const cols = Math.floor(inner / (0.6 * size));
    let cap = Math.floor((inner - pill) / (0.6 * size));
    let used = 0;
    let n = 1;
    for (const p of parts) {
      if (used + p.length <= cap) used += p.length;
      else if (p.length > cols) {
        n += Math.ceil((used + p.length - cap) / cols);
        used = (used + p.length - cap) % cols;
        cap = cols;
      } else {
        n++;
        used = p.length;
        cap = cols;
      }
    }
    return n;
  };
  const pfs = [28, 26].find((size) => pathRows(size) === 1) ?? 23;
  const pathLines = pathRows(pfs);
  const headRow = Math.max(44, Math.ceil(pathLines * pfs * 1.38)) + 2 * PAD_Y + 2;

  const noteLines = f.note ? Math.ceil(plain(f.note).length / 46) : 0;
  const noteH = noteLines ? noteLines * NOTE_LH + 50 : 0;

  const fewest = metaRows(reqMeta, colsAt(REQ_W, 22)) + metaRows(resMeta, colsAt(RES_W, 22));
  let best: { score: number; fs: number; lh: number; noteUnder: "req" | "res" } | null = null;
  for (const fs of [30, 28, 26, 25, 24, 23, 22]) {
    const reqCols = colsAt(REQ_W, fs);
    const resCols = colsAt(RES_W, fs);
    if (widest(reqCode) > reqCols || widest(resCode) > resCols) continue;
    if (keepWidth(reqMeta) > reqCols || keepWidth(resMeta) > resCols) continue;
    const reqRows = metaRows(reqMeta, reqCols);
    const resRows = metaRows(resMeta, resCols);
    const score = fs - 2.5 * (reqRows + resRows - fewest);
    if (best && best.score >= score) continue;
    for (const ratio of [1.5, 1.45, 1.4, 1.35, 1.3]) {
      const lh = Math.round(fs * ratio);
      const card = (metaN: number, code: string[]) => {
        const n = metaN + code.length + (metaN && code.length ? 1 : 0);
        return n ? n * lh + 2 * PAD_Y + 1 : 0;
      };
      const reqH = card(reqRows, reqCode);
      const resH = card(resRows, resCode);
      const noteUnder = resH <= reqH ? "res" : "req";
      const body = Math.max(reqH + (noteUnder === "req" ? noteH : 0), resH + (noteUnder === "res" ? noteH : 0));
      if (headH + headRow + body <= CONTENT_H) {
        best = { score, fs, lh, noteUnder };
        break;
      }
    }
  }
  return best && { fs: best.fs, lh: best.lh, hfs, pfs, host, path, noteUnder: best.noteUnder };
}

const ms = (n: number) => `${Math.round(n)}ms`;

/** Highlighted JSON, one HTML string per line. Quotes need no escaping in element text (the only attributes are class names). */
const json = (code: string | undefined) => (code ? highlightLines(code, "json").map((l) => l.replace(/&quot;/g, '"')) : []);

/** The path in parts that wrap only between them: one per segment ("/permits") and query parameter ("?pier=north", "&date=..."). */
function pathParts(path: string): string[] {
  return path.match(/[/?&#;][^/?&#;]*|[^/?&#;]+/g) ?? [path];
}

/** The path as HTML: short parts never break inside, long ones may; the query is set quieter. */
function pathHtml(path: string): string {
  const part = (p: string) => (p.length <= 28 ? `<b>${text(p)}</b>` : text(p));
  const parts = pathParts(path);
  const q = parts.findIndex((p) => /^[?#]/.test(p));
  const main = (q < 0 ? parts : parts.slice(0, q)).map(part).join("<wbr>");
  const query = q < 0 ? "" : `<wbr><i>${parts.slice(q).map(part).join("<wbr>")}</i>`;
  return main + query;
}

/** A header value that wraps only between its pieces (see atoms); pieces up to KEEP characters never break inside. */
function valueHtml(value: string): string {
  return atoms(value)
    .map((a, i, all) => {
      const word = a.trimEnd();
      // The space stays outside the piece: inside a nowrap element it would not let the line break.
      const after = a.length > word.length ? " " : i < all.length - 1 ? "<wbr>" : "";
      return (word.length <= KEEP ? `<u>${text(word)}</u>` : text(word)) + after;
    })
    .join("");
}

/** Header lines; a line that fits its row needs no wrapping marks. */
function meta(items: Header[], cols: number): string {
  if (!items.length) return "";
  const value = (h: Header) => (h.name.length + 2 + h.value.length <= cols ? text(h.value) : valueHtml(h.value));
  return `<div class="t-meta">${items.map((h) => `<div><b>${text(h.name)}:</b> ${value(h)}</div>`).join("")}</div>`;
}

export default defineTemplate({
  id: "api-exchange",
  kind: "slide",
  name: "API request and response",
  category: "code",
  useWhen: "One HTTP request and its response side by side, the field that matters highlighted: endpoints, webhooks.",
  motion: ["draw", "counter", "ambient", "steps", "spotlight"],
  notes:
    "Row 1 of .t-stage holds the request head (.t-verb pill and .t-path), the connector (.t-link: an SVG .t-wire that draws in, a dashed .t-flow overlay with data-motion=\"flow\", and the counting .t-lat) and the response head (.t-status pill); row 2 holds the two bodies (.t-bd), each with headers (.t-meta) above the JSON (.t-code, one div per line). Code size and line height are --fs and --lh on the root, set from the content, and the highlight bands (.t-band, behind the lines) sit at multiples of --lh, so change them together; long header values wrap only between their <u> pieces. The response tone comes from --tone: the accent for 2xx, --dm-warn for 4xx and 5xx (.is-bad), ink for the rest (.is-info). The response lines wipe in one after another (data-stagger with clip-reveal on its .t-code; with reveal \"click\" each line carries data-step=\"2\" and its own data-delay), so a line you add needs the same. With reveal \"click\" the response .t-code is also a data-focus-group: step 3 grows the band and spotlights the highlighted lines (data-focus=\"3\") while the others dim (--dm-focus-dim); keep that order (request, response, field).",
  fill,
  example: {
    headline: "Filing a permit takes one request, and the answer already names the <em>decision date</em>.",
    request: {
      method: "POST",
      url: "https://api.harborcity.example/v1/permits",
      headers: [
        { name: "Authorization", value: "Bearer sk_test_…4f1c" },
        { name: "Idempotency-Key", value: "8d2f6b1e-7a4c" },
      ],
      body: ['{', '  "parcel": "HC-0412-88",', '  "type": "single_family_house",', '  "floors": 2,', '  "plans": ["site.pdf", "floor.pdf"]', '}'].join("\n"),
    },
    response: {
      status: 201,
      headers: [{ name: "Location", value: "/v1/permits/A-7Q2X" }],
      body: ['{', '  "id": "A-7Q2X",', '  "status": "received",', '  "review": "parallel",', '  "decision_due": "2026-02-19",', '  "missing_documents": []', '}'].join("\n"),
      highlight: "5",
    },
    latencyMs: 84,
    note: "The date is set when the file is complete: <em>five weeks</em> for parallel review.",
    reveal: "auto",
  },
  variants: [
    {
      label: "fewest",
      fill: {
        request: { method: "GET", url: "/v1/permits/A-7Q2X" },
        response: { status: 200, body: ['{', '  "id": "A-7Q2X",', '  "status": "in_review"', '}'].join("\n") },
      },
    },
    {
      label: "error-click",
      fill: {
        headline: "The ferry API answers a burst of requests with a clear <em>wait</em>, not an outage.",
        request: {
          method: "GET",
          url: "https://api.ferry-line.example/v2/departures?pier=north&date=2026-03-14",
          headers: [{ name: "Authorization", value: "Bearer pk_live_…9a0e" }],
        },
        response: {
          status: 429,
          headers: [{ name: "Retry-After", value: "30" }],
          body: [
            '{',
            '  "error": {',
            '    "code": "rate_limited",',
            '    "message": "60 requests per minute per key",',
            '    "retry_after_seconds": 30',
            '  }',
            '}',
          ].join("\n"),
          highlight: "4-5",
        },
        latencyMs: 12,
        note: "Clients that honor Retry-After get their timetable on the next try; the service stays up for everyone else.",
        reveal: "click",
      },
    },
    {
      label: "no-body",
      fill: {
        headline: "Deleting a draft is a single call with nothing to send back.",
        request: { method: "DELETE", url: "/v1/permits/drafts/D-1188", headers: [{ name: "Authorization", value: "Bearer sk_test_…4f1c" }] },
        response: { status: 204 },
        latencyMs: 31,
      },
    },
    {
      label: "headers-only",
      fill: {
        request: { method: "GET", url: "https://api.harborcity.example/v1/permits/A-7Q2X/decision" },
        response: {
          status: 303,
          headers: [
            { name: "Location", value: "https://files.harborcity.example/decisions/A-7Q2X.pdf" },
            { name: "Cache-Control", value: "private, max-age=300" },
          ],
        },
        latencyMs: 46,
        note: "The decision itself is a signed PDF on the file server; the API only says where to find it.",
      },
    },
    {
      label: "most-and-longest",
      fill: {
        headline: "A webhook tells the school office the <em>budget transfer</em> cleared, with every figure it needs.",
        request: {
          method: "POST",
          url: "https://hooks.school-district.example/finance/transfers/v3/events?source=ledger&attempt=1",
          headers: [
            { name: "Content-Type", value: "application/json; charset=utf-8" },
            { name: "Ledger-Signature", value: "t=1765467600,v1=5257a869e7ecebeda32affa62cd" },
          ],
          body: [
            '{',
            '  "type": "transfer.cleared",',
            '  "data": {',
            '    "transfer_id": "tr_8812",',
            '    "from_account": "district-reserve",',
            '    "to_account": "riverside-primary",',
            '    "amount_cents": 4820000,',
            '    "purpose": "Roof repair, west wing",',
            '    "decision_ref": "BC-2026-117"',
            '  }',
            '}',
          ].join("\n"),
        },
        response: {
          status: 200,
          statusText: "OK",
          headers: [{ name: "Content-Type", value: "application/json" }],
          body: [
            '{',
            '  "received": true,',
            '  "booking": {',
            '    "ledger_entry": "LE-2026-04417",',
            '    "account": "riverside-primary/maintenance",',
            '    "available_after_cents": 6215000,',
            '    "posted_at": "2026-12-11T09:40:02Z"',
            '  }',
            '}',
          ].join("\n"),
          highlight: "5-6",
        },
        latencyMs: 1240,
        note: "The money is bookable two seconds after the committee decision, so the repair can be ordered the same day.",
        reveal: "click",
      },
    },
  ],
  title: (f) =>
    f.headline
      ? plain(f.headline)
      : `${f.request.method} ${splitUrl(f.request.url).path} returns ${f.response.status} ${f.response.statusText ?? STATUS_TEXT[f.response.status] ?? ""}`.trim(),
  render: (f) => {
    const L = layout(f) ?? { fs: 22, lh: 29, hfs: 46, pfs: 23, ...splitUrl(f.request.url), noteUnder: "res" };
    const click = f.reveal === "click";
    const hasHl = Boolean(f.response.highlight && f.response.body);
    const last = click ? (hasHl ? 3 : 2) : 0;
    const t0 = f.headline && !click ? 260 : 0;
    // Timing: [delay in "auto", click step, delay after that click]
    const at = (auto: number, stepNo: number, after: number) =>
      click ? ` data-step="${stepNo}"${after ? ` data-delay="${ms(after)}"` : ""}` : ` data-delay="${ms(t0 + auto)}"`;

    // Request
    const reqHeaders = [...(L.host ? [{ name: "Host", value: L.host }] : []), ...(f.request.headers ?? [])];
    const reqCode = json(f.request.body);
    const reqBody = reqHeaders.length || reqCode.length;
    const reqHead = `<div class="${cls("t-hd", !reqBody && "is-solo")}" data-anim="fade-up"${at(0, 1, 0)}><p class="t-path"><span class="t-verb">${f.request.method}</span>${pathHtml(L.path)}</p></div>`;
    const reqCard = reqBody
      ? `<div class="t-bd" data-anim="fade-up"${at(0, 1, 0)}>${meta(reqHeaders, colsAt(REQ_W, L.fs))}${reqCode.length ? `<div class="t-code">${reqCode.map((l) => `<div>${l}</div>`).join("")}</div>` : ""}</div>`
      : "";

    // Response
    const status = f.response.status;
    const tone = status >= 400 ? "is-bad" : status >= 200 && status < 300 ? "" : "is-info";
    const reason = f.response.statusText ?? STATUS_TEXT[status] ?? "";
    const resCodeLines = json(f.response.body);
    const hl = hasHl ? parseLineRange(f.response.highlight!, resCodeLines.length) : [];
    const focus = (on: boolean) => (click && on ? ' data-focus="3"' : "");
    const bands: string[] = [];
    for (let i = 0; i < hl.length; i++) {
      let j = i;
      while (j + 1 < hl.length && hl[j + 1] === hl[j] + 1) j++;
      bands.push(
        `<i class="t-band" style="top:calc(${hl[i] - 1}*var(--lh));height:calc(${j - i + 1}*var(--lh))" data-anim="grow-x" data-duration="620ms"${at(1250, 3, 0)}${focus(true)}></i>`,
      );
      i = j;
    }
    // The answer arrives line by line, wiping in along the connector's direction.
    const wipe = (i: number) => (click ? ` data-anim="clip-reveal" data-step="2" data-delay="${440 + 35 * i}ms"` : "");
    const resCode = resCodeLines.map((l, i) => `<div${hl.includes(i + 1) ? ` class="is-on"${focus(true)}` : ""}${wipe(i)}>${l}</div>`).join("");
    const cascade = click ? (hasHl ? " data-focus-group" : "") : ` data-stagger="35ms" data-anim-children="clip-reveal" data-delay="${ms(t0 + 700)}"`;
    const resMetaHtml = meta(f.response.headers ?? [], colsAt(RES_W, L.fs));
    const resBody = resMetaHtml || resCode;
    const resHead = `<div class="${cls("t-hd is-res", tone, !resBody && "is-solo")}" data-anim="fade-right"${at(620, 2, 380)}><span class="t-status" data-anim="pop"${at(900, 2, 640)}>${status}${reason ? ` <span>${text(reason)}</span>` : ""}</span></div>`;
    const resCard = resBody
      ? `<div class="${cls("t-bd is-res", tone)}" data-anim="fade-right"${at(620, 2, 380)}>${resMetaHtml}${resCode ? `<div class="t-code"${cascade}>${resCode}${bands.join("")}</div>` : ""}</div>`
      : "";

    // Connector: the track draws, then the dashed flow and the arrow tip; the latency counts while it draws.
    let lat = "";
    if (f.latencyMs !== undefined) {
      const secs = f.latencyMs >= 1000;
      const c = counter(secs ? f.latencyMs / 1000 : Math.round(f.latencyMs), { decimals: secs ? 2 : 0 });
      lat = `<div class="t-lat" data-anim="fade"${at(160, 2, 0)}><span${c.attrs} data-duration="560ms"${at(160, 2, 0).replace(/ data-step="\d"/, "")}>${c.text}</span> <small>${secs ? "s" : "ms"}</small></div>`;
    }
    const link = `<div class="t-link">${lat}<svg class="t-wire" viewBox="0 0 ${LINK_W} 40" aria-hidden="true"><circle class="t-dot" cx="14" cy="20" r="5" data-anim="fade"${at(160, 2, 0)}/><path class="t-track" d="M22 20H164" data-anim="draw" data-duration="560ms"${at(160, 2, 0)}/><g data-anim="fade"${at(720, 2, 560)}><path class="t-flow" d="M22 20H164" data-motion="flow"/></g><path class="t-tip" d="M158 11l10 9-10 9" data-anim="draw" data-duration="260ms"${at(640, 2, 480)}/></svg></div>`;

    const note = f.note
      ? `<p class="t-note" data-anim="fade-up"${click ? ` data-step="${last}" data-delay="${last === 3 ? 500 : 900}ms"` : ` data-delay="${ms(t0 + (hasHl ? 1450 : 1150))}"`}>${rich(f.note)}</p>`
      : "";
    const col = (card: string, side: "req" | "res") => `<div>${card}${L.noteUnder === side ? note : ""}</div>`;

    const vars = `--fs:${num(L.fs, 22, 30, 0)}px;--lh:${num(L.lh, 28, 45, 0)}px;--hfs:${L.hfs}px;--pfs:${L.pfs}px`;
    return `${CSS}
<div class="content t-api-exchange" style="${vars}">
  <div class="fill">
    ${f.headline ? `<h2 class="h2 t-head" data-anim="words" data-word-stagger="40ms">${rich(f.headline)}</h2>` : ""}
    <div class="t-stage">${reqHead}${link}${resHead}${col(reqCard, "req")}<i></i>${col(resCard, "res")}</div>
  </div>
</div>`;
  },
});
