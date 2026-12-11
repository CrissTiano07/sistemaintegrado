/**
 * RELATÓRIO DA PLANILHA — 14.4.4 (produção + homologação, 10/12/2026)
 * 14.4.4: fim no futuro (data digitada errada pela fonte) não vira mais pendente calado: vai normalizado, como a
 *         fonte conta, e o NIT pergunta (NIT-18). Antes, a contagem do NIT ficava diferente da do CTA sem aviso.
 * 14.4.3: lê a planilha do CTA pela API do Google Sheets, numa chamada só (cabeçalho + trecho). A planilha do CTA
 *         cresceu (9 abas, ~5,5 mi de células) e cada leitura pelo caminho antigo esperava o recálculo: ~10 s por
 *         chamada, ~40 s por leitura completa, 70 min/dia. Pela API: ~0,5–0,9 s (medido em 09/12).
 *         Se a API falhar, lê pelo caminho antigo (lento, mas funciona) e conta a falha no verConsumo.
 *         Desligar sem mexer no código: Propriedades do script → LEITURA_API = nao.
 *         Precisa do serviço "Google Sheets API" ligado (Serviços → +).
 * 14.4.2: o fim da planilha é a última linha com código (SCN) na coluna A — não o getLastRow(), que conta
 *         qualquer coisa solta em qualquer coluna (09/11: apontou a linha 19011 com a planilha na 13877 e o
 *         relatório ficou vazio, calado). Leitura sem nenhuma ocorrência = aviso no NIT, nunca relatório vazio.
 * 14.4.1: leitura de segurança a cada 15 min (era 5); memória do script lida e gravada UMA vez por execução;
 *         tempo de cada etapa no verConsumo; fora do turno (21:30–05:30) roda a cada 5 min, se INTERVALO_NOITE = sim.
 * 14.4: LEITURA LEVE — a cada minuto pergunta ao Google se a planilha do CTA mudou (hora da última alteração).
 *       Não mudou: só manda o sinal de vida (não relê). Mudou, virou o dia ou passaram 5 min: leitura completa.
 *       Desligar sem mexer no código: Configurações do projeto → Propriedades do script → LEITURA_LEVE = nao.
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
  // 14.4: leitura completa no máximo a cada SEGURANCA_MIN minutos, mesmo sem sinal de mudança
  // (o Google pode demorar a atualizar a hora da última alteração; assim nada atrasa mais que isso).
  SEGURANCA_MIN: 15,      // 14.4.1: 05/11 inteiro com 0 perdas em 342 leituras completas
  // 14.4.1 (camada 2): fora do turno o acionador passa a 5 min (só com a propriedade INTERVALO_NOITE = sim;
  // o NIT precisa da versão que lê fonte_planilha/intervaloMin, senão mostra "planilha parou" entre as execuções).
  TURNO_INI: '05:30', TURNO_FIM: '21:30', INTERVALO_FORA_MIN: 5,
  // 14.4.2: a partir de quantas linhas seguidas sem código (coluna A) o trecho lido é tratado como linha solta
  BURACO_MAX: 30,
};

// 14.4.1: memória do script em UMA leitura por execução (getProperties) e UMA gravação no fim (setProperties).
// Antes eram dezenas de idas por execução — boa parte do custo fixo.
let _MEM = null;
function _mem() {
  if (_MEM) return _MEM;
  const store = PropertiesService.getScriptProperties(), dados = store.getProperties() || {}, mudou = {}, apagou = {};
  const m = {
    getProperty: k => (k in mudou ? mudou[k] : (apagou[k] ? null : (dados[k] == null ? null : dados[k]))),
    setProperty: (k, v) => { mudou[k] = String(v); delete apagou[k]; },
    setProperties: o => Object.keys(o).forEach(k => m.setProperty(k, o[k])),
    deleteProperty: k => { delete mudou[k]; apagou[k] = true; },
    gravar: () => {
      if (Object.keys(mudou).length) store.setProperties(mudou);
      Object.keys(apagou).forEach(k => { if (k in dados) store.deleteProperty(k); });
      _MEM = null;
    },
  };
  return (_MEM = m);
}
// tempo de cada etapa nesta execução (somado por dia no verConsumo)
let _ETAPA = {};
function _cron(nome, fn) { const t = Date.now(); try { return fn(); } finally { _ETAPA[nome] = (_ETAPA[nome] || 0) + Date.now() - t; } }

function instalarRelatorio() {
  _trocarAcionador(1); _mem().setProperty('INTERVALO_MIN', '1');
  atualizarRelatorio();
}

/** Mostra no registro o texto que seria enviado, sem gravar nada. */
function verRelatorio() { const r = _montarHoje(); if (r.erro) { Logger.log('PLANILHA MUDOU DE FORMATO: ' + r.erro); return; } Logger.log(r.texto); Logger.log(JSON.stringify({ pendentes: r.pendentes, normalizados: r.normalizados, conferir: r.conferir })); }

// cabeçalho esperado A..Q: se o CTA mudar a planilha, o script para e o NIT mostra a faixa vermelha
const CABECALHO = ['SCN', 'LOCALIZAÇÃO', 'DATA_PLANTAO', 'PLANTONISTA', 'STATUS_FALHA', 'CAUSA', 'DATA_INICIO', 'HORA_INICIO',
  'DATA_HORA_IN', 'DATA_FIM', 'HORA_FIM', 'DATA_HORA_FIM', 'STATUS_ATUAL', 'OPERANDO_CRUZAMENTO', 'TEMPO DE ATENDIMENTO', 'BAIRRO', 'OBSERVAÇÕES'];

function _conferirCabecalho(org) {
  if (!org) return `aba ${REL.ORIGEM_ABA} não encontrada`;
  return _conferirCabecalhoValores(org.getRange(1, 1, 1, 17).getDisplayValues()[0]);
}
function _conferirCabecalhoValores(linha) {
  const cab = CABECALHO.map((_, i) => String((linha || [])[i] == null ? '' : linha[i]).trim().toUpperCase());
  const dif = CABECALHO.map((c, i) => cab[i] === c ? null : `${'ABCDEFGHIJKLMNOPQ'[i]}: esperado ${c}, veio ${cab[i] || '(vazio)'}`).filter(Boolean);
  return dif.length ? dif.slice(0, 3).join('; ') : null;
}

function _montarHoje() {
  const props = _mem();
  const fonte = _abrirFonte(props);
  if (fonte.erro) return { erro: fonte.erro };
  const D = Utilities.formatDate(new Date(), REL.TZ, 'dd/MM/yyyy');
  const fim = fonte.fim, agora = Date.now();
  if (!(fim >= 2)) return { erro: 'coluna A (SCN) sem nenhum código' };
  const ancora = Number(props.getProperty('ANCORA') || 0), marca = props.getProperty('ANCORA_MARCA') || '';
  let completa = !ancora || props.getProperty('VARREDURA_DIA') !== D || fim < Number(props.getProperty('VARREDURA_FIM') || 0)
    || agora - Number(props.getProperty('VARREDURA_TS') || 0) > REL.VARREDURA_MIN * 60000;
  let ini = completa ? Math.max(2, fim - REL.VARREDURA + 1) : Math.max(2, Math.min(fim - REL.JANELA + 1, ancora));
  let linhas = fonte.ler(ini, fim);
  // a linha da âncora mudou (alguém ordenou ou inseriu linhas no meio)? varre tudo agora
  if (!completa && marca && ancora >= ini && _marca(linhas[ancora - ini]) !== marca) {   // sem marca = nada aberto na última varredura
    completa = true; ini = Math.max(2, fim - REL.VARREDURA + 1);
    linhas = fonte.ler(ini, fim);
  }
  // 14.4.2: muitas linhas seguidas sem código antes do fim = linha solta lá embaixo (ex.: uma linha inteira colada
  // longe do fim). A planilha real não tem buraco na coluna A; ler só a linha solta daria um relatório errado e calado.
  let vazias = 0, maior = 0;
  for (const l of linhas) { vazias = String(l[0]).trim() ? 0 : vazias + 1; if (vazias > maior) maior = vazias; }
  if (maior >= REL.BURACO_MAX) {
    props.deleteProperty('VARREDURA_TS');
    return { erro: `linha solta na ${fim} (${maior} linhas vazias antes dela na coluna A): conferir a planilha` };
  }
  // 14.4.2: nenhuma linha com código e início válidos no trecho lido = algo errado na planilha. Avisa (o NIT mostra
  // a faixa e o operador cola o relatório) em vez de mandar um relatório vazio como se estivesse tudo certo.
  if (!linhas.some(l => String(l[0]).trim() && _ord(l[6], l[7]))) {
    props.deleteProperty('VARREDURA_TS');   // na próxima, varre de novo
    return { erro: `nenhuma ocorrência nas linhas ${ini} a ${fim} (fim da coluna A): conferir a planilha` };
  }
  const r = montarRelatorio(linhas, D, undefined, Utilities.formatDate(new Date(), REL.TZ, 'yyyyMMddHHmm'));
  r.ontem = _encerradosOntem(linhas, D);
  if (completa) {
    const i = linhas.findIndex(l => _entraNoDia(l, D));
    const nova = i < 0 ? fim : ini + i;
    props.setProperties({ ANCORA: String(nova), ANCORA_MARCA: i < 0 ? '' : _marca(linhas[i]), VARREDURA_DIA: D,
      VARREDURA_FIM: String(fim), VARREDURA_TS: String(agora) });
    if (i === 0 && ini > 2) r.conferir.push(`há pendência anterior às últimas ${REL.VARREDURA} linhas (linha ${ini}): conferir`);
  }
  return Object.assign(r, { D, linhasLidas: linhas.length, varredura: completa, via: fonte.via });
}
// ─── 14.4.3: de onde vêm as linhas ───
// Cada fonte devolve { fim, ler(ini, fim), via } ou { erro } (cabeçalho mudou etc.).
let _API_FALHA = null;
function _abrirFonte(props) {
  if (String(props.getProperty('LEITURA_API') || '').toLowerCase() !== 'nao') {
    try { return _fonteApi(props); }
    catch (e) {   // nunca calado: _anotarConsumo conta a falha e guarda o motivo (depois da virada do dia); segue pelo caminho antigo
      _API_FALHA = Utilities.formatDate(new Date(), REL.TZ, 'dd/MM HH:mm') + ' ' + String(e && e.message || e).slice(0, 200);
      Logger.log('API do Sheets falhou; lendo pelo caminho antigo: ' + (e && e.message || e));
    }
  }
  return _fontePlanilha();
}
function _fontePlanilha() {
  const org = SpreadsheetApp.openById(REL.ORIGEM_ID).getSheetByName(REL.ORIGEM_ABA);
  const erro = _conferirCabecalho(org);
  if (erro) return { erro };
  const fim = _ultimaLinha(org);
  if (fim < 2) return { fim };
  return { fim, via: 'planilha', ler: (ini, f) => org.getRange(ini, 1, f - ini + 1, 17).getDisplayValues() };
}
// Uma chamada: cabeçalho (linha 1) + da linha "base" até o fim da aba. Lê a partir de um pouco antes do que
// qualquer leitura vai pedir (VARREDURA_FIM − VARREDURA, ou a âncora), e acha o fim pela coluna A já com os dados.
function _fonteApi(props) {
  const vf = Number(props.getProperty('VARREDURA_FIM') || 0), anc = Number(props.getProperty('ANCORA') || 0);
  let base = vf ? Math.max(2, Math.min(vf - REL.VARREDURA + 1, anc || Infinity)) : 2;
  let lido = _apiLer(base);
  const erro = _conferirCabecalhoValores(lido.cab);
  if (erro) return { erro };
  let fim = _fimColunaA(lido.linhas, base);
  // a planilha encolheu (apagaram linhas) e o trecho não cobre uma varredura inteira: lê de novo de mais cedo
  if (base > 2 && (fim < base || fim - REL.VARREDURA + 1 < base)) {
    base = fim < base ? 2 : Math.max(2, fim - REL.VARREDURA + 1);
    lido = _apiLer(base); fim = _fimColunaA(lido.linhas, base);
  }
  if (fim < 2) return { fim };
  const L = lido.linhas;
  return { fim, via: 'api', ler: (ini, f) => {
    const out = [];
    for (let r = ini; r <= f; r++) { const x = (L[r - base] || []).slice(0, 17); while (x.length < 17) x.push(''); out.push(x.map(v => v == null ? '' : String(v))); }
    return out;
  } };
}
function _apiLer(base) {
  const aba = REL.ORIGEM_ABA, q = r => 'ranges=' + encodeURIComponent(`${aba}!${r}`);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${REL.ORIGEM_ID}/values:batchGet?${q('A1:Q1')}&${q(`A${base}:Q`)}&valueRenderOption=FORMATTED_VALUE`;
  const res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error(`API do Sheets HTTP ${res.getResponseCode()} ${res.getContentText().slice(0, 150)}`);
  const vr = (JSON.parse(res.getContentText()).valueRanges) || [];
  if (vr.length !== 2) throw new Error('API do Sheets: resposta sem os 2 trechos');
  return { cab: ((vr[0].values || [])[0]) || [], linhas: vr[1].values || [] };
}
function _fimColunaA(linhas, base) {
  let k = linhas.length - 1;
  while (k >= 0 && !String((linhas[k] || [])[0] == null ? '' : linhas[k][0]).trim()) k--;
  return base + k;   // k = −1 → base − 1 (nenhum código no trecho)
}
// 14.4.2: última linha com código na coluna A (o pé da coluna para cima, como Ctrl+↑).
function _ultimaLinha(org) {
  const max = org.getMaxRows(), pe = org.getRange(max, 1);
  if (String(pe.getDisplayValue()).trim()) return max;
  return pe.getNextDataCell(SpreadsheetApp.Direction.UP).getRow();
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
  const t0 = Date.now(); let tipo = 'completa'; _ETAPA = {};
  try { _cron('intervalo', _ajustarIntervalo); tipo = _atualizar(); }
  finally {
    _anotarConsumo(Date.now() - t0, tipo);
    try { _mem().gravar(); } catch (e) { Logger.log('memória não gravada (a próxima execução lê tudo): ' + e.message); _MEM = null; }
  }
}

function _trocarAcionador(min) {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'atualizarRelatorio').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('atualizarRelatorio').timeBased().everyMinutes(min).create();
}
// 14.4.1 (camada 2): no turno, a cada 1 min; fora dele, a cada 5 min (só com INTERVALO_NOITE = sim).
// O NIT recebe o intervalo (fonte_planilha/intervaloMin) e só mostra "planilha parou" depois do intervalo + 2 min.
function _intervaloDesejado(agora) {
  if (String(_mem().getProperty('INTERVALO_NOITE') || '').toLowerCase() !== 'sim') return 1;
  const hm = Utilities.formatDate(new Date(agora), REL.TZ, 'HH:mm');
  return hm >= REL.TURNO_INI && hm < REL.TURNO_FIM ? 1 : REL.INTERVALO_FORA_MIN;
}
function _ajustarIntervalo() {
  const props = _mem(), alvo = _intervaloDesejado(Date.now()), atual = Number(props.getProperty('INTERVALO_MIN') || 1);
  // avisa o NIT ANTES de espaçar (e depois de voltar ao normal), nos dois bancos
  if (String(alvo) !== props.getProperty('INTERVALO_AVISADO')) {
    let ok = true;   // 14.4.2: só dá o aviso por dado quando os dois bancos confirmarem; senão tenta de novo na próxima
    REL.DESTINOS.forEach(base => { try { _fb(base, 'PUT', `${REL.NO}/intervaloMin`, alvo); } catch (e) { ok = false; Logger.log('aviso do intervalo não chegou: ' + e.message); } });
    if (ok) props.setProperty('INTERVALO_AVISADO', String(alvo));
  }
  if (alvo !== atual) { _trocarAcionador(alvo); props.setProperty('INTERVALO_MIN', String(alvo)); Logger.log(`ACIONADOR: a cada ${alvo} min`); }
}

// 14.4: a planilha do CTA mudou desde a última leitura completa? (hora da última alteração no Drive)
// Qualquer falha aqui = "mudou" (lê tudo): a economia nunca pode esconder uma mudança.
function _horaAlteracao() {
  const props = _mem();
  try { const t = DriveApp.getFileById(REL.ORIGEM_ID).getLastUpdated().getTime(); if (props.getProperty('DRIVE_ERRO')) props.deleteProperty('DRIVE_ERRO'); return t; }
  catch (e) { props.setProperty('DRIVE_ERRO', String(e.message).slice(0, 200)); return null; }   // aparece no verConsumo
}
// Decide se dá para pular a releitura. Devolve null (pode pular) ou o motivo da leitura completa.
function _motivoLeitura(props, D, agora, mod) {
  if (String(props.getProperty('LEITURA_LEVE') || '').toLowerCase() === 'nao') return 'leve desligada';
  if (mod == null) return 'sem hora de alteração';
  if (!props.getProperty('LEITURA_TS')) return 'primeira';
  if (props.getProperty('LEITURA_DIA') !== D) return 'virada do dia';
  if (String(mod) !== props.getProperty('ORIGEM_MOD')) return 'planilha mudou';
  if (REL.DESTINOS.some((_, i) => props.getProperty('ERRO_' + i))) return 'erro pendente';
  if (REL.DESTINOS.some((_, i) => props.getProperty('ASSINATURA_' + i) !== props.getProperty('ASSINATURA_ATUAL'))) return 'envio pendente';
  if (agora - Number(props.getProperty('LEITURA_TS')) >= REL.SEGURANCA_MIN * 60000) return 'segurança';
  return null;
}
function _sinalDeVida(bases, agora, falhas) {
  if (!bases.length) return;
  const resp = UrlFetchApp.fetchAll(bases.map(base => ({ url: `${base}/${REL.NO}/verificadoEm.json?access_token=${encodeURIComponent(ScriptApp.getOAuthToken())}`,
    method: 'put', contentType: 'application/json', payload: JSON.stringify(agora), muteHttpExceptions: true })));
  resp.forEach((x, i) => { if (x.getResponseCode() !== 200) falhas.push(`verificadoEm ${bases[i]}: HTTP ${x.getResponseCode()}`); });
}

// Cota do Google (conta Gmail: ~90 min/dia de acionadores, somando todos os scripts da conta).
// Soma o tempo deste script no dia; passou de 70 min, manda UM e-mail para o dono avisando antes de acabar.
const CONSUMO_AVISO_MIN = 70;
const ETAPAS = ['intervalo', 'drive', 'leitura', 'envio', 'vida'];   // o resto do tempo (iniciar o script, ler/gravar a memória) = Execuções − soma das etapas
function _anotarConsumo(ms, tipo) {
  try {
    const props = _mem();
    const dia = Utilities.formatDate(new Date(), REL.TZ, 'yyyyMMdd');
    if (props.getProperty('CONSUMO_DIA') !== dia) {
      props.setProperty('CONSUMO_DIA', dia); props.setProperty('CONSUMO_MS', '0'); props.deleteProperty('CONSUMO_AVISADO');
      ['LEVE_N', 'LEVE_MS', 'COMPLETA_N', 'COMPLETA_MS', 'PERDAS', 'API_FALHAS'].forEach(k => props.setProperty('CONSUMO_' + k, '0'));
      ETAPAS.forEach(e => { props.setProperty(`ETAPA_${e}_MS`, '0'); props.setProperty(`ETAPA_${e}_N`, '0'); });
    }
    if (_API_FALHA) { props.setProperties({ CONSUMO_API_FALHAS: String(Number(props.getProperty('CONSUMO_API_FALHAS') || 0) + 1), API_ULTIMO_ERRO: _API_FALHA }); _API_FALHA = null; }
    const total = Number(props.getProperty('CONSUMO_MS') || 0) + ms;
    props.setProperty('CONSUMO_MS', String(total));
    const t = tipo === 'leve' ? 'LEVE' : 'COMPLETA';
    props.setProperty(`CONSUMO_${t}_N`, String(Number(props.getProperty(`CONSUMO_${t}_N`) || 0) + 1));
    props.setProperty(`CONSUMO_${t}_MS`, String(Number(props.getProperty(`CONSUMO_${t}_MS`) || 0) + ms));
    Object.keys(_ETAPA).forEach(e => { if (ETAPAS.indexOf(e) < 0) return;
      props.setProperty(`ETAPA_${e}_MS`, String(Number(props.getProperty(`ETAPA_${e}_MS`) || 0) + _ETAPA[e]));
      props.setProperty(`ETAPA_${e}_N`, String(Number(props.getProperty(`ETAPA_${e}_N`) || 0) + 1)); });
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
  const props = _mem();
  const n2 = k => Number(props.getProperty(k) || 0), n = k => n2('CONSUMO_' + k), media = (ms, q) => q ? (ms / q / 1000).toFixed(1) + ' s' : '-';
  Logger.log(`Hoje (${props.getProperty('CONSUMO_DIA')}): ${Math.round(n('MS') / 60000)} min`);
  Logger.log(`  leituras leves: ${n('LEVE_N')} (média ${media(n('LEVE_MS'), n('LEVE_N'))}) · completas: ${n('COMPLETA_N')} (média ${media(n('COMPLETA_MS'), n('COMPLETA_N'))})`);
  Logger.log(`  mudanças que a hora de alteração não mostrou (achadas na leitura de segurança): ${n('PERDAS')}`);
  Logger.log(`  leitura leve: ${String(props.getProperty('LEITURA_LEVE') || 'ligada')}`);
  const api = String(props.getProperty('LEITURA_API') || '').toLowerCase() === 'nao' ? 'desligada (LEITURA_API = nao)' : 'ligada';
  Logger.log(`  leitura pela API do Sheets: ${api} · falhas hoje: ${n('API_FALHAS')}` + (props.getProperty('API_ULTIMO_ERRO') ? ` · última falha: ${props.getProperty('API_ULTIMO_ERRO')}` : ''));
  Logger.log('  tempo médio por etapa (quando roda): ' + ETAPAS.map(e => `${e} ${media(n2('ETAPA_' + e + '_MS'), n2('ETAPA_' + e + '_N'))}`).join(' · '));
  Logger.log(`  intervalo do acionador: ${props.getProperty('INTERVALO_MIN') || '1'} min · fora do turno a 5 min: ${String(props.getProperty('INTERVALO_NOITE') || 'nao')}`);
  if (props.getProperty('DRIVE_ERRO')) Logger.log(`  ⚠ sem a hora de alteração (lendo tudo todo minuto): ${props.getProperty('DRIVE_ERRO')}`);
}

function _atualizar() {
  const props = _mem();
  const agora = Date.now(), falhas = [], vivos = [];
  const D = Utilities.formatDate(new Date(), REL.TZ, 'dd/MM/yyyy');
  const mod = _cron('drive', _horaAlteracao);       // lida ANTES da leitura: o que mudar durante a leitura é pego na próxima
  const motivo = _motivoLeitura(props, D, agora, mod);
  if (!motivo) {                                    // 14.4: nada mudou → só o sinal de vida
    _cron('vida', () => _sinalDeVida(REL.DESTINOS, agora, falhas));
    if (falhas.length) throw new Error(falhas.join(' | '));
    return 'leve';
  }
  const r = _cron('leitura', _montarHoje);
  const assinatura = r.erro ? '' : Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, r.texto + '\n#ontem\n' + JSON.stringify(r.ontem), Utilities.Charset.UTF_8));
  _cron('envio', () => REL.DESTINOS.forEach((base, i) => {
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
  }));
  // sinal de vida nos bancos, em paralelo (uma ida só)
  if (!r.erro) _cron('vida', () => _sinalDeVida(vivos, agora, falhas));
  // 14.4: memória da leitura completa (base para pular as próximas) + conferência da economia
  if (!r.erro) {
    if (motivo === 'segurança' && props.getProperty('ASSINATURA_ATUAL') && props.getProperty('ASSINATURA_ATUAL') !== assinatura) {
      props.setProperty('CONSUMO_PERDAS', String(Number(props.getProperty('CONSUMO_PERDAS') || 0) + 1));
      Logger.log('LEITURA DE SEGURANÇA achou mudança que a hora de alteração não mostrou');
    }
    props.setProperties({ ASSINATURA_ATUAL: assinatura, LEITURA_TS: String(agora), LEITURA_DIA: D, ORIGEM_MOD: mod == null ? '' : String(mod) });
  }
  if (r.erro) throw new Error('PLANILHA MUDOU DE FORMATO: ' + r.erro);
  if (falhas.length) throw new Error(falhas.join(' | '));
  return 'completa';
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
function montarRelatorio(linhas, D, ate, agora) {    // D = 'dd/mm/yyyy'; ate = 'HH:MM' (opcional: só o que já existia até essa hora); agora = 'yyyyMMddHHmm'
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
    // depois do corte: ainda estava pendente naquele dia. 14.4.4 (10/12): fim NO FUTURO (depois de agora) não é isso, é
    // data digitada errada pela fonte (818: fim 12/12 no dia 10/12) — fica normalizado como a fonte conta e o NIT pergunta (NIT-18).
    if (fim && fim > corte && !(agora && fim > agora)) fim = null;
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
