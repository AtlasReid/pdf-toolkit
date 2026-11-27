import { loadRenderer, rendererAssets } from './libraries.mjs';
import { plannerPeriods, createPlanner } from './planner-pdf.mjs?v=d6ffed68';
import { createSketch } from './sketch-pdf.mjs?v=c6ed000d';
import { copyrightText } from './copyright.mjs?v=1ea76d48';

// Drafts belong to this tab and survive switches between tools.
const drafts = new Map();

function localISO(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function newDraft(key) {
  if (key === 'sketch') return { style: 'grid', spacing: 5, color: '#849b91', mono: true, orientation: 'portrait', pages: 1, footer: true };
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const end = new Date(now.getFullYear(), now.getMonth() + 4, 0);
  return { view: 'month', monthsPerPage: 1, start: localISO(start), end: localISO(end), entries: [], footer: true };
}

function choice(name, value, label, swatch = '') {
  return `<label class="template-choice"><input type="radio" name="${name}" value="${value}">
    <span>${swatch ? '<i aria-hidden="true" class="sample sample-' + swatch + '"></i>' : ''}${label}</span></label>`;
}

const plannerControls = `
  <div class="planner-layout">
    <fieldset class="template-set"><legend>Planner view</legend><div class="template-choices">
      ${choice('view', 'month', 'Monthly')}${choice('view', 'week', 'Weekly')}
    </div></fieldset>
    <fieldset class="template-set" id="monthly-layout"><legend>Monthly layout</legend><div class="template-choices">
      ${choice('monthsPerPage', '1', '1 month per page')}${choice('monthsPerPage', '4', '4 months per page')}
    </div></fieldset>
  </div>
  <div class="template-fields">
    <label class="field">Start date<input type="date" name="start" required></label>
    <label class="field">End date<input type="date" name="end" required></label>
  </div>
  <section aria-labelledby="entries-title" class="template-entries">
    <div class="entries-heading"><h3 id="entries-title">Dated entries</h3>
      <button type="button" class="template-subtle" id="add-entry"><span aria-hidden="true">+</span> Add entry</button></div>
    <div class="entry-list"></div>
  </section>`;

const sketchControls = `
  <fieldset class="template-set"><legend>Paper style</legend><div class="template-choices sketch-styles">
    ${choice('style', 'line', 'Lined', 'line')}${choice('style', 'grid', 'Grid', 'grid')}${choice('style', 'dot', 'Dotted', 'dot')}
  </div></fieldset>
  <div class="template-fields sketch-fields">
    <label class="field">Spacing (mm)<input type="number" name="spacing" min="2" max="20" step="0.5" inputmode="decimal" required></label>
    <label class="field">Orientation<select name="orientation"><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
    <label class="field">Pages<input type="number" name="pages" min="1" max="100" step="1" inputmode="numeric" required></label>
  </div>
  <div class="ink-controls"><label class="template-check"><input name="mono" type="checkbox"> Monochrome ink</label>
    <label class="ink-colour">Ink colour<input name="color" type="color"></label></div>`;

function entryRow(entry) {
  const row = document.createElement('div');
  row.className = 'template-entry';
  row.innerHTML = `<label class="field">Date<input type="date" name="entry-date" required></label>
    <label class="field entry-text">Entry<textarea rows="2" name="entry-text" placeholder="What’s planned?" required></textarea></label>
    <button type="button" class="template-subtle remove-entry">Remove</button>`;
  row.querySelector('input').value = entry.date;
  row.querySelector('textarea').value = entry.text;
  return row;
}

export function mountTemplateEditor(container, key) {
  const planner = key === 'planner';
  const generate = planner ? createPlanner : createSketch;
  const draft = drafts.get(key) || newDraft(key);
  drafts.set(key, draft);
  container.innerHTML = `<form class="template-form" novalidate>
    <div class="template-controls">${planner ? plannerControls : sketchControls}
      <label class="template-check copyright-check"><input name="footer" type="checkbox">
        <span>Include footer <small>${copyrightText()}</small></span></label>
    </div>
    <section id="template-preview" class="template-preview" aria-labelledby="preview-title">
      <div class="preview-toolbar"><h3 id="preview-title">Preview</h3>
        <div class="preview-pagination"><button id="preview-prev" type="button" aria-label="Previous preview page">‹</button>
          <span id="page-position"></span><button id="preview-next" type="button" aria-label="Next preview page">›</button></div></div>
      <div class="preview-stage"><p class="preview-note"></p></div>
      <p class="preview-caption" aria-live="polite"></p>
    </section>
    <footer class="workspace-footer"><div class="template-summary" role="status" aria-live="polite"></div>
      <button type="submit" class="run" id="create-template">Create PDF</button>
      <a class="download" id="download-template" hidden>Download PDF</a></footer></form>`;
  const find = selector => container.querySelector(selector);
  const form = find('form');
  const controls = form.elements;
  const entries = find('.entry-list');
  const stage = find('.preview-stage');
  const previewNote = find('.preview-note');
  const caption = find('.preview-caption');
  const prev = find('#preview-prev');
  const next = find('#preview-next');
  const pagePosition = find('#page-position');
  const create = find('#create-template');
  const download = find('#download-template');
  const summary = find('.template-summary');

  for (const [name, value] of Object.entries(draft)) {
    const field = controls.namedItem(name);
    if (!field) continue;
    if (typeof value === 'boolean') field.checked = value;
    else field.value = value;
  }
  if (planner) for (const entry of draft.entries) entries.append(entryRow(entry));

  let pageIndex = 0;
  let total = 0;
  let revision = 0;
  let previewId = 0;
  let timer;
  let rendering;
  let outputUrl;
  let disposed = false;

  function refreshConstraints() {
    if (planner) {
      const layout = find('#monthly-layout');
      layout.hidden = layout.disabled = draft.view !== 'month';
      controls.end.min = draft.start;
      for (const input of entries.querySelectorAll('input')) {
        input.min = draft.start;
        input.max = draft.end;
      }
    } else {
      controls.color.disabled = draft.mono;
      controls.color.parentElement.hidden = draft.mono;
    }
  }

  function validate() {
    const invalid = form.querySelector('input:invalid, textarea:invalid, select:invalid');
    if (invalid) {
      if (invalid.name === 'end' && invalid.validity.rangeUnderflow) throw new Error('Choose an end date on or after the start date.');
      if (invalid.name === 'entry-date') throw new Error('Choose an entry date within the planner’s date range.');
      if (invalid.name === 'entry-text') throw new Error('Add text to each dated entry, or remove the empty entry.');
      if (invalid.name === 'spacing') throw new Error('Set spacing from 2 to 20 mm, in half-millimetre steps.');
      if (invalid.name === 'pages') throw new Error('Choose a whole number of pages from 1 to 100.');
      throw new Error('Choose a start and end date.');
    }
    if (planner && draft.entries.some(entry => !entry.text.trim())) throw new Error('Add text to each dated entry, or remove the empty entry.');
  }

  function updateDraft() {
    if (planner) {
      const monthsPerPage = Number(controls.monthsPerPage.value);
      if (draft.view !== controls.view.value) pageIndex = 0;
      else if (monthsPerPage !== draft.monthsPerPage) pageIndex = Math.floor(pageIndex * draft.monthsPerPage / monthsPerPage);
      draft.view = controls.view.value;
      draft.monthsPerPage = monthsPerPage;
      draft.start = controls.start.value;
      draft.end = controls.end.value;
      draft.entries = [...entries.children].map(row => ({
        date: row.querySelector('input').value,
        text: row.querySelector('textarea').value,
      }));
    } else {
      draft.style = controls.style.value;
      draft.orientation = controls.orientation.value;
      draft.spacing = controls.spacing.value === '' ? '' : Number(controls.spacing.value);
      draft.pages = controls.pages.value === '' ? '' : Number(controls.pages.value);
      draft.color = controls.color.value;
      draft.mono = controls.mono.checked;
    }
    draft.footer = controls.footer.checked;
  }

  function releaseDownload() {
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    outputUrl = null;
    download.removeAttribute('href');
    download.hidden = true;
    create.hidden = false;
    create.textContent = 'Create PDF';
  }

  function showNote(message) {
    stage.querySelector('canvas')?.remove();
    previewNote.textContent = message;
    previewNote.hidden = false;
  }

  async function renderPreview(id, options, index, label) {
    let loading;
    let task;
    const current = () => !disposed && previewId === id;
    try {
      const [blob, pdfjs] = await Promise.all([generate(options, index), loadRenderer()]);
      if (!current()) return;
      const data = await blob.arrayBuffer();
      if (!current()) return;
      loading = pdfjs.getDocument({ ...rendererAssets, data, isEvalSupported: false });
      const doc = await loading.promise;
      if (!current()) return;
      const page = await doc.getPage(1);
      if (!current()) return;
      const viewport = page.getViewport({ scale: 1 });
      const scale = Math.min(2, (Math.max(320, stage.clientWidth) * Math.min(2, window.devicePixelRatio || 1)) / viewport.width);
      const sized = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(sized.width);
      canvas.height = Math.ceil(sized.height);
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', label);
      task = page.render({ canvas, viewport: sized, background: '#fff' });
      rendering = task;
      await task.promise;
      if (!current()) return;
      stage.querySelector('canvas')?.remove();
      stage.append(canvas);
      previewNote.hidden = true;
      page.cleanup();
    } catch (error) {
      if (current()) showNote(error.message || 'The page preview could not be rendered.');
    } finally {
      if (rendering === task) rendering = undefined;
      if (loading) await loading.destroy().catch(() => {});
    }
  }

  function schedulePreview() {
    clearTimeout(timer);
    rendering?.cancel();
    const id = ++previewId;
    let periods;
    try {
      validate();
      periods = planner ? plannerPeriods(draft) : null;
      total = planner ? periods.length : draft.pages;
    } catch (error) {
      total = 0;
      prev.disabled = next.disabled = create.disabled = true;
      pagePosition.textContent = '';
      caption.textContent = '';
      summary.textContent = error.message;
      showNote('Preview unavailable');
      return;
    }
    pageIndex = Math.min(Math.max(0, pageIndex), total - 1);
    const landscape = planner || draft.orientation === 'landscape';
    stage.classList.toggle('portrait', !landscape);
    const pageLabel = planner ? periods[pageIndex] : ({line: 'Lined paper', grid: 'Grid paper', dot: 'Dotted paper'})[draft.style];
    caption.textContent = planner ? pageLabel : `${pageLabel} · ${draft.spacing} mm`;
    prev.hidden = next.hidden = !planner;
    prev.disabled = pageIndex === 0;
    next.disabled = pageIndex >= total - 1;
    pagePosition.textContent = planner ? `${pageIndex + 1} of ${total}` : 'A4 ' + draft.orientation;
    if (!outputUrl && !exporting) {
      summary.textContent = `A4 ${landscape ? 'landscape' : 'portrait'} · ${total} ${total === 1 ? 'page' : 'pages'}`;
      create.disabled = false;
    }
    showNote('Preparing preview…');
    const options = structuredClone(draft);
    const index = pageIndex;
    timer = setTimeout(() => renderPreview(id, options, index, pageLabel), 180);
  }

  let exporting = false;
  function changed() {
    revision++;
    exporting = false;
    updateDraft();
    refreshConstraints();
    releaseDownload();
    schedulePreview();
  }
  // Text controls emit input as the user types; checkboxes, dates and selects
  // also emit input when a picker or keyboard changes their value.
  form.addEventListener('input', changed);
  if (planner) {
    find('#add-entry').addEventListener('click', () => {
      const today = localISO(new Date());
      const date = today >= draft.start && today <= draft.end ? today : draft.start;
      const row = entryRow({ date, text: '' });
      entries.append(row);
      changed();
      row.querySelector('textarea').focus();
    });
    entries.addEventListener('click', event => {
      const remove = event.target.closest('.remove-entry');
      if (!remove) return;
      const row = remove.closest('.template-entry');
      const focus = row.nextElementSibling?.querySelector('textarea') || row.previousElementSibling?.querySelector('textarea') || find('#add-entry');
      row.remove();
      changed();
      focus.focus();
    });
  }
  prev.addEventListener('click', () => { pageIndex--; schedulePreview(); });
  next.addEventListener('click', () => { pageIndex++; schedulePreview(); });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (exporting || create.disabled || outputUrl) return;
    const version = revision;
    exporting = true;
    create.disabled = true;
    create.textContent = 'Creating PDF…';
    summary.textContent = 'Preparing your download…';
    try {
      const options = structuredClone(draft);
      const blob = await generate(options);
      if (disposed || version !== revision) return;
      outputUrl = URL.createObjectURL(blob);
      download.href = outputUrl;
      if (planner) {
        const layout = options.view === 'week' ? 'weekly' : (options.monthsPerPage === 4 ? 'four-month' : 'monthly');
        download.download = `${layout}-planner-${options.start}-to-${options.end}.pdf`;
      } else {
        download.download = `${options.style}-paper-${options.spacing}mm.pdf`;
      }
      create.hidden = true;
      download.hidden = false;
      summary.textContent = `Ready to download · ${total} ${total === 1 ? 'page' : 'pages'}`;
      download.focus();
    } catch (error) {
      if (disposed || version !== revision) return;
      summary.textContent = error.message || 'The PDF could not be created.';
      create.textContent = 'Create PDF';
      create.disabled = false;
    } finally {
      if (version === revision) exporting = false;
    }
  });
  refreshConstraints();
  schedulePreview();
  return () => {
    disposed = true;
    clearTimeout(timer);
    rendering?.cancel();
    releaseDownload();
    container.replaceChildren();
  };
}
