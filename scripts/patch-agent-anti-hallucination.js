/**
 * Patch AI Agent: system message anti-halusinasi, tool get_status_data, hapus shared memory.
 * Jalankan: node scripts/patch-agent-anti-hallucination.js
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

wf.nodes = wf.nodes.filter((n) => n.name !== 'get_status_data');
wf.nodes.push({
  parameters: {
    toolDescription:
      "WAJIB dipanggil duluan bila pengguna menanyakan data apa saja yang tersedia, daftar mata pelajaran, daftar siswa, atau ringkasan isi sistem. Mengembalikan jumlah data aktif dan daftar mapel/siswa yang benar-benar ada. Nama tool: get_status_data.",
    method: 'POST',
    url: 'http://postgrest:3000/rpc/get_status_data',
    sendHeaders: true,
    headerParameters: {
      parameters: [{ name: 'Content-Type', value: 'application/json' }],
    },
    sendBody: true,
    specifyBody: 'json',
    jsonBody: '={}',
    options: {},
  },
  type: 'n8n-nodes-base.httpRequestTool',
  typeVersion: 4.5,
  position: [-520, 376],
  id: 'get-status-data-tool-001',
  name: 'get_status_data',
});

delete wf.connections['Simple Memory'];

wf.connections['get_status_data'] = {
  ai_tool: [[{ node: 'AI Agent', type: 'ai_tool', index: 0 }]],
};

fs.writeFileSync(file, JSON.stringify(wf, null, 2));
console.log('Patched', file);
