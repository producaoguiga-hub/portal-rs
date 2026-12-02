// ============================================================
// QUEM SOU EU (gestor) e QUEM É QUEM (RH)
// Carregado depois do script principal do index.html — usa os globais de lá
// (r$, authFetch, SUPA_URL, profile, pessoas, toast, escHtml, initials,
// cargoBonito, gestorProfiles, fecharModal).
//
// - Do RH (só leitura pro gestor): foto, nome completo, tipo (Técnico /
//   Administrativo), geração (pela data de nascimento), cargo, unidade, UF,
//   matrícula, admissão. Vem de pessoas_rh; se faltar, usa o cadastro de
//   admissão (candidatos: cargo, geração, turma).
// - Do gestor: formação, formação complementar e idiomas (tabela quem_sou_eu).
// ============================================================

const QSE_NIVEIS = ['Básico', 'Intermediário', 'Avançado', 'Fluente', 'Nativo'];
const QSE_TIPOS_COMPL = ['Pós-graduação', 'MBA', 'Mestrado', 'Doutorado', 'Curso', 'Certificação', 'Outro'];
const QSE_RH_COLS = 'pessoa_id,nome_completo,matricula,tipo_gestor,cargo,admissao,nascimento,estabelecimento,uf';

let qseOk = true;            // false se o SQL ainda não foi rodado
let qseMeu = null;           // { rh, cand, dados }
let qseEditando = null;      // cópia em edição { formacao, complementar, idiomas }
let qseAdm = null;           // { rh: {pid: row}, dados: {pid: row}, cand: {pid: row} }
let qseAdmFiltro = { busca: '', tipo: '', geracao: '' };

// Geração pelo ano de nascimento (cortes mais usados no Brasil).
function qseGeracao(nascimento) {
  if (!nascimento) return '';
  const a = +String(nascimento).slice(0, 4);
  if (!a) return '';
  if (a <= 1964) return 'Baby Boomer';
  if (a <= 1980) return 'X';
  if (a <= 1996) return 'Y';
  return 'Z';
}
function qseGeracaoRotulo(g) { return !g ? '' : g === 'Baby Boomer' ? 'Baby Boomer' : 'Geração ' + g; }

// ------------------------------------------------------------
// ANIVERSÁRIOS (data de nascimento do cadastro do RH)
// ------------------------------------------------------------
const QSE_MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
let qseAniMes = new Date().getMonth();   // mês mostrado no "Quem é quem"

// "1992-08-16" → "16 de agosto" (sem o ano: aparece pro próprio gestor)
function qseDiaMes(nasc) { if (!nasc) return ''; const [, m, d] = nasc.split('-'); return `${+d} de ${QSE_MESES[+m - 1]}`; }

// Dias desde o aniversário deste ano (0 = hoje; negativo = ainda vai chegar).
// 29/02 conta como 28/02 nos anos que não são bissextos.
function qseDiasDesdeAniversario(nasc, hoje = new Date()) {
  if (!nasc) return null;
  const [, m, d] = nasc.split('-').map(Number);
  const ano = hoje.getFullYear();
  const bis = (ano % 4 === 0 && ano % 100 !== 0) || ano % 400 === 0;
  const dia = (m === 2 && d === 29 && !bis) ? 28 : d;
  const h = new Date(ano, hoje.getMonth(), hoje.getDate());
  return Math.round((h - new Date(ano, m - 1, dia)) / 864e5);
}
function qseIdadeNoAno(nasc, ano = new Date().getFullYear()) { return nasc ? ano - +nasc.slice(0, 4) : null; }

// Parabéns pro gestor: no dia e nos 3 dias seguintes (caso não entre bem no dia),
// igual ao aniversário de empresa (aba Minha história). Aparece no Meu PDI e no Meu perfil.
async function qseAniversarioGestor() {
  document.querySelectorAll('.qse-niver').forEach(e => e.remove());
  if (!profile || profile.role !== 'gestor' || !profile.pessoa_id) return;
  let nasc = qseMeu && qseMeu.rh && qseMeu.rh.nascimento;
  if (!nasc) {
    try {
      const r = await authFetch(`${SUPA_URL}/pessoas_rh?pessoa_id=eq.${profile.pessoa_id}&select=nascimento&limit=1`);
      nasc = r.ok ? (((await r.json())[0] || {}).nascimento) : null;
    } catch (e) { nasc = null; }
  }
  const dias = qseDiasDesdeAniversario(nasc);
  if (dias == null || dias < 0 || dias > 3) return;
  const nome = ((profile.gestor_nome || '').split(' ')[0]) || '';
  const quando = dias === 0 ? 'Hoje é o seu dia' : (dias === 1 ? 'Ontem foi o seu dia' : `Dia ${qseDiaMes(nasc)} foi o seu dia`);
  const html = `<div class="qse-niver mp-anim" role="status">
      <span class="qse-niver-ico" aria-hidden="true">🎂</span>
      <div><b>Feliz aniversário, ${escHtml(nome)}!</b> ${quando} — toda a equipe do Mais Gestor e da Perbras deseja um novo ciclo cheio de saúde, conquistas e alegria. 🎉</div>
    </div>`;
  ['page-meupdi', 'page-quemsoueu'].forEach(id => {
    const t = document.querySelector(`#${id} > .page-title`);
    if (t) t.insertAdjacentHTML('afterend', html);
  });
}

// Lista de aniversariantes do mês (RH)
function qseAniversariantesHtml(todas) {
  const mes = qseAniMes;
  const hoje = new Date();
  const ano = hoje.getFullYear() + (mes < hoje.getMonth() && hoje.getMonth() - mes > 6 ? 1 : 0);
  const lista = todas.filter(l => l.rh.nascimento && +l.rh.nascimento.slice(5, 7) === mes + 1)
    .sort((a, b) => a.rh.nascimento.slice(8).localeCompare(b.rh.nascimento.slice(8)) || a.nome.localeCompare(b.nome, 'pt-BR'));
  const semData = todas.filter(l => !l.rh.nascimento).length;
  const itens = lista.map(l => {
    const dia = +l.rh.nascimento.slice(8, 10);
    const ehHoje = mes === hoje.getMonth() && dia === hoje.getDate();
    const passou = mes === hoje.getMonth() && dia < hoje.getDate();
    return `<button class="qse-ani-item${ehHoje ? ' hoje' : ''}${passou ? ' passou' : ''}" onclick="qseAbrirFicha('${l.pid}')">
      <span class="qse-ani-dia"><b>${String(dia).padStart(2, '0')}</b>${QSE_MESES[mes].slice(0, 3)}</span>
      <span class="avatar">${l.foto ? `<img src="${escHtml(l.foto)}" alt="">` : escHtml(initials(l.nome))}</span>
      <span class="qse-ani-txt"><b>${escHtml(l.nomeCurto || l.nome)}</b><span>${ehHoje ? '🎉 Hoje · ' : ''}faz ${qseIdadeNoAno(l.rh.nascimento, ano)} anos${l.rh.uf ? ' · ' + escHtml(l.rh.uf) : ''}</span></span>
    </button>`;
  }).join('');
  return `<div class="card qse-ani">
    <div class="qse-ani-head">
      <div class="card-title" style="margin:0"><i class="ti ti-cake"></i> Aniversariantes de ${QSE_MESES[mes]}</div>
      <span class="qse-ani-n">${lista.length}</span>
      <div style="flex:1"></div>
      <button class="btn btn-sm" onclick="qseAniIr(-1)" aria-label="Mês anterior"><i class="ti ti-chevron-left"></i></button>
      ${mes !== hoje.getMonth() ? `<button class="btn btn-sm" onclick="qseAniIr(0)">Este mês</button>` : ''}
      <button class="btn btn-sm" onclick="qseAniIr(1)" aria-label="Próximo mês"><i class="ti ti-chevron-right"></i></button>
    </div>
    ${lista.length ? `<div class="qse-ani-lista">${itens}</div>` : '<div class="qse-vazio" style="margin-top:10px">Ninguém faz aniversário nesse mês.</div>'}
    ${semData ? `<div class="rec-meta" style="margin-top:8px">${semData} gestor${semData > 1 ? 'es' : ''} sem data de nascimento no cadastro.</div>` : ''}
  </div>`;
}
function qseAniIr(d) {
  qseAniMes = d === 0 ? new Date().getMonth() : (qseAniMes + d + 12) % 12;
  const box = r$('qseAniBox'); if (box) box.innerHTML = qseAniversariantesHtml(qseLinhasAdm());
}

// "Gestor Técnico" (candidatos.cargo) / "Técnico" (pessoas_rh) → "Técnico"
function qseTipo(rh, cand) {
  const t = (rh && rh.tipo_gestor) || (cand && cand.cargo) || '';
  return t.replace(/^gestor\s+/i, '').trim();
}

// "Ana Carolina De Paula" → "Ana Carolina de Paula"
function qseNomeBonito(n) {
  return String(n || '').trim().split(/\s+/).map((w, i) => i && /^(de|da|do|das|dos|e)$/i.test(w) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

function qseVazio() { return { formacao: [], complementar: [], idiomas: [] }; }

async function qseJson(url) {
  const r = await authFetch(url);
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

// ------------------------------------------------------------
// GESTOR
// ------------------------------------------------------------
async function qseAbrir() {
  const el = r$('qseGestor'); if (!el) return;
  if (!profile || !profile.pessoa_id) {
    el.innerHTML = `<div class="empty"><i class="ti ti-user-question" style="font-size:28px;display:block;margin-bottom:8px"></i>Seu login ainda não está ligado ao seu cadastro de gestor — fala com o RH pra vincular.</div>`;
    return;
  }
  if (!qseMeu) el.innerHTML = '<div class="loading">Carregando...</div>';
  const pid = profile.pessoa_id;
  const [rh, cand, dados] = await Promise.all([
    qseJson(`${SUPA_URL}/pessoas_rh?pessoa_id=eq.${pid}&select=${QSE_RH_COLS}&limit=1`).then(x => x[0] || null).catch(() => null),
    qseJson(`${SUPA_URL}/candidatos?pessoa_id=eq.${pid}&select=cargo,geracao,turma_nome,dt_contr,foto_url&limit=1`).then(x => x[0] || null).catch(() => null),
    qseJson(`${SUPA_URL}/quem_sou_eu?pessoa_id=eq.${pid}&select=*&limit=1`).then(x => { qseOk = true; return x[0] || null; }).catch(() => { qseOk = false; return null; }),
  ]);
  qseMeu = { rh, cand, dados: dados || qseVazio() };
  qseEditando = null;
  qseRender();
}

function qseRender() {
  const el = r$('qseGestor'); if (!el || !qseMeu) return;
  const pessoa = (typeof pessoas !== 'undefined' && pessoas.find(p => p.id === profile.pessoa_id)) || {};
  el.innerHTML = qseCartaoHtml({
    nome: (profile && profile.gestor_nome) || pessoa.nome,
    foto: (profile && profile.foto_url) || (qseMeu.cand && qseMeu.cand.foto_url) || pessoa.foto_url,
    rh: qseMeu.rh, cand: qseMeu.cand, dados: qseMeu.dados,
    editavel: true,
  });
}

// Cartão completo (gestor vê o dele; o RH abre o de qualquer um, só leitura).
function qseCartaoHtml({ nome, foto, rh, cand, dados, editavel }) {
  rh = rh || {}; cand = cand || {}; dados = dados || qseVazio();
  const nomeCompleto = rh.nome_completo ? qseNomeBonito(rh.nome_completo) : (nome || '—');
  const tipo = qseTipo(rh, cand);
  const ger = qseGeracao(rh.nascimento) || (cand.geracao || '');
  const desde = rh.admissao || cand.dt_contr;
  const avatar = `<div class="avatar qse-avatar${editavel ? ' qse-avatar-edit' : ''}" ${editavel ? `onclick="r$('mpFotoInput').click()" title="Trocar minha foto" role="button" tabindex="0"` : ''}>
      ${foto ? `<img src="${escHtml(foto)}" alt="">` : escHtml(initials(nome || nomeCompleto || '?'))}
      ${editavel ? '<span class="qse-cam"><i class="ti ti-camera"></i></span>' : ''}</div>`;
  const chips = [
    tipo ? `<span class="qse-chip forte"><i class="ti ${/t[ée]cnico/i.test(tipo) ? 'ti-tool' : 'ti-briefcase'}"></i>Gestor ${escHtml(tipo)}</span>` : '',
    ger ? `<span class="qse-chip"><i class="ti ti-users"></i>${escHtml(qseGeracaoRotulo(ger))}</span>` : '',
    rh.cargo ? `<span class="qse-chip"><i class="ti ti-stairs-up"></i>${escHtml(cargoBonito(rh.cargo))}</span>` : '',
  ].join('');
  const fatos = [
    ['Unidade', [rh.estabelecimento, rh.uf].filter(Boolean).join(' · ')],
    ['Turma', cand.turma_nome],
    ['Na Perbras desde', desde ? new Date(desde + 'T00:00').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) : ''],
    ['Aniversário', qseDiaMes(rh.nascimento)],
    ['Matrícula', rh.matricula],
  ].filter(f => f[1]);
  const semRH = !rh.tipo_gestor && !rh.nascimento && !cand.cargo;

  const ed = editavel && qseEditando;
  const btnEditar = editavel && qseOk && !ed
    ? `<button class="btn btn-primary" onclick="qseEditar()"><i class="ti ti-pencil"></i> Editar minhas informações</button>` : '';

  return `
    <div class="traj-hero qse-hero mp-anim">
      ${avatar}
      <div class="th-txt">
        <div class="qse-nome">${escHtml(nomeCompleto)}</div>
        <div class="qse-chips">${chips || '<span class="qse-chip">Gestor</span>'}</div>
        ${fatos.length ? `<div class="qse-fatos">${fatos.map(f => `<div><span>${f[0]}</span><b>${escHtml(f[1])}</b></div>`).join('')}</div>` : ''}
      </div>
    </div>
    ${editavel && semRH ? `<div class="qse-aviso"><i class="ti ti-info-circle"></i> Tipo de gestor e geração ainda não foram cadastrados pelo RH — vão aparecer aqui assim que estiverem.</div>` : ''}
    ${editavel && !qseOk ? `<div class="qse-aviso"><i class="ti ti-alert-triangle"></i> Essa parte ainda está sendo liberada pelo RH. Volte daqui a pouco pra preencher sua formação e idiomas.</div>` : ''}
    ${btnEditar ? `<div class="qse-acoes">${btnEditar}</div>` : ''}
    <div class="qse-grid mp-anim" style="animation-delay:.05s">
      ${qseSecaoHtml('formacao', 'Formação', 'ti-school', ed ? qseEditando.formacao : dados.formacao, !!ed, editavel)}
      ${qseSecaoHtml('idiomas', 'Idiomas', 'ti-language', ed ? qseEditando.idiomas : dados.idiomas, !!ed, editavel)}
      ${qseSecaoHtml('complementar', 'Formação complementar', 'ti-certificate', ed ? qseEditando.complementar : dados.complementar, !!ed, editavel)}
    </div>
    ${ed ? `<div class="qse-acoes qse-acoes-fim">
        <button class="btn" onclick="qseCancelar()">Cancelar</button>
        <button class="btn btn-primary" id="qseBtnSalvar" onclick="qseSalvar()"><i class="ti ti-device-floppy"></i> Salvar</button></div>` : ''}
    ${editavel && dados.atualizado_em && !ed ? `<div class="rec-meta" style="margin-top:10px">Atualizado em ${new Date(dados.atualizado_em).toLocaleDateString('pt-BR')}</div>` : ''}`;
}

function qseSecaoHtml(campo, titulo, ico, lista, editando, editavel) {
  lista = Array.isArray(lista) ? lista : [];
  let corpo;
  if (editando) {
    corpo = lista.map((it, i) => qseLinhaEdicao(campo, it, i)).join('') +
      `<button class="btn btn-sm" onclick="qseAdicionar('${campo}')"><i class="ti ti-plus"></i> ${campo === 'idiomas' ? 'Idioma' : campo === 'formacao' ? 'Formação' : 'Curso / pós / certificação'}</button>`;
  } else if (!lista.length) {
    const dica = { formacao: 'Sua graduação (e técnico, se tiver).', idiomas: 'Que idiomas você fala, e em que nível.', complementar: 'Pós, MBA, cursos e certificações.' }[campo];
    corpo = `<div class="qse-vazio">${editavel ? dica + ' Clique em "Editar minhas informações" pra adicionar.' : 'Não preenchido.'}</div>`;
  } else {
    corpo = `<ul class="qse-lista">${lista.map(it => qseItemLeitura(campo, it)).join('')}</ul>`;
  }
  return `<div class="card qse-sec qse-sec-${campo}"><div class="card-title"><i class="ti ${ico}"></i> ${titulo}</div>${corpo}</div>`;
}

function qseItemLeitura(campo, it) {
  if (campo === 'idiomas') {
    const n = QSE_NIVEIS.indexOf(it.nivel);
    const barras = QSE_NIVEIS.slice(0, 4).map((_, i) => `<span class="${n >= i ? 'on' : ''}"></span>`).join('');
    return `<li class="qse-idioma"><b>${escHtml(it.idioma)}</b><span class="qse-nivel" title="${escHtml(it.nivel || '')}"><span class="qse-barras">${barras}</span>${escHtml(it.nivel || '')}</span></li>`;
  }
  const principal = campo === 'formacao' ? it.curso : it.nome;
  const sub = [campo === 'complementar' ? it.tipo : null, it.instituicao, it.ano].filter(Boolean).map(escHtml).join(' · ');
  return `<li><b>${escHtml(principal || '—')}</b>${sub ? `<span>${sub}</span>` : ''}</li>`;
}

function qseOpts(lista, atual) {
  return `<option value="">—</option>` + lista.map(v => `<option${v === atual ? ' selected' : ''}>${escHtml(v)}</option>`).join('');
}

function qseLinhaEdicao(campo, it, i) {
  const inp = (k, ph, w) => `<input type="text" value="${escHtml(it[k] || '')}" placeholder="${ph}" aria-label="${ph}" style="${w ? 'flex:0 0 ' + w : ''}" oninput="qseMudar('${campo}',${i},'${k}',this.value)">`;
  const sel = (k, lista, ph) => `<select aria-label="${ph}" onchange="qseMudar('${campo}',${i},'${k}',this.value)">${qseOpts(lista, it[k])}</select>`;
  const del = `<button class="btn btn-sm qse-del" title="Remover" aria-label="Remover" onclick="qseRemover('${campo}',${i})"><i class="ti ti-trash"></i></button>`;
  if (campo === 'idiomas') return `<div class="qse-ed">${inp('idioma', 'Idioma (ex.: Inglês)')}${sel('nivel', QSE_NIVEIS, 'Nível')}${del}</div>`;
  if (campo === 'formacao') return `<div class="qse-ed qse-ed-wrap">${inp('curso', 'Curso (ex.: Engenharia Mecânica)')}${inp('instituicao', 'Instituição')}${inp('ano', 'Ano', '74px')}${del}</div>`;
  return `<div class="qse-ed qse-ed-wrap">${sel('tipo', QSE_TIPOS_COMPL, 'Tipo')}${inp('nome', 'Nome do curso')}${inp('instituicao', 'Instituição')}${inp('ano', 'Ano', '74px')}${del}</div>`;
}

function qseEditar() {
  const d = qseMeu.dados || qseVazio();
  qseEditando = {
    formacao: (d.formacao || []).map(x => ({ ...x })),
    complementar: (d.complementar || []).map(x => ({ ...x })),
    idiomas: (d.idiomas || []).map(x => ({ ...x })),
  };
  if (!qseEditando.formacao.length) qseEditando.formacao.push({ curso: '', instituicao: '', ano: '' });
  if (!qseEditando.idiomas.length) qseEditando.idiomas.push({ idioma: 'Português', nivel: 'Nativo' });
  qseRender();
}
function qseCancelar() { qseEditando = null; qseRender(); }
function qseMudar(campo, i, k, v) { if (qseEditando && qseEditando[campo][i]) qseEditando[campo][i][k] = v; }
function qseAdicionar(campo) {
  const novo = { formacao: { curso: '', instituicao: '', ano: '' }, idiomas: { idioma: '', nivel: '' }, complementar: { tipo: '', nome: '', instituicao: '', ano: '' } }[campo];
  qseEditando[campo].push(novo);
  qseRender();
  const linhas = document.querySelectorAll(`.qse-sec-${campo} .qse-ed`);
  const ult = linhas[linhas.length - 1]; if (ult) { const f = ult.querySelector('input,select'); if (f) f.focus(); }
}
function qseRemover(campo, i) { qseEditando[campo].splice(i, 1); qseRender(); }

async function qseSalvar() {
  const limpa = (lista, chave) => lista.map(o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v || '').trim()]))).filter(o => o[chave]);
  const corpo = {
    pessoa_id: profile.pessoa_id,
    formacao: limpa(qseEditando.formacao, 'curso'),
    complementar: limpa(qseEditando.complementar, 'nome'),
    idiomas: limpa(qseEditando.idiomas, 'idioma'),
    atualizado_em: new Date().toISOString(),
  };
  const semNivel = corpo.idiomas.find(x => !x.nivel);
  if (semNivel) { toast(`Escolha o nível de ${semNivel.idioma}.`, true); return; }
  const btn = r$('qseBtnSalvar'); if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader-2"></i> Salvando...'; }
  try {
    const r = await authFetch(`${SUPA_URL}/quem_sou_eu`, {
      method: 'POST', body: JSON.stringify(corpo),
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    });
    if (!r.ok) throw new Error(await r.text());
    qseMeu.dados = (await r.json())[0] || corpo;
    qseEditando = null;
    qseRender();
    toast('Informações salvas!');
  } catch (e) {
    toast('Não deu pra salvar: ' + e.message, true);
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="ti ti-device-floppy"></i> Salvar'; }
  }
}

// ------------------------------------------------------------
// RH — "Quem é quem"
// ------------------------------------------------------------
async function qseAbrirAdm() {
  const el = r$('qseAdm'); if (!el) return;
  if (!qseAdm) el.innerHTML = '<div class="loading">Carregando...</div>';
  try {
    const [rh, dados, cand] = await Promise.all([
      qseJson(`${SUPA_URL}/pessoas_rh?select=${QSE_RH_COLS}`),
      qseJson(`${SUPA_URL}/quem_sou_eu?select=*`),
      qseJson(`${SUPA_URL}/candidatos?pessoa_id=not.is.null&select=pessoa_id,cargo,geracao,turma_nome,dt_contr,foto_url`).catch(() => []),
    ]);
    qseAdm = {
      rh: Object.fromEntries(rh.map(x => [x.pessoa_id, x])),
      dados: Object.fromEntries(dados.map(x => [x.pessoa_id, x])),
      cand: Object.fromEntries(cand.map(x => [x.pessoa_id, x])),
    };
    qseOk = true;
  } catch (e) {
    qseOk = false;
    el.innerHTML = `<div class="empty"><i class="ti ti-database-off" style="font-size:28px;display:block;margin-bottom:8px"></i>Falta rodar o <b>quem_sou_eu_schema.sql</b> no Supabase.<div class="rec-meta" style="margin-top:6px">${escHtml(e.message).slice(0, 200)}</div></div>`;
    return;
  }
  qseRenderAdm();
  const n = await qseVincularAdmitidos();
  if (n) { toast(`${n} cadastro${n > 1 ? 's' : ''} de Admitidos ligado${n > 1 ? 's' : ''} ao gestor automaticamente.`); qseAbrirAdm(); }
}

// ------------------------------------------------------------
// Admitidos (candidatos) ↔ cadastro do gestor (pessoas)
// O registro de Admitidos fica numa tabela à parte; ele só "conversa" com o
// resto do portal (turma, foto, canal de entrada) quando está ligado à pessoa.
// Liga sozinho quando o nome completo é o mesmo (sem acento/maiúscula) e o
// par é único dos dois lados; o que for ambíguo continua no vínculo manual.
// ------------------------------------------------------------
const qseNorm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, '').replace(/ +/g, ' ').trim();
let qseVinculando = false;
async function qseVincularAdmitidos() {
  if (qseVinculando || !profile || profile.role !== 'admin' || typeof candidatos === 'undefined' || !candidatos.length || !pessoas.length) return 0;
  qseVinculando = true;
  try {
    let rh = qseAdm ? Object.values(qseAdm.rh) : null;
    if (!rh) rh = await qseJson(`${SUPA_URL}/pessoas_rh?select=pessoa_id,nome_completo`).catch(() => []);
    const porNome = {};
    const add = (nome, pid) => { const k = qseNorm(nome); if (!k || !pid) return; (porNome[k] = porNome[k] || new Set()).add(pid); };
    pessoas.forEach(p => add(p.nome, p.id));
    rh.forEach(r => add(r.nome_completo, r.pessoa_id));
    const jaLigadas = new Set(candidatos.filter(c => c.pessoa_id).map(c => c.pessoa_id));
    const soltos = candidatos.filter(c => !c.pessoa_id);
    const nomesSoltos = {}; soltos.forEach(c => { const k = qseNorm(c.nome); nomesSoltos[k] = (nomesSoltos[k] || 0) + 1; });
    let n = 0;
    for (const c of soltos) {
      const k = qseNorm(c.nome), alvo = porNome[k];
      if (!alvo || alvo.size !== 1 || nomesSoltos[k] !== 1) continue;
      const pid = [...alvo][0];
      if (jaLigadas.has(pid)) continue;
      await dbUpdate('candidatos', c.id, { pessoa_id: pid });
      c.pessoa_id = pid; jaLigadas.add(pid); n++;
      const pe = pessoas.find(p => p.id === pid);
      if (pe && !pe.foto_url && c.foto_url) { try { await dbUpdate('pessoas', pid, { foto_url: c.foto_url }); pe.foto_url = c.foto_url; } catch (e) {} }
    }
    return n;
  } catch (e) { console.warn('Vínculo automático de Admitidos:', e.message); return 0; }
  finally { qseVinculando = false; }
}

function qseFotoDe(pid) {
  const gp = typeof gestorProfiles === 'object' ? Object.values(gestorProfiles).find(p => p.pessoa_id === pid) : null;
  const pe = (typeof pessoas !== 'undefined' && pessoas.find(p => p.id === pid)) || {};
  const cd = qseAdm && qseAdm.cand[pid];
  return (gp && gp.foto_url) || pe.foto_url || (cd && cd.foto_url) || '';
}

function qseLinhasAdm() {
  if (!qseAdm) return [];
  const ids = new Set([...Object.keys(qseAdm.rh), ...Object.keys(qseAdm.dados)]);
  // gestores com login também entram, mesmo sem dado do RH ainda
  if (typeof gestorProfiles === 'object') Object.values(gestorProfiles).forEach(p => { if (p.role === 'gestor' && p.pessoa_id) ids.add(p.pessoa_id); });
  return [...ids].map(pid => {
    const pe = (typeof pessoas !== 'undefined' && pessoas.find(p => p.id === pid)) || {};
    const gp = typeof gestorProfiles === 'object' ? Object.values(gestorProfiles).find(p => p.pessoa_id === pid) : null;
    const rh = qseAdm.rh[pid] || {}, cand = qseAdm.cand[pid] || {}, dados = qseAdm.dados[pid] || qseVazio();
    return {
      pid, rh, cand, dados,
      nome: rh.nome_completo ? qseNomeBonito(rh.nome_completo) : (pe.nome || (gp && gp.gestor_nome) || '—'),
      nomeCurto: pe.nome || (gp && gp.gestor_nome) || '',
      tipo: qseTipo(rh, cand),
      geracao: qseGeracao(rh.nascimento) || cand.geracao || '',
      foto: qseFotoDe(pid),
      temLogin: !!gp,
      email: pe.email || '',
      preencheu: !!(dados.formacao && dados.formacao.length || dados.idiomas && dados.idiomas.length || dados.complementar && dados.complementar.length) && !!dados.atualizado_em,
    };
  }).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

function qseTextoBusca(l) {
  const d = l.dados;
  return [l.nome, l.nomeCurto, l.tipo, l.rh.estabelecimento, l.rh.uf, l.rh.matricula,
    ...(d.formacao || []).flatMap(x => [x.curso, x.instituicao]),
    ...(d.complementar || []).flatMap(x => [x.tipo, x.nome, x.instituicao]),
    ...(d.idiomas || []).flatMap(x => [x.idioma, x.nivel])].filter(Boolean).join(' ')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function qseRenderAdm() {
  const el = r$('qseAdm'); if (!el || !qseAdm) return;
  const todas = qseLinhasAdm();
  const f = qseAdmFiltro;
  const termo = f.busca.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const linhas = todas.filter(l => (!f.tipo || l.tipo === f.tipo) && (!f.geracao || l.geracao === f.geracao)
    && (!termo || termo.split(/\s+/).every(t => qseTextoBusca(l).includes(t))));
  const tipos = [...new Set(todas.map(l => l.tipo).filter(Boolean))].sort();
  const geracoes = ['Baby Boomer', 'X', 'Y', 'Z'].filter(g => todas.some(l => l.geracao === g));
  const preencheram = todas.filter(l => l.preencheu).length;
  const semLogin = todas.filter(l => !l.temLogin);
  const semLoginComEmail = semLogin.filter(l => l.email).length;
  window._qseLinhas = linhas;

  el.innerHTML = `
    <div class="toolbar">
      <input type="text" id="qseBusca" placeholder="Buscar nome, curso, idioma, unidade..." value="${escHtml(f.busca)}" oninput="qseAdmFiltro.busca=this.value;qseRenderAdmLista()" style="min-width:260px">
      <select aria-label="Tipo de gestor" onchange="qseAdmFiltro.tipo=this.value;qseRenderAdm()"><option value="">Técnico e Administrativo</option>${tipos.map(t => `<option${t === f.tipo ? ' selected' : ''}>${escHtml(t)}</option>`).join('')}</select>
      <select aria-label="Geração" onchange="qseAdmFiltro.geracao=this.value;qseRenderAdm()"><option value="">Todas as gerações</option>${geracoes.map(g => `<option value="${g}"${g === f.geracao ? ' selected' : ''}>${qseGeracaoRotulo(g)}</option>`).join('')}</select>
      <button class="btn" onclick="qseExportarCsv()"><i class="ti ti-download"></i> Exportar planilha</button>
      ${semLoginComEmail ? `<button class="btn" onclick="qseCriarLogins()"><i class="ti ti-user-plus"></i> Criar login pra quem não tem (${semLoginComEmail})</button>` : ''}
    </div>
    <div class="card psp"><div class="psp-top">
      <div class="psp-total"><div class="val">${todas.length}</div><div class="lbl">gestores</div></div>
      <div class="psp-divider"></div>
      <div class="psp-total"><div class="val">${preencheram}</div><div class="lbl">já preencheram o perfil</div></div>
      ${semLogin.length ? `<div class="psp-divider"></div><div class="psp-total"><div class="val">${semLogin.length}</div><div class="lbl">ainda sem login no portal</div></div>` : ''}
      ${tipos.map(t => `<div class="psp-divider"></div><div class="psp-total"><div class="val">${todas.filter(l => l.tipo === t).length}</div><div class="lbl">${escHtml(t)}</div></div>`).join('')}
    </div></div>
    <div id="qseAniBox">${qseAniversariantesHtml(todas)}</div>
    <div id="qseAdmLista"></div>`;
  qseRenderAdmLista();
}

function qseRenderAdmLista() {
  const box = r$('qseAdmLista'); if (!box) return;
  const f = qseAdmFiltro;
  const termo = f.busca.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const linhas = qseLinhasAdm().filter(l => (!f.tipo || l.tipo === f.tipo) && (!f.geracao || l.geracao === f.geracao)
    && (!termo || termo.split(/\s+/).every(t => qseTextoBusca(l).includes(t))));
  window._qseLinhas = linhas;
  if (!linhas.length) { box.innerHTML = '<div class="empty">Ninguém encontrado com esse filtro.</div>'; return; }
  box.innerHTML = `<div class="qse-adm-grid">${linhas.map(l => {
    const form = (l.dados.formacao || []).map(x => x.curso).filter(Boolean).join(' · ');
    const idi = (l.dados.idiomas || []).filter(x => !/portugu/i.test(x.idioma)).map(x => `${x.idioma}${x.nivel ? ' (' + x.nivel.toLowerCase() + ')' : ''}`).join(', ');
    const ncompl = (l.dados.complementar || []).length;
    return `<button class="qse-adm-card" onclick="qseAbrirFicha('${l.pid}')">
      <div class="avatar">${l.foto ? `<img src="${escHtml(l.foto)}" alt="">` : escHtml(initials(l.nome))}</div>
      <div class="qse-adm-txt">
        <b>${escHtml(l.nome)}</b>
        ${l.temLogin ? '' : '<span class="qse-semlogin"><i class="ti ti-lock"></i>sem login no portal</span>'}
        <span class="qse-adm-meta">${[l.tipo, l.geracao ? qseGeracaoRotulo(l.geracao) : '', l.rh.uf].filter(Boolean).map(escHtml).join(' · ') || '<i>sem dados do RH</i>'}</span>
        ${form ? `<span class="qse-adm-linha"><i class="ti ti-school"></i>${escHtml(form)}</span>` : ''}
        ${idi ? `<span class="qse-adm-linha"><i class="ti ti-language"></i>${escHtml(idi)}</span>` : ''}
        ${ncompl ? `<span class="qse-adm-linha"><i class="ti ti-certificate"></i>${ncompl} curso${ncompl > 1 ? 's' : ''} complementar${ncompl > 1 ? 'es' : ''}</span>` : ''}
      </div>
      ${l.preencheu ? '<span class="qse-ok" title="Já preencheu"><i class="ti ti-circle-check-filled"></i></span>' : ''}
    </button>`;
  }).join('')}</div>`;
}

function qseAbrirFicha(pid) {
  const l = qseLinhasAdm().find(x => x.pid === pid); if (!l) return;
  r$('qseFichaCorpo').innerHTML = qseCartaoHtml({ nome: l.nomeCurto || l.nome, foto: l.foto, rh: l.rh, cand: l.cand, dados: l.dados, editavel: false })
    + (l.dados.atualizado_em ? `<div class="rec-meta" style="margin-top:10px">Preenchido/atualizado pelo gestor em ${new Date(l.dados.atualizado_em).toLocaleDateString('pt-BR')}</div>` : '')
    + (l.temLogin ? '' : `<div class="qse-aviso" style="margin:12px 0 0;align-items:center"><i class="ti ti-lock"></i><div style="flex:1">${escHtml(l.nomeCurto || l.nome)} ainda não tem login no portal${l.email ? ' (' + escHtml(l.email) + ')' : ' e não tem e-mail no cadastro'}.</div>
        ${l.email ? `<button class="btn btn-primary btn-sm" id="qseBtnLogin" onclick="qseCriarLogin('${l.pid}')"><i class="ti ti-user-plus"></i> Criar login</button>` : ''}</div>
      ${l.email ? '' : `<div class="qse-ed" style="margin-top:10px">
        <input type="email" id="qseEmailNovo" placeholder="E-mail — ex.: nome.sobrenome@perbras.com.br" aria-label="E-mail" onkeydown="if(event.key==='Enter')qseSalvarEmailECriar('${l.pid}')">
        <button class="btn btn-primary btn-sm" id="qseBtnLogin" style="flex-shrink:0" onclick="qseSalvarEmailECriar('${l.pid}')"><i class="ti ti-user-plus"></i> Salvar e-mail e criar login</button></div>`}`);
  r$('mQseFicha').classList.add('open');
}

// Cria o login com a senha padrão (mesma função do PDI/Monitoria). O nome do
// perfil é o nome do cadastro, então o banco liga o login a essa pessoa sozinho.
// Quem não tem e-mail no cadastro: o RH digita aqui, grava em "pessoas" e já cria o login.
async function qseSalvarEmailECriar(pid) {
  const inp = r$('qseEmailNovo'); const email = (inp && inp.value || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { toast('Digite um e-mail válido.', true); if (inp) inp.focus(); return; }
  const btn = r$('qseBtnLogin'); if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader-2"></i> Salvando...'; }
  try {
    await dbUpdate('pessoas', pid, { email });
    const pe = pessoas.find(p => p.id === pid); if (pe) pe.email = email;
  } catch (e) {
    toast('Não deu pra salvar o e-mail: ' + e.message, true);
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="ti ti-user-plus"></i> Salvar e-mail e criar login'; }
    return;
  }
  await qseCriarLogin(pid);
}

async function qseCriarLogin(pid) {
  const l = qseLinhasAdm().find(x => x.pid === pid); if (!l || !l.email) return;
  const btn = r$('qseBtnLogin'); if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader-2"></i> Criando...'; }
  const res = await criarLoginGestor(l.email, l.nomeCurto || l.nome);
  toast(res.msg, !res.ok);
  await loadGestorProfiles();
  fecharModal('mQseFicha');
  qseRenderAdm();
}

async function qseCriarLogins() {
  const alvos = qseLinhasAdm().filter(l => !l.temLogin && l.email);
  if (!alvos.length) return;
  if (!confirm(`Criar login pra ${alvos.length} gestor${alvos.length > 1 ? 'es' : ''} que ainda não ${alvos.length > 1 ? 'têm' : 'tem'} acesso ao portal?

O login é o e-mail Perbras e a senha padrão é "${SELF_SIGNUP_PASSWORD}". Ninguém recebe e-mail automático — você avisa cada um.`)) return;
  const ok = [], falhou = [];
  for (let i = 0; i < alvos.length; i++) {
    toast(`Criando logins... ${i + 1} de ${alvos.length}`);
    const l = alvos[i];
    const res = await criarLoginGestor(l.email, l.nomeCurto || l.nome);
    (res.ok ? ok : falhou).push(`${l.nomeCurto || l.nome} (${l.email})${res.ok ? '' : ': ' + res.msg}`);
    await new Promise(r => setTimeout(r, 400));
  }
  await loadGestorProfiles();
  qseRenderAdm();
  toast(`${ok.length} login${ok.length !== 1 ? 's' : ''} criado${ok.length !== 1 ? 's' : ''}${falhou.length ? ' · ' + falhou.length + ' com problema' : ''}.`, !!falhou.length);
  if (falhou.length) alert('Não consegui criar estes:\n\n' + falhou.join('\n'));
}

function qseExportarCsv() {
  const linhas = window._qseLinhas || qseLinhasAdm();
  const cel = v => { const s = String(v ?? ''); return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const cab = ['Matrícula', 'Nome', 'Tipo', 'Geração', 'Ano de nascimento', 'Cargo', 'Unidade', 'UF', 'Admissão', 'Formação', 'Formação complementar', 'Idiomas', 'Preenchido em', 'Tem login'];
  const out = [cab.join(';')].concat(linhas.map(l => {
    const d = l.dados;
    return [l.rh.matricula, l.nome, l.tipo, l.geracao, (l.rh.nascimento || '').slice(0, 4), cargoBonito(l.rh.cargo), l.rh.estabelecimento, l.rh.uf,
      l.rh.admissao ? l.rh.admissao.split('-').reverse().join('/') : '',
      (d.formacao || []).map(x => [x.curso, x.instituicao, x.ano].filter(Boolean).join(' - ')).join(' | '),
      (d.complementar || []).map(x => [x.tipo, x.nome, x.instituicao, x.ano].filter(Boolean).join(' - ')).join(' | '),
      (d.idiomas || []).map(x => `${x.idioma}${x.nivel ? ' (' + x.nivel + ')' : ''}`).join(' | '),
      d.atualizado_em ? new Date(d.atualizado_em).toLocaleDateString('pt-BR') : '', l.temLogin ? 'Sim' : 'Não'].map(cel).join(';');
  }));
  const blob = new Blob(['﻿' + out.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `quem-e-quem-gestores-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ------------------------------------------------------------
// Páginas, modal e estilos (injetados aqui pra não inchar o index.html)
// ------------------------------------------------------------
(function qseInjetar() {
  const css = `
  .qse-hero { margin-bottom: 1rem; }
  .qse-avatar { position: relative; overflow: visible; }
  .qse-avatar img { border-radius: 50%; }
  .qse-avatar-edit { cursor: pointer; }
  .qse-cam { position: absolute; right: -2px; bottom: -2px; width: 28px; height: 28px; border-radius: 50%; background: #fff; color: #091C28; display: flex; align-items: center; justify-content: center; font-size: 15px; box-shadow: 0 1px 4px rgba(0,0,0,.25); }
  .qse-nome { font-size: 22px; font-weight: 700; line-height: 1.2; }
  .qse-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .qse-chip { display: inline-flex; align-items: center; gap: 5px; padding: 5px 10px; border-radius: 999px; background: rgba(9,28,40,0.28); color: #fff; font-size: 12.5px; }
  .qse-chip.forte { background: var(--perbras-verde, #B5E61D); color: #091C28; font-weight: 700; }
  .qse-fatos { display: flex; flex-wrap: wrap; gap: 6px 22px; margin-top: 14px; font-size: 13px; }
  .qse-fatos span { display: block; font-size: 10.5px; text-transform: uppercase; letter-spacing: .06em; color: rgba(255,255,255,0.7); }
  .qse-fatos b { font-weight: 600; }
  .qse-aviso { display: flex; gap: 8px; align-items: flex-start; padding: 10px 14px; border-radius: var(--radius); background: var(--bg2); color: var(--text2); font-size: 13px; margin-bottom: 1rem; }
  .qse-aviso i { font-size: 17px; flex-shrink: 0; }
  .qse-acoes { display: flex; justify-content: flex-end; gap: 8px; margin-bottom: 1rem; }
  .qse-acoes-fim { margin: 1rem 0 0; position: sticky; bottom: 12px; }
  .qse-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
  .qse-sec { margin: 0; min-width: 0; }
  .qse-sec-complementar { grid-column: 1 / -1; }
  .qse-sec .card-title i { color: var(--perbras-azul, #1A88FF); }
  .qse-vazio { font-size: 13px; color: var(--text3); }
  .qse-lista { list-style: none; margin: 0; padding: 0; }
  .qse-lista li { padding: 8px 0; border-bottom: 0.5px solid var(--border); font-size: 13.5px; display: flex; flex-direction: column; gap: 2px; }
  .qse-lista li:last-child { border-bottom: none; }
  .qse-lista li span { font-size: 12.5px; color: var(--text2); }
  .qse-lista li.qse-idioma { flex-direction: row; align-items: center; justify-content: space-between; gap: 10px; }
  .qse-nivel { display: inline-flex !important; align-items: center; gap: 8px; }
  .qse-barras { display: inline-flex; gap: 3px; }
  .qse-barras span { width: 14px; height: 6px; border-radius: 3px; background: var(--bg2); border: 0.5px solid var(--border); }
  .qse-barras span.on { background: var(--perbras-azul, #1A88FF); border-color: transparent; }
  .qse-ed { display: flex; gap: 6px; align-items: center; margin-bottom: 8px; }
  .qse-ed input, .qse-ed select { flex: 1; min-width: 0; }
  .qse-ed input, .qse-ed select { font: inherit; font-size: 13px; padding: 8px 10px; border-radius: var(--radius); border: 0.5px solid var(--border2); background: var(--bg); color: var(--text); }
  .qse-ed input:focus, .qse-ed select:focus { outline: none; border-color: var(--blue); }
  .qse-ed select { flex: 0 0 150px; }
  .qse-del { flex-shrink: 0; }
  .qse-adm-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 10px; }
  .qse-adm-card { position: relative; display: flex; gap: 12px; align-items: flex-start; text-align: left; padding: 14px; background: var(--bg); border: 0.5px solid var(--border); border-radius: var(--radius-lg, 12px); cursor: pointer; font: inherit; color: inherit; }
  .qse-adm-card:hover { border-color: var(--perbras-azul, #1A88FF); }
  .qse-adm-card .avatar { width: 46px; height: 46px; flex-shrink: 0; }
  .qse-adm-txt { display: flex; flex-direction: column; gap: 3px; min-width: 0; font-size: 13px; }
  .qse-adm-txt b { font-size: 13.5px; padding-right: 18px; }
  .qse-adm-meta { color: var(--text2); font-size: 12px; }
  .qse-adm-linha { display: flex; gap: 5px; align-items: flex-start; color: var(--text2); font-size: 12px; }
  .qse-adm-linha i { margin-top: 1px; color: var(--text3); }
  .qse-niver { display: flex; align-items: center; gap: 12px; padding: 12px 16px; margin-bottom: 1rem; border-radius: var(--radius-lg, 12px); font-size: 13.5px; line-height: 1.5;
    background: linear-gradient(120deg, rgba(188,255,72,0.28), rgba(46,215,237,0.16)); border: 0.5px solid rgba(188,255,72,0.5); color: var(--text); }
  .qse-niver b { color: var(--green-text, #2a6200); }
  .qse-niver-ico { font-size: 28px; flex-shrink: 0; }
  .qse-ani { margin-bottom: 1rem; }
  .qse-ani-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .qse-ani-head .card-title i { color: #e0679a; }
  .qse-ani-n { font-size: 12px; font-weight: 700; background: var(--bg2); color: var(--text2); border-radius: 999px; padding: 1px 9px; }
  .qse-ani-lista { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 8px; margin-top: 12px; }
  .qse-ani-item { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: var(--radius); border: 0.5px solid var(--border); background: var(--bg); text-align: left; font: inherit; color: inherit; cursor: pointer; min-width: 0; }
  .qse-ani-item:hover { border-color: var(--perbras-azul, #1A88FF); }
  .qse-ani-item.passou { opacity: .6; }
  .qse-ani-item.hoje { background: linear-gradient(120deg, rgba(188,255,72,0.28), rgba(46,215,237,0.16)); border-color: rgba(120,190,20,0.6); opacity: 1; }
  .qse-ani-dia { display: flex; flex-direction: column; align-items: center; min-width: 34px; font-size: 10.5px; text-transform: uppercase; color: var(--text2); line-height: 1.1; }
  .qse-ani-dia b { font-size: 18px; color: var(--text); }
  .qse-ani-item .avatar { width: 34px; height: 34px; font-size: 12px; flex-shrink: 0; }
  .qse-ani-txt { display: flex; flex-direction: column; min-width: 0; font-size: 13px; }
  .qse-ani-txt b { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .qse-ani-txt span { font-size: 12px; color: var(--text2); }
  .qse-semlogin {display: inline-flex; align-items: center; gap: 4px; align-self: flex-start; font-size: 11px; font-weight: 600; color: var(--text2); background: var(--bg2); border-radius: 999px; padding: 2px 8px; }
  .qse-ok { position: absolute; top: 10px; right: 10px; color: #3a8a00; font-size: 17px; }
  #mQseFicha .modal { max-width: 760px; }
  @media (max-width: 760px) {
    .qse-grid { grid-template-columns: 1fr; }
    .qse-ed-wrap { flex-wrap: wrap; } .qse-ed-wrap input, .qse-ed-wrap select { flex: 1 1 45%; }
    .qse-ed select { flex: 1 1 45%; }
    .qse-sec-idiomas .qse-ed select { flex: 0 0 128px; }
  }`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  const ancora = document.getElementById('page-ead');
  if (ancora) ancora.insertAdjacentHTML('afterend', `
  <div class="page" id="page-quemequem">
    <div class="page-title">Quem é quem</div>
    <p style="font-size:12.5px;color:var(--text2);margin:-1rem 0 1.25rem;max-width:640px;line-height:1.6">Perfil dos gestores: tipo e geração vêm do cadastro do RH; formação, formação complementar e idiomas são preenchidos por eles na aba "Meu perfil".</p>
    <div id="qseAdm"><div class="loading">Carregando...</div></div>
  </div>`);

  document.body.insertAdjacentHTML('beforeend', `
<div class="modal-overlay" id="mQseFicha"><div class="modal">
  <div id="qseFichaCorpo"></div>
  <div class="modal-footer"><button class="btn" onclick="fecharModal('mQseFicha')">Fechar</button></div>
</div></div>`);
  const o = document.getElementById('mQseFicha');
  o.addEventListener('click', e => { if (e.target === o) fecharModal('mQseFicha'); });
})();
