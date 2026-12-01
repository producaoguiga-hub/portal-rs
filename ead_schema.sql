-- ============================================================
-- Cursos EAD dentro do Mais Gestor
-- Rode no SQL Editor do Supabase. Pode rodar de novo sem problema.
--
-- Como funciona:
--   - O RH cadastra o curso (ligado a uma etapa da Trilha), com módulos em
--     ordem (PDF, vídeo ou texto) e, se quiser, uma prova de múltipla escolha.
--   - O gestor faz o curso no portal: marca cada módulo como visto e faz a
--     prova. Nota mínima padrão 6 (de 0 a 10); pode refazer quantas vezes quiser.
--   - Conclui quando viu todos os módulos E (o curso não tem prova OU passou
--     na prova). Aí o banco registra a conclusão, gera o código do
--     certificado e marca a etapa da Trilha como concluída — tudo pelo
--     servidor, o gestor não consegue "se dar" um certificado.
--   - O gabarito fica numa tabela que só o RH lê.
-- ============================================================

-- 1) Tabelas ----------------------------------------------------------
create table if not exists public.ead_cursos (
  id uuid primary key default gen_random_uuid(),
  titulo text not null,
  descricao text,
  etapa_id uuid references public.trilha_etapas(id) on delete set null,
  carga_horaria int,
  nota_minima numeric(4,1) not null default 6,
  publicado boolean not null default false,
  ordem int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.ead_modulos (
  id uuid primary key default gen_random_uuid(),
  curso_id uuid not null references public.ead_cursos(id) on delete cascade,
  ordem int not null default 0,
  titulo text not null,
  tipo text not null check (tipo in ('pdf', 'video', 'texto')),
  arquivo_path text,
  texto text,
  created_at timestamptz not null default now()
);
create index if not exists ead_modulos_curso_idx on public.ead_modulos (curso_id, ordem);

create table if not exists public.ead_questoes (
  id uuid primary key default gen_random_uuid(),
  curso_id uuid not null references public.ead_cursos(id) on delete cascade,
  ordem int not null default 0,
  enunciado text not null,
  alternativas jsonb not null,          -- ["texto A", "texto B", ...]
  created_at timestamptz not null default now()
);
create index if not exists ead_questoes_curso_idx on public.ead_questoes (curso_id, ordem);

-- Gabarito separado: só o RH lê.
create table if not exists public.ead_gabarito (
  questao_id uuid primary key references public.ead_questoes(id) on delete cascade,
  correta int not null                  -- posição da alternativa certa (0 = primeira)
);

create table if not exists public.ead_modulos_vistos (
  pessoa_id uuid not null references public.pessoas(id) on delete cascade,
  modulo_id uuid not null references public.ead_modulos(id) on delete cascade,
  visto_em timestamptz not null default now(),
  primary key (pessoa_id, modulo_id)
);

create table if not exists public.ead_tentativas (
  id uuid primary key default gen_random_uuid(),
  curso_id uuid not null references public.ead_cursos(id) on delete cascade,
  pessoa_id uuid not null references public.pessoas(id) on delete cascade,
  nota numeric(4,1) not null,
  acertos int not null,
  total int not null,
  aprovado boolean not null,
  created_at timestamptz not null default now()
);

create table if not exists public.ead_conclusoes (
  id uuid primary key default gen_random_uuid(),
  curso_id uuid not null references public.ead_cursos(id) on delete cascade,
  pessoa_id uuid not null references public.pessoas(id) on delete cascade,
  nota numeric(4,1),
  concluido_em timestamptz not null default now(),
  codigo text not null unique default upper(substr(md5(gen_random_uuid()::text), 1, 10)),
  unique (curso_id, pessoa_id)
);

-- 2) Segurança (RLS) --------------------------------------------------
alter table public.ead_cursos enable row level security;
alter table public.ead_modulos enable row level security;
alter table public.ead_questoes enable row level security;
alter table public.ead_gabarito enable row level security;
alter table public.ead_modulos_vistos enable row level security;
alter table public.ead_tentativas enable row level security;
alter table public.ead_conclusoes enable row level security;

drop policy if exists ead_cursos_le on public.ead_cursos;
create policy ead_cursos_le on public.ead_cursos for select to authenticated using (publicado or is_admin());
drop policy if exists ead_cursos_admin on public.ead_cursos;
create policy ead_cursos_admin on public.ead_cursos for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists ead_modulos_le on public.ead_modulos;
create policy ead_modulos_le on public.ead_modulos for select to authenticated
  using (is_admin() or exists (select 1 from public.ead_cursos c where c.id = curso_id and c.publicado));
drop policy if exists ead_modulos_admin on public.ead_modulos;
create policy ead_modulos_admin on public.ead_modulos for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists ead_questoes_le on public.ead_questoes;
create policy ead_questoes_le on public.ead_questoes for select to authenticated
  using (is_admin() or exists (select 1 from public.ead_cursos c where c.id = curso_id and c.publicado));
drop policy if exists ead_questoes_admin on public.ead_questoes;
create policy ead_questoes_admin on public.ead_questoes for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists ead_gabarito_admin on public.ead_gabarito;
create policy ead_gabarito_admin on public.ead_gabarito for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists ead_vistos_admin on public.ead_modulos_vistos;
create policy ead_vistos_admin on public.ead_modulos_vistos for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists ead_vistos_gestor on public.ead_modulos_vistos;
create policy ead_vistos_gestor on public.ead_modulos_vistos for all to authenticated
  using (pessoa_id = my_pessoa_id()) with check (pessoa_id = my_pessoa_id());

drop policy if exists ead_tentativas_admin on public.ead_tentativas;
create policy ead_tentativas_admin on public.ead_tentativas for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists ead_tentativas_gestor on public.ead_tentativas;
create policy ead_tentativas_gestor on public.ead_tentativas for select to authenticated using (pessoa_id = my_pessoa_id());

drop policy if exists ead_conclusoes_admin on public.ead_conclusoes;
create policy ead_conclusoes_admin on public.ead_conclusoes for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists ead_conclusoes_gestor on public.ead_conclusoes;
create policy ead_conclusoes_gestor on public.ead_conclusoes for select to authenticated using (pessoa_id = my_pessoa_id());

-- 3) Conclusão e prova (pelo servidor) ---------------------------------
create or replace function public.ead_concluir(p_curso uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  pid uuid := my_pessoa_id();
  c public.ead_cursos;
  faltam int; tem_prova boolean; melhor numeric; r public.ead_conclusoes;
begin
  if pid is null then raise exception 'Seu login ainda não está ligado a um cadastro de gestor. Fale com o RH.'; end if;
  select * into c from public.ead_cursos where id = p_curso and publicado;
  if c.id is null then raise exception 'Curso não encontrado.'; end if;

  select * into r from public.ead_conclusoes where curso_id = p_curso and pessoa_id = pid;
  if r.id is not null then return jsonb_build_object('ok', true, 'codigo', r.codigo, 'nota', r.nota, 'concluido_em', r.concluido_em); end if;

  select count(*) into faltam from public.ead_modulos m
   where m.curso_id = p_curso
     and not exists (select 1 from public.ead_modulos_vistos v where v.modulo_id = m.id and v.pessoa_id = pid);
  if faltam > 0 then return jsonb_build_object('ok', false, 'falta', 'modulos', 'faltam', faltam); end if;

  tem_prova := exists (select 1 from public.ead_questoes where curso_id = p_curso);
  select max(nota) into melhor from public.ead_tentativas where curso_id = p_curso and pessoa_id = pid and aprovado;
  if tem_prova and melhor is null then return jsonb_build_object('ok', false, 'falta', 'prova'); end if;

  insert into public.ead_conclusoes (curso_id, pessoa_id, nota) values (p_curso, pid, melhor)
  on conflict (curso_id, pessoa_id) do nothing;
  select * into r from public.ead_conclusoes where curso_id = p_curso and pessoa_id = pid;

  if c.etapa_id is not null then
    insert into public.trilha_progresso (pessoa_id, etapa_id, concluido_em, comentario)
    values (pid, c.etapa_id, current_date, 'Concluído no EAD do Mais Gestor · certificado ' || r.codigo)
    on conflict (pessoa_id, etapa_id) do nothing;
  end if;
  return jsonb_build_object('ok', true, 'codigo', r.codigo, 'nota', r.nota, 'concluido_em', r.concluido_em);
end;
$$;

-- p_respostas: {"<id da questão>": <posição escolhida>, ...}
create or replace function public.ead_corrigir_prova(p_curso uuid, p_respostas jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  pid uuid := my_pessoa_id();
  c public.ead_cursos;
  v_total int; v_acertos int; v_nota numeric; v_aprov boolean; concl jsonb;
begin
  if pid is null then raise exception 'Seu login ainda não está ligado a um cadastro de gestor. Fale com o RH.'; end if;
  select * into c from public.ead_cursos where id = p_curso and publicado;
  if c.id is null then raise exception 'Curso não encontrado.'; end if;

  select count(*),
         count(*) filter (where (p_respostas ->> q.id::text) is not null
                            and (p_respostas ->> q.id::text) ~ '^\d+$'
                            and (p_respostas ->> q.id::text)::int = g.correta)
    into v_total, v_acertos
    from public.ead_questoes q join public.ead_gabarito g on g.questao_id = q.id
   where q.curso_id = p_curso;
  if v_total = 0 then raise exception 'Esse curso não tem prova.'; end if;

  v_nota := round(v_acertos * 10.0 / v_total, 1);
  v_aprov := v_nota >= c.nota_minima;
  insert into public.ead_tentativas (curso_id, pessoa_id, nota, acertos, total, aprovado)
  values (p_curso, pid, v_nota, v_acertos, v_total, v_aprov);

  if v_aprov then concl := public.ead_concluir(p_curso); end if;
  return jsonb_build_object('nota', v_nota, 'acertos', v_acertos, 'total', v_total, 'aprovado', v_aprov,
                            'nota_minima', c.nota_minima, 'conclusao', concl);
end;
$$;

revoke all on function public.ead_concluir(uuid) from public;
revoke all on function public.ead_corrigir_prova(uuid, jsonb) from public;
grant execute on function public.ead_concluir(uuid) to authenticated;
grant execute on function public.ead_corrigir_prova(uuid, jsonb) to authenticated;

-- 4) Arquivos (PDF e vídeo): bucket privado "ead" ----------------------
-- Sem limite próprio de tamanho: vale o limite do projeto (no plano gratuito
-- do Supabase, 50 MB por arquivo; no Pro dá pra aumentar em Storage > Settings).
insert into storage.buckets (id, name, public)
values ('ead', 'ead', false)
on conflict (id) do update set public = false;

drop policy if exists ead_arquivos_le on storage.objects;
create policy ead_arquivos_le on storage.objects for select to authenticated using (bucket_id = 'ead');
drop policy if exists ead_arquivos_admin_sobe on storage.objects;
create policy ead_arquivos_admin_sobe on storage.objects for insert to authenticated with check (bucket_id = 'ead' and is_admin());
drop policy if exists ead_arquivos_admin_troca on storage.objects;
create policy ead_arquivos_admin_troca on storage.objects for update to authenticated using (bucket_id = 'ead' and is_admin());
drop policy if exists ead_arquivos_admin_apaga on storage.objects;
create policy ead_arquivos_admin_apaga on storage.objects for delete to authenticated using (bucket_id = 'ead' and is_admin());

notify pgrst, 'reload schema';
