import { copyrightText } from './copyright.mjs?v=1ea76d48';

const tools = {
  merge: { title: 'Merge PDFs', description: 'Combine two or more PDFs into a single document.', action: 'Merge PDFs' },
  split: { title: 'Split PDF', description: 'Separate every page, or extract the pages you choose.', action: 'Split PDF' },
  compress: { title: 'Compress PDF', description: 'Reduce the file size of a PDF for sharing.', action: 'Compress PDF' },
  flatten: { title: 'Flatten to image', description: 'Turn each page into an image, including the visible form values.', action: 'Flatten PDF' },
  watermark: { title: 'Add watermark', description: 'Place a text watermark on every page of your PDF.', action: 'Add watermark' },
  metadata: { title: 'Remove metadata', description: 'Erase document properties and embedded XMP metadata.', action: 'Remove metadata' },
  planner: { title: 'Agenda planner', description: 'Build a dated monthly or weekly planner for A4 landscape printing.', template: true },
  sketch: { title: 'Sketch paper', description: 'Set the pattern and spacing for your next sheet of A4 sketch paper.', template: true },
};

const $ = selector => document.querySelector(selector);
const picker = $('#file-input');
const choose = $('#choose');
const run = $('#run');
const drop = $('#drop');
const fileList = $('#files');
const optionPanel = $('#options');
const notice = $('#notice');
const resultPanel = $('#result');
const states = new Map();
let active;
let unmountEditor;
let navigationRevision = 0;

function current() { return states.get(active); }

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name, extra = '') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'icon ' + extra);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#' + name);
  svg.append(use);
  return svg;
}

function bytes(size) {
  if (size < 1024) return size + ' B';
  if (size < 1048576) return Number((size / 1024).toFixed(1)) + ' KB';
  return Number((size / 1048576).toFixed(1)) + ' MB';
}

function clearResult(state) {
  if (state.output) URL.revokeObjectURL(state.output.url);
  state.output = null;
  state.message = '';
  state.error = false;
}

async function showTool(key) {
  if (!Object.hasOwn(tools, key)) key = 'merge';
  const revision = ++navigationRevision;
  if (unmountEditor) { unmountEditor(); unmountEditor = null; }
  active = key;
  document.querySelectorAll('[data-tool]').forEach(link => {
    if (link.dataset.tool === key) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  $('#tool-title').textContent = tools[key].title;
  $('#tool-description').textContent = tools[key].description;
  $('#active-icon').setAttribute('href', '#tool-' + key);
  const template = Boolean(tools[key].template);
  const editor = $('#template-editor');
  editor.hidden = !template;
  $('#file-workspace').hidden = $('#file-actions').hidden = template;
  if (template) {
    editor.textContent = 'Loading template…';
    try {
      const { mountTemplateEditor } = await import('./template-editor.mjs?v=33cc2fcf');
      if (revision === navigationRevision) unmountEditor = mountTemplateEditor(editor, key);
    } catch {
      if (revision === navigationRevision) editor.textContent = 'The template could not load. Refresh the page to try again.';
    }
    return;
  }
  if (!states.has(key)) states.set(key, {
    files: [], options: { splitMode: 'each', pages: '', format: 'pdf', quality: 'lossless', text: '', position: 'diagonal', opacity: 0.3 },
    message: '', error: false, busy: false, output: null,
  });
  picker.multiple = key === 'merge';
  picker.value = '';
  drop.classList.remove('dragover');
  renderFiles();
  renderOptions();
  renderState();
}

function ready(state) {
  return !state.busy && state.files.length >= (active === 'merge' ? 2 : 1)
    && (active !== 'watermark' || state.options.text.trim())
    && (active !== 'split' || state.options.splitMode !== 'range' || state.options.pages.trim());
}

function renderState() {
  const state = current();
  const count = state.files.length;
  const merge = active === 'merge';
  choose.disabled = picker.disabled = state.busy;
  choose.querySelector('span').textContent = count ? (merge ? 'Add PDFs' : 'Replace PDF') : (merge ? 'Choose PDFs' : 'Choose PDF');
  $('#drop-title').textContent = count ? (merge ? count + (count === 1 ? ' PDF selected' : ' PDFs selected') : 'Selected PDF') : (merge ? 'Drop your PDFs here' : 'Drop your PDF here');
  drop.classList.toggle('populated', count > 0);
  run.disabled = !ready(state);
  run.querySelector('span').textContent = state.busy ? 'Processing…' : tools[active].action;
  let hint = count ? 'Ready to process.' : 'Choose one PDF to start.';
  if (merge) hint = count >= 2 ? 'Files will merge in the order shown.' : 'Choose at least two PDFs to merge.';
  if (count && active === 'watermark' && !state.options.text.trim()) hint = 'Enter your watermark text.';
  if (count && active === 'split' && state.options.splitMode === 'range' && !state.options.pages.trim()) hint = 'Enter the pages to extract.';
  $('#hint').textContent = state.busy ? 'Working on this device…' : (state.output ? 'Your original files are kept.' : hint);
  notice.textContent = state.message;
  notice.classList.toggle('error', !!state.error);
  resultPanel.hidden = !state.output;
  resultPanel.replaceChildren();
  if (state.output) {
    const result = state.output;
    const summary = el('div');
    summary.append(el('strong', '', result.note ? 'Original available' : 'Ready to download'), el('p', '', result.name + ' · ' + bytes(result.size)));
    if (result.detail) summary.append(el('p', '', result.detail));
    if (result.note) summary.append(el('p', '', result.note));
    const download = el('a', 'download', 'Download ' + result.type);
    download.prepend(icon('save'));
    download.href = result.url;
    download.download = result.name;
    resultPanel.append(summary, download);
  }
}

function fileButton(label, glyph, disabled, handler) {
  const button = el('button', 'file-button');
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.disabled = disabled;
  button.append(icon(glyph));
  button.addEventListener('click', handler);
  return button;
}

function editFile(index, step) {
  const state = current();
  if (state.busy) return;
  clearResult(state);
  const [file] = state.files.splice(index, 1);
  if (step) state.files.splice(index + step, 0, file);
  renderFiles();
  renderOptions();
  renderState();
  const row = fileList.children[Math.min(index + step, state.files.length - 1)];
  (row?.querySelector('button:not(:disabled)') || choose).focus();
}

function renderFiles() {
  const { files, busy } = current();
  fileList.replaceChildren();
  files.forEach((file, index) => {
    const item = el('li');
    const detail = el('div', 'file-detail');
    detail.append(el('span', 'file-name', file.name), el('span', 'file-size', bytes(file.size)));
    const actions = el('div', 'file-actions');
    if (active === 'merge') actions.append(
      fileButton('Move ' + file.name + ' up', 'up', busy || !index, () => editFile(index, -1)),
      fileButton('Move ' + file.name + ' down', 'down', busy || index === files.length - 1, () => editFile(index, 1)),
    );
    actions.append(fileButton('Remove ' + file.name, 'close', busy, () => editFile(index, 0)));
    item.append(icon('file', 'file-glyph'), detail, actions);
    fileList.append(item);
  });
}

function field(id, title, choices, placeholder) {
  const state = current();
  const label = el('label', 'field', title);
  const input = el(choices ? 'select' : 'input');
  input.id = id;
  if (choices) {
    for (const [value, name] of choices) input.add(new Option(name, value));
  } else {
    input.type = 'text';
    input.placeholder = placeholder;
    input.maxLength = id === 'text' ? 250 : 3000;
  }
  input.value = state.options[id];
  input.disabled = state.busy;
  input.addEventListener(choices ? 'change' : 'input', () => {
    clearResult(state);
    state.options[id] = id === 'opacity' ? Number(input.value) : input.value;
    if (id === 'splitMode' || id === 'quality') {
      renderOptions();
      document.getElementById(id).focus();
    }
    renderState();
  });
  label.append(input);
  return label;
}

function renderOptions() {
  const { options, files } = current();
  optionPanel.replaceChildren();
  const addNote = text => optionPanel.append(el('p', 'option-note', text));
  if (active === 'split') {
    optionPanel.append(field('splitMode', 'Split by', [['each', 'Every page'], ['range', 'Page selection']]));
    if (options.splitMode === 'range') optionPanel.append(field('pages', 'Pages to extract', null, 'e.g. 1–3, 5'));
    addNote(options.splitMode === 'each' ? 'Each page becomes a separate PDF. Multiple files download together in a ZIP.' : 'Selected pages go into one PDF in the order you enter them.');
  } else if (active === 'compress') {
    optionPanel.append(field('quality', 'Compression', [['lossless', 'Keep text and links'], ['smaller', 'Smallest file · 96 dpi'], ['balanced', 'Balanced images · 144 dpi'], ['high', 'Sharper images · 200 dpi']]));
    addNote(options.quality === 'lossless' ? 'Optimises the PDF structure and keeps text selectable. Image-based settings can save more space on scans.' : 'Converts pages to JPEG images. Text, forms and links become part of the image.');
  } else if (active === 'flatten') {
    optionPanel.append(field('format', 'Output format', [['pdf', 'Image-only PDF'], ['png', 'PNG for each page']]));
    addNote('Text and interactive elements become pixels. Multiple PNGs download together in a ZIP.');
  } else if (active === 'watermark') {
    optionPanel.append(
      field('text', 'Watermark text', null, 'e.g. Draft'),
      field('position', 'Position', [['diagonal', 'Diagonal'], ['center', 'Centre'], ['bottom', 'Bottom centre']]),
      field('opacity', 'Opacity', [['0.15', '15% · Subtle'], ['0.3', '30%'], ['0.5', '50%'], ['0.75', '75%'], ['1', '100% · Solid']]),
    );
  } else if (active === 'metadata') {
    addNote('Clears fields such as author, title, creator and dates. Visible content, comments and attachments remain in the PDF.');
  }
  if (files.length && (active === 'split' || active === 'merge')) addNote('Saved form values become fixed page content. Document bookmarks are omitted.');
}

function selectFiles(list) {
  const state = current();
  if (state.busy || !list.length) return;
  const files = Array.from(list);
  const invalid = files.find(file => (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') || !file.size);
  if (invalid || (active !== 'merge' && files.length !== 1)) {
    state.error = true;
    state.message = invalid ? 'Choose a non-empty PDF file. “' + invalid.name + '” could not be added.' : 'This tool works on one PDF at a time. Choose one file.';
    renderState();
    return;
  }
  clearResult(state);
  state.files = active === 'merge' ? state.files.concat(files) : files;
  renderFiles();
  renderOptions();
  renderState();
}

async function processFiles() {
  const key = active;
  const state = current();
  if (!ready(state)) return;
  clearResult(state);
  state.busy = true;
  state.message = 'Reading PDF files…';
  renderFiles();
  renderOptions();
  renderState();
  const report = message => {
    state.message = message;
    if (active === key) notice.textContent = message;
  };
  try {
    const raster = key === 'flatten' || key === 'compress';
    const transform = raster ? (await import('./raster-tools.mjs')).transformRaster : (await import('./document-tools.mjs')).transformDocument;
    const outputs = await transform(key, state.files, state.options, report);
    let { name, blob, note } = outputs[0];
    let detail = '';
    if (outputs.length > 1) {
      report('Packing ' + outputs.length + ' files into a ZIP…');
      const { zipFiles } = await import('./libraries.mjs');
      blob = await zipFiles(outputs);
      name = state.files[0].name.replace(/\.pdf$/i, '') + (key === 'flatten' ? '-images.zip' : '-pages.zip');
      detail = outputs.length + ' files in this ZIP.';
    } else if (key === 'compress' && !note) {
      const original = state.files[0].size;
      detail = bytes(original) + ' → ' + bytes(blob.size) + ' (' + Number(((1 - blob.size / original) * 100).toFixed(1)) + '% smaller)';
    }
    state.output = { name, url: URL.createObjectURL(blob), size: blob.size, type: name.split('.').pop().toUpperCase(), detail, note };
    state.message = 'Processing complete.';
  } catch (error) {
    state.error = true;
    state.message = error.message || 'This PDF could not be processed. Try an unlocked copy.';
  } finally {
    state.busy = false;
    if (active === key) {
      renderFiles();
      renderOptions();
      renderState();
      if (state.output) resultPanel.querySelector('a').focus();
    }
  }
}

choose.addEventListener('click', () => picker.click());
picker.addEventListener('change', () => { selectFiles(picker.files); picker.value = ''; });
run.addEventListener('click', processFiles);
for (const type of ['dragenter', 'dragover']) drop.addEventListener(type, event => {
  event.preventDefault();
  if (!current().busy) drop.classList.add('dragover');
});
drop.addEventListener('dragleave', event => { if (!drop.contains(event.relatedTarget)) drop.classList.remove('dragover'); });
drop.addEventListener('drop', event => {
  event.preventDefault();
  drop.classList.remove('dragover');
  selectFiles(event.dataTransfer.files);
});
for (const type of ['dragover', 'drop']) window.addEventListener(type, event => {
  if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
});
window.addEventListener('hashchange', () => { if (location.hash !== '#workspace') showTool(location.hash.slice(1)); });
$('#about').addEventListener('click', () => $('#about-dialog').showModal());
$('#site-copyright').textContent = copyrightText();
showTool(location.hash.slice(1));
