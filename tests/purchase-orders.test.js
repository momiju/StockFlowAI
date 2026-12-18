const test = require('node:test');
const assert = require('node:assert/strict');
const workflow = require('../workflows/inventory_automation.json');
const node = name => workflow.nodes.find(n => n.name === name);
const prepare = 'Prepare Purchase Orders';
const read = 'Get Existing Purchase Orders';
const filter = 'Filter New Purchase Orders';
const save = 'Save Purchase Orders';
const inventory = 'Get row(s) in sheet';

function run(name, rows, candidates = []) {
  const execute = new Function('$input', '$', node(name).parameters.jsCode);
  return execute({ all: () => rows.map(json => ({ json })) }, source => {
    assert.equal(source, prepare);
    return { all: () => candidates };
  });
}

const row = {
  reference_date: '2030-01-15', store_id: 'DEMO', product_id: 'A',
  product_name: '샘플', category: '식품', supplier: '가상 공급사',
  current_stock: 0, available_stock: 0, avg_daily_sales: 1,
  target_stock: 5, reorder_point: 2, risk_level: 'OUT_OF_STOCK',
  needs_order: true, recommended_order_qty: 5
};
const candidates = run(prepare, [row, { ...row, product_id: 'B' }]);

test('inventory output yields only positive stockout and low-stock requests', () => {
  const items = [0, 1, 3, -1].map(stock => ({
    ...row, product_id: String(stock), current_stock: stock, available_stock: Math.max(0, stock)
  }));
  const analyzed = run('Analyze Inventory', [...items, { ...row, avg_daily_sales: 0 }]);
  const requests = run(prepare, analyzed.map(item => item.json));
  assert.deepEqual(requests.map(({ json }) => [json.risk_level, json.recommended_order_qty]),
    [['OUT_OF_STOCK', 5], ['LOW_STOCK', 4]]);
});

test('zero, negative, invalid and unflagged recommendations are excluded', () => {
  const rows = [0, -1, '0', 'bad'].map(qty => ({ ...row, recommended_order_qty: qty }));
  assert.deepEqual(run(prepare, [...rows, { ...row, needs_order: false }]), []);
});

test('trimmed date, store and product form a stable request ID', () => {
  const [item] = run(prepare, [{ ...row, store_id: ' DEMO ', product_id: ' A ' }]);
  assert.equal(item.json.request_id, '2030-01-15_DEMO_A');
  assert.equal(item.json.request_id, candidates[0].json.request_id);
  assert.equal(item.json.review_status, 'PENDING');
  for (const key of ['approved_order_qty', 'reviewer', 'reviewed_at', 'memo']) {
    assert.equal(item.json[key], '');
  }
  assert.equal(item.json.created_at, item.json.updated_at);
});

test('missing request key components stop the batch', () => {
  for (const key of ['store_id', 'product_id', 'reference_date']) {
    for (const value of [null, '  ', undefined]) {
      assert.throws(() => run(prepare, [{ ...row, [key]: value }]), /필수 정보/);
    }
  }
});

test('duplicate candidate IDs stop the batch', () => {
  assert.throws(() => run(prepare, [row, { ...row, product_id: ' A ' }]), /중복 발주/);
});

test('empty sheet and no rows pass all candidates', () => {
  for (const rows of [[], [{}]]) assert.deepEqual(run(filter, rows, candidates), candidates);
});

test('sequential replay produces no writes', () => {
  const first = run(filter, [{}], candidates);
  assert.deepEqual(run(filter, first.map(item => item.json), candidates), []);
});

test('approved row stays intact and only the new request is appended', () => {
  const approved = Object.freeze({
    ...candidates[0].json, review_status: 'APPROVED', approved_order_qty: 3,
    reviewer: 'DEMO', reviewed_at: '2030-01-16', memo: '검토 완료'
  });
  assert.deepEqual(run(filter, [approved], candidates), [candidates[1]]);
  assert.equal(node(save).parameters.operation, 'append');
  assert.ok(!node(filter).alwaysOutputData);
});

test('malformed Sheets output cannot trigger an append', () => {
  for (const bad of [null, [], { error: 'timeout', request_id: 'A' }, { status: 500 },
    { request_id: ' ' }, { request_id: {} }, { request_id: 1 }]) {
    assert.throws(() => run(filter, [bad], candidates), /조회 결과/);
  }
  assert.throws(() => run(filter, [{}, { request_id: 'A' }], candidates), /조회 결과/);
});

test('duplicate existing rows fail even after trimming', () => {
  assert.throws(() => run(filter, [{ request_id: 'A' }, { request_id: ' A ' }], candidates), /중복 요청/);
});

test('purchase branch reads once and appends to the same sanitized tab', () => {
  const targets = name => workflow.connections[name].main[0].map(edge => edge.node);
  assert.deepEqual(targets('Analyze Inventory').sort(), [prepare, 'Summarize Inventory']);
  assert.deepEqual(targets(prepare), [read]);
  assert.deepEqual(targets(read), [filter]);
  assert.deepEqual(targets(filter), [save]);
  assert.equal(node(read).executeOnce, true);
  assert.equal(node(read).alwaysOutputData, true);
  assert.equal(node(read).onError ?? 'stopWorkflow', 'stopWorkflow');
  for (const name of [read, save]) {
    assert.deepEqual(node(name).parameters.documentId, node(inventory).parameters.documentId);
    assert.equal(node(name).parameters.sheetName.value, 'YOUR_PURCHASE_ORDERS_SHEET_ID');
  }
  const { columns, options } = node(save).parameters;
  assert.equal(columns.mappingMode, 'autoMapInputData');
  assert.equal(options.handlingExtraData, 'error');
  assert.deepEqual(columns.schema.map(field => field.id), Object.keys(candidates[0].json));
});

test('manual and daily 09:00 Seoul triggers feed the inventory sheet', () => {
  const schedule = node('Schedule Trigger');
  assert.equal(workflow.settings.timezone, 'Asia/Seoul');
  assert.equal(workflow.active, false);
  assert.deepEqual(schedule.parameters.rule.interval, [
    { field: 'days', daysInterval: 1, triggerAtHour: 9, triggerAtMinute: 0 }
  ]);
  for (const trigger of [schedule, workflow.nodes.find(n => n.type.endsWith('.manualTrigger'))]) {
    assert.deepEqual(workflow.connections[trigger.name].main[0].map(e => e.node), [inventory]);
  }
});
