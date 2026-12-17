import React, {useEffect, useRef, useState} from 'react';
import {Alert, Button, Chip, Typography} from '@mui/material';
import {loadSequence, nearbyFrames, satelliteContext, granuleStart, timeSeparation} from './photoContext';
import {thumbnailSource} from './photoImages';
import {nativeEntries} from './nativeCatalog';
import {downloadJSON} from './api';
import {formatCoordinate} from './format';

const date = value => value ? new Date(value).toLocaleDateString(undefined,{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'}) : 'Date unavailable';
const time = value => value ? new Date(value).toLocaleTimeString(undefined,{timeZone:'UTC',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}) : 'Time unavailable';
export default function PhotoContext({photo,onOpenPhoto,onBrowseSequence}) {
  const [sequence,setSequence]=useState(null), [error,setError]=useState(''), [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let active=true;setSequence(null);setError('');
    loadSequence(photo.id).then(value=>{if(active && !value)setError('No timelapse is recorded for this photo.');else if(active)setSequence(value);}).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[photo.id,attempt]);
  const strip = useRef(null);
  useEffect(()=>{
    const row=strip.current, selected=row?.querySelector('[aria-pressed="true"]');
    if (!row || !selected) return;
    const centerFrame = () => {
      row.scrollLeft = selected.offsetLeft + (selected.offsetWidth - row.clientWidth) / 2;
    };
    centerFrame();
    const observer = new ResizeObserver(centerFrame);
    observer.observe(row);
    return () => observer.disconnect();
  },[sequence,photo.id]);
  function selectFrame(id) {
    const analysis = strip.current?.closest('main');
    if (analysis && analysis.getBoundingClientRect().top < 0) {
      analysis.scrollIntoView({block:'start', behavior:'instant'});
    }
    onOpenPhoto(id);
  }
  const current=sequence?.photos.find(p=>p.id===photo.id);
  const match=satelliteContext(photo,sequence), start=granuleStart(match?.granule_id);
  const frames=sequence ? nearbyFrames(sequence,photo.id) : [];
  const quality=match?.status==='quality_screened';
  return <section className="photo-context" aria-label="Timelapse and satellite match">
    <div className="photo-context-heading"><Typography component="h3" variant="subtitle1" fontWeight={800}>Timelapse & satellite match</Typography>
      {sequence && <Button variant="outlined" size="small" onClick={()=>onBrowseSequence(sequence.timelapse_id)}>Browse {sequence.photos.length.toLocaleString()} frames</Button>}
    </div>
    {error ? <Alert severity="warning" action={<Button onClick={()=>setAttempt(n=>n+1)}>Retry</Button>}>{error}</Alert> : !sequence ? <Typography role="status" sx={{my:2}}>Loading timelapse context…</Typography> : <>
      <div ref={strip} className="frame-strip" aria-label="Nearby timelapse frames">{frames.map(frame=><button type="button" key={frame.id} className={`sequence-frame ${frame.id===photo.id?'current-frame':''}`} title={frame.id} aria-pressed={frame.id===photo.id} aria-label={`Open ${frame.id}, frame ${frame.frame_index}`} onClick={()=>selectFrame(frame.id)}>
        <img loading="lazy" src={thumbnailSource(frame.id)} alt=""/>
        <span className="frame-index">{frame.id===photo.id?'✓ ':''}Frame {frame.frame_index}</span><span>{time(frame.captured_at)} UTC</span>
        {nativeEntries[frame.id]?.map_service && <span className="frame-map-label">Maps</span>}
      </button>)}</div>
      <div className="context-chain">
        <div className="context-step photo-step"><div className="context-step-label">Selected photograph</div>
          <strong className="context-clock">{time(photo.captured_at)} <small>UTC</small></strong><span>{date(photo.captured_at)}</span>
          <div className="context-position">{formatCoordinate(photo.latitude)}°, {formatCoordinate(photo.longitude)}°</div>
          <Chip size="small" label={photo.metadata.location_source==='earthmatch_verified'?'Earthmatch verified':'Orbital estimate'} variant="outlined"/>
          <span className="context-note">{photo.johann?.corners_latlon ? 'Crop footprint available in the location map' : 'Footprint not recorded'}</span>
        </div>
        <div className="context-step sequence-step"><div className="context-step-label">Astronaut timelapse</div>
          <strong className="context-clock">Frame {current?.frame_index ?? '—'}</strong><span>Source frame index</span>
          <div className="context-position">{sequence.photos.length.toLocaleString()} photos in this catalog</div>
          <span className="context-note">{time(sequence.photos[0].captured_at)}–{time(sequence.photos.at(-1).captured_at)} UTC<br/>Coverage of the included frames; gaps may exist.</span>
        </div>
        <div className={`context-step satellite-step ${quality?'reference-match':match?'candidate-match':'missing-match'}`}><div className="context-step-label">MODIS Aqua overpass</div>
          {match ? <><strong className="context-clock">{start ? time(start) : 'Time unavailable'} <small>{start?'UTC':''}</small></strong><span>{start ? `${date(start)} · granule start` : 'Granule time not recorded'}</span>
          <strong className="context-time-gap">{timeSeparation(match.delta_minutes)}</strong><Chip size="small" color={quality?'success':'warning'} variant="outlined" label={quality?'Quality-screened reference':'Catalog candidate only'}/>
          <span className="context-note">{quality ? 'Saved reference used for comparison; alignment is approximate.' : 'Space/time overlap found. Usable satellite pixels are not established.'}</span></> : <><strong className="context-empty">No saved satellite match</strong><span className="context-note">No qualifying overpass was recorded in this snapshot. This is not proof that no satellite observation exists.</span></>}
        </div>
      </div>
      <details className="context-source"><summary>Sequence and matchup details</summary>
        <dl><dt>Timelapse ID</dt><dd>{sequence.timelapse_id}</dd><dt>Sequence source</dt><dd>Johann catalog · {sequence.snapshot_date} saved export</dd>
        {match && <><dt>Satellite granule</dt><dd>{match.granule_id}</dd><dt>Time separation</dt><dd>{Number(match.delta_minutes).toFixed(1)} minutes {quality?'(saved reference)':'from the catalog granule midpoint'}. The clock above shows granule start, so subtracting the displayed clocks may differ.</dd><dt>Match basis</dt><dd>{match.method}</dd><dt>Satellite source</dt><dd>{quality?'Saved MODIS Aqua Level-2 reference':'Local satellite-matchup catalog · November 9, 2026'}</dd></>}
        </dl><p>Timelapse membership comes from the astronaut-photo catalog. Satellite matching is a separate spatial/time association, not a satellite timelapse or simultaneous observation. Candidate matches do not add prediction maps or satellite overlays.</p><Button size="small" onClick={()=>downloadJSON({schema:'appa-photo-context-export-v1',photo_id:photo.id,timelapse_id:sequence.timelapse_id,frame_index:current?.frame_index,sequence_snapshot:sequence.snapshot_date,frames_in_catalog:sequence.photos.length,satellite_match:match,nearby_frames:frames.map(({satellite_candidate,...frame})=>frame)},`${photo.id}-context.json`)}>Export context JSON</Button>
      </details>
    </>}
  </section>;
}
