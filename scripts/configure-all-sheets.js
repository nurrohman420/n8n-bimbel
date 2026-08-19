const fs = require('fs');
const path = require('path');

const files = [
  path.join(__dirname, '..', 'workflows', 'Google-Drive-to-Bimbel-Sync.local.json'),
  path.join(__dirname, '..', 'data', 'files', 'Google-Drive-to-Bimbel-Sync.local.json'),
];

const jsCode = `const XLSX = require('xlsx');
const output = [];

for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
  const item = items[itemIndex];
  if (!item.binary?.data) {
    throw new Error(\`Binary Excel tidak ditemukan pada item \${itemIndex + 1}. Pastikan Download file menghasilkan binary.data.\`);
  }

  const buffer = await this.helpers.getBinaryDataBuffer(itemIndex, 'data');
  const workbook = XLSX.read(buffer, {
    type: 'buffer',
    cellDates: true,
    dense: true,
  });

  if (!workbook.SheetNames.length) {
    throw new Error(\`Workbook \${item.json.name || itemIndex + 1} tidak memiliki sheet.\`);
  }

  for (const sheetName of workbook.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], {
      defval: null,
      raw: false,
      dateNF: 'yyyy-mm-dd',
    });

    if (!rows.length) {
      output.push({
        json: {
          _sheetName: sheetName,
          _sourceFile: item.json.name || item.binary.data.fileName || null,
          _empty: true,
        },
        pairedItem: { item: itemIndex },
      });
      continue;
    }

    for (const row of rows) {
      const clean = {};
      for (const [key, value] of Object.entries(row)) {
        clean[key.replace(/^\\uFEFF/, '').trim()] = value;
      }

      output.push({
        json: {
          ...clean,
          _sheetName: sheetName,
          _sourceFile: item.json.name || item.binary.data.fileName || null,
        },
        pairedItem: { item: itemIndex },
      });
    }
  }
}

return output;`;

for (const file of files) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const workflow = Array.isArray(raw) ? raw[0] : raw;
  const node = workflow.nodes.find((candidate) => candidate.name === 'Extract All Sheets');

  if (!node) {
    throw new Error(`Node Extract All Sheets tidak ditemukan: ${file}`);
  }

  node.parameters.jsCode = jsCode;
  node.type = 'n8n-nodes-base.code';
  node.typeVersion = 2;

  fs.writeFileSync(file, JSON.stringify(raw, null, 2));
  console.log(`updated: ${file}`);
}
