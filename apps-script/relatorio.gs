/**
 * RELATÓRIO DA PLANILHA — 14.2 (produção + homologação, 31/10/2026)
 * Lê a BancoFalhas do CTA (só leitura), monta a cada minuto o mesmo texto do relatório CEMOB
 * e grava no Firebase em fonte_planilha/ (só quando muda). O NIT mostra o botão 📋 PLANILHA.
 * Sem chave: usa o acesso da sua conta Google (dona do projeto Firebase).
 *
 * Fica no mesmo projeto do medidor (ESPELHO CTA → Extensões → Apps Script → + Arquivo).
 * 1) Configurações do projeto → marcar "Mostrar arquivo de manifesto appsscript.json";
 *    colar o appsscript.json que vem junto.
 * 2) Executar "instalarRelatorio" uma vez e autorizar.
 */
const REL = {
  ORIGEM_ID:  '1U97mxT9F1iDxlfDy5wyJhVXclhDgKwzVxxpIQ8dMk5k',
  ORIGEM_ABA: 'BancoFalhas',
  // Leitura enxuta (cota do Google): a cada minuto lê só as últimas JANELA linhas, a partir da ÂNCORA
  // (a linha mais antiga que ainda entra no relatório: aberta ou encerrada hoje). A cada hora, na virada
  // do dia, ou se a planilha mudar de tamanho/ordem, faz a VARREDURA completa e recalcula a âncora.
  JANELA:     150,      // ~7 dias (~20 linhas/dia)
  VARREDURA:  800,      // ~40 dias. Maior pendência de 2026: 9 dias
  VARREDURA_MIN: 60,
  // Bancos que recebem o relatório. Produção e homologação (14.0).
  DESTINOS: [
    'https://nit-operacional-default-rtdb.firebaseio.com',    // produção
    'https://nit-homologacao-default-rtdb.firebaseio.com',    // homologação (continua recebendo, para testes)
  ],
  NO:         'fonte_planilha',
  TZ:         'America/Fortaleza',
};

function instalarRelatorio() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'atualizarRelatorio').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('atualizarRelatorio').timeBased().everyMinutes(1).create();
  atualizarRelatorio();
}

/** Mostra no registro o texto que seria enviado, sem gravar nada. */
function verRelatorio() { const r = _montarHoje(); if (r.erro) { Logger.log('PLANILHA MUDOU DE FORMATO: ' + r.erro); return; } Logger.log(r.texto); Logger.log(JSON.stringify({ pendentes: r.pendentes, normalizados: r.normalizados, conferir: r.conferir })); }

// cabeçalho esperado A..Q: se o CTA mudar a planilha, o script para e o NIT mostra a faixa vermelha
const CABECALHO = ['SCN', 'LOCALIZAÇÃO', 'DATA_PLANTAO', 'PLANTONISTA', 'STATUS_FALHA', 'CAUSA', 'DATA_INICIO', 'HORA_INICIO',
  'DATA_HORA_IN', 'DATA_FIM', 'HORA_FIM', 'DATA_HORA_FIM', 'STATUS_ATUAL', 'OPERANDO_CRUZAMENTO', 'TEMPO DE ATENDIMENTO', 'BAIRRO', 'OBSERVAÇÕES'];

function _conferirCabecalho(org) {
  if (!org) return `aba ${REL.ORIGEM_ABA} não encontrada`;
  const cab = org.getRange(1, 1, 1, 17).getDisplayValues()[0].map(x => String(x).trim().toUpperCase());
  const dif = CABECALHO.map((c, i) => cab[i] === c ? null : `${'ABCDEFGHIJKLMNOPQ'[i]}: esperado ${c}, veio ${cab[i] || '(vazio)'}`).filter(Boolean);
  return dif.length ? dif.slice(0, 3).join('; ') : null;
}

function _montarHoje() {
  const org = SpreadsheetApp.openById(REL.ORIGEM_ID).getSheetByName(REL.ORIGEM_ABA);
  const erro = _conferirCabecalho(org);
  if (erro) return { erro };
  const props = PropertiesService.getScriptProperties();
  const D = Utilities.formatDate(new Date(), REL.TZ, 'dd/MM/yyyy');
  const fim = org.getLastRow(), agora = Date.now();
  const ancora = Number(props.getProperty('ANCORA') || 0), marca = props.getProperty('ANCORA_MARCA') || '';
  let completa = !ancora || props.getProperty('VARREDURA_DIA') !== D || fim < Number(props.getProperty('VARREDURA_FIM') || 0)
    || agora - Number(props.getProperty('VARREDURA_TS') || 0) > REL.VARREDURA_MIN * 60000;
  let ini = completa ? Math.max(2, fim - REL.VARREDURA + 1) : Math.max(2, Math.min(fim - REL.JANELA + 1, ancora));
  let linhas = org.getRange(ini, 1, fim - ini + 1, 17).getDisplayValues();
  // a linha da âncora mudou (alguém ordenou ou inseriu linhas no meio)? varre tudo agora
  if (!completa && marca && ancora >= ini && _marca(linhas[ancora - ini]) !== marca) {   // sem marca = nada aberto na última varredura
    completa = true; ini = Math.max(2, fim - REL.VARREDURA + 1);
    linhas = org.getRange(ini, 1, fim - ini + 1, 17).getDisplayValues();
  }
  const r = montarRelatorio(linhas, D);
  r.ontem = _encerradosOntem(linhas, D);
  if (completa) {
    const i = linhas.findIndex(l => _entraNoDia(l, D));
    const nova = i < 0 ? fim : ini + i;
    props.setProperties({ ANCORA: String(nova), ANCORA_MARCA: i < 0 ? '' : _marca(linhas[i]), VARREDURA_DIA: D,
      VARREDURA_FIM: String(fim), VARREDURA_TS: String(agora) });
    if (i === 0 && ini > 2) r.conferir.push(`há pendência anterior às últimas ${REL.VARREDURA} linhas (linha ${ini}): conferir`);
  }
  return Object.assign(r, { D, linhasLidas: linhas.length, varredura: completa });
}
function _marca(l) { return l ? `${String(l[0]).trim()}|${String(l[6]).trim()}|${String(l[7]).trim()}` : ''; }
// entra no relatório do dia D: sem fim, ou com fim no dia D ou depois (mesma regra do montarRelatorio)
function _entraNoDia(l, D) {
  if (!String(l[0]).trim() || !_ord(l[6], l[7])) return false;
  const temFim = String(l[9]).trim() !== '' || String(l[10]).trim() !== '';
  if (!temFim) return true;
  const f = _ord(l[9], l[10]); if (!f) return false;
  return f >= _inicioDeOntem(D);
}
function _inicioDeOntem(D) {
  const [dd, mm, yy] = D.split('/').map(Number);
  const o = new Date(Date.UTC(yy, mm - 1, dd - 1));
  return `${o.getUTCFullYear()}${String(o.getUTCMonth() + 1).padStart(2, '0')}${String(o.getUTCDate()).padStart(2, '0')}0000`;
}
// 14.2: o que NORMALIZOU ONTEM (fim entre 00:00 de ontem e 00:00 de hoje). Serve para o NIT fechar no dia certo
// o card que estava pendente à meia-noite e o CTA encerrou depois com hora de ontem (ex.: 23:59).
function _encerradosOntem(linhas, D) {
  const [dd, mm, yy] = D.split('/'); const hoje0 = `${yy}${mm}${dd}0000`, ontem0 = _inicioDeOntem(D);
  const out = [];
  for (const l of linhas) {
    const scn = String(l[0]).trim(); if (!scn || !_ord(l[6], l[7])) continue;
    if (!String(l[9]).trim() || !/\d{1,2}\D\d{2}/.test(String(l[10]))) continue;
    const f = _ord(l[9], l[10]); if (!f || f < ontem0 || f >= hoje0) continue;
    out.push({ c: scn, i: `${String(l[6]).trim()} ${String(l[7]).trim()}`, f: `${String(l[9]).trim()} ${String(l[10]).trim()}` });
  }
  return out;
}

function atualizarRelatorio() {
  const t0 = Date.now();
  try { _atualizar(); } finally { _anotarConsumo(Date.now() - t0); }
}

// Cota do Google (conta Gmail: ~90 min/dia de acionadores, somando todos os scripts da conta).
// Soma o tempo deste script no dia; passou de 70 min, manda UM e-mail para o dono avisando antes de acabar.
const CONSUMO_AVISO_MIN = 70;
function _anotarConsumo(ms) {
  try {
    const props = PropertiesService.getScriptProperties();
    const dia = Utilities.formatDate(new Date(), REL.TZ, 'yyyyMMdd');
    if (props.getProperty('CONSUMO_DIA') !== dia) { props.setProperty('CONSUMO_DIA', dia); props.setProperty('CONSUMO_MS', '0'); props.deleteProperty('CONSUMO_AVISADO'); }
    const total = Number(props.getProperty('CONSUMO_MS') || 0) + ms;
    props.setProperty('CONSUMO_MS', String(total));
    if (total > CONSUMO_AVISO_MIN * 60000 && !props.getProperty('CONSUMO_AVISADO')) {
      props.setProperty('CONSUMO_AVISADO', '1');
      MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '⚠ NIT: automação da planilha perto do limite do Google',
        `Hoje o relatório da planilha já usou ${Math.round(total / 60000)} min de execução (limite da conta: cerca de 90 min por dia, somando todos os scripts).\n` +
        'Se acabar, o NIT mostra a faixa vermelha e os operadores colam o relatório do WhatsApp até a meia-noite.\n' +
        'Veja em Apps Script → Execuções o que está consumindo.');
    }
  } catch (e) { /* anotar consumo nunca pode parar o relatório */ }
}

/** Mostra quanto o relatório usou hoje (minutos). */
function verConsumo() {
  const props = PropertiesService.getScriptProperties();
  Logger.log(`Hoje (${props.getProperty('CONSUMO_DIA')}): ${Math.round(Number(props.getProperty('CONSUMO_MS') || 0) / 60000)} min`);
}

function _atualizar() {
  const r = _montarHoje();
  const props = PropertiesService.getScriptProperties();
  const agora = Date.now(), falhas = [], vivos = [];
  const assinatura = r.erro ? '' : Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, r.texto + '\n#ontem\n' + JSON.stringify(r.ontem), Utilities.Charset.UTF_8));
  REL.DESTINOS.forEach((base, i) => {
    try {
      if (r.erro) {
        // não dá sinal de vida: o NIT mostra "PLANILHA MUDOU DE FORMATO" e o operador cola o relatório
        if (props.getProperty('ERRO_' + i) !== r.erro) { _fb(base, 'PUT', `${REL.NO}/erro`, r.erro); props.setProperty('ERRO_' + i, r.erro); }
        return;
      }
      if (props.getProperty('ERRO_' + i)) { _fb(base, 'DELETE', `${REL.NO}/erro`, null); props.deleteProperty('ERRO_' + i); }
      if (props.getProperty('ASSINATURA_' + i) !== assinatura) {
        _fb(base, 'PUT', `${REL.NO}/conteudo`, { texto: r.texto, dataReferencia: r.D, geradoEm: agora, pendentes: r.pendentes,
          normalizados: r.normalizados, itens: r.itens, ontem: r.ontem, conferir: r.conferir, assinatura });
        props.setProperty('ASSINATURA_' + i, assinatura);
        Logger.log(`ENVIADO ${base.split('//')[1].split('-default')[0]}: ${r.D} P${r.pendentes}/N${r.normalizados}${r.conferir.length ? ' | conferir: ' + r.conferir.join('; ') : ''}`);
      }
      vivos.push(base);
    } catch (e) { falhas.push(e.message); }   // um banco com problema não impede o outro
  });
  // sinal de vida nos bancos, em paralelo (uma ida só)
  if (!r.erro && vivos.length) {
    const resp = UrlFetchApp.fetchAll(vivos.map(base => ({ url: `${base}/${REL.NO}/verificadoEm.json?access_token=${encodeURIComponent(ScriptApp.getOAuthToken())}`,
      method: 'put', contentType: 'application/json', payload: JSON.stringify(agora), muteHttpExceptions: true })));
    resp.forEach((x, i) => { if (x.getResponseCode() !== 200) falhas.push(`verificadoEm ${vivos[i]}: HTTP ${x.getResponseCode()}`); });
  }
  if (r.erro) throw new Error('PLANILHA MUDOU DE FORMATO: ' + r.erro);
  if (falhas.length) throw new Error(falhas.join(' | '));
}

function _fb(base, metodo, caminho, dados) {
  const url = `${base}/${caminho}.json?access_token=${encodeURIComponent(ScriptApp.getOAuthToken())}`;
  const op = { method: metodo.toLowerCase(), contentType: 'application/json', muteHttpExceptions: true };
  if (metodo !== 'DELETE') op.payload = JSON.stringify(dados);
  const res = UrlFetchApp.fetch(url, op);
  if (res.getResponseCode() !== 200) throw new Error(`Firebase ${base.split('//')[1].split('-default')[0]} ${metodo} ${caminho}: HTTP ${res.getResponseCode()} ${res.getContentText().slice(0, 200)}`);
}

// ─── montagem do texto (a mesma testada contra os 23 relatórios reais de 23/10) ───
// Monta o texto do relatório CEMOB a partir das linhas da BancoFalhas do CTA (valores exibidos A..Q).
// Regra (conferida com o relatório real de 23/10): entra no dia D toda linha com início ≤ fim do dia D
// e (fim ≥ início do dia D, ou sem fim). Pendente = sem fim.
function _ord(d, h) { const m = String(d).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); const t = String(h).match(/(\d{1,2})\D(\d{2})/);
  if (!m) return null; return `${m[3]}${m[2].padStart(2,'0')}${m[1].padStart(2,'0')}${t ? t[1].padStart(2,'0') + t[2] : '0000'}`; }
function montarRelatorio(linhas, D, ate) {           // D = 'dd/mm/yyyy'; ate = 'HH:MM' (opcional: só o que já existia até essa hora)
  const [dd, mm, yy] = D.split('/'); const d0 = `${yy}${mm}${dd}0000`, d1 = `${yy}${mm}${dd}2359`;
  const corte = ate ? `${yy}${mm}${dd}${ate.replace(':', '')}` : d1;
  const T = '\t', P = [], N = [], conferir = [];
  let plantonista = '';
  for (const r of linhas) {
    const scn = String(r[0]).trim(); if (!scn) continue;
    const ini = _ord(r[6], r[7]); if (!ini || ini > corte) continue;
    const temFim = String(r[9]).trim() !== '' || String(r[10]).trim() !== '';
    let fim = temFim ? _ord(r[9], r[10]) : null;
    if (temFim && (!fim || !/\d{1,2}\D\d{2}/.test(String(r[10])))) { conferir.push(`${scn} início ${r[6]} ${r[7]}: fim ilegível "${r[9]} ${r[10]}"`); continue; }
    if (fim && fim > corte) fim = null;                // depois do corte: ainda estava pendente
    if (fim && fim < d0) continue;                     // encerrada antes do dia
    const item = { scn, end: String(r[1]).trim(), prob: String(r[4]).trim(), causa: String(r[5]).trim(),
      ini: `${String(r[6]).trim()} ${String(r[7]).trim()}`, fim: fim ? `${String(r[9]).trim()} ${String(r[10]).trim()}` : '',
      obs: String(r[16] || '').replace(/\r?\n/g, ' ').trim(), ord: ini };
    (fim ? N : P).push(item);
    if (String(r[3]).trim() && (String(r[2]).trim() === D || !plantonista)) plantonista = String(r[3]).trim();
  }
  const porIni = (a, b) => a.ord.localeCompare(b.ord);
  P.sort(porIni); N.sort(porIni);
  const furtos = P.filter(i => /FURTO/i.test(i.causa)).length, invest = P.filter(i => /INVESTIG/i.test(i.causa)).length;
  const cab = (s) => s.charAt(0) + s.slice(1).toLowerCase();
  const L = [];
  L.push(`🚦🚦 *PLANTÃO CEMOB* 🚦🚦${T}${D}${T}`);
  L.push(`*PLANTONISTA* ${T}${plantonista ? cab(plantonista) : ''}${T}`);
  L.push(`${T}${T}`);
  L.push(`*Ocorrências de Apagados/Piscantes* ⚠️${T}${T}(${P.length + N.length})`);
  L.push(`${T}${T}`);
  L.push(`*Pendentes*    ${T}${T}(${P.length})`);
  L.push(`*Furtos*     ${T}${T}(${furtos})`);
  L.push(`*Outros motivos*     ${T}${T}(${P.length - furtos - invest})`);
  L.push(`*Investigando*     ${T}${T}(${invest})`);
  L.push(`${T}${T}`);
  L.push(`*Normalizados*     ${T}${T}(${N.length})`);
  L.push(`${T}${T}`, `${T}${T}`, `${T}${T}`);
  L.push(`*PENDENTES*❌${T}${T}`, `${T}${T}`);
  const linha = i => `${i.causa}${T}*🚦${T}${i.scn}${T}🚦${T}${i.end}${T}●${T}${i.prob}${T}●*${T}Início:${T}${i.ini}`;
  for (const i of P) { L.push(`${linha(i)}${T}${T}${T}${T}${T}${i.obs}${T}"`, `"${T}${T}${T}`, `${T}${T}`); }
  L.push(`*NORMALIZADOS*✅${T}${T}`, '');
  for (const i of N) { L.push(`${linha(i)}${T}Fim:${T}${i.fim}${T}"`, `"${T}*Obs:*${T}${i.obs}${T}"`, `"${T}`); }
  return { texto: L.join('\n'), pendentes: P.length, normalizados: N.length, codigosP: P.map(i => i.scn), codigosN: N.map(i => i.scn), conferir,
    itens: P.concat(N).map(i => ({ c: i.scn, i: i.ini, f: i.fim })) };
}

/** Confere a conta, as permissões e o acesso ao Firebase. */
function diagnostico() {
  const t = ScriptApp.getOAuthToken();
  const info = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + t, { muteHttpExceptions: true });
  Logger.log('CONTA/PERMISSÕES: ' + info.getContentText());
  REL.DESTINOS.forEach(base => {
    const r = UrlFetchApp.fetch(base + '/.json?shallow=true&access_token=' + t, { muteHttpExceptions: true });
    Logger.log('FIREBASE ' + base.split('//')[1].split('-default')[0] + ': HTTP ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 120));
  });
}
