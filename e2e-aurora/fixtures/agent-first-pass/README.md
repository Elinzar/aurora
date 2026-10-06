# Aurora first-pass ingestion fixtures

All statements in this folder are generated and fictional. They contain **three full years: 2023-01-01 through 2025-12-31**, six transactions per month for each of ten fictional banks (2,160 valid rows total). No customer statement is used. Each institution has a different layout; both polished and primitive exports are included, including a six-page scanned PDF and six separate JPEG pages.

Run node e2e-aurora/generate-first-pass-fixtures.mjs to regenerate the files. The independent expected values are in ground-truth.json; the test agent never receives that file. Valid statement files are under valid/; empty, damaged, unrelated, ambiguous and partially readable cases are under invalid/.

The unrelated automobile image is a public-domain U.S. Fish and Wildlife Service photograph, [Car on street.jpg](https://commons.wikimedia.org/wiki/File:Car_on_street.jpg). Other unrelated photos are a CC0 dog photo and a public-domain historic building photo from Wikimedia Commons. They are included only as non-financial Vision negative cases.
