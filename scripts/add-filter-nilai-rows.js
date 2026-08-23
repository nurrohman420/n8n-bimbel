/**
 * Sisipkan Filter Nilai Rows setelah Enrich from Master.
 * Jalankan: node scripts/add-filter-nilai-rows.js
 */
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'workflows', 'Google-Drive-to-Bimbel-Sync.local.json');
const filterCode = fs.readFileSync(
  path.join(__dirname, 'n8n-code', 'filter-nilai-rows.js'),
  'utf8',
);

const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
const wf = Array.isArray(raw) ? raw[0] : raw;

wf.nodes = wf.nodes.filter((n) => n.name !== 'Filter Nilai Rows');
wf.nodes.push({
  parameters: { jsCode: filterCode },
  id: 'filter-nilai-rows-001',
  name: 'Filter Nilai Rows',
  type: 'n8n-nodes-base.code',
  typeVersion: 2,
  position: [1728, 1056],
});

wf.connections['Enrich from Master'] = {
  main: [[{ node: 'Filter Nilai Rows', type: 'main', index: 0 }]],
};
wf.connections['Filter Nilai Rows'] = {
  main: [[{ node: 'Delete Before Insert', type: 'main', index: 0 }]],
};

const enrichNode = wf.nodes.find((n) => n.name === 'Enrich from Master');
if (enrichNode) {
  enrichNode.parameters.jsCode = fs.readFileSync(
    path.join(__dirname, 'n8n-code', 'enrich-from-master.js'),
    'utf8',
  );
}

const out = Array.isArray(raw) ? [wf] : wf;
fs.writeFileSync(file, JSON.stringify(out, null, 2));
console.log('Patched', file);
