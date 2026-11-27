import { PDFLib } from './libraries.mjs';

const {
  PDFDocument, PDFName, PDFRef, PDFDict, PDFArray, PDFStream, PDFNull,
  PDFPage, PDFObjectCopier, StandardFonts, degrees, rgb,
} = PDFLib;

async function readPdf(file) {
  let pdf;
  try {
    pdf = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
    if (pdf.getPageCount()) return pdf;
  } catch (error) {
    if (/encrypt|password/i.test(error.message)) {
      throw new Error(`“${file.name}” is password-protected. Choose an unlocked copy.`);
    }
    throw new Error(`“${file.name}” could not be read as a PDF. Check that it opens in a PDF reader.`);
  }
  throw new Error(`“${file.name}” has no pages.`);
}

async function output(pdf, name) {
  const bytes = await pdf.save({ updateFieldAppearances: false, addDefaultPage: false });
  return { name, blob: new Blob([bytes], { type: 'application/pdf' }) };
}

function pageSelection(value, count) {
  const selected = new Set();
  for (const item of String(value ?? '').split(',')) {
    const match = item.trim().match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!match) throw new Error('Enter page numbers or ranges, such as 1–3, 5.');
    const first = Number(match[1]);
    const last = Number(match[2] ?? match[1]);
    if (first < 1 || last < first || last > count) {
      throw new Error(`Choose pages from 1 to ${count}, with each range in ascending order.`);
    }
    for (let page = first; page <= last; page++) selected.add(page - 1);
  }
  return [...selected];
}

async function preparePageCopy(pdf) {
  const formDict = pdf.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  if (formDict?.has(PDFName.of('XFA'))) {
    throw new Error('This PDF uses a dynamic XFA form. Save a printable PDF copy in the original application first.');
  }
  if (formDict) {
    try {
      // Preserve existing appearances, including those that use embedded fonts.
      const form = pdf.getForm();
      form.updateFieldAppearances();
      form.flatten({ updateFieldAppearances: false });
    } catch {
      throw new Error('The saved form appearance could not be copied. Flatten the PDF first, then try again.');
    }
  }
  await pdf.flush();
  const pages = pdf.getPages();
  // An annotation can refer back to a page, including one outside an extraction.
  // Make only the requested pages available to the copier for each output.
  for (const page of pages) pdf.context.assign(page.ref, PDFNull);
  return function copyInto(target, indices) {
    const copier = PDFObjectCopier.for(pdf.context, target.context);
    for (const index of indices) {
      const page = pages[index];
      pdf.context.assign(page.ref, page.node);
    }
    try {
      for (const index of indices) {
        const ref = copier.copy(pages[index].ref);
        target.addPage(PDFPage.of(target.context.lookup(ref), ref, target));
      }
    } finally {
      for (const index of indices) pdf.context.assign(pages[index].ref, PDFNull);
    }
  };
}

async function merge(files, report) {
  const merged = await PDFDocument.create({ updateMetadata: false });
  for (const [index, file] of files.entries()) {
    report(`Merging file ${index + 1} of ${files.length}…`);
    const pdf = await readPdf(file);
    const indices = pdf.getPageIndices();
    const copyInto = await preparePageCopy(pdf);
    copyInto(merged, indices);
  }
  return [await output(merged, 'merged.pdf')];
}

async function split(pdf, stem, options, report) {
  const count = pdf.getPageCount();
  const each = options.splitMode !== 'range';
  const selected = each ? pdf.getPageIndices() : pageSelection(options.pages, count);
  const copyInto = await preparePageCopy(pdf);
  if (!each) {
    const extracted = await PDFDocument.create({ updateMetadata: false });
    copyInto(extracted, selected);
    return [await output(extracted, `${stem}-extracted.pdf`)];
  }
  const results = [];
  for (const index of selected) {
    report(`Splitting page ${index + 1} of ${count}…`);
    const part = await PDFDocument.create({ updateMetadata: false });
    copyInto(part, [index]);
    const number = String(index + 1).padStart(String(count).length, '0');
    results.push(await output(part, `${stem}-page-${number}.pdf`));
  }
  return results;
}

function removeMetadata(pdf) {
  const { context } = pdf;
  delete context.trailerInfo.Info;
  delete context.trailerInfo.ID;
  const pending = [context.trailerInfo.Root];
  const seen = new Set();
  const metadata = PDFName.of('Metadata');
  // Start at the catalog so previous revisions, orphan Info values and detached
  // XMP packets are omitted when pdf-lib serializes the complete object table.
  while (pending.length) {
    const obj = pending.pop();
    if (!obj || seen.has(obj)) continue;
    seen.add(obj);
    if (obj instanceof PDFRef) pending.push(context.lookup(obj));
    else if (obj instanceof PDFStream) pending.push(obj.dict);
    else if (obj instanceof PDFArray) {
      for (const child of obj.asArray()) pending.push(child);
    } else if (obj instanceof PDFDict) {
      obj.delete(metadata);
      for (const [, child] of obj.entries()) pending.push(child);
    }
  }
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!seen.has(ref)) context.delete(ref);
  }
}

function uprightPoint(box, rotation, x, y) {
  switch (rotation) {
    case 90: return [box.x + box.width - y, box.y + x];
    case 180: return [box.x + box.width - x, box.y + box.height - y];
    case 270: return [box.x + y, box.y + box.height - x];
    default: return [box.x + x, box.y + y];
  }
}

async function watermarkLabel(pdf, text) {
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const available = new Set(font.getCharacterSet());
  if (Array.from(text).every(char => available.has(char.codePointAt(0)))) {
    const height = font.heightAtSize(1);
    const ascent = font.heightAtSize(1, { descender: false });
    return {
      width: font.widthOfTextAtSize(text, 1), height, belowBaseline: height - ascent,
      draw(page, size, location) {
        page.drawText(text, { ...location, size, font, color: rgb(0.15, 0.23, 0.22) });
      },
    };
  }
  // Wider character coverage comes from the browser's locally available fonts.
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser could not draw the watermark characters.');
  ctx.font = 'bold 96px sans-serif';
  const measure = ctx.measureText(text);
  const left = Math.max(0, measure.actualBoundingBoxLeft);
  const width = Math.ceil(Math.max(measure.width, measure.actualBoundingBoxRight) + left + 8);
  const height = Math.ceil(measure.actualBoundingBoxAscent + measure.actualBoundingBoxDescent + 8);
  const scale = Math.min(1, 3000 / width, 1000 / height);
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  ctx.scale(scale, scale);
  ctx.font = 'bold 96px sans-serif';
  ctx.fillStyle = '#263B39';
  ctx.fillText(text, left + 4, measure.actualBoundingBoxAscent + 4);
  const imageBlob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!imageBlob) throw new Error('The watermark could not be drawn in this browser.');
  const image = await pdf.embedPng(await imageBlob.arrayBuffer());
  return {
    width: width / 96, height: height / 96, belowBaseline: 0,
    draw(page, size, location) {
      page.drawImage(image, { ...location, width: size * width / 96, height: size * height / 96 });
    },
  };
}

async function watermark(pdf, options, report) {
  const text = String(options.text ?? '').replace(/\s+/g, ' ').trim();
  if (!text) throw new Error('Enter the text for your watermark.');
  const label = await watermarkLabel(pdf, text);
  const bottom = options.position === 'bottom';
  const angle = (options.position ?? 'diagonal') === 'diagonal' ? 30 : 0;
  const sin = Math.sin(angle * Math.PI / 180);
  const cos = Math.cos(angle * Math.PI / 180);
  const opacity = Number(options.opacity ?? 0.3);
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
    throw new Error('Choose an opacity between 0% and 100%.');
  }
  for (const [index, page] of pdf.getPages().entries()) {
    report(`Marking page ${index + 1} of ${pdf.getPageCount()}…`);
    const box = page.getCropBox();
    const rotation = ((page.getRotation().angle % 360) + 360) % 360;
    const quarterTurn = rotation === 90 || rotation === 270;
    const width = quarterTurn ? box.height : box.width;
    const height = quarterTurn ? box.width : box.height;
    const size = Math.min(
      width * 0.82 / (label.width * cos + label.height * sin),
      height * 0.82 / (label.width * sin + label.height * cos),
      Math.min(width, height) * (bottom ? 0.046 : 0.13),
    );
    const halfWidth = label.width * size / 2;
    const midHeight = (label.height / 2 - label.belowBaseline) * size;
    const centerY = bottom ? height * 0.05 + label.height * size / 2 : height / 2;
    const [x, y] = uprightPoint(box, rotation,
      width / 2 - halfWidth * cos + midHeight * sin,
      centerY - halfWidth * sin - midHeight * cos);
    label.draw(page, size, { x, y, rotate: degrees(rotation + angle), opacity });
  }
}

export async function transformDocument(tool, files, options = {}, report = () => {}) {
  if (tool === 'merge') {
    if (files.length < 2) throw new Error('Choose at least two PDFs to merge.');
    return merge(files, report);
  }
  if (files.length !== 1) throw new Error('Choose one PDF for this tool.');
  const file = files[0];
  const stem = file.name.replace(/\.pdf$/i, '') || 'document';
  const pdf = await readPdf(file);
  switch (tool) {
    case 'split': return split(pdf, stem, options, report);
    case 'metadata':
      removeMetadata(pdf);
      return [await output(pdf, `${stem}-cleaned.pdf`)];
    case 'watermark':
      await watermark(pdf, options, report);
      return [await output(pdf, `${stem}-watermarked.pdf`)];
    default: throw new Error('Choose a PDF editing tool.');
  }
}
