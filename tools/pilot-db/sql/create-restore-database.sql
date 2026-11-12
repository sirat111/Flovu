-- Neue, leere Datenbank für das Zurückspielen. Eigener Aufruf: Nur wenn dieser Schritt gelingt, hat
-- der Lauf die Datenbank selbst angelegt und darf sie am Ende verwerfen. Scheitert, wenn es den Namen
-- schon gibt. Aus template0 statt template_postgis: die Sicherung legt PostGIS selbst an
-- (`CREATE EXTENSION IF NOT EXISTS postgis`); die Zusatz-Extensions des PostGIS-Templates kämen sonst mit.
CREATE DATABASE :"target" OWNER :"migrator_user" TEMPLATE template0;
