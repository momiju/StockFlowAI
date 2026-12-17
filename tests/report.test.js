const test = require('node:test');
const assert = require('node:assert/strict');
const workflow = require('../workflows/inventory_automation.json');
const expected = require('./fixtures/report.json');

const params = name =>
  workflow.nodes.find(node => node.name === name).parameters;

// Run the exported Code nodes with synthetic n8n items only.
function run(name, rows, lookup) {
  const items = rows.map(json => ({ json }));
  const execute = new Function('$input', '$', '$execution', params(name).jsCode);
  return execute({ all: () => items, first: () => items[0] }, lookup, { id: 'test' })
    .map(item => item.json);
}

const rows = [-1, 0, 0, 2, 3, 2].map((stock, i) => ({
  store_id: 'TEST', reference_date: '2026-04-24', product_id: 'SKU-' + i,
  product_name: '상품 <' + i + '>', supplier: 'A&B', current_stock: stock,
  available_stock: Math.max(stock, 0), avg_daily_sales: i === 1 ? 0 : 1,
  reorder_point: 2, target_stock: i === 5 ? 2 : 5
}));
const [summary] = run('Summarize Inventory', run('Analyze Inventory', rows));
const lookup = name => {
  assert.equal(name, 'Summarize Inventory');
  return { first: () => ({ json: summary }) };
};
const valid = {
  executive_summary: '품절 대응이 우선입니다.',
  risk_insights: ['전산 재고가 부정확할 수 있습니다.'],
  recommended_actions: ['입고 일정을 확인하세요.']
};
const response = value => ({ text: JSON.stringify(value) });
function render(input) {
  const formatted = run('Format Slack Message', [input], lookup);
  return run('Build HTML Report', formatted)[0];
}

// Pin both calculation nodes so changes require an explicit policy review.
test('inventory and summary source stay at the reviewed baseline', () => {
  const { createHash } = require('node:crypto');
  const baseline = {
    'Analyze Inventory': '00c9e5a9bcabb38aae1e1785bc4c507035549cbabd41992f16c39afa9ff7e8d6',
    'Summarize Inventory': '25466ce99cec1d54032bafbd5c28c93f3ac89a57b91c8fa6050de6c92180ac57',
  };
  for (const [name, digest] of Object.entries(baseline)) {
    assert.equal(createHash('sha256').update(params(name).jsCode).digest('hex'), digest);
  }
});

test('workflow export keeps local connections unconfigured', () => {
  assert.equal(workflow.active, false);
  assert.deepEqual(workflow.pinData, {});
  assert.ok(!workflow.meta?.instanceId);
  for (const node of workflow.nodes) {
    assert.ok(!node.credentials && !node.webhookId);
  }
  const sheet = params('Get row(s) in sheet');
  assert.equal(sheet.documentId.value, 'YOUR_SPREADSHEET_ID');
  assert.equal(sheet.sheetName.value, 'YOUR_SHEET_ID');
  assert.equal(sheet.filtersUI.values[0].lookupValue, 'YOUR_STORE_ID');
  assert.equal(params('Send a message').channelId.value, 'YOUR_SLACK_CHANNEL_ID');
  assert.doesNotMatch(JSON.stringify(workflow), /cachedResult(Name|Url)/);
});

test('inventory rules, totals and HTML tables match fixed expectations', () => {
  const analyzed = run('Analyze Inventory', rows);
  assert.deepEqual(analyzed.map(p => [p.risk_level, p.recommended_order_qty, p.needs_order]), [
    ['ANOMALY', 0, false],
    ['NO_DEMAND', 0, false],
    ['OUT_OF_STOCK', 5, true],
    ['LOW_STOCK', 3, true],
    ['NORMAL', 0, false],
    ['LOW_STOCK', 0, false]
  ]);
  assert.deepEqual(summary.priority_products.map(p => p.product_id), ['SKU-2', 'SKU-3']);
  const result = render(response(valid));
  assert.deepEqual([result.anomaly_count, result.no_demand_count, result.out_of_stock_count,
    result.low_stock_count, result.normal_count, result.order_product_count,
    result.total_order_quantity], [1, 1, 1, 2, 1, 2, 8]);
  const tables = html => html.match(/<table>[\s\S]*?<\/table>/g);
  assert.deepEqual(tables(result.html), expected.tables);
  assert.equal(result.html.split('SKU-2').length, 2);
  assert.match(result.html, /상품 &lt;2&gt;/);
});

test('valid analysis appears in separate sections', () => {
  const result = render(response(valid));
  assert.equal(result.ai_analysis_failed, false);
  assert.match(result.html, /AI 종합 분석[\s\S]*품절 대응[\s\S]*전산 재고[\s\S]*담당자 조치 사항[\s\S]*입고 일정/);
  assert.doesNotMatch(params('Generate Inventory Report').text, /priority_products/);
});

for (const [name, input] of Object.entries({
  malformed: { text: '{INVALID' },
  missing: response({ ...valid, risk_insights: undefined }),
  empty: response({ ...valid, recommended_actions: [] }),
  type: response({ ...valid, executive_summary: 42 }),
  markdown: response({ ...valid, risk_insights: ['**경고**'] }),
  html: response({ ...valid, executive_summary: '<script>INVALID</script>' }),
  failure: { error: 'INVALID' },
  noOutput: {}
})) {
  test('basic report on ' + name, () => {
    const result = render(input);
    assert.equal(result.ai_analysis_failed, true);
    assert.match(result.html, /AI 분석 실패/);
    assert.match(result.html, /기본 안내/);
    assert.match(result.html, /SKU-2/);
    assert.doesNotMatch(result.html, /INVALID|\*\*경고|품절 대응/);
  });
}

test('escape special characters in all AI fields', () => {
  const text = `재고 < 3 & 수요 > 2 "확인" '검토'`;
  const { html } = render(response({
    executive_summary: text, risk_insights: [text], recommended_actions: [text]
  }));
  assert.equal(html.split('재고 &lt; 3 &amp; 수요 &gt; 2 &quot;확인&quot; &#39;검토&#39;').length, 4);
});

test('Slack expressions resolve expected blocks and text with empty PDF JSON', () => {
  const formatted = render(response(valid));
  const getNode = name => {
    assert.equal(name, 'Format Slack Message');
    return { first: () => ({ json: formatted }) };
  };
  const evaluate = key => new Function('$', '$json',
    'return ' + params('Send a message')[key].slice(3, -2))(getNode, {});
  assert.deepEqual(JSON.parse(evaluate('blocksUi')), expected.slack_blocks);
  assert.equal(evaluate('text'), expected.notification_text);
});
