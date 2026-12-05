#!/usr/bin/env bash
# Runs the data pipeline in stages, for the districts listed in scripts/districts.csv.
# Run from anywhere:  ./build_site.sh <stage> [district codes...]
#
# Order of operations (✋ = done by hand between stages):
#   ✋ 1. Download each new district from https://overpass-turbo.eu/ with the query in
#         scripts/external_queries/osm_query_template_and_log.txt, export as GeoJSON into
#         data/raw/, log the area code there, and add a row to scripts/districts.csv.
#      2. ./build_site.sh load       01 schema, 02 for each district, 03 dissolve, 04 QID list,
#                                    then buildsparql.sh writes data/out/qids_query_wikidata.sparql
#      3. ./build_site.sh wikidata   sends that query to query.wikidata.org, saves the answer as
#                                    data/raw/wikidata_etymology.csv (copy in data/out/), runs 05.
#                                    If the service is down: paste the query at query.wikidata.org,
#                                    download the CSV to data/raw/wikidata_etymology.csv, then run
#                                    ./build_site.sh wikidata --no-fetch
#      4. ./build_site.sh seed       06 writes data/out/seed_*.csv and prints feature_id collisions
#   ✋ 5. Add the new seed rows to the Google Sheet and curate them (QIDs, categories, blurbs).
#      6. ./build_site.sh map        07 pulls the Sheet, 08 prints problems, 09 exports,
#                                    tippecanoe builds docs/data/bratislava.pmtiles
#   ✋ 7. Preview with a server that supports byte ranges (e.g. `npx http-server docs`;
#         python's http.server does not, so the streets won't load), then commit and push docs/.
#
# `load` takes district codes to reload only those, e.g.  ./build_site.sh load ruzinov petrzalka
# With no stage given, `map` runs (rebuilding the site from the Sheet, as before).
set -euo pipefail
cd "$(dirname "$0")"

DB=warehouse.duckdb
DISTRICTS=scripts/districts.csv
SQL=scripts/sql

run_sql() { echo "-- $1"; duckdb -bail "$DB" < "$1"; }

# Prints "code|file" for each district asked for (all of districts.csv if none named)
districts() {
  local wanted=("$@")
  tail -n +2 "$DISTRICTS" | while IFS=, read -r code file _area _label; do
    [ -z "$code" ] && continue
    if [ ${#wanted[@]} -eq 0 ] || [[ " ${wanted[*]} " == *" $code "* ]]; then echo "$code|$file"; fi
  done
}

stage_load() {
  local list; list=$(districts "$@")
  [ -n "$list" ] || { echo "No matching districts in $DISTRICTS: $*" >&2; exit 1; }
  for code in "$@"; do
    grep -q "^$code," "$DISTRICTS" || { echo "Unknown district code: $code (not in $DISTRICTS)" >&2; exit 1; }
  done

  run_sql "$SQL/01_raw_schema.sql"
  while IFS='|' read -r code file; do
    [ -f "$file" ] || { echo "Missing $file for $code" >&2; exit 1; }
    echo "-- 02_load_district.sql for $code ($file)"
    # 02's own SET VARIABLE lines are swapped for this district's values; the file is not changed
    sed -e "s|^SET VARIABLE district_code *=.*|SET VARIABLE district_code = '$code';|" \
        -e "s|^SET VARIABLE source_file *=.*|SET VARIABLE source_file   = '$file';|" \
        "$SQL/02_load_district.sql" | duckdb -bail "$DB"
  done <<< "$list"
  run_sql "$SQL/03_dissolve_and_create_etymology_table.sql"
  run_sql "$SQL/04_qid_string_export.sql"
  bash scripts/buildsparql.sh
  duckdb "$DB" -c "SELECT district, count(*) AS segments FROM raw.osm_street_segment GROUP BY 1 ORDER BY 1"
  echo "Next: ./build_site.sh wikidata"
}

stage_wikidata() {
  if [ "${1:-}" != "--no-fetch" ]; then
    local out=data/raw/wikidata_etymology.csv tmp; tmp=$(mktemp)
    for try in 1 2 3 4; do
      code=$(curl -s -o "$tmp" -w '%{http_code}' -H 'Accept: text/csv' \
                  -H 'User-Agent: slovak-toponymy-visualizer/1.0 (data pipeline)' \
                  --data-urlencode query@data/out/qids_query_wikidata.sparql \
                  https://query.wikidata.org/sparql) || code=000
      if [ "$code" = 200 ] && head -1 "$tmp" | grep -q '^item,'; then break; fi
      echo "query.wikidata.org answered $code (try $try of 4), waiting 70 s..." >&2
      [ "$try" = 4 ] && { echo "Giving up. Run the query by hand (see the top of this file)." >&2; rm -f "$tmp"; exit 1; }
      sleep 70
    done
    mv "$tmp" "$out"
    cp "$out" data/out/wikidata_etymology.csv
    echo "Saved $(($(wc -l < "$out") - 1)) Wikidata rows to $out"
  fi
  run_sql "$SQL/05_create_wikidata_etymology_table.sql"
  echo "Next: ./build_site.sh seed"
}

stage_seed() {
  run_sql "$SQL/06_seed_curated.sql"
  echo "Seeds are in data/out/seed_*.csv. Any rows printed above are feature_id collisions."
  echo "Next: curate the new rows in the Google Sheet, then ./build_site.sh map"
}

stage_map() {
  mkdir -p data/out docs/data
  run_sql "$SQL/07_read_drive_csv_tables.sql"
  echo "-- 08_validate_curated.sql (rows below are problems to fix in the Sheet; the build carries on)"
  duckdb "$DB" < "$SQL/08_validate_curated.sql"
  run_sql "$SQL/09_export.sql"
  tippecanoe \
    -o docs/data/bratislava.pmtiles --force --quiet \
    -l streets -Z11 -z16 \
    -y feature_id -y name -y feature_type -y category \
    --no-feature-limit --no-tile-size-limit \
    data/out/bratislava.geojsonl
  ls -lh docs/data/
}

stage=${1:-map}
[ $# -gt 0 ] && shift
case "$stage" in
  load)     stage_load "$@" ;;
  wikidata) stage_wikidata "$@" ;;
  seed)     stage_seed ;;
  map)      stage_map ;;
  *) echo "Usage: ./build_site.sh [load [district ...] | wikidata [--no-fetch] | seed | map]" >&2; exit 1 ;;
esac
