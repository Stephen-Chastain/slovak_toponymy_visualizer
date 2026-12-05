# Vendored libraries

Self-hosted so the map runs no code from outside this site, which the page's
Content Security Policy (`script-src 'self'`) relies on.

| File | Package | License |
|---|---|---|
| maplibre-gl.mjs, maplibre-gl-worker.mjs, maplibre-gl.css | maplibre-gl 6.16.0 | BSD-3-Clause (maplibre-gl.LICENSE.txt) |
| pmtiles.js | pmtiles 4.5.0 | BSD-3-Clause |

Copied on 2026-12-05 from the npm package tarballs. Each tarball's sha512 matched the
`dist.integrity` value the npm registry publishes, and the files were byte-identical to
the copies unpkg served.

To upgrade: download the new tarball (`npm pack maplibre-gl@<version>`), check it,
copy the same files from `package/dist/`, and update the version here and in app.js's comment.

SHA-384 of the copies in this folder:

```
maplibre-gl.mjs  sha384-uLwQnFL74rrONqIWx/ubL4wcAtA2h08tbMDZd9U4KbQ7GhaA7S1XKepHU89UkU7C
maplibre-gl-worker.mjs  sha384-FgyfFzov+/WGwlmjlowNT14eHNk/fCYPBsD/J2FkqC+Pef7/36bn0gdsHaB/Oso/
maplibre-gl.css  sha384-S+OnE5M4U3Qc2nR0RgljGrVs06xqfRg8L7uFk/pOF5+sRuSDG4oKkqKZmFrx7w09
pmtiles.js  sha384-pbKNZbDshUsLnZMIVsn/t+j3xEY9PGfuX5Z22l5rcy/obXz3EwaMx1F5d9sRsJMn
```
