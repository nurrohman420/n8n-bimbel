const fileId = $('Download file').first().json.id;
if (!fileId) {
  throw new Error('drive file id kosong');
}

await this.helpers.httpRequest({
  method: 'POST',
  url: 'http://postgrest:3000/rpc/delete_file_data',
  headers: { 'Content-Type': 'application/json' },
  body: { target_file_id: fileId },
  json: true,
});

// Teruskan semua baris normalisasi ke node insert (jangan ganti dengan response RPC).
return items;
