/**
 * Sisipkan Enrich from Master setelah Normalize Metadata Keys.
 * Jalankan: node scripts/add-enrich-from-master.js
 */
const fs = require('fs');
const path = require('path');

const targets = [
  path.join(__dirname, '..', 'workflows', 'Google-Drive-to-Bimbel-Sync.local.json'),
];

const enrichCode = fs.readFileSync(
  path.join(__dirname, 'n8n-code', 'enrich-from-master.js'),
  'utf8',
);

const normalizeCode = fs.readFileSync(
  path.join(__dirname, 'n8n-code', 'normalize-metadata-keys.js'),
  'utf8',
);

const enrichNode = {
  parameters: { jsCode: enrichCode },
  type: 'n8n-nodes-base.code',
  typeVersion: 2,
  position: [1472, 1056],
  id: 'enrich-from-master-001',
  name: 'Enrich from Master',
};

function patchWorkflow(raw) {
  const wf = Array.isArray(raw) ? raw[0] : raw;

  const normalize = wf.nodes.find((n) => n.name === 'Normalize Metadata Keys');
  if (normalize) normalize.parameters.jsCode = normalizeCode;

  const idx = wf.nodes.findIndex((n) => n.name === 'Enrich from Master');
  if (idx === -1) {
    wf.nodes.push(enrichNode);
  } else {
    wf.nodes[idx] = {
      ...wf.nodes[idx],
      ...enrichNode,
      id: wf.nodes[idx].id || enrichNode.id,
    };
  }

  wf.connections['Normalize Metadata Keys'] = {
    main: [[{ node: 'Enrich from Master', type: 'main', index: 0 }]],
  };
  wf.connections['Enrich from Master'] = {
    main: [[{ node: 'Delete Before Insert', type: 'main', index: 0 }]],
  };

  return wf;
}

for (const file of targets) {
  if (!fs.existsSync(file)) continue;
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const wf = patchWorkflow(raw);
  const out = Array.isArray(raw) ? [wf] : wf;
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log('Patched', file);
}

console.log('Done: Enrich from Master');
