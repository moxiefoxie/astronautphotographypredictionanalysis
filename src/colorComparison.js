export function compareColor(values, rgba, metric = 'brightness') {
  if (rgba.length !== values.length * 4) throw new Error('Photo and prediction dimensions differ.');
  const color = new Float32Array(values.length).fill(NaN);
  let n=0, sx=0, sy=0, sxx=0, syy=0, sxy=0, xmin=Infinity, xmax=-Infinity, ymin=Infinity, ymax=-Infinity;
  for (let i=0;i<values.length;i++) {
    const x=values[i]; if (!Number.isFinite(x)) continue;
    const r=rgba[i*4]/255, g=rgba[i*4+1]/255, b=rgba[i*4+2]/255;
    const y=metric==='blueGreen' ? Math.log10((b+.02)/(g+.02)) : Math.max(r,g,b);
    color[i]=y; n++; sx+=x; sy+=y; sxx+=x*x; syy+=y*y; sxy+=x*y;
    xmin=Math.min(xmin,x); xmax=Math.max(xmax,x); ymin=Math.min(ymin,y); ymax=Math.max(ymax,y);
  }
  const den=Math.sqrt(Math.max(0,n*sxx-sx*sx)*Math.max(0,n*syy-sy*sy));
  return {color, count:n, predictionRange:[xmin,xmax], colorRange:[ymin,ymax],
    correlation:den>1e-10 ? Math.max(-1,Math.min(1,(n*sxy-sx*sy)/den)) : null};
}
export function normalize(value, range) {
  if (!Number.isFinite(value)) return null;
  return range[1]===range[0] ? .5 : Math.max(0,Math.min(1,(value-range[0])/(range[1]-range[0])));
}
