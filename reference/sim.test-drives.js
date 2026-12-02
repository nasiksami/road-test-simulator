const Sim = require('./sim.js'); const W = Sim.W;
function run(seed, mode){
  const s = Sim.create(seed); Sim.start(s); const dt=1/60; let waited=0;
  for(let i=0;i<60*400 && s.phase==='driving';i++){
    const c=s.car, kmh=Math.abs(c.v)*3.6, fz=c.z-2.2*Math.cos(c.h);
    const inp={throttle:0,brake:0,steer:0,lookL:false,lookR:false};
    if(mode==='reckless'){ inp.throttle=1; Sim.step(s,inp,dt); continue; }
    if(mode==='rolling'){ // slow to ~6 km/h at the line, no stop, no checks
      let target = (fz>W.stopLine && fz<W.stopLine+25)?6:(c.z<W.schoolStart+25&&c.z>W.schoolEnd?28:45);
      if(c.z<-118) target = 0;
      if(kmh<target-1) inp.throttle=.6; else if(kmh>target+1) inp.brake=.6;
      inp.steer = Math.max(-1,Math.min(1,(1.75-c.x)*0.25 - c.h*2));
      Sim.step(s,inp,dt); continue; }
    // careful driver
    if(s.t<1.0){ if(s.signal!==-1) Sim.setSignal(s,-1); inp.lookL=true; inp.brake=1; Sim.step(s,inp,dt); continue; }
    let target=45, laneX=1.75;
    if(c.z<W.schoolStart+30 && c.z>W.schoolEnd) target=27;
    if(s.stop.state!=='done'){
      const d=fz-(W.stopLine+0.8);
      if(d<35) target=Math.max(0,Math.min(45, Math.sqrt(2*2.5*Math.max(d,0))*3.6));
      if(d<0.6){ target=0;
        if(kmh<0.1){ waited+=dt;
          const pedClear=!Sim.pedRelevant(s.ped);
          const aiClear=s.ai.every(o=>{const ahead=(0-o.x)*o.dir; return ahead<-8||ahead>95;});
          if(waited>1 && pedClear && aiClear) s._go=true; } }
      if(s._go) target=30;
    } else if(Math.abs(c.z)<8){ // crossing: keep watching peds already handled
      target=30;
    }
    if(c.z<W.schoolEnd-2){ if(s.signal!==1) Sim.setSignal(s,1); inp.lookR = c.z>-120; laneX=2.45;
      const d=c.z-(-136); target=Math.max(0,Math.min(30,Math.sqrt(2*2*Math.max(d,0))*3.6)); if(d<0.5) target=0; }
    if(target===0) inp.brake=1; else if(kmh<target-1) inp.throttle=.7; else if(kmh>target+1.5) inp.brake=.5;
    inp.steer=Math.max(-1,Math.min(1,(laneX-c.x)*0.25 - c.h*2));
    Sim.step(s,inp,dt);
  }
  return s;
}
for(const mode of ['careful','rolling','reckless']) for(const seed of [1,2,3,4,5,6]){
  const s=run(seed,mode);
  console.log(mode,seed,'t='+s.t.toFixed(0),s.outcome,'pass='+s.passed,'pts='+s.points,'z='+s.car.z.toFixed(1),'x='+s.car.x.toFixed(2), JSON.stringify(s.events.map(e=>e.label+':'+e.pts)));
}
