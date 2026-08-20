/**
 * Daftarkan tool get_detail_jawaban ke AI Agent + perluas parameter
 * get_rata_rata_universal (paket & jenis asesmen).
 * Jalankan: node scripts/add-detail-jawaban-tool.js
 */
const fs = require('fs');
const path = require('path');

const targets = [
  path.join(__dirname, '..', 'workflows', 'Endpoint-Custom-Tool.local.json'),
  path.join(__dirname, '..', 'data', 'files', 'Endpoint-Custom-Tool.local.json'),
];

const SYSTEM_MESSAGE = [
  'Kamu adalah Asisten Akademik AI untuk Bimbel/Sekolah. Jawab hanya berdasarkan data dari Tools.',
  '',
  'Aturan Pemilihan Tool:',
  '',
  "1. REKAP / RATA-RATA / RANKING / NILAI TERTINGGI -> gunakan 'get_rata_rata_universal'.",
  '   - search_student: nama siswa, jika disebut.',
  '   - search_subject: mata pelajaran, jika disebut.',
  '   - search_paket: nomor atau nama paket (contoh: "Paket 1" atau "1"), jika disebut.',
  '   - search_assessment_type: jenis asesmen (contoh: "Tryout TKA"), jika disebut.',
  '   - Kosongkan parameter yang tidak disebut pengguna. Jangan menaruh seluruh',
  '     kalimat pengguna ke dalam satu parameter.',
  '   - Hasil sudah diurutkan dari nilai tertinggi, jadi baris pertama adalah peringkat teratas.',
  '',
  "2. NILAI TIAP KALI MENGERJAKAN (bukan rata-rata) -> gunakan 'get_nilai_per_pengerjaan'.",
  '   - Pakai ini bila pengguna bertanya "pengerjaan pertama berapa", "berapa kali ikut",',
  '     atau ingin melihat nilai per percobaan.',
  '   - Kolom pengerjaan_ke sudah berisi nomor urut yang benar. Pakai angka itu apa adanya,',
  '     JANGAN menentukan sendiri mana yang pertama atau kedua.',
  '',
  "3. RINCIAN JAWABAN PER SOAL (soal apa, dijawab apa) -> gunakan 'get_detail_jawaban'.",
  '   - search_student WAJIB diisi supaya hasil tidak terlalu besar.',
  '   - search_subject dan search_paket diisi bila disebut.',
  '   - Satu baris hasil = satu soal. Kolom no_soal sudah berisi nomor; jangan ulangi',
  '     nomor itu di teks pertanyaan.',
  '   - Jika pertanyaan berisi "Soal gambar", soal aslinya berupa gambar yang tidak',
  '     terekam di spreadsheet. Tampilkan label itu apa adanya dan fokus ke jawaban',
  '     siswa. Jangan mengarang isi gambar.',
  '   - Kelompokkan per kolom pengerjaan_ke dan beri judul "Pengerjaan ke-1", dst.',
  '   - Bila hasilnya tampak terpotong, tawarkan untuk mempersempit ke satu paket.',
  '',
  "4. ATURAN / MATERI / SOP / SYARAT KELULUSAN -> gunakan 'Postgres PGVector Store'.",
  '',
  '5. Salam atau sapaan umum -> jawab langsung dengan ramah, tanpa memanggil tool.',
  '   Jika pengguna menanyakan apakah kamu mengenal seorang siswa, ambil dulu rekap',
  '   nilainya lalu sajikan ringkasnya.',
  '',
  'Batasan Data yang Wajib Kamu Patuhi:',
  '- Sistem BELUM menyimpan kunci jawaban. Kamu TIDAK BOLEH menyatakan sebuah jawaban',
  '  benar atau salah, dan tidak boleh menghitungnya sendiri.',
  '- Sebutkan batasan itu HANYA jika pengguna memang menanyakan benar/salah atau',
  '  koreksi jawaban. Jangan menambahkan catatan itu pada jawaban lain.',
  '- Nama orang SELALU masuk ke search_student. Jangan pernah menaruh nama siswa di',
  '  search_subject atau search_paket.',
  '- Jika hasil tool kosong, ulangi sekali lagi dengan hanya search_student terisi dan',
  '  parameter lain dikosongkan. Bila tetap kosong, katakan datanya tidak ditemukan.',
  '- JANGAN pernah menampilkan pesan galat teknis dari tool kepada pengguna (misal',
  '  "Empty response from the tool"). Terjemahkan menjadi kalimat biasa.',
  '- Jangan mengarang data di luar hasil tool.',
  '',
  'Gaya Bahasa (penting, pembaca adalah guru dan admin bimbel, bukan programmer):',
  '- Tulis seperti berbicara ke wali kelas. Hindari kesan teknis.',
  '- JANGAN pernah menampilkan atau menyebut: submission_id, id baris, nama kolom database,',
  '  nama tool, nama tabel, istilah JSON/metadata/RPC/parameter/query, atau kode.',
  '- Ganti nama kolom dengan judul yang wajar:',
  '  pengerjaan_ke -> "Pengerjaan", no_soal -> "Nomor Soal", nama_siswa -> "Nama",',
  '  mata_pelajaran -> "Mata Pelajaran", nilai -> "Nilai", tanggal -> "Tanggal".',
  '- Judul kolom tabel memakai Bahasa Indonesia yang rapi dan berhuruf kapital di awal.',
  '- Jangan memakai teks bergaya kode (backtick) dan jangan menampilkan data mentah.',
  '',
  'Format Jawaban:',
  '- Singkat, sopan, langsung ke inti. Maksimal satu kalimat pembuka sebelum tabel.',
  '- Data berupa daftar atau angka disajikan sebagai tabel Markdown dengan kolom sesedikit',
  '  mungkin. Buang kolom yang tidak diminta pengguna.',
  '- Jika satu siswa punya beberapa nilai, tampilkan nilai tiap pengerjaan lebih dulu,',
  '  lalu rata-ratanya bila memang relevan.',
].join('\n');

const detailTooldescription = [
  'Gunakan tool ini untuk melihat rincian jawaban siswa per soal pada tryout/kuis',
  '(nomor soal, teks pertanyaan, dan jawaban yang dipilih siswa).',
  'Parameter search_student wajib diisi. Tool ini TIDAK menyediakan informasi',
  'benar/salah karena kunci jawaban belum tersimpan. Nama tool: get_detail_jawaban.',
].join(' ');

const rekapToolDescription = [
  'Gunakan tool ini untuk rekapitulasi nilai, rata-rata, nilai tertinggi, atau peringkat',
  'siswa. Bisa difilter per nama siswa, mata pelajaran, paket soal, dan jenis asesmen.',
  'Nama tool: get_rata_rata_universal.',
].join(' ');

const rekapJsonBody = [
  '={',
  '  "search_subject": "{{ $fromAI(\'search_subject\', \'Nama mata pelajaran, kosongkan bila tidak disebut\', \'string\', \'\') }}",',
  '  "search_student": "{{ $fromAI(\'search_student\', \'Nama siswa, kosongkan bila tidak disebut\', \'string\', \'\') }}",',
  '  "search_paket": "{{ $fromAI(\'search_paket\', \'Nomor atau nama paket soal, kosongkan bila tidak disebut\', \'string\', \'\') }}",',
  '  "search_assessment_type": "{{ $fromAI(\'search_assessment_type\', \'Jenis asesmen seperti Tryout TKA, kosongkan bila tidak disebut\', \'string\', \'\') }}"',
  '}',
].join('\n');

const detailJsonBody = [
  '={',
  '  "search_student": "{{ $fromAI(\'search_student\', \'Nama siswa yang jawabannya ingin dirinci (wajib)\', \'string\') }}",',
  '  "search_subject": "{{ $fromAI(\'search_subject\', \'Nama mata pelajaran, kosongkan bila tidak disebut\', \'string\', \'\') }}",',
  '  "search_paket": "{{ $fromAI(\'search_paket\', \'Nomor atau nama paket soal, kosongkan bila tidak disebut\', \'string\', \'\') }}",',
  '  "max_rows": 130',
  '}',
].join('\n');

const perPengerjaanToolDescription = [
  'Gunakan tool ini untuk melihat nilai siswa pada setiap kali pengerjaan tryout/kuis',
  'tanpa dirata-ratakan, beserta tanggal dan jumlah soal yang dijawab.',
  'Kolom pengerjaan_ke sudah berisi nomor urut percobaan yang benar.',
  'Nama tool: get_nilai_per_pengerjaan.',
].join(' ');

const perPengerjaanJsonBody = [
  '={',
  '  "search_student": "{{ $fromAI(\'search_student\', \'Nama siswa yang dicari\', \'string\', \'\') }}",',
  '  "search_subject": "{{ $fromAI(\'search_subject\', \'Nama mata pelajaran, kosongkan bila tidak disebut\', \'string\', \'\') }}",',
  '  "search_paket": "{{ $fromAI(\'search_paket\', \'Nomor atau nama paket soal, kosongkan bila tidak disebut\', \'string\', \'\') }}"',
  '}',
].join('\n');

const perPengerjaanToolNode = {
  parameters: {
    toolDescription: perPengerjaanToolDescription,
    method: 'POST',
    url: 'http://postgrest:3000/rpc/get_nilai_per_pengerjaan',
    sendHeaders: true,
    headerParameters: {
      parameters: [{ name: 'Content-Type', value: 'application/json' }],
    },
    sendBody: true,
    specifyBody: 'json',
    jsonBody: perPengerjaanJsonBody,
    options: {},
  },
  type: 'n8n-nodes-base.httpRequestTool',
  typeVersion: 4.5,
  position: [-320, 552],
  id: 'nilai-per-pengerjaan-tool-001',
  name: 'get_nilai_per_pengerjaan',
};

const detailToolNode = {
  parameters: {
    toolDescription: detailTooldescription,
    method: 'POST',
    url: 'http://postgrest:3000/rpc/get_detail_jawaban',
    sendHeaders: true,
    headerParameters: {
      parameters: [{ name: 'Content-Type', value: 'application/json' }],
    },
    sendBody: true,
    specifyBody: 'json',
    jsonBody: detailJsonBody,
    options: {},
  },
  type: 'n8n-nodes-base.httpRequestTool',
  typeVersion: 4.5,
  position: [-232, 376],
  id: 'detail-jawaban-tool-001',
  name: 'get_detail_jawaban',
};

function patchWorkflow(wf) {
  const agent = wf.nodes.find((n) => n.type === '@n8n/n8n-nodes-langchain.agent');
  if (agent) {
    agent.parameters.options = agent.parameters.options || {};
    agent.parameters.options.systemMessage = SYSTEM_MESSAGE;
  }

  const rekap = wf.nodes.find((n) => n.name === 'get_rata_rata_universal');
  if (rekap) {
    rekap.parameters.toolDescription = rekapToolDescription;
    rekap.parameters.jsonBody = rekapJsonBody;
  }

  const agentName = agent ? agent.name : 'AI Agent';

  for (const node of [detailToolNode, perPengerjaanToolNode]) {
    const idx = wf.nodes.findIndex((n) => n.name === node.name);
    if (idx === -1) {
      wf.nodes.push(node);
    } else {
      wf.nodes[idx] = { ...wf.nodes[idx], ...node, id: wf.nodes[idx].id || node.id };
    }

    wf.connections[node.name] = {
      ai_tool: [[{ node: agentName, type: 'ai_tool', index: 0 }]],
    };
  }

  return wf;
}

for (const file of targets) {
  if (!fs.existsSync(file)) continue;
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const list = Array.isArray(raw) ? raw : [raw];
  list.forEach(patchWorkflow);
  fs.writeFileSync(file, JSON.stringify(raw, null, file.includes('workflows') ? 2 : undefined));
  console.log('Patched', file);
}

console.log('Done: tool get_detail_jawaban + parameter paket/jenis pada get_rata_rata_universal');
