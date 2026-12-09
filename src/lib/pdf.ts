/**
 * Minimal PDF writer (no dependency) for documents we generate: text in the standard fonts Helvetica /
 * Helvetica-Bold (WinAnsi — English and Western European letters; anything else prints as "?"), lines and
 * filled rectangles, several pages. Coordinates are in points (1/72 inch) from the TOP-left corner of the page.
 */
import { deflateSync } from "node:zlib";
import { HELVETICA_BOLD_WIDTHS, HELVETICA_WIDTHS } from "./pdf-fonts";

export const PDF_CONTENT_TYPE = "application/pdf";
/** A4 in points */
export const A4 = { width: 595.28, height: 841.89 } as const;

export type PdfFont = "regular" | "bold";
/** 0–1 grey (0 = black) or [r, g, b] 0–1 */
export type PdfColor = number | readonly [number, number, number];
export type TextOptions = { font?: PdfFont; size?: number; color?: PdfColor; align?: "left" | "right" | "center" };

const FONT_KEYS: Record<PdfFont, string> = { regular: "F1", bold: "F2" };
const WIDTHS: Record<PdfFont, readonly number[]> = { regular: HELVETICA_WIDTHS, bold: HELVETICA_BOLD_WIDTHS };

// Unicode → WinAnsiEncoding (cp1252) for 0x80–0x9F; 0x20–0x7E and 0xA0–0xFF are the same as Unicode
const WIN_ANSI_EXTRA: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88,
  0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93,
  0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b,
  0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};
// look-alikes that are not in WinAnsi
const SUBSTITUTES: Record<number, number> = {
  0x202f: 0x20, 0x2009: 0x20, 0x2007: 0x20, 0x2002: 0x20, 0x2003: 0x20, 0x00a0: 0x20, 0x2010: 0x2d, 0x2011: 0x2d,
  0x2212: 0x2d, 0x2192: 0x3e, 0x2190: 0x3c, 0x2032: 0x27, 0x2033: 0x22,
};

/** Text → WinAnsi bytes; characters the standard fonts do not have become "?" (tabs / newlines become spaces). */
export function winAnsiBytes(text: string): number[] {
  const out: number[] = [];
  for (const ch of text) {
    let code = ch.codePointAt(0) ?? 0x3f;
    code = SUBSTITUTES[code] ?? code;
    if (code === 0x09 || code === 0x0a || code === 0x0d) out.push(0x20);
    else if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) out.push(code);
    else out.push(WIN_ANSI_EXTRA[code] ?? 0x3f);
  }
  return out;
}

/** Width of a text in points */
export function textWidth(text: string, font: PdfFont, size: number): number {
  const widths = WIDTHS[font];
  let units = 0;
  for (const byte of winAnsiBytes(text)) units += widths[byte - 32] ?? 0;
  return (units * size) / 1000;
}

/** Breaks a text into lines no wider than maxWidth (own line breaks kept; very long words are cut). */
export function wrapText(text: string, font: PdfFont, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let line = "";
    for (let word of words) {
      // a word longer than the whole line: cut it
      while (textWidth(word, font, size) > maxWidth && word.length > 1) {
        if (line) {
          lines.push(line);
          line = "";
        }
        let cut = word.length - 1;
        while (cut > 1 && textWidth(word.slice(0, cut), font, size) > maxWidth) cut--;
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      const candidate = line ? `${line} ${word}` : word;
      if (textWidth(candidate, font, size) <= maxWidth) line = candidate;
      else {
        if (line) lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

/** PDF literal string: ASCII as is, ( ) \ escaped, everything else as octal */
function pdfString(bytes: number[]): string {
  let out = "(";
  for (const b of bytes) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) out += `\\${String.fromCharCode(b)}`;
    else if (b >= 0x20 && b <= 0x7e) out += String.fromCharCode(b);
    else out += `\\${b.toString(8).padStart(3, "0")}`;
  }
  return `${out})`;
}

const num = (n: number) => (Math.round(n * 100) / 100).toString();

function colorOps(color: PdfColor, stroke: boolean): string {
  const op = stroke ? ["G", "RG"] : ["g", "rg"];
  return typeof color === "number" ? `${num(color)} ${op[0]}` : `${color.map(num).join(" ")} ${op[1]}`;
}

/** Text from user input in the document info (title etc.) */
function infoString(text: string): string {
  return pdfString(winAnsiBytes(text));
}

function pdfDate(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `D:${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}Z`;
}

export class PdfDocument {
  readonly width: number;
  readonly height: number;
  private readonly pages: string[][] = [];
  private readonly info: { title: string | null; author: string | null; createdAt: Date };
  /** Set while drawing on an earlier page (onPage) */
  private current: string[] | null = null;

  constructor(options: { width?: number; height?: number; title?: string | null; author?: string | null; createdAt?: Date } = {}) {
    this.width = options.width ?? A4.width;
    this.height = options.height ?? A4.height;
    this.info = { title: options.title ?? null, author: options.author ?? null, createdAt: options.createdAt ?? new Date() };
    this.addPage();
  }

  get pageCount(): number {
    return this.pages.length;
  }

  /** Adds a page; drawing goes to it from now on. */
  addPage(): void {
    this.pages.push([]);
  }

  /** Draw on an earlier page (e.g. page numbers once the document is complete); 0-based. */
  onPage(index: number, draw: () => void): void {
    const saved = this.current;
    this.current = this.pages[index];
    try {
      draw();
    } finally {
      this.current = saved;
    }
  }

  private ops(): string[] {
    return this.current ?? this.pages[this.pages.length - 1];
  }

  /** Text with its baseline at y (from the top). Returns the text's width. */
  text(x: number, y: number, text: string, options: TextOptions = {}): number {
    const font = options.font ?? "regular";
    const size = options.size ?? 10;
    const bytes = winAnsiBytes(text);
    const width = textWidth(text, font, size);
    const left = options.align === "right" ? x - width : options.align === "center" ? x - width / 2 : x;
    this.ops().push(
      `BT ${colorOps(options.color ?? 0, false)} /${FONT_KEYS[font]} ${num(size)} Tf ${num(left)} ${num(this.height - y)} Td ${pdfString(bytes)} Tj ET`,
    );
    return width;
  }

  line(x1: number, y1: number, x2: number, y2: number, options: { width?: number; color?: PdfColor; dash?: number } = {}): void {
    const dash = options.dash ? `[${num(options.dash)} ${num(options.dash)}] 0 d ` : "";
    this.ops().push(
      `q ${dash}${colorOps(options.color ?? 0, true)} ${num(options.width ?? 0.5)} w ${num(x1)} ${num(this.height - y1)} m ${num(x2)} ${num(this.height - y2)} l S Q`,
    );
  }

  /** Filled rectangle; (x, y) is its top-left corner */
  rect(x: number, y: number, w: number, h: number, options: { fill?: PdfColor } = {}): void {
    this.ops().push(`q ${colorOps(options.fill ?? 0.9, false)} ${num(x)} ${num(this.height - y - h)} ${num(w)} ${num(h)} re f Q`);
  }

  toBytes(): Uint8Array<ArrayBuffer> {
    const objects: (string | { dict: string; stream: Buffer })[] = [];
    const add = (o: string | { dict: string; stream: Buffer }) => {
      objects.push(o);
      return objects.length;
    };
    const catalog = add("");
    const pagesRef = add("");
    const fontRegular = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    const fontBold = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    const kids: number[] = [];
    for (const page of this.pages) {
      const stream = deflateSync(Buffer.from(page.join("\n"), "latin1"));
      const contents = add({ dict: `<< /Length ${stream.length} /Filter /FlateDecode >>`, stream });
      kids.push(
        add(
          `<< /Type /Page /Parent ${pagesRef} 0 R /MediaBox [0 0 ${num(this.width)} ${num(this.height)}] ` +
            `/Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> /Contents ${contents} 0 R >>`,
        ),
      );
    }
    objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesRef} 0 R >>`;
    objects[pagesRef - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
    const infoParts = [`/Producer (POS)`, `/CreationDate (${pdfDate(this.info.createdAt)})`];
    if (this.info.title) infoParts.push(`/Title ${infoString(this.info.title)}`);
    if (this.info.author) infoParts.push(`/Author ${infoString(this.info.author)}`);
    const info = add(`<< ${infoParts.join(" ")} >>`);

    const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
    let offset = chunks[0].length;
    const offsets: number[] = [];
    objects.forEach((o, i) => {
      offsets.push(offset);
      const parts =
        typeof o === "string"
          ? [Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`, "latin1")]
          : [Buffer.from(`${i + 1} 0 obj\n${o.dict}\nstream\n`, "latin1"), o.stream, Buffer.from("\nendstream\nendobj\n", "latin1")];
      for (const part of parts) {
        chunks.push(part);
        offset += part.length;
      }
    });
    const xref = [`xref\n0 ${objects.length + 1}\n`, "0000000000 65535 f \n", ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
    chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${offset}\n%%EOF\n`, "latin1"));
    const all = Buffer.concat(chunks);
    const bytes = new Uint8Array(new ArrayBuffer(all.length));
    bytes.set(all);
    return bytes;
  }
}
