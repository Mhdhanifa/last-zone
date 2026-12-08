// Shared by server and browser: constants, map generation, collision, movement.
export const HALF = 200;
export const MAX_PLAYERS = 8;

export const WEAPONS = {
  pistol:  { name:'P9 Pistol', dmg:22, delay:.20, mag:15, reload:1.4, spread:.014, range:90,  auto:false, pellets:1, ammo:'9mm', color:0x555a63, len:.35 },
  smg:     { name:'Viper SMG', dmg:17, delay:.075,mag:32, reload:1.9, spread:.028, range:80,  auto:true,  pellets:1, ammo:'9mm', color:0x3a3f46, len:.55 },
  ar:      { name:'K-47 Rifle',dmg:27, delay:.115,mag:30, reload:2.3, spread:.016, range:180, auto:true,  pellets:1, ammo:'556', color:0x6b4a2b, len:.8 },
  shotgun: { name:'Breacher',  dmg:12, delay:.85, mag:6,  reload:2.7, spread:.065, range:45,  auto:false, pellets:9, ammo:'12g', color:0x2b2b2b, len:.75 },
  sniper:  { name:'Longshot',  dmg:82, delay:1.35,mag:5,  reload:3.0, spread:.002, range:350, auto:false, pellets:1, ammo:'762', color:0x374b2f, len:1.05 },
};
export const AMMO_PACK = { '9mm':45, '556':40, '12g':12, '762':10 };
// radius, seconds to wait, seconds to shrink, damage per second outside
export const ZONES = [
  { r:140, wait:55, shrink:30, dps:1 },
  { r:75,  wait:30, shrink:25, dps:2 },
  { r:35,  wait:25, shrink:22, dps:4 },
  { r:12,  wait:20, shrink:20, dps:7 },
  { r:0,   wait:15, shrink:25, dps:11 },
];
export const TOWNS = [
  { name:'Old Market', x:0,    z:0,    n:7 },
  { name:'Rail Yard',  x:-115, z:-100, n:5 },
  { name:'Paddy Ville',x:110,  z:-110, n:5 },
  { name:'Quarry',     x:-110, z:110,  n:4 },
  { name:'Harbour',    x:115,  z:100,  n:5 },
];

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CELL = 16;
export function makeWorld(seed) {
  const R = rng(seed);
  const boxes = [], trees = [], spots = [], areas = [];
  const add = (x0,y0,z0,x1,y1,z1,color,kind) => { const b={x0,y0,z0,x1,y1,z1,color,kind}; boxes.push(b); return b; };
  const free = (x0,z0,x1,z1) => !areas.some(a => x0 < a[2] && x1 > a[0] && z0 < a[3] && z1 > a[1]);

  // A wall along one axis with openings: {at, w, y0, y1}
  function wall(axis, fixed, from, to, openings, color) {
    const T = .3, H = 3.2;
    const seg = (a,b,y0,y1) => {
      if (b - a < .05 || y1 - y0 < .05) return;
      if (axis === 'x') add(a,y0,fixed-T/2, b,y1,fixed+T/2, color,'wall');
      else add(fixed-T/2,y0,a, fixed+T/2,y1,b, color,'wall');
    };
    let cur = from;
    for (const o of openings.sort((p,q)=>p.at-q.at)) {
      const a = o.at - o.w/2, b = o.at + o.w/2;
      seg(cur,a,0,H); seg(a,b,0,o.y0); seg(a,b,o.y1,H); cur = b;
    }
    seg(cur,to,0,H);
  }

  const WALLS = [0xd9b38c, 0xc97b63, 0xe5d3b3, 0x9fb8ad, 0xb7a6c9];
  function house(cx,cz,w,d) {
    const x0=cx-w/2, x1=cx+w/2, z0=cz-d/2, z1=cz+d/2;
    const color = WALLS[Math.floor(R()*WALLS.length)];
    const door = at => ({ at, w:1.8, y0:0, y1:2.4 });
    const win = at => ({ at, w:1.5, y0:1.1, y1:2.2 });
    const sideDoor = R() < .5;
    wall('x', z0, x0, x1, [door(cx)], color);
    wall('x', z1, x0, x1, [door(cx - w/4), win(cx + w/4)], color);
    wall('z', x0, z0, z1, [sideDoor ? door(cz) : win(cz)], color);
    wall('z', x1, z0, z1, [win(cz)], color);
    add(x0-.4, 3.2, z0-.4, x1+.4, 3.5, z1+.4, 0x7a3f34, 'roof');
    add(x0, 0, z0, x1, .06, z1, 0x8d7b68, 'floor');
    spots.push({x:cx-w/4,z:cz-d/4},{x:cx+w/4,z:cz+d/4},{x:cx+w/4,z:cz-d/4});
    areas.push([x0-3,z0-3,x1+3,z1+3]);
  }

  for (const t of TOWNS) {
    let placed = 0;
    for (let i=0; i<200 && placed<t.n; i++) {
      const w = 8 + R()*5, d = 7 + R()*4;
      const x = t.x + (R()-.5)*64, z = t.z + (R()-.5)*64;
      if (!free(x-w/2-1,z-d/2-1,x+w/2+1,z+d/2+1)) continue;
      house(x,z,w,d); placed++;
    }
    for (let i=0; i<14; i++) {
      const x = t.x+(R()-.5)*74, z = t.z+(R()-.5)*74;
      if (!free(x-1.5,z-1.5,x+1.5,z+1.5)) continue;
      const h = R()<.3 ? 2.2 : 1.1;
      add(x-.7,0,z-.7, x+.7,h,z+.7, 0xa8793f, 'crate');
      if (R()<.5) spots.push({x:x+1.4,z});
    }
    for (let i=0; i<3; i++) {
      const x = t.x+(R()-.5)*70, z = t.z+(R()-.5)*70, along = R()<.5;
      const hx = along?3.2:1.3, hz = along?1.3:3.2;
      if (!free(x-hx,z-hz,x+hx,z+hz)) continue;
      add(x-hx,0,z-hz, x+hx,2.6,z+hz, [0x2f6f8f,0xb5462f,0x4f7a3a][i], 'container');
      areas.push([x-hx,z-hz,x+hx,z+hz]);
    }
  }
  // wilderness
  for (let i=0; i<520; i++) {
    const x=(R()-.5)*HALF*1.94, z=(R()-.5)*HALF*1.94;
    if (!free(x-1,z-1,x+1,z+1)) continue;
    if (i % 4 === 0) {
      const s = .8 + R()*1.8, h = .7 + R()*1.8;
      add(x-s,0,z-s*.8, x+s,h,z+s*.8, 0x8a8f94, 'rock');
      if (R()<.12) spots.push({x:x+s+1,z});
    } else {
      const h = 4 + R()*3;
      add(x-.35,0,z-.35, x+.35,h,z+.35, 0x6e4b2a, 'trunk');
      trees.push({x,z,h,s:1.6+R()*1.2});
    }
  }
  for (let i=0; i<30; i++) {
    const x=(R()-.5)*HALF*1.7, z=(R()-.5)*HALF*1.7;
    if (free(x-1,z-1,x+1,z+1)) spots.push({x,z});
  }

  const grid = new Map();
  boxes.forEach((b,i) => {
    b.id = i;
    for (let gx=Math.floor(b.x0/CELL); gx<=Math.floor(b.x1/CELL); gx++)
      for (let gz=Math.floor(b.z0/CELL); gz<=Math.floor(b.z1/CELL); gz++) {
        const k = gx*1000+gz; if (!grid.has(k)) grid.set(k,[]); grid.get(k).push(b);
      }
  });
  const near = (x0,z0,x1,z1) => {
    const out = new Set();
    for (let gx=Math.floor(x0/CELL); gx<=Math.floor(x1/CELL); gx++)
      for (let gz=Math.floor(z0/CELL); gz<=Math.floor(z1/CELL); gz++)
        for (const b of grid.get(gx*1000+gz) || []) out.add(b);
    return out;
  };
  return { seed, boxes, trees, spots, near };
}

// Distance along a ray to a box, or Infinity
export function rayBox(o, d, b) {
  let t0 = 0, t1 = Infinity;
  for (const [k,lo,hi] of [['x',b.x0,b.x1],['y',b.y0,b.y1],['z',b.z0,b.z1]]) {
    if (Math.abs(d[k]) < 1e-9) { if (o[k] < lo || o[k] > hi) return Infinity; continue; }
    let a = (lo-o[k])/d[k], c = (hi-o[k])/d[k];
    if (a > c) { const s=a; a=c; c=s; }
    if (a > t0) t0 = a;
    if (c < t1) t1 = c;
    if (t0 > t1) return Infinity;
  }
  return t0;
}

export function rayWorld(world, o, d, max) {
  let best = max;
  // walk the ray in chunks so only nearby grid cells are tested
  for (let s=0; s<max && s<best; s+=24) {
    const e = Math.min(max, s+24);
    const ax=o.x+d.x*s, bx=o.x+d.x*e, az=o.z+d.z*s, bz=o.z+d.z*e;
    for (const b of world.near(Math.min(ax,bx),Math.min(az,bz),Math.max(ax,bx),Math.max(az,bz))) {
      if (b.kind === 'floor') continue;
      const t = rayBox(o,d,b); if (t < best) best = t;
    }
  }
  if (d.y < -1e-6) { const t = -o.y/d.y; if (t < best) best = t; }
  return best;
}

// Ray against a standing or crouching soldier. Returns {t, head} or null.
export function rayPlayer(o, d, p, crouch, max) {
  const hy = p.y + (crouch ? 1.12 : 1.62);
  const ox=o.x-p.x, oy=o.y-hy, oz=o.z-p.z;
  const b = ox*d.x+oy*d.y+oz*d.z, c = ox*ox+oy*oy+oz*oz - .24*.24;
  const disc = b*b-c;
  if (disc > 0) { const t = -b-Math.sqrt(disc); if (t>0 && t<max) return {t,head:true}; }
  const t = rayBox(o,d,{x0:p.x-.38,y0:p.y,z0:p.z-.38,x1:p.x+.38,y1:p.y+(crouch?.95:1.45),z1:p.z+.38});
  return t < max ? {t,head:false} : null;
}

export const BTN = { SPRINT:1, CROUCH:2, JUMP:4 };
const RAD = .4;
const overlaps = (b,x,y,z,h) => x+RAD>b.x0 && x-RAD<b.x1 && z+RAD>b.z0 && z-RAD<b.z1 && y+h>b.y0 && y<b.y1;

// p: {x,y,z,vy,mode,ground,crouch}; mode is 'plane' | 'fall' | 'chute' | 'ground'
export function stepPlayer(world, p, inp, dt) {
  if (p.mode === 'plane') return;
  let mx = inp.mx, mz = inp.mz;
  const len = Math.hypot(mx,mz); if (len > 1) { mx/=len; mz/=len; }
  const s = Math.sin(inp.yaw), c = Math.cos(inp.yaw);
  const dx = mx*c - mz*s, dz = -mx*s - mz*c;
  const clamp = v => Math.max(-HALF+1, Math.min(HALF-1, v));
  const air = p.mode !== 'ground';
  let speed;
  if (air) {
    speed = p.mode === 'fall' ? 24 : 13;
    p.vy = p.mode === 'fall' ? -28 : -8;
    p.crouch = false;
    if (p.mode === 'fall' && p.y < 40) p.mode = 'chute';
  } else {
    p.crouch = !!(inp.b & BTN.CROUCH);
    if (!p.crouch) { // stay crouched if there is no headroom
      for (const b of world.near(p.x-RAD,p.z-RAD,p.x+RAD,p.z+RAD))
        if (b.y0 > p.y+1 && overlaps(b,p.x,p.y,p.z,1.75)) p.crouch = true;
    }
    speed = p.crouch ? 2.6 : (inp.b & BTN.SPRINT) && mz > .3 ? 8 : 5;
    if ((inp.b & BTN.JUMP) && p.ground && !p.crouch) p.vy = 6.4;
    p.vy -= 18*dt;
  }
  const h = p.crouch ? 1.2 : 1.75;
  for (const axis of ['x','z']) {
    const move = (axis==='x'?dx:dz)*speed*dt;
    if (!move) continue;
    const next = clamp(p[axis]+move);
    const nx = axis==='x'?next:p.x, nz = axis==='z'?next:p.z;
    let hit = null;
    for (const b of world.near(nx-RAD,nz-RAD,nx+RAD,nz+RAD))
      if (b.kind!=='floor' && overlaps(b,nx,p.y,nz,h) && (!hit || b.y1>hit.y1)) hit = b;
    if (!hit) p[axis] = next;
    else if (!air && p.ground && hit.y1 - p.y <= .45) { p.y = hit.y1; p[axis] = next; }
  }
  let ny = p.y + p.vy*dt;
  p.ground = false;
  for (const b of world.near(p.x-RAD,p.z-RAD,p.x+RAD,p.z+RAD)) {
    if (b.kind==='floor' || !(p.x+RAD>b.x0 && p.x-RAD<b.x1 && p.z+RAD>b.z0 && p.z-RAD<b.z1)) continue;
    if (p.vy <= 0 && p.y >= b.y1-.01 && ny <= b.y1) { ny = b.y1; p.vy = 0; p.ground = true; }
    else if (p.vy > 0 && p.y+h <= b.y0+.01 && ny+h >= b.y0) { ny = b.y0-h; p.vy = 0; }
  }
  if (ny <= 0) { ny = 0; p.vy = 0; p.ground = true; }
  p.y = ny;
  if (air && p.ground) p.mode = 'ground';
}
