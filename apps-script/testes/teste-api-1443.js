// 14.4.3 — leitura pela API do Sheets (09/12: cada chamada à planilha do CTA levava ~10 s).
// Uso: node teste-api-1443.js [relatorio.gs]   (com a 14.4.2 os casos A1, A3, A5 TÊM de falhar)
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


const zera = () => { Object.keys(props).forEach(k => delete props[k]); };
const rodar2 = () => { planilha.abrir = planilha.ler = 0; API_EST.chamadas = 0; return rodar(); };
const textoPlanilha = () => { const salvo = { ...props }; props.LEITURA_API = 'nao'; agora += 60000; const x = rodar2(); zera(); Object.assign(props, salvo); return x; };

// A1: caminho normal: 1 chamada à API, nenhuma chamada lenta à planilha, relatório certo
zera(); rows = base.map(r => r.slice());
agora += 60000; let x = rodar2();
ck(!x.err && x.conteudo.length === 2 && x.conteudo[0].texto === completo() && API_EST.chamadas === 1 && planilha.abrir === 0 && planilha.ler === 0,
   `A1 leitura completa pela API: ${API_EST.chamadas} chamada, ${planilha.abrir} abertura e ${planilha.ler} leituras da planilha, relatório certo`);
// A2: mesma resposta pela API e pelo caminho antigo, em vários cenários (bit a bit)
const cenarios = [['normal', () => {}], ['valor solto em H19011', () => { pad(19011); rows[19010][7] = '05:40'; }],
  ['obs vazia e colunas vazias no fim da linha', () => { for (let k = 1; k <= 20; k++) { const l = rows[rows.length - k]; l[16] = ''; l[15] = ''; l[14] = ''; } }],
  ['pendente antigo (âncora longe)', () => { const l = rows[rows.length - 600]; l[9] = l[10] = l[11] = ''; l[12] = 'AGUARDANDO'; }]];
for (const [nome, prep] of cenarios) {
  zera(); rows = base.map(r => r.slice()); prep();
  agora += 60000; const a = rodar2(); const viaApi = API_EST.chamadas;
  zera(); props.LEITURA_API = 'nao'; agora += 60000; const p = rodar2();
  ck(!a.err && !p.err && a.conteudo[0].texto === p.conteudo[0].texto && JSON.stringify(a.conteudo[0].itens) === JSON.stringify(p.conteudo[0].itens) && viaApi === 1 && API_EST.chamadas === 0,
     `A2 ${nome}: API e caminho antigo dão o mesmo relatório`);
}
// A3: API cai → segue pelo caminho antigo, relatório certo, falha contada e visível no verConsumo
zera(); rows = base.map(r => r.slice()); API_EST.falha = 403;
agora += 60000; x = rodar2(); API_EST.falha = 0;
let log = []; ctx.Logger.log = m => log.push(String(m)); ctx.verConsumo(); ctx.Logger.log = () => {};
ck(!x.err && x.conteudo.length === 2 && x.conteudo[0].texto === completo() && planilha.abrir === 1 && props.CONSUMO_API_FALHAS === '1' && /403/.test(props.API_ULTIMO_ERRO || '') && log.some(l => /falhas hoje: 1/.test(l) && /403/.test(l)),
   `A3 API caiu (403): relatório certo pelo caminho antigo, falha contada (${props.CONSUMO_API_FALHAS}) e mostrada no verConsumo`);
agora += 60000; rows[rows.length - 1] = rows[rows.length - 1].slice(); rows[rows.length - 1][16] = 'mudou'; props.ORIGEM_MOD = '0';
x = rodar2(); ck(!x.err && API_EST.chamadas === 1 && planilha.abrir === 0 && x.conteudo[0].texto.includes('mudou'), 'A3b API voltou: a leitura seguinte já é pela API');
// A4: cabeçalho mudou → mesmo aviso que o caminho antigo
zera(); rows = base.map(r => r.slice()); rows[0] = rows[0].slice(); rows[0][6] = 'INICIO';
agora += 60000; x = rodar2(); const eApi = x.erro[0];
zera(); props.LEITURA_API = 'nao'; agora += 60000; x = rodar2();
ck(eApi && eApi === x.erro[0], `A4 cabeçalho mudou: o mesmo aviso pelos dois caminhos ("${eApi}")`);
// A5: apagaram muitas linhas (memória diz fim 19000, planilha agora menor) → relê de mais cedo e acerta
zera(); rows = base.map(r => r.slice()); Object.assign(props, { VARREDURA_FIM: '19000', ANCORA: '18990', VARREDURA_DIA: hoje });
agora += 60000; x = rodar2();
ck(!x.err && x.conteudo.length === 2 && x.conteudo[0].texto === completo() && API_EST.chamadas === 2 && planilha.abrir === 0, `A5 planilha encolheu: relê pela API (${API_EST.chamadas} chamadas) e manda o relatório certo`);
// A6: linha inteira colada longe do fim → mesmo aviso da 14.4.2
zera(); rows = base.map(r => r.slice()); pad(19011); rows[19010] = base[base.length - 1].slice();
agora += 60000; x = rodar2(); ck(x.err && /linha solta na 19011/.test(x.erro[0]) && planilha.abrir === 0, `A6 linha inteira colada na 19011 pela API: avisa ("${x.erro[0]}")`);
// A7: LEITURA_API = nao → não chama a API
zera(); rows = base.map(r => r.slice()); props.LEITURA_API = 'nao';
agora += 60000; x = rodar2(); ck(!x.err && API_EST.chamadas === 0 && planilha.abrir === 1 && x.conteudo[0].texto === completo(), 'A7 LEITURA_API = nao: lê só pelo caminho antigo');
// A8: memória vazia (primeira execução) → lê a aba inteira pela API numa chamada
zera(); rows = base.map(r => r.slice());
agora += 60000; x = rodar2(); ck(!x.err && API_EST.chamadas === 1 && x.conteudo[0].texto === completo() && props.VARREDURA_FIM === String(base.length), `A8 primeira execução: 1 chamada, fim ${props.VARREDURA_FIM}`);
console.log(R.every(Boolean) ? `TUDO PASSOU ${R.length}/${R.length}` : `FALHOU ${R.filter(v => !v).length} de ${R.length}`);
