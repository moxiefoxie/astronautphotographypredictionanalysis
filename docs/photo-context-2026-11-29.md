# Timelapse and satellite context — November 29, 2026

Each selected photograph now shows its capture location/time, Johann timelapse and frame index, and the saved MODIS Aqua association. A clickable nearby-frame strip and “Browse frames” filter let the team explore the included sequence. Expanded source details and a JSON export preserve the identifiers and provenance.

The static package covers exactly the existing 100,000 public photo IDs across 678 timelapses. It contains 50,092 catalog satellite candidates. Counts represent frames in this dashboard, not complete source sequences; gaps may exist. Catalog candidates satisfy the saved spatial/time search criteria but do not establish usable satellite pixels. Existing quality-screened references are labeled separately and take precedence. Satellite granule start time and the catalog midpoint-based time separation are explicitly distinguished.

Data comes from the November 9 local Johann photo export and local satellite matchup export. No live Supabase requests or writes were needed. No additional photos, prediction maps, satellite rasters, credentials, or model weights are published. The original 5,000-map scope is unchanged.

The added compressed package is 3,221,588 bytes, with a 282,320-byte lookup loaded on demand and one small sequence file fetched per selected sequence. Files are checksum verified and cached; the entire package is not downloaded for each visitor. Vercel remains on the existing free Hobby project.

Validation: all 100,000 IDs match the existing catalog exactly; every sequence checksum, membership, ordering, and candidate constraint passed. Context loading/cache/filter tests, existing catalog/dashboard tests, production build, and whitespace checks passed. Browser checks verified the three-card layout, quality-screened versus candidate labels, neighboring-frame navigation, and sequence filtering.

Rollback target before this change: deployment dpl_8kw6UuAHHEeaH6AGzumXe2pmzUvz, commit baa2a1ca.
