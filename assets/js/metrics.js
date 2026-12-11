/* Archive metrics count records, not estimates of surviving plates. */

function metricValue(value){
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return !trimmed || /^(n\/a|unknown)$/i.test(trimmed) ? '' : trimmed;
}

function metricCounts(plates, getValue){
  const counts = new Map();
  let excluded = 0;
  plates.forEach(plate => {
    const value = getValue(plate);
    if (value === '' || value === null) {
      excluded++;
      return;
    }
    counts.set(value, (counts.get(value) || 0) + 1);
  });
  return { counts, excluded };
}

function countOrder(a, b){
  return b[1] - a[1] || String(a[0]).localeCompare(String(b[0]));
}

function metricNumber(value){
  return value.toLocaleString('en-US');
}

function metricLink(name, filter, label = name){
  const link = document.createElement('a');
  link.className = 'metrics-link';
  link.href = `archives.html?${new URLSearchParams({ [filter]: name, v: 'tally-1' })}`;
  link.textContent = label;
  return link;
}

function metricBars(container, entries, max, total, showPercent, filter, labels = new Map()){
  if (!entries.length) {
    const item = document.createElement('li');
    item.className = 'metrics-no-data';
    item.textContent = 'No known values in the archive yet.';
    container.appendChild(item);
    return;
  }
  entries.forEach(([name, count]) => {
    const item = document.createElement('li');
    const row = document.createElement('div');
    const label = metricLink(name, filter, labels.get(name) || name);
    const value = document.createElement('strong');
    const track = document.createElement('div');
    const bar = document.createElement('span');
    row.className = 'metrics-bar-label';
    const percent = count / total * 100;
    value.textContent = showPercent
      ? `${metricNumber(count)} · ${percent < 0.1 ? '<0.1' : percent.toFixed(1)}%`
      : metricNumber(count);
    track.className = 'metrics-bar-track';
    track.setAttribute('aria-hidden', 'true');
    bar.style.width = `${count / max * 100}%`;
    track.appendChild(bar);
    row.append(label, value);
    item.append(row, track);
    container.appendChild(item);
  });
}

function metricExcluded(id, count, field){
  document.getElementById(id).textContent = `${metricNumber(count)} record${count === 1 ? '' : 's'} without a known ${field} excluded from this breakdown.`;
}

function renderMetrics(plates){
  const county = metricCounts(plates, p => metricValue(p.countyName));
  const countyPrefixes = new Map();
  plates.forEach(plate => {
    const name = metricValue(plate.countyName);
    const raw = String(plate.countyNumber ?? '').trim();
    if (!name || !/^\d+$/.test(raw)) return;
    const number = Number(raw);
    if (!Number.isInteger(number) || number < 1 || number > 95) return;
    if (!countyPrefixes.has(name)) countyPrefixes.set(name, new Map());
    const counts = countyPrefixes.get(name);
    counts.set(number, (counts.get(number) || 0) + 1);
  });
  const countyLabels = new Map();
  countyPrefixes.forEach((counts, name) => {
    const most = Math.max(...counts.values());
    const numbers = [...counts].filter(([, count]) => count === most).map(([number]) => number).sort((a, b) => a - b);
    countyLabels.set(name, `${name} (${numbers.join(' / ')})`);
  });
  const type = metricCounts(plates, p => metricValue(p.type));
  const year = metricCounts(plates, p => {
    const value = p.year;
    if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
    const number = Number(value);
    return Number.isInteger(number) && number > 0 ? number : null;
  });
  const counties = [...county.counts].sort(countOrder);
  const types = [...type.counts].sort(countOrder);
  const years = [...year.counts].sort((a, b) => a[0] - b[0]);
  const least = [...counties].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
  const includeTies = entries => {
    if (entries.length <= 5) return entries;
    return entries.filter(entry => entry[1] >= entries[4][1]);
  };
  const mostCounties = includeTies(counties);
  const leastCounties = least.length <= 5 ? least : least.filter(entry => entry[1] <= least[4][1]);

  document.getElementById('metric-total').textContent = metricNumber(plates.length);
  document.getElementById('metric-counties').textContent = metricNumber(counties.length);
  document.getElementById('metric-types').textContent = metricNumber(types.length);
  document.getElementById('metric-years').textContent = metricNumber(years.length);
  const countyMax = counties.length ? counties[0][1] : 0;
  metricBars(document.getElementById('county-most'), mostCounties, countyMax, plates.length, false, 'county', countyLabels);
  metricBars(document.getElementById('county-least'), leastCounties, countyMax, plates.length, false, 'county', countyLabels);
  const directory = document.getElementById('county-all');
  counties.forEach(([name, count]) => {
    const entry = document.createElement('div');
    const label = metricLink(name, 'county', countyLabels.get(name) || name);
    const value = document.createElement('strong');
    value.textContent = metricNumber(count);
    entry.append(label, value);
    directory.appendChild(entry);
  });
  if (!counties.length) directory.textContent = 'No named counties in the archive yet.';
  metricExcluded('county-excluded', county.excluded, 'county');

  const typeMax = types.length ? types[0][1] : 0;
  metricBars(document.getElementById('type-list'), types.slice(0, 6), typeMax, plates.length, true, 'type');
  if (types.length > 6) {
    metricBars(document.getElementById('type-rest'), types.slice(6), typeMax, plates.length, true, 'type');
  } else {
    document.getElementById('type-more').hidden = true;
  }
  metricExcluded('type-excluded', type.excluded, 'type');

  const yearList = document.getElementById('year-list');
  const yearMax = Math.max(0, ...year.counts.values());
  if (!years.length) {
    const item = document.createElement('li');
    item.className = 'metrics-no-data';
    item.textContent = 'No known years in the archive yet.';
    yearList.appendChild(item);
  }
  years.forEach(([value, count]) => {
    const item = document.createElement('li');
    const label = metricLink(value, 'year');
    const number = document.createElement('strong');
    const track = document.createElement('div');
    const bar = document.createElement('span');
    number.textContent = metricNumber(count);
    track.className = 'metrics-year-track';
    track.setAttribute('aria-hidden', 'true');
    bar.style.width = `${count / yearMax * 100}%`;
    track.appendChild(bar);
    item.append(label, number, track);
    yearList.appendChild(item);
  });
  metricExcluded('year-excluded', year.excluded, 'year');
}

async function initMetrics(){
  const status = document.getElementById('metrics-status');
  try {
    const response = await fetch('data/plates.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const plates = await response.json();
    if (!Array.isArray(plates) || plates.some(plate => !plate || typeof plate !== 'object' || Array.isArray(plate))) {
      throw new Error('Invalid plate data');
    }
    renderMetrics(plates);
    document.getElementById('metrics-content').hidden = false;
    status.textContent = plates.length ? '' : 'The archive is empty. The tally will appear as plates are added.';
    status.hidden = Boolean(plates.length);
  } catch (error) {
    console.error('Could not load archive metrics:', error);
    status.textContent = 'Could not load the archive tally. Please refresh the page and try again.';
  }
}

document.addEventListener('DOMContentLoaded', initMetrics);
