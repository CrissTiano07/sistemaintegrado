// Bateria 14.4 — leitura leve do script do relatório (planilha do CTA real, 13.739 linhas, simulada)
const API_EST = {}; let API; const fs = require('fs'), vm = require('vm');
const GS = process.argv[2] || __dirname + '/relatorio.gs';
const csv = fs.readFileSync('/home/claude/cta/espelho.csv', 'utf8');
function parse(s){const out=[];let row=[],f='',q=false;for(let i=0;i<s.length;i++){const c=s[i];if(q){if(c==='"'){if(s[i+1]==='"'){f+='"';i++}else q=false}else f+=c}else if(c==='"')q=true;else if(c===','){row.push(f);f=''}else if(c==='\n'){row.push(f);out.push(row);row=[];f=''}else if(c!=='\r')f+=c}if(f||row.length){row.push(f);out.push(row)}return out}
let rows = parse(csv).filter(r => r.length > 5).map(r => r.slice(0, 17));
let idasMem = 0, gatilhos = [], hora = '10:00';
let hoje = '28/10/2026', agora = 1e12, lidas = 0, mod = 5000, driveFalha = false, fbFalha = null;
const props = {}, puts = [], vivos = [], logs = [], intervalos = [];
const sheet = { getLastRow: () => rows.length, getMaxRows: () => rows.length, getRange: (r, c, nr, nc) => ({ getDisplayValue: () => String((rows[r - 1] || [])[c - 1] || ''), getNextDataCell: () => { for (let k = r - 1; k >= 1; k--) if (String((rows[k - 1] || [])[c - 1] || '').trim()) return { getRow: () => k }; return { getRow: () => 1 }; }, getDisplayValues: () => { lidas += nr; return rows.slice(r - 1, r - 1 + nr).map(x => x.slice(c - 1, c - 1 + nc)); } }) };
const ctx = { Date: class extends Date { constructor(...a) { a.length ? super(...a) : super(agora); } static now() { return agora; } },
  SpreadsheetApp: { openById: () => ({ getSheetByName: () => sheet }), Direction: { UP: 'UP' } },
  DriveApp: { getFileById: () => { if (driveFalha) throw new Error('drive fora'); return { getLastUpdated: () => new Date(mod) }; } },
  Utilities: { formatDate: (d, tz, f) => f === 'yyyyMMdd' ? hoje.split('/').reverse().join('') : f === 'HH:mm' ? hora : hoje, computeDigest: (a, t) => { let h = 0; for (const c of t) h = (h * 31 + c.charCodeAt(0)) | 0; return [h, t.length]; }, base64Encode: x => x.join(','), DigestAlgorithm: {}, Charset: {} },
  PropertiesService: { getScriptProperties: () => ({ getProperties: () => { idasMem++; return { ...props }; }, getProperty: k => { idasMem++; return props[k] ?? null; }, setProperty: (k, v) => { idasMem++; props[k] = String(v); }, setProperties: o => { idasMem++; for (const k in o) props[k] = String(o[k]); }, deleteProperty: k => { idasMem++; delete props[k]; } }) },
  ScriptApp: { getOAuthToken: () => 't', getProjectTriggers: () => gatilhos.map(m => ({ getHandlerFunction: () => 'atualizarRelatorio', m })), deleteTrigger: t => { gatilhos = gatilhos.filter(x => x !== t.m); }, newTrigger: () => ({ timeBased: () => ({ everyMinutes: m => ({ create: () => { gatilhos.push(m); } }) }) }) }, Logger: { log: m => logs.push(m) }, MailApp: { sendEmail() {} }, Session: { getEffectiveUser: () => ({ getEmail: () => 'x' }) },
  UrlFetchApp: { fetch: (u, o) => { if (/sheets\.googleapis/.test(u)) { const r = API(u); try { (JSON.parse(r.getContentText()).valueRanges || []).forEach(v => lidas += (v.values || []).length); } catch (e) {} return r; } const base = u.split('/fonte_planilha')[0]; if (fbFalha && u.startsWith(fbFalha)) return { getResponseCode: () => 500, getContentText: () => 'x' };
      if (/intervaloMin/.test(u)) intervalos.push(JSON.parse(o.payload));
      if (/conteudo/.test(u)) puts.push({ base, texto: JSON.parse(o.payload).texto }); return { getResponseCode: () => 200, getContentText: () => '' }; },
    fetchAll: rs => rs.map(r => { vivos.push(r.url.split('/fonte_planilha')[0]); return { getResponseCode: () => 200 }; }) } };
API = require('./api-mock.js')(() => rows, API_EST); vm.createContext(ctx); vm.runInContext(fs.readFileSync(GS, 'utf8'), ctx);
const R = []; const ck = (ok, d) => { R.push(!!ok); console.log(`${ok ? '✓' : '✗'} ${d}`); };
const P = 'https://nit-operacional-default-rtdb.firebaseio.com', H = 'https://nit-homologacao-default-rtdb.firebaseio.com';
const rodar = () => { lidas = 0; puts.length = 0; vivos.length = 0; let erro = null; try { ctx.atualizarRelatorio(); } catch (e) { erro = e.message; } return { lidas, puts: puts.slice(), vivos: vivos.slice(), erro }; };
const min = n => { agora += n * 60000; };
const completo = () => ctx.montarRelatorio(rows.slice(1), hoje).texto;

let x = rodar();
ck(x.lidas > 0 && x.puts.length === 2 && x.vivos.length === 2 && x.puts[0].texto === completo(), `L1 1ª execução: leitura completa (${x.lidas} linhas), envia aos 2 bancos, sinal de vida nos 2`);
min(1); x = rodar();
ck(x.lidas === 0 && x.puts.length === 0 && x.vivos.length === 2 && !x.erro, `L2 nada mudou: não lê a planilha (${x.lidas} linhas), não reenvia, sinal de vida nos 2`);
min(1); x = rodar(); min(1); const y = rodar();
ck(x.lidas === 0 && y.lidas === 0, 'L3 continua leve enquanto nada muda');
// TCT altera a planilha: muda a hora de alteração
const k = rows.length - 3; rows[k] = rows[k].slice(); rows[k][9] = hoje; rows[k][10] = '10:00'; mod += 1000;
min(1); x = rodar();
ck(x.lidas > 0 && x.puts.length === 2 && x.puts[0].texto === completo(), `L4 planilha mudou: lê (${x.lidas} linhas) e envia o relatório novo no mesmo minuto`);
min(1); x = rodar(); ck(x.lidas === 0, 'L5 depois de enviar, volta ao leve');
// mudança sem a hora de alteração atualizar (atraso do Google): a leitura de segurança pega em até 5 min
const k2 = rows.length - 5; rows[k2] = rows[k2].slice(); rows[k2][16] = 'obs nova sem hora'; let pego = null;
for (let m = 1; m <= 16; m++) { min(1); x = rodar(); if (x.puts.length) { pego = m; break; } }
ck(pego && pego <= 15 && Number(props.CONSUMO_PERDAS) === 1, `L6 Google atrasou a hora de alteração: a leitura de segurança pega em ${pego} min e conta 1 "perda" (${props.CONSUMO_PERDAS})`);
// virada do dia sem mudança na planilha
hoje = '29/10/2026'; min(1); x = rodar();
ck(x.lidas > 0 && x.puts.length === 2 && x.puts[0].texto === completo(), 'L7 virada do dia: lê e manda o relatório de 29/10 mesmo sem mudança na planilha');
// Drive fora: lê tudo (nunca esconde mudança)
driveFalha = true; min(1); x = rodar();
ck(x.lidas > 0 && !x.erro, 'L8 hora de alteração indisponível: faz a leitura completa');
driveFalha = false; min(1); rodar(); min(1); x = rodar(); ck(x.lidas === 0, 'L8b Drive voltou: volta ao leve');
// um banco falha ao receber o relatório: o próximo minuto relê e reenvia (não fica preso no leve)
rows[k][9] = ''; rows[k][10] = ''; rows[k][11] = ''; mod += 1000; fbFalha = H; min(1); x = rodar();   // reabriu: volta a ser pendente de hoje
ck(x.erro && /homologacao/.test(x.erro) && x.puts.length === 1, `L9 homologação falhou ao receber: erro registrado, produção recebeu`);
fbFalha = null; min(1); x = rodar();
ck(x.lidas > 0 && x.puts.length === 1 && x.puts[0].base === H, 'L9b minuto seguinte: relê e reenvia só para quem faltou');
min(1); x = rodar(); ck(x.lidas === 0, 'L9c tudo em dia: volta ao leve');
// desligar pela propriedade
props.LEITURA_LEVE = 'nao'; min(1); x = rodar(); ck(x.lidas > 0, 'L10 LEITURA_LEVE = nao: volta a ler todo minuto (comportamento da 14.2)');
delete props.LEITURA_LEVE; min(1); rodar(); min(1); x = rodar(); ck(x.lidas === 0, 'L10b religou: leve de novo');
// formato da planilha mudou: continua avisando (sem sinal de vida), não entra no leve
const cab = rows[0]; rows[0] = cab.slice(); rows[0][5] = 'MOTIVO'; mod += 1000; min(1); x = rodar();   // mexer no cabeçalho muda a hora de alteração
const z = (min(1), rodar());
ck(x.erro && /FORMATO/.test(x.erro) && x.vivos.length === 0 && z.lidas >= 0 && /FORMATO/.test(z.erro || ''), 'L11 planilha mudou de formato: erro a cada minuto, sem sinal de vida (o NIT mostra a faixa)');
rows[0] = cab; mod += 1000; min(1); x = rodar(); ck(!x.erro && x.vivos.length === 2, 'L11b formato voltou: volta a funcionar');
// economia num dia: 1440 execuções com ~20 mudanças/dia
const antes = Number(props.CONSUMO_COMPLETA_N || 0) + Number(props.CONSUMO_LEVE_N || 0);
hoje = '30/10/2026'; let comp = 0, leve = 0;
for (let m = 0; m < 1440; m++) { if (m % 72 === 0) { mod += 1000; } min(1); const r = rodar(); if (r.lidas) comp++; else leve++; }
ck(leve > 1300 && comp < 130, `L12 dia simulado (1440 execuções, 20 mudanças): ${comp} leituras completas, ${leve} leves`);
// ── 14.4.1
idasMem = 0; min(1); x = rodar();
ck(x.lidas === 0 && idasMem <= 3, `M1 leitura leve: memória do script em ${idasMem} idas (1 leitura + 1 gravação; antes eram dezenas)`);
idasMem = 0; mod += 1000; min(1); x = rodar();
ck(x.lidas > 0 && idasMem <= 3, `M2 leitura completa: memória em ${idasMem} idas`);
const sv = []; ctx.verConsumo(); const vc = logs.slice(-6).join(' | ');
ck(/tempo médio por etapa/.test(vc) && /drive \d/.test(vc) && /vida \d/.test(vc), `M3 verConsumo mostra o tempo de cada etapa: ${vc.slice(vc.indexOf('tempo médio'), vc.indexOf('tempo médio') + 110)}`);
// camada 2: desligada por padrão — fica em 1 min fora do turno
gatilhos = [1]; props.INTERVALO_MIN = '1'; hora = '23:10'; min(1); x = rodar();
ck(JSON.stringify(gatilhos) === '[1]' && intervalos.slice(-1)[0] === 1, `N1 sem INTERVALO_NOITE: continua a cada 1 min à noite (avisou o NIT: intervaloMin = ${intervalos.slice(-1)[0]})`);
props.INTERVALO_NOITE = 'sim'; intervalos.length = 0; min(1); x = rodar();
ck(JSON.stringify(gatilhos) === '[5]' && JSON.stringify(intervalos) === '[5,5]' && props.INTERVALO_MIN === '5', `N2 INTERVALO_NOITE = sim, 23:12: avisa os 2 bancos (5 min) e troca o acionador para 5 min`);
intervalos.length = 0; min(5); x = rodar(); ck(JSON.stringify(gatilhos) === '[5]' && intervalos.length === 0, 'N3 madrugada: fica em 5, sem regravar o aviso');
hora = '05:31'; intervalos.length = 0; min(5); x = rodar();
ck(JSON.stringify(gatilhos) === '[1]' && JSON.stringify(intervalos) === '[1,1]', 'N4 05:31: volta a 1 min e avisa o NIT');
hora = '21:29'; min(1); rodar(); ck(JSON.stringify(gatilhos) === '[1]', 'N5 21:29 (ainda turno): 1 min');
hora = '21:30'; min(1); rodar(); ck(JSON.stringify(gatilhos) === '[5]', 'N6 21:30: 5 min');
delete props.INTERVALO_NOITE; min(5); rodar(); ck(JSON.stringify(gatilhos) === '[1]', 'N7 tirou INTERVALO_NOITE: volta a 1 min na hora');
console.log(R.every(x => x) ? `TUDO PASSOU ${R.length}/${R.length}` : `FALHOU ${R.filter(x => !x).length} de ${R.length}`);
