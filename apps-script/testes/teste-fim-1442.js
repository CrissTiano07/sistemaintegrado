// 14.4.2 — fim da planilha pela coluna A. Caso real de 09/11: "05:40" solto em H19011, planilha na ~13877.
// Uso: node teste-fim-1442.js [relatorio.gs]   (com o da 14.4.1 os casos F1/F3 TÊM de falhar)
const API_EST = {}; let API; const fs = require('fs'), vm = require('vm');
const GS = process.argv[2] || __dirname + '/../relatorio.gs';
const csv = fs.readFileSync('/home/claude/cta/espelho.csv', 'utf8');
function parse(s){const out=[];let row=[],f='',q=false;for(let i=0;i<s.length;i++){const c=s[i];if(q){if(c==='"'){if(s[i+1]==='"'){f+='"';i++}else q=false}else f+=c}else if(c==='"')q=true;else if(c===','){row.push(f);f=''}else if(c==='\n'){row.push(f);out.push(row);row=[];f=''}else if(c!=='\r')f+=c}if(f||row.length){row.push(f);out.push(row)}return out}
const base = parse(csv).filter(r => r.length > 5).map(r => r.slice(0, 17));
const vazia = () => Array(17).fill('');
let rows, hm = '10:00', hoje = '28/10/2026', agora = 1e12, puts = [], fbFalha = false;
const props = {};
const cel = (r, c) => String((rows[r - 1] || [])[c - 1] || '');
const sheet = {
  getMaxRows: () => rows.length,
  getLastRow: () => { for (let r = rows.length; r >= 1; r--) if (rows[r - 1].some(x => String(x).trim())) return r; return 0; },
  getRange: (r, c, nr, nc) => ({
    getDisplayValues: () => rows.slice(r - 1, r - 1 + (nr || 1)).map(x => x.slice(c - 1, c - 1 + (nc || 1))),
    getDisplayValue: () => cel(r, c),
    getNextDataCell: () => { for (let k = r - 1; k >= 1; k--) if (cel(k, c).trim()) return { getRow: () => k }; return { getRow: () => 1 }; },
  }) };
const ctx = { DriveApp: { getFileById: () => ({ getLastUpdated: () => new Date(agora) }) }, Date: class extends Date { static now() { return agora; } },
  SpreadsheetApp: { openById: () => ({ getSheetByName: () => sheet }), Direction: { UP: 'UP' } },
  Utilities: { formatDate: (d, tz, f) => f === 'yyyyMMdd' ? hoje.split('/').reverse().join('') : f === 'HH:mm' ? hm : hoje, computeDigest: (a, t) => [t.length, ...[...t].map(c => c.charCodeAt(0))], base64Encode: x => x.join(','), DigestAlgorithm: {}, Charset: {} },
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

// F1: "05:40" solto em H19011 (como em 09/11)
rows = base.map(r => r.slice()); pad(19011); rows[19010][7] = '05:40';
let x = rodar();
ck(!x.err && x.conteudo.length === 2 && x.conteudo[0].texto === completo(), `F1 valor solto em H19011 (planilha na ${base.length}): relatório completo e certo nos 2 bancos`);
ck(Number(props.ANCORA) <= base.length, `F1 âncora dentro da planilha (${props.ANCORA}), não na 19011`);
// F2: depois disso, o minuto seguinte segue certo (leitura enxuta)
agora += 60000; rows[base.length - 1] = rows[base.length - 1].slice(); rows[base.length - 1][16] = 'obs nova';
x = rodar(); ck(!x.err && x.conteudo.length === 2 && x.conteudo[0].texto.includes('obs nova'), 'F2 mudança seguinte chega (enxuta, com o valor solto ainda lá)');
// F3: memória herdada do defeito (ANCORA 19011, marca vazia) → primeira execução da 14.4.2 já acerta
Object.keys(props).forEach(k => delete props[k]);
Object.assign(props, { ANCORA: '19011', ANCORA_MARCA: '', VARREDURA_DIA: hoje, VARREDURA_FIM: '19011', VARREDURA_TS: String(agora), ASSINATURA_0: 'vazio', ASSINATURA_1: 'vazio', ASSINATURA_ATUAL: 'vazio', LEITURA_TS: String(agora - 60000), LEITURA_DIA: hoje, ORIGEM_MOD: '1' });
agora += 60000; x = rodar(); ck(!x.err && x.conteudo.length === 2 && x.conteudo[0].texto === ctx.montarRelatorio(rows.slice(1, base.length), hoje).texto && x.conteudo[0].texto.includes('obs nova'), 'F3 com a memória do dia 09/11 (âncora 19011): primeira execução já manda o relatório certo');
// F4: valor solto NA COLUNA A (19011) → não manda relatório vazio: avisa
Object.keys(props).forEach(k => delete props[k]); rows = base.map(r => r.slice()); pad(19011); rows[19010][0] = 'x';
agora += 60000; x = rodar(); ck(x.err && x.conteudo.length === 0 && x.erro.length === 2 && /linha solta na 19011/.test(x.erro[0]), `F4 valor solto na coluna A: avisa o NIT nos 2 bancos ("${x.erro[0]}"), nada de relatório vazio`);
// F4b: LINHA INTEIRA colada longe do fim (código + data válidos em 19011): antes daria relatório só com ela, calado
Object.keys(props).forEach(k => delete props[k]); rows = base.map(r => r.slice()); pad(19011); rows[19010] = base[base.length - 1].slice();
agora += 60000; x = rodar(); ck(x.err && x.conteudo.length === 0 && x.erro.length === 2 && /linha solta na 19011/.test(x.erro[0]), `F4b linha inteira colada na 19011: avisa ("${x.erro[0]}"), não manda relatório só com ela`);
// F4c: apagaram a linha solta → volta sozinho, sem erro, relatório certo
rows = base.map(r => r.slice()); agora += 60000; x = rodar(); ck(!x.err && x.conteudo.length === 2 && x.conteudo[0].texto === completo() && puts.some(p => /\/erro\.json/.test(p.u)), 'F4c tiraram a linha solta: na execução seguinte apaga o aviso e manda o relatório certo');
// F5: coluna A vazia: aviso, sem quebrar
Object.keys(props).forEach(k => delete props[k]); rows = [base[0], ...Array(50).fill(0).map(vazia)];
agora += 60000; x = rodar(); ck(x.err && x.erro.length === 2 && /SCN/.test(x.erro[0]), `F5 coluna A vazia: aviso claro ("${x.erro[0]}")`);
// F6: sem nada solto: igual a antes
Object.keys(props).forEach(k => delete props[k]); rows = base.map(r => r.slice());
agora += 60000; x = rodar(); ck(!x.err && x.conteudo[0].texto === completo(), 'F6 planilha normal: mesmo relatório de sempre');
// F7: aviso do intervalo recusado pelo banco → não dá por avisado e tenta de novo
props.INTERVALO_NOITE = 'sim'; props.INTERVALO_AVISADO = '1'; hm = '22:00'; fbFalha = true;
agora += 60000; rodar(); const marcou = props.INTERVALO_AVISADO;
fbFalha = false; agora += 60000; x = rodar(); const tentou = puts.some(p => /intervaloMin/.test(p.u));
ck(marcou === '1' && tentou && props.INTERVALO_AVISADO === '5', `F7 banco recusou o aviso do intervalo: não marca como avisado (${marcou}) e reenvia na próxima (${props.INTERVALO_AVISADO})`);
console.log(R.every(Boolean) ? `TUDO PASSOU ${R.length}/${R.length}` : `FALHOU ${R.filter(v => !v).length} de ${R.length}`);
