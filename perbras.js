// ============================================================
// TREINAMENTOS DO PERBRAS.INFO NA TRILHA
// A Edge Function "perbras-info" (supabase/functions/perbras-info) lê a API do
// perbras.info com a chave guardada como segredo e grava os treinamentos dos
// gestores em perbras_treinamentos. Aqui o RH sincroniza, liga cada curso do
// perbras.info a uma etapa da Trilha (trilha_etapas.perbras_chaves) e o
// portal marca as etapas como concluídas (trilha_progresso.perbras_id).
// A chave da API NUNCA passa por este arquivo.
// Carregado depois do index.html (usa r$, authFetch, toast, escHtml,
// trilhaEtapas, trilhaProg, trilhaGestoresAdm, rhPorPessoa, profile...).
// ============================================================
const PB_FN = 'https://gahrfavjcdgwjmlsajeo.supabase.co/functions/v1/perbras-info';
const PB_NAO_CONTA = ['pendente_aprovacao', 'reprovado'];
const PB_STATUS = {
  valido: ['Válido', 'b-g'], a_vencer: ['Vence em 30 dias', 'b-a'], vencido: ['Vencido', 'b-r'],
  sem_validade: ['Sem validade', 'b-n'], pendente_aprovacao: ['Aguardando aprovação', 'b-p'], reprovado: ['Reprovado', 'b-r'],
};
const PB_ORIGEM = { EAD: 'EAD', EXTERNO: 'Externo', LISTA_PRESENCA: 'Presencial' };
let pbTreinos = [], pbSync = {}, pbOk = true, pbRodando = false, pbFiltro = 'sem', pbBusca = '', pbProg = null;

const pbNorm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
// Chaves de um treinamento: código da matriz, curso EAD e nome (a primeira agrupa na tela).
function pbChaves(t) {
  const k = [];
  if (t.codigo != null) k.push('cod:' + t.codigo);
  if (t.curso_ead_id != null) k.push('ead:' + t.curso_ead_id);
  k.push('nome:' + pbNorm(t.nome));
  return k;
}
const pbEtapaDe = t => { const ks = pbChaves(t); return trilhaEtapas.find(e => (e.perbras_chaves || []).some(k => ks.includes(k))) || null; };

async function pbCarregar() {
  try {
    const todos = [];
    for (let de = 0; ; de += 1000) {
      const r = await authFetch(`${SUPA_URL}/perbras_treinamentos?select=*&order=data_conclusao.desc.nullslast&limit=1000&offset=${de}`);
      if (!r.ok) throw new Error(await r.text());
      const lote = await r.json(); todos.push(...lote);
      if (lote.length < 1000) break;
    }
    pbTreinos = todos; pbOk = true;
    if (profile && profile.role === 'admin') {
      const s = await authFetch(`${SUPA_URL}/perbras_sync?select=*`);
      pbSync = s.ok ? Object.fromEntries((await s.json()).map(x => [x.pessoa_id, x])) : {};
    }
  } catch (e) { pbTreinos = []; pbSync = {}; pbOk = false; console.warn('perbras.info: rode o perbras_info_schema.sql no Supabase.', e.message); }
}

async function pbChamar(corpo) {
  // Só os cabeçalhos que a função aceita (o "Prefer" do banco é barrado pelo CORS dela).
  const envia = () => fetch(PB_FN, { method: 'POST', body: JSON.stringify(corpo), headers: {
    apikey: SUPA_KEY, Authorization: 'Bearer ' + (session ? session.access_token : SUPA_KEY), 'Content-Type': 'application/json' } });
  let r = await envia();
  if (r.status === 401 && session && await authRefresh()) r = await envia();
  if (r.status === 404 && !(r.headers.get('Content-Type') || '').includes('json')) throw new Error('A função "perbras-info" ainda não foi publicada no Supabase.');
  return r;
}

// ---------- Sincronizar (RH) ----------
async function pbSincronizar() {
  if (pbRodando) return;
  const alvos = trilhaGestoresAdm().map(g => g.pessoa_id).filter(pid => (rhPorPessoa[pid] || {}).matricula);
  if (!alvos.length) { toast('Nenhum gestor com matrícula cadastrada.', true); return; }
  pbRodando = true; pbProg = { total: alvos.length, feitos: 0, espera: 0, erro: '' };
  renderPerbrasAdm();
  let pend = alvos.slice(), comErro = 0;
  try {
    while (pend.length) {
      const lote = pend.slice(0, 40);
      const r = await pbChamar({ acao: 'sincronizar', pessoas: lote });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.erro || 'perbras-info respondeu ' + r.status);
      const feitos = j.feitos || [];
      comErro += feitos.filter(f => f.erro).length;
      pbProg.feitos += feitos.length;
      pend = [...(j.pendentes || []), ...pend.slice(lote.length)];
      if (!feitos.length && !j.esperar) throw new Error('A sincronização não avançou. Tente de novo em 1 minuto.');
      renderPerbrasAdm();
      if (j.esperar && pend.length) {   // limite de consultas por minuto da chave
        for (let s = Math.max(5, Number(j.esperar) || 60); s > 0; s--) { pbProg.espera = s; pbAtualizarBarra(); await new Promise(ok => setTimeout(ok, 1000)); }
        pbProg.espera = 0;
      }
    }
  } catch (e) { pbProg.erro = e.message; toast('Sincronização parou: ' + e.message, true); }
  pbRodando = false;
  await pbCarregar();
  const res = await pbAplicarNaTrilha();
  pbProg = pbProg.erro ? pbProg : null;
  renderPerbrasAdm();
  if (typeof renderTrilhaAdm === 'function') renderTrilhaAdm();
  if (!pbProg) toast(`perbras.info sincronizado: ${pbTreinos.length} treinamentos. Trilha: ${res.novos} etapa${res.novos === 1 ? '' : 's'} concluída${res.novos === 1 ? '' : 's'}, ${res.atualizados} atualizada${res.atualizados === 1 ? '' : 's'}${comErro ? ` · ${comErro} gestor${comErro > 1 ? 'es' : ''} com erro` : ''}.`);
}
function pbAtualizarBarra() {
  const el = r$('pbBarra'); if (!el || !pbProg) return;
  const pct = Math.round(pbProg.feitos / pbProg.total * 100);
  el.innerHTML = `<div class="pb-barra"><span style="width:${pct}%"></span></div>
    <div class="rec-meta">${pbProg.feitos} de ${pbProg.total} gestores${pbProg.espera ? ` · aguardando o limite de consultas do perbras.info (${pbProg.espera}s)` : ' · consultando...'}</div>`;
}

// ---------- Aplicar na Trilha ----------
// Para cada gestor e etapa ligada: pega a conclusão mais recente que conta
// (não conta "aguardando aprovação", "reprovado" nem data no futuro).
// Conclusão manual só é trocada se o perbras.info tiver uma mais nova (reciclagem).
async function pbAplicarNaTrilha() {
  const res = { novos: 0, atualizados: 0 };
  const etapas = trilhaEtapas.filter(e => e.ativo && (e.perbras_chaves || []).length);
  if (!etapas.length || !pbTreinos.length) return res;
  const hoje = hojeISO(), novos = [], atualiza = [];
  const porPessoa = {};
  pbTreinos.filter(t => !PB_NAO_CONTA.includes(t.status) && t.data_conclusao && t.data_conclusao <= hoje)
    .forEach(t => (porPessoa[t.pessoa_id] = porPessoa[t.pessoa_id] || []).push(t));
  for (const [pid, lista] of Object.entries(porPessoa)) {
    for (const e of etapas) {
      const melhor = lista.filter(t => pbChaves(t).some(k => e.perbras_chaves.includes(k)))
        .sort((a, b) => b.data_conclusao.localeCompare(a.data_conclusao))[0];
      if (!melhor) continue;
      const p = trilhaProg.find(x => x.pessoa_id === pid && x.etapa_id === e.id);
      const dados = { pessoa_id: pid, etapa_id: e.id, concluido_em: melhor.data_conclusao, perbras_id: melhor.id, data_validade: melhor.data_validade || null };
      if (!p) novos.push({ ...dados, comentario: 'Registrado automaticamente pelo perbras.info.' });
      else if (p.perbras_id ? (p.perbras_id !== melhor.id || p.concluido_em !== melhor.data_conclusao || (p.data_validade || null) !== dados.data_validade)
                            : melhor.data_conclusao > p.concluido_em) atualiza.push(dados);
    }
  }
  const upsert = async rows => {
    for (let i = 0; i < rows.length; i += 500) {
      const r = await authFetch(`${SUPA_URL}/trilha_progresso?on_conflict=pessoa_id,etapa_id`, {
        method: 'POST', body: JSON.stringify(rows.slice(i, i + 500)),
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      });
      if (!r.ok) throw new Error(await r.text());
    }
  };
  try {
    if (novos.length) await upsert(novos);
    if (atualiza.length) await upsert(atualiza);
    res.novos = novos.length; res.atualizados = atualiza.length;
    if (novos.length || atualiza.length) trilhaProg = await (await authFetch(`${SUPA_URL}/trilha_progresso?select=*`)).json();
  } catch (e) {
    toast(/perbras_id|data_validade/.test(e.message) ? 'Falta rodar o perbras_info_schema.sql no Supabase.' : 'Erro ao marcar a trilha: ' + e.message, true);
  }
  return res;
}

// ---------- Ligar cursos do perbras.info às etapas ----------
const PB_STOP = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E', 'EM', 'NO', 'NA', 'NOS', 'NAS', 'A', 'O', 'AS', 'OS', 'PARA', 'COM', 'EAD', 'PRESENCIAL', 'EXTERNO', 'RT', 'CURSO', 'TREINAMENTO']);
const pbTokens = s => pbNorm(s).split(' ').filter(t => t.length > 1 && !PB_STOP.has(t));
const pbNR = s => { const m = pbNorm(s).match(/\bNR\s*0*(\d{1,2})\b/); return m ? m[1] : null; };
// Sugestão de etapa pelo nome (0 a 1). NR diferente = nunca; origem EAD × presencial desempata.
function pbSugestao(nome, origem) {
  const tn = pbTokens(nome), nr = pbNR(nome);
  let melhor = null, nota = 0;
  for (const e of trilhaEtapas.filter(x => x.ativo)) {
    const enr = pbNR(e.nome);
    if ((nr || enr) && nr !== enr) continue;
    const te = pbTokens(e.nome);
    if (!tn.length || !te.length) continue;
    const comum = tn.filter(t => te.includes(t)).length;
    let s = comum / new Set([...tn, ...te]).size;
    if (nr && nr === enr) s += 0.4;
    const etapaEad = /\bEAD\b/.test(pbNorm(e.nome)) || /ead/i.test(e.modalidade || '');
    if (origem === 'EAD') s += etapaEad ? 0.1 : -0.1; else if (origem) s += etapaEad ? -0.1 : 0.05;
    if (s > nota) { nota = s; melhor = e; }
  }
  return nota >= 0.5 ? melhor : null;
}

function pbGrupos() {
  const g = {};
  pbTreinos.forEach(t => {
    const k = pbChaves(t)[0];
    const x = g[k] = g[k] || { chave: k, nomes: {}, origens: new Set(), pessoas: new Set(), treinos: [] };
    x.nomes[t.nome] = (x.nomes[t.nome] || 0) + 1; x.origens.add(t.origem); x.pessoas.add(t.pessoa_id); x.treinos.push(t);
  });
  return Object.values(g).map(x => {
    const nome = Object.entries(x.nomes).sort((a, b) => b[1] - a[1])[0][0];
    const etapa = pbEtapaDe(x.treinos[0]);
    const orig = [...x.origens][0];
    return { ...x, nome, etapa, sugestao: etapa ? null : pbSugestao(nome, orig), origem: orig };
  }).sort((a, b) => b.pessoas.size - a.pessoas.size || a.nome.localeCompare(b.nome));
}

async function pbLigar(chave, etapaId) {
  const grupo = pbGrupos().find(x => x.chave === chave); if (!grupo) return;
  const ks = [...new Set(grupo.treinos.flatMap(pbChaves))];
  try {
    for (const e of trilhaEtapas) {   // tira essas chaves de qualquer outra etapa
      const atuais = e.perbras_chaves || [];
      const fica = e.id === etapaId ? [...new Set([...atuais, ...ks])] : atuais.filter(k => !ks.includes(k));
      if (fica.length !== atuais.length) { await dbUpdate('trilha_etapas', e.id, { perbras_chaves: fica }); e.perbras_chaves = fica; }
    }
    const res = await pbAplicarNaTrilha();
    toast(etapaId ? `Ligado à etapa. ${res.novos ? res.novos + ' conclusão(ões) nova(s) na trilha.' : ''}` : 'Ligação desfeita. As conclusões que já estavam na trilha continuam.');
  } catch (e) { toast('Erro: ' + e.message, true); }
  renderPerbrasAdm();
}
async function pbUsarSugestoes() {
  const sug = pbGrupos().filter(x => !x.etapa && x.sugestao);
  if (!sug.length || !confirm(`Ligar ${sug.length} curso${sug.length > 1 ? 's' : ''} do perbras.info às etapas sugeridas? Confira a lista antes: dá pra desfazer um por um depois.`)) return;
  for (const x of sug) {
    const ks = [...new Set(x.treinos.flatMap(pbChaves))];
    const e = x.sugestao, fica = [...new Set([...(e.perbras_chaves || []), ...ks])];
    try { await dbUpdate('trilha_etapas', e.id, { perbras_chaves: fica }); e.perbras_chaves = fica; } catch (err) { toast('Erro: ' + err.message, true); break; }
  }
  const res = await pbAplicarNaTrilha();
  toast(`${sug.length} curso(s) ligado(s). Trilha: ${res.novos} etapa(s) concluída(s), ${res.atualizados} atualizada(s).`);
  renderPerbrasAdm();
  if (typeof renderTrilhaAdm === 'function') renderTrilhaAdm();
}

function renderPerbrasAdm() {
  const el = r$('taPerbras'); if (!el) return;
  if (!pbOk) {
    el.innerHTML = `<div class="card empty"><i class="ti ti-database-off" style="font-size:28px;display:block;margin-bottom:8px"></i>
      A ligação com o perbras.info ainda não foi ativada. Rode o <b>perbras_info_schema.sql</b> no SQL Editor do Supabase, publique a função <b>perbras-info</b> e recarregue a página.</div>`;
    return;
  }
  const gestores = trilhaGestoresAdm();
  const semMat = gestores.filter(g => !(rhPorPessoa[g.pessoa_id] || {}).matricula);
  const syncs = gestores.map(g => pbSync[g.pessoa_id]).filter(Boolean);
  const ultima = syncs.map(s => s.sincronizado_em).sort().pop();
  const comErro = gestores.filter(g => pbSync[g.pessoa_id] && pbSync[g.pessoa_id].erro);
  const nomeDif = gestores.filter(g => pbSync[g.pessoa_id] && pbSync[g.pessoa_id].ignorados > 0);
  const grupos = pbGrupos();
  const semLig = grupos.filter(x => !x.etapa), sug = semLig.filter(x => x.sugestao);
  const nomeG = pid => (gestores.find(g => g.pessoa_id === pid) || {}).nome || '—';

  const cats = [...new Set(trilhaEtapas.filter(e => e.ativo).map(e => e.categoria))];
  const opcoes = sel => '<option value="">— não ligar —</option>' + cats.map(c => `<optgroup label="${escHtml(c)}">${trilhaEtapas.filter(e => e.ativo && e.categoria === c).map(e => `<option value="${e.id}"${sel === e.id ? ' selected' : ''}>${escHtml(e.nome)}</option>`).join('')}</optgroup>`).join('');
  const termo = pbNorm(pbBusca);
  const lista = grupos.filter(x => (pbFiltro === 'todos' || (pbFiltro === 'sem' ? !x.etapa : !!x.etapa)) && (!termo || pbNorm(x.nome).includes(termo)));
  const chip = (k, l, n) => `<button class="qf-btn${pbFiltro === k ? ' active' : ''}" onclick="pbFiltro='${k}';renderPerbrasAdm()">${l} · ${n}</button>`;

  el.innerHTML = `
    <div class="card pb-topo">
      <div style="flex:1;min-width:240px">
        <div class="card-title" style="margin-bottom:4px"><i class="ti ti-refresh"></i> Treinamentos do perbras.info</div>
        <div class="rec-meta">${ultima ? `Última sincronização: ${new Date(ultima).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : 'Ainda não sincronizado.'}
          · ${pbTreinos.length} treinamentos de ${new Set(pbTreinos.map(t => t.pessoa_id)).size} gestores.
          Os cursos ligados a uma etapa marcam a trilha sozinhos, com a data e a validade do perbras.info.</div>
      </div>
      <button class="btn btn-primary" onclick="pbSincronizar()" ${pbRodando ? 'disabled' : ''}><i class="ti ti-refresh"></i> ${pbRodando ? 'Sincronizando...' : 'Sincronizar agora'}</button>
    </div>
    <div id="pbBarra">${pbProg && pbProg.erro ? `<div class="qse-aviso" style="margin:0 0 12px"><i class="ti ti-alert-triangle"></i><div>A última sincronização parou: ${escHtml(pbProg.erro)}</div></div>` : ''}</div>
    ${semMat.length || comErro.length || nomeDif.length ? `<div class="pb-avisos">
      ${semMat.length ? `<div><b>${semMat.length} gestor${semMat.length > 1 ? 'es' : ''} sem matrícula</b> no cadastro (não dá pra buscar no perbras.info): ${semMat.map(g => escHtml(g.nome)).join(', ')}.</div>` : ''}
      ${nomeDif.length ? `<div><b>Nome diferente no perbras.info</b> (registros ignorados por segurança; confira a matrícula): ${nomeDif.map(g => escHtml(g.nome)).join(', ')}.</div>` : ''}
      ${comErro.length ? `<div><b>Com erro na última sincronização:</b> ${comErro.map(g => `${escHtml(g.nome)} (${escHtml(pbSync[g.pessoa_id].erro)})`).join(', ')}.</div>` : ''}
    </div>` : ''}
    ${grupos.length ? `
    <div class="card">
      <div class="card-title" style="margin-bottom:4px"><i class="ti ti-link"></i> Ligar os cursos do perbras.info às etapas da Trilha</div>
      <div class="rec-meta" style="margin-bottom:10px">Escolha a etapa que cada curso conclui. Uma vez ligado, vale pra todos os gestores e pras próximas sincronizações. Desligar não apaga conclusões que já estão na trilha.</div>
      <div class="pb-filtros">
        ${chip('sem', 'Sem ligação', semLig.length)}${chip('com', 'Ligados', grupos.length - semLig.length)}${chip('todos', 'Todos', grupos.length)}
        <input type="text" placeholder="Buscar curso..." value="${escHtml(pbBusca)}" oninput="pbBusca=this.value;clearTimeout(window.pbT);window.pbT=setTimeout(()=>{renderPerbrasAdm();const i=document.querySelector('.pb-filtros input');if(i){i.focus();i.setSelectionRange(i.value.length,i.value.length);}},250)">
        ${sug.length ? `<button class="btn btn-sm" style="margin-left:auto" onclick="pbUsarSugestoes()"><i class="ti ti-wand"></i> Usar todas as sugestões (${sug.length})</button>` : ''}
      </div>
      ${lista.length ? `<div class="table-wrap"><table class="pb-tab">
        <thead><tr><th>Curso no perbras.info</th><th>Tipo</th><th>Gestores</th><th style="min-width:280px">Etapa da Trilha</th></tr></thead>
        <tbody>${lista.slice(0, 300).map(x => `<tr>
          <td><b>${escHtml(x.nome)}</b>${x.chave.startsWith('cod:') ? `<div class="rec-meta">código ${escHtml(x.chave.slice(4))}</div>` : ''}</td>
          <td>${[...x.origens].map(o => escHtml(PB_ORIGEM[o] || o || '—')).join(', ')}</td>
          <td title="${escHtml([...x.pessoas].map(nomeG).join(', '))}">${x.pessoas.size}</td>
          <td><select onchange="pbLigar('${escHtml(x.chave)}', this.value)">${opcoes(x.etapa ? x.etapa.id : '')}</select>
            ${x.sugestao ? `<div class="pb-sug"><i class="ti ti-bulb"></i> Sugestão: ${escHtml(x.sugestao.nome)} <button class="btn btn-sm" onclick="pbLigar('${escHtml(x.chave)}','${x.sugestao.id}')">Usar</button></div>` : ''}</td>
        </tr>`).join('')}</tbody></table></div>${lista.length > 300 ? `<div class="rec-meta" style="margin-top:8px">Mostrando 300 de ${lista.length}. Use a busca.</div>` : ''}`
        : `<div class="empty">${pbFiltro === 'sem' ? 'Todos os cursos já estão ligados (ou foram deixados de fora). 🎉' : 'Nada nesse filtro.'}</div>`}
    </div>` : ''}`;
  if (pbRodando) pbAtualizarBarra();
}

// ---------- Na trilha (gestor e RH) ----------
// Selo "perbras.info" e botão do certificado na linha da etapa.
function pbExtraEtapa(p) {
  if (!p || !p.perbras_id) return '';
  const t = pbTreinos.find(x => x.id === p.perbras_id);
  return (p.foto_url || !t || !t.tem_certificado ? '' : `<button class="tr-foto tr-foto-arq" title="Ver o certificado (perbras.info)" onclick="event.stopPropagation();pbAbrirCertificado('${escHtml(p.perbras_id)}')"><i class="ti ti-certificate"></i></button>`);
}
const pbSelo = p => p && p.perbras_id ? ' · <span class="pb-selo" title="Registrado automaticamente pelo perbras.info"><i class="ti ti-refresh"></i>perbras.info</span>' : '';

async function pbAbrirCertificado(id) {
  const w = window.open('', '_blank');
  try {
    const r = await pbChamar({ acao: 'certificado', id });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.erro || 'perbras-info respondeu ' + r.status); }
    let url;
    if ((r.headers.get('Content-Type') || '').includes('application/json')) url = (await r.json()).url;
    else url = URL.createObjectURL(await r.blob());
    if (!url) throw new Error('sem link');
    if (w) w.location = url; else window.open(url, '_blank');
  } catch (e) { if (w) w.close(); toast('Não abriu o certificado: ' + e.message, true); }
}

// ---------- Montagem: aba no Trilha & Auxílios + estilos ----------
(function pbMontar() {
  const css = `
  .pb-topo { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
  .pb-barra { height: 8px; border-radius: 999px; background: var(--bg2); overflow: hidden; margin: 4px 0 6px; }
  .pb-barra span { display: block; height: 100%; background: var(--perbras-azul, #1A88FF); transition: width .4s; }
  #pbBarra { margin: -4px 0 12px; }
  .pb-avisos { background: var(--amber-bg); color: var(--amber-text); border-radius: var(--radius-md, 10px); padding: 10px 14px; font-size: 12.5px; line-height: 1.55; margin-bottom: 14px; display: flex; flex-direction: column; gap: 6px; }
  .pb-filtros { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 10px; }
  .pb-filtros input { min-width: 200px; }
  .pb-tab select { width: 100%; max-width: 420px; }
  .pb-sug { font-size: 11.5px; color: var(--text2); margin-top: 5px; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .pb-sug .btn { padding: 2px 10px; font-size: 11px; }
  .pb-selo { display: inline-flex; align-items: center; gap: 3px; font-size: 10.5px; font-weight: 600; color: var(--blue-text); background: var(--blue-bg); border-radius: 999px; padding: 0 7px; }
  button.tr-foto-arq { border: 0; cursor: pointer; }
  `;
  document.head.insertAdjacentHTML('beforeend', `<style>${css}</style>`);
  const tabs = document.querySelector('#page-trilhaadm > .tl-tabs');
  if (tabs) tabs.insertAdjacentHTML('beforeend', `<button class="tl-tab" onclick="switchTrilhaTab('perbras',this);renderPerbrasAdm()"><i class="ti ti-refresh"></i> perbras.info</button>`);
  const ead = r$('ta-ead');
  if (ead) ead.insertAdjacentHTML('afterend', `<div class="ta-sub" id="ta-perbras"><div id="taPerbras"><div class="loading">Carregando...</div></div></div>`);
})();
