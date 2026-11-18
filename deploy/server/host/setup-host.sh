#!/bin/bash
# Einmalige Host-Einrichtung eines Servers (docs/entwicklung.md, „Einmalig auf einem neuen Server“).
# Aufruf mit sudo aus einem Ordner, in dem daneben daemon.json, journald-fluvo.conf, disk-watch.sh,
# flovu-disk-watch.service und flovu-disk-watch.timer liegen:
#   sudo bash setup-host.sh <rechnername>
# Wiederholbar: ein zweiter Lauf schreibt dieselben Dateien noch einmal. Gibt keine Geheimnisse aus.
set -euo pipefail
cd "$(dirname "$0")"

new_name="${1:-}"
if [[ ! "$new_name" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]]; then
  echo "Aufruf: sudo bash setup-host.sh <rechnername>  (klein, Ziffern, Bindestrich)"
  exit 2
fi
# Erst alle Dateien prüfen, damit ein Lauf nicht nach der Hälfte der Schritte abbricht.
for file in daemon.json journald-fluvo.conf disk-watch.sh flovu-disk-watch.service flovu-disk-watch.timer; do
  [ -f "$file" ] || { echo "ABBRUCH: $file fehlt neben setup-host.sh."; exit 1; }
done

echo "--- 1 Auslagerung (swap)"
# Die Wegwerf-Probe der Sicherung hält entschlüsselte Daten im Speicher; eine Auslagerungsdatei könnte sie
# auf die Platte schreiben (ADR 0064).
if [ -n "$(swapon --show)" ]; then
  echo "ABBRUCH: swap ist aktiv. Erst ausschalten (swapoff -a, Eintrag in /etc/fstab entfernen)."
  exit 1
fi
echo "swap aus"

echo "--- 2 Docker"
# Eine unter Windows ausgecheckte Datei kann Zeilenenden mit \r tragen; die Dienste lesen sie dann falsch.
tr -d '\r' < daemon.json > /etc/docker/daemon.json
chmod 644 /etc/docker/daemon.json
systemctl restart docker
docker info --format 'Protokolle={{.LoggingDriver}} live-restore={{.LiveRestoreEnabled}}'

echo "--- 3 Protokolle (journald)"
install -d -m 755 /etc/systemd/journald.conf.d
tr -d '\r' < journald-fluvo.conf > /etc/systemd/journald.conf.d/flovu.conf
chmod 644 /etc/systemd/journald.conf.d/flovu.conf
systemctl restart systemd-journald
systemd-analyze cat-config systemd/journald.conf | grep -E '^(Storage|SystemMaxUse|MaxRetentionSec)=' || true

echo "--- 4 Rechnername"
old_name="$(hostname)"
if [ "$old_name" != "$new_name" ]; then
  hostnamectl set-hostname "$new_name"
  # Jeden Eintrag des alten Namens ersetzen, auch mehrere in einer Zeile.
  sed -i -E ":again; s/(^|[[:space:]])${old_name}([[:space:]]|\$)/\1${new_name}\2/; t again" /etc/hosts
fi
echo "vorher ${old_name}, jetzt $(hostname)"
grep -n -w "$new_name" /etc/hosts || echo "HINWEIS: kein Eintrag in /etc/hosts"

echo "--- 5 Neustart nach Sicherheits-Updates"
# Nachts außerhalb der Öffnungszeiten, in der Zeitzone des Servers.
printf '%s\n' \
  '// flovu: nach Sicherheits-Updates nachts neu starten, falls nötig' \
  'Unattended-Upgrade::Automatic-Reboot "true";' \
  'Unattended-Upgrade::Automatic-Reboot-WithUsers "true";' \
  'Unattended-Upgrade::Automatic-Reboot-Time "04:00";' \
  > /etc/apt/apt.conf.d/52flovu-reboot
apt-config dump | grep -E 'Automatic-Reboot' || true
systemctl is-active unattended-upgrades || true
timedatectl show -p Timezone -p NTPSynchronized

echo "--- 6 root ohne Schlüssel"
# root darf sich nicht mehr anmelden (sshd-flovu.conf); ohne hinterlegten Schlüssel auch dann nicht, wenn
# die Einstellung einmal verloren geht.
rm -f /root/.ssh/authorized_keys
echo "entfernt"

echo "--- 7 Plattenwarnung"
# Stündlich als Betriebs-Nutzer; die Melde-Adressen legt der Betreiber in /srv/flovu/secrets/disk-watch.env
# ab (docs/entwicklung.md). Fehlt die Datei noch, scheitert jeder Lauf mit fester Zeile im Journal.
id flovu >/dev/null 2>&1 || { echo "ABBRUCH: Betriebs-Nutzer flovu fehlt."; exit 1; }
tr -d '\r' < disk-watch.sh > /usr/local/bin/flovu-disk-watch
chown root:root /usr/local/bin/flovu-disk-watch
chmod 755 /usr/local/bin/flovu-disk-watch
tr -d '\r' < flovu-disk-watch.service > /etc/systemd/system/flovu-disk-watch.service
tr -d '\r' < flovu-disk-watch.timer > /etc/systemd/system/flovu-disk-watch.timer
chmod 644 /etc/systemd/system/flovu-disk-watch.service /etc/systemd/system/flovu-disk-watch.timer
systemctl daemon-reload
systemctl enable --now flovu-disk-watch.timer
systemctl list-timers flovu-disk-watch.timer --no-pager || true

echo "HOST-FERTIG"
