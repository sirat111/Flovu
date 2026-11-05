-- Zeit umstellen ist ein Merkmal am Kopf, keine Fassung und kein Beleg (FA-05, Muster 0016): fluvo_app darf diese
-- beiden Spalten setzen. `business_date` und `is_preorder` bleiben fest; `rescheduleOrder` bleibt im Geschaeftstag.
GRANT UPDATE ("confirmed_minutes", "requested_time") ON "orders" TO "fluvo_app";
