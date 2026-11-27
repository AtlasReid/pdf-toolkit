import { PDFLib } from './libraries.mjs';
import { copyrightText } from './copyright.mjs?v=1ea76d48';

const mm = 72 / 25.4;
const paper = [210 * mm, 297 * mm];
const margin = 10 * mm;

// Keep PDF operands compact while retaining sub-micron coordinate precision.
const pt = value => String(Number(value.toFixed(4)));

function patternCommands(width, height, { style, spacing, mono, color, footer }) {
  const step = spacing * mm;
  const bottom = (footer ? 18 : 10) * mm;
  const columns = Math.floor((width - 2 * margin) / step);
  const rows = Math.floor((height - margin - bottom) / step);
  const x0 = (width - columns * step) / 2;
  const y0 = bottom + (height - margin - bottom - rows * step) / 2;
  const x1 = x0 + columns * step;
  const y1 = y0 + rows * step;

  const ink = mono
    ? (style === 'dot' ? '0.53 G' : '0.65 G')
    : color.slice(1).match(/../g).map(pair => pt(parseInt(pair, 16) / 255)).join(' ') + ' RG';
  const commands = ['q', ink];
  const line = (x, y, endX, endY) => commands.push(
    pt(x) + ' ' + pt(y) + ' m ' + pt(endX) + ' ' + pt(endY) + ' l S'
  );

  if (style === 'dot') {
    // A very short dash with round caps makes a circular mark at each interval.
    // One stroked path per row keeps even dense multi-page print runs compact.
    commands.push('0.85 w', '1 J', '[0.01 ' + pt(step - 0.01) + '] 0 d');
    for (let row = 0; row <= rows; row++) {
      const y = y0 + row * step;
      line(x0, y, x1 + 0.02, y);
    }
  } else {
    commands.push('0.38 w');
    const left = style === 'line' ? margin : x0;
    const right = style === 'line' ? width - margin : x1;
    for (let row = 0; row <= rows; row++) {
      const y = y0 + row * step;
      line(left, y, right, y);
    }
    if (style === 'grid') {
      for (let column = 0; column <= columns; column++) {
        const x = x0 + column * step;
        line(x, y0, x, y1);
      }
    }
  }
  commands.push('Q');
  return commands.join('\n');
}

export async function createSketch(options = {}, pageIndex) {
  const {
    style = 'grid', spacing = 5, mono = true, color = '#8ca38e',
    orientation = 'portrait', pages = 1, footer = true,
  } = options;
  if (!['grid', 'dot', 'line'].includes(style)) throw new Error('Choose a sketch paper style.');
  if (!Number.isFinite(spacing) || spacing < 2 || spacing > 20 || !Number.isInteger(spacing * 2)) {
    throw new Error('Choose a spacing from 2 to 20 mm in half-millimetre steps.');
  }
  if (!mono && !/^#[0-9a-f]{6}$/i.test(color)) throw new Error('Choose a valid pattern colour.');
  if (!['portrait', 'landscape'].includes(orientation)) throw new Error('Choose a page orientation.');
  if (!Number.isInteger(pages) || pages < 1 || pages > 100) throw new Error('Choose from 1 to 100 pages.');
  if (pageIndex !== undefined && (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= pages)) {
    throw new Error('Choose a page in this sketch pad.');
  }

  const pdf = await PDFLib.PDFDocument.create({ updateMetadata: false });
  const [width, height] = orientation === 'portrait' ? paper : [paper[1], paper[0]];
  const commands = patternCommands(width, height, { style, spacing, mono, color, footer });
  const pattern = pdf.context.register(pdf.context.flateStream(commands));
  const footerText = copyrightText();
  const font = footer ? await pdf.embedFont(PDFLib.StandardFonts.Helvetica) : null;
  const count = pageIndex === undefined ? pages : 1;
  for (let i = 0; i < count; i++) {
    const page = pdf.addPage([width, height]);
    page.node.addContentStream(pattern);
    if (footer) {
      page.drawText(footerText, {
        x: width - margin - font.widthOfTextAtSize(footerText, 8), y: 9 * mm,
        font, size: 8, color: PDFLib.grayscale(0.4),
      });
    }
  }
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}
