/**
 * Improve Google Drive to Bimbel Sync:
 * - Extract ALL Excel sheets (Code + xlsx)
 * - Skip unchanged files (file_ingest_log)
 * - PDF: delete old vectors then re-insert (keep binary)
 * - Mark ingest log after Excel/PDF success paths
 */
const fs = require('fs');

const raw = JSON.parse(
  fs.readFileSync('./data/files/drive-sync-current.json', 'utf8'),
);
const wf = Array.isArray(raw) ? raw[0] : raw;

const LOCAL = 'http://postgrest:3000';
const credDrive = {
  googleDriveOAuth2Api: {
    id: 'FFYn2ZFW4Cf80Xoa',
    name: 'Google Drive account',
  },
};
const credPg = {
  postgres: { id: 'PgBimbelLocal01', name: 'Postgres Bimbel Lokal' },
};
const credGemini = {
  googlePalmApi: {
    id: 'dOLmO8gOYZFNtvog',
    name: 'Google Gemini(PaLM) Api account @bening',
  },
};

function node(partial) {
  return {
    typeVersion: 1,
    position: [0, 0],
    id: partial.id,
    ...partial,
  };
}

// --- Find existing nodes ---
const byName = Object.fromEntries(wf.nodes.map((n) => [n.name, n]));

// Replace Extract from File -> Extract All Sheets (Code)
const extract = byName['Extract from File'];
if (extract) {
  extract.name = 'Extract All Sheets';
  extract.type = 'n8n-nodes-base.code';
  extract.typeVersion = 2;
  extract.parameters = {
    language: 'javaScript',
    jsCode: `const XLSX = require('xlsx');

const item = items[0];
if (!item.binary || !item.binary.data) {
  throw new Error('Binary file tidak ditemukan. Pastikan node Download file berjalan.');
}

const buffer = await this.helpers.getBinaryDataBuffer(0, 'data');
const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });

if (!workbook.SheetNames.length) {
  throw new Error('Workbook tidak punya sheet.');
}

const out = [];
for (const sheetName of workbook.SheetNames) {
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], {
    defval: null,
    raw: false,
  });
  for (const row of rows) {
    out.push({
      json: {
        ...row,
        _sheetName: sheetName,
      },
    });
  }
}

if (!out.length) {
  // Sheet kosong: tetap lanjut dengan penanda
  return [{ json: { _sheetName: workbook.SheetNames[0], _empty: true } }];
}

return out;`,
  };
}

// Update Aggregate prompt path still uses $json.data - Aggregate all item data creates {data: [...]}
// LLM prompt uses JSON.stringify($json.data) - good.

// Enrich LLM prompt to include sheet name hint
const llm = byName['Basic LLM Chain1'];
if (llm && llm.parameters && llm.parameters.text) {
  llm.parameters.text = String(llm.parameters.text).replace(
    'DATA INPUT EXCEL:\n{{ JSON.stringify($json.data) }}',
    `DATA INPUT EXCEL (bisa multi-sheet; tiap baris punya field _sheetName bila ada):
{{ JSON.stringify($json.data) }}

ATURAN TAMBAHAN SHEET:
- Sertakan nama sheet ke metadata.sheet bila field _sheetName ada.`,
  );
}

// --- Insert Skip If Unchanged after Download, before Switch ---
const skipNode = {
  parameters: {
    language: 'javaScript',
    jsCode: `const file = items[0].json;
const fileId = file.id;
const modifiedTime = file.modifiedTime || file.modified_time || null;
const md5 = (file.md5Checksum || file.md5_checksum || '');

if (!fileId) {
  throw new Error('drive file id kosong');
}

const rows = await this.helpers.httpRequest({
  method: 'GET',
  url: \`http://postgrest:3000/file_ingest_log?drive_file_id=eq.\${encodeURIComponent(fileId)}&select=drive_file_id,modified_time,md5_checksum\`,
  json: true,
});

const prev = Array.isArray(rows) ? rows[0] : null;
if (prev) {
  const sameTime = prev.modified_time && modifiedTime && new Date(prev.modified_time).getTime() === new Date(modifiedTime).getTime();
  const sameHash = prev.md5_checksum && md5 && prev.md5_checksum === md5;
  if (sameTime || sameHash) {
    return []; // skip: tidak ada perubahan
  }
}

return items;`,
  },
  type: 'n8n-nodes-base.code',
  typeVersion: 2,
  position: [-480, 1152],
  id: 'skip-unchanged-001',
  name: 'Skip If Unchanged',
};

// --- PDF path: delete then restore binary item ---
const deletePdf = {
  parameters: {
    method: 'POST',
    url: `=${LOCAL}/rpc/delete_file_data`,
    sendHeaders: true,
    headerParameters: {
      parameters: [{ name: 'Content-Type', value: 'application/json' }],
    },
    sendBody: true,
    specifyBody: 'json',
    jsonBody: `={
  "target_file_id": "{{ $('Download file').item.json.id }}"
}`,
    options: {},
  },
  type: 'n8n-nodes-base.httpRequest',
  typeVersion: 4.5,
  position: [-240, 1280],
  id: 'delete-pdf-001',
  name: 'Delete Before PDF Embed',
};

const restorePdf = {
  parameters: {
    language: 'javaScript',
    jsCode: `const src = $('Download file').first();
return [{
  json: {
    ...src.json,
    category: 'MATERI',
    source_file: src.json.name,
    drive_file_id: src.json.id,
  },
  binary: src.binary,
}];`,
  },
  type: 'n8n-nodes-base.code',
  typeVersion: 2,
  position: [-80, 1280],
  id: 'restore-pdf-001',
  name: 'Restore PDF Binary',
};

// Mark ingest log after successful excel insert (HTTP Request) and after PDF vector path
const markIngest = {
  parameters: {
    method: 'POST',
    url: `${LOCAL}/file_ingest_log`,
    sendHeaders: true,
    headerParameters: {
      parameters: [
        { name: 'Content-Type', value: 'application/json' },
        { name: 'Prefer', value: 'resolution=merge-duplicates,return=minimal' },
      ],
    },
    sendBody: true,
    specifyBody: 'json',
    jsonBody: `={
  "drive_file_id": "{{ $('Download file').first().json.id }}",
  "file_name": "{{ $('Download file').first().json.name }}",
  "modified_time": "{{ $('Download file').first().json.modifiedTime }}",
  "md5_checksum": "{{ $('Download file').first().json.md5Checksum || '' }}",
  "last_ingested_at": "{{ $now.toISO() }}"
}`,
    options: {},
  },
  type: 'n8n-nodes-base.httpRequest',
  typeVersion: 4.5,
  position: [1600, 944],
  id: 'mark-ingest-001',
  name: 'Mark Ingest Log',
};

const markIngestPdf = {
  ...JSON.parse(JSON.stringify(markIngest)),
  id: 'mark-ingest-pdf-001',
  name: 'Mark Ingest Log PDF',
  position: [120, 1280],
};

// Improve Default Data Loader metadata
const loader = byName['Default Data Loader1'];
if (loader) {
  loader.parameters = loader.parameters || {};
  loader.parameters.options = loader.parameters.options || {};
  loader.parameters.options.metadata = {
    metadataValues: [
      {
        name: 'drive_file_id',
        value: "={{ $('Download file').item.json.id }}",
      },
      {
        name: 'source_file',
        value: "={{ $('Download file').item.json.name }}",
      },
      {
        name: 'category',
        value: 'MATERI',
      },
    ],
  };
}

// Ensure unique constraint style for PostgREST upsert on file_ingest_log - primary key is enough with Prefer merge-duplicates if we set On-Conflict - PostgREST uses Prefer: resolution=merge-duplicates with Content-Type and needs header:
// Prefer: resolution=merge-duplicates
// Also need: POST with duplicate PK - works with merge-duplicates

// Wire nodes into wf
const removeNames = new Set(['Extract from File']);
wf.nodes = wf.nodes.filter((n) => !removeNames.has(n.name) || n.name === 'Extract All Sheets');
// extract already renamed in place

wf.nodes.push(skipNode, deletePdf, restorePdf, markIngest, markIngestPdf);

// Rebuild connections carefully
const c = wf.connections;

// Download -> Skip -> Switch
c['Download file'] = {
  main: [[{ node: 'Skip If Unchanged', type: 'main', index: 0 }]],
};
c['Skip If Unchanged'] = {
  main: [[{ node: 'Switch', type: 'main', index: 0 }]],
};

// Switch: 0 excel -> Extract All Sheets, 2 pdf -> Delete Before PDF Embed
c['Switch'] = {
  main: [
    [{ node: 'Extract All Sheets', type: 'main', index: 0 }],
    [],
    [{ node: 'Delete Before PDF Embed', type: 'main', index: 0 }],
  ],
};

c['Extract All Sheets'] = {
  main: [[{ node: 'Aggregate1', type: 'main', index: 0 }]],
};
delete c['Extract from File'];

c['Delete Before PDF Embed'] = {
  main: [[{ node: 'Restore PDF Binary', type: 'main', index: 0 }]],
};
c['Restore PDF Binary'] = {
  main: [[{ node: 'Postgres PGVector Store1', type: 'main', index: 0 }]],
};

// After excel HTTP insert -> Mark Ingest Log
c['HTTP Request'] = {
  main: [[{ node: 'Mark Ingest Log', type: 'main', index: 0 }]],
};

// After PDF vector store main output -> Mark Ingest Log PDF
// PGVector insert may have main output
c['Postgres PGVector Store1'] = c['Postgres PGVector Store1'] || {};
c['Postgres PGVector Store1'].main = [
  [{ node: 'Mark Ingest Log PDF', type: 'main', index: 0 }],
];

// Keep ai_* connections for vector store
if (!c['Default Data Loader1']) {
  /* unchanged from export */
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

console.log('Improved workflow written');
console.log(
  'Nodes:',
  wf.nodes.map((n) => n.name).join(', '),
);
