// All sounds are synthesised, so there are no files to download.
let ctx, master, noise;
export let muted = false;
export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
  ctx = new AC(); master = ctx.createGain(); master.gain.value = .5; master.connect(ctx.destination);
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noise.getChannelData(0); for (let i=0;i<d.length;i++) d[i] = Math.random()*2-1;
}
export function toggleMute() { muted = !muted; if (master) master.gain.value = muted?0:.5; return muted; }

function out(vol, pan) {
  const g = ctx.createGain(); g.gain.value = vol;
  if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; g.connect(p); p.connect(master); }
  else g.connect(master);
  return g;
}
function burst(freq, dur, vol, pan, type='lowpass') {
  const s = ctx.createBufferSource(); s.buffer = noise;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
  const g = out(vol, pan); g.gain.setValueAtTime(vol, ctx.currentTime); g.gain.exponentialRampToValueAtTime(.001, ctx.currentTime+dur);
  s.connect(f); f.connect(g); s.start(0, Math.random()*.5); s.stop(ctx.currentTime+dur);
}
function tone(f0, f1, dur, vol, pan=0, type='sine') {
  const o = ctx.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f0, ctx.currentTime); o.frequency.exponentialRampToValueAtTime(f1, ctx.currentTime+dur);
  const g = out(vol, pan); g.gain.setValueAtTime(vol, ctx.currentTime); g.gain.exponentialRampToValueAtTime(.001, ctx.currentTime+dur);
  o.connect(g); o.start(); o.stop(ctx.currentTime+dur);
}
const GUN = { pistol:[1800,.14,.7], smg:[2200,.1,.55], ar:[1400,.18,.8], shotgun:[800,.35,1], sniper:[1000,.5,1] };
export function sfx(name, { vol=1, pan=0, w }={}) {
  if (!ctx || muted || vol < .02) return;
  if (name === 'shot') { const [f,d,v] = GUN[w]||GUN.ar; burst(f*(.4+.6*vol), d, v*vol, pan); tone(150,45,d*.7,v*vol*.6,pan,'triangle'); }
  else if (name === 'boom') { burst(500, 1.1, 1.4*vol, pan); tone(90,25,.8,vol,pan); }
  else if (name === 'step') burst(500, .07, .16*vol, pan);
  else if (name === 'hit') tone(1300,900,.06,.25,0,'square');
  else if (name === 'head') { tone(2100,1500,.12,.3,0,'square'); tone(900,700,.1,.2); }
  else if (name === 'hurt') { tone(220,80,.18,.5,0,'sawtooth'); }
  else if (name === 'pick') tone(600,1100,.09,.18);
  else if (name === 'reload') { burst(3000,.05,.3,0,'highpass'); setTimeout(()=>burst(2500,.06,.3,0,'highpass'),350); }
  else if (name === 'empty') burst(4000,.03,.25,0,'highpass');
  else if (name === 'kill') { tone(500,500,.1,.25,0,'triangle'); setTimeout(()=>tone(760,760,.18,.25,0,'triangle'),90); }
  else if (name === 'alarm') { tone(440,660,.5,.2); }
  else if (name === 'win') [523,659,784,1047].forEach((f,i)=>setTimeout(()=>tone(f,f,.35,.3,0,'triangle'),i*140));
}
