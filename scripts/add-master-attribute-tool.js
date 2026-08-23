/**
 * Tambah tool universal master_lookup + sinkronkan system message agent.
 * Jalankan: node scripts/add-master-attribute-tool.js
 */
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'workflows', 'Endpoint-Custom-Tool.local.json');
const systemMessage = fs.readFileSync(
  path.join(__dirname, 'n8n-code', 'agent-system-message.txt'),
  'utf8',
);

const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
const wf = Array.isArray(raw) ? raw[0] : raw;

const agent = wf.nodes.find((node) => node.name === 'AI Agent');
if (!agent) throw new Error('AI Agent node not found');
agent.parameters.options.systemMessage = systemMessage;

const obsoleteTools = new Set([
  'get_daftar_kelompok',
  'get_master_attribute_summary',
]);
wf.nodes = wf.nodes.filter((node) => !obsoleteTools.has(node.name));
for (const toolName of obsoleteTools) delete wf.connections[toolName];

wf.nodes.push({
  parameters: {
    toolDescription:
      'Gunakan untuk inventaris atribut master_lookup: kelompok, kampus, menu belajar, kelas, atau atribut lain. Bisa menghitung nilai unik dan menampilkan anggotanya. Kosongkan attribute_key untuk menemukan atribut yang tersedia. Nama tool: get_master_attribute_summary.',
    method: 'POST',
    url: 'http://postgrest:3000/rpc/get_master_attribute_summary',
    sendHeaders: true,
    headerParameters: {
      parameters: [{ name: 'Content-Type', value: 'application/json' }],
    },
    sendBody: true,
    specifyBody: 'json',
    jsonBody:
      '={\n  "search_type": "{{ $fromAI(\'search_type\', \'Jenis master seperti siswa atau tutor; gunakan siswa untuk kelompok siswa\', \'string\', \'siswa\') }}",\n  "attribute_key": "{{ $fromAI(\'attribute_key\', \'Key atribut seperti group, campus, learning_menu, atau class; kosongkan untuk menemukan semua atribut\', \'string\', \'\') }}",\n  "attribute_value": "{{ $fromAI(\'attribute_value\', \'Nilai tertentu seperti Kelompok 3; kosongkan untuk semua nilai atribut\', \'string\', \'\') }}"\n}',
    options: {},
  },
  type: 'n8n-nodes-base.httpRequestTool',
  typeVersion: 4.5,
  position: [-520, 664],
  id: 'get-master-attribute-summary-tool-001',
  name: 'get_master_attribute_summary',
});

wf.connections.get_master_attribute_summary = {
  ai_tool: [[{ node: 'AI Agent', type: 'ai_tool', index: 0 }]],
};

fs.writeFileSync(file, JSON.stringify(wf, null, 2));
console.log('Patched', file);
