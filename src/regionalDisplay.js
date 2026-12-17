// The archive stores log10 regional means. Read the source arrays, never the display colors.
export function regionalReadout(values, selected = -1) {
  if (selected >= 0) return 10 ** values[selected];
  return [10 ** Math.min(...values), 10 ** Math.max(...values)];
}

// Display interpolation only. Metrics and exports always use the frozen regional values.
export function regionAt(data, x, y) {
  return data.bounds.findIndex(([l,t,r,b]) => x >= l && x < r && y >= t && y < b);
}
export function interpolationAt(data, x, y) {
  for (const triangle of data.triangles) {
    const [a,b,c]=triangle.map(i=>data.points[i]);
    const d=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);
    const u=((b[1]-c[1])*(x-c[0])+(c[0]-b[0])*(y-c[1]))/d;
    const v=((c[1]-a[1])*(x-c[0])+(a[0]-c[0])*(y-c[1]))/d;
    if(u>=-1e-9 && v>=-1e-9 && u+v<=1+1e-9) return {indices:triangle,weights:[u,v,1-u-v]};
  }
  let nearest=0, distance=Infinity;
  data.points.forEach(([px,py],i)=>{const d=(x-px)**2+(y-py)**2;if(d<distance){distance=d;nearest=i;}});
  return {indices:[nearest],weights:[1]};
}
export function interpolated(values, sample) {
  return sample.indices.reduce((sum,i,j)=>sum+values[i]*sample.weights[j],0);
}
export function tintPixel(rgb,color,strength=.75) {
  const weights=[.2126,.7152,.0722];
  const Y=rgb.reduce((s,v,i)=>s+v*weights[i],0), cy=color.reduce((s,v,i)=>s+v*weights[i],0);
  const chroma=rgb.map((v,i)=>(1-strength)*(v-Y)+strength*(color[i]-cy));
  const factor=Math.min(1,...chroma.map(c=>c>0?(1-Y)/c:c<0?-Y/c:Infinity));
  return chroma.map(c=>Math.max(0,Math.min(1,Y+factor*c)));
}
export function sharedRegionalRange(layer) {
  const values=[...layer.prediction,...layer.reference];
  const low=Math.min(...values), high=Math.max(...values);
  return [low,Math.max(high,low+.001)];
}
export function displayPlan(data,width,height) {
  const support=new Uint8Array(data.width*data.height);
  for(let i=0;i<data.support_spans.length;i+=2) support.fill(1,data.support_spans[i],data.support_spans[i+1]);
  const plan=[];
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const nx=(x+.5)/width,ny=(y+.5)/height;
    if(!support[Math.floor(ny*data.height)*data.width+Math.floor(nx*data.width)])continue;
    const region=regionAt(data,nx,ny);if(region<0)continue;
    plan.push({pixel:y*width+x,region,...interpolationAt(data,nx,ny)});
  }
  return plan;
}
