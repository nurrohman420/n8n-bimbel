const ALIAS = {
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
  campus: 'campus', kampus: 'campus', cabang: 'campus',
  'kampus cabang': 'campus', kampus_cabang: 'campus',
  date: 'date', tanggal: 'date', tgl: 'date', hari: 'date', timestamp: 'date',
  submitted_at: 'submitted_at', 'submitted at': 'submitted_at', waktu: 'submitted_at',
  predicate: 'predicate', predikat: 'predicate',
  note: 'note', catatan: 'note', keterangan: 'note', remark: 'note', remarks: 'note',
  paket: 'paket', 'paket soal': 'paket', package: 'paket',
  assessment_type: 'assessment_type', 'assessment type': 'assessment_type', jenis: 'assessment_type',
  is_answer_key: 'is_answer_key', jawaban: 'is_answer_key',
  responses: 'responses', response_count: 'response_count',
  sheet: 'sheet', _sheetname: 'sheet', sheetname: 'sheet', 'nama sheet': 'sheet',
  attendance: 'attendance', kehadiran: 'attendance', hadir: 'attendance',
  'status kehadiran': 'attendance', status_kehadiran: 'attendance', absen: 'attendance',
  presence: 'attendance',
};

function normalizeKey(key) {
  return String(key || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, ' ');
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
      extras[alias.replace(/\s+/g, '_')] = rawVal;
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
      category,
      source_file: item.json.source_file || null,
      drive_file_id: item.json.drive_file_id || null,
      status: item.json.status || 'ACTIVE',
      metadata,
    },
    pairedItem: item.pairedItem,
  };
});
