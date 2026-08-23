// Cleanup DB saat file Drive trash / 404 (jalur Schedule Trigger).
const POSTGREST = 'http://postgrest:3000';
const srcItems = $('HTTP Request2').all();

const out = [];

for (const item of items) {
  let fileId = item.json.id || item.json.drive_file_id;

  if (!fileId && item.pairedItem) {
    const idx = item.pairedItem.item ?? 0;
    fileId = srcItems[idx]?.json?.drive_file_id;
  }

  if (!fileId) {
    continue;
  }

  await this.helpers.httpRequest({
    method: 'POST',
    url: `${POSTGREST}/rpc/delete_file_data`,
    headers: { 'Content-Type': 'application/json' },
    body: { target_file_id: fileId },
    json: true,
  });

  out.push({ json: { drive_file_id: fileId, cleaned: true } });
}

return out.length ? out : [{ json: { skipped: true, reason: 'no file id' } }];
