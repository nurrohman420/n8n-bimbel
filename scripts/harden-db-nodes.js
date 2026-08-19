/**
 * Node yang memanggil delete_file_data / file_ingest_log sebelumnya berjalan
 * sekali per item, sehingga satu file memicu puluhan panggilan bersamaan dan
 * menyebabkan deadlock di Postgres. Node tersebut cukup jalan sekali per file.
 */
const fs = require('fs');
const path = require('path');

const files = [
  path.join(__dirname, '..', 'workflows', 'Google-Drive-to-Bimbel-Sync.local.json'),
  path.join(__dirname, '..', 'data', 'files', 'Google-Drive-to-Bimbel-Sync.local.json'),
];

const runOnce = ['HTTP Request5', 'Delete Before PDF Embed', 'Mark Ingest Log', 'Mark Ingest Log PDF'];
const withRetry = [...runOnce, 'HTTP Request'];

for (const file of files) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const workflow = Array.isArray(raw) ? raw[0] : raw;

  for (const name of withRetry) {
    const node = workflow.nodes.find((candidate) => candidate.name === name);
    if (!node) throw new Error(`Node tidak ditemukan: ${name} (${file})`);

    node.retryOnFail = true;
    node.maxTries = 3;
    node.waitBetweenTries = 2000;

    if (runOnce.includes(name)) {
      node.executeOnce = true;
    }
  }

  fs.writeFileSync(file, JSON.stringify(raw, null, 2));
  console.log(`updated: ${file}`);
}
