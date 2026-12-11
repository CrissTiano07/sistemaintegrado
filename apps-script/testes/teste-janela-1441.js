const API_EST = {}; let API; const fs = require('fs'), vm = require('vm');
const csv = fs.readFileSync('/home/claude/cta/espelho.csv', 'utf8');
function parse(s){const out=[];let row=[],f='',q=false;for(let i=0;i<s.length;i++){const c=s[i];if(q){if(c==='"'){if(s[i+1]==='"'){f+='"';i++}else q=false}else f+=c}else if(c==='"')q=true;else if(c===','){row.push(f);f=''}else if(c==='\n'){row.push(f);out.push(row);row=[];f=''}else if(c!=='\r')f+=c}if(f||row.length){row.push(f);out.push(row)}return out}
let rows = parse(csv).filter(r => r.length > 5).map(r => r.slice(0, 17));   // linha 1 = cabeçalho
let hoje = '28/10/2026', agora = 1e12, lidas = 0;
const props = {}, puts = [];
const sheet = { getLastRow: () => rows.length, getMaxRows: () => rows.length, getRange: (r, c, nr, nc) => ({ getDisplayValue: () => String((rows[r - 1] || [])[c - 1] || ''), getNextDataCell: () => { for (let k = r - 1; k >= 1; k--) if (String((rows[k - 1] || [])[c - 1] || '').trim()) return { getRow: () => k }; return { getRow: () => 1 }; }, getDisplayValues: () => { if (r > 1) lidas += nr; return rows.slice(r - 1, r - 1 + nr).map(x => x.slice(c - 1, c - 1 + nc)); } }) };
const ctx = { DriveApp: { getFileById: () => ({ getLastUpdated: () => new Date(1) }) }, Date: class extends Date { static now() { return agora; } }, SpreadsheetApp: { openById: () => ({ getSheetByName: () => sheet }), Direction: { UP: 'UP' } },
  Utilities: { formatDate: (d, tz, f) => f === 'yyyyMMdd' ? hoje.split('/').reverse().join('') : hoje, computeDigest: (a, t) => [t.length, ...[...t].slice(0, 400).map(c => c.charCodeAt(0))], base64Encode: x => x.join(','), DigestAlgorithm: {}, Charset: {} },
  PropertiesService: { getScriptProperties: () => ({ getProperties: () => ({...props}), getProperty: k => props[k] ?? null, setProperty: (k, v) => props[k] = v, setProperties: o => Object.assign(props, o), deleteProperty: k => delete props[k] }) },
  ScriptApp: { getOAuthToken: () => 't' }, Logger: { log: () => {} }, MailApp: { sendEmail() {} }, Session: { getEffectiveUser: () => ({ getEmail: () => 'x' }) },
  UrlFetchApp: { fetch: (u, o) => { if (/sheets\.googleapis/.test(u)) return API(u); if (/conteudo/.test(u)) puts.push(JSON.parse(o.payload).texto); return { getResponseCode: () => 200, getContentText: () => '' }; },
    fetchAll: rs => rs.map(() => ({ getResponseCode: () => 200 })) } };
API = require('./api-mock.js')(() => rows, API_EST); vm.createContext(ctx); vm.runInContext(fs.readFileSync(process.argv[2] || __dirname + '/../relatorio.gs', 'utf8'), ctx);
const R = []; const ck = (ok, d) => { R.push(ok); console.log(`${ok ? '✓' : '✗'} ${d}`); };
const completo = () => ctx.montarRelatorio(rows.slice(1), hoje).texto;
const rodar = () => { lidas = 0; const r = ctx._montarHoje(); ctx._mem().gravar(); return r; };   // 14.4.1: a memória é gravada no fim da execução
let r = rodar(); ck(r.texto === completo() && r.varredura, `1ª execução: varredura (${lidas} linhas) = relatório lendo a planilha inteira`);
agora += 60000; r = rodar(); ck(r.texto === completo() && !r.varredura, `minuto seguinte: leitura enxuta (${lidas} linhas, âncora na linha ${props.ANCORA}) = relatório completo`);
// pendência antiga: linha de 15/10 sem fim, 600 linhas atrás
const k = rows.length - 600; rows[k] = rows[k].slice(); rows[k][9] = ''; rows[k][10] = ''; rows[k][11] = ''; const quem = rows[k][0] + ' ' + rows[k][6];
agora += 61 * 60000; r = rodar(); ck(r.texto === completo() && r.texto.includes(`\t${rows[k][0]}\t`), `pendência antiga (${quem}) entra na varredura da hora (${lidas} linhas)`);
agora += 60000; r = rodar(); ck(r.texto === completo() && !r.varredura && lidas < 700, `e continua nas leituras enxutas (${lidas} linhas, âncora ${props.ANCORA})`);
// ela normaliza hoje: continua no relatório de hoje
rows[k][9] = hoje; rows[k][10] = '09:00'; agora += 60000; r = rodar(); ck(r.texto === completo() && r.texto.includes(`\t${rows[k][0]}\t`), `normalizou hoje: continua no relatório do dia (${lidas} linhas)`);
// alguém ordenou a planilha: a linha da âncora mudou → varredura na hora
const a = Number(props.ANCORA); [rows[a - 1], rows[a - 3]] = [rows[a - 3], rows[a - 1]]; agora += 60000; r = rodar();
ck(r.texto === completo() && r.varredura, `linhas trocadas de lugar: percebe e varre na hora (${lidas} linhas)`);
// virada do dia
hoje = '29/10/2026'; agora += 60000; r = rodar(); ck(r.varredura && r.texto === completo(), `virada do dia: varredura (${lidas} linhas) = relatório completo de 29/10`);
agora += 60000; r = rodar(); ck(!r.varredura && r.texto === completo(), `29/10 enxuto: ${lidas} linhas`);
const ontemFull = JSON.stringify(ctx._encerradosOntem(rows.slice(1), hoje));
ck(JSON.stringify(r.ontem) === ontemFull && r.ontem.some(x => /28\/10\/2026 09:00/.test(x.f)), `"normalizou ontem" (28/10): ${r.ontem.length} itens, igual à planilha inteira, inclui a pendência antiga fechada ontem`);
console.log(R.every(x => x) ? 'TUDO PASSOU' : 'FALHOU', `${R.filter(x => x).length}/${R.length}`);
