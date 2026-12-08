-- ============================================================
-- Recrutamento: histórico do candidato
--   - cada mudança de etapa fica registrada (de/para, data, quem mudou);
--   - quando o candidato "Não seguiu", o motivo vai junto (lista de motivos,
--     observação e se pode ser chamado de novo).
-- Rode no SQL Editor do Supabase. Pode rodar de novo sem problema.
-- ============================================================

alter table public.recrutamento
  add column if not exists historico jsonb not null default '[]'::jsonb;

-- O questionário público (sem login) não pode chegar com histórico pronto.
create or replace function public.recrutamento_limpa_historico() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.is_admin(), false) then new.historico := '[]'::jsonb; end if;
  return new;
end $$;

drop trigger if exists recrutamento_limpa_historico on public.recrutamento;
create trigger recrutamento_limpa_historico before insert on public.recrutamento
  for each row execute function public.recrutamento_limpa_historico();

notify pgrst, 'reload schema';
