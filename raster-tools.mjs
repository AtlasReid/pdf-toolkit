import { PDFLib, loadRenderer, rendererAssets } from './libraries.mjs';

const compression = {
  smaller: { dpi: 96, jpegQuality: 0.52 },
  balanced: { dpi: 144, jpegQuality: 0.72 },
  high: { dpi: 200, jpegQuality: 0.86 },
};

// Limit the bitmap allocation for large-format pages on phones and tablets.
const maxCanvasEdge = 4096;
const maxCanvasPixels = 8_000_000;

function compressedResult(blob, file, basename) {
  if (blob.size >= file.size) {
    return [{ name: file.name, blob: file, note: 'This setting could not reduce the file size. The download keeps your original PDF.' }];
  }
  return [{ name: `${basename}-compressed.pdf`, blob }];
}

async function compressLosslessly(file, basename, report) {
  const { PDFDocument, PDFDict, PDFName, PDFRawStream, EncryptedPDFError } = PDFLib;
  const bytes = await file.arrayBuffer();
  let doc;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
  } catch (error) {
    if (error instanceof EncryptedPDFError || /is encrypted/i.test(error.message)) {
      throw new Error('Unlock this PDF first, then choose the unlocked copy.');
    }
    throw new Error('This file could not be read as a PDF.');
  }
  if (!doc.getPageCount()) throw new Error('This PDF has no pages to convert.');

  const objects = doc.context.enumerateIndirectObjects();
  const byteRange = PDFName.of('ByteRange');
  const fieldValue = PDFName.of('V');
  const hasSignature = value => value instanceof PDFDict && value.has(byteRange);
  const signed = objects.some(([, obj]) => obj instanceof PDFDict &&
    (hasSignature(obj) || hasSignature(obj.lookup(fieldValue))));
  if (signed) {
    return [{ name: file.name, blob: file, note: 'The download keeps the original bytes so the PDF’s digital signature is preserved.' }];
  }

  const filter = PDFName.of('Filter');
  const flate = PDFName.of('FlateDecode');
  const type = PDFName.of('Type');
  const metadata = PDFName.of('Metadata');
  const specialKeys = ['F', 'DecodeParms', 'FFilter', 'FDecodeParms'].map(key => PDFName.of(key));
  report('Compressing document streams…');
  for (const [reference, stream] of objects) {
    if (!(stream instanceof PDFRawStream)) continue;
    const dict = stream.dict;
    // Keep existing encoded images, external streams and XMP packets intact.
    if (dict.has(filter) || dict.lookup(type) === metadata || specialKeys.some(key => dict.has(key))) continue;
    const raw = stream.getContents();
    if (raw.length < 64) continue;
    const encoded = doc.context.flateStream(raw).getContents();
    if (encoded.length + 24 >= raw.length) continue;
    const compressedDict = dict.clone(doc.context);
    compressedDict.set(filter, flate);
    doc.context.assign(reference, PDFRawStream.of(compressedDict, encoded));
  }
  report('Writing PDF…');
  const saved = await doc.save({
    useObjectStreams: true,
    addDefaultPage: false,
    updateFieldAppearances: false,
  });
  return compressedResult(new Blob([saved], { type: 'application/pdf' }), file, basename);
}

function pageViewport(page, dpi) {
  // At scale 1 PDF.js includes the crop box, rotation and /UserUnit in points.
  const { width, height } = page.getViewport({ scale: 1 });
  if (!(width > 0 && height > 0 && Number.isFinite(width * height))) {
    throw new Error('This PDF contains a page with an invalid size.');
  }
  const scale = Math.min(
    dpi / 72,
    maxCanvasEdge / Math.max(width, height),
    Math.sqrt(maxCanvasPixels / (width * height)),
  );
  return { width, height, viewport: page.getViewport({ scale }) };
}

function encodeCanvas(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob && blob.type === type) resolve(blob);
      else reject(new Error('The browser could not encode this page as an image.'));
    }, type, quality);
  });
}

async function addImagePage(output, imageBlob, width, height) {
  // Common PDF readers limit a media box to 14,400 units per axis.
  const unit = Math.max(1, Math.ceil(Math.max(width, height) / 14400));
  const page = output.addPage([width / unit, height / unit]);
  if (unit > 1) {
    page.node.set(PDFLib.PDFName.of('UserUnit'), PDFLib.PDFNumber.of(unit));
  }
  const bytes = await imageBlob.arrayBuffer();
  const image = imageBlob.type === 'image/jpeg'
    ? await output.embedJpg(bytes)
    : await output.embedPng(bytes);
  page.drawImage(image, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
  await image.embed();
}

export async function transformRaster(tool, files, options = {}, report = () => {}) {
  if (tool !== 'flatten' && tool !== 'compress') throw new Error('Choose a PDF conversion tool.');
  if (files.length !== 1) throw new Error('Choose one PDF file.');
  const [file] = files;
  const basename = file.name.replace(/\.pdf$/i, '') || 'document';
  const compress = tool === 'compress';
  if (compress && (options.quality ?? 'lossless') === 'lossless') {
    return compressLosslessly(file, basename, report);
  }
  const exportPng = !compress && options.format === 'png';
  const { dpi, jpegQuality } = compression[options.quality] || compression.balanced;
  const pdfjs = await loadRenderer();
  const task = pdfjs.getDocument({
    ...rendererAssets,
    data: new Uint8Array(await file.arrayBuffer()),
    enableXfa: true,
    isEvalSupported: false,
    stopAtErrors: true,
  });
  try {
    const input = await task.promise;
    if (!input.numPages) throw new Error('This PDF has no pages to convert.');
    if (input.isPureXfa) throw new Error('This dynamic XFA form requires an XFA-compatible PDF viewer.');
    const output = exportPng ? null : await PDFLib.PDFDocument.create({ updateMetadata: false });
    const pageImages = [];
    const digits = String(input.numPages).length;

    for (let number = 1; number <= input.numPages; number++) {
      report(`Rendering page ${number} of ${input.numPages}…`);
      const page = await input.getPage(number);
      const canvas = document.createElement('canvas');
      try {
        const { width, height, viewport } = pageViewport(page, compress ? dpi : 144);
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        await page.render({
          canvas,
          viewport,
          background: '#ffffff',
          annotationMode: pdfjs.AnnotationMode.ENABLE_STORAGE,
        }).promise;
        const blob = await encodeCanvas(canvas, compress ? 'image/jpeg' : 'image/png', jpegQuality);
        if (exportPng) {
          pageImages.push({ name: `${basename}-page-${String(number).padStart(digits, '0')}.png`, blob });
        } else {
          await addImagePage(output, blob, width, height);
        }
      } finally {
        canvas.width = canvas.height = 0;
        page.cleanup();
      }
    }

    if (exportPng) return pageImages;
    report('Writing PDF…');
    const blob = new Blob([await output.save()], { type: 'application/pdf' });
    if (compress) return compressedResult(blob, file, basename);
    return [{ name: `${basename}-flattened.pdf`, blob }];
  } catch (error) {
    if (error.name === 'PasswordException') throw new Error('Unlock this PDF first, then choose the unlocked copy.');
    if (error.name === 'InvalidPDFException') throw new Error('This file could not be read as a PDF.');
    throw error;
  } finally {
    await task.destroy();
  }
}
