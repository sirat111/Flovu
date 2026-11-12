-- Als Laufzeitrolle ohne Restaurant-Kontext: das Lesen muss mit 42704 (undefined_object, fehlendes
-- app.tenant_id) scheitern. Liefert es ein Ergebnis, ist die Prüfung nicht bestanden (P0001).
do $$
begin
  perform count(*) from public.tenants;
  raise exception 'read without tenant context did not fail' using errcode = 'P0001';
exception
  when undefined_object then
    raise notice 'tenant_context_required';
end
$$;
