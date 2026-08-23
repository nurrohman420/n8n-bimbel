const fs = require('fs');

const all = JSON.parse(fs.readFileSync('./data/files/all-workflows.json', 'utf8'));
const wf = all.find((w) => w.name === 'Google Drive to Dify Sync');
if (!wf) throw new Error('workflow not found');

const LOCAL = 'http://postgrest:3000';

function stripAuth(params) {
  delete params.authentication;
  delete params.genericAuthType;
  return params;
}

for (const n of wf.nodes) {
  const p = n.parameters || {};

  if (typeof p.url === 'string') {
    p.url = p.url
      .replaceAll('https://ptzrlukjtkhiavdodftr.supabase.co/rest/v1', LOCAL)
      .replaceAll('https://ptzrlukjtkhiavdodftr.supabase.co/rest/v1', LOCAL);
  }

  if (n.name === 'Schedule Trigger') {
    p.rule = { interval: [{ field: 'minutes', minutesInterval: 30 }] };
  }

  if (n.name === 'Extract from File') {
    p.options = { ...(p.options || {}), headerRow: true };
  }

  if (n.name === 'HTTP Request' && String(p.url || '').includes('data_sekolah')) {
    stripAuth(p);
    p.sendHeaders = true;
    p.headerParameters = {
      parameters: [
        { name: 'Content-Type', value: 'application/json' },
        { name: 'Prefer', value: 'return=minimal' },
      ],
    };
  }

  if (n.name === 'HTTP Request2') {
    stripAuth(p);
    p.method = 'POST';
    p.url = `${LOCAL}/rpc/get_unique_drive_file_ids`;
    p.sendHeaders = true;
    p.headerParameters = {
      parameters: [{ name: 'Content-Type', value: 'application/json' }],
    };
    p.sendBody = true;
    p.specifyBody = 'json';
    p.jsonBody = '{}';
  }

  if (n.name === 'HTTP Request3') {
    stripAuth(p);
    p.method = 'POST';
    p.url = `=${LOCAL}/rpc/delete_file_data`;
    p.sendHeaders = true;
    p.headerParameters = {
      parameters: [{ name: 'Content-Type', value: 'application/json' }],
    };
    p.sendBody = true;
    p.specifyBody = 'json';
    p.jsonBody =
      '={\n  "target_file_id": "{{ $json.id || $json.drive_file_id }}"\n}';
  }

  if (n.name === 'HTTP Request5') {
    stripAuth(p);
    p.method = 'POST';
    p.url = `=${LOCAL}/rpc/delete_file_data`;
    p.sendHeaders = true;
    p.headerParameters = {
      parameters: [{ name: 'Content-Type', value: 'application/json' }],
    };
    p.sendBody = true;
    p.specifyBody = 'json';
    p.jsonBody =
      '={\n  "target_file_id": "{{ $(\'Download file\').first().json.id }}"\n}';
  }

  if (n.type === '@n8n/n8n-nodes-langchain.vectorStoreSupabase') {
    n.type = '@n8n/n8n-nodes-langchain.vectorStorePGVector';
    n.name = 'Postgres PGVector Store1';
    n.parameters = {
      mode: 'insert',
      tableName: 'documents',
      options: {
        columnNames: {
          values: {
            idColumnName: 'id',
            vectorColumnName: 'embedding',
            contentColumnName: 'content',
            metadataColumnName: 'metadata',
          },
        },
      },
    };
    n.credentials = {
      postgres: { id: 'PgBimbelLocal01', name: 'Postgres Bimbel Lokal' },
    };
  }
}

// Rename connections targeting old vector store name
for (const ports of Object.values(wf.connections || {})) {
  for (const groups of Object.values(ports)) {
    for (const group of groups) {
      for (const link of group) {
        if (link.node === 'Supabase Vector Store1') {
          link.node = 'Postgres PGVector Store1';
        }
      }
    }
  }
}
if (wf.connections['Supabase Vector Store1']) {
  wf.connections['Postgres PGVector Store1'] =
    wf.connections['Supabase Vector Store1'];
  delete wf.connections['Supabase Vector Store1'];
}

const parse = wf.nodes.find((n) => n.name === 'Parse String to JSON1');
if (parse) {
  parse.parameters.jsCode = parse.parameters.jsCode.replace(
    'return parsedData.map(item => ({ json: item }));',
    `return parsedData.map(item => ({
  json: {
    ...item,
    status: item.status || 'ACTIVE',
    category: item.category || 'NILAI',
  }
}));`,
  );
}

wf.name = 'Google Drive to Bimbel Sync';
wf.active = false;

fs.writeFileSync(
  './workflows/Google-Drive-to-Bimbel-Sync.local.json',
  JSON.stringify([wf], null, 2),
);
fs.writeFileSync(
  './data/files/Google-Drive-to-Bimbel-Sync.local.json',
  JSON.stringify([wf]),
);

console.log('Wrote adapted workflow');
console.log(
  wf.nodes
    .map((n) => `${n.name} | ${(n.parameters && n.parameters.url) || ''}`)
    .join('\n'),
);
