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
    actor := nullif(current_setting('app.current_user_id', true), '')::uuid;
    IF actor IS NULL THEN
      actor := nullif(coalesce(row_data->>'created_by', row_data->>'informado_por', row_data->>'fechado_por'), '')::uuid;
    END IF;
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
    IF activity.table_name='lancamentos'
       AND nullif(snapshot->>'importacao_id','') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM importacoes WHERE id=(snapshot->>'importacao_id')::uuid) THEN
      snapshot := jsonb_set(snapshot,'{importacao_id}','null'::jsonb);
    END IF;
    EXECUTE format('INSERT INTO public.%I SELECT (jsonb_populate_record(null::public.%I,$1)).*', activity.table_name, activity.table_name)
      USING snapshot;
  ELSE
    snapshot := activity.old_data;
    IF activity.table_name='lancamentos'
       AND nullif(snapshot->>'importacao_id','') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM importacoes WHERE id=(snapshot->>'importacao_id')::uuid) THEN
      snapshot := jsonb_set(snapshot,'{importacao_id}','null'::jsonb);
    END IF;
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

UPDATE public.projeto_atividades
SET actor_id = nullif(coalesce(new_data->>'created_by',old_data->>'created_by',
                               new_data->>'informado_por',old_data->>'informado_por',
                               new_data->>'fechado_por',old_data->>'fechado_por'),'')::uuid
WHERE actor_id IS NULL
  AND coalesce(new_data->>'created_by',old_data->>'created_by',
               new_data->>'informado_por',old_data->>'informado_por',
               new_data->>'fechado_por',old_data->>'fechado_por') IS NOT NULL;
