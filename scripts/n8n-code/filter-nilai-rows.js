function isFilled(value) {
  if (value === undefined || value === null) return false;
  if (typeof value === 'object') {
    if (Array.isArray(value)) return value.length > 0;
    return Object.keys(value).length > 0;
  }
  return String(value).trim() !== '';
}

function isMasterProfileRow(metadata) {
  if (!metadata?.student) return false;
  if (isFilled(metadata.score)) return false;
  if (Array.isArray(metadata.responses) && metadata.responses.length > 0) return false;
  return true;
}

// Baris profil master (nama + kelompok/kampus, tanpa skor/jawaban) hanya ke master_lookup.
return items.filter((item) => !isMasterProfileRow(item.json.metadata));
