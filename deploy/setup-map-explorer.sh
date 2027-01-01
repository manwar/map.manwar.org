#!/usr/bin/env bash
# Install the Map::Tube Explorer API next to an existing site, with its own
# HTTPS port. Run on the droplet:  sudo bash setup-map-explorer.sh
# It does not edit or restart manwar.service or mapserver.service.
set -euo pipefail

APP=/opt/map-tube-explorer
PORT=${PORT:-8443}          # public HTTPS port for the API
DOMAIN=manwar.org
LE=/etc/letsencrypt/live/$DOMAIN
REPO=https://github.com/manwar/map.manwar.org

[ "$(id -u)" -eq 0 ] || { echo "Run with sudo"; exit 1; }
perl -e 'exit($] >= 5.038 ? 0 : 1)' || { echo "Need Perl 5.38+, found $(perl -e 'print $^V')"; exit 1; }
[ -r "$LE/privkey.pem" ] || { echo "No certificate in $LE"; exit 1; }
if ! systemctl is-active --quiet map-tube-explorer && ss -ltn | grep -q ":$PORT "; then
    echo "Port $PORT is busy: re-run as  sudo PORT=5002 bash $0"; exit 1
fi

apt-get update
apt-get install -y git curl cpanminus build-essential libssl-dev zlib1g-dev

id mapexplorer >/dev/null 2>&1 || useradd --system --home "$APP" --shell /usr/sbin/nologin mapexplorer
if [ -d "$APP/.git" ]; then git -C "$APP" pull --ff-only; else git clone "$REPO" "$APP"; fi

# Private module tree: nothing is installed or upgraded system-wide.
umask 022
cpanm --notest -L "$APP/local" --installdeps "$APP"
cpanm --notest -L "$APP/local" PAGI::Server IO::Async::SSL IO::Socket::SSL

cp "$APP/deploy/map-tube-explorer.service" /etc/systemd/system/
mkdir -p /etc/systemd/system/map-tube-explorer.service.d
cat > /etc/systemd/system/map-tube-explorer.service.d/local.conf <<UNIT
[Service]
Environment=PERL5LIB=$APP/local/lib/perl5
# The key is root-only, so copy it (as root, "+") for the service user at each start.
# LoadCredential= is no good here: it grants access by ACL, which Perl's -r ignores.
RuntimeDirectory=map-tube-explorer
RuntimeDirectoryMode=0700
ExecStartPre=+/usr/bin/install -o mapexplorer -g mapexplorer -m 0400 $LE/fullchain.pem $LE/privkey.pem /run/map-tube-explorer/
ExecStart=
ExecStart=$APP/local/bin/pagi-server -E production --host 0.0.0.0 --port $PORT --ssl-cert /run/map-tube-explorer/fullchain.pem --ssl-key /run/map-tube-explorer/privkey.pem server/map-server.pl
UNIT
systemctl daemon-reload
systemctl enable map-tube-explorer
systemctl restart map-tube-explorer

# Restart after each certificate renewal so the new certificate is loaded.
mkdir -p /etc/letsencrypt/renewal-hooks/deploy
printf '#!/bin/sh\nsystemctl try-restart map-tube-explorer\n' \
    > /etc/letsencrypt/renewal-hooks/deploy/map-tube-explorer.sh
chmod 755 /etc/letsencrypt/renewal-hooks/deploy/map-tube-explorer.sh

# Open the port if ufw is in use.
if command -v ufw >/dev/null && ufw status | grep -q '^Status: active'; then
    ufw allow "$PORT/tcp"
fi

check() { curl -fs --resolve "$DOMAIN:$PORT:127.0.0.1" "https://$DOMAIN:$PORT/health"; }
for _ in $(seq 30); do
    check >/dev/null && break
    sleep 1
done
check || { echo "API not answering: journalctl -u map-tube-explorer -n 50"; exit 1; }
echo
echo "API is up at https://$DOMAIN:$PORT/api/map-tube"
