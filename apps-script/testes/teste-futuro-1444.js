// 14.4.4 — fim no futuro (10/12: 818 com fim 12/12 no dia 10/12 virava pendente calado).
// Uso: node teste-futuro-1444.js [relatorio.gs]   (com a 14.4.3 o FT1 TEM de falhar)
const API_EST = {}; let API; const fs = require('fs'), vm = require('vm');
const GS = process.argv[2] || __dirname + '/../relatorio.gs';
const csv = fs.readFileSync('/home/claude/cta/espelho.csv', 'utf8');
function parse(s){const out=[];let row=[],f='',q=false;for(let i=0;i<s.length;i++){const c=s[i];if(q){if(c==='"'){if(s[i+1]==='"'){f+='"';i++}else q=false}else f+=c}else if(c==='"')q=true;else if(c===','){row.push(f);f=''}else if(c==='\n'){row.push(f);out.push(row);row=[];f=''}else if(c!=='\r')f+=c}if(f||row.length){row.push(f);out.push(row)}return out}
const base = parse(csv).filter(r => r.length > 5).map(r => r.slice(0, 17));
const vazia = () => Array(17).fill('');
let rows, hm = '10:00', hoje = '28/10/2026', agora = 1e12, puts = [], fbFalha = false;
const props = {}; const planilha = { abrir: 0, ler: 0 };
const cel = (r, c) => String((rows[r - 1] || [])[c - 1] || '');
const sheet = {
  getMaxRows: () => rows.length,
  getLastRow: () => { for (let r = rows.length; r >= 1; r--) if (rows[r - 1].some(x => String(x).trim())) return r; return 0; },
  getRange: (r, c, nr, nc) => (planilha.ler++, {
    getDisplayValues: () => rows.slice(r - 1, r - 1 + (nr || 1)).map(x => x.slice(c - 1, c - 1 + (nc || 1))),
    getDisplayValue: () => cel(r, c),
    getNextDataCell: () => { for (let k = r - 1; k >= 1; k--) if (cel(k, c).trim()) return { getRow: () => k }; return { getRow: () => 1 }; },
  }) };
const ctx = { DriveApp: { getFileById: () => ({ getLastUpdated: () => new Date(agora) }) }, Date: class extends Date { static now() { return agora; } },
  SpreadsheetApp: { openById: () => (planilha.abrir++, { getSheetByName: () => sheet }), Direction: { UP: 'UP' } },
  Utilities: { formatDate: (d, tz, f) => f === 'yyyyMMdd' ? hoje.split('/').reverse().join('') : f === 'yyyyMMddHHmm' ? hoje.split('/').reverse().join('') + hm.replace(':', '') : f === 'HH:mm' ? hm : hoje, computeDigest: (a, t) => [t.length, ...[...t].map(c => c.charCodeAt(0))], base64Encode: x => x.join(','), DigestAlgorithm: {}, Charset: {} },
  PropertiesService: { getScriptProperties: () => ({ getProperties: () => ({ ...props }), setProperties: o => Object.assign(props, o), deleteProperty: k => delete props[k] }) },
  ScriptApp: { getOAuthToken: () => 't', getProjectTriggers: () => [], deleteTrigger() {}, newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create() {} }) }) }) },
  Logger: { log: () => {} }, MailApp: { sendEmail() {} }, Session: { getEffectiveUser: () => ({ getEmail: () => 'x' }) },
  UrlFetchApp: { fetch: (u, o) => { if (/sheets\.googleapis/.test(u)) return API(u); if (fbFalha && /intervaloMin/.test(u)) return { getResponseCode: () => 401, getContentText: () => 'negado' };
      puts.push({ u, d: o.payload ? JSON.parse(o.payload) : null }); return { getResponseCode: () => 200, getContentText: () => '' }; },
    fetchAll: rs => rs.map(() => ({ getResponseCode: () => 200 })) } };
API = require('./api-mock.js')(() => rows, API_EST); vm.createContext(ctx); vm.runInContext(fs.readFileSync(GS, 'utf8'), ctx);
const R = []; const ck = (ok, d) => { R.push(!!ok); console.log(`${ok ? '✓' : '✗'} ${d}`); };
const completo = () => ctx.montarRelatorio(base.slice(1), hoje).texto;
const rodar = () => { puts = []; let err = null; try { ctx.atualizarRelatorio(); } catch (e) { err = e.message; } return { err, conteudo: puts.filter(p => /conteudo/.test(p.u)).map(p => p.d), erro: puts.filter(p => /\/erro\.json/.test(p.u)).map(p => p.d) }; };
const pad = n => { while (rows.length < n) rows.push(vazia()); };


const zera = () => { Object.keys(props).forEach(k => delete props[k]); };
const rodar2 = () => { planilha.abrir = planilha.ler = 0; API_EST.chamadas = 0; return rodar(); };
const textoPlanilha = () => { const salvo = { ...props }; props.LEITURA_API = 'nao'; agora += 60000; const x = rodar2(); zera(); Object.assign(props, salvo); return x; };


const ult = base[base.length - 1];
const linha = (scn, ini, fim) => { const l = ult.slice(); l[0] = scn; l[6] = ini.split(' ')[0]; l[7] = ini.split(' ')[1]; const [df, hf] = (fim || ' ').split(' '); l[9] = df || ''; l[10] = hf || ''; l[11] = fim || ''; l[12] = fim ? 'NORMALIZADO' : 'AGUARDANDO'; return l; };
// FT1: 818 normalizado com fim no futuro (30/10 17:06; agora 28/10 19:00) → vai normalizado, não pendente
zera(); hm = '19:00'; rows = [...base.map(r => r.slice()), linha('8188', '28/10/2026 12:55', '30/10/2026 17:06')];
agora += 60000; let x = rodar();
const it = x.conteudo.length ? (x.conteudo[0].itens || []).find(i => i.c === '8188') : null;
ck(!x.err && it && it.f === '30/10/2026 17:06', `FT1 fim no futuro: vai normalizado como a fonte digitou (${it ? 'fim ' + (it.f || 'nenhum — virou pendente') : 'não veio'})`);
// FT2: relatório de ONTEM com fim de hoje cedo (já passou) continua pendente naquele dia (regra antiga, intacta)
const r = ctx.montarRelatorio([linha('8189', '27/10/2026 22:00', '28/10/2026 01:30')], '27/10/2026', undefined, '202610281900');
ck(r.pendentes === 1 && r.normalizados === 0, `FT2 relatório de 27/10, fim 28/10 01:30 (já passou): continua pendente em 27/10 (${r.pendentes} pend.)`);
// FT3: fim mais tarde hoje mas ainda no futuro (19:40 com agora 19:00): normalizado (fim dentro do dia, como sempre foi)
const r3 = ctx.montarRelatorio([linha('8190', '28/10/2026 12:00', '28/10/2026 19:40')], '28/10/2026', undefined, '202610281900');
ck(r3.normalizados === 1, `FT3 fim hoje 19:40 (agora 19:00): normalizado, como sempre`);
// FT4: sem "agora" (chamada antiga): comportamento antigo preservado
const r4 = ctx.montarRelatorio([linha('8191', '28/10/2026 12:55', '30/10/2026 17:06')], '28/10/2026');
ck(r4.pendentes === 1, `FT4 sem "agora": como antes (${r4.pendentes} pend.)`);
console.log(R.every(Boolean) ? `TUDO PASSOU ${R.length}/${R.length}` : `FALHOU ${R.filter(v => !v).length} de ${R.length}`);
