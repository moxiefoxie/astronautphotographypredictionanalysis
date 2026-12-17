import GeographicFilter from './GeographicFilter';
import ConfidenceExplanation from './ConfidenceExplanation';
import PhotoMetadata from './PhotoMetadataTable.jsx';
import DashboardTour from './DashboardTour';
import { emptyGeography } from './geography';
import CatalogPhoto from './CatalogPhoto.jsx';
import PhotoContext from './PhotoContext.jsx';
import { satelliteMatchLabels } from './satelliteFilter.js';
import { loadSearchCatalog, searchPhotos, loadSearchPhoto, exportSearchSummary } from './searchCatalog';
import { enrichPhoto } from './photoMetadata';
import { formatMeasurement, formatCount, formatCoordinate } from './format';
import React, { useEffect, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, Chip, CircularProgress, CssBaseline, Dialog, DialogActions, DialogContent, DialogTitle, FormControl, InputLabel, MenuItem, Select, Stack, Tab, Tabs, TextField, ThemeProvider, Typography, useMediaQuery } from '@mui/material';
import { theme } from './theme/theme';
import { API_BASE, downloadJSON } from './api';
import './dashboard.css';
import NativeOverlay from './NativeOverlay';
import RegionalOverlay from './RegionalOverlay';
import regionalIndex from './regional-index.json';
import { thumbnailSource, imageSource, imageCaption } from './photoImages';

const label = { chlor_a: 'Chlorophyll-a', kd_490: 'Kd(490)' };
const fmt = (v, digits) => digits === 0 ? formatCount(v) : formatMeasurement(v);
const when = v => v ? new Date(v).toLocaleString(undefined, { timeZone: 'UTC' }) + ' UTC' : 'Time unavailable';
function Section({ title, extra, children }) {
  return <Card><CardContent><Stack className="section-title" direction="row" sx={{ justifyContent: "space-between", alignItems: "center", gap: 1, mb: 2 }}><Typography component="h2" variant="subtitle1" fontWeight={800}>{title}</Typography>{extra}</Stack>{children}</CardContent></Card>;
}
function Field({ title, value, onChange, options, className }) {
  const id = React.useId();
  return <FormControl className={className} size="small" sx={{ minWidth: 140 }}><InputLabel id={id} shrink>{title}</InputLabel><Select labelId={id} label={title} displayEmpty renderValue={v => options.find(([key]) => key === v)?.[1] || v} value={value} onChange={e => onChange(e.target.value)}>{options.map(([v, t]) => <MenuItem key={v} value={v}>{t}</MenuItem>)}</Select></FormControl>;
}
function Row({ name, children }) {
  return <div className="data-row"><span>{name}</span><strong>{children}</strong></div>;
}
function Estimates({ photo }) {
  return <Section title="Predicted ocean conditions" extra={<Chip label="Research estimates" size="small" variant="outlined" />}>
    <div className="estimates">{Object.entries(label).map(([target, name]) => {
      const p = photo.predictions[target];
      return <div className="estimate" key={target}><div className="eyebrow">{name}</div><div className="estimate-value">{p ? fmt(p.value) : '—'} <small>{p?.units}</small></div><Typography variant="caption" color="text.secondary">{p ? p.model.name.replaceAll('_', ' ') : 'No prediction recorded'}</Typography>{p && <div><Chip size="small" sx={{ mt: 1 }} color={p.split === 'train' ? 'warning' : 'default'} label={p.split === 'train' ? 'Training image · in sample' : p.role === 'supplied_test_inference_only' ? 'Test photo · inference only' : p.split === 'test' ? 'Held-out test image' : p.split === 'validation' ? 'Validation image' : 'New inference'} /></div>}{p?.confidence?.status === 'available' && <Typography variant="body2" sx={{ mt: 1 }}><strong>{fmt(p.confidence.display_percent)}% confidence</strong> · within ±25% of the satellite reference level</Typography>}{p?.prediction_interval?.status === 'available' && <div className="interval-note">{p.prediction_interval?.status === 'available' ? <><strong>{Math.round(p.prediction_interval.nominal_coverage*100)}% prediction interval</strong><br />{fmt(p.prediction_interval.lower)}–{fmt(p.prediction_interval.upper)} {p.units}<br />Nominal coverage across independent scenes; not a correctness score.<details><summary>Calibration evidence</summary><p>{p.prediction_interval.group_count} scene groups</p><p>{p.prediction_interval.validation_status}</p><p className="hash">{p.prediction_interval.calibration_id}</p><p>{p.prediction_interval.limitation}</p></details></> : <>Prediction interval unavailable.<br />{p.prediction_interval?.reason}</>}</div>}</div>;
    })}</div><Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>Predictions and confidence do not require satellite measurements for the current photo. Available references provide a comparison. The sensitivity layer shows how obscuring image regions changes the estimate; it does not measure local concentrations.</Typography>
  <ConfidenceExplanation photo={photo} /></Section>;
}
function Satellite({ photo }) {
  const predictions = Object.values(photo.predictions);
  const matches = [...new Map(predictions.filter(p => p.satellite).map(p => [p.satellite.id, p.satellite])).values()];
  return <Section title="Satellite reference">{matches.length ? matches.map(m => <Box key={m.id}>
    <Typography fontWeight={700}>{m.product}</Typography><Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{m.granule_id}</Typography>
    <div className="match-metrics"><div><strong>{fmt(m.delta_minutes, 1)} min</strong><span>Time separation</span></div><div><strong>{fmt(m.overlap_fraction == null ? null : m.overlap_fraction * 100, 1)}%</strong><span>Footprint overlap</span></div></div>
    <table className="comparison-table"><thead><tr><th>Target</th><th>Reference</th><th>Prediction − reference</th></tr></thead><tbody>{Object.entries(m.targets).map(([t, reference]) => <tr key={t}><td>{label[t]}<small>{reference.units}</small></td><td>{fmt(reference.value)}</td><td>{photo.predictions[t]?.satellite?.id === m.id ? fmt(photo.predictions[t].difference) : '—'}</td></tr>)}</tbody></table>
    <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>{m.aggregation}. The difference is a comparison with a satellite aggregate, not an uncertainty interval.</Typography>
    {Object.entries(m.targets).map(([t, ref]) => <Row key={t} name={`${label[t]} retained pixels`}>{fmt(ref.valid_pixels, 0)} · {fmt(ref.valid_fraction * 100, 1)}%</Row>)}
    <details><summary>Matchup provenance</summary><p>{m.selection_rule}</p><p>Excluded flags: {m.mask_flags.join(', ')}</p><p className="hash">Dataset SHA-256: {m.dataset_sha256}</p></details>
  </Box>) : <Typography color="text.secondary">No usable satellite reference is recorded. {photo.metadata.reference_status?.replaceAll('_', ' ')}. Predictions without references are excluded from benchmark scores.</Typography>}</Section>;
}
function Provenance({ photo }) {
  return <Section title="Evidence & model provenance"><Typography variant="body2" color="text.secondary">{photo.limitations}</Typography>
    {photo.native_overlay?.training_photos && <Box sx={{mt:2}}><Typography fontWeight={700}>Pixel model</Typography><Row name="Training photos">{formatCount(photo.native_overlay.training_photos)}</Row><Row name="Training completed">{when(photo.native_overlay.training_completed_at)}</Row><Row name="Photo used in training">{photo.metadata.training_photo ? 'Yes' : 'No'}</Row><Row name="Scene exposure">{photo.native_overlay.pixel_model_exposure?.replaceAll('_',' ')}</Row><Row name="Prediction generated">{when(photo.native_overlay.prediction_generated_at)}</Row><p className="hash">Run: {photo.native_overlay.run_id}</p></Box>}
    {Object.entries(photo.predictions).map(([t, p]) => <Box key={t} sx={{ mt: 2 }}><Typography fontWeight={700}>{label[t]}</Typography><Row name="Output source">{p.evidence.source === 'calibrated_checkpoint_inference' ? 'Calibrated model inference' : p.evidence.source === 'checkpoint_inference' ? 'Worker inference' : p.evidence.source === 'frozen_high_density_export' ? 'Saved high-density prediction' : p.evidence.source === 'frozen_mediterranean_export' ? 'Saved Mediterranean prediction' : 'Frozen benchmark'}</Row><Row name="Evaluation split">{p.split || 'Unseen'}</Row><Row name="Test median error factor">{fmt(p.model.test_metrics?.median_error_factor, 2)}×</Row><Typography variant="caption" color="text.secondary">Aggregate test-set performance; not confidence for this photo.</Typography><details><summary>Version & run</summary><p className="hash">Model: {p.model.id}</p><p className="hash">Run: {p.run_id}</p><p className="hash">Scene: {p.scene_group || 'Not assigned'}</p><p>{p.model.limitations}</p></details></Box>)}
    <Typography variant="caption" sx={{ display: "block", mt: 2 }}>{photo.history_count} stored whole-crop benchmark outputs. Pixel-model results use the version shown above.</Typography>
  </Section>;
}
function Compare({ photos, open, close }) {
  return <Dialog open={open} onClose={close} maxWidth="md" fullWidth><DialogTitle>Compare saved photographs</DialogTitle><DialogContent><div className="compare-grid">{photos.map(p => <div key={p.id}><img className="compare-image" src={imageSource(p)} alt={p.id} /><Typography fontWeight={800}>{p.id}</Typography><Typography variant="caption">{when(p.captured_at)}<br />Pixel-model assessed-water geometric mean</Typography>{Object.entries(label).map(([t, name]) => <Row key={t} name={name}>{fmt(p.native_overlay?.water_geometric_mean?.[t] ?? p.predictions[t]?.value)} {t === 'chlor_a' ? 'mg/m³' : 'm⁻¹'}</Row>)}</div>)}</div></DialogContent><DialogActions><Button onClick={close}>Close</Button></DialogActions></Dialog>;
}
export default function App() {
  const [exporting, setExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState('');
  const [catalog, setCatalog] = useState(null);
  const [tourOpen, setTourOpen] = useState(false);
  const compactToolbar = useMediaQuery("(max-width: 1140px)");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [nativeRevision, setNativeRevision] = useState(0);
  const [nativeCatalogError, setNativeCatalogError] = useState('');
  useEffect(() => { let live = true; loadSearchCatalog().then(run => { if(live) { setCatalog(run); setNativeCatalogError(''); setNativeRevision(n=>n+1); } }).catch(e => { if(live) setNativeCatalogError(e.message); }); return () => {live=false;}; }, []);
  const [filters, setFilters] = useState({ q: new URLSearchParams(location.search).get('photo') || '', mission: '', split: '', start: '', end: '', sort: 'newest', maxError: '', errorTarget: 'both', waterName: '', locationSource: '', mapAvailability: new URLSearchParams(location.search).get('model') === 'pixel' ? 'maps' : 'regional', satelliteMatch: '', timelapse: '' });
  const [offset, setOffset] = useState(0);
  const [list, setList] = useState({ items: [], total: 0 });
  const [selectedId, setSelectedId] = useState('');
  const [photo, setPhoto] = useState(null);
  const [error, setError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [view, setView] = useState(0);
  const [help, setHelp] = useState(false);
  const [collectionOffset, setCollectionOffset] = useState(0);
  const [requestError, setRequestError] = useState('');
  const [compare, setCompare] = useState([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [saved, setSaved] = useState(() => { try { const value = JSON.parse(localStorage.getItem('appa-saved') || '[]'); return Array.isArray(value) ? value : []; } catch { return []; } });
  function filter(key, value) { setFilters(f => ({ ...f, [key]: value })); setOffset(0); }
  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true); setError(''); setPhoto(null); setList({ items: [], total: 0 });
    const timer = setTimeout(() => {
      searchPhotos(filters, {offset, limit:30}).then(data => {
        if (ctrl.signal.aborted) return;
        setList(data); setSelectedId(id => data.items.some(p => p.id === id) ? id : (data.items[0]?.id || ''));
        setLoading(false);
      }).catch(e => { if (!ctrl.signal.aborted && e.name !== 'AbortError') { setError(e.message); setLoading(false); } });
    }, 200);
    return () => { ctrl.abort(); clearTimeout(timer); };
  }, [filters, offset, refresh, nativeRevision]);
  useEffect(() => {
    if (!selectedId || loading) return;
    const ctrl = new AbortController(); setPhoto(null); setDetailError('');
    loadSearchPhoto(selectedId, ctrl.signal).then(p => { if (!ctrl.signal.aborted) setPhoto(enrichPhoto(p)); })
      .catch(e => { if (!ctrl.signal.aborted && e.name !== 'AbortError') setDetailError(e.message); });
    return () => ctrl.abort();
  }, [selectedId, refresh, loading]);
  function toggleSaved() {
    if (!saved.includes(photo.id) && saved.length >= 500) { setRequestError('Collections hold up to 500 photos. Export search metadata for larger selections.'); return; }
    const next = saved.includes(photo.id) ? saved.filter(x => x !== photo.id) : [...saved, photo.id];
    setSaved(next); try { localStorage.setItem('appa-saved', JSON.stringify(next)); } catch { setRequestError('Browser storage is unavailable; collection changes will last only this session.'); }
  }
  async function exportOrSave(scope, saveOnly = false) {
    setExporting(true); setExportStatus('Collecting results…'); setRequestError('');
    try {
      const snapshot = { ...filters };
      const results = await searchPhotos(scope === 'collection' ? {} : snapshot, {all:true, ...(scope === 'collection' ? {ids:saved} : {})});
      const ids = results.items.map(p => p.id);
      if (saveOnly) {
        const next = [...new Set([...saved, ...ids])];
        if (next.length > 500) throw new Error('Collections hold up to 500 photos. Narrow the search or export its metadata.');
        setSaved(next);
        try { localStorage.setItem('appa-saved', JSON.stringify(next)); } catch { setRequestError('Browser storage is unavailable; collection changes will last only this session.'); }
        setExportStatus(`Saved ${ids.length} search results to collection.`);
      } else {
        const items = results.items.map(exportSearchSummary);
        downloadJSON({ schema: 'appa-search-metadata-export-v2', exported_at: new Date().toISOString(), scope,
          filters: scope === 'search' ? snapshot : null,
          source: catalog?.source, note:'Search metadata only. Open an individual photo to export its full available analysis.', total: items.length, image_ids: ids, items }, `appa-${scope}-results.json`);
        setExportStatus(`Exported ${items.length} metadata records with NASA photo links.`);
      }
    } catch (e) { setRequestError(e.message); setExportStatus('Export was not completed.'); }
    finally { setExporting(false); }
  }
  const waterNames = catalog?.waters || [];
  const missions = catalog?.missions || [];
  function openContextPhoto(id) {
    if (id === selectedId) return;
    if (list.items.some(item => item.id === id)) {
      setSelectedId(id);
      return;
    }
    openPhotoSearch(id, filters.mapAvailability === 'regional' && regionalIndex[id] ? 'regional' : '');
  }
  function openPhotoSearch(id, coverage) {
    setFilters(f=>({...f,...emptyGeography,q:id,mission:'',split:'',start:'',end:'',maxError:'',waterName:'',locationSource:'',mapAvailability:coverage,satelliteMatch:'',timelapse:''}));
    setOffset(0);setView(0);
  }
  function browseSequence(id) {
    setFilters(f=>({...f,...emptyGeography,q:'',mission:'',split:'',start:'',end:'',maxError:'',waterName:'',locationSource:'',mapAvailability:'',satelliteMatch:'',timelapse:id}));
    setOffset(0);setView(0);
  }
  function startTour() { setView(0); setTourOpen(true); }
  const activeFilters = [
    ['mission', 'Mission', filters.mission],
    ['waterName', 'Water', filters.waterName],
    ['locationSource', 'Location', {earthmatch_verified:'Earthmatch verified', orbital_estimate:'Orbital estimate'}[filters.locationSource]],
    ['satelliteMatch', 'Satellite', filters.satelliteMatch === 'matched' ? 'Any saved match' : satelliteMatchLabels[filters.satelliteMatch]],
    ['split', 'Split', filters.split], ['start', 'From', filters.start], ['end', 'Through', filters.end],
    ['maxError', 'Max error', filters.maxError !== '' ? `${filters.maxError}% · ${filters.errorTarget === 'both' ? 'Both targets' : label[filters.errorTarget]}` : ''],
    ['timelapse', 'Timelapse', filters.timelapse],
    ['geography', 'Area', Object.keys(emptyGeography).some(key => filters[key] !== '' && filters[key] != null) ? 'Location filter' : ''],
  ].filter(([, , value]) => value !== '' && value != null);
  function clearFilter(key) {
    if (key === 'geography') { setFilters(f => ({...f, ...emptyGeography})); setOffset(0); }
    else filter(key, '');
  }
  function clearFilters() {
    setFilters(f => ({...Object.fromEntries(Object.keys(f).map(key => [key, ''])), ...emptyGeography, sort:f.sort, errorTarget:'both'}));
    setOffset(0);
  }
  const searchActions = (
    <div className="search-actions" data-tour="export">
      <Button size="small" variant="outlined" disabled={exporting || loading || !list.total} onClick={() => exportOrSave('search')}>Export metadata</Button>
      <Button size="small" disabled={exporting || loading || !list.total || list.total > 500} onClick={() => exportOrSave('search', true)}>Save search to collection</Button>
    </div>
  );
  const timelapse = photo && <PhotoContext key={photo.id} photo={photo} onOpenPhoto={openContextPhoto} onBrowseSequence={browseSequence} />;
  const matchCount = Object.values(photo?.predictions || {}).filter(p => p.satellite).length;
  return <ThemeProvider theme={theme}><CssBaseline /><div className={`app-shell${tourOpen ? ' tour-active' : ''}`}>
    <header>
      <div className="brand-mark">AP</div>
      <div className="catalog-heading">
        <Typography component="h1" variant="h6" fontWeight={800}>Astronaut Photography Prediction & Analysis</Typography>
        <div className="catalog-summary">
          <span><strong>{formatCount(catalog?.count || 0)}</strong> searchable photographs</span>
          <span><strong>{formatCount(catalog?.map_count || 0)}</strong> with prediction maps</span>
        </div>
      </div>
      <Tabs variant="scrollable" scrollButtons="auto" value={view} onChange={(_, v) => setView(v)}>
        <Tab label="Explore imagery" /><Tab label={`Collection (${saved.length})`} />
      </Tabs>
      <div className="header-actions">
        <Button size="small" onClick={startTour}>Take a tour</Button>
        <Button size="small" variant="outlined" onClick={() => setHelp(true)}>About the data</Button>
      </div>
    </header>
    {requestError && <Alert severity="warning" onClose={() => setRequestError('')} sx={{ mb: 2 }}>{requestError}</Alert>}
    {view === 0 && <>
    <div className="search-toolbar" data-tour="filters">
      <TextField type="search" label="Search image ID" size="small" value={filters.q} onChange={e => filter('q', e.target.value)} placeholder="ISS074-E-…" />
      <Field title="Prediction maps" value={filters.mapAvailability} onChange={v => filter('mapAvailability', v)} options={[["regional", `Regional model · ${Object.keys(regionalIndex).length}`], ["maps", "Pixel model · 5,000"], ["", "All photos"], ["metadata", "Metadata only · 95,000"]]} />
      <Button variant={filtersOpen ? 'contained' : 'outlined'} aria-expanded={filtersOpen} aria-controls="advanced-filters" onClick={() => setFiltersOpen(open => !open)}>{filtersOpen ? 'Hide filters' : compactToolbar ? 'Filters & export' : 'More filters'}{activeFilters.length ? ` (${activeFilters.length})` : ''}</Button>
      <Typography className="search-result-count" variant="body2" role="status">{loading ? 'Searching…' : `${formatCount(list.total)} ${list.total===1 ? "result" : "results"}`}</Typography>
      {!compactToolbar && searchActions}
    </div>
    {exportStatus && <Typography role="status" variant="body2">{exportStatus}</Typography>}
    {activeFilters.length > 0 && <div className="active-filters" aria-label="Active filters">{activeFilters.map(([key, name, value]) => <Chip key={key} size="small" label={`${name}: ${value}`} onDelete={() => clearFilter(key)} />)}<Button size="small" onClick={clearFilters}>Clear all</Button></div>}
    <section id="advanced-filters" className="advanced-filters" aria-label="More filters" hidden={!filtersOpen}>
      <div className="filter-panel-heading"><Typography component="h2" variant="subtitle1" fontWeight={800}>Refine your search</Typography><Button onClick={() => { setFiltersOpen(false); document.querySelector('[aria-controls="advanced-filters"]').focus(); }}>Done</Button></div>
      {compactToolbar && searchActions}
      {!activeFilters.length && (filters.q || filters.mapAvailability) && <Button size="small" sx={{mb:1}} onClick={clearFilters}>Clear all</Button>}
      <div className="filter-bar">
      <Field title="Mission" value={filters.mission} onChange={v => filter('mission', v)} options={[["", 'All missions'], ...missions.map(m => [m, m])]} />
      <Field title="Named water" value={filters.waterName} onChange={v => filter('waterName', v)} options={[["", 'All named waters'], ...waterNames.map(n => [n, n])]} />
      <Field title="Location method" value={filters.locationSource} onChange={v => filter('locationSource', v)} options={[["", 'All methods'], ['earthmatch_verified', 'Earthmatch verified'], ['orbital_estimate', 'Orbital estimate']]} />
      <Field className="satellite-match-filter" title="MODIS Aqua match" value={filters.satelliteMatch} onChange={v => filter('satelliteMatch', v)} options={[
        ['', 'All photos'], ['matched', 'Any saved match'], ...Object.entries(satelliteMatchLabels).map(([status, name]) => [status, `${name}${catalog?.satellite_counts ? ` · ${formatCount(catalog.satellite_counts[status])}` : ''}`])]} />
      <Field title={filters.mapAvailability === 'regional' ? "Regional split" : "Pixel split"} value={filters.split} onChange={v => filter('split', v)} options={[["", 'Any / not assigned'], ['test', 'Held-out test'], ['validation', 'Validation'], ['calibration', 'Calibration'], ['train', 'Training']]} />
      <TextField label="From" type="date" size="small" slotProps={{ inputLabel: { shrink: true } }} value={filters.start} onChange={e => filter('start', e.target.value)} />
      <TextField label="Through" type="date" size="small" slotProps={{ inputLabel: { shrink: true } }} value={filters.end} onChange={e => filter('end', e.target.value)} />
    </div>
    <Typography variant="body2" color="text.secondary" sx={{mb:2}}>MODIS Aqua matches: quality-screened references support comparisons; catalog candidates have matching time and footprint but may lack usable satellite pixels. “No saved match” describes this snapshot, not all satellite coverage.</Typography>
    {filters.timelapse && <Alert severity="info" sx={{mb:2}} action={<Button onClick={()=>filter('timelapse','')}>Clear timelapse</Button>}>Showing frames from {filters.timelapse}. Other filters can narrow this sequence.</Alert>}
    <div className="satellite-error-filter" data-tour="error"><div><Typography component="h3" variant="subtitle1" fontWeight={800}>Agreement with satellite</Typography><Typography variant="body2" color="text.secondary">{filters.mapAvailability === 'regional' ? 'Regional-model' : 'Pixel-model'} mean absolute percentage error across matched regions. Both targets must pass when “Both” is selected. Photos without a usable comparison are excluded when a limit is set.</Typography></div><TextField label="Maximum error (%)" type="number" size="small" value={filters.maxError} placeholder="Any" onChange={e => filter('maxError', e.target.value)} error={filters.maxError !== '' && (!Number.isFinite(Number(filters.maxError)) || Number(filters.maxError) < 0)} helperText="Blank = any error · 0 = exact agreement" slotProps={{ htmlInput: { min: 0, step: 'any' } }} /><Field title="Compare target" value={filters.errorTarget} onChange={v => filter('errorTarget', v)} options={[["both", "Both"], ["chlor_a", "Chlorophyll-a"], ["kd_490", "Kd(490)"]]} /><Button onClick={() => filter('maxError', '')} disabled={filters.maxError === ''}>Clear limit</Button></div>
    <div data-tour="location"><GeographicFilter photos={list.items.map(p => p.id === photo?.id ? {...p, johann:photo.johann} : p)} selectedId={selectedId} filters={filters} onApply={area => { setFilters(f => ({ ...f, ...area })); setOffset(0); }} /></div>
    </section>
    {nativeCatalogError && <Alert severity="error">{nativeCatalogError} Latest results could not be loaded. Reload the page to retry.</Alert>}
    {error ? <Alert severity="error" action={<Button onClick={() => setRefresh(x => x + 1)}>Retry</Button>}>{error}. Reload the page or retry.</Alert> : <div className="workspace">
      <aside className="results" data-tour="results"><Section title={`${formatCount(list.total)} ${list.total===1 ? "photograph" : "photographs"}`}><Field title="Sort" value={filters.sort} onChange={v => filter('sort', v)} options={[["newest", 'Newest first'], ['oldest', 'Oldest first']]} />
        {loading ? <div className="loading"><CircularProgress size={24} /></div> : list.items.length ? <><div className="result-list">{list.items.map(p => <button className={`photo-result ${p.id === selectedId ? 'selected' : ''}`} key={p.id} onClick={() => setSelectedId(p.id)} aria-pressed={p.id === selectedId}><img loading="lazy" src={thumbnailSource(p.id)} alt="" /><div><strong>{p.id}</strong><span>{p.captured_at?.slice(0, 10) || 'Date unavailable'}</span><span>{p.mission} · {formatCoordinate(p.latitude)}°, {formatCoordinate(p.longitude)}°</span><span className={p.map_available ? "result-map-status" : "result-catalog-status"}>{p.map_available ? "Prediction maps available" : "Metadata only"}</span><span>{filters.mapAvailability === 'regional' ? 'Archived regional satellite reference' : satelliteMatchLabels[p.satellite_match]}</span></div></button>)}</div><div className="pagination"><Button disabled={!offset} onClick={() => setOffset(x => Math.max(0, x - 30))}>Previous</Button><span>{offset + 1}–{Math.min(offset + 30, list.total)}</span><Button disabled={offset + 30 >= list.total} onClick={() => setOffset(x => x + 30)}>Next</Button></div></> : <Typography color="text.secondary" sx={{ mt: 3 }}>No photos match these filters.</Typography>}
      </Section></aside>
      {detailError ? <Alert severity="error">{detailError}</Alert> : photo && !loading ? <>
      <main className="analysis"><Section title={photo.id} extra={<Button href={photo.original_url} target="_blank" rel="noreferrer" size="small">NASA original ↗</Button>}>
        {photo.metadata_only ? <><CatalogPhoto key={photo.id} photo={photo}/>{timelapse}</> :
          filters.mapAvailability === 'regional' ?
            <RegionalOverlay key={photo.id} photo={photo} metadata={<PhotoMetadata photo={photo} />} timelapse={timelapse}/> :
            <NativeOverlay key={photo.id} photo={photo} metadata={<PhotoMetadata photo={photo} />} timelapse={timelapse}
              onOpenRegional={regionalIndex[photo.id] ? () => openPhotoSearch(photo.id, 'regional') : undefined}/>}
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>{imageCaption(photo)}. Geographic registration is not independently validated.</Typography>
      </Section>{!photo.metadata_only && <details className="benchmark-details"><summary>Whole-crop benchmark, confidence & satellite comparisons</summary><Estimates photo={photo} /><Satellite photo={photo} /></details>}</main>
      <aside className="context"><Section title="Data readiness"><Row name="Pixel-model outputs">{Object.keys(photo.native_overlay?.water_geometric_mean || photo.predictions).length} targets</Row><Row name="Satellite reference">{matchCount ? 'Available' : 'Unavailable'}</Row><Row name="Whole-crop confidence">{`${Object.values(photo.predictions).filter(p => p.confidence?.status === 'available' || p.prediction_interval?.status === 'available').length} of ${Object.keys(photo.predictions).length} targets`}</Row>{filters.mapAvailability === 'regional' && <Row name="Regional model">Saved November 3 results · {regionalIndex[photo.id]?.split}</Row>}<Row name="Pixel model">{photo.metadata_only ? "Not available for this photo" : "Experimental"}</Row><Row name="Pixel registration">Not independently validated</Row><Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>Missing fields stay visible. No synthetic confidence or usefulness scores are assigned.</Typography></Section>

      <Section title="Actions"><Stack spacing={1}><Button variant="contained" onClick={toggleSaved}>{saved.includes(photo.id) ? 'Remove from collection' : 'Save to collection'}</Button><Button variant="outlined" onClick={() => downloadJSON(photo, `${photo.id}-analysis.json`)}>{photo.metadata_only ? "Export photo metadata" : filters.mapAvailability === 'regional' ? "Export photo & pixel metadata" : "Export analysis JSON"}</Button><Button variant="outlined" onClick={() => { const next = [...compare.filter(p => p.id !== photo.id), photo].slice(-3); setCompare(next); if (next.length > 1) setCompareOpen(true); }}>{compare.some(p => p.id === photo.id) ? 'Added to comparison' : `Add to compare (${compare.length}/3)`}</Button><Typography variant="caption" color="text.secondary">Collection is saved in this browser.</Typography></Stack></Section>{!photo.metadata_only && filters.mapAvailability !== 'regional' && <Provenance photo={photo} />}</aside></> : selectedId && !error && <div className="loading"><CircularProgress size={28} /><span>Loading photo evidence…</span></div>}
    </div>}</>}
    {view === 1 && <Section title="Your collection" extra={<Button disabled={!saved.length || exporting} onClick={() => exportOrSave('collection')}>Export saved results</Button>}><Typography color="text.secondary" sx={{ mb: 2 }}>Saved in this browser. Select a photo to return to its analysis.</Typography><Typography role="status" sx={{ mb: 2 }}>{exportStatus}</Typography><div className="collection-grid">{saved.slice(collectionOffset, collectionOffset + 30).map(id => <button className="collection-photo" key={id} onClick={() => openPhotoSearch(id, regionalIndex[id] && filters.mapAvailability !== 'maps' ? 'regional' : '')}><img src={thumbnailSource(id)} alt={id} /><strong>{id}</strong></button>)}</div><div className="pagination"><Button disabled={!collectionOffset} onClick={()=>setCollectionOffset(x=>Math.max(0,x-30))}>Previous saved</Button><span>{saved.length ? collectionOffset+1 : 0}–{Math.min(collectionOffset+30,saved.length)}</span><Button disabled={collectionOffset+30>=saved.length} onClick={()=>setCollectionOffset(x=>x+30)}>Next saved</Button></div>{!saved.length && <Typography>No saved photographs yet.</Typography>}</Section>}
    <footer><p>Regional map readings and ranges use up to two significant figures. Other measurements use one. Coordinates, counts, and exported source values retain their precision.</p>NASA astronaut photography · MODIS Aqua Level-2 matchups · Versioned research predictions</footer>
    <Dialog open={help} onClose={() => setHelp(false)} maxWidth="sm" fullWidth><DialogTitle>What this dashboard can tell you</DialogTitle><DialogContent><Typography sx={{ mb: 2 }}>This catalog contains 100,000 selected photos from a saved metadata export. It includes all 5,000 photos in the existing pixel-model release; the other 95,000 are metadata-only. The broader metadata snapshot was recorded on November 9, 2026; the 5,000 map photos have a November 29 metadata refresh. The subset prioritizes coverage across regions, years and seasons and is not a representative scientific sample. The model predicts chlorophyll-a and Kd(490) from astronaut photography, without needing current-photo satellite measurements. Matched satellite observations provide a reference for comparison. Training, validation, and test photos are identified separately.</Typography><Typography sx={{ mb: 2 }}>The reference is a quality-masked Level-2 geometric mean. It is not a field measurement, and an image-level estimate does not establish pixel-level accuracy.</Typography><Typography sx={{ mb: 2 }}>The error filter uses the selected regional or pixel model and averages absolute percentage differences across matching assessed regions. The regional view contains 863 archived photos with verified display support and uses display interpolation while retaining original values for scores and exports. It does not compare the pixel minimum or maximum with a footprint mean. Satellite registration is approximate, individual-pixel accuracy is unvalidated, and training-photo agreement is not independent test performance. Separate whole-crop model diagnostics remain below each image. Collections hold up to 500 photos in this browser. Search exports contain metadata and NASA links without downloading every photo analysis. Individual-photo exports retain their full available evidence. Browsing this static snapshot does not query Supabase.</Typography><Button href={`${API_BASE}/api/docs`} target="_blank" rel="noreferrer">Open API documentation ↗</Button></DialogContent><DialogActions><Button onClick={() => setHelp(false)}>Close</Button></DialogActions></Dialog>
    <DashboardTour open={tourOpen} setOpen={setTourOpen} revealFilters={setFiltersOpen} />
    <Compare photos={compare} open={compareOpen} close={() => setCompareOpen(false)} />
  </div></ThemeProvider>;
}
