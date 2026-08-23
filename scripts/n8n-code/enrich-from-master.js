const POSTGREST = 'http://postgrest:3000';

const RESERVED = new Set([
  'student', 'score', 'responses', 'response_count',
  'date', 'submitted_at', 'pengerjaan', 'assessment_type', 'paket',
  'subject', 'is_answer_key', 'sheet', 'meeting',
    'match_status', 'student_id', 'master_ref', 'field_source', 'field_conflict',
    'predicate', 'note', 'attendance',
  '_normalized', '_category', 'kunci', 'nama', 'nama_normalized',
  'jenis', 'id', 'label',
]);

// Sama dengan kamus Normalize Metadata Keys: sinonim → key baku.
// Bukan whitelist. Key di luar kamus tetap ditempel apa adanya (mis. asrama).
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

function normalizeName(value) {
  const text = String(value || '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
  return text || null;
}

function isFilled(value) {
  if (value === undefined || value === null) return false;
  if (typeof value === 'object') {
    if (Array.isArray(value)) return value.length > 0;
    return Object.keys(value).length > 0;
  }
  return String(value).trim() !== '';
}

function canonAttrKey(key) {
  const alias = normalizeKey(key);
  if (!alias) return '';
  return ALIAS[alias] || alias.replace(/\s+/g, '_');
}

function stampAttrs(metadata, attrs, extraSkip, source) {
  const next = { ...metadata };
  const skip = extraSkip ? new Set([...RESERVED, extraSkip, 'field_source', 'field_conflict']) : RESERVED;
  const fieldSource = { ...(next.field_source && typeof next.field_source === 'object' ? next.field_source : {}) };
  const fieldConflict = { ...(next.field_conflict && typeof next.field_conflict === 'object' ? next.field_conflict : {}) };

  for (const [rawKey, rawVal] of Object.entries(attrs || {})) {
    const key = canonAttrKey(rawKey);
    if (!key || skip.has(key) || !isFilled(rawVal)) continue;

    if (isFilled(next[key])) {
      const prev = fieldSource[key];
      if (
        source
        && prev
        && Number(prev.master_id) !== Number(source.id)
      ) {
        fieldConflict[key] = {
          kept: prev,
          skipped: { jenis: source.jenis, master_id: source.id },
        };
      }
      continue;
    }

    next[key] = rawVal;
    if (source) {
      fieldSource[key] = { jenis: source.jenis, master_id: source.id };
    }
  }

  if (Object.keys(fieldSource).length) next.field_source = fieldSource;
  else delete next.field_source;
  if (Object.keys(fieldConflict).length) next.field_conflict = fieldConflict;
  else delete next.field_conflict;
  return next;
}

function collectAtribut(metadata, lookupField) {
  const atribut = {};
  for (const [key, value] of Object.entries(metadata || {})) {
    const canon = canonAttrKey(key);
    if (!canon || RESERVED.has(canon) || canon === lookupField) continue;
    if (!isFilled(value)) continue;
    if (typeof value === 'object') continue;
    atribut[canon] = typeof value === 'string' ? value.trim() : value;
  }
  return atribut;
}

async function httpGet(url) {
  try {
    const rows = await this.helpers.httpRequest({
      method: 'GET',
      url,
      json: true,
    });
    return Array.isArray(rows) ? rows : [];
  } catch (err) {
    const msg = String(err.message || err);
    if (/404|does not exist|PGRST/i.test(msg)) return [];
    throw err;
  }
}

const contracts = await httpGet.call(
  this,
  `${POSTGREST}/enrich_contract?select=jenis,lookup_field`,
);
const masters = await httpGet.call(
  this,
  `${POSTGREST}/master_lookup?status=eq.ACTIVE&select=id,jenis,kunci,label,atribut`,
);

const byJenisKunci = new Map();
for (const row of masters) {
  const mapKey = `${row.jenis}::${row.kunci}`;
  byJenisKunci.set(mapKey, row);
}

const toUpsert = [];

const output = items.map((item) => {
  const json = { ...item.json };
  let metadata = { ...(json.metadata || {}) };
  const masterRef = { ...(metadata.master_ref || {}) };
  let anyLookup = false;
  let anyHit = false;

  for (const contract of contracts) {
    const field = contract.lookup_field;
    const jenis = contract.jenis;
    const lookupKey = normalizeName(metadata[field]);
    if (!lookupKey) continue;
    anyLookup = true;

    const atribut = collectAtribut(metadata, field);
    const isNilaiRow = isFilled(metadata.score) || Array.isArray(metadata.responses);
    if (Object.keys(atribut).length && (!isNilaiRow || jenis === 'siswa')) {
      toUpsert.push({
        jenis,
        kunci: lookupKey,
        label: String(metadata[field]).trim(),
        atribut,
        source_file: json.source_file || null,
        drive_file_id: json.drive_file_id || null,
      });
    }

    const master = byJenisKunci.get(`${jenis}::${lookupKey}`);
    if (!master) continue;
    anyHit = true;
    metadata = stampAttrs(metadata, master.atribut || {}, field, {
      jenis,
      id: master.id,
    });
    masterRef[jenis] = master.id;
  }

  if (!anyLookup) metadata.match_status = 'skipped';
  else metadata.match_status = anyHit ? 'matched' : 'unmatched';
  if (Object.keys(masterRef).length) metadata.master_ref = masterRef;
  json.metadata = metadata;
  return { json, pairedItem: item.pairedItem };
});

if (toUpsert.length) {
  const seen = new Set();
  const rows = [];
  for (const row of toUpsert) {
    const key = `${row.jenis}::${row.kunci}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
  }

  await this.helpers.httpRequest({
    method: 'POST',
    url: `${POSTGREST}/rpc/upsert_master_lookup_batch`,
    headers: { 'Content-Type': 'application/json' },
    body: { p_rows: rows },
    json: true,
  });
}

return output;
