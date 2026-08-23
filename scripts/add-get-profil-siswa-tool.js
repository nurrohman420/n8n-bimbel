/**
 * Tambah tool get_profil_siswa + sinkronkan system message agent.
 * Jalankan: node scripts/add-get-profil-siswa-tool.js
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

const agent = wf.nodes.find((n) => n.name === 'AI Agent');
if (!agent) throw new Error('AI Agent node not found');
agent.parameters.options.systemMessage = systemMessage;

wf.nodes = wf.nodes.filter((n) => n.name !== 'get_profil_siswa');
wf.nodes.push({
  parameters: {
    toolDescription:
      "Gunakan untuk pertanyaan kelompok, kampus, menu belajar, atau profil siswa (bukan nilai/ranking). Isi search_name dengan nama siswa. Nama tool: get_profil_siswa.",
    method: 'POST',
    url: 'http://postgrest:3000/rpc/get_profil_siswa',
    sendHeaders: true,
    headerParameters: {
      parameters: [{ name: 'Content-Type', value: 'application/json' }],
    },
    sendBody: true,
    specifyBody: 'json',
    jsonBody:
      '={\n  "search_name": "{{ $fromAI(\'search_name\', \'Nama siswa yang ditanyakan, wajib diisi\', \'string\', \'\') }}"\n}',
    options: {},
  },
  type: 'n8n-nodes-base.httpRequestTool',
  typeVersion: 4.5,
  position: [-520, 520],
  id: 'get-profil-siswa-tool-001',
  name: 'get_profil_siswa',
});

wf.connections['get_profil_siswa'] = {
  ai_tool: [[{ node: 'AI Agent', type: 'ai_tool', index: 0 }]],
};

fs.writeFileSync(file, JSON.stringify(wf, null, 2));
console.log('Patched', file);
