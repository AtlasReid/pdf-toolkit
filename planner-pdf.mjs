import { PDFLib } from './libraries.mjs';
import { copyrightText } from './copyright.mjs?v=1ea76d48';

const { PDFDocument, StandardFonts, grayscale } = PDFLib;
const DAY = 86_400_000;
const WIDTH = 297 * 72 / 25.4;
const HEIGHT = 210 * 72 / 25.4;
const MARGIN = 34;
const RIGHT = WIDTH - MARGIN;
const TOP = HEIGHT - 83;
const BOTTOM = 36;
const INK = grayscale(0.14);
const MUTED = grayscale(0.36);
const RULE = grayscale(0.72);
const LIGHT = grayscale(0.86);
const INACTIVE = grayscale(0.57);
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// All calendar arithmetic uses whole UTC days. Browser time zones and daylight
// saving changes cannot add or remove a day from the selected range.
function calendarDate(iso, label) {
  if (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso) && !iso.startsWith('0000')) {
    const date = new Date(iso + 'T00:00:00Z');
    if (Number.isFinite(+date) && date.toISOString().slice(0, 10) === iso) return +date;
  }
  throw new Error('Choose a valid ' + label + ' date.');
}

function weekdayIndex(day) { return (new Date(day).getUTCDay() + 6) % 7; }
function firstOfMonth(day) { return day - (new Date(day).getUTCDate() - 1) * DAY; }
function nextMonth(day) {
  const date = new Date(day);
  return date.setUTCMonth(date.getUTCMonth() + 1, 1);
}

function periodTitle(day, monthly) {
  const first = new Date(day);
  if (monthly) return months[first.getUTCMonth()] + ' ' + first.getUTCFullYear();
  const last = new Date(day + 6 * DAY);
  const monthChanged = first.getUTCMonth() !== last.getUTCMonth();
  const yearChanged = first.getUTCFullYear() !== last.getUTCFullYear();
  let left = String(first.getUTCDate());
  if (monthChanged) left += ' ' + months[first.getUTCMonth()];
  if (yearChanged) left += ' ' + first.getUTCFullYear();
  return left + (monthChanged ? ' – ' : '–') + last.getUTCDate() + ' ' + months[last.getUTCMonth()] + ' ' + last.getUTCFullYear();
}

function periodRange({ view, start, end, monthsPerPage }) {
  const from = calendarDate(start, 'start');
  const to = calendarDate(end, 'end');
  if (from > to) throw new Error('Choose an end date on or after the start date.');
  if (view !== 'month' && view !== 'week') throw new Error('Choose a monthly or weekly planner.');
  const monthly = view === 'month';
  const compact = monthly && Number(monthsPerPage) === 4;
  const perSheet = compact ? 4 : 1;
  const sheets = [];
  let sheet;
  let day = monthly ? firstOfMonth(from) : from - weekdayIndex(from) * DAY;
  while (day <= to) {
    if (!sheet || sheet.length === perSheet) {
      if (sheets.length >= 520) throw new Error('Choose a shorter date range to keep each PDF within 520 pages.');
      sheet = [];
      sheets.push(sheet);
    }
    sheet.push(day);
    day = monthly ? nextMonth(day) : day + 7 * DAY;
  }
  return { from, to, monthly, compact, sheets };
}

export function plannerPeriods(options) {
  const { monthly, sheets } = periodRange(options);
  return sheets.map(sheet => {
    if (sheet.length === 1) return periodTitle(sheet[0], monthly);
    const first = new Date(sheet[0]);
    const last = new Date(sheet[sheet.length - 1]);
    const left = first.getUTCFullYear() === last.getUTCFullYear()
      ? months[first.getUTCMonth()] : periodTitle(sheet[0], true);
    return left + ' – ' + periodTitle(+last, true);
  });
}

function groupEntries(entries, range) {
  const events = new Map();
  for (const entry of entries) {
    const text = String(entry.text ?? '').trim();
    if (!text) continue;
    const day = calendarDate(entry.date, 'planner entry');
    if (day < range.from || day > range.to) {
      throw new Error('The entry on ' + entry.date + ' is outside the selected range. Change the dates or remove that entry.');
    }
    if (!events.has(day)) events.set(day, []);
    events.get(day).push(text);
  }
  return events;
}

// Keep ordinary notes as searchable PDF text. For other scripts the device's
// font shaper paints complete lines, preserving joined letters and accents.
function noteTypesetter(pdf, font) {
  const supported = new Set(font.getCharacterSet());
  const standard = str => Array.from(str).every(ch => supported.has(ch.codePointAt(0)));
  const em = 72;
  let canvas;
  let context;
  function prepareCanvas() {
    if (!canvas) {
      canvas = globalThis.document?.createElement('canvas');
      context = canvas?.getContext('2d');
      if (!context) throw new Error('This browser could not draw the characters in your planner entry.');
    }
    context.font = em + 'px Arial, sans-serif';
  }
  return {
    width(str, size) {
      if (standard(str)) return font.widthOfTextAtSize(str, size);
      prepareCanvas();
      return context.measureText(str).width * size / em;
    },
    async draw(page, text, x, y, size) {
      if (!text) return;
      if (standard(text)) {
        page.drawText(text, { x, y, font, size, color: INK });
        return;
      }
      prepareCanvas();
      const m = context.measureText(text);
      const left = Math.ceil(Math.max(0, m.actualBoundingBoxLeft)) + 2;
      const ascent = Math.ceil(m.actualBoundingBoxAscent) + 2;
      const descent = Math.ceil(m.actualBoundingBoxDescent) + 2;
      canvas.width = left + Math.ceil(Math.max(m.width, m.actualBoundingBoxRight)) + 2;
      canvas.height = Math.max(1, ascent + descent);
      prepareCanvas();
      context.fillStyle = '#242424';
      context.fillText(text, left, ascent);
      // Keep shading within multicolour glyphs when printing in monochrome.
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      const rgba = pixels.data;
      for (let i = 0; i < rgba.length; i += 4) {
        const grey = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
        rgba[i] = rgba[i + 1] = rgba[i + 2] = grey;
      }
      context.putImageData(pixels, 0, 0);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('The browser could not draw a planner entry. Try again.');
      const image = await pdf.embedPng(await blob.arrayBuffer());
      const scale = size / em;
      page.drawImage(image, { x: x - left * scale, y: y - descent * scale, width: canvas.width * scale, height: canvas.height * scale });
    },
  };
}

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
function wrapped(text, fits) {
  const lines = [];
  for (const paragraph of text.split(/\r\n?|\n/)) {
    let line = '';
    for (const word of paragraph.trim().split(/\s+/)) {
      const joined = line ? line + ' ' + word : word;
      if (fits(joined)) { line = joined; continue; }
      if (line) lines.push(line);
      line = word;
      if (fits(word)) continue;
      // Long identifiers and languages without spaces must also fit the box.
      line = '';
      const clusters = segmenter ? segmenter.segment(word) : word;
      for (const part of clusters) {
        const ch = part.segment ?? part;
        if (line && !fits(line + ch)) { lines.push(line); line = ''; }
        line += ch;
      }
    }
    lines.push(line);
  }
  return lines;
}

const noteStyles = {
  week: { sizes: [11, 10, 9], advice: 'Shorten the text.' },
  month: { sizes: [9.5, 8.5], advice: 'Shorten the text or switch to weekly view.' },
  compact: { sizes: [8, 7], advice: 'Shorten the text or choose one month per page.' },
};

async function drawNotes(page, type, events, day, box, layout) {
  const entries = events.get(day);
  if (!entries) return;
  const text = entries.join('\n');
  for (const size of noteStyles[layout].sizes) {
    const advance = size * 1.32;
    const fits = str => type.width(str, size) <= box.width;
    const lines = wrapped(text, fits);
    if ((lines.length - 1) * advance + size * 1.25 > box.height || !lines.every(fits)) continue;
    for (const [i, line] of lines.entries()) {
      await type.draw(page, line, box.x, box.top - size - i * advance, size);
    }
    return;
  }
  const iso = new Date(day).toISOString().slice(0, 10);
  throw new Error('The entries on ' + iso + ' do not fit this page. ' + noteStyles[layout].advice);
}

function rule(page, x1, y1, x2, y2, color = RULE, thickness = 0.5) {
  page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, color, thickness });
}

function header(page, title, label, fonts) {
  page.drawText(title, { x: MARGIN, y: HEIGHT - 54, size: 29, font: fonts.title, color: INK });
  page.drawText(label, { x: RIGHT - fonts.bold.widthOfTextAtSize(label, 9), y: HEIGHT - 49, size: 9, font: fonts.bold, color: MUTED });
  rule(page, MARGIN, HEIGHT - 68, RIGHT, HEIGHT - 68, MUTED, 0.85);
}

function monthBounds(compact, slot) {
  if (!compact) return { left: MARGIN, right: RIGHT, gridTop: TOP - 21, bottom: BOTTOM };
  const gap = 17;
  const top = HEIGHT - MARGIN;
  const width = (RIGHT - MARGIN - gap) / 2;
  const height = (top - BOTTOM - gap) / 2;
  const left = MARGIN + slot % 2 * (width + gap);
  const panelTop = top - Math.floor(slot / 2) * (height + gap);
  return { left, right: left + width, gridTop: panelTop - 32, bottom: panelTop - height };
}

async function monthGrid(page, first, range, fonts, events, type, slot) {
  const { compact } = range;
  const { left, right, gridTop, bottom } = monthBounds(compact, slot);
  if (compact) {
    page.drawText(periodTitle(first, true), { x: left, y: gridTop + 20, size: 16, font: fonts.title, color: INK });
  }
  const gridStart = first - weekdayIndex(first) * DAY;
  const next = nextMonth(first);
  const rows = Math.ceil((next - gridStart) / (7 * DAY));
  const width = (right - left) / 7;
  const height = (gridTop - bottom) / rows;
  const pad = compact ? 3.5 : 7;
  const noteOffset = compact ? 13 : 21;
  for (const [i, weekday] of weekdays.entries()) {
    page.drawText(compact ? weekday.slice(0, 3) : weekday, {
      x: left + i * width + pad, y: gridTop + (compact ? 5 : 13), size: compact ? 8 : 10, font: fonts.bold, color: MUTED,
    });
  }
  for (let r = 0; r <= rows; r++) rule(page, left, gridTop - r * height, right, gridTop - r * height);
  for (let c = 0; c <= 7; c++) rule(page, left + c * width, gridTop, left + c * width, bottom);
  for (let i = 0; i < rows * 7; i++) {
    const day = gridStart + i * DAY;
    if (day < first || day >= next) continue;
    const x = left + i % 7 * width + pad;
    const top = gridTop - Math.floor(i / 7) * height;
    const active = day >= range.from && day <= range.to;
    page.drawText(String(new Date(day).getUTCDate()), {
      x, y: top - (compact ? 10 : 16), font: active ? fonts.bold : fonts.regular, size: compact ? 8.5 : 11, color: active ? INK : INACTIVE,
    });
    await drawNotes(page, type, events, day, {
      x, top: top - noteOffset, width: width - 2 * pad, height: height - noteOffset - (compact ? 2 : 5),
    }, compact ? 'compact' : 'month');
  }
}

async function weekRows(page, first, range, fonts, events, type) {
  const width = RIGHT - MARGIN;
  const height = (TOP - BOTTOM) / 7;
  const divider = MARGIN + 128;
  rule(page, divider, TOP, divider, BOTTOM, LIGHT);
  for (let i = 0; i < 7; i++) {
    const day = first + i * DAY;
    const date = new Date(day);
    const top = TOP - i * height;
    const active = day >= range.from && day <= range.to;
    rule(page, MARGIN, top - height, RIGHT, top - height);
    page.drawText(weekdays[i], { x: MARGIN + 5, y: top - 21, size: 14, font: fonts.bold, color: active ? INK : INACTIVE });
    page.drawText(date.getUTCDate() + ' ' + months[date.getUTCMonth()], { x: MARGIN + 5, y: top - 37, size: 10.5, font: fonts.regular, color: active ? MUTED : INACTIVE });
    if (!events.has(day) && active) {
      for (const fraction of [0.4, 0.72]) rule(page, divider + 12, top - height * fraction, RIGHT - 3, top - height * fraction, LIGHT, 0.35);
    }
    await drawNotes(page, type, events, day, { x: divider + 12, top: top - 6, width: width - 146, height: height - 13 }, 'week');
  }
}

export async function createPlanner(options, pageIndex) {
  const range = periodRange(options);
  const events = groupEntries(options.entries ?? [], range);
  const { sheets, monthly, compact } = range;
  if (pageIndex !== undefined && (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= sheets.length)) {
    throw new Error('Choose a page within the selected date range.');
  }
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setTitle(monthly ? 'Monthly agenda planner' : 'Weekly agenda planner');
  const fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
    title: await pdf.embedFont(StandardFonts.TimesRoman),
  };
  const type = noteTypesetter(pdf, fonts.regular);
  const footer = copyrightText();
  for (const sheet of pageIndex === undefined ? sheets : [sheets[pageIndex]]) {
    const page = pdf.addPage([WIDTH, HEIGHT]);
    if (!compact) header(page, periodTitle(sheet[0], monthly), monthly ? 'MONTHLY PLANNER' : 'WEEKLY PLANNER', fonts);
    if (monthly) {
      for (const [slot, start] of sheet.entries()) await monthGrid(page, start, range, fonts, events, type, slot);
    } else {
      await weekRows(page, sheet[0], range, fonts, events, type);
    }
    if (options.footer !== false) {
      const x = WIDTH - 10 * 72 / 25.4 - fonts.regular.widthOfTextAtSize(footer, 8);
      page.drawText(footer, { x, y: 9 * 72 / 25.4, font: fonts.regular, size: 8, color: MUTED });
    }
  }
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}
