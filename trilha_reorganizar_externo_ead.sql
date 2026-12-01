-- ============================================================
-- Trilha: reorganiza as categorias (dez/2026)
--   - "Diretriz de SMS" deixa de existir;
--   - nova categoria "Externo": cursos presenciais feitos fora (NR 20, Direção
--     Defensiva, CSBASI);
--   - nova categoria "Cursos EAD": todos os cursos da plataforma EAD da Perbras,
--     com o nome e a carga horária da lista do RH;
--   - "Rotação de trabalho Perbras.Info" vai para Operacional como
--     "RT CONHECENDO O PERBRAS INFO" (junta com a RT que já existia).
--
-- Ninguém perde conclusão: quando duas etapas viram uma só, quem tinha
-- concluído qualquer uma das duas fica com a etapa final concluída.
-- Os pontos acompanham a carga horária (10 pontos por hora, mínimo 10).
-- Rode no SQL Editor do Supabase. Pode rodar de novo sem problema.
-- ============================================================

begin;

-- Junta a etapa "p_de" na etapa "p_para": leva as conclusões e apaga a antiga.
create or replace function pg_temp.tr_juntar(p_de text, p_para text) returns void
language plpgsql as $$
declare a uuid; b uuid;
begin
  select id into a from public.trilha_etapas where upper(trim(nome)) = upper(trim(p_de));
  select id into b from public.trilha_etapas where upper(trim(nome)) = upper(trim(p_para));
  if a is null or b is null or a = b then return; end if;
  insert into public.trilha_progresso (pessoa_id, etapa_id, concluido_em, foto_url, comentario)
    select pessoa_id, b, concluido_em, foto_url, comentario
      from public.trilha_progresso where etapa_id = a
    on conflict (pessoa_id, etapa_id) do nothing;
  delete from public.trilha_etapas where id = a;
end $$;

-- Ajusta uma etapa: acha pelo nome final ou por um dos nomes antigos (na ordem
-- da lista), renomeia, muda categoria/carga/modalidade e junta as duplicadas.
-- Se não achar nenhuma, cria. Campo null = mantém o que já estava.
create or replace function pg_temp.tr_ajusta(p_antigos text[], p_nome text, p_cat text, p_carga int,
  p_inst text, p_mod text, p_instrutor text, p_ordem int) returns void
language plpgsql as $$
declare v uuid; x text;
begin
  select id into v from public.trilha_etapas where upper(trim(nome)) = upper(trim(p_nome));
  if v is null then
    select e.id into v
      from public.trilha_etapas e
      join unnest(p_antigos) with ordinality as n(nome, pos) on upper(trim(e.nome)) = upper(trim(n.nome))
     order by n.pos limit 1;
  end if;
  if v is null then
    insert into public.trilha_etapas (ordem, categoria, nome, requisito, instituicao, modalidade, instrutor, carga_horaria, pontos)
    values (coalesce(p_ordem, 999), p_cat, p_nome, 'Corporativo', p_inst, p_mod, p_instrutor, p_carga, greatest(10, coalesce(p_carga, 1) * 10));
  else
    update public.trilha_etapas
       set nome = p_nome,
           categoria = coalesce(p_cat, categoria),
           carga_horaria = coalesce(p_carga, carga_horaria),
           pontos = greatest(10, coalesce(p_carga, carga_horaria, 1) * 10),
           instituicao = coalesce(p_inst, instituicao),
           modalidade = coalesce(p_mod, modalidade),
           instrutor = coalesce(p_instrutor, instrutor),
           ordem = coalesce(p_ordem, ordem),
           ativo = true
     where id = v;
  end if;
  foreach x in array p_antigos loop perform pg_temp.tr_juntar(x, p_nome); end loop;
end $$;

-- ---------- Externo ----------
select pg_temp.tr_ajusta(array['NR 20 - SEGURANÇA E SAÚDE NO TRABALHO COM INFLAMÁVEIS E COMBUSTÍVEIS'],
  'NR 20 - SEGURANÇA E SAÚDE NO TRABALHO COM INFLAMÁVEIS E COMBUSTÍVEIS - PRESENCIAL (EXTERNO)', 'Externo', null, 'Externo', 'Presencial', 'Terceiros', 90);
select pg_temp.tr_ajusta(array['DIREÇÃO DEFENSIVA'],
  'DIREÇÃO DEFENSIVA - PRESENCIAL (EXTERNO)', 'Externo', null, 'Externo', 'Presencial', 'Terceiros', 91);
select pg_temp.tr_ajusta(array[]::text[],
  'CSBASI - CURSO BÁSICO DE SEGURANÇA INDUSTRIAL (EXTERNO)', 'Externo', null, 'Externo', 'Presencial', 'Terceiros', 92);

-- ---------- Operacional ----------
select pg_temp.tr_ajusta(array['RT - CONHECENDO O PERBRAS INFO', 'ROTAÇÃO DE TRABALHO PERBRAS.INFO'],
  'RT CONHECENDO O PERBRAS INFO', 'Operacional', null, null, null, null, null);

-- ---------- Cursos EAD (plataforma EAD da Perbras) ----------
select pg_temp.tr_ajusta(array['BOAS PRÁTICAS EM UMA REUNIÃO'], 'BOAS PRÁTICAS EM UMA REUNIÃO', 'Cursos EAD', null, 'Interno', 'EAD', 'Perbras EAD', 100);
select pg_temp.tr_ajusta(array['PRIMEIROS SOCORROS'], 'PRIMEIROS SOCORROS', 'Cursos EAD', 8, 'Interno', 'EAD', 'Perbras EAD', 101);
select pg_temp.tr_ajusta(array[]::text[], 'CNV - COMUNICAÇÃO NÃO VIOLENTA', 'Cursos EAD', 2, 'Interno', 'EAD', 'Perbras EAD', 102);
select pg_temp.tr_ajusta(array['POLÍTICA DE ALCOOL E OUTRAS DROGAS'], 'POLÍTICA DE ÁLCOOL E OUTRAS DROGAS', 'Cursos EAD', 4, 'Interno', 'EAD', 'Perbras EAD', 103);
select pg_temp.tr_ajusta(array['PROGRAMA DE CONFORMIDADE PERBRAS'], 'PROGRAMA DE CONFORMIDADE', 'Cursos EAD', 1, 'Interno', 'EAD', 'Perbras EAD', 104);
select pg_temp.tr_ajusta(array[]::text[], 'DICAS PRÁTICAS DE GRAMÁTICA', 'Cursos EAD', null, 'Interno', 'EAD', 'Perbras EAD', 105);
select pg_temp.tr_ajusta(array['SISTEMA DE GESTÃO INTEGRADO - SGI'], 'INTEGRAÇÃO SGI PERBRAS', 'Cursos EAD', 8, 'Interno', 'EAD', 'Perbras EAD', 106);
select pg_temp.tr_ajusta(array['NR 20 - SEGURANÇA E SAÚDE NO TRABALHO COM INFLAMÁVEIS E COMBUSTÍVEIS - EAD'],
  'NR-20 - SEGURANÇA E SAÚDE NO TRABALHO COM INFLAMÁVEIS E COMBUSTÍVEIS', 'Cursos EAD', 4, 'Interno', 'EAD', 'Perbras EAD', 107);
select pg_temp.tr_ajusta(array['NR 17 - ERGONOMIA'], 'NR-17 - ERGONOMIA', 'Cursos EAD', 2, 'Interno', 'EAD', 'Perbras EAD', 108);
select pg_temp.tr_ajusta(array['NR-5 - CIPA'], 'NR-5 - TREINAMENTO PARA MEMBROS DA CIPA', 'Cursos EAD', 20, 'Interno', 'EAD', 'Perbras EAD', 109);
select pg_temp.tr_ajusta(array['DIREÇÃO DEFENSIVA - EAD'], 'DIREÇÃO DEFENSIVA EAD', 'Cursos EAD', 12, 'Interno', 'EAD', 'Perbras EAD', 110);
select pg_temp.tr_ajusta(array['REGRAS DE OURO PETROBRAS'], 'REGRAS DE OURO PETROBRAS', 'Cursos EAD', null, 'Interno', 'EAD', 'Perbras EAD', 111);

-- Sobrou alguma etapa em "Diretriz de SMS"? Vai para Externo (não deve sobrar).
update public.trilha_etapas set categoria = 'Externo' where categoria = 'Diretriz de SMS';

commit;

-- Conferência
select categoria, nome, modalidade, carga_horaria, pontos,
       (select count(*) from public.trilha_progresso p where p.etapa_id = e.id) as concluidos
  from public.trilha_etapas e
 where categoria in ('Externo', 'Cursos EAD') or nome ilike '%PERBRAS INFO%'
 order by ordem, nome;
