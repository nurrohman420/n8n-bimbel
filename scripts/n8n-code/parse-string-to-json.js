// Mengambil output teks mentah dari LLM Chain
let rawText = $input.first().json.text || $input.first().json.output || '';

// 1. Bersihkan markdown code block & whitespace
rawText = rawText.replace(/```json/gi, '').replace(/```/g, '').trim();

// 2. Bersihkan karakter tak kasat mata / invalid control characters
rawText = rawText.replace(/[\u0000-\u001F\u007F-\u009F]/g, '');

// 3. Perbaiki trailing commas (misal: {"a": 1,})
rawText = rawText.replace(/,\s*([\]}])/g, '$1');

if (rawText.length > 80000 || (/Form Responses|"score"\s*:/i.test(rawText) && rawText.length > 20000)) {
  throw new Error(
    'Output LLM terlalu besar / mirip tryout Google Forms. File tryout harus lewat node Parse Form Response (bukan LLM). Import ulang workflow lalu pastikan alur: Extract All Sheets → Parse Form Response → Route Form Response → Normalize Metadata Keys.',
  );
}

let parsedData = [];

try {
  parsedData = JSON.parse(rawText);
} catch (e) {
  try {
    let fixedText = rawText;
    if (!fixedText.endsWith(']') && !fixedText.endsWith('}')) {
      const openBrackets = (fixedText.match(/\[/g) || []).length;
      const closeBrackets = (fixedText.match(/\]/g) || []).length;
      const openCurly = (fixedText.match(/\{/g) || []).length;
      const closeCurly = (fixedText.match(/\}/g) || []).length;
      fixedText = fixedText.replace(/,\s*$/, '');
      for (let i = 0; i < openCurly - closeCurly; i++) fixedText += '}';
      for (let i = 0; i < openBrackets - closeBrackets; i++) fixedText += ']';
    }
    parsedData = JSON.parse(fixedText);
  } catch (err) {
    throw new Error(
      'Gagal memparsing JSON dari LLM. Output LLM tidak valid pada posisi karakter. Error: '
        + e.message
        + '. Jika ini file tryout Google Forms, jangan lewat LLM — gunakan Parse Form Response.',
    );
  }
}

if (!Array.isArray(parsedData)) {
  parsedData = [parsedData];
}

return parsedData.map((item) => ({
  json: {
    ...item,
    status: item.status || 'ACTIVE',
    category: item.category || 'NILAI',
  },
}));
