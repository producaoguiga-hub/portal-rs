-- ============================================================
-- "Quem sou eu" — perfil do gestor no Mais Gestor
-- Rode no SQL Editor do Supabase DEPOIS de pessoas_rh_schema.sql.
-- Pode rodar de novo sem problema.
--
-- Duas partes:
--   1) O que vem do RH (pessoas_rh, que o gestor só LÊ — e só a própria linha):
--      matrícula, tipo (Técnico / Administrativo / Administrativo Corporativo),
--      data de nascimento (o portal calcula a geração), unidade e UF.
--      Preenchido pela planilha consolidada (pessoas_rh_import_consolidado.sql).
--   2) O que o gestor preenche (quem_sou_eu): formação, formação
--      complementar e idiomas. Ele edita só a dele; o RH vê de todos.
-- ============================================================

-- 1) Dados do RH ------------------------------------------------------
alter table public.pessoas_rh add column if not exists matricula text;
alter table public.pessoas_rh add column if not exists tipo_gestor text;      -- Técnico | Administrativo | Administrativo Corporativo
alter table public.pessoas_rh add column if not exists nascimento date;
alter table public.pessoas_rh add column if not exists estabelecimento text;  -- unidade / contrato
alter table public.pessoas_rh add column if not exists uf text;

-- 2) Preenchido pelo gestor -------------------------------------------
create table if not exists public.quem_sou_eu (
  pessoa_id uuid primary key references public.pessoas(id) on delete cascade,
  formacao jsonb not null default '[]',       -- [{curso, instituicao, ano}]
  complementar jsonb not null default '[]',   -- [{tipo, nome, instituicao, ano}]  (pós, MBA, curso, certificação)
  idiomas jsonb not null default '[]',        -- [{idioma, nivel}]
  atualizado_em timestamptz not null default now()
);

alter table public.quem_sou_eu enable row level security;

drop policy if exists qse_admin on public.quem_sou_eu;
create policy qse_admin on public.quem_sou_eu for all to authenticated
  using (is_admin()) with check (is_admin());

drop policy if exists qse_proprio_le on public.quem_sou_eu;
create policy qse_proprio_le on public.quem_sou_eu for select to authenticated
  using (pessoa_id = my_pessoa_id());
drop policy if exists qse_proprio_cria on public.quem_sou_eu;
create policy qse_proprio_cria on public.quem_sou_eu for insert to authenticated
  with check (pessoa_id = my_pessoa_id());
drop policy if exists qse_proprio_edita on public.quem_sou_eu;
create policy qse_proprio_edita on public.quem_sou_eu for update to authenticated
  using (pessoa_id = my_pessoa_id()) with check (pessoa_id = my_pessoa_id());

notify pgrst, 'reload schema';
