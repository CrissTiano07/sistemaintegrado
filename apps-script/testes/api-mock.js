// Simula a API do Google Sheets (values:batchGet, FORMATTED_VALUE) como a real responde:
// células vazias no fim da linha e linhas vazias no fim do trecho NÃO vêm; trecho vazio vem sem "values".
module.exports = (getRows, estado) => u => {
  estado.chamadas = (estado.chamadas || 0) + 1;
  if (estado.falha) return { getResponseCode: () => estado.falha, getContentText: () => '{"error":"falha simulada"}' };
  const rs = [...u.matchAll(/ranges=([^&]+)/g)].map(m => decodeURIComponent(m[1]).split('!')[1]);
  const rows = getRows();
  const vr = rs.map(r => {
    const m = r.match(/^A(\d+):Q(\d*)$/), a = +m[1], b = m[2] ? +m[2] : rows.length;
    const vals = rows.slice(a - 1, b).map(x => { const y = (x || []).slice(0, 17).map(v => String(v)); while (y.length && y[y.length - 1] === '') y.pop(); return y; });
    while (vals.length && !vals[vals.length - 1].length) vals.pop();
    return vals.length ? { range: r, values: vals } : { range: r };
  });
  return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ valueRanges: vr }) };
};
