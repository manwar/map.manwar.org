# Map::Tube Explorer

Interactive metro routing on top of the [Map::Tube](https://metacpan.org/pod/Map::Tube) CPAN maps.

A small PAGI::FastAPI service exposes the installed `Map::Tube::*` modules as JSON. A static
front end draws the network as an SVG schematic and finds routes. **The page contains no map
data**: the list of maps, lines, stations, sample routes and the routes themselves are all
fetched from the API.

## Layout

```
.
├── README.md
├── server/
│   ├── map-server.pl          # PAGI::FastAPI service (the API)
│   └── conf/
│       └── explorer.json      # map catalogue, sample routes, CORS origins
└── public/                    # static site: serve this folder
    ├── index.html             # markup only
    ├── favicon.svg
    ├── css/
    │   └── app.css            # styles Tailwind doesn't cover (SVG, animation, sidebar)
    └── js/                    # ES modules, entry point is app.js
        ├── app.js             # event wiring + boot (data-action dispatch)
        ├── config.js          # settings only: API location, timeouts, thresholds
        ├── state.js           # shared application state
        ├── api.js             # API client (maps, lines, map, route)
        ├── network.js         # loading/switching maps, dropdown, API settings
        ├── parser.js          # GET /map JSON -> network graph (+ /lines overlay)
        ├── layout.js          # force-directed + octilinear layout
        ├── routing.js         # API route payload -> itinerary legs
        ├── planner.js         # origin/destination selection, route requests
        ├── map-view.js        # SVG drawing, popover, pan & zoom
        ├── sidebar.js         # tabs, legend, lines explorer, itinerary
        ├── code-panel.js      # Perl / CLI / graph summary tab
        ├── status.js          # connection indicators
        └── utils.js           # DOM and formatting helpers
```

## Running locally

```bash
# 1. API on port 5000 (needs PAGI::FastAPI and the Map::Tube::* maps you list in explorer.json)
pagi-server --port 5000 server/map-server.pl

# 2. Static site on port 8081
cd public && python3 -m http.server 8081

# 3. Browse to http://localhost:8081
```

Use `localhost` rather than `0.0.0.0` in the browser; recent Chrome versions refuse
requests to `0.0.0.0`. Maps whose module isn't installed are skipped at start-up (a warning
is printed), so the dropdown only offers what the server can really serve.

## API

| Endpoint | Returns |
|---|---|
| `GET /health` | service status and map ids |
| `GET /api/map-tube/maps` | `{ default, maps: [{ id, name, module, flag, samples }] }`: fills the dropdown |
| `GET /api/map-tube/lines?map=ID` | `{ map, lines: [{ id, name, color, stations: [{ id, name }] }] }` |
| `GET /api/map-tube/map?map=ID` | full graph: lines, stations, `link` / `other_link` |
| `GET /api/map-tube/route?map=ID&from=A&to=B` | shortest route from `get_shortest_route()` |

`map` defaults to `default_map` from the config. Errors are JSON (`{ "error": "..." }`) with
status 400 (unknown map or missing parameter) or 422 (Map::Tube raised an error).

## Configuration

**Server**: `server/conf/explorer.json` (override the path with `MAP_TUBE_EXPLORER_CONF`):

- `maps`: `id`, display `name`, `module`, `flag`, and `samples` (origin/destination pairs
  offered as "Try:" chips). **To add a map, install its CPAN module and add an entry here.**
- `default_map`: map selected on first load.
- `cors_origins`: origins allowed to call the API (add your production site and any dev ports).

**Front end**: no editing needed. The API base is chosen in this order:

1. `?api=https://host/api/map-tube` in the page URL
2. the value saved from the *API settings* dialog (kept in this browser)
3. auto-detected: `http://localhost:5000/api/map-tube` on a local host, otherwise
   `https://manwar.org/api/map-tube` (edit `PRODUCTION_API_BASE` in `public/js/config.js`)

`?map=Delhi` in the page URL opens a specific map.

## Behaviour notes

- If the API is unreachable or a map fails to load, the page says so (with Retry and API
  settings buttons). It never falls back to built-in data.
- Routes are always computed by Map::Tube on the server (`get_shortest_route()`). The browser
  only turns the response into an itinerary and highlights it on the map.
- Station positions are computed in the browser (Map::Tube maps carry no coordinates), so
  layouts differ slightly between loads on large maps.

## Deploying

Serve `public/` from any static host (for example `map.manwar.org`), run the API behind your
reverse proxy at `/api/map-tube`, and make sure the site's origin is listed in `cors_origins`.
