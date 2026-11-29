#!/usr/bin/env node
// Builds a PDF from each user manual (Markdown).
//
//   node docs/user-guide/build-pdf.mjs                 # all three manuals
//   node docs/user-guide/build-pdf.mjs overview        # one of: overview, mobile, web
//   node docs/user-guide/build-pdf.mjs path/to/file.md # any Markdown file
//
// Needs Node 20+ and the Playwright Chromium already used by back-office
// (cd back-office && npm ci && npx playwright install chromium). No other
// dependencies: the small converter below covers the Markdown the manuals use:
// headings, paragraphs, bold, italics, code, links, lists, tables, block
// quotes, <img> figures and a "<!-- pagebreak -->" line.

import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, '../../back-office/package.json'));

const MANUALS = {
  overview: { source: join(here, 'overview/README.md'), output: join(here, 'atest-system-overview.pdf') },
  mobile: { source: join(here, 'mobile/README.md'), output: join(here, 'atest-mobile-user-manual.pdf') },
  web: { source: join(here, 'web/README.md'), output: join(here, 'atest-web-user-manual.pdf') },
};

const escapeHtml = (text) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The same anchor GitHub gives a heading, so the contents links work in both places. */
const slug = (text) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\- ]/gu, '')
    .replace(/ /g, '-');

/** Bold, italics, code and links inside one line of text. */
function inline(text) {
  const code = [];
  let out = escapeHtml(text).replace(/`([^`]+)`/g, (_, c) => `\u0000${code.push(c) - 1}\u0000`);
  out = out
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) =>
      // A link to the other manual has no target inside this PDF: keep the words.
      href.startsWith('#') || /^https?:/.test(href) ? `<a href="${href}">${label}</a>` : label,
    )
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
  return out.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${code[i]}</code>`);
}

const IMAGE = /^<img src="([^"]+)" alt="([^"]*)"(?: width="(\d+)")?>$/;
const CAPTION = /^\*(Figure \d+\..*)\*$/;

/** Height divided by width of a PNG, read from its header. */
function proportion(file) {
  const head = readFileSync(file).subarray(0, 24);
  return head.readUInt32BE(20) / head.readUInt32BE(16);
}

// A web picture taller than TALL would shrink until its text is unreadable, so it
// is printed full width in consecutive parts, each SLICE high (as a share of width).
const TALL = 0.95;
const SLICE = 0.68;

function slices(src, alt, ratio) {
  const count = Math.ceil((ratio - 0.08) / SLICE);
  return Array.from({ length: count }, (_, n) => {
    const height = Math.min(SLICE, ratio - n * SLICE);
    return (
      `<div class="slice" style="aspect-ratio:1/${height}">` +
      `<img src="${src}" alt="${alt}${n ? ` (part ${n + 1})` : ''}" style="margin-top:-${n * SLICE * 100}%"></div>`
    );
  });
}

function toHtml(markdown, folder) {
  const lines = markdown.split('\n');
  const html = [];
  let i = 0;
  const peekText = (from) => {
    let j = from;
    while (j < lines.length && lines[j].trim() === '') j += 1;
    return j;
  };
  while (i < lines.length) {
    const line = lines[i];
    const heading = /^(#{1,4}) (.*)$/.exec(line);
    const image = IMAGE.exec(line.trim());
    if (line.trim() === '') {
      i += 1;
    } else if (line.trim() === '<!-- pagebreak -->') {
      html.push('<div class="pagebreak"></div>');
      i += 1;
    } else if (heading) {
      const level = heading[1].length;
      html.push(`<h${level} id="${slug(heading[2])}">${inline(heading[2])}</h${level}>`);
      i += 1;
    } else if (image) {
      // A figure keeps its picture and the caption under it on one page.
      const [, src, alt, width] = image;
      const kind = Number(width) > 400 ? 'wide' : 'phone';
      let caption = '';
      const next = peekText(i + 1);
      const found = CAPTION.exec((lines[next] ?? '').trim());
      if (found) caption = `<figcaption>${inline(found[1])}</figcaption>`;
      const ratio = kind === 'wide' ? proportion(join(folder, src)) : 0;
      if (ratio > TALL) {
        const parts = slices(src, alt, ratio);
        parts[parts.length - 1] += caption;
        html.push(`<figure class="wide tall">${parts.join('')}</figure>`);
      } else {
        html.push(`<figure class="${kind}"><img src="${src}" alt="${alt}">${caption}</figure>`);
      }
      i = found ? next + 1 : i + 1;
    } else if (line.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++]);
      const cells = (row) => row.replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
      const [head, , ...body] = rows;
      html.push(
        `<table><thead><tr>${cells(head).map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>` +
          body.map((r) => `<tr>${cells(r).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('') +
          '</tbody></table>',
      );
    } else if (/^(\d+\.|-) /.test(line)) {
      const ordered = /^\d/.test(line);
      const items = [];
      while (i < lines.length && /^(\d+\.|-) /.test(lines[i])) items.push(lines[i++].replace(/^(\d+\.|-) /, ''));
      const tag = ordered ? 'ol' : 'ul';
      html.push(`<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join('')}</${tag}>`);
    } else if (line.startsWith('>')) {
      const quote = [];
      while (i < lines.length && lines[i].startsWith('>')) quote.push(lines[i++].replace(/^> ?/, ''));
      html.push(`<blockquote>${inline(quote.join(' ').trim())}</blockquote>`);
    } else {
      const text = [];
      while (i < lines.length && lines[i].trim() !== '' && !/^(#|\||>|<|- |\d+\. )/.test(lines[i])) text.push(lines[i++]);
      // A line no rule claims (for example one starting with "<") is plain text.
      if (!text.length) text.push(lines[i++]);
      html.push(`<p>${inline(text.join(' '))}</p>`);
    }
  }
  return layout(html);
}

/**
 * Keep each figure together with the text under it. Phone screenshots sit two
 * to a row, which keeps the manual short.
 */
function layout(parts) {
  const out = [];
  let row = [];
  const flush = () => {
    if (row.length) out.push(`<div class="row">${row.join('')}</div>`);
    row = [];
  };
  for (let i = 0; i < parts.length; i += 1) {
    if (!parts[i].startsWith('<figure')) {
      flush();
      out.push(parts[i]);
      continue;
    }
    const phone = parts[i].startsWith('<figure class="phone"');
    let card = parts[i];
    while (parts[i + 1] && /^<(p|ul|ol)/.test(parts[i + 1])) card += parts[++i];
    if (phone) {
      row.push(`<section class="card">${card}</section>`);
      if (row.length === 2) flush();
    } else {
      flush();
      out.push(`<section class="card wide">${card}</section>`);
    }
  }
  flush();
  return out.join('\n');
}

const CSS = `
  @page { size: A4; }
  * { box-sizing: border-box; }
  body { font: 10.5pt/1.5 -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #17202e; margin: 0; }
  h1 { font-size: 26pt; line-height: 1.2; color: #0b1e3f; margin: 0 0 14pt; }
  h2 { font-size: 17pt; color: #0b1e3f; border-bottom: 2px solid #1f5fd1; padding-bottom: 3pt; margin: 0 0 10pt; break-before: page; }
  h3 { font-size: 12.5pt; color: #0b1e3f; margin: 14pt 0 6pt; break-after: avoid; }
  h4 { font-size: 11pt; margin: 12pt 0 4pt; break-after: avoid; }
  p { margin: 0 0 7pt; orphans: 3; widows: 3; }
  a { color: #1f5fd1; text-decoration: none; }
  code { font: 9.5pt ui-monospace, Menlo, Consolas, monospace; background: #eef1f6; padding: 0 3px; border-radius: 3px; }
  ul, ol { margin: 0 0 8pt; padding-left: 18pt; }
  li { margin-bottom: 2pt; }
  table { width: 100%; border-collapse: collapse; margin: 4pt 0 10pt; font-size: 9.5pt; break-inside: avoid; }
  th, td { border: 1px solid #cfd6e2; padding: 4pt 6pt; text-align: left; vertical-align: top; }
  th { background: #eef1f6; }
  blockquote { margin: 6pt 0 10pt; padding: 6pt 10pt; border-left: 3px solid #1f5fd1; background: #f3f6fb; break-inside: avoid; }
  figure { margin: 8pt 0 6pt; text-align: center; break-inside: avoid; }
  figure img { border: 1px solid #cfd6e2; border-radius: 4px; max-width: 100%; }
  figure.phone img { max-height: 98mm; max-width: 100%; }
  figure.wide img { max-height: 98mm; }
  .row { display: flex; gap: 8mm; align-items: flex-start; break-inside: avoid; margin-bottom: 4pt; }
  .card { break-inside: avoid; }
  .row > .card { width: calc(50% - 4mm); font-size: 9.5pt; }
  figcaption { font-size: 9pt; color: #4a5568; font-style: italic; margin-top: 4pt; }
  figure.tall { break-inside: auto; }
  .card:has(figure.tall) { break-inside: auto; }
  .slice { overflow: hidden; width: 100%; border: 1px solid #cfd6e2; margin-bottom: 4pt; break-inside: avoid; }
  figure.tall .slice img { display: block; width: 100%; max-width: none; max-height: none; border: 0; border-radius: 0; }
  .pagebreak { break-after: page; }
`;

async function build(browser, source, output) {
  if (!existsSync(source)) throw new Error(`No such file: ${source}`);
  const markdown = readFileSync(source, 'utf8');
  const title = /^# (.*)$/m.exec(markdown)?.[1] ?? basename(source);
  const missing = [...markdown.matchAll(/<img src="([^"]+)"/g)]
    .map((m) => m[1])
    .filter((src) => !existsSync(join(dirname(source), src)));
  if (missing.length) throw new Error(`Missing images in ${source}: ${missing.join(', ')}`);

  // The page is written next to the Markdown so that relative image paths resolve.
  const temp = join(dirname(source), `.${basename(source)}.print.html`);
  writeFileSync(
    temp,
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${CSS}</style></head><body>${toHtml(markdown, dirname(source))}</body></html>`,
  );
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(temp).href, { waitUntil: 'load' });
    await page.pdf({
      path: output,
      format: 'A4',
      printBackground: true,
      outline: true,
      tagged: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: `<div style="width:100%;font:8px Helvetica,Arial,sans-serif;color:#6b7280;padding:0 16mm;display:flex;justify-content:space-between"><span>${escapeHtml(title)}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
      margin: { top: '16mm', bottom: '18mm', left: '16mm', right: '16mm' },
    });
    await page.close();
  } finally {
    rmSync(temp, { force: true });
  }
  console.log(`Wrote ${output}`);
}

const wanted = process.argv.slice(2);
const jobs = (wanted.length ? wanted : Object.keys(MANUALS)).map(
  (name) => MANUALS[name] ?? { source: resolve(name), output: resolve(name).replace(/\.md$/i, '') + '.pdf' },
);

const { chromium } = require('playwright');
const browser = await chromium.launch();
try {
  for (const job of jobs) await build(browser, job.source, job.output);
} finally {
  await browser.close();
}
