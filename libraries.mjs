import * as PDFLib from './vendor/pdf-lib-1.17.1/pdf-lib.min.mjs';

export { PDFLib };

const rendererBase = new URL('./vendor/pdfjs-5.6.205/', import.meta.url);
export const rendererAssets = {
  standardFontDataUrl: new URL('standard_fonts/', rendererBase).href,
  cMapUrl: new URL('cmaps/', rendererBase).href,
  cMapPacked: true,
  wasmUrl: new URL('wasm/', rendererBase).href,
  iccUrl: new URL('iccs/', rendererBase).href,
};

export async function loadRenderer() {
  const pdfjs = await import('./vendor/pdfjs-5.6.205/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', rendererBase).href;
  return pdfjs;
}

export async function zipFiles(outputs) {
  const { Zip, ZipPassThrough } = await import('./vendor/fflate-0.8.3/fflate.mjs');
  const chunks = [];
  const archive = new Zip((error, data) => {
    if (error) throw error;
    chunks.push(data);
  });

  // The encoder writes classic ZIP headers with 16-bit counts and 32-bit offsets.
  if (outputs.length >= 65535) throw new Error('Export fewer than 65,535 pages at once.');
  const encoder = new TextEncoder();
  const chunkSize = 1024 * 1024;
  let archiveSize = 22;
  for (const { name, blob } of outputs) {
    const filename = name.replace(/[\\/]/g, '_');
    archiveSize += blob.size + 92 + 2 * encoder.encode(filename).length;
    if (archiveSize >= 0xFFFFFFFF) throw new Error('Export fewer pages per ZIP to stay under 4 GB.');
    const entry = new ZipPassThrough(filename);
    archive.add(entry);
    for (let start = 0; start < blob.size; start += chunkSize) {
      const buffer = await blob.slice(start, start + chunkSize).arrayBuffer();
      entry.push(new Uint8Array(buffer));
    }
    entry.push(new Uint8Array(), true);
  }
  archive.end();
  return new Blob(chunks, { type: 'application/zip' });
}
