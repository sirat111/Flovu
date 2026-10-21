-- Quittieren ist ein Merkmal am Kopf, kein Zustand (ADR 0010): fluvo_app darf diese eine Spalte setzen.
GRANT UPDATE ("acknowledged") ON "orders" TO "fluvo_app";
