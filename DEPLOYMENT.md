# map.manwar.org: how it is deployed, and how to find a fault

Working setup as of 1 January 2027.

## 1. How the pieces fit

```
Browser
  |-- https://map.manwar.org            --> GitHub Pages (static front end)
  |-- https://manwar.org:8443/api/...   --> Cloudflare (proxied) --> droplet :8443
                                                                     pagi-server + Map::Tube
Browser
  |-- https://manwar.org                --> Cloudflare --> droplet :443 (manwar.service, Dancer2)
```

| What | Where |
|---|---|
| Repository | https://github.com/manwar/map.manwar.org (branch `master`) |
| Front end | GitHub Pages, built by `.github/workflows/pages.yml` |
| API code on droplet | `/opt/map-tube-explorer` (owned by `root`) |
| Perl modules for the API | `/opt/map-tube-explorer/local` (private, not system-wide) |
| API service | `map-tube-explorer.service`, runs as user `mapexplorer` |
| Certificate | `/etc/letsencrypt/live/manwar.org/` |

Not used: nginx, and the clone in `~/github/map.manwar.org` on the droplet.

## 2. Setup, step by step

### 2.1 DNS (Cloudflare)

| Type | Name | Target | Proxy status |
|---|---|---|---|
| CNAME | `map` | `manwar.github.io` | DNS only (grey cloud) |

The existing `manwar.org` record stays proxied (orange cloud). Cloudflare proxies port 8443.

### 2.2 Firewall (DigitalOcean)

Networking > Firewalls > `manwar.org` > Inbound rules. TCP 22, 80, 443 and **8443**,
each from All IPv4 and All IPv6.

### 2.3 API (droplet)

```bash
sudo bash setup-map-explorer.sh
```

The script:

1. Checks Perl is 5.38 or later and the certificate exists.
2. Installs `git curl cpanminus build-essential libssl-dev zlib1g-dev`.
3. Creates the `mapexplorer` user and clones or pulls `/opt/map-tube-explorer`.
4. Installs the Perl modules into `/opt/map-tube-explorer/local`.
5. Installs the systemd unit from `deploy/`, plus an override (below).
6. Adds a certificate renewal hook, opens the port in `ufw` if active, and checks `/health`.

Override file, `/etc/systemd/system/map-tube-explorer.service.d/local.conf`:

```ini
[Service]
Environment=PERL5LIB=/opt/map-tube-explorer/local/lib/perl5
RuntimeDirectory=map-tube-explorer
RuntimeDirectoryMode=0700
ExecStartPre=+/usr/bin/install -o mapexplorer -g mapexplorer -m 0400 /etc/letsencrypt/live/manwar.org/fullchain.pem /etc/letsencrypt/live/manwar.org/privkey.pem /run/map-tube-explorer/
ExecStart=
ExecStart=/opt/map-tube-explorer/local/bin/pagi-server -E production --host 0.0.0.0 --port 8443 --ssl-cert /run/map-tube-explorer/fullchain.pem --ssl-key /run/map-tube-explorer/privkey.pem server/map-server.pl
```

The key is readable only by root, so it is copied for the service user at each start.

Renewal hook, `/etc/letsencrypt/renewal-hooks/deploy/map-tube-explorer.sh`,
restarts the API so it loads the new certificate.

### 2.4 Front end (GitHub)

1. Commit `.github/workflows/pages.yml` to `master`. It builds with
   `MAP_TUBE_API_BASE=https://manwar.org:8443/api/map-tube`.
2. Settings > Pages > Source: **GitHub Actions**.
3. Settings > Pages > Custom domain: `map.manwar.org`.
4. Wait for the certificate, then tick **Enforce HTTPS**.

### 2.5 Old map server (retired)

`mapserver.service` (port 80) served the old demo on the manwar.org home page.
Before disabling it, the `get_maps()` call and the Map::Tube section of the
template were commented out.

```bash
sudo systemctl disable --now mapserver
```

## 3. Health check: run these in order

The first one that fails shows where the fault is.

| # | Command | Good result | If it fails, go to |
|---|---|---|---|
| 1 | `systemctl is-active map-tube-explorer` (droplet) | `active` | 4.1 |
| 2 | `curl --resolve manwar.org:8443:127.0.0.1 https://manwar.org:8443/health` (droplet) | JSON with `"status":"ok"` | 4.1 |
| 3 | `curl -i https://manwar.org:8443/health` | `200` | 4.2 |
| 4 | `dig +short map.manwar.org @1.1.1.1` | `manwar.github.io.` and `185.199.x.153` | 4.3 |
| 5 | `curl -I https://map.manwar.org/` | `200` | 4.3, 4.4 |
| 6 | Open `https://map.manwar.org/?map=London`, route Baker Street to Waterloo | Route shown | 4.5 |

## 4. Fixing faults

### 4.1 The service is not running or not answering

```bash
sudo systemctl status map-tube-explorer --no-pager
sudo journalctl -u map-tube-explorer -n 50 --no-pager
```

To see the error directly, run the server by hand (it stops after 30 seconds):

```bash
sudo systemctl stop map-tube-explorer
cd /opt/map-tube-explorer
sudo env PERL5LIB=$PWD/local/lib/perl5 timeout 30 local/bin/pagi-server -E production \
  --host 127.0.0.1 --port 8443 \
  --ssl-cert /etc/letsencrypt/live/manwar.org/fullchain.pem \
  --ssl-key /etc/letsencrypt/live/manwar.org/privkey.pem server/map-server.pl
sudo systemctl start map-tube-explorer
```

If it works by hand but not as a service, the fault is in the unit:
`sudo systemctl cat map-tube-explorer`.

### 4.2 Works on the droplet, not from outside

* **522** from Cloudflare: port 8443 is blocked. Check the DigitalOcean firewall, then
  `sudo ufw status`, `sudo ss -ltnp | grep 8443` and `sudo iptables -S INPUT`.
* **526**: certificate problem on the droplet. Run `sudo certbot certificates`.

### 4.3 DNS

`dig` showing `104.x` or `172.67.x` addresses means the `map` record is proxied.
Set it to **DNS only**.

### 4.4 Certificate warning on map.manwar.org

```bash
curl -vI https://map.manwar.org/ 2>&1 | grep -iE 'subject|issuer|HTTP/'
```

`CN=*.github.io` means GitHub has not installed the certificate. In Settings > Pages,
remove the custom domain, save, add it again, and wait.

### 4.5 Page loads but says the API is unreachable

* Check steps 1 to 3 in section 3.
* Browser console (F12). A CORS error means the page's address is missing from
  `cors_origins` in `server/conf/explorer.json`.
* Check the API address in the page source: `<meta name="map-tube-api" ...>`.
* Check Cloudflare security events for blocked or challenged requests.
* Some office or public networks block port 8443. Try another network.

## 5. Problems met during the first setup

| Symptom | Cause | Fix |
|---|---|---|
| `detected dubious ownership` | Old clone in `/opt` owned by `mapexplorer` | `sudo chown -R root:root /opt/map-tube-explorer` |
| `SSL certificate file not readable` | Perl's `-r` test ignores the access list used by systemd `LoadCredential=` | Copy the files with `ExecStartPre=+` |
| `522` | DigitalOcean firewall | Allow TCP 8443 |
| `CN=*.github.io` | GitHub certificate not yet installed | Wait, or re-add the custom domain |

## 6. Routine changes

**Front end:** push to `master`, then check the Actions tab.

**API:**

```bash
cd /opt/map-tube-explorer
sudo git pull --ff-only
sudo systemctl restart map-tube-explorer
```

**New map:** add it to `server/conf/explorer.json` and `cpanfile`, push, then re-run
`setup-map-explorer.sh`, which also installs the new module.

**Change of port:** update the service (`sudo PORT=nnnn bash setup-map-explorer.sh`),
`pages.yml` and the firewall. Cloudflare only proxies certain ports.

## 7. Still worth checking

* **Certificate renewal:** run `sudo certbot renew --dry-run`. The hook restarts only the
  API; `manwar.service` also needs a restart to load a renewed certificate.
* **After a reboot:** `systemctl is-enabled manwar map-tube-explorer memcached`
  should print `enabled` three times.
* **Plain HTTP:** nothing listens on port 80 now. Check that `curl -I http://manwar.org/`
  redirects; if it does not, turn on **Always Use HTTPS** in Cloudflare.
* Keep `setup-map-explorer.sh` in the repository, for example in `deploy/`.
