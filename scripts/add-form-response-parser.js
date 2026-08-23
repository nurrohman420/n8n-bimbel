/**
 * Parser export Google Forms / tryout — lewati LLM (hindari JSON terpotong).
 * Jalankan: node scripts/add-form-response-parser.js
 */
const fs = require('fs');
const path = require('path');

const targets = [
  path.join(__dirname, '..', 'workflows', 'Google-Drive-to-Bimbel-Sync.local.json'),
  path.join(__dirname, '..', 'data', 'files', 'Google-Drive-to-Bimbel-Sync.local.json'),
];

const parseFormCode = fs.readFileSync(
  path.join(__dirname, 'n8n-code', 'parse-form-response.js'),
  'utf8',
);

const parseJsonCode = fs.readFileSync(
  path.join(__dirname, 'n8n-code', 'parse-string-to-json.js'),
  'utf8',
);

const normalizeCode = fs.readFileSync(
  path.join(__dirname, 'n8n-code', 'normalize-metadata-keys.js'),
  'utf8',
);

const deleteBeforeInsertCode = fs.readFileSync(
  path.join(__dirname, 'n8n-code', 'delete-before-insert.js'),
  'utf8',
);

const routeSwitchNode = {
  parameters: {
    rules: {
      values: [
        {
          conditions: {
            options: {
              caseSensitive: true,
              leftValue: '',
              typeValidation: 'strict',
              version: 3,
            },
            conditions: [
              {
                id: 'route-form-parsed-001',
                leftValue: '={{ Array.isArray($json.metadata?.responses) && $json.metadata.responses.length > 0 }}',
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
          outputKey: 'FormParsed',
        },
      ],
    },
    options: {
      fallbackOutput: 'extra',
    },
  },
  type: 'n8n-nodes-base.switch',
  typeVersion: 3.4,
  position: [416, 1056],
  id: 'route-form-response-001',
  name: 'Route Form Response',
};

const parseFormNode = {
  parameters: { jsCode: parseFormCode },
  type: 'n8n-nodes-base.code',
  typeVersion: 2,
  position: [304, 1056],
  id: 'parse-form-response-001',
  name: 'Parse Form Response',
};

function patchWorkflow(raw) {
  const wf = Array.isArray(raw) ? raw[0] : raw;

  wf.nodes = wf.nodes.filter(
    (n) => n.name !== 'Route Form Response' || n.type === 'n8n-nodes-base.switch',
  );

  const parseIdx = wf.nodes.findIndex((n) => n.name === 'Parse Form Response');
  if (parseIdx === -1) {
    wf.nodes.push(parseFormNode);
  } else {
    wf.nodes[parseIdx].parameters.jsCode = parseFormCode;
  }

  const routeIdx = wf.nodes.findIndex((n) => n.name === 'Route Form Response');
  if (routeIdx === -1) {
    wf.nodes.push(routeSwitchNode);
  } else {
    wf.nodes[routeIdx] = {
      ...wf.nodes[routeIdx],
      ...routeSwitchNode,
      id: wf.nodes[routeIdx].id || routeSwitchNode.id,
    };
  }

  const parseJson = wf.nodes.find((n) => n.name === 'Parse String to JSON1');
  if (parseJson) parseJson.parameters.jsCode = parseJsonCode;

  const normalize = wf.nodes.find((n) => n.name === 'Normalize Metadata Keys');
  if (normalize) normalize.parameters.jsCode = normalizeCode;

  const insert = wf.nodes.find((n) => n.name === 'HTTP Request');
  if (insert?.parameters) {
    insert.parameters.jsonBody =
      '={{ ({ category: $json.category, source_file: $json.source_file, drive_file_id: $json.drive_file_id, status: $json.status, metadata: $json.metadata }) }}';
  }

  const deleteNode =
    wf.nodes.find((n) => n.name === 'HTTP Request5') ||
    wf.nodes.find((n) => n.name === 'Delete Before Insert');
  if (deleteNode) {
    deleteNode.type = 'n8n-nodes-base.code';
    deleteNode.typeVersion = 2;
    deleteNode.parameters = { jsCode: deleteBeforeInsertCode };
    deleteNode.name = 'Delete Before Insert';
    delete deleteNode.executeOnce;
  }

  if (wf.connections['HTTP Request5']) {
    wf.connections['Delete Before Insert'] = wf.connections['HTTP Request5'];
    delete wf.connections['HTTP Request5'];
  }

  for (const conn of Object.values(wf.connections)) {
    for (const outputs of conn.main || []) {
      for (const edge of outputs || []) {
        if (edge.node === 'HTTP Request5') edge.node = 'Delete Before Insert';
      }
    }
  }

  wf.connections['Normalize Metadata Keys'] = {
    main: [[{ node: 'Enrich from Master', type: 'main', index: 0 }]],
  };

  if (wf.nodes.some((n) => n.name === 'Enrich from Master')) {
    wf.connections['Enrich from Master'] = {
      main: [[{ node: 'Delete Before Insert', type: 'main', index: 0 }]],
    };
  }

  wf.connections['Extract All Sheets'] = {
    main: [[{ node: 'Parse Form Response', type: 'main', index: 0 }]],
  };

  wf.connections['Parse Form Response'] = {
    main: [[{ node: 'Route Form Response', type: 'main', index: 0 }]],
  };

  wf.connections['Route Form Response'] = {
    main: [
      [{ node: 'Normalize Metadata Keys', type: 'main', index: 0 }],
      [{ node: 'Aggregate1', type: 'main', index: 0 }],
    ],
  };

  return wf;
}

for (const file of targets) {
  if (!fs.existsSync(file)) continue;
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const wf = patchWorkflow(raw);
  const out = Array.isArray(raw) ? [wf] : wf;
  fs.writeFileSync(file, JSON.stringify(out, null, file.includes('workflows') ? 2 : undefined));
  console.log('Patched', file);
}

console.log('Done: Parse Form Response + Switch Route Form Response');
