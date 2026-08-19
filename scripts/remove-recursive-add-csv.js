const fs = require('fs');
const path = require('path');

const files = [
  path.join(__dirname, '..', 'workflows', 'Google-Drive-to-Bimbel-Sync.local.json'),
  path.join(__dirname, '..', 'data', 'files', 'Google-Drive-to-Bimbel-Sync.local.json'),
];

const recursiveNodes = new Set([
  'Schedule Recurse Scan',
  'Sticky Note Recurse',
  'Prepare Scan Window',
  'Drive List Folders',
  'Collect Folders',
  'Drive List Changed Files',
  'Filter Under Root Folder',
  'Recursive List Files',
]);

for (const file of files) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const workflow = Array.isArray(raw) ? raw[0] : raw;

  workflow.nodes = workflow.nodes.filter(
    (node) =>
      !recursiveNodes.has(node.name) &&
      node.name !== 'Extract CSV' &&
      node.name !== 'Normalize CSV Headers',
  );

  const switchNode = workflow.nodes.find((node) => node.name === 'Switch');
  if (!switchNode) throw new Error(`Switch node tidak ditemukan: ${file}`);

  const rules = switchNode.parameters.rules.values;
  rules[1] = {
    conditions: {
      options: {
        caseSensitive: false,
        leftValue: '',
        typeValidation: 'strict',
        version: 3,
      },
      conditions: [
        {
          id: 'csv-condition-001',
          leftValue:
            "={{ /\\.csv$/i.test($json.name || '') || /^(text|application)\\/csv(?:;|$)/i.test($json.mimeType || $binary.data?.mimeType || '') }}",
          rightValue: '',
          operator: {
            type: 'boolean',
            operation: 'true',
            singleValue: true,
          },
        },
      ],
      combinator: 'and',
    },
    renameOutput: true,
    outputKey: 'CSV',
  };

  workflow.nodes.push({
    parameters: {
      binaryPropertyName: 'data',
      options: {
        delimiter: ',',
        encoding: 'utf-8',
        headerRow: true,
        includeEmptyCells: true,
      },
    },
    type: 'n8n-nodes-base.extractFromFile',
    typeVersion: 1,
    position: [304, 1280],
    id: 'extract-csv-001',
    name: 'Extract CSV',
  });
  workflow.nodes.push({
    parameters: {
      jsCode: `return items.map((item) => {
  const clean = {};
  for (const [key, value] of Object.entries(item.json)) {
    clean[key.replace(/^\\uFEFF/, '').trim()] = value;
  }
  clean._sheetName = 'CSV';
  return { json: clean, pairedItem: item.pairedItem };
});`,
    },
    type: 'n8n-nodes-base.code',
    typeVersion: 2,
    position: [528, 1280],
    id: 'normalize-csv-headers-001',
    name: 'Normalize CSV Headers',
  });

  for (const name of recursiveNodes) {
    delete workflow.connections[name];
  }

  const switchOutputs = workflow.connections.Switch?.main || [];
  while (switchOutputs.length < 3) switchOutputs.push([]);
  switchOutputs[1] = [{ node: 'Extract CSV', type: 'main', index: 0 }];
  workflow.connections.Switch = { main: switchOutputs };
  workflow.connections['Extract CSV'] = {
    main: [[{ node: 'Normalize CSV Headers', type: 'main', index: 0 }]],
  };
  workflow.connections['Normalize CSV Headers'] = {
    main: [[{ node: 'Aggregate1', type: 'main', index: 0 }]],
  };

  fs.writeFileSync(file, JSON.stringify(raw, null, 2));
  console.log(`updated: ${file}`);
}
