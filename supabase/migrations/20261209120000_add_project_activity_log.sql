CREATE TABLE IF NOT EXISTS public.projeto_atividades (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('insert','update','delete','restore')),
  table_name text NOT NULL,
  record_id uuid,
  old_data jsonb,
  new_data jsonb,
  restored_at timestamptz,
  restored_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  source_activity_id uuid REFERENCES public.projeto_atividades(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS projeto_atividades_empresa_created_idx
  ON public.projeto_atividades (empresa_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.log_project_activity()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  row_data jsonb := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  old_json jsonb := CASE WHEN TG_OP IN ('UPDATE','DELETE') THEN to_jsonb(OLD) END;
  new_json jsonb := CASE WHEN TG_OP IN ('INSERT','UPDATE') THEN to_jsonb(NEW) END;
  actor uuid;
BEGIN
  IF current_setting('app.audit_restoring', true) = 'true' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  BEGIN
    actor := nullif(coalesce(row_data->>'created_by', row_data->>'informado_por', row_data->>'fechado_por'), '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN actor := NULL;
  END;
  INSERT INTO public.projeto_atividades
    (empresa_id,actor_id,action,table_name,record_id,old_data,new_data)
  VALUES
    ((row_data->>'empresa_id')::uuid,actor,lower(TG_OP),TG_TABLE_NAME,
     nullif(row_data->>'id','')::uuid,old_json,new_json);
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'categorias','lancamentos','importacoes','planos_acao','metas','mapeamentos',
    'configuracoes','relatorios','fluxo_contas_bancarias','fluxo_saldos_bancarios',
    'fluxo_ajustes_lancamentos','fluxo_checklist_pagamentos','fluxo_titulos_nibo',
    'solicitacoes_pagamento'
  ] LOOP
    IF to_regclass('public.' || table_name) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS audit_project_activity ON public.%I', table_name);
      EXECUTE format(
        'CREATE TRIGGER audit_project_activity AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.log_project_activity()',
        table_name
      );
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_project_activity(
  activity_id uuid, restoring_user uuid, expected_empresa_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  activity projeto_atividades%ROWTYPE;
  snapshot jsonb;
  assignments text;
BEGIN
  SELECT * INTO activity FROM projeto_atividades
   WHERE id=activity_id AND empresa_id=expected_empresa_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Atividade não encontrada.'; END IF;
  IF activity.action='restore' OR activity.restored_at IS NOT NULL THEN
    RAISE EXCEPTION 'Esta ação já foi restaurada.';
  END IF;
  IF NOT public.can_access_empresa(restoring_user, expected_empresa_id) THEN
    RAISE EXCEPTION 'Acesso negado.';
  END IF;

  PERFORM set_config('app.audit_restoring','true',true);
  IF activity.action='insert' THEN
    EXECUTE format('DELETE FROM public.%I WHERE id=$1 AND empresa_id=$2', activity.table_name)
      USING activity.record_id, expected_empresa_id;
  ELSIF activity.action='delete' THEN
    snapshot := activity.old_data;
    EXECUTE format('INSERT INTO public.%I SELECT (jsonb_populate_record(null::public.%I,$1)).*', activity.table_name, activity.table_name)
      USING snapshot;
  ELSE
    snapshot := activity.old_data;
    SELECT string_agg(format('%I = restored.%I', column_name, column_name), ', ' ORDER BY ordinal_position)
      INTO assignments
      FROM information_schema.columns
     WHERE table_schema='public' AND table_name=activity.table_name AND column_name NOT IN ('id','empresa_id');
    EXECUTE format(
      'UPDATE public.%I current SET %s FROM (SELECT (jsonb_populate_record(null::public.%I,$1)).*) restored WHERE current.id=$2 AND current.empresa_id=$3',
      activity.table_name, assignments, activity.table_name
    ) USING snapshot, activity.record_id, expected_empresa_id;
  END IF;

  UPDATE projeto_atividades SET restored_at=now(),restored_by=restoring_user WHERE id=activity.id;
  INSERT INTO projeto_atividades
    (empresa_id,actor_id,action,table_name,record_id,old_data,new_data,source_activity_id)
  VALUES
    (expected_empresa_id,restoring_user,'restore',activity.table_name,activity.record_id,
     activity.new_data,activity.old_data,activity.id);
END;
$$;
