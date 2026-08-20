/**
 * Step 2: sisipkan Normalize Metadata Keys + Sync Bimbel
 * setelah Parse String to JSON1, sebelum delete/insert.
 *
 * Jalankan: node scripts/add-normalize-step.js
 */
const fs = require('fs');
const path = require('path');

const files = [
  path.join(__dirname, '..', 'workflows', 'Google-Drive-to-Bimbel-Sync.local.json'),
  path.join(__dirname, '..', 'data', 'files', 'Google-Drive-to-Bimbel-Sync.local.json'),
];

const normalizeCode = `const ALIAS = {
  student: 'student', nama: 'student', 'nama siswa': 'student', nama_siswa: 'student',
  namasiswa: 'student', siswa: 'student', name: 'student', participant: 'student',
  subject: 'subject', mapel: 'subject', 'mata pelajaran': 'subject', mata_pelajaran: 'subject',
  matapelajaran: 'subject', pelajaran: 'subject',
  score: 'score', skor: 'score', nilai: 'score', 'nilai siswa': 'score', nilai_siswa: 'score',
  poin: 'score', point: 'score',
  meeting: 'meeting', pertemuan: 'meeting', 'pertemuan ke': 'meeting', pertemuan_ke: 'meeting',
  sesi: 'meeting', session: 'meeting',
  pengerjaan: 'pengerjaan', 'pengerjaan ke': 'pengerjaan', pengerjaan_ke: 'pengerjaan',
  percobaan: 'pengerjaan', attempt: 'pengerjaan', attempts: 'pengerjaan',
  class: 'class', kelas: 'class', tingkat: 'class', grade: 'class',
  topic: 'topic', materi: 'topic', topik: 'topic', bab: 'topic',
  tutor: 'tutor', pengampu: 'tutor', guru: 'tutor', pengajar: 'tutor', teacher: 'tutor',
  group: 'group', kelompok: 'group', 'kelompok belajar': 'group', kelompok_belajar: 'group',
  rombongan: 'group',
  date: 'date', tanggal: 'date', tgl: 'date', hari: 'date',
  submitted_at: 'submitted_at', 'submitted at': 'submitted_at', waktu: 'submitted_at',
  predicate: 'predicate', predikat: 'predicate',
  note: 'note', catatan: 'note', keterangan: 'note', remark: 'note', remarks: 'note',
  sheet: 'sheet', _sheetname: 'sheet', sheetname: 'sheet', 'nama sheet': 'sheet',
  attendance: 'attendance', kehadiran: 'attendance', hadir: 'attendance',
  'status kehadiran': 'attendance', status_kehadiran: 'attendance', absen: 'attendance',
  presence: 'attendance',
};

function normalizeKey(key) {
  return String(key || '')
    .replace(/^\\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[\\s_]+/g, ' ');
}

function toNumberMaybe(value) {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return value;
  const cleaned = value.trim().replace(',', '.');
  if (!cleaned || /[^0-9.+-]/.test(cleaned)) return value;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : value;
}

function normalizeMetadata(meta, category) {
  const out = {};
  const extras = {};
  for (const [rawKey, rawVal] of Object.entries(meta || {})) {
    const alias = normalizeKey(rawKey);
    const canon = ALIAS[alias];
    if (!canon) {
      extras[alias.replace(/\\s+/g, '_')] = rawVal;
      continue;
    }
    if (out[canon] === undefined || out[canon] === null || out[canon] === '') {
      out[canon] = rawVal;
    }
  }

  if (out.score !== undefined) out.score = toNumberMaybe(out.score);
  if (out.meeting !== undefined) out.meeting = toNumberMaybe(out.meeting);
  if (out.pengerjaan !== undefined) out.pengerjaan = toNumberMaybe(out.pengerjaan);

  return { ...out, ...extras, _normalized: true, _category: category || null };
}

return items.map((item) => {
  const category = item.json.category || 'NILAI';
  const metadata = normalizeMetadata(item.json.metadata || {}, category);
  return {
    json: {
      ...item.json,
      category,
      status: item.json.status || 'ACTIVE',
      metadata,
    },
    pairedItem: item.pairedItem,
  };
});`;

for (const file of files) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const wf = Array.isArray(raw) ? raw[0] : raw;

  wf.nodes = wf.nodes.filter(
    (n) => !['Normalize Metadata Keys', 'Sync Bimbel'].includes(n.name),
  );

  wf.nodes.push(
    {
      parameters: { jsCode: normalizeCode },
      id: 'normalize-meta-001',
      name: 'Normalize Metadata Keys',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [1360, 1056],
    },
    {
      parameters: {
        method: 'POST',
        url: 'http://postgrest:3000/rpc/sync_bimbel_from_data_sekolah',
        sendHeaders: true,
        headerParameters: {
          parameters: [{ name: 'Content-Type', value: 'application/json' }],
        },
        sendBody: true,
        specifyBody: 'json',
        jsonBody:
          '={\n  \"p_drive_file_id\": \"{{ $(\'Download file\').first().json.id }}\"\n}',
        options: {},
      },
      id: 'sync-bimbel-001',
      name: 'Sync Bimbel',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.5,
      position: [2144, 1056],
      executeOnce: true,
      retryOnFail: true,
      maxTries: 3,
      waitBetweenTries: 2000,
    },
  );

  // Parse -> Normalize -> delete -> insert -> mark -> sync
  wf.connections['Parse String to JSON1'] = {
    main: [[{ node: 'Normalize Metadata Keys', type: 'main', index: 0 }]],
  };
  wf.connections['Normalize Metadata Keys'] = {
    main: [[{ node: 'HTTP Request5', type: 'main', index: 0 }]],
  };
  wf.connections['Mark Ingest Log'] = {
    main: [[{ node: 'Sync Bimbel', type: 'main', index: 0 }]],
  };

  const insertNode = wf.nodes.find((n) => n.name === 'HTTP Request');
  if (insertNode?.parameters?.jsonBody) {
    insertNode.parameters.jsonBody =
      "={{ $('Normalize Metadata Keys').item.json }}";
  }

  // Geser sedikit node di kanan agar tidak bertumpuk
  for (const n of wf.nodes) {
    if (n.name === 'HTTP Request5') n.position = [1584, 1056];
    if (n.name === 'HTTP Request') n.position = [1808, 1056];
    if (n.name === 'Mark Ingest Log') n.position = [2032, 1056];
  }

  fs.writeFileSync(file, JSON.stringify(raw, null, 2));
  console.log('updated:', file);
}
