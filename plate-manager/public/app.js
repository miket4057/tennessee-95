/* Tenn95 Plate Manager — front end (Tabulator datasheet + drag/drop + form) */

const TN_COUNTIES = ['Anderson','Bedford','Benton','Bledsoe','Blount','Bradley','Campbell','Cannon','Carroll','Carter','Cheatham','Chester','Claiborne','Clay','Cocke','Coffee','Crockett','Cumberland','Davidson','Decatur','Dekalb','Dickson','Dyer','Fayette','Fentress','Franklin','Gibson','Giles','Grainger','Greene','Grundy','Hamblen','Hamilton','Hancock','Hardeman','Hardin','Hawkins','Haywood','Henderson','Henry','Hickman','Houston','Humphreys','Jackson','Jefferson','Johnson','Knox','Lake','Lauderdale','Lawrence','Lewis','Lincoln','Loudon','Macon','Madison','Marion','Marshall','Maury','McNairy','Mcminn','Meigs','Monroe','Montgomery','Moore','Morgan','Obion','Overton','Perry','Pickett','Polk','Putnam','Rhea','Roane','Robertson','Rutherford','Scott','Sequatchie','Sevier','Shelby','Smith','Stewart','Sullivan','Sumner','Tipton','Trousdale','Unicoi','Union','Van Buren','Warren','Washington','Wayne','Weakley','White','Williamson','Wilson','N/A'];

const $ = id => document.getElementById(id);
let table;
let dirty = false;
let publishing = false;

// ---------- small helpers ----------

function toast(msg, isErr = false, ms = 3500) {
  const el = $('toast');
  el.textContent = msg;
  el.className = isErr ? 'err' : '';
  el.hidden = false;
  clearTimeout(toast.t);
  if (ms) toast.t = setTimeout(() => { el.hidden = true; }, ms);
}

async function api(url, opts) {
  const res = await fetch(url, opts);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

function newId() {
  return 'pm' + Math.random().toString(36).slice(2, 11) + Date.now().toString(36).slice(-4);
}

function setDirty(v) {
  dirty = v;
  $('btn-save').disabled = !v;
  document.title = (v ? '• ' : '') + 'Tenn95 Plate Manager';
  refreshPublish();
}

function updateCount() {
  if (!table) return;
  const total = table.getDataCount();
  const shown = table.getDataCount('active');
  $('count').textContent = shown === total ? `${total} plates` : `${shown} of ${total} plates`;
}

function distinct(field) {
  const set = new Set();
  table.getData().forEach(r => { if (r[field]) set.add(r[field]); });
  return [...set].sort((a, b) => String(a).localeCompare(String(b)));
}

function fillDatalists() {
  const opts = list => list.map(v => `<option value="${String(v).replace(/"/g, '&quot;')}">`).join('');
  $('dl-county').innerHTML = opts(TN_COUNTIES);
  $('dl-colors').innerHTML = opts(distinct('colors'));
  $('dl-font').innerHTML = opts(distinct('fontColor'));
  $('dl-type').innerHTML = opts(distinct('type'));
}

// Most common county prefix used for that county in that year (falls back to any year).
function guessPrefix(county, year) {
  if (!county || county === 'N/A') return null;
  const exact = {}, any = {};
  for (const r of table.getData()) {
    if (r.countyName !== county || !r.countyNumber) continue;
    any[r.countyNumber] = (any[r.countyNumber] || 0) + 1;
    if (year && Number(r.year) === Number(year)) exact[r.countyNumber] = (exact[r.countyNumber] || 0) + 1;
  }
  const top = m => Object.entries(m).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  return top(exact) || top(any);
}

// ---------- photos ----------

async function uploadPhoto(file) {
  const res = await fetch('/api/photos', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${file.name}: ${body.error || res.status}`);
  return body.photoUrl;
}

function blankPlate(photoUrl) {
  return {
    id: newId(), year: null, countyNumber: null, countyName: null, colors: null, fontColor: null,
    type: null, serial: null, lowSerialNumber: false, photoUrl, dateAdded: new Date().toISOString(),
  };
}

async function addPlatesFromFiles(files) {
  let done = 0, failed = 0;
  for (const file of files) {
    toast(`Uploading photo ${done + failed + 1} of ${files.length}…`, false, 0);
    try {
      const photoUrl = await uploadPhoto(file);
      await table.addRow(blankPlate(photoUrl), true);
      done++;
    } catch (e) {
      failed++;
      console.error(e);
      toast(e.message, true, 15000);
    }
  }
  if (done) {
    setDirty(true);
    table.scrollToRow(table.getRows()[0], 'top', false);
    if (!failed) toast(`Added ${done} plate${done > 1 ? 's' : ''}. Fill in the details, then Save.`);
  }
}

async function replacePhoto(rowId, file) {
  try {
    toast('Uploading photo…', false, 0);
    const photoUrl = await uploadPhoto(file);
    await table.getRow(rowId).update({ photoUrl });
    setDirty(true);
    toast('Photo replaced. Remember to Save.');
  } catch (e) {
    toast(e.message, true, 6000);
  }
}

const isImage = f => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif|tiff?)$/i.test(f.name);

// ---------- grid ----------

function listEditor(field) {
  return {
    editor: 'list',
    editorParams: { valuesLookup: () => distinct(field), autocomplete: true, freetext: true, allowEmpty: true, listOnEmpty: true, clearable: true },
  };
}

function buildTable(data) {
  table = new Tabulator('#grid', {
    data,
    index: 'id',
    height: '100%',
    layout: 'fitColumns',
    history: true,
    headerSortClickElement: 'icon',
    initialSort: [{ column: 'dateAdded', dir: 'desc' }],
    selectableRange: 1,
    selectableRangeColumns: true,
    selectableRangeRows: true,
    clipboard: true,
    clipboardCopyRowRange: 'range',
    clipboardPasteParser: 'range',
    clipboardPasteAction: 'range',
    editTriggerEvent: 'dblclick',
    rowFormatter: row => { row.getElement().dataset.id = row.getData().id; },
    columns: [
      {
        title: 'Photo', field: 'photoUrl', width: 96, hozAlign: 'center', headerSort: false, cssClass: 'photo-cell',
        formatter: c => c.getValue()
          ? `<img class="thumb" loading="lazy" src="/${c.getValue()}" alt="">`
          : '<span class="nophoto">no photo</span>',
        cellClick: (e, c) => openLightbox(c.getRow().getData()),
      },
      { title: 'Year', field: 'year', width: 90, sorter: 'number', editor: 'number', editorParams: { min: 1900, max: 2100 }, headerFilter: 'input' },
      { title: 'County', field: 'countyName', width: 150, ...listEditor('countyName'), editorParams: { values: TN_COUNTIES, autocomplete: true, freetext: true, allowEmpty: true, listOnEmpty: true, clearable: true }, headerFilter: 'input' },
      { title: 'Prefix', field: 'countyNumber', width: 90, editor: 'input', headerFilter: 'input' },
      { title: 'Plate color', field: 'colors', width: 130, ...listEditor('colors'), headerFilter: 'input' },
      { title: 'Font color', field: 'fontColor', width: 130, ...listEditor('fontColor'), headerFilter: 'input' },
      { title: 'Type', field: 'type', minWidth: 160, ...listEditor('type'), headerFilter: 'input' },
      { title: 'Serial', field: 'serial', minWidth: 140, editor: 'input', headerFilter: 'input' },
      { title: 'Low serial', field: 'lowSerialNumber', width: 100, hozAlign: 'center', formatter: 'tickCross', editor: 'tickCross', editorParams: { tristate: false }, headerSort: false },
      {
        title: 'Added', field: 'dateAdded', width: 110, sorter: 'string',
        formatter: c => (c.getValue() || '').slice(0, 10),
      },
      {
        title: '', width: 50, hozAlign: 'center', headerSort: false, formatter: () => '<span class="del" title="Delete plate">✕</span>',
        cellClick: (e, c) => {
          const d = c.getRow().getData();
          if (confirm(`Delete this plate?\n${d.year || '?'} ${d.countyName || '?'} ${d.serial || ''}\n\n(⌘Z undoes it until you Save.)`)) {
            c.getRow().delete();
          }
        },
      },
    ],
  });

  table.on('dataChanged', () => { setDirty(true); updateCount(); });
  table.on('dataFiltered', updateCount);
  table.on('tableBuilt', updateCount);
  table.on('cellEdited', cell => {
    const f = cell.getField();
    if (f === 'countyName' || f === 'year') {
      const row = cell.getRow();
      const d = row.getData();
      if (!d.countyNumber) {
        const guess = guessPrefix(d.countyName, d.year);
        if (guess) row.update({ countyNumber: guess });
      }
    }
  });
}

// ---------- search ----------

$('search').addEventListener('input', e => {
  const q = e.target.value.trim().toLowerCase();
  if (!q) return table.removeFilter(searchFilter);
  searchFilter.q = q;
  table.removeFilter(searchFilter);
  table.addFilter(searchFilter);
});
function searchFilter(d) {
  return [d.year, d.countyName, d.countyNumber, d.colors, d.fontColor, d.type, d.serial]
    .some(v => v != null && String(v).toLowerCase().includes(searchFilter.q));
}

// ---------- save / publish ----------

async function save() {
  if (!dirty) return true;
  try {
    const res = await api('/api/plates', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(table.getData()),
    });
    setDirty(false);
    toast(`Saved ${res.count} plates.`);
    fillDatalists();
    return true;
  } catch (e) {
    toast(e.message, true, 8000);
    return false;
  }
}

async function refreshPublish() {
  const btn = $('btn-publish');
  try {
    const s = await api('/api/git/status');
    const pending = s.changed + s.unpushed;
    btn.textContent = pending || dirty ? `Publish (${pending || '…'})` : 'Publish';
    btn.disabled = publishing || (!pending && !dirty);
  } catch (_) {
    btn.textContent = 'Publish';
    btn.disabled = true;
  }
}

async function publish() {
  if (!(await save())) return;
  publishing = true;
  $('btn-publish').disabled = true;
  toast('Publishing to GitHub…', false, 0);
  try {
    await api('/api/git/publish', { method: 'POST' });
    toast('Published! The live site updates in a minute or two.', false, 6000);
  } catch (e) {
    toast(e.message, true, 12000);
  }
  publishing = false;
  refreshPublish();
}

$('btn-save').onclick = save;
$('btn-publish').onclick = publish;
document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); save(); }
});
window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
setInterval(refreshPublish, 30000);

// ---------- lightbox ----------

let lightboxRowId = null;
function openLightbox(d) {
  if (!d.photoUrl) {
    lightboxRowId = d.id;
    $('p-file').click();
    return;
  }
  lightboxRowId = d.id;
  $('lightbox').src = '/' + d.photoUrl;
  $('dlg-photo').showModal();
}
$('p-close').onclick = () => $('dlg-photo').close();
$('p-replace').onclick = () => $('p-file').click();
$('p-file').onchange = async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f && lightboxRowId) { $('dlg-photo').close(); await replacePhoto(lightboxRowId, f); }
};

// ---------- global drag & drop ----------

let dragDepth = 0;
const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
const formOpen = () => $('dlg-form').open;

function clearRowHighlight() {
  document.querySelectorAll('.row-drop-target').forEach(el => el.classList.remove('row-drop-target'));
}

document.addEventListener('dragenter', e => {
  if (!hasFiles(e) || formOpen()) return;
  dragDepth++;
  $('dropzone').hidden = false;
});
document.addEventListener('dragleave', e => {
  if (!hasFiles(e) || formOpen()) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) $('dropzone').hidden = true;
});
document.addEventListener('dragover', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  if (formOpen()) return;
  clearRowHighlight();
  e.target.closest?.('.tabulator-row')?.classList.add('row-drop-target');
});
document.addEventListener('drop', async e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  if (formOpen()) return;
  dragDepth = 0;
  $('dropzone').hidden = true;
  const rowEl = e.target.closest?.('.tabulator-row');
  clearRowHighlight();
  const files = [...e.dataTransfer.files].filter(isImage);
  if (!files.length) return toast('No image files in that drop.', true);
  if (rowEl && files.length === 1) await replacePhoto(rowEl.dataset.id, files[0]);
  else await addPlatesFromFiles(files);
});

// ---------- add-plate form ----------

let formFile = null;
const F = { year: $('f-year'), county: $('f-county'), prefix: $('f-prefix'), colors: $('f-colors'),
  font: $('f-font'), type: $('f-type'), serial: $('f-serial'), low: $('f-low') };

function setFormFile(file) {
  formFile = file || null;
  const img = $('f-preview');
  if (formFile) {
    img.onerror = () => { img.hidden = true; $('f-prompt').hidden = false; $('f-prompt').textContent = `Selected: ${formFile.name} (no preview, it will be converted on add)`; };
    img.src = URL.createObjectURL(formFile);
    img.hidden = false;
    $('f-prompt').hidden = true;
  } else {
    img.hidden = true;
    $('f-prompt').hidden = false;
    $('f-prompt').textContent = 'Drop a photo here or click to choose';
  }
}

function resetForm(keep) {
  setFormFile(null);
  $('f-error').hidden = true;
  F.serial.value = '';
  F.low.checked = false;
  if (!keep) {
    F.year.value = ''; F.county.value = ''; F.prefix.value = '';
    F.colors.value = ''; F.font.value = ''; F.type.value = '';
  }
}

function maybeFillPrefix() {
  if (!F.prefix.value) {
    const g = guessPrefix(F.county.value.trim(), F.year.value);
    if (g) F.prefix.value = g;
  }
}
F.county.addEventListener('change', maybeFillPrefix);
F.year.addEventListener('change', maybeFillPrefix);

$('btn-add').onclick = () => { fillDatalists(); resetForm(false); $('dlg-form').showModal(); };
$('f-cancel').onclick = () => $('dlg-form').close();
$('f-drop').onclick = () => $('f-file').click();
$('f-drop').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('f-file').click(); } };
$('f-file').onchange = e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) setFormFile(f);
};
$('f-drop').addEventListener('dragover', e => { e.preventDefault(); $('f-drop').classList.add('over'); });
$('f-drop').addEventListener('dragleave', () => $('f-drop').classList.remove('over'));
$('f-drop').addEventListener('drop', e => {
  e.preventDefault();
  $('f-drop').classList.remove('over');
  const f = [...e.dataTransfer.files].find(isImage);
  if (f) setFormFile(f);
});

async function submitForm(keepGoing) {
  const err = $('f-error');
  err.hidden = true;
  if (!formFile) { err.textContent = 'Please add a photo.'; err.hidden = false; return; }
  if (!F.year.value || !F.county.value.trim()) { err.textContent = 'Year and county are required.'; err.hidden = false; return; }
  const buttons = document.querySelectorAll('#dlg-form .actions button');
  buttons.forEach(b => { b.disabled = true; });
  try {
    const photoUrl = await uploadPhoto(formFile);
    await table.addRow({
      ...blankPlate(photoUrl),
      year: Number(F.year.value),
      countyName: F.county.value.trim(),
      countyNumber: F.prefix.value.trim() || null,
      colors: F.colors.value.trim() || null,
      fontColor: F.font.value.trim() || null,
      type: F.type.value.trim() || null,
      serial: F.serial.value.trim() || null,
      lowSerialNumber: F.low.checked,
    }, true);
    setDirty(true);
    toast('Plate added. Remember to Save.');
    if (keepGoing) {
      F.prefix.value = '';
      resetForm(true);
      fillDatalists();
      maybeFillPrefix();
    } else {
      $('dlg-form').close();
    }
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
  }
  buttons.forEach(b => { b.disabled = false; });
}
$('f-add').onclick = () => submitForm(false);
$('f-next').onclick = () => submitForm(true);

// ---------- checks ----------

function jumpTo(id) {
  $('dlg-checks').close();
  $('search').value = '';
  table.removeFilter(searchFilter);
  table.clearHeaderFilter();
  setTimeout(() => {
    table.scrollToRow(id, 'center', false).then(() => {
      const el = table.getRow(id).getElement();
      el.classList.add('row-drop-target');
      setTimeout(() => el.classList.remove('row-drop-target'), 2500);
    }).catch(() => {});
  }, 50);
}

function runChecks() {
  const rows = table.getData();
  const label = r => `${r.year || '????'} · ${r.countyName || '?'} · ${r.serial || '(no serial)'}`;
  const groups = {};
  rows.forEach(r => {
    if (!r.serial || !r.year) return;
    (groups[`${r.year}|${r.countyName}|${r.serial}`] ||= []).push(r);
  });
  const dups = Object.values(groups).filter(g => g.length > 1);
  const sections = [
    ['Possible duplicates (same year, county, serial)', dups.flat()],
    ['Missing photo', rows.filter(r => !r.photoUrl)],
    ['Missing year', rows.filter(r => !r.year)],
    ['Missing county', rows.filter(r => !r.countyName)],
    ['Missing type', rows.filter(r => !r.type)],
  ];
  $('checks-body').innerHTML = sections.map(([title, list]) => `
    <h3>${title} — ${list.length ? list.length : '<span class="ok">none ✓</span>'}</h3>
    ${list.slice(0, 40).map(r => `<a data-id="${r.id}">${label(r)}</a>`).join('')}
    ${list.length > 40 ? `<div>…and ${list.length - 40} more</div>` : ''}`).join('');
  $('checks-body').querySelectorAll('a').forEach(a => { a.onclick = () => jumpTo(a.dataset.id); });
  $('dlg-checks').showModal();
}
$('btn-checks').onclick = runChecks;
$('c-close').onclick = () => $('dlg-checks').close();

// ---------- boot ----------

(async function init() {
  try {
    const data = await api('/api/plates');
    buildTable(data);
    table.on('tableBuilt', () => { fillDatalists(); setDirty(false); });
  } catch (e) {
    toast(e.message, true, 0);
  }
})();
