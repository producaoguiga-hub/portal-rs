-- ============================================================
-- Treinamentos do perbras.info na Trilha
--   - perbras_treinamentos: cópia dos treinamentos realizados de cada gestor,
--     lida da API do perbras.info pela Edge Function "perbras-info"
--     (a chave da API fica só como segredo da função, nunca no portal);
--   - perbras_sync: quando cada gestor foi sincronizado e o que deu;
--   - trilha_etapas.perbras_chaves: quais cursos do perbras.info concluem
--     cada etapa (o RH liga na aba "perbras.info" da Trilha);
--   - trilha_progresso.perbras_id / data_validade: conclusão que veio do
--     perbras.info e o vencimento informado por ele.
-- Rode no SQL Editor do Supabase. Pode rodar de novo sem problema.
-- ============================================================

create table if not exists public.perbras_treinamentos (
  id              text primary key,        -- "C100200" (certificado) ou "P45" (lista de presença)
  pessoa_id       uuid not null references public.pessoas(id) on delete cascade,
  funcionario_id  int,
  matricula       int,
  codigo          int,                     -- curso na matriz do perbras.info
  curso_ead_id    int,
  nome            text not null,
  origem          text,                    -- EAD / EXTERNO / LISTA_PRESENCA
  modalidade      text,
  instituicao     text,
  carga_horaria   numeric,
  data_conclusao  date,
  data_validade   date,
  status          text,                    -- valido / a_vencer / vencido / sem_validade / pendente_aprovacao / reprovado
  tem_certificado boolean not null default false,
  certificado_url text,                    -- só o link público dos cursos EAD; PDF externo passa pela função
  atualizado_em   timestamptz,
  sincronizado_em timestamptz not null default now()
);
create index if not exists perbras_treinamentos_pessoa_idx on public.perbras_treinamentos (pessoa_id);

alter table public.perbras_treinamentos enable row level security;
drop policy if exists pbt_admin on public.perbras_treinamentos;
create policy pbt_admin on public.perbras_treinamentos
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists pbt_proprio_le on public.perbras_treinamentos;
create policy pbt_proprio_le on public.perbras_treinamentos
  for select to authenticated using (pessoa_id = public.my_pessoa_id());

create table if not exists public.perbras_sync (
  pessoa_id      uuid primary key references public.pessoas(id) on delete cascade,
  matricula      text,
  sincronizado_em timestamptz not null default now(),
  total          int not null default 0,     -- treinamentos gravados
  ignorados      int not null default 0,     -- registros com nome que não bate com o do gestor
  erro           text
);
alter table public.perbras_sync enable row level security;
drop policy if exists pbs_admin on public.perbras_sync;
create policy pbs_admin on public.perbras_sync
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

alter table public.trilha_etapas    add column if not exists perbras_chaves text[] not null default '{}';
alter table public.trilha_progresso add column if not exists perbras_id text;
alter table public.trilha_progresso add column if not exists data_validade date;

notify pgrst, 'reload schema';
