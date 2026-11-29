// Display-only metadata. Never change entry geometry, model inputs or predictions.
export function withJohannMetadata(photo, snapshot) {
  const source = snapshot?.photos?.[photo.id];
  if (!source) return photo;
  return { ...photo, johann: { ...source, fetched_at: snapshot.fetched_at },
    metadata: { ...photo.metadata, location_source: source.location_source,
      named_water_features: source.named_water_features, water_fraction: source.water_fraction,
      cloud_percent: source.cloud_fraction == null ? null : source.cloud_fraction * 100,
      sun_elevation: source.solar_elevation_at_center_deg,
      catalog_source: 'Johann’s Supabase', catalog_fetched_at: snapshot.fetched_at } };
}

export function matchesSourceFilters(photo, filters) {
  const source = photo.johann;
  return (!filters.waterName || source?.named_water_features?.some(f => f.name === filters.waterName)) &&
    (!filters.locationSource || source?.location_source === filters.locationSource);
}

export function footprintRing(photo) {
  const corners = photo.johann?.corners_latlon;
  if (!Array.isArray(corners) || corners.length !== 4 || !corners.every(p =>
    Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180)) return null;
  // Unwrap around the photo center so date-line footprints stay compact.
  const center = photo.johann.center_lon;
  return corners.map(([lat, lon]) => [lat, center + ((lon - center + 540) % 360) - 180]);
}
