import React, {useEffect,useMemo,useRef,useState} from 'react';
import {Alert,Button,Slider,Stack,Typography} from '@mui/material';
import index from './regional-index.json';
import colors from './regional-colors.json';
import {downloadJSON} from './api';
import {displayPlan,interpolated,regionAt,regionalReadout,sharedRegionalRange,tintPixel} from './regionalDisplay';
import {formatMeasurement as fmt} from './format';
const names={chlor_a:'Chlorophyll-a',kd_490:'Kd(490)'},units={chlor_a:'mg/m³',kd_490:'m⁻¹'};
const number = new Intl.NumberFormat('en-US', {maximumSignificantDigits:2});
function reading(values, selected) {
  const value = regionalReadout(values, selected);
  if (!Array.isArray(value)) return number.format(value);
  const [low, high] = value.map(number.format);
  return low===high ? low : low+'–'+high;
}

function Panel({data,target,field,style,strength,plan,width,height,source,selected,onSelect}) {
  const canvas=useRef(null),range=sharedRegionalRange(data.layers[target]);
  useEffect(()=>{
    if(!source||!canvas.current)return;
    const ctx=canvas.current.getContext('2d');ctx.drawImage(source,0,0,width,height);
    if(style==='photo')return;
    const image=ctx.getImageData(0,0,width,height),values=data.layers[target][field];
    for(const sample of plan){
      const value=style==='regions'?values[sample.region]:interpolated(values,sample);
      let position=Math.max(0,Math.min(1,(value-range[0])/(range[1]-range[0])));
      if(style==='bands')position=Math.min(1,(Math.floor(position*6)+.5)/6);
      const color=colors[Math.min(255,Math.floor(position*256))],i=sample.pixel*4;
      const out=tintPixel([image.data[i]/255,image.data[i+1]/255,image.data[i+2]/255],color,strength/100);
      for(let c=0;c<3;c++)image.data[i+c]=Math.round(out[c]*255);
    }
    ctx.putImageData(image,0,0);
  },[source,plan,target,field,style,strength,width,height,data,range[0],range[1]]);
  const title=field==='prediction'?'Regional model':'Satellite regional means';
  const bounds=data.bounds[selected];
  const label=bounds ? `Region ${data.region_ids[selected].split(':').slice(-2).join(', ')}` : 'Range';
  function inspect(event) {
    const rect=event.currentTarget.getBoundingClientRect();
    const index=regionAt(data,(event.clientX-rect.left)/rect.width,(event.clientY-rect.top)/rect.height);
    onSelect(index===selected ? -1 : index);
  }
  return <section className="comparison-panel">
    <Typography component="h4" fontWeight={800}>{title}</Typography>
    <div className="map-readout" aria-live="polite" aria-atomic="true">
      <span>{label}</span>
      <strong>{reading(data.layers[target][field],selected)} {units[target]}</strong>
    </div>
    <div className="regional-image">
      <canvas className="regional-canvas" ref={canvas} width={width} height={height} aria-label={`${title} · ${names[target]}`} onClick={inspect}/>
      {bounds && <span className="region-outline" aria-hidden="true" style={{
        left:bounds[0]*100+'%',top:bounds[1]*100+'%',
        width:(bounds[2]-bounds[0])*100+'%',height:(bounds[3]-bounds[1])*100+'%'
      }}/>}
    </div>
    <div className="legend-scale"/><div className="legend-labels"><span>{number.format(10**range[0])}</span><span>{names[target]} · log scale</span><span>{number.format(10**range[1])}</span></div>
  </section>;
}
export default function RegionalOverlay({photo,metadata,timelapse}) {
  const [data,setData]=useState(null),[error,setError]=useState(''),[source,setSource]=useState(null),[attempt,setAttempt]=useState(0);
  const [target,setTarget]=useState('chlor_a'),[style,setStyle]=useState('texture'),[strength,setStrength]=useState(75),[selected,setSelected]=useState(-1);
  useEffect(()=>{
    const ctrl=new AbortController();let image;
    (async()=>{
      const descriptor=index[photo.id];if(!descriptor)throw new Error('No archived regional prediction for this photo.');
      const response=await fetch(descriptor.url,{signal:ctrl.signal});if(!response.ok)throw new Error('Regional results could not be loaded.');
      const bytes=await response.arrayBuffer(),digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
      const result=JSON.parse(new TextDecoder().decode(bytes));
      if(digest!==descriptor.sha256||result.photo_id!==photo.id||result.schema!=='appa-regional-v1')throw new Error('Regional result verification failed.');
      image=new Image();image.onload=()=>{if(!ctrl.signal.aborted)setSource(image);};image.onerror=()=>{if(!ctrl.signal.aborted)setError('The source photograph could not be loaded.');};image.src=result.photo_url;
      if(!ctrl.signal.aborted){setData(result);setError('');}
    })().catch(e=>{if(!ctrl.signal.aborted)setError(e.message);});
    return()=>{ctrl.abort();if(image){image.onload=null;image.onerror=null;}};
  },[photo.id,attempt]);
  const width=data?Math.min(768,data.width):1,height=data?Math.round(data.height*width/data.width):1;
  const plan=useMemo(()=>data?displayPlan(data,width,height):[],[data,width,height]);
  if(error)return <><Alert severity="error" action={<Button onClick={()=>setAttempt(v=>v+1)}>Retry</Button>}>{error}</Alert>{timelapse}</>;
  if(!data||!source)return <Typography role="status">Loading archived regional comparison…</Typography>;
  return <section aria-label="Regional model predictions" className="spatial-prediction">
    <div className="map-layout">
      <div className="regional-maps">
        <div className="regional-comparison" data-tour="overlays">
          {['prediction','reference'].map(field=>
            <Panel key={field} {...{data,target,field,style,strength,plan,width,height,source,selected}} onSelect={setSelected}/>
          )}
        </div>
        {timelapse}
      </div>
      <div className="map-controls">
        <Typography component="h3" fontWeight={800}>Regional comparison</Typography>
        <Typography variant="body2" color="text.secondary">
          {data.split==='test'?'Held-out test photo':data.split==='train'?'Training photo · in-sample agreement':`${data.split} photo`}
        </Typography>
        <div className="prediction-targets" data-tour="predictions">
          {Object.entries(names).map(([key,name])=>{
            const l=data.layers[key];
            return <button key={key} className={`prediction-target ${target===key?'active':''}`} aria-pressed={target===key} onClick={()=>setTarget(key)}>
              <span className="target-name">{name} <small>({units[key]})</small></span>
              <span className="regional-stat"><span>Predicted range</span><strong>{reading(l.prediction)}</strong></span>
              <span className="regional-stat"><span>Satellite range</span><strong>{reading(l.reference)}</strong></span>
              <span className="regional-stat"><span>Matched-region error</span><strong>{fmt(l.mape)}%</strong></span>
            </button>;
          })}
        </div>
        <Typography variant="caption" color="text.secondary">Error is the mean absolute percentage difference across {data.region_ids.length} matched regions.</Typography>
        <label className="region-picker">Inspect region
          <select aria-label="Inspect regional values" value={selected} onChange={e=>setSelected(Number(e.target.value))}>
            <option value={-1}>All regions</option>
            {data.region_ids.map((id,i)=><option key={id} value={i}>{id.split(':').slice(-2).join(', ')}</option>)}
          </select>
        </label>
        <div className="regional-styles">
          {[['texture','Photo texture'],['bands','Crisp color bands'],['regions','Original regions'],['photo','Photo only']].map(([key,label])=>
            <Button key={key} size="small" variant={style===key?'contained':'outlined'} aria-pressed={style===key} onClick={()=>setStyle(key)}>{label}</Button>
          )}
        </div>
        <Stack direction="row" sx={{alignItems:'center',gap:2}}>
          <Typography variant="caption">Color strength</Typography>
          <Slider size="small" aria-label="Regional overlay color strength" value={strength} onChange={(_,v)=>setStrength(v)} disabled={style==='photo'} sx={{flex:1}}/>
          <Typography variant="caption">{strength}%</Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary">
          {style==='photo' ? 'Original photograph without overlays.' :
            <>{names[target]} · Shared log scale. Click either map for paired readings.
              {style!=='regions' && ' Only the display colors are interpolated.'}</>}
        </Typography>
      </div>
    </div>
    <Button size="small" onClick={()=>downloadJSON(data,`${photo.id}-regional-results.json`)}>Export regional results</Button>
    <details><summary>Photo metadata</summary>{metadata}</details>
    <details><summary>Regional model provenance & export</summary><p>Frozen RGB and geographic/time regional regression from November 3, 2026. This archive contains training, validation, calibration and test photos. The split above belongs to this regional run. Agreement on training photos is not independent evaluation.</p><p>{data.display_method}</p><p>Coarse Mediterranean research model; fine-scale accuracy and geographic registration are not independently validated. Transparent areas were not assessed. Satellite time separation: {fmt(Math.abs(data.delta_minutes))} min.</p><p className="hash">Satellite: {data.granule}</p><p className="hash">{names[target]} checkpoint: {data.checkpoints[target]}</p><Button onClick={()=>downloadJSON(data,`${photo.id}-regional-results.json`)}>Export original regional values & provenance</Button></details>
  </section>;
}
