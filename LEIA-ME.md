# Mais Gestor — Perbras

Portal de desenvolvimento dos gestores da Perbras: recrutamento, admissão, PDI,
monitoria, trilha de desenvolvimento, cursos EAD, perfil do gestor e Avaliação 360º.

- **Endereço:** https://maisgestor.vercel.app (portal-rs.vercel.app redireciona pra ele)
- **Construído por:** Guilherme (RH/Psicologia), de junho a dezembro de 2026, com o Claude Code
- **Este arquivo é pra:** quem for manter ou mudar o portal (TI ou alguém do RH usando o Claude Code)

---

## 1. Como está montado

| Peça | Onde | Observação |
|---|---|---|
| Código | GitHub `producaoguiga-hub/portal-rs`, branch `main` | |
| Hospedagem | Vercel | Cada push na `main` publica sozinho em 1–2 min. Não há build. |
| Banco, login e arquivos | Supabase, projeto `gahrfavjcdgwjmlsajeo` | Postgres + Auth + Storage |
| Avaliação 360º | Repositório separado `producaoguiga-hub/avaliacao-360-gestao-perbras` (branch `master`), publicado em avaliacao360-chi.vercel.app | Aparece dentro do portal em `/av360` (proxy no `vercel.json`). Usa o mesmo banco e o mesmo login do portal. |
| Banco antigo da 360 | Supabase `emyqazkwzeubltemefcs` | **Não apagar.** É o backup das avaliações de antes da unificação (out/2026). |

Não tem framework nem `npm install`: são páginas HTML com JavaScript puro, que
falam direto com o Supabase pela API REST (PostgREST), usando a chave pública
(`anon`) que está no código. Quem protege os dados é o banco (RLS), não a tela.

### Arquivos

| Arquivo | O que é |
|---|---|
| `index.html` | O portal inteiro (telas, estilos e quase toda a lógica). É grande; procure pelos comentários de seção (`// ====`). |
| `ead.js` | Cursos EAD: cadastro pelo RH, módulos (PDF/vídeo/texto), prova, certificado e ligação com a Trilha. |
| `qse.js` | "Meu perfil" do gestor e "Quem é quem" do RH (formação, idiomas, geração, aniversariantes, criação de login). |
| `perbras.js` | Treinamentos do perbras.info na Trilha: sincronização, ligação curso → etapa e marcação automática (seção 6b). |
| `candidatura.html` | Questionário público de candidatura (sem login). Grava na tabela `recrutamento`. |
| `pdi_self.html` | Formulário público de autoavaliação do PDI (Self). |
| `monitoria_form.html` | Formulário da monitoria. |
| `importador.html` | Importador antigo de dados (planilhas). |
| `admin_gestores.html` | **Ferramenta local, fora do git.** Usa a chave mestra (service role) do Supabase. Veja a seção 5. |
| `*.sql` | Mudanças no banco, rodadas à mão (seção 3). |
| `supabase/functions/` | **Fora do git.** Edge Functions de e-mail, ainda não publicadas (seção 6). |
| `vercel.json` | Proxy da Avaliação 360º em `/av360`. |

`ead.js` e `qse.js` são carregados depois do script principal e usam as funções
globais dele (`r$`, `authFetch`, `dbGet`, `dbInsert`, `dbUpdate`, `toast`,
`escHtml`, `profile` etc.).

---

## 2. Login e permissões

- O login é pelo Supabase Auth, com o e-mail Perbras.
- A tabela `profiles` liga o login à pessoa e define o papel:
  - `admin`: equipe de RH. Vê e edita tudo.
  - `gestor`: vê só os próprios dados.
  - `participante`: só a aba da Avaliação 360º (ex.: SMS, sem PDI).
- No banco, as funções `is_admin()` e `my_pessoa_id()` são a base das regras de acesso (RLS).
- A tabela `pessoas` é o cadastro único de cada gestor. O gatilho
  `resolve_pessoa_id` liga PDI, monitoria e perfil à pessoa pelo nome.
- **Senha padrão de login novo:** o RH sabe qual é (fica na constante
  `SELF_SIGNUP_PASSWORD`). Não escreva a senha em documentos públicos. O gestor
  troca a dele em "Trocar senha".
- Site URL no Supabase Auth: `https://maisgestor.vercel.app`. Os links de
  convite e de recuperação de senha caem na tela "Defina sua senha".

Pra tornar alguém admin: no Supabase, Table Editor > `profiles`, mude `role` para `admin`.

---

## 3. Banco de dados

Não existe ferramenta de migração. Cada `.sql` da raiz é uma mudança rodada à mão no
**SQL Editor do Supabase**, e foram escritos pra poder rodar de novo sem estragar
nada (`if not exists`, `create or replace`).

**Pra recriar o banco do zero**, rode nesta ordem (ordem em que foram criados):

1. `auth_schema.sql`, `pdi_schema.sql`, `pdi_self_fields.sql`, `profiles_photo.sql`
2. `monitoria_schema.sql`
3. `pessoas_schema.sql`, `trajetoria_schema.sql`, `pdi_conclusao_fields.sql`
4. `pdi_acompanhamento_fields.sql`, `monitoria_consolidado.sql`, `av360_schema.sql`, `av360_relatorio_acessos.sql`
5. `pessoas_rh_schema.sql`, `trilha_auxilios_schema.sql`, `monitoria_avaliacao_monitor.sql`
6. `trajetoria_fotos.sql`, `pdi_prazo_schema.sql`, `auxilios_sem_cadastro_schema.sql`
7. `trilha_separar_presencial_ead.sql`, `trilha_corrigir_duplicadas.sql`
8. `recrutamento_schema.sql`, `monitoria_ano.sql`, `recrutamento_disc.sql`
9. `ead_schema.sql`, `quem_sou_eu_schema.sql`, `trilha_reorganizar_externo_ead.sql`
10. `recrutamento_historico.sql`, `perbras_info_schema.sql`

`pdi_notificacoes.sql` **não** faz parte da lista: depende da Edge Function de e-mail (seção 6).

### Tabelas principais

| Área | Tabelas |
|---|---|
| Pessoas e login | `profiles`, `pessoas`, `pessoas_rh` (matrícula, tipo, nascimento, lotação) |
| PDI | `pdi`, `pdi_prorrogacoes` (pedido de +15 dias) |
| Monitoria | `monitorias`, `monitoria_consolidado`, `monitoria_avaliacao_monitor` |
| Trilha e auxílios | `trilha_etapas`, `trilha_progresso`, `auxilios` |
| Cursos EAD | `ead_cursos`, `ead_modulos`, `ead_questoes`, `ead_gabarito` (só o banco lê), `ead_modulos_vistos`, `ead_tentativas`, `ead_conclusoes` |
| Perfil | `quem_sou_eu`, `trajetoria_marcos` |
| Recrutamento | `recrutamento` (com `historico` em JSON: cada mudança de etapa e o motivo do "Não seguiu"), `candidatos` (admitidos) |
| 360 | tabelas `av…` (veja `av360_schema.sql`) |

Arquivos (Storage): buckets privados `ead` (material dos cursos) e
`recrutamento` (currículo, diploma, CNH), abertos por link temporário; fotos
de perfil, da trajetória e certificados da trilha.

---

## 4. Dados pessoais: o que nunca vai pro GitHub

O `.gitignore` já barra estes arquivos. Eles existem só no computador onde
foram gerados:

- importações com dados reais: `pdi_import*.sql`, `monitoria_import*.sql`,
  `av360_import*.sql`, `auxilios_import*.sql`, `pessoas_rh_import*.sql`,
  `recrutamento_import*.sql`, `pdi_email_backfill.sql`, `candidatos*.csv`,
  pastas `importar/` e `.claude/portal-rs/`;
- `admin_gestores.html` (tem a chave mestra);
- a pasta `supabase/`.

Regras que valem desde o início:

- **Salário não entra no portal.** O `pessoas_rh` guarda cargo e lotação, nunca remuneração.
- Avaliações (PDI, monitoria, 360) têm comentários sensíveis: não copie para fora do banco.
- O repositório `portal-rs` está **público** no GitHub (dez/2026). Por isso
  nenhum dado pessoal ou chave secreta pode entrar nele. A chave `anon` que está
  no código é pública por natureza (quem protege os dados é o RLS). Recomendação:
  torne o repositório privado quando ele for transferido pra conta da Perbras.

---

## 5. Chave mestra (service role) do Supabase

Dá acesso total ao banco, sem nenhuma regra de segurança. Hoje ela está só
dentro de `admin_gestores.html`, no computador local. Se precisar dela, pegue
no painel do Supabase (Settings > API). **Nunca** cole a chave no código do
portal, no GitHub, em e-mail ou em chat. Se ela vazar, gere outra no mesmo
painel (Settings > API > Roll), e a antiga para de funcionar.

---

## 6. Pendências técnicas

- **E-mails do PDI** (aviso de pedido de prazo pro RH, lembretes de prazo):
  - as telas e os gatilhos já existem no banco (`pdi_prorrogacao_avisa_rh`), mas nenhum e-mail sai ainda;
  - as Edge Functions em `supabase/functions/` (`pedido-prazo-email`, `send-pdi-email`) nunca foram publicadas;
  - o TI da Perbras ficou de fazer o envio direto (sem Resend), com o remetente **diretoria@perbras.com.br**. Quando houver SMTP ou endpoint, troque só o bloco de envio das funções, publique, e rode `pdi_notificacoes.sql`;
  - regra combinada: o e-mail de acompanhamento sai com 15 dias exatos do início da ação.
- **Cargas feitas por script**: os PDIs do ano, as monitorias, os auxílios da
  folha e a planilha consolidada de gestores foram importados com SQL gerado a
  partir das planilhas, não por tela do portal. Pra repetir, gere um SQL novo no
  mesmo formato. Os arquivos antigos estão fora do git, mas servem de modelo
  pra quem tiver o computador original.

---

## 6b. Integração com o perbras.info (treinamentos)

- **API:** o perbras.info tem uma API REST só de leitura, com funcionários e treinamentos. A chave (`pbi_…`) é emitida pelo responsável pelo perbras.info, foi pedida em dez/2026 e está **em nome de uma pessoa**: se essa pessoa sair, peça uma chave nova. O guia completo da API fica fora do git, em `docs-privados/perbras_info_api.md`.
- **Limite:** a chave atual tem limite de **20 consultas por minuto**. Por isso a sincronização roda em lotes e espera entre eles.
- **Onde a chave fica:** só no segredo `PERBRAS_API_KEY` da Edge Function `perbras-info` (Supabase > Edge Functions > Secrets). Nunca no portal nem no GitHub. Pra trocar a chave, atualize só esse segredo. Se ela vazar, avise o responsável e gere outra em perbras.info/config.
- **Função `perbras-info`:** o código fica em `supabase/functions/perbras-info/index.ts`, fora do git; ele também é a versão publicada no painel. Ela recebe dois pedidos:
  - `sincronizar` (só admin): busca os treinamentos de cada gestor pela matrícula de `pessoas_rh`, confere o nome e grava em `perbras_treinamentos`;
  - `certificado` (admin ou o próprio gestor): abre o certificado do curso.
- **Tela:** Trilha & Auxílios > aba **perbras.info**. O RH clica em "Sincronizar agora" e liga cada curso do perbras.info a uma etapa da Trilha (com sugestões automáticas). Depois disso, as etapas são marcadas sozinhas, com a data e a validade vindas do perbras.info. Uma conclusão manual só é trocada se o perbras.info tiver uma mais recente.
- **Banco:** `perbras_info_schema.sql`.

---

## 7. Como mudar alguma coisa

1. Abra a pasta no VS Code. O Claude Code funciona bem aqui: dá pra pedir em português e ele lê este arquivo.
2. Edite `index.html` (ou `ead.js` / `qse.js`).
3. Teste abrindo a página. Lembre que ela fala com o **banco de verdade**: cuidado ao salvar dados de teste.
4. `git commit` + `git push` na `main`. A Vercel publica sozinha.
5. Se a mudança precisar de coluna ou tabela nova, crie um `.sql` novo na raiz,
   rode no SQL Editor do Supabase e faça o commit junto com o código.

Cuidados que já deram problema:

- O `index.html` usa quebra de linha LF. Mantenha assim.
- Coluna nova só aparece na API depois de `notify pgrst, 'reload schema';`. Ponha no fim do `.sql`.
- Se o portal reclamar que "falta rodar o X.sql", é exatamente isso: o código já foi publicado, mas o SQL não foi rodado.

---

## 8. Contas e acessos (manter atualizado)

O portal depende de 3 contas. Elas precisam estar em nome da Perbras, ou ter
alguém da Perbras como dono, pra não ficarem presas a uma pessoa só.

| Conta | Dono atual | Responsável Perbras |
|---|---|---|
| GitHub (`portal-rs` e `avaliacao-360-gestao-perbras`) | | |
| Vercel (projetos do portal e da 360) | | |
| Supabase (`gahrfavjcdgwjmlsajeo` e o backup `emyqazkwzeubltemefcs`) | | |
| Admin do portal (RH) | | |
