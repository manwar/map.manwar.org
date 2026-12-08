# Map::Tube Interactive Transit Explorer

[![CPAN](https://img.shields.io/badge/CPAN-Map%3A%3ATube-blue.svg)](https://metacpan.org/pod/Map::Tube)
[![Author](https://img.shields.io/badge/Author-MANWAR-0f172a.svg)](https://metacpan.org/author/MANWAR)
[![Live Demo](https://img.shields.io/badge/Live%20Explorer-map.manwar.org-10b981.svg)](https://map.manwar.org)

An interactive transit routing and schematic map explorer built for the **Map::Tube** CPAN ecosystem. It fetches live JSON and XML map definitions directly from GitHub repositories, synthesizes schematic layouts from pure graph topology, computes shortest paths with transfer awareness, and generates runnable Perl (`Map::Tube::*`) snippets.

## Features

- **Live GitHub Schema Ingestion:** Pulls `share/*-map.{json,xml}` files directly from `manwar/Map-Tube-*` repositories, including:
  - London Underground (`Map::Tube::London`)
  - Delhi Metro (`Map::Tube::Delhi`)
  - Kolkata Metro (`Map::Tube::Kolkatta`)
  - Barcelona Metro (`Map::Tube::Barcelona`)
  - Madrid Metro (`Map::Tube::Madrid`)
- **Custom Repository & Raw Schema Loader:** Load any `github.com/.../blob/...` URL or paste raw `Map::Tube` JSON or XML directly in the browser.
- **Automatic Schematic Cartography:** Computes node placement dynamically via radial initialization, spring relaxation, corridor straightening, and an **Organic Graph / Beck Octilinear** layout toggle.
- **Shortest-Path Route Finder:** Calculates routes with optional transfer minimization, animated map overlays, line highlighting, and step-by-step transfer guidance.
- **Live Perl / CPAN Code Generator:** Updates a runnable Perl script matching the active network, origin, and destination stations.

## Repository Structure

```text
.
├── index.html          # Self-contained web application & inline SVG favicon
├── favicon.svg         # Standalone SVG metro roundel icon
└── README.md           # Project documentation
```

## Local Preview

Because `index.html` fetches live map files over HTTPS from `raw.githubusercontent.com`, serve the folder over a local HTTP server rather than opening `file://` directly:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080` in your browser.

## Deployment (`https://map.manwar.org`)

The application is deployed as a static site on **GitHub Pages** (`master` branch, `/ (root)`) and mapped to **`https://map.manwar.org`** using **Cloudflare DNS** (`CNAME` record for `map` with **Full (strict)** SSL/TLS and **Always Use HTTPS** enabled), leaving the main `manwar.org` site on DigitalOcean untouched.

## Author & CPAN

Created and maintained by **Mohammad Sajid Anwar** (`MANWAR`). Explore the full family of `Map::Tube::*` distributions on [MetaCPAN](https://metacpan.org/author/MANWAR).