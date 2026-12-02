// ============================================================
// CURSOS EAD DENTRO DO MAIS GESTOR
// RH (admin): Trilha & Auxílios > Cursos EAD — cadastra cursos, módulos
// (PDF, vídeo, texto) e prova de múltipla escolha.
// Gestor: menu "Cursos EAD" — faz o curso, a prova e baixa o certificado.
// A conclusão (e a marcação da etapa na Trilha) é feita pelo banco, nas
// funções ead_concluir / ead_corrigir_prova (ead_schema.sql).
// Usa as funções globais do index.html (r$, authFetch, toast, escHtml...).
// ============================================================

let eadOk = true, eadCursos = [], eadModulos = [], eadQuestoes = [], eadGabarito = {};
let eadVistos = [], eadConclusoes = [], eadTentativas = [];
let eadCursoAberto = null, eadItemAberto = null, eadPreview = false, eadEditId = null;
let eadModEditId = null, eadQEditId = null, eadUrlCache = {};

const EAD_TIPO = { pdf: ['PDF', 'ti-file-type-pdf'], video: ['Vídeo', 'ti-movie'], texto: ['Texto', 'ti-align-left'] };
const eadPid = () => (profile && profile.pessoa_id) || null;
const eadMods = cid => eadModulos.filter(m => m.curso_id === cid).sort((a, b) => a.ordem - b.ordem);
const eadQs = cid => eadQuestoes.filter(q => q.curso_id === cid).sort((a, b) => a.ordem - b.ordem);
const eadCurso = cid => eadCursos.find(c => c.id === cid);
const eadEtapa = c => c && c.etapa_id ? trilhaEtapas.find(e => e.id === c.etapa_id) : null;
const eadCarga = c => c.carga_horaria || (eadEtapa(c) || {}).carga_horaria || null;
const eadVisto = (mid, pid = eadPid()) => eadVistos.some(v => v.modulo_id === mid && v.pessoa_id === pid);
const eadConcl = (cid, pid = eadPid()) => eadConclusoes.find(x => x.curso_id === cid && x.pessoa_id === pid);
const eadCursoDaEtapa = etapaId => eadCursos.find(c => c.publicado && c.etapa_id === etapaId);
function eadStatus(c, pid = eadPid()) {
  const mods = eadMods(c.id), vistos = mods.filter(m => eadVisto(m.id, pid)).length;
  const qs = eadQs(c.id), tents = eadTentativas.filter(t => t.curso_id === c.id && t.pessoa_id === pid);
  const melhor = tents.length ? Math.max(...tents.map(t => Number(t.nota))) : null;
  return { mods, vistos, total: mods.length, temProva: qs.length > 0, tents, melhor,
    aprovado: tents.some(t => t.aprovado), concl: eadConcl(c.id, pid) };
}

async function eadGet(path) {
  const r = await authFetch(`${SUPA_URL}/${path}`);
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}
async function carregarEad() {
  try {
    eadCursos = await eadGet('ead_cursos?select=*&order=ordem.asc,titulo.asc');
    [eadModulos, eadQuestoes, eadVistos, eadConclusoes, eadTentativas] = await Promise.all([
      eadGet('ead_modulos?select=*&order=ordem.asc'),
      eadGet('ead_questoes?select=*&order=ordem.asc'),
      eadGet('ead_modulos_vistos?select=*'),
      eadGet('ead_conclusoes?select=*'),
      eadGet('ead_tentativas?select=*&order=created_at.desc'),
    ]);
    if (profile && profile.role === 'admin') {
      eadGabarito = Object.fromEntries((await eadGet('ead_gabarito?select=*')).map(g => [g.questao_id, g.correta]));
    }
    eadOk = true;
  } catch (e) {
    eadOk = false; console.warn('Cursos EAD: rode ead_schema.sql no Supabase.', e.message);
  }
}

// ---------- arquivos (bucket privado "ead") ----------
async function eadUrl(path) {
  const c = eadUrlCache[path];
  if (c && c.ate > Date.now()) return c.url;
  const r = await authFetch(`${SUPA_STORAGE}/object/sign/ead/${path}`, { method: 'POST', body: JSON.stringify({ expiresIn: 7200 }) });
  if (!r.ok) throw new Error(await r.text());
  const j = await r.json();
  const url = SUPA_STORAGE + (j.signedURL || j.signedUrl);
  eadUrlCache[path] = { url, ate: Date.now() + 100 * 60e3 };
  return url;
}
async function eadUpload(file, cursoId, onProg) {
  if (!session || session.expires_at < Date.now() + 10 * 60e3) await authRefresh();
  const ext = ((file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin').slice(0, 5);
  const path = `${cursoId}/${crypto.randomUUID()}.${ext}`;
  await new Promise((ok, erro) => {
    const x = new XMLHttpRequest();
    x.open('POST', `${SUPA_STORAGE}/object/ead/${path}`);
    x.setRequestHeader('apikey', SUPA_KEY);
    x.setRequestHeader('Authorization', 'Bearer ' + session.access_token);
    x.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    x.upload.onprogress = e => { if (e.lengthComputable && onProg) onProg(e.loaded / e.total); };
    x.onload = () => {
      if (x.status < 300) return ok();
      const t = x.responseText || '';
      erro(new Error(x.status === 413 || /too large|exceed|maximum/i.test(t)
        ? 'O arquivo passou do limite de tamanho do Supabase (no plano gratuito, 50 MB por arquivo). Comprima o vídeo ou divida em partes.'
        : 'Falha no envio: ' + t));
    };
    x.onerror = () => erro(new Error('Falha de conexão no envio do arquivo.'));
    x.send(file);
  });
  return path;
}
async function eadApagarArquivos(paths) {
  paths = paths.filter(Boolean); if (!paths.length) return;
  await authFetch(`${SUPA_STORAGE}/object/ead`, { method: 'DELETE', body: JSON.stringify({ prefixes: paths }) }).catch(() => {});
}

// ============================================================
// RH: lista de cursos e editor
// ============================================================
function renderEadAdm() {
  const el = r$('taEad'); if (!el) return;
  if (!eadOk) { el.innerHTML = `<div class="card empty"><i class="ti ti-database-off" style="font-size:28px;display:block;margin-bottom:8px"></i>Os Cursos EAD ainda não foram ligados no banco. Rode o arquivo <b>ead_schema.sql</b> no SQL Editor do Supabase e recarregue a página.</div>`; return; }
  if (eadEditId && eadCurso(eadEditId)) { el.innerHTML = eadEditorHtml(eadCurso(eadEditId)); return; }
  eadEditId = null;
  const linhas = eadCursos.map(c => {
    const e = eadEtapa(c), nm = eadMods(c.id).length, nq = eadQs(c.id).length;
    const nc = eadConclusoes.filter(x => x.curso_id === c.id).length;
    return `<tr class="rec-row" onclick="eadEditar('${c.id}')">
      <td><b>${escHtml(c.titulo)}</b>${eadCarga(c) ? `<div class="rec-meta">${eadCarga(c)}h</div>` : ''}</td>
      <td>${e ? escHtml(e.nome) + `<div class="rec-meta">${escHtml(e.categoria)}</div>` : '<span class="rec-meta">Sem etapa ligada</span>'}</td>
      <td>${nm}</td><td>${nq ? nq + ' questões' : '<span class="rec-meta">Sem prova</span>'}</td>
      <td>${c.publicado ? '<span class="badge b-g">Publicado</span>' : '<span class="badge b-n">Rascunho</span>'}</td>
      <td>${nc}</td>
    </tr>`;
  }).join('');
  el.innerHTML = `<div class="toolbar">
      <p style="font-size:12.5px;color:var(--text2);max-width:640px;line-height:1.6">Cursos feitos aqui no portal: o gestor estuda os módulos, faz a prova (se tiver) e baixa o certificado. Ao concluir, a etapa ligada da Trilha é marcada sozinha.</p>
      <button class="btn btn-primary" onclick="eadAbrirCursoForm(null)" style="margin-left:auto"><i class="ti ti-plus"></i> Novo curso</button>
    </div>
    ${eadCursos.length ? `<div class="table-wrap"><table><thead><tr><th>Curso</th><th>Etapa da Trilha</th><th>Módulos</th><th>Prova</th><th>Status</th><th>Concluíram</th></tr></thead><tbody>${linhas}</tbody></table></div>`
      : `<div class="card empty"><i class="ti ti-device-laptop" style="font-size:28px;display:block;margin-bottom:8px"></i>Nenhum curso ainda. Clique em <b>Novo curso</b> para começar.</div>`}`;
}
function eadEditar(id) { eadEditId = id; renderEadAdm(); window.scrollTo(0, 0); }

function eadEditorHtml(c) {
  const mods = eadMods(c.id), qs = eadQs(c.id), e = eadEtapa(c);
  const concl = eadConclusoes.filter(x => x.curso_id === c.id).sort((a, b) => String(b.concluido_em).localeCompare(String(a.concluido_em)));
  const nomeP = pid => (pessoas.find(p => p.id === pid) || {}).nome || '—';
  const modHtml = mods.map((m, i) => `<div class="ead-adm-row">
      <span class="ead-num">${i + 1}</span><i class="ti ${EAD_TIPO[m.tipo][1]} ead-tipo-ico"></i>
      <div style="flex:1;min-width:0"><b>${escHtml(m.titulo)}</b><div class="rec-meta">${EAD_TIPO[m.tipo][0]}${m.tipo !== 'texto' && !m.arquivo_path ? ' · <span style="color:var(--red-text)">sem arquivo</span>' : ''}</div></div>
      ${m.arquivo_path ? `<button class="icon-btn" title="Abrir arquivo" onclick="eadAbrirArquivo('${m.arquivo_path}')"><i class="ti ti-external-link"></i></button>` : ''}
      <button class="icon-btn" title="Subir" ${i === 0 ? 'disabled' : ''} onclick="eadMoverModulo('${m.id}',-1)"><i class="ti ti-arrow-up"></i></button>
      <button class="icon-btn" title="Descer" ${i === mods.length - 1 ? 'disabled' : ''} onclick="eadMoverModulo('${m.id}',1)"><i class="ti ti-arrow-down"></i></button>
      <button class="icon-btn" title="Editar" onclick="eadAbrirModuloForm('${m.id}')"><i class="ti ti-pencil"></i></button>
      <button class="icon-btn" title="Excluir" onclick="eadExcluirModulo('${m.id}')"><i class="ti ti-trash"></i></button>
    </div>`).join('');
  const qHtml = qs.map((q, i) => `<div class="ead-adm-q">
      <div style="display:flex;gap:8px;align-items:flex-start"><span class="ead-num">${i + 1}</span><b style="flex:1">${escHtml(q.enunciado)}</b>
        <button class="icon-btn" title="Editar" onclick="eadAbrirQuestaoForm('${q.id}')"><i class="ti ti-pencil"></i></button>
        <button class="icon-btn" title="Excluir" onclick="eadExcluirQuestao('${q.id}')"><i class="ti ti-trash"></i></button></div>
      <ol class="ead-alts" type="a">${(q.alternativas || []).map((a, k) => `<li class="${eadGabarito[q.id] === k ? 'certa' : ''}">${escHtml(a)}${eadGabarito[q.id] === k ? ' <i class="ti ti-check"></i>' : ''}</li>`).join('')}</ol>
      ${eadGabarito[q.id] == null ? '<div class="rec-meta" style="color:var(--red-text)">Sem alternativa certa marcada</div>' : ''}
    </div>`).join('');
  return `<div class="ead-adm-head">
      <button class="btn btn-sm" onclick="eadEditId=null;renderEadAdm()"><i class="ti ti-arrow-left"></i> Cursos</button>
      <div style="flex:1;min-width:200px"><div class="ead-adm-tit">${escHtml(c.titulo)} ${c.publicado ? '<span class="badge b-g">Publicado</span>' : '<span class="badge b-n">Rascunho</span>'}</div>
        <div class="rec-meta">${[e ? 'Trilha: ' + e.nome : 'Sem etapa da Trilha', eadCarga(c) ? eadCarga(c) + 'h' : null, qs.length ? 'nota mínima ' + Number(c.nota_minima).toLocaleString('pt-BR') : 'sem prova'].filter(Boolean).map(escHtml).join(' · ')}</div></div>
      <button class="btn btn-sm" onclick="eadAbrirCursoForm('${c.id}')"><i class="ti ti-settings"></i> Dados do curso</button>
      <button class="btn btn-sm" onclick="eadPreVisualizar('${c.id}')"><i class="ti ti-eye"></i> Pré-visualizar</button>
      <button class="btn btn-sm ${c.publicado ? '' : 'btn-primary'}" onclick="eadPublicar('${c.id}', ${!c.publicado})"><i class="ti ${c.publicado ? 'ti-eye-off' : 'ti-send'}"></i> ${c.publicado ? 'Despublicar' : 'Publicar'}</button>
      <button class="btn btn-sm btn-danger" onclick="eadExcluirCurso('${c.id}')"><i class="ti ti-trash"></i></button>
    </div>
    ${c.descricao ? `<div class="card" style="font-size:13px;color:var(--text2);line-height:1.6">${escHtml(c.descricao)}</div>` : ''}
    <div class="card"><div class="card-title" style="display:flex;align-items:center;gap:8px">Módulos <small>— o gestor vê nesta ordem e marca cada um como concluído</small>
      <button class="btn btn-sm btn-primary" style="margin-left:auto" onclick="eadAbrirModuloForm(null)"><i class="ti ti-plus"></i> Módulo</button></div>
      ${modHtml || '<div class="rec-meta">Nenhum módulo ainda. Adicione PDFs, vídeos ou textos.</div>'}</div>
    <div class="card"><div class="card-title" style="display:flex;align-items:center;gap:8px">Prova <small>— múltipla escolha; sem questões, o curso conclui quando o gestor vê todos os módulos</small>
      <button class="btn btn-sm btn-primary" style="margin-left:auto" onclick="eadAbrirQuestaoForm(null)"><i class="ti ti-plus"></i> Questão</button></div>
      ${qHtml || '<div class="rec-meta">Sem prova.</div>'}</div>
    <div class="card"><div class="card-title">Quem concluiu <small>— ${concl.length}</small></div>
      ${concl.length ? concl.map(x => `<div class="ead-adm-row"><i class="ti ti-certificate" style="color:var(--perbras-azul)"></i>
        <div style="flex:1"><b>${escHtml(nomeP(x.pessoa_id))}</b><div class="rec-meta">${new Date(x.concluido_em).toLocaleDateString('pt-BR')}${x.nota != null ? ' · nota ' + Number(x.nota).toLocaleString('pt-BR') : ''} · código ${escHtml(x.codigo)}</div></div>
        <button class="btn btn-sm" onclick="eadCertificado('${c.id}','${x.pessoa_id}', this)"><i class="ti ti-download"></i> Certificado</button></div>`).join('')
      : '<div class="rec-meta">Ninguém concluiu ainda.</div>'}</div>`;
}

// ----- dados do curso -----
function eadAbrirCursoForm(id) {
  const c = id ? eadCurso(id) : null;
  r$('eadCfTitulo').textContent = c ? 'Dados do curso' : 'Novo curso';
  r$('eadCfNome').value = c ? c.titulo : '';
  r$('eadCfDesc').value = c ? (c.descricao || '') : '';
  const cats = [...new Set(trilhaEtapas.filter(e => e.ativo).map(e => e.categoria))].sort((a, b) => (a === 'Cursos EAD' ? -1 : b === 'Cursos EAD' ? 1 : a.localeCompare(b)));
  r$('eadCfEtapa').innerHTML = '<option value="">— Nenhuma —</option>' + cats.map(cat => `<optgroup label="${escHtml(cat)}">${trilhaEtapas.filter(e => e.ativo && e.categoria === cat).map(e => `<option value="${e.id}">${escHtml(e.nome)}${e.carga_horaria ? ' (' + e.carga_horaria + 'h)' : ''}</option>`).join('')}</optgroup>`).join('');
  r$('eadCfEtapa').value = c && c.etapa_id ? c.etapa_id : '';
  r$('eadCfCarga').value = c && c.carga_horaria ? c.carga_horaria : '';
  r$('eadCfNota').value = c ? Number(c.nota_minima) : 6;
  r$('eadCfSalvar').dataset.id = id || '';
  r$('mEadCurso').classList.add('open');
}
function eadCfEtapaMudou() {
  const e = trilhaEtapas.find(x => x.id === r$('eadCfEtapa').value);
  if (e && !r$('eadCfNome').value.trim()) r$('eadCfNome').value = e.nome;
  if (e && e.carga_horaria && !r$('eadCfCarga').value) r$('eadCfCarga').value = e.carga_horaria;
}
async function eadSalvarCurso() {
  const id = r$('eadCfSalvar').dataset.id;
  const dados = {
    titulo: r$('eadCfNome').value.trim(), descricao: r$('eadCfDesc').value.trim() || null,
    etapa_id: r$('eadCfEtapa').value || null,
    carga_horaria: parseInt(r$('eadCfCarga').value) || null,
    nota_minima: Math.min(10, Math.max(0, parseFloat(String(r$('eadCfNota').value).replace(',', '.')) || 6)),
  };
  if (!dados.titulo) { toast('Dê um nome para o curso.', true); return; }
  if (dados.etapa_id) {
    const outro = eadCursos.find(c => c.etapa_id === dados.etapa_id && c.id !== id);
    if (outro) { toast(`Essa etapa já está ligada ao curso "${outro.titulo}".`, true); return; }
  }
  try {
    if (id) { const [c] = await dbUpdate('ead_cursos', id, dados); Object.assign(eadCurso(id), c || dados); }
    else { const [c] = await dbInsert('ead_cursos', { ...dados, ordem: eadCursos.length }); eadCursos.push(c); eadEditId = c.id; }
    fecharModal('mEadCurso'); toast('Curso salvo.'); renderEadAdm();
  } catch (e) { toast('Erro: ' + e.message, true); }
}
async function eadPublicar(id, pub) {
  const c = eadCurso(id);
  if (pub && !eadMods(id).length) { toast('Adicione pelo menos um módulo antes de publicar.', true); return; }
  if (pub && eadMods(id).some(m => m.tipo !== 'texto' && !m.arquivo_path)) { toast('Tem módulo sem arquivo. Corrija antes de publicar.', true); return; }
  if (pub && eadQs(id).some(q => eadGabarito[q.id] == null)) { toast('Tem questão sem a alternativa certa marcada.', true); return; }
  try { await dbUpdate('ead_cursos', id, { publicado: pub }); c.publicado = pub; toast(pub ? 'Curso publicado: os gestores já veem.' : 'Curso despublicado.'); renderEadAdm(); }
  catch (e) { toast('Erro: ' + e.message, true); }
}
async function eadExcluirCurso(id) {
  const c = eadCurso(id), nc = eadConclusoes.filter(x => x.curso_id === id).length;
  if (!confirm(`Excluir o curso "${c.titulo}"?${nc ? `\n\n${nc} pessoa(s) já concluíram: os certificados deixam de existir (a etapa da Trilha continua concluída).` : ''}\n\nOs arquivos também serão apagados.`)) return;
  try {
    await eadApagarArquivos(eadMods(id).map(m => m.arquivo_path));
    await dbDelete('ead_cursos', id);
    eadCursos = eadCursos.filter(x => x.id !== id); eadModulos = eadModulos.filter(m => m.curso_id !== id); eadQuestoes = eadQuestoes.filter(q => q.curso_id !== id);
    eadEditId = null; toast('Curso excluído.'); renderEadAdm();
  } catch (e) { toast('Erro: ' + e.message, true); }
}

// ----- módulos -----
function eadAbrirModuloForm(id) {
  const m = id ? eadModulos.find(x => x.id === id) : null;
  eadModEditId = id;
  r$('eadMfTitulo').textContent = m ? 'Editar módulo' : 'Novo módulo';
  r$('eadMfNome').value = m ? m.titulo : '';
  document.querySelectorAll('input[name="eadMfTipo"]').forEach(i => { i.checked = i.value === (m ? m.tipo : 'pdf'); });
  r$('eadMfTexto').value = m ? (m.texto || '') : '';
  r$('eadMfArq').value = '';
  r$('eadMfAtual').textContent = m && m.arquivo_path ? 'Já tem arquivo. Escolha outro só se quiser trocar.' : '';
  r$('eadMfProg').style.display = 'none';
  eadMfTipoMudou();
  r$('mEadModulo').classList.add('open');
}
function eadMfTipoMudou() {
  const t = (document.querySelector('input[name="eadMfTipo"]:checked') || {}).value || 'pdf';
  r$('eadMfArqWrap').style.display = t === 'texto' ? 'none' : '';
  r$('eadMfArq').accept = t === 'pdf' ? 'application/pdf,.pdf' : 'video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov';
  r$('eadMfDica').textContent = t === 'video' ? 'MP4 é o formato que abre em qualquer celular. No plano gratuito do Supabase, até 50 MB por vídeo.' : t === 'pdf' ? 'Arquivo PDF.' : '';
  r$('eadMfTextoWrap').style.display = t === 'texto' ? '' : 'none';
}
async function eadSalvarModulo() {
  const cid = eadEditId, m = eadModEditId ? eadModulos.find(x => x.id === eadModEditId) : null;
  const tipo = (document.querySelector('input[name="eadMfTipo"]:checked') || {}).value || 'pdf';
  const titulo = r$('eadMfNome').value.trim(), file = r$('eadMfArq').files[0];
  if (!titulo) { toast('Dê um título para o módulo.', true); return; }
  if (tipo !== 'texto' && !file && !(m && m.arquivo_path && m.tipo === tipo)) { toast('Escolha o arquivo.', true); return; }
  if (tipo === 'texto' && !r$('eadMfTexto').value.trim()) { toast('Escreva o texto do módulo.', true); return; }
  const btn = r$('eadMfSalvar'); btn.disabled = true;
  try {
    const dados = { titulo, tipo, texto: tipo === 'texto' ? r$('eadMfTexto').value.trim() : null };
    let velho = null;
    if (tipo === 'texto') { dados.arquivo_path = null; velho = m && m.arquivo_path; }
    else if (file) {
      r$('eadMfProg').style.display = ''; const bar = r$('eadMfProgBar'), txt = r$('eadMfProgTxt');
      dados.arquivo_path = await eadUpload(file, cid, p => { bar.style.width = Math.round(p * 100) + '%'; txt.textContent = `Enviando ${Math.round(p * 100)}%`; });
      velho = m && m.arquivo_path;
    }
    if (m) { await dbUpdate('ead_modulos', m.id, dados); Object.assign(m, dados); }
    else { const [n] = await dbInsert('ead_modulos', { ...dados, curso_id: cid, ordem: eadMods(cid).length }); eadModulos.push(n); }
    if (velho) await eadApagarArquivos([velho]);
    fecharModal('mEadModulo'); toast('Módulo salvo.'); renderEadAdm();
  } catch (e) { toast('Erro: ' + e.message, true); }
  finally { btn.disabled = false; }
}
async function eadMoverModulo(id, dir) {
  const mods = eadMods(eadEditId), i = mods.findIndex(m => m.id === id), j = i + dir;
  if (j < 0 || j >= mods.length) return;
  [mods[i], mods[j]] = [mods[j], mods[i]];
  try {
    // regrava a posição de todos os que mudaram (0, 1, 2...), sem buracos nem empates
    await Promise.all(mods.map((m, k) => m.ordem === k ? null : dbUpdate('ead_modulos', m.id, { ordem: k })).filter(Boolean));
    mods.forEach((m, k) => { m.ordem = k; });
    renderEadAdm();
  } catch (e) { toast('Erro: ' + e.message, true); }
}
async function eadExcluirModulo(id) {
  const m = eadModulos.find(x => x.id === id);
  if (!confirm(`Excluir o módulo "${m.titulo}"?`)) return;
  try {
    await dbDelete('ead_modulos', id); await eadApagarArquivos([m.arquivo_path]);
    eadModulos = eadModulos.filter(x => x.id !== id); toast('Módulo excluído.'); renderEadAdm();
  } catch (e) { toast('Erro: ' + e.message, true); }
}
async function eadAbrirArquivo(path) {
  const w = window.open('', '_blank');
  try { const u = await eadUrl(path); if (w) w.location = u; else location.href = u; }
  catch (e) { if (w) w.close(); toast('Não abriu o arquivo: ' + e.message, true); }
}

// ----- questões -----
function eadAbrirQuestaoForm(id) {
  const q = id ? eadQuestoes.find(x => x.id === id) : null;
  eadQEditId = id;
  r$('eadQfTitulo').textContent = q ? 'Editar questão' : 'Nova questão';
  r$('eadQfEnun').value = q ? q.enunciado : '';
  const alts = q ? [...q.alternativas] : [];
  while (alts.length < 4) alts.push('');
  eadQfRender(alts, q ? eadGabarito[q.id] : null);
  r$('mEadQuestao').classList.add('open');
}
function eadQfRender(alts, certa) {
  r$('eadQfAlts').innerHTML = alts.map((a, k) => `<div class="ead-qf-alt">
    <label title="Marcar como a certa"><input type="radio" name="eadQfCerta" value="${k}" ${certa === k ? 'checked' : ''}> <b>${String.fromCharCode(97 + k)})</b></label>
    <input type="text" class="eadQfAlt" value="${escHtml(a)}" placeholder="Alternativa ${String.fromCharCode(97 + k)}">
  </div>`).join('');
  r$('eadQfMais').style.display = alts.length >= 6 ? 'none' : '';
}
function eadQfMaisAlt() {
  const alts = [...document.querySelectorAll('.eadQfAlt')].map(i => i.value);
  const c = document.querySelector('input[name="eadQfCerta"]:checked');
  alts.push(''); eadQfRender(alts, c ? +c.value : null);
}
async function eadSalvarQuestao() {
  const enunciado = r$('eadQfEnun').value.trim();
  const brutas = [...document.querySelectorAll('.eadQfAlt')].map(i => i.value.trim());
  const c = document.querySelector('input[name="eadQfCerta"]:checked');
  if (!enunciado) { toast('Escreva a pergunta.', true); return; }
  if (!c || !brutas[+c.value]) { toast('Marque qual alternativa é a certa (e preencha o texto dela).', true); return; }
  // tira as alternativas em branco e acerta a posição da certa
  const alternativas = [], certaTxtIdx = +c.value; let correta = null;
  brutas.forEach((a, k) => { if (a) { if (k === certaTxtIdx) correta = alternativas.length; alternativas.push(a); } });
  if (alternativas.length < 2) { toast('Coloque pelo menos duas alternativas.', true); return; }
  try {
    let q = eadQEditId ? eadQuestoes.find(x => x.id === eadQEditId) : null;
    if (q) { await dbUpdate('ead_questoes', q.id, { enunciado, alternativas }); Object.assign(q, { enunciado, alternativas }); }
    else { [q] = await dbInsert('ead_questoes', { curso_id: eadEditId, enunciado, alternativas, ordem: eadQs(eadEditId).length }); eadQuestoes.push(q); }
    const r = await authFetch(`${SUPA_URL}/ead_gabarito`, { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ questao_id: q.id, correta }) });
    if (!r.ok) throw new Error(await r.text());
    eadGabarito[q.id] = correta;
    fecharModal('mEadQuestao'); toast('Questão salva.'); renderEadAdm();
  } catch (e) { toast('Erro: ' + e.message, true); }
}
async function eadExcluirQuestao(id) {
  if (!confirm('Excluir esta questão?')) return;
  try { await dbDelete('ead_questoes', id); eadQuestoes = eadQuestoes.filter(x => x.id !== id); delete eadGabarito[id]; toast('Questão excluída.'); renderEadAdm(); }
  catch (e) { toast('Erro: ' + e.message, true); }
}

function eadPreVisualizar(id) {
  eadPreview = true; eadCursoAberto = id; eadItemAberto = null;
  goPage('ead', null); renderEadGestor(); window.scrollTo(0, 0);
}

// ============================================================
// GESTOR: meus cursos e o player
// ============================================================
function renderEadGestor() {
  const el = r$('eadGestor'); if (!el) return;
  if (!eadOk) { el.innerHTML = '<div class="card empty">Os cursos ainda não estão disponíveis.</div>'; return; }
  const aberto = !!(eadCursoAberto && eadCurso(eadCursoAberto));
  document.querySelectorAll('#page-ead .ead-so-lista').forEach(x => { x.style.display = aberto ? 'none' : ''; });
  if (aberto) { eadPlayer(eadCurso(eadCursoAberto)); return; }
  eadCursoAberto = null; eadPreview = false;
  const tit = r$('eadListaTit'); if (tit) tit.style.display = profile && profile.role === 'gestor' ? '' : 'none';
  const cursos = eadCursos.filter(c => c.publicado);
  if (!cursos.length) { el.innerHTML = '<div class="card empty"><i class="ti ti-device-laptop" style="font-size:28px;display:block;margin-bottom:8px"></i>Nenhum curso disponível ainda. Assim que o RH publicar, eles aparecem aqui.</div>'; return; }
  const ordem = c => { const s = eadStatus(c); return s.concl ? 2 : s.vistos ? 0 : 1; };
  el.innerHTML = `<div class="ead-grid">${cursos.slice().sort((a, b) => ordem(a) - ordem(b) || a.ordem - b.ordem).map(c => {
    const s = eadStatus(c), e = eadEtapa(c);
    const pct = s.concl ? 100 : Math.round((s.vistos + (s.temProva && s.aprovado ? 1 : 0)) / Math.max(1, s.total + (s.temProva ? 1 : 0)) * 100);
    const st = s.concl ? '<span class="badge b-g"><i class="ti ti-check"></i> Concluído</span>' : s.vistos ? '<span class="badge b-b">Em andamento</span>' : '<span class="badge b-n">Não iniciado</span>';
    return `<div class="ead-card" onclick="eadAbrirCurso('${c.id}')">
      <div class="ead-card-top"><span class="ead-card-ico"><i class="ti ti-device-laptop"></i></span>${st}</div>
      <div class="ead-card-tit">${escHtml(c.titulo)}</div>
      <div class="rec-meta">${[eadCarga(c) ? eadCarga(c) + 'h' : null, `${s.total} módulo${s.total === 1 ? '' : 's'}`, s.temProva ? 'com prova' : null, e ? `vale ${e.pontos} pts na Trilha` : null].filter(Boolean).join(' · ')}</div>
      <div class="ead-bar"><span style="width:${pct}%"></span></div>
      <button class="btn btn-sm ${s.concl ? '' : 'btn-primary'}" onclick="event.stopPropagation();eadAbrirCurso('${c.id}'${s.concl ? ",'cert'" : ''})">${s.concl ? '<i class="ti ti-certificate"></i> Ver certificado' : s.vistos ? '<i class="ti ti-player-play"></i> Continuar' : '<i class="ti ti-player-play"></i> Começar'}</button>
    </div>`;
  }).join('')}</div>`;
}

function eadAbrirCurso(id, item) {
  eadCursoAberto = id; eadItemAberto = item || null;
  const nav = r$('navItemEad');
  goPage('ead', nav && nav.offsetParent !== null ? nav : null);
  renderEadGestor(); window.scrollTo(0, 0);
}
function eadFecharCurso() {
  const eraPreview = eadPreview;
  eadCursoAberto = null; eadItemAberto = null; eadPreview = false;
  if (eraPreview) { goPage('trilhaadm', document.querySelector('.nav-item[onclick*="trilhaadm"]')); renderEadAdm(); return; }
  renderEadGestor();
}

// Primeiro item pendente: módulo não visto > prova > certificado.
function eadItemInicial(c) {
  const s = eadStatus(c);
  if (s.concl) return 'cert';
  const m = s.mods.find(x => !eadVisto(x.id));
  if (m) return m.id;
  return s.temProva ? 'prova' : (s.mods[0] || {}).id || 'prova';
}

function eadPlayer(c) {
  const el = r$('eadGestor'), s = eadStatus(c);
  if (!eadItemAberto) eadItemAberto = eadPreview ? ((s.mods[0] || {}).id || 'prova') : eadItemInicial(c);
  const todosVistos = s.vistos === s.total;
  const itens = s.mods.map((m, i) => `<button class="ead-item${eadItemAberto === m.id ? ' on' : ''}${eadVisto(m.id) ? ' ok' : ''}" onclick="eadItemAberto='${m.id}';renderEadGestor()">
      <span class="ead-item-chk">${eadVisto(m.id) ? '<i class="ti ti-check"></i>' : i + 1}</span>
      <span class="ead-item-txt">${escHtml(m.titulo)}<small><i class="ti ${EAD_TIPO[m.tipo][1]}"></i> ${EAD_TIPO[m.tipo][0]}</small></span></button>`).join('')
    + (s.temProva ? `<button class="ead-item${eadItemAberto === 'prova' ? ' on' : ''}${s.aprovado ? ' ok' : ''}" onclick="eadItemAberto='prova';renderEadGestor()">
      <span class="ead-item-chk">${s.aprovado ? '<i class="ti ti-check"></i>' : todosVistos || eadPreview ? '<i class="ti ti-pencil"></i>' : '<i class="ti ti-lock"></i>'}</span>
      <span class="ead-item-txt">Prova<small>${s.melhor != null ? 'melhor nota ' + s.melhor.toLocaleString('pt-BR') : 'nota mínima ' + Number(c.nota_minima).toLocaleString('pt-BR')}</small></span></button>` : '')
    + `<button class="ead-item${eadItemAberto === 'cert' ? ' on' : ''}${s.concl ? ' ok' : ''}" onclick="eadItemAberto='cert';renderEadGestor()">
      <span class="ead-item-chk">${s.concl ? '<i class="ti ti-check"></i>' : '<i class="ti ti-certificate"></i>'}</span>
      <span class="ead-item-txt">Certificado<small>${s.concl ? 'disponível' : 'ao concluir'}</small></span></button>`;
  const pct = s.concl ? 100 : Math.round((s.vistos + (s.temProva && s.aprovado ? 1 : 0)) / Math.max(1, s.total + (s.temProva ? 1 : 0)) * 100);
  el.innerHTML = `${eadPreview ? '<div class="mp-alert" style="margin-bottom:12px"><i class="ti ti-eye"></i> Pré-visualização do RH: é assim que o gestor vê. Nada do que você fizer aqui fica registrado.</div>' : ''}
    <div class="ead-head">
      <button class="btn btn-sm" onclick="eadFecharCurso()"><i class="ti ti-arrow-left"></i> ${eadPreview ? 'Voltar ao editor' : 'Voltar pra Trilha & Cursos'}</button>
      <div style="flex:1;min-width:0"><div class="ead-head-tit">${escHtml(c.titulo)}</div>
        <div class="ead-bar" style="margin-top:6px"><span style="width:${pct}%"></span></div></div>
      <span class="rec-meta" style="white-space:nowrap">${pct}%</span>
    </div>
    <div class="ead-layout">
      <div class="ead-side">${itens}</div>
      <div class="ead-main" id="eadMain"><div class="loading">Carregando...</div></div>
    </div>`;
  eadRenderItem(c);
}

async function eadRenderItem(c) {
  const main = r$('eadMain'); if (!main) return;
  const s = eadStatus(c);
  if (eadItemAberto === 'prova') { main.innerHTML = eadProvaHtml(c, s); return; }
  if (eadItemAberto === 'cert') { main.innerHTML = eadCertHtml(c, s); return; }
  const m = s.mods.find(x => x.id === eadItemAberto);
  if (!m) { main.innerHTML = '<div class="empty">Módulo não encontrado.</div>'; return; }
  const visto = eadVisto(m.id), idx = s.mods.indexOf(m), prox = s.mods[idx + 1];
  // PDF e vídeo: o botão só libera depois de ler todas as páginas / assistir até o fim
  const travado = !visto && !eadPreview && (m.tipo === 'pdf' || m.tipo === 'video');
  const dica = m.tipo === 'pdf' ? 'Leia todas as páginas para liberar' : m.tipo === 'video' ? 'Assista até o fim para liberar' : '';
  const rodape = `<div class="ead-rodape">
      ${visto ? '<span class="ead-visto"><i class="ti ti-circle-check"></i> Módulo concluído</span>'
        : `<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><button class="btn btn-primary" id="eadBtnConcluir" onclick="eadMarcarVisto('${m.id}', this)" ${eadPreview ? 'disabled title="Pré-visualização"' : travado ? 'disabled' : ''}><i class="ti ti-check"></i> Concluí este módulo</button>${travado ? `<span class="rec-meta" id="eadConcluirDica"><i class="ti ti-lock"></i> ${dica}</span>` : ''}</div>`}
      ${prox ? `<button class="btn" onclick="eadItemAberto='${prox.id}';renderEadGestor()">Próximo <i class="ti ti-arrow-right"></i></button>`
        : s.temProva ? `<button class="btn" onclick="eadItemAberto='prova';renderEadGestor()">Ir para a prova <i class="ti ti-arrow-right"></i></button>` : ''}
    </div>`;
  const cab = `<div class="ead-mod-tit"><span class="rec-meta">Módulo ${idx + 1} de ${s.total}</span><h3>${escHtml(m.titulo)}</h3></div>`;
  if (m.tipo === 'texto') { main.innerHTML = cab + `<div class="ead-texto">${escHtml(m.texto || '').replace(/\n/g, '<br>')}</div>` + rodape; return; }
  main.innerHTML = cab + '<div class="loading">Carregando o arquivo...</div>';
  try {
    const url = await eadUrl(m.arquivo_path);
    if (eadItemAberto !== m.id) return;
    if (m.tipo === 'video') {
      main.innerHTML = cab + `<video class="ead-video" controls controlsList="nodownload noplaybackrate" disablePictureInPicture preload="metadata" src="${escHtml(url)}"></video>`
        + (visto || eadPreview ? '' : '<div class="rec-meta" style="margin-top:6px"><i class="ti ti-info-circle"></i> Dá para pausar e voltar, mas não para adiantar o que ainda não foi assistido. Ao terminar, o módulo é concluído.</div>') + rodape;
      if (!visto && !eadPreview) eadTravarVideo(main.querySelector('video'), m);
    } else if (window.pdfjsLib) {
      main.innerHTML = cab + `<div class="ead-pdfv">
          <div class="ead-pdfv-bar">
            <button class="btn btn-sm" id="eadPdfAnt" onclick="eadPdfIr(eadPdfSt.pag - 1)"><i class="ti ti-chevron-left"></i> Anterior</button>
            <span id="eadPdfPag">Carregando...</span>
            <button class="btn btn-sm" id="eadPdfProx" onclick="eadPdfIr(eadPdfSt.pag + 1)">Próxima <i class="ti ti-chevron-right"></i></button>
            <span class="ead-pdfv-lidas" id="eadPdfLidas"></span>
          </div>
          <div class="ead-bar" style="margin:8px 0 10px"><span id="eadPdfBar" style="width:0"></span></div>
          <div class="ead-pdfv-wrap"><canvas id="eadPdfCanvas"></canvas><div class="ead-pdfv-timer" id="eadPdfTimer"></div></div>
        </div>` + rodape;
      await eadAbrirPdfViewer(m, url, visto);
    } else {
      main.innerHTML = cab + `<iframe class="ead-pdf" src="${escHtml(url)}#view=FitH" title="${escHtml(m.titulo)}"></iframe>` + rodape;
    }
  } catch (e) { main.innerHTML = cab + `<div class="mp-alert">Não consegui abrir o arquivo agora (${escHtml(e.message)}). Tente de novo em instantes.</div>`; }
}

// ---------- leitor de PDF página a página ----------
// Cada página só conta como lida depois de EAD_SEG_PAGINA segundos na tela
// (com a aba do portal aberta). O progresso fica salvo no navegador.
const EAD_SEG_PAGINA = 8;
let eadPdfSt = null;
const eadChave = (tipo, mid) => `ead_${tipo}_${eadPid() || 'x'}_${mid}`;
function eadLer(k, padrao) { try { const v = localStorage.getItem(k); return v == null ? padrao : JSON.parse(v); } catch (e) { return padrao; } }
function eadGravar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

async function eadAbrirPdfViewer(m, url, visto) {
  if (eadPdfSt && eadPdfSt.timer) clearInterval(eadPdfSt.timer);
  try {
    const doc = await pdfjsLib.getDocument({ url }).promise;
    if (eadItemAberto !== m.id) return;
    eadPdfSt = { mid: m.id, doc, n: doc.numPages, pag: 1, lidas: new Set(eadLer(eadChave('pdf', m.id), [])), livre: visto || eadPreview, timer: null, task: null };
    const prim = [...Array(doc.numPages).keys()].map(i => i + 1).find(p => !eadPdfSt.lidas.has(p)) || 1;
    await eadPdfIr(eadPdfSt.livre ? 1 : prim);
  } catch (e) {
    const w = r$('eadPdfPag'); if (w) w.textContent = 'Não consegui abrir o PDF: ' + e.message;
  }
}
async function eadPdfIr(p) {
  const st = eadPdfSt; if (!st || eadItemAberto !== st.mid) return;
  p = Math.max(1, Math.min(st.n, p)); st.pag = p;
  if (st.timer) { clearInterval(st.timer); st.timer = null; }
  const cv = r$('eadPdfCanvas'); if (!cv) return;
  eadPdfAtualiza();
  const page = await st.doc.getPage(p);
  if (st.pag !== p) return;
  const w = Math.min((cv.parentElement.clientWidth || 720) - 22, 1000), dpr = window.devicePixelRatio || 1;
  const vp = page.getViewport({ scale: (w / page.getViewport({ scale: 1 }).width) * dpr });
  if (st.task) { try { st.task.cancel(); } catch (e) {} }
  cv.width = vp.width; cv.height = vp.height; cv.style.width = w + 'px'; cv.style.height = (vp.height / dpr) + 'px';
  st.task = page.render({ canvasContext: cv.getContext('2d'), viewport: vp });
  try { await st.task.promise; } catch (e) { return; }
  if (st.pag !== p) return;
  if (!st.livre && !st.lidas.has(p)) {
    let falta = EAD_SEG_PAGINA; eadPdfAtualiza(falta);
    st.timer = setInterval(() => {
      if (eadPdfSt !== st || eadItemAberto !== st.mid || !r$('eadPdfCanvas')) { clearInterval(st.timer); return; }
      if (document.hidden || st.pag !== p) return;          // aba escondida não conta
      if (--falta > 0) { eadPdfAtualiza(falta); return; }
      clearInterval(st.timer); st.timer = null;
      st.lidas.add(p); eadGravar(eadChave('pdf', st.mid), [...st.lidas]);
      eadPdfAtualiza();
    }, 1000);
  }
}
function eadPdfAtualiza(falta) {
  const st = eadPdfSt; if (!st) return;
  const n = st.n, lidas = st.livre ? n : st.lidas.size, set = (id, f) => { const el = r$(id); if (el) f(el); };
  set('eadPdfPag', el => el.textContent = `Página ${st.pag} de ${n}`);
  set('eadPdfAnt', el => el.disabled = st.pag <= 1);
  set('eadPdfProx', el => el.disabled = st.pag >= n);
  set('eadPdfLidas', el => el.innerHTML = st.livre ? '' : `<i class="ti ti-book-2"></i> ${lidas} de ${n} páginas lidas`);
  set('eadPdfBar', el => el.style.width = Math.round(lidas / n * 100) + '%');
  set('eadPdfTimer', el => {
    el.className = 'ead-pdfv-timer' + (falta ? ' on' : st.lidas.has(st.pag) && !st.livre ? ' ok' : '');
    el.innerHTML = falta ? `<i class="ti ti-hourglass"></i> Lendo esta página… ${falta}s` : st.lidas.has(st.pag) && !st.livre ? '<i class="ti ti-check"></i> Página lida' : '';
  });
  const tudo = st.livre || st.lidas.size >= n;
  set('eadBtnConcluir', el => { if (!eadPreview) el.disabled = !tudo; });
  set('eadConcluirDica', el => el.innerHTML = tudo ? '<i class="ti ti-circle-check"></i> Todas as páginas lidas' : `<i class="ti ti-lock"></i> Leia todas as páginas para liberar (${lidas}/${n})`);
}
document.addEventListener('keydown', e => {
  if (!eadPdfSt || !r$('eadPdfCanvas') || /INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || '')) return;
  if (e.key === 'ArrowRight') eadPdfIr(eadPdfSt.pag + 1);
  if (e.key === 'ArrowLeft') eadPdfIr(eadPdfSt.pag - 1);
});

// ---------- vídeo: não deixa adiantar além do que já foi assistido ----------
function eadTravarVideo(v, m) {
  const k = eadChave('vid', m.id);
  let max = Number(eadLer(k, 0)) || 0, ultimo = 0;
  v.addEventListener('loadedmetadata', () => { if (max > 3 && max < v.duration - 3) v.currentTime = max; }, { once: true });
  v.addEventListener('timeupdate', () => {
    if (v.seeking) return;
    if (v.currentTime > max && v.currentTime - max < 2) {
      max = v.currentTime;
      if (Date.now() - ultimo > 4000) { ultimo = Date.now(); eadGravar(k, max); }
    }
  });
  v.addEventListener('seeking', () => { if (v.currentTime > max + 1) v.currentTime = max; });
  v.addEventListener('ratechange', () => { if (v.playbackRate > 2) v.playbackRate = 2; });
  v.addEventListener('ended', () => {
    eadGravar(k, v.duration || max);
    const b = r$('eadBtnConcluir'); if (b) b.disabled = false;
    eadMarcarVisto(m.id);
  });
}

async function eadMarcarVisto(mid, btn) {
  if (eadPreview) return;
  const pid = eadPid();
  if (!pid) { toast('Seu login ainda não está ligado ao seu cadastro de gestor. Fale com o RH.', true); return; }
  if (eadVisto(mid)) return;
  if (btn) btn.disabled = true;
  try {
    const r = await authFetch(`${SUPA_URL}/ead_modulos_vistos`, { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify({ pessoa_id: pid, modulo_id: mid }) });
    if (!r.ok) throw new Error(await r.text());
    eadVistos.push({ pessoa_id: pid, modulo_id: mid, visto_em: new Date().toISOString() });
    const c = eadCurso(eadCursoAberto), s = eadStatus(c);
    if (s.vistos === s.total && !s.temProva) { await eadTentarConcluir(c); return; }
    const prox = s.mods.find(x => !eadVisto(x.id));
    toast(prox ? 'Módulo concluído!' : 'Todos os módulos concluídos! Agora é a prova.');
    eadItemAberto = prox ? prox.id : (s.temProva ? 'prova' : mid);
    renderEadGestor();
  } catch (e) { toast('Erro: ' + e.message, true); if (btn) btn.disabled = false; }
}

async function eadRpc(fn, body) {
  const r = await authFetch(`${SUPA_URL}/rpc/${fn}`, { method: 'POST', body: JSON.stringify(body) });
  if (!r.ok) { let t = await r.text(); try { t = JSON.parse(t).message || t; } catch (e) {} throw new Error(t); }
  return r.json();
}
async function eadDepoisDeConcluir(c, res) {
  if (!res || !res.ok) return;
  if (!eadConcl(c.id)) eadConclusoes.push({ curso_id: c.id, pessoa_id: eadPid(), codigo: res.codigo, nota: res.nota, concluido_em: res.concluido_em });
  try { trilhaProg = await eadGet('trilha_progresso?select=*'); if (typeof renderTrilhaGestor === 'function') renderTrilhaGestor(); } catch (e) {}
  const e = eadEtapa(c);
  toast(`Curso concluído! 🎉${e ? ` +${e.pontos} pontos na Trilha` : ''}`);
  eadItemAberto = 'cert'; renderEadGestor();
}
async function eadTentarConcluir(c) {
  try { await eadDepoisDeConcluir(c, await eadRpc('ead_concluir', { p_curso: c.id })); }
  catch (e) { toast('Erro ao concluir: ' + e.message, true); renderEadGestor(); }
}

function eadProvaHtml(c, s) {
  const qs = eadQs(c.id);
  if (!eadPreview && s.vistos < s.total) return `<div class="ead-lock"><i class="ti ti-lock"></i><h3>A prova abre depois dos módulos</h3><p>Conclua os ${s.total} módulos (${s.vistos} feitos até agora) para liberar a prova.</p></div>`;
  const hist = s.tents.length ? `<div class="rec-meta" style="margin-bottom:12px">Suas tentativas: ${s.tents.map(t => `<b style="color:${t.aprovado ? 'var(--green-text)' : 'var(--red-text)'}">${Number(t.nota).toLocaleString('pt-BR')}</b>`).join(' · ')}</div>` : '';
  if (s.concl) return `<div class="ead-lock ok"><i class="ti ti-circle-check"></i><h3>Prova aprovada</h3><p>Sua melhor nota: <b>${(s.melhor ?? 0).toLocaleString('pt-BR')}</b>.</p><button class="btn btn-primary" onclick="eadItemAberto='cert';renderEadGestor()"><i class="ti ti-certificate"></i> Ver certificado</button></div>`;
  return `<div class="ead-mod-tit"><span class="rec-meta">${qs.length} questões · nota mínima ${Number(c.nota_minima).toLocaleString('pt-BR')} de 10 · pode refazer se não passar</span><h3>Prova</h3></div>${hist}
    <div id="eadProvaRes"></div>
    ${qs.map((q, i) => `<div class="ead-q"><div class="ead-q-enun"><span class="ead-num">${i + 1}</span>${escHtml(q.enunciado)}</div>
      ${(q.alternativas || []).map((a, k) => `<label class="ead-q-alt"><input type="radio" name="eadq_${q.id}" value="${k}"> <span>${String.fromCharCode(97 + k)}) ${escHtml(a)}</span></label>`).join('')}</div>`).join('')}
    <div class="ead-rodape"><button class="btn btn-primary" id="eadBtnProva" onclick="eadEnviarProva('${c.id}')" ${eadPreview ? 'disabled title="Pré-visualização"' : ''}><i class="ti ti-send"></i> Enviar respostas</button></div>`;
}
async function eadEnviarProva(cid) {
  const c = eadCurso(cid), qs = eadQs(cid), resp = {};
  const falta = qs.findIndex(q => { const r = document.querySelector(`input[name="eadq_${q.id}"]:checked`); if (r) resp[q.id] = +r.value; return !r; });
  if (falta >= 0) { toast(`Falta responder a questão ${falta + 1}.`, true); document.querySelectorAll('.ead-q')[falta].scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  const btn = r$('eadBtnProva'); btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader-2"></i> Corrigindo...';
  try {
    const res = await eadRpc('ead_corrigir_prova', { p_curso: cid, p_respostas: resp });
    eadTentativas.unshift({ curso_id: cid, pessoa_id: eadPid(), nota: res.nota, acertos: res.acertos, total: res.total, aprovado: res.aprovado, created_at: new Date().toISOString() });
    if (res.aprovado && res.conclusao && res.conclusao.ok) { await eadDepoisDeConcluir(c, res.conclusao); return; }
    if (res.aprovado) { await eadTentarConcluir(c); return; }
    renderEadGestor();
    const box = r$('eadProvaRes');
    if (box) box.innerHTML = `<div class="ead-res nao"><b>Nota ${Number(res.nota).toLocaleString('pt-BR')}</b> · ${res.acertos} de ${res.total} certas. A mínima é ${Number(res.nota_minima).toLocaleString('pt-BR')}. Revise os módulos e tente de novo quando quiser.</div>`;
    window.scrollTo(0, 0);
  } catch (e) { toast('Erro: ' + e.message, true); btn.disabled = false; btn.innerHTML = '<i class="ti ti-send"></i> Enviar respostas'; }
}

function eadCertHtml(c, s) {
  if (!s.concl) {
    const falta = [];
    if (s.vistos < s.total) falta.push(`concluir ${s.total - s.vistos} módulo${s.total - s.vistos === 1 ? '' : 's'}`);
    if (s.temProva && !s.aprovado) falta.push(`passar na prova (nota mínima ${Number(c.nota_minima).toLocaleString('pt-BR')})`);
    return `<div class="ead-lock"><i class="ti ti-certificate"></i><h3>Certificado</h3><p>${eadPreview ? 'O gestor baixa o certificado aqui quando concluir o curso.' : 'Falta ' + falta.join(' e ') + ' para liberar o seu certificado.'}</p></div>`;
  }
  const d = new Date(s.concl.concluido_em);
  return `<div class="ead-lock ok"><i class="ti ti-certificate"></i><h3>Parabéns, curso concluído! 🎉</h3>
    <p>Concluído em ${d.toLocaleDateString('pt-BR')}${s.concl.nota != null ? ` com nota <b>${Number(s.concl.nota).toLocaleString('pt-BR')}</b>` : ''}.${eadEtapa(c) ? ' A etapa já foi marcada na sua Trilha.' : ''}</p>
    <button class="btn btn-primary" onclick="eadCertificado('${c.id}', null, this)"><i class="ti ti-download"></i> Baixar certificado (PDF)</button>
    <div class="rec-meta" style="margin-top:10px">Código de verificação: ${escHtml(s.concl.codigo)}</div></div>`;
}

// ---------- certificado em PDF ----------
let eadPdfLib = null;
function eadCarregarPdf() {
  if (window.jspdf) return Promise.resolve(window.jspdf);
  return eadPdfLib = eadPdfLib || new Promise((ok, erro) => {
    const sc = document.createElement('script');
    sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
    sc.onload = () => ok(window.jspdf); sc.onerror = () => { eadPdfLib = null; erro(new Error('Não carregou o gerador de PDF.')); };
    document.head.appendChild(sc);
  });
}
function eadImg(src) {
  return new Promise(ok => {
    const i = new Image(); i.crossOrigin = 'anonymous';
    i.onload = () => { const cv = document.createElement('canvas'); cv.width = i.naturalWidth; cv.height = i.naturalHeight; cv.getContext('2d').drawImage(i, 0, 0); ok({ data: cv.toDataURL('image/png'), w: i.naturalWidth, h: i.naturalHeight }); };
    i.onerror = () => ok(null); i.src = src;
  });
}
const eadTitulo = n => String(n || '').toLowerCase().replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase()).replace(/\s(Da|De|Do|Das|Dos|E)(?=\s)/g, m => m.toLowerCase());
async function eadNomeCompleto(pid) {
  try { const r = await eadGet(`pessoas_rh?pessoa_id=eq.${pid}&select=nome_completo&limit=1`); if (r[0] && r[0].nome_completo) return eadTitulo(r[0].nome_completo); } catch (e) {}
  const p = (typeof pessoas !== 'undefined' ? pessoas : []).find(x => x.id === pid);
  return (p && p.nome) || (pid === eadPid() && profile ? profile.gestor_nome : '') || '';
}
async function eadCertificado(cid, pid, btn) {
  pid = pid || eadPid();
  const c = eadCurso(cid), x = eadConcl(cid, pid);
  if (!c || !x) { toast('Certificado ainda não disponível.', true); return; }
  const o = btn ? btn.innerHTML : ''; if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader-2"></i> Gerando...'; }
  try {
    const [{ jsPDF }, nome, logo] = await Promise.all([eadCarregarPdf(), eadNomeCompleto(pid), eadImg('perbras_logo_horizontal.png')]);
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const W = 297, H = 210, NAVY = [14, 42, 61], AZUL = [26, 136, 255], LIMA = [188, 255, 72], CINZA = [74, 101, 119];
    doc.setFillColor(...NAVY); doc.rect(0, 0, 16, H, 'F');
    doc.setFillColor(...LIMA); doc.rect(16, 0, 2.2, H, 'F');
    doc.setDrawColor(220, 229, 238); doc.setLineWidth(0.4); doc.rect(28, 12, W - 40, H - 24);
    if (logo) { const lw = 46, lh = lw * logo.h / logo.w; doc.addImage(logo.data, 'PNG', W - 22 - lw, 22, lw, lh); }
    const cx = 28 + (W - 40) / 2;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...AZUL);
    const tCert = 'CERTIFICADO DE CONCLUSÃO', esp = 1.2;   // centraliza à mão: o align do jsPDF ignora o espaçamento
    doc.text(tCert, cx - (doc.getTextWidth(tCert) + esp * (tCert.length - 1)) / 2, 58, { charSpace: esp });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(13); doc.setTextColor(...CINZA);
    doc.text('Certificamos que', cx, 76, { align: 'center' });
    doc.setFont('helvetica', 'bold'); doc.setFontSize(26); doc.setTextColor(...NAVY);
    doc.text(doc.splitTextToSize(nome || '—', 220), cx, 92, { align: 'center' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(13); doc.setTextColor(...CINZA);
    doc.text('concluiu o curso', cx, 108, { align: 'center' });
    doc.setFont('helvetica', 'bold'); doc.setFontSize(17); doc.setTextColor(...AZUL);
    const tl = doc.splitTextToSize(c.titulo, 220); doc.text(tl, cx, 121, { align: 'center' });
    const d = new Date(x.concluido_em);
    const dataTxt = `${d.getDate()} de ${d.toLocaleDateString('pt-BR', { month: 'long' })} de ${d.getFullYear()}`;
    const det = [eadCarga(c) ? `com carga horária de ${eadCarga(c)} hora${eadCarga(c) === 1 ? '' : 's'}` : null, x.nota != null ? `nota ${Number(x.nota).toLocaleString('pt-BR')}` : null].filter(Boolean).join(', ');
    doc.setFont('helvetica', 'normal'); doc.setFontSize(12); doc.setTextColor(...CINZA);
    doc.text(`${det ? det + ', ' : ''}em ${dataTxt}.`, cx, 121 + tl.length * 7 + 6, { align: 'center' });
    // assinaturas: participante (esquerda) e Diretoria (direita)
    const ax = cx - 62, bx = cx + 62;
    doc.setDrawColor(...NAVY); doc.setLineWidth(0.3);
    doc.line(ax - 42, 166, ax + 42, 166); doc.line(bx - 42, 166, bx + 42, 166);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...NAVY);
    doc.text(doc.splitTextToSize(nome || 'Participante', 84)[0], ax, 172, { align: 'center' });
    doc.text('Diretoria · Perbras', bx, 172, { align: 'center' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...CINZA);
    doc.text('Participante', ax, 177, { align: 'center' });
    doc.text('Assinatura da empresa', bx, 177, { align: 'center' });
    doc.setFontSize(8.5); doc.setTextColor(...CINZA);
    doc.text(`Código de verificação: ${x.codigo}`, 34, H - 17);
    doc.text('Emitido pelo Mais Gestor', W - 18, H - 17, { align: 'right' });
    const arq = `Certificado - ${c.titulo} - ${nome || 'gestor'}`.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w .-]/g, '').slice(0, 120);
    doc.save(arq + '.pdf');
  } catch (e) { toast('Erro ao gerar o certificado: ' + e.message, true); }
  finally { if (btn) { btn.disabled = false; btn.innerHTML = o; } }
}

// ============================================================
// Ligação com a Trilha: etapa com curso no portal abre o curso; etapas de
// "Cursos EAD" sem curso ainda não aceitam conclusão manual com anexo.
// ============================================================
function eadInterceptaEtapa(etapaId) {
  const c = eadCursoDaEtapa(etapaId);
  if (c) { eadAbrirCurso(c.id); return true; }
  const e = trilhaEtapas.find(x => x.id === etapaId);
  const jaFeita = trilhaProg.some(p => p.pessoa_id === eadPid() && p.etapa_id === etapaId);
  if (e && e.categoria === 'Cursos EAD' && !jaFeita) {
    toast('Esse curso vai ser feito aqui no portal, no menu Cursos EAD. Se você já fez na plataforma antiga, fale com o RH.');
    return true;
  }
  return false;
}
function eadRotuloProximo(e) {
  if (eadCursoDaEtapa(e.id)) return '<i class="ti ti-player-play"></i> Fazer o curso';
  if (e.categoria === 'Cursos EAD') return '<i class="ti ti-info-circle"></i> Como concluir';
  return '<i class="ti ti-check"></i> Já fiz — marcar como concluída';
}

// ============================================================
// Telas (modais) e estilos
// ============================================================
(function eadMontar() {
  const css = `
  .ead-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
  .ead-card { background: var(--bg); border: 0.5px solid var(--border); border-radius: var(--radius-lg); padding: 16px; cursor: pointer; display: flex; flex-direction: column; gap: 8px; transition: transform .15s, box-shadow .15s; }
  .ead-card:hover { transform: translateY(-2px); box-shadow: 0 10px 24px rgba(9,28,40,0.10); }
  .ead-card-top { display: flex; justify-content: space-between; align-items: center; }
  .ead-card-ico { width: 38px; height: 38px; border-radius: 10px; background: var(--blue-bg); color: var(--blue-text); display: flex; align-items: center; justify-content: center; font-size: 20px; }
  .ead-card-tit { font-weight: 700; font-size: 14.5px; line-height: 1.35; }
  .ead-card .btn { align-self: flex-start; margin-top: 4px; }
  .ead-bar { height: 6px; border-radius: 999px; background: var(--bg3, #edf2f7); overflow: hidden; }
  .ead-bar span { display: block; height: 100%; border-radius: 999px; background: linear-gradient(90deg, #1A88FF, #2ED7ED); transition: width .3s; }
  .ead-head { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; flex-wrap: wrap; }
  .ead-head-tit { font-weight: 700; font-size: 16px; }
  .ead-layout { display: grid; grid-template-columns: 270px 1fr; gap: 14px; align-items: start; }
  .ead-side { background: var(--bg); border: 0.5px solid var(--border); border-radius: var(--radius-lg); padding: 8px; display: flex; flex-direction: column; gap: 2px; position: sticky; top: 12px; }
  .ead-item { display: flex; gap: 10px; align-items: flex-start; text-align: left; padding: 9px 10px; border-radius: var(--radius); border: none; background: none; cursor: pointer; font-family: inherit; color: var(--text); width: 100%; }
  .ead-item:hover { background: var(--bg2); }
  .ead-item.on { background: var(--blue-bg); }
  .ead-item-chk { flex-shrink: 0; width: 24px; height: 24px; border-radius: 50%; border: 1.5px solid var(--border2); display: flex; align-items: center; justify-content: center; font-size: 11.5px; font-weight: 700; color: var(--text2); }
  .ead-item.ok .ead-item-chk { background: #2a6200; border-color: #2a6200; color: #fff; }
  .ead-item-txt { font-size: 13px; font-weight: 500; line-height: 1.35; display: flex; flex-direction: column; gap: 2px; }
  .ead-item-txt small { font-size: 11px; color: var(--text3); font-weight: 400; display: flex; align-items: center; gap: 3px; }
  .ead-main { min-width: 0; background: var(--bg); border: 0.5px solid var(--border); border-radius: var(--radius-lg); padding: 18px; min-height: 300px; }
  .ead-mod-tit { margin-bottom: 12px; } .ead-mod-tit h3 { font-size: 17px; margin-top: 2px; }
  .ead-video { width: 100%; max-height: 70vh; border-radius: var(--radius); background: #000; }
  .ead-pdf { width: 100%; height: 72vh; border: 0.5px solid var(--border); border-radius: var(--radius); background: var(--bg2); }
  .ead-main .btn:disabled, .ead-pdfv .btn:disabled { opacity: .45; cursor: not-allowed; }
  .ead-pdfv-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; }
  .ead-pdfv-lidas { margin-left: auto; color: var(--text2); font-size: 12.5px; display: flex; align-items: center; gap: 4px; }
  .ead-pdfv-wrap { position: relative; background: var(--bg2); border-radius: var(--radius); padding: 10px; display: flex; justify-content: center; overflow: auto; max-height: 78vh; }
  .ead-pdfv-wrap canvas { background: #fff; box-shadow: 0 2px 10px rgba(9,28,40,.12); }
  .ead-pdfv-timer { position: absolute; top: 18px; right: 18px; padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; display: none; align-items: center; gap: 5px; }
  .ead-pdfv-timer.on { display: flex; background: #0E2A3D; color: #BCFF48; }
  .ead-pdfv-timer.ok { display: flex; background: #2a6200; color: #fff; }
  .ead-texto { font-size: 14px; line-height: 1.75; color: var(--text); max-width: 760px; }
  .ead-rodape { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 16px; padding-top: 14px; border-top: 0.5px solid var(--border); }
  .ead-visto { color: #2a6200; font-weight: 600; font-size: 13px; display: flex; align-items: center; gap: 5px; }
  .ead-lock { text-align: center; padding: 2.5rem 1rem; color: var(--text2); }
  .ead-lock > i { font-size: 40px; color: var(--text3); display: block; margin-bottom: 10px; }
  .ead-lock.ok > i { color: #2a6200; }
  .ead-lock h3 { color: var(--text); font-size: 17px; margin-bottom: 6px; } .ead-lock p { font-size: 13.5px; line-height: 1.6; margin-bottom: 14px; }
  .ead-q { padding: 14px 0; border-bottom: 0.5px solid var(--border); }
  .ead-q-enun { font-weight: 600; font-size: 14px; display: flex; gap: 8px; margin-bottom: 8px; line-height: 1.45; }
  .ead-q-alt { display: flex; gap: 8px; align-items: flex-start; padding: 8px 10px; border-radius: var(--radius); cursor: pointer; font-size: 13.5px; line-height: 1.45; }
  .ead-q-alt:hover { background: var(--bg2); } .ead-q-alt input { margin-top: 3px; accent-color: #1A88FF; }
  .ead-num { flex-shrink: 0; min-width: 22px; height: 22px; border-radius: 6px; background: var(--bg2); color: var(--text2); font-size: 11.5px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; }
  .ead-res { padding: 12px 14px; border-radius: var(--radius); font-size: 13.5px; margin-bottom: 12px; }
  .ead-res.nao { background: var(--red-bg); color: var(--red-text); }
  .ead-adm-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 14px; }
  .ead-adm-tit { font-weight: 700; font-size: 16px; display: flex; align-items: center; gap: 8px; }
  .ead-adm-row { display: flex; align-items: center; gap: 8px; padding: 9px 0; border-bottom: 0.5px solid var(--border); font-size: 13px; }
  .ead-adm-row:last-child { border-bottom: none; }
  .ead-tipo-ico { font-size: 18px; color: var(--perbras-azul, #1A88FF); }
  .ead-adm-q { padding: 10px 0; border-bottom: 0.5px solid var(--border); font-size: 13px; }
  .ead-alts { margin: 6px 0 0 38px; display: flex; flex-direction: column; gap: 3px; color: var(--text2); }
  .ead-alts li.certa { color: #2a6200; font-weight: 600; }
  .ead-qf-alt { display: flex; gap: 8px; align-items: center; margin-bottom: 6px; }
  .ead-qf-alt label { display: flex; align-items: center; gap: 4px; cursor: pointer; white-space: nowrap; }
  .ead-qf-alt input[type=text] { flex: 1; }
  .ead-prog { height: 8px; border-radius: 999px; background: var(--bg2); overflow: hidden; margin-top: 10px; }
  .ead-prog span { display: block; height: 100%; width: 0; background: #1A88FF; transition: width .2s; }
  @media (max-width: 820px) { .ead-layout { grid-template-columns: 1fr; } .ead-side { position: static; } .ead-pdf { height: 60vh; } }`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  const html = `
<div class="modal-overlay" id="mEadCurso"><div class="modal" style="max-width:560px">
  <div class="modal-title" id="eadCfTitulo">Novo curso</div>
  <div class="form-grid">
    <div class="fg span3"><label for="eadCfEtapa">Etapa da Trilha que o curso conclui</label><select id="eadCfEtapa" onchange="eadCfEtapaMudou()"></select></div>
    <div class="fg span3"><label for="eadCfNome">Nome do curso</label><input id="eadCfNome" type="text"></div>
    <div class="fg span3"><label for="eadCfDesc">Descrição <span style="font-weight:400;color:var(--text3)">(opcional, aparece pro gestor)</span></label><textarea id="eadCfDesc" style="min-height:60px"></textarea></div>
    <div class="fg"><label for="eadCfCarga">Carga horária (h)</label><input id="eadCfCarga" type="number" min="0"></div>
    <div class="fg"><label for="eadCfNota">Nota mínima na prova (0 a 10)</label><input id="eadCfNota" type="number" min="0" max="10" step="0.5" value="6"></div>
  </div>
  <div class="modal-footer"><button class="btn" onclick="fecharModal('mEadCurso')">Cancelar</button><button class="btn btn-primary" id="eadCfSalvar" onclick="eadSalvarCurso()"><i class="ti ti-device-floppy"></i> Salvar</button></div>
</div></div>

<div class="modal-overlay" id="mEadModulo"><div class="modal" style="max-width:560px">
  <div class="modal-title" id="eadMfTitulo">Novo módulo</div>
  <div class="fg" style="margin-bottom:12px"><label for="eadMfNome">Título do módulo</label><input id="eadMfNome" type="text" placeholder="Ex.: Módulo 1 — Introdução"></div>
  <div class="fg" style="margin-bottom:12px"><label>Tipo</label><div class="qf-row">
    <label class="rec-chk"><input type="radio" name="eadMfTipo" value="pdf" onchange="eadMfTipoMudou()"> PDF</label>
    <label class="rec-chk"><input type="radio" name="eadMfTipo" value="video" onchange="eadMfTipoMudou()"> Vídeo</label>
    <label class="rec-chk"><input type="radio" name="eadMfTipo" value="texto" onchange="eadMfTipoMudou()"> Texto</label></div></div>
  <div class="fg" id="eadMfArqWrap"><label for="eadMfArq">Arquivo</label><input id="eadMfArq" type="file">
    <div class="rec-meta" id="eadMfDica" style="margin-top:4px"></div><div class="rec-meta" id="eadMfAtual" style="margin-top:2px"></div>
    <div id="eadMfProg" style="display:none"><div class="ead-prog"><span id="eadMfProgBar"></span></div><div class="rec-meta" id="eadMfProgTxt" style="margin-top:4px">Enviando...</div></div></div>
  <div class="fg" id="eadMfTextoWrap" style="display:none"><label for="eadMfTexto">Texto</label><textarea id="eadMfTexto" style="min-height:200px"></textarea></div>
  <div class="modal-footer"><button class="btn" onclick="fecharModal('mEadModulo')">Cancelar</button><button class="btn btn-primary" id="eadMfSalvar" onclick="eadSalvarModulo()"><i class="ti ti-device-floppy"></i> Salvar módulo</button></div>
</div></div>

<div class="modal-overlay" id="mEadQuestao"><div class="modal" style="max-width:600px">
  <div class="modal-title" id="eadQfTitulo">Nova questão</div>
  <div class="fg" style="margin-bottom:12px"><label for="eadQfEnun">Pergunta</label><textarea id="eadQfEnun" style="min-height:70px"></textarea></div>
  <div class="fg"><label>Alternativas <span style="font-weight:400;color:var(--text3)">(marque a bolinha da certa; as em branco são ignoradas)</span></label><div id="eadQfAlts"></div>
    <button class="btn btn-sm" id="eadQfMais" onclick="eadQfMaisAlt()" style="align-self:flex-start"><i class="ti ti-plus"></i> Alternativa</button></div>
  <div class="modal-footer"><button class="btn" onclick="fecharModal('mEadQuestao')">Cancelar</button><button class="btn btn-primary" onclick="eadSalvarQuestao()"><i class="ti ti-device-floppy"></i> Salvar questão</button></div>
</div></div>`;
  document.body.insertAdjacentHTML('beforeend', html);
  ['mEadCurso', 'mEadModulo', 'mEadQuestao'].forEach(id => {
    const o = document.getElementById(id);
    o.addEventListener('click', e => { if (e.target === o) fecharModal(id); });
  });
})();
