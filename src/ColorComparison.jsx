import React, {useEffect, useRef, useState} from 'react';
import {Alert, Button, MenuItem, TextField, Typography} from '@mui/material';
import {compareColor, normalize} from './colorComparison';
import {downloadJSON} from './api';

export default function ColorComparison({photo, entry, layer}) {
  const [metric,setMetric]=useState('brightness'), [summary,setSummary]=useState(null), [error,setError]=useState('');
  const chl=useRef(null), color=useRef(null), rgb=useRef(null), scatter=useRef(null);
  useEffect(()=>{
    let cancelled=false; setSummary(null); setError('');
    if (!layer) return;
    const image=new Image(); image.crossOrigin='anonymous';
    image.onerror=()=>{if(!cancelled)setError('The photograph could not be read for color comparison.');};
    image.onload=()=>{
      if(cancelled) return;
      try {
        if(image.naturalWidth!==entry.width || image.naturalHeight!==entry.height) throw new Error('Photo dimensions do not match the prediction grid.');
        const context=rgb.current.getContext('2d',{willReadFrequently:true}); context.drawImage(image,0,0);
        const pixels=context.getImageData(0,0,entry.width,entry.height);
        const result=compareColor(layer.values,pixels.data,metric);
        const left=chl.current.getContext('2d'), right=color.current.getContext('2d');
        const a=left.createImageData(entry.width,entry.height), b=right.createImageData(entry.width,entry.height);
        for(let i=0;i<layer.values.length;i++) {
          const x=normalize(layer.values[i],result.predictionRange), y=normalize(result.color[i],result.colorRange);
          if(x===null){pixels.data[i*4+3]=0;continue;}
          // Identical grayscale permits direct spatial comparison of normalized values.
          for(let c=0;c<3;c++){a.data[4*i+c]=Math.round(x*255);b.data[4*i+c]=Math.round(y*255);}
          a.data[4*i+3]=255;b.data[4*i+3]=255;
        }
        left.putImageData(a,0,0);right.putImageData(b,0,0);context.putImageData(pixels,0,0);
        const ctx=scatter.current.getContext('2d');ctx.clearRect(0,0,320,220);
        ctx.strokeStyle='#8b98a8';ctx.strokeRect(25,10,280,185);
        ctx.fillStyle='#526075';ctx.font='12px sans-serif';ctx.fillText('0',12,199);ctx.fillText('1',12,18);ctx.fillText('0',23,212);ctx.fillText('1',299,212);
        ctx.fillStyle='rgba(23,105,224,.3)';
        const stride=Math.max(1,Math.ceil(result.count/2000));let valid=0;
        for(let i=0;i<layer.values.length;i++){
          if(!Number.isFinite(layer.values[i]) || valid++%stride)continue;
          const x=normalize(result.color[i],result.colorRange),y=normalize(layer.values[i],result.predictionRange);
          ctx.fillRect(25+x*280,10+(1-y)*185,2,2);
        }
        const {color:_,...stats}=result;setSummary(stats);
      } catch(e){setError(e.message);}
    };
    image.src=entry.assets.photo;
    return()=>{cancelled=true;image.onload=null;image.onerror=null;};
  },[entry,layer,metric]);
  return <section className="color-comparison" aria-label="Chlorophyll and photo color comparison">
    <Typography component="h3" variant="subtitle1" fontWeight={800}>Log-chlorophyll versus photo brightness & color</Typography>
    <Typography variant="body2" color="text.secondary">Compare the existing prediction with the same photograph pixels. Each measurement is min–max normalized to 0–1 within this photo’s assessed-water mask. Dark = low; light = high. This reveals shared patterns, not independent evidence of chlorophyll accuracy.</Typography>
    <TextField select size="small" label="Photo measurement" value={metric} onChange={e=>setMetric(e.target.value)} sx={{my:2,minWidth:260}}><MenuItem value="brightness">Brightness · max(R, G, B)</MenuItem><MenuItem value="blueGreen">Color · log blue/green ratio</MenuItem></TextField>
    {error && <Alert severity="warning">{error}</Alert>}
    {!layer && <Typography role="status">Waiting for the existing chlorophyll prediction map…</Typography>}
    <div className="color-comparison-panels" style={{display:summary?'grid':'none'}}>
      {[[chl,'Normalized log₁₀ chlorophyll'],[color,metric==='brightness'?'Normalized photo brightness':'Normalized log₁₀((B + .02)/(G + .02))'],[rgb,'Photograph · same water mask']].map(([ref,label])=><figure key={label}><figcaption>{label}</figcaption><canvas ref={ref} width={entry.width} height={entry.height} aria-label={label}/></figure>)}
    </div>
    <div style={{display:summary?'block':'none'}}><canvas ref={scatter} width="320" height="220" aria-label="Scatterplot: normalized photo measurement on x axis; normalized log chlorophyll on y axis"/><Typography variant="caption" display="block">Scatter: photo measurement →; log-chlorophyll ↑. Up to 2,000 evenly sampled valid pixels.</Typography></div>
    {summary&&<><Typography variant="body2">{summary.count.toLocaleString()} assessed pixels · Pearson r = {summary.correlation==null?'undefined (constant layer)':summary.correlation.toFixed(3)}. Adjacent pixels are not independent; this is a descriptive within-photo association.</Typography>
    <details><summary>Normalization, source values & export</summary><p>Normalized value = (value − minimum)/(maximum − minimum); a constant layer displays at 0.5. Chlorophyll uses existing log₁₀(mg/m³) predictions. RGB comes from the displayed JPEG on a 0–1 scale, with no radiometric or atmospheric correction. Both panels exclude exactly the same pixels. Each photo has its own scale, so normalized brightness cannot compare absolute concentrations across photos.</p><p>Log₁₀ chlorophyll range: {summary.predictionRange.map(x=>x.toFixed(4)).join(' to ')}. Photo measurement range: {summary.colorRange.map(x=>x.toFixed(4)).join(' to ')}. Empty pixels remain missing, never zero.</p><Button size="small" onClick={()=>downloadJSON({schema:'appa-color-comparison-v1',photo_id:photo.id,checkpoint_sha256:entry.checkpoint_sha256,prediction_values_sha256:entry.prediction_values_sha256,photo_url:entry.assets.photo,metric,normalization:'per-photo min-max over finite chlorophyll pixels; constant = 0.5',rgb_scale:'JPEG channels / 255',color_formula:metric==='brightness'?'max(R,G,B)':'log10((B+0.02)/(G+0.02))',...summary},`${photo.id}-color-comparison.json`)}>Export comparison summary</Button></details></>}
  </section>;
}
