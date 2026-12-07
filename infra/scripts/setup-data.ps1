# One-time data setup (Windows). Downloads the OSM extract, fonts, builds tiles and the road index.
# Usage:  powershell -ExecutionPolicy Bypass -File infra/scripts/setup-data.ps1 [-SkipTiles] [-SkipRoads]
param([switch]$SkipTiles, [switch]$SkipRoads)
$ErrorActionPreference = 'Stop'
$root = Resolve-Path "$PSScriptRoot/../.."
Set-Location $root
if (-not (Test-Path .env)) { Copy-Item .env.example .env; Write-Host "created .env from .env.example" }
Get-Content .env | Where-Object { $_ -match '^\s*[^#].*=' } | ForEach-Object {
  $k, $v = $_ -split '=', 2; [Environment]::SetEnvironmentVariable($k.Trim(), $v.Trim())
}
$url = $env:OSM_PBF_URL; $pbf = if ($env:OSM_PBF) { $env:OSM_PBF } else { 'region.osm.pbf' }

New-Item -ItemType Directory -Force data/osm, data/valhalla, data/tiles, data/fonts, data/roads | Out-Null

# 1. OSM extract (ODbL data (c) OpenStreetMap contributors, via Geofabrik)
if (-not (Test-Path "data/osm/$pbf")) {
  Write-Host "Downloading $url ..."
  Invoke-WebRequest -Uri $url -OutFile "data/osm/$pbf"
}
Copy-Item "data/osm/$pbf" "data/valhalla/$pbf" -Force   # Valhalla builds its graph from /custom_files

# 2. Fonts for map labels (Latin + Tamil + Devanagari, SIL OFL)
& "$PSScriptRoot/fetch-fonts.ps1"

# 3. Vector tiles with Planetiler (OpenMapTiles schema). Needs ~8 GB RAM for South India.
if (-not $SkipTiles) { docker compose --profile build run --rm tiles-build }

# 4. Road index for the traffic service (per-way tags + geometry for the Chennai bbox)
if (-not $SkipRoads) { & "$PSScriptRoot/build-roads.ps1" }

Write-Host "`nDone. Start everything:  docker compose up -d --build"
Write-Host "Valhalla builds its routing graph on first start (minutes to ~1 h for a state); watch: docker logs -f dhisai-valhalla"
Write-Host "Optional geocoder (hours on first import):  docker compose --profile geocoding up -d nominatim"
