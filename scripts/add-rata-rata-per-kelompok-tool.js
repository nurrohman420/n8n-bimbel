/**
 * Tambah tool get_rata_rata_per_kelompok + sinkronkan system message agent.
 * Jalankan: node scripts/add-rata-rata-per-kelompok-tool.js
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

wf.nodes = wf.nodes.filter((node) => node.name !== 'get_rata_rata_per_kelompok');
delete wf.connections['get_rata_rata_per_kelompok'];

wf.nodes.push({
  parameters: {
    toolDescription:
      'Gunakan untuk ranking atau rata-rata nilai per kelompok (bukan per siswa). Hasil sudah berisi peringkat, kelompok, jumlah_siswa, dan rata_rata_kelompok. Nama tool: get_rata_rata_per_kelompok.',
    method: 'POST',
    url: 'http://postgrest:3000/rpc/get_rata_rata_per_kelompok',
    sendHeaders: true,
    headerParameters: {
      parameters: [{ name: 'Content-Type', value: 'application/json' }],
    },
    sendBody: true,
    specifyBody: 'json',
    jsonBody:
      '={\n  "search_subject": "{{ $fromAI(\'search_subject\', \'Nama mata pelajaran, kosongkan bila tidak disebut\', \'string\', \'\') }}",\n  "search_paket": "{{ $fromAI(\'search_paket\', \'Nomor atau nama paket soal, kosongkan bila tidak disebut\', \'string\', \'\') }}",\n  "search_assessment_type": "{{ $fromAI(\'search_assessment_type\', \'Jenis asesmen seperti Tryout TKA, kosongkan bila tidak disebut\', \'string\', \'\') }}"\n}',
    options: {},
  },
  type: 'n8n-nodes-base.httpRequestTool',
  typeVersion: 4.5,
  position: [-408, 520],
  id: 'get-rata-rata-per-kelompok-tool-001',
  name: 'get_rata_rata_per_kelompok',
});

wf.connections.get_rata_rata_per_kelompok = {
  ai_tool: [[{ node: 'AI Agent', type: 'ai_tool', index: 0 }]],
};

fs.writeFileSync(file, JSON.stringify(wf, null, 2));
console.log('Patched', file);
