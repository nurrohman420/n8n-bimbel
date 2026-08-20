const download = $('Download file').first().json;
const sourceFile = download.name || '';
const driveFileId = download.id || '';

function parseFilenameMeta(fileName) {
  const base = String(fileName || '').replace(/\.[^.]+$/, '');
  const meta = {
    assessment_type: null,
    subject: null,
    paket: null,
    is_answer_key: /jawaban/i.test(base),
  };

  const paketMatch = base.match(/paket\s*(\d+)/i);
  if (paketMatch) meta.paket = 'Paket ' + paketMatch[1];

  const tryoutMatch = base.match(/tryout\s+tka\s+(.+?)(?:\s+paket|\s*\(|$)/i);
  if (tryoutMatch) {
    meta.assessment_type = 'Tryout TKA';
    meta.subject = tryoutMatch[1].trim();
  } else if (/tryout/i.test(base)) {
    meta.assessment_type = 'Tryout';
    const beforePaket = base.split(/paket/i)[0] || base;
    const words = beforePaket.replace(/\(.*?\)/g, ' ').replace(/tryout/i, ' ').trim().split(/\s+/);
    const tail = words.filter((w) => w.length > 2 && !/^tka$/i.test(w));
    if (tail.length) meta.subject = tail.join(' ');
  }

  const subjects = [
    'Bahasa Indonesia', 'Matematika', 'Bahasa Inggris', 'B.inggris', 'English',
    'Fisika', 'Kimia', 'Biologi', 'IPA', 'IPS', 'PPKn', 'Sejarah', 'Geografi',
  ];
  if (!meta.subject) {
    for (const subject of subjects) {
      if (new RegExp(subject.replace('.', '\\.'), 'i').test(base)) {
        meta.subject = subject;
        break;
      }
    }
  }

  return meta;
}

function normalizeKey(key) {
  return String(key || '').replace(/^\uFEFF/, '').trim().toLowerCase();
}

function dataColumnCount(row) {
  return Object.keys(row || {}).filter((k) => !String(k).startsWith('_')).length;
}

function isFormResponseRow(row) {
  const keys = Object.keys(row || {}).map(normalizeKey);
  const hasTimestamp = keys.some((k) => k === 'timestamp' || k.startsWith('timestamp'));
  const hasScore = keys.includes('score');
  const hasNama = keys.includes('nama') || keys.includes('name');
  const sheetName = String(row._sheetName || '').toLowerCase();
  const wideSheet = dataColumnCount(row) >= 8;
  const formSheet = sheetName.includes('form responses');
  return formSheet || (hasTimestamp && hasScore && hasNama && wideSheet);
}

function formatDate(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const d = new Date(value);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return String(value).trim();
}

// Timestamp penuh dipakai untuk mengurutkan percobaan pengerjaan. Tanpa jam,
// dua submission pada hari yang sama tidak punya urutan yang stabil.
function formatTimestamp(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const d = new Date(value);
  if (!Number.isNaN(d.getTime())) return d.toISOString();
  return String(value).trim();
}

function questionNumber(header) {
  const numMatch = String(header || '').match(/^(\d+)\./);
  return numMatch ? Number(numMatch[1]) : null;
}

function questionKey(header, index) {
  const num = questionNumber(header);
  if (num !== null) return 'q' + num;
  return 'q_' + index;
}

function cleanQuestionHeader(header) {
  return String(header || '').replace(/^\uFEFF/, '').trim();
}

function stripLeadingNumber(text) {
  return String(text || '').replace(/^\s*\d+\.\s*/, '').trim();
}

function isBlankQuestion(text) {
  return stripLeadingNumber(text) === '';
}

function parseGridHeader(header) {
  const clean = cleanQuestionHeader(header);
  const match = clean.match(/^([\s\S]+?)\s*\[([^\[\]]+)\]\s*$/);
  if (!match) return null;
  return {
    question: match[1].trim(),
    item: match[2].trim(),
    groupKey: match[1].replace(/\s+/g, ' ').trim().toLowerCase(),
  };
}

function answerText(value) {
  if (Array.isArray(value)) return value.join(', ');
  if (value && typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

const fileMeta = parseFilenameMeta(sourceFile);
const rows = items.map((item) => item.json).filter((row) => !row._empty);

if (!rows.length) {
  return items.map((item) => ({
    json: { ...item.json },
    pairedItem: item.pairedItem,
  }));
}

const formLikeCount = rows.filter(isFormResponseRow).length;
const filenameHintsForm = /tryout|form response|google form/i.test(sourceFile);
const isFormResponse =
  formLikeCount >= Math.max(1, Math.floor(rows.length * 0.5))
  || (filenameHintsForm && formLikeCount > 0)
  || rows.some((row) => String(row._sheetName || '').toLowerCase().includes('form responses'));

if (!isFormResponse) {
  return items.map((item) => ({
    json: { ...item.json },
    pairedItem: item.pairedItem,
  }));
}

const CORE_KEYS = new Set([
  'timestamp', 'score', 'nama', 'name',
  'pengerjaan', 'pengerjaan ke', 'pengerjaan_ke', 'percobaan', 'attempt',
  '_sheetname', '_sourcefile', '_empty',
]);
const output = [];

for (const row of rows) {
  const entries = Object.entries(row);
  const getVal = (...names) => {
    for (const [key, value] of entries) {
      const nk = normalizeKey(key);
      if (names.includes(nk) && value !== null && value !== undefined && value !== '') return value;
    }
    return null;
  };

  const student = getVal('nama', 'name');
  const scoreRaw = getVal('score');
  const pengerjaanRaw = getVal('pengerjaan', 'pengerjaan ke', 'pengerjaan_ke', 'percobaan', 'attempt');
  let pengerjaanNum = null;
  if (typeof pengerjaanRaw === 'number' && Number.isFinite(pengerjaanRaw)) {
    pengerjaanNum = Math.trunc(pengerjaanRaw);
  } else if (pengerjaanRaw != null && pengerjaanRaw !== '') {
    const numMatch = String(pengerjaanRaw).match(/(\d+)/);
    if (numMatch) pengerjaanNum = Number(numMatch[1]);
  }
  let scoreNum = null;
  if (typeof scoreRaw === 'number') {
    scoreNum = scoreRaw;
  } else {
    const scoreText = String(scoreRaw || '').trim();
    const fractionMatch = scoreText.match(/^(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)/);
    const plainMatch = scoreText.match(/^(\d+(?:[.,]\d+)?)/);
    if (fractionMatch) {
      scoreNum = Number(fractionMatch[1].replace(',', '.'));
    } else if (plainMatch) {
      scoreNum = Number(plainMatch[1].replace(',', '.'));
    }
  }

  const responses = [];
  const gridCandidates = new Map();
  for (const [key, value] of entries) {
    const nk = normalizeKey(key);
    if (CORE_KEYS.has(nk) || nk.startsWith('_')) continue;
    const grid = parseGridHeader(key);
    if (!grid) continue;
    const group = gridCandidates.get(grid.groupKey) || [];
    group.push({ key, value, ...grid });
    gridCandidates.set(grid.groupKey, group);
  }

  // Tanda kurung siku baru dianggap grid jika setidaknya dua kolom memiliki
  // prefiks pertanyaan yang sama. Ini mencegah notasi matematika seperti [0, 1]
  // pada satu soal biasa ikut digabung.
  const gridGroups = new Map(
    [...gridCandidates.entries()].filter(([, group]) => group.length >= 2),
  );
  const processedGridGroups = new Set();
  let qIndex = 0;
  for (const [key, value] of entries) {
    const nk = normalizeKey(key);
    if (CORE_KEYS.has(nk) || nk.startsWith('_')) continue;

    const grid = parseGridHeader(key);
    const gridGroup = grid && gridGroups.get(grid.groupKey);
    if (gridGroup) {
      if (processedGridGroups.has(grid.groupKey)) continue;
      processedGridGroups.add(grid.groupKey);

      const answers = gridGroup
        .filter((entry) => entry.value !== null && entry.value !== undefined && entry.value !== '')
        .map((entry) => ({
          item: entry.item,
          answer: entry.value,
        }));
      if (!answers.length) continue;

      qIndex += 1;
      const gridNo = questionNumber(grid.question) ?? qIndex;
      const gridQuestion = stripLeadingNumber(grid.question);
      responses.push({
        no: gridNo,
        key: questionKey(grid.question, qIndex),
        question: gridQuestion || null,
        type: gridQuestion ? 'grid' : 'image',
        answers,
        // Ringkasan teks dipertahankan agar pembaca lama/RPC tetap kompatibel.
        answer: answers
          .map((entry) => `${entry.item} — ${answerText(entry.answer)}`)
          .join('\n'),
      });
      continue;
    }

    if (value === null || value === undefined || value === '') continue;
    qIndex += 1;
    const rawQuestion = cleanQuestionHeader(key);
    const question = stripLeadingNumber(rawQuestion);
    const blank = isBlankQuestion(rawQuestion);
    responses.push({
      no: questionNumber(key) ?? qIndex,
      key: questionKey(key, qIndex),
      question: blank ? null : question,
      type: blank ? 'image' : 'single',
      answer: value,
    });
  }

  output.push({
    json: {
      category: 'NILAI',
      source_file: sourceFile,
      drive_file_id: driveFileId,
      status: 'ACTIVE',
      metadata: {
        student: student ? String(student).trim() : null,
        score: Number.isFinite(scoreNum) ? scoreNum : scoreRaw,
        date: formatDate(getVal('timestamp')),
        submitted_at: formatTimestamp(getVal('timestamp')),
        subject: fileMeta.subject,
        paket: fileMeta.paket,
        assessment_type: fileMeta.assessment_type,
        is_answer_key: fileMeta.is_answer_key,
        pengerjaan: pengerjaanNum && pengerjaanNum > 0 ? pengerjaanNum : null,
        sheet: row._sheetName || null,
        response_count: responses.length,
        responses,
      },
    },
  });
}

return output;
