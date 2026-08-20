/**
 * Uji parser form response terhadap file Excel lokal.
 * node scripts/test-form-response-parser.js "path/to/file.xlsx"
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const filePath = process.argv[2] || path.join(process.env.USERPROFILE || '', 'Downloads', 'Tryout TKA Matematika Paket 1 (Jawaban).xlsx');

if (!fs.existsSync(filePath)) {
  console.error('File not found:', filePath);
  process.exit(1);
}

let XLSX;
try {
  XLSX = require('xlsx');
} catch {
  console.error('Install xlsx first: npm install xlsx --no-save');
  process.exit(1);
}

const buffer = fs.readFileSync(filePath);
const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true, dense: true });
const sourceFile = path.basename(filePath);
const sheetName = workbook.SheetNames[0];
const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], {
  defval: null,
  raw: false,
  dateNF: 'yyyy-mm-dd',
}).map((row) => ({ ...row, _sheetName: sheetName }));

const parserCode = fs.readFileSync(
  path.join(__dirname, 'n8n-code', 'parse-form-response.js'),
  'utf8',
);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const executeParser = new AsyncFunction('$', 'items', parserCode);

async function runParser(inputRows, fileName) {
  const download = { id: 'test-file-id', name: fileName };
  const $ = (nodeName) => {
    assert.strictEqual(nodeName, 'Download file');
    return { first: () => ({ json: download }) };
  };
  return executeParser($, inputRows.map((json) => ({ json })));
}

async function main() {
  const parsed = await runParser(rows, sourceFile);
  const first = parsed[0].json.metadata;
  const grids = first.responses.filter((response) => response.type === 'grid');

  assert.strictEqual(parsed.length, rows.length);
  assert.ok(first.student, 'student harus terisi');
  assert.ok(grids.length > 0, 'sample file harus menghasilkan minimal satu grid');
  assert.ok(grids.every((grid) => grid.answers.length >= 2));

  // Edge case: notasi matematika tunggal dengan [...] tidak boleh dianggap grid.
  const synthetic = await runParser([{
    Timestamp: '2026-08-20',
    Score: '80 / 100',
    Nama: 'Siswa Uji',
    '3. Pernyataan grid [Baris A]': 'Benar',
    '3. Pernyataan grid [Baris B]': 'Salah',
    '4. Nilai pada interval [0, 1] adalah ...': '0,5',
    '6.': 'C',
    _sheetName: 'Form Responses 1',
  }], 'Tryout TKA Matematika Paket 1.xlsx');
  const syntheticResponses = synthetic[0].json.metadata.responses;
  const syntheticGrid = syntheticResponses.find((response) => response.no === 3);
  const interval = syntheticResponses.find((response) => response.no === 4);

  assert.strictEqual(syntheticGrid.type, 'grid');
  assert.strictEqual(syntheticGrid.answers.length, 2);
  assert.doesNotMatch(syntheticGrid.question, /^\d+\./);
  assert.strictEqual(interval.type, 'single');
  assert.match(interval.question, /\[0, 1\]/);
  assert.doesNotMatch(interval.question, /^\d+\./);

  const imageRow = syntheticResponses.find((response) => response.no === 6);
  assert.strictEqual(imageRow.type, 'image');
  assert.strictEqual(imageRow.question, null);
  assert.strictEqual(imageRow.answer, 'C');

  const numberedInSample = first.responses.filter((response) => /^\d+\.\s/.test(response.question || ''));
  assert.strictEqual(numberedInSample.length, 0, 'teks soal tidak boleh diawali nomor');

  // Urutan percobaan bergantung pada jam submit, bukan hanya tanggal.
  assert.ok(first.submitted_at, 'submitted_at harus terisi');
  assert.ok(
    first.submitted_at.length > String(first.date).length,
    'submitted_at harus menyimpan jam, bukan hanya tanggal',
  );

  console.log('Student:', first.student);
  console.log('Score:', first.score);
  console.log('Logical responses saved:', first.responses.length);
  console.log('Grid questions:', grids.length);
  console.log('Sample grid:');
  console.log(JSON.stringify(grids[0], null, 2));
  console.log('PASS: grid digabung dan notasi matematika tunggal tetap aman');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
