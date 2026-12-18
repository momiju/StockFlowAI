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
  assert.equal(params('Send Inventory Alert').channelId.value, 'YOUR_SLACK_CHANNEL_ID');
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
    'return ' + params('Send Inventory Alert')[key].slice(3, -2))(getNode, {});
  assert.deepEqual(JSON.parse(evaluate('blocksUi')), expected.slack_blocks);
  assert.equal(evaluate('text'), expected.notification_text);
});

const node = name => workflow.nodes.find(n => n.name === name);
const edges = name => workflow.connections[name].main.map(branch => branch.map(edge => edge.node));
const pdf = { fileName: 'demo.pdf', data: 'ZGVtbw==', mimeType: 'application/pdf' };
const restore = (results, binary = { data: pdf }) => {
  const execute = new Function('$input', '$', params('Restore PDF Data').jsCode);
  return execute({ all: () => results.map(json => ({ json })) }, name => {
    assert.equal(name, 'Generate PDF');
    return { first: () => ({ binary }) };
  })[0];
};

function expression(source, { json, binary }) {
  assert.ok(source.startsWith('={{') && source.endsWith('}}'));
  return new Function('$json', '$binary', 'return ' + source.slice(3, -2))(json, binary);
}

function destination(item) {
  const name = 'Check Report Exists';
  const [condition] = params(name).conditions.conditions;
  assert.equal(condition.operator.type, 'boolean');
  assert.equal(condition.operator.operation, 'true');
  const exists = expression(condition.leftValue, item);
  assert.equal(typeof exists, 'boolean');
  return edges(name)[exists ? 0 : 1];
}

test('empty Drive output selects upload with original filename', () => {
  const item = restore([{}]);
  assert.deepEqual(destination(item), ['Save PDF Report']);
  assert.equal(item.json.existing_file_id, null);
  assert.equal(item.json.matched_count, 0);
  assert.equal(item.binary.data, pdf);
  assert.equal(expression(params('Save PDF Report').name, item), 'demo.pdf');
});

test('single match selects update and restores original binary', () => {
  const item = restore([{ id: 'file-one' }]);
  assert.deepEqual(destination(item), ['Update PDF Report']);
  assert.deepEqual(item.json, {
    report_exists: true, existing_file_id: 'file-one', file_name: 'demo.pdf', matched_count: 1
  });
  assert.equal(item.binary.data, pdf);
});

test('update replaces content using the matched Drive ID', () => {
  const update = params('Update PDF Report');
  const item = restore([{ id: 'existing-two' }]);
  assert.equal(update.operation, 'update');
  assert.equal(update.changeFileContent, true);
  assert.equal(expression(update.fileId.value, item), 'existing-two');
  assert.equal(expression(update.newUpdatedFileName, item), 'demo.pdf');
});

test('duplicate reports stop processing', () => {
  assert.throws(() => restore([{ id: 'one' }, { id: 'two' }]), /여러 개/);
});

test('missing source PDF stops processing', () => {
  assert.throws(() => restore([{}], {}), /원본 PDF/);
});

test('search failures cannot select upload', () => {
  const search = node('Search Existing Report');
  assert.equal(search.onError ?? 'stopWorkflow', 'stopWorkflow');
  assert.ok(!search.continueOnFail);
  assert.ok(!node('Restore PDF Data').onError);
  for (const row of [{ error: 'timeout' }, { error: {}, id: 'file' }, { id: '' }, { status: 503 }]) {
    assert.throws(() => restore([row]), /검색 결과/);
  }
});

test('Drive search and upload use one folder and exact filename', () => {
  const search = params('Search Existing Report');
  const folder = params('Save PDF Report').folderId.value;
  assert.equal(folder, 'YOUR_REPORTS_FOLDER_ID');
  assert.equal(node('Search Existing Report').alwaysOutputData, true);
  assert.equal(search.returnAll, true);
  assert.equal(search.searchMethod, 'query');
  assert.equal(expression(search.queryString, { binary: { data: pdf } }),
    "name = 'demo.pdf' and '" + folder + "' in parents and trashed = false");
});

test('both Drive writes return link fields and reach the same Slack node', () => {
  for (const name of ['Update PDF Report', 'Save PDF Report']) {
    assert.deepEqual(edges(name), [['Share PDF Report']]);
    const options = params(name).options;
    if (name === 'Save PDF Report') {
      // The latest upload node requests the full Drive response.
      assert.equal(options.simplifyOutput, false);
    } else {
      assert.ok(options.fields.includes('webViewLink'));
      assert.ok(options.fields.includes('name'));
    }
  }
});

test('Slack report expression includes filename and clickable Drive link', () => {
  const json = { name: 'demo.pdf', webViewLink: 'https://example.invalid/view/demo' };
  const message = expression(params('Share PDF Report').text, { json });
  assert.ok(message.includes(json.name));
  assert.ok(message.includes('<' + json.webViewLink + '|📥 상세 PDF 보고서 확인하기>'));
});

test('summary failure does not gate PDF creation or storage', () => {
  assert.deepEqual(edges('Format Slack Message')[0].sort(), ['Build HTML Report', 'Send Inventory Alert']);
  assert.equal(node('Send Inventory Alert').onError, 'continueRegularOutput');
  assert.ok(!workflow.connections['Send Inventory Alert']);
  const path = ['Build HTML Report', 'Convert HTML to File', 'Generate PDF',
    'Search Existing Report', 'Restore PDF Data', 'Check Report Exists'];
  path.slice(1).forEach((name, i) => assert.deepEqual(edges(path[i]), [[name]]));
});

test('all connection endpoints and named expression references resolve', () => {
  const names = new Set(workflow.nodes.map(n => n.name));
  assert.equal(names.size, workflow.nodes.length);
  for (const [name, outputs] of Object.entries(workflow.connections)) {
    assert.ok(names.has(name));
    for (const branches of Object.values(outputs)) {
      for (const edge of branches.flat()) assert.ok(names.has(edge.node));
    }
  }
  for (const n of workflow.nodes) {
    for (const ref of JSON.stringify(n.parameters).matchAll(/\$\('([^']+)'\)/g)) {
      assert.ok(names.has(ref[1]));
    }
  }
});

test('shared workflow contains no deployment metadata or embedded service secrets', () => {
  for (const key of ['meta', 'id', 'versionId', 'staticData']) assert.ok(!(key in workflow));
  assert.equal(params('Share PDF Report').channelId.value, 'YOUR_SLACK_CHANNEL_ID');
  assert.equal(params('Save PDF Report').driveId.value, 'My Drive');
  const forbidden = /docs\.google\.com|hooks\.slack\.com|xox[a-z]-|AIza[\w-]{30}|ya29\.|bearer\s+\S+|"(?:apiKey|accessToken|clientSecret|refreshToken|credentials|webhookId|instanceId)"\s*:/i;
  assert.ok(!forbidden.test(JSON.stringify(workflow)));
});
