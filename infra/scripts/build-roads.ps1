# Builds data/roads/roads.geojsonl (every drivable way with its OSM tags + geometry) for the traffic service,
# using osmium-tool in Docker. The traffic service falls back to a tiny built-in sample when this file is absent.
$ErrorActionPreference = 'Stop'
$root = Resolve-Path "$PSScriptRoot/../.."
Set-Location $root
$pbf = if ($env:OSM_PBF) { $env:OSM_PBF } else { 'region.osm.pbf' }
$bbox = if ($env:TRAFFIC_BBOX) { $env:TRAFFIC_BBOX } else { '80.10,12.85,80.35,13.25' }
New-Item -ItemType Directory -Force data/roads | Out-Null
# 1) clip to the bbox  2) keep highway ways  3) export as line-delimited GeoJSON with ids like w123456
docker run --rm -v "${root}/data:/data" iboates/osmium:latest sh -c "osmium extract -b $bbox /data/osm/$pbf -o /data/roads/clip.osm.pbf --overwrite && osmium tags-filter /data/roads/clip.osm.pbf w/highway -o /data/roads/hw.osm.pbf --overwrite && osmium export /data/roads/hw.osm.pbf -f geojsonseq --geometry-types=linestring --add-unique-id=type_id -o /data/roads/roads.geojsonl --overwrite"
Remove-Item data/roads/clip.osm.pbf, data/roads/hw.osm.pbf -ErrorAction SilentlyContinue
Write-Host "wrote data/roads/roads.geojsonl"
