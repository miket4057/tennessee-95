const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup(fetch){
  class Element {
    constructor(){
      this.children = [];
      this.style = {};
      this.textContent = '';
      this.hidden = false;
    }
    append(...children){ this.children.push(...children); }
    appendChild(child){ this.children.push(child); }
    setAttribute(){}
  }
  const elements = new Map();
  const document = {
    getElementById(id){
      if (!elements.has(id)) {
        const element = new Element();
        if (id === 'metrics-content') element.hidden = true;
        elements.set(id, element);
      }
      return elements.get(id);
    },
    createElement(){ return new Element(); },
    addEventListener(){},
  };
  const context = vm.createContext({ document, fetch, URLSearchParams, console: { error(){} } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../assets/js/metrics.js'), 'utf8'), context);
  return { context, elements, document };
}

test('metrics count known values, report exclusions, and include tied counties', () => {
  const { context, document } = setup();
  const plates = [];
  for (const [county, count] of [['A', 5], ['B', 4], ['C', 3], ['D', 2], ['E', 1], ['F', 1]]) {
    for (let i = 0; i < count; i++) plates.push({ countyName: county, type: 'Passenger', year: 1951 });
  }
  plates.push({ countyName: 'N/A', type: null, year: null });
  context.renderMetrics(plates);
  assert.equal(document.getElementById('metric-total').textContent, '17');
  assert.equal(document.getElementById('metric-counties').textContent, '6');
  assert.equal(document.getElementById('metric-types').textContent, '1');
  assert.equal(document.getElementById('metric-years').textContent, '1');
  assert.equal(document.getElementById('county-most').children.length, 6);
  assert.equal(document.getElementById('county-least').children.length, 5);
  assert.deepEqual(document.getElementById('county-all').children.map(entry => entry.children[0].textContent), ['A', 'B', 'C', 'D', 'E', 'F']);
  assert.match(document.getElementById('county-excluded').textContent, /^1 record without/);
  assert.match(document.getElementById('type-excluded').textContent, /^1 record without/);
  assert.match(document.getElementById('year-excluded').textContent, /^1 record without/);
  assert.equal(document.getElementById('type-list').children[0].children[0].children[1].textContent, '16 · 94.1%');
});

test('small percentages do not display as zero and empty archives remain safe', () => {
  const first = setup();
  const plates = Array.from({ length: 2001 }, (_, i) => ({
    countyName: 'A', type: i === 0 ? 'Special' : 'Passenger', year: 1951,
  }));
  first.context.renderMetrics(plates);
  const rare = first.document.getElementById('type-list').children[1];
  assert.equal(rare.children[0].children[1].textContent, '1 · <0.1%');
  const empty = setup();
  empty.context.renderMetrics([]);
  assert.equal(empty.document.getElementById('metric-total').textContent, '0');
  assert.equal(empty.document.getElementById('metric-years').textContent, '0');
  assert.equal(empty.document.getElementById('type-more').hidden, true);
});

test('failed requests show an error instead of empty metrics', async () => {
  const { context, document } = setup(async () => ({ ok: false, status: 500 }));
  await context.initMetrics();
  assert.match(document.getElementById('metrics-status').textContent, /Could not load the archive tally/);
  assert.equal(document.getElementById('metrics-content').hidden, true);
});

test('links target exact archive filters and metrics update with new data', async () => {
  const plates = [{ countyName: 'Van Buren', countyNumber: '80', type: 'Farm Truck', year: 1951 }];
  const load = async () => {
    const app = setup(async (url, options) => {
      assert.equal(url, 'data/plates.json');
      assert.equal(options.cache, 'no-cache');
      return { ok: true, json: async () => plates };
    });
    await app.context.initMetrics();
    return app.document;
  };
  const first = await load();
  assert.equal(first.getElementById('county-most').children[0].children[0].children[0].textContent, 'Van Buren (80)');
  assert.equal(first.getElementById('county-most').children[0].children[0].children[0].href, 'archives.html?county=Van+Buren&v=tally-1');
  assert.equal(first.getElementById('county-all').children[0].children[0].href, 'archives.html?county=Van+Buren&v=tally-1');
  assert.equal(first.getElementById('type-list').children[0].children[0].children[0].href, 'archives.html?type=Farm+Truck&v=tally-1');
  assert.equal(first.getElementById('year-list').children[0].children[0].href, 'archives.html?year=1951&v=tally-1');
  plates.push({ countyName: 'Van Buren', type: 'Farm Truck', year: 1951 });
  const second = await load();
  assert.equal(second.getElementById('metric-total').textContent, '2');
  assert.equal(second.getElementById('county-most').children[0].children[0].children[1].textContent, '2');
});

test('county labels use the most frequent valid prefix and show ties', () => {
  const { context, document } = setup();
  context.renderMetrics([
    { countyName: 'Washington', countyNumber: '6' },
    { countyName: 'Washington', countyNumber: '06' },
    { countyName: 'Washington', countyNumber: '7' },
    { countyName: 'Washington', countyNumber: '241' },
    { countyName: 'Tie', countyNumber: '9' },
    { countyName: 'Tie', countyNumber: '8' },
    { countyName: 'Lincoln', countyNumber: null },
  ]);
  const labels = document.getElementById('county-all').children.map(entry => entry.children[0]);
  assert.deepEqual(labels.map(label => label.textContent), ['Washington (6)', 'Tie (8 / 9)', 'Lincoln']);
  assert.equal(labels[0].href, 'archives.html?county=Washington&v=tally-1');
});
