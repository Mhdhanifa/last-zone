// The authoritative match. Runs inside the Node server, and in the browser for practice mode.
import { HALF, MAX_PLAYERS, WEAPONS, AMMO_PACK, ZONES, makeWorld, stepPlayer, rayWorld, rayPlayer, BTN } from './world.js';

const BOT_NAMES = ['Arjun','Kavin','Ravi','Surya','Vikram','Deepa','Nila','Karthik','Meena','Ajay'];
const COLORS = [0xff5a5f,0x2ec4b6,0xffbf00,0x6a7bff,0xff8c42,0xb15eff,0x5fd35f,0xff6fb5];
const clean = s => String(s ?? '').replace(/[<>&"'`]/g,'').trim().slice(0,14);
const vec = d => Array.isArray(d) && d.length===3 && d.every(Number.isFinite);
const num = (v,lo,hi,d=0) => Number.isFinite(v) ? Math.max(lo,Math.min(hi,v)) : d;

export class Room {
  constructor(code, opts={}) {
    this.code = code; this.players = new Map(); this.nextId = 1; this.host = 0;
    this.phase = 'lobby'; this.time = 0; this.mode = 'solo'; this.bots = true; this.level = 'normal';
    this.rand = opts.rand || Math.random;
  }
  get humans() { return [...this.players.values()].filter(p=>!p.bot); }

  join(send, name) {
    if (this.humans.length >= MAX_PLAYERS) return 0;
    const id = this.nextId++;
    const used = new Set(this.humans.map(p=>p.color));
    this.players.set(id, { id, send, bot:false, name:clean(name)||'Player'+id, color:COLORS.find(c=>!used.has(c))||COLORS[0],
      team:this.humans.length%2, alive:false, spectator:true, kills:0 });
    if (!this.host) this.host = id;
    send({ t:'welcome', id, code:this.code });
    if (this.phase === 'playing') send(this.startMsg(id));
    this.lobby();
    return id;
  }
  leave(id) {
    const p = this.players.get(id); if (!p) return;
    if (this.phase === 'playing' && p.alive) this.kill(p, null, 'left');
    this.players.delete(id);
    if (this.host === id) this.host = this.humans[0]?.id || 0;
    this.lobby();
  }
  lobby() {
    this.broadcast({ t:'lobby', host:this.host, mode:this.mode, bots:this.bots, level:this.level, phase:this.phase,
      players:this.humans.map(p=>({id:p.id,name:p.name,color:p.color,team:p.team})) });
  }
  broadcast(m) { for (const p of this.players.values()) if (!p.bot) p.send(m); }

  handle(id, m) {
    const p = this.players.get(id); if (!p || !m) return;
    if (m.t === 'ping') return p.send({t:'pong', c:m.c});
    if (m.t === 'chat') { const text = clean(String(m.text).slice(0,60)); if (text) this.broadcast({t:'chat',name:p.name,text}); return; }
    if (m.t === 'team' && this.phase!=='playing') { p.team = p.team?0:1; return this.lobby(); }
    if (id === this.host && this.phase !== 'playing') {
      if (m.t === 'config') {
        if (['solo','teams'].includes(m.mode)) this.mode = m.mode;
        if (['easy','normal','hard'].includes(m.level)) this.level = m.level;
        if (typeof m.bots === 'boolean') this.bots = m.bots;
        return this.lobby();
      }
      if (m.t === 'start') return this.start();
    }
    if (this.phase !== 'playing' || !p.alive) return;
    if (m.t === 'in') this.input(p, m);
    else if (m.t === 'fire') this.fire(p, m.d, m.rt);
    else if (m.t === 'reload') this.reload(p);
    else if (m.t === 'slot') { const i = m.i|0; if (p.slots[i] && i !== p.cur) { p.cur = i; p.reloading = 0; p.healing = null; p.nextShot = this.time+.3; } }
    else if (m.t === 'use') this.use(p);
    else if (m.t === 'heal') this.heal(p);
    else if (m.t === 'nade') this.throwNade(p, m.d);
    else if (m.t === 'jump' && p.mode === 'plane') this.jumpOut(p);
  }

  start() {
    for (const p of [...this.players.values()]) if (p.bot) this.players.delete(p.id);
    const n = this.humans.length;
    if (this.bots) {
      const names = [...BOT_NAMES];
      for (let i=n; i<MAX_PLAYERS; i++) {
        const id = this.nextId++;
        const name = names.splice(Math.floor(this.rand()*names.length),1)[0] + ' (bot)';
        const used = new Set([...this.players.values()].map(p=>p.color));
        const t0 = [...this.players.values()].filter(p=>p.team===0).length;
        this.players.set(id, { id, bot:true, name, color:COLORS.find(c=>!used.has(c))||COLORS[i], team:t0<4?0:1 });
      }
    }
    if (this.players.size < 2) { this.broadcast({t:'notice',text:'Need at least 2 players. Turn bots on or invite a friend.'}); return; }
    if (this.mode==='teams' && new Set([...this.players.values()].map(p=>p.team)).size<2) {
      this.broadcast({t:'notice',text:'Both teams need at least one player.'}); return; }
    this.seed = Math.floor(this.rand()*1e9);
    this.world = makeWorld(this.seed);
    this.time = 0; this.phase = 'playing'; this.endAt = 0;
    this.events = []; this.nades = []; this.history = []; this.snapAcc = 0;
    const a = this.rand()*Math.PI*2;
    this.plane = { x0:-Math.cos(a)*175, z0:-Math.sin(a)*175, x1:Math.cos(a)*175, z1:Math.sin(a)*175, y:110, dur:20 };
    this.zone = { x:0, z:0, r:290, fx:0, fz:0, fr:290, nx:0, nz:0, nr:290, stage:-1, timer:0, shrinking:false, dps:1 };
    this.nextZone();
    this.loot = new Map(); this.lootId = 1;
    this.spawnLoot();
    for (const p of this.players.values()) Object.assign(p, {
      alive:true, spectator:false, mode:'plane', x:this.plane.x0, y:this.plane.y, z:this.plane.z0, vy:0, ground:false, crouch:false,
      yaw:0, pitch:0, hp:100, vest:0, helmet:0, slots:[null,null], cur:0, ammo:{'9mm':0,'556':0,'12g':0,'762':0},
      heals:{bandage:0,medkit:0}, nades:0, kills:0, damage:0, reloading:0, healing:null, nextShot:0, nextNade:0,
      seq:0, budget:.2, lastInput:0, moving:0, ai:p.bot?this.newAI():null });
    for (const p of this.humans) p.send(this.startMsg(p.id));
    this.lobby();
  }
  startMsg() {
    return { t:'start', seed:this.seed, mode:this.mode, plane:this.plane, time:this.time,
      roster:[...this.players.values()].map(p=>({id:p.id,name:p.name,color:p.color,team:p.team,bot:p.bot})),
      loot:[...this.loot.values()] };
  }

  addLoot(kind, x, z, extra={}, announce=true, y=0) {
    const item = { id:this.lootId++, kind, x:+x.toFixed(2), y, z:+z.toFixed(2), ...extra };
    this.loot.set(item.id, item);
    if (announce) this.events.push({e:'loot', item});
    return item;
  }
  removeLoot(id) { this.loot.delete(id); this.events.push({e:'unloot', id}); }
  spawnLoot() {
    const R = this.rand;
    for (const s of this.world.spots) {
      const r = R();
      if (r < .48) {
        const k = R(), w = k<.22?'pistol':k<.45?'smg':k<.72?'ar':k<.87?'shotgun':'sniper';
        this.addLoot('weapon', s.x, s.z, {w, mag:WEAPONS[w].mag}, false);
        this.addLoot('ammo', s.x+.8, s.z+.3, {a:WEAPONS[w].ammo}, false);
      } else if (r < .58) this.addLoot('vest', s.x, s.z, {lvl:R()<.7?1:2}, false);
      else if (r < .66) this.addLoot('helmet', s.x, s.z, {lvl:R()<.7?1:2}, false);
      else if (r < .76) this.addLoot('medkit', s.x, s.z, {}, false);
      else if (r < .90) this.addLoot('bandage', s.x, s.z, {}, false);
      else if (r < .96) this.addLoot('nade', s.x, s.z, {}, false);
    }
  }

  // Pick up one item. Weapons only replace a held weapon when `swap` is true.
  take(p, it, swap) {
    if (it.kind === 'weapon') {
      let i = p.slots.findIndex(s=>!s);
      if (p.slots.some(s=>s && s.w===it.w) && !swap) return false;
      if (i < 0) {
        if (!swap) return false;
        i = p.cur; const old = p.slots[i];
        this.addLoot('weapon', p.x, p.z, {w:old.w, mag:old.mag}, true, p.y);
      }
      const wasEmpty = !p.slots[p.cur];
      p.slots[i] = { w:it.w, mag:it.mag };
      if (swap || wasEmpty) { p.cur = i; p.reloading = 0; }
      const a = WEAPONS[it.w].ammo; if (p.ammo[a] === 0) p.ammo[a] = WEAPONS[it.w].mag;
    } else if (it.kind === 'ammo') {
      if (p.ammo[it.a] >= 300) return false;
      p.ammo[it.a] += it.n || AMMO_PACK[it.a];
    } else if (it.kind === 'vest' || it.kind === 'helmet') {
      if (p[it.kind] >= it.lvl) return false;
      p[it.kind] = it.lvl;
    } else if (it.kind === 'medkit') { if (p.heals.medkit >= 3) return false; p.heals.medkit++; }
    else if (it.kind === 'bandage') { if (p.heals.bandage >= 8) return false; p.heals.bandage += 2; }
    else if (it.kind === 'nade') { if (p.nades >= 3) return false; p.nades++; }
    this.removeLoot(it.id);
    this.events.push({e:'pick', id:p.id, kind:it.kind, w:it.w});
    return true;
  }
  autoPick(p) {
    for (const it of this.loot.values())
      if (Math.abs(it.x-p.x)<1.4 && Math.abs(it.z-p.z)<1.4 && Math.abs(it.y-p.y)<1.5) this.take(p, it, false);
  }
  use(p) {
    let best=null, bd=2.6;
    for (const it of this.loot.values()) {
      const d = Math.hypot(it.x-p.x, it.y-p.y, it.z-p.z);
      if (it.kind==='weapon' && d<bd) { best=it; bd=d; }
    }
    if (best) this.take(p, best, true);
  }

  jumpOut(p) { p.mode = 'fall'; this.events.push({e:'jump', id:p.id}); }
  input(p, m) {
    const dt = Math.min(num(m.dt,0,.05), p.budget);
    p.seq = m.seq|0;
    p.yaw = num(m.yaw,-1e4,1e4); p.pitch = num(m.pitch,-1.5,1.5);
    if (dt <= 0) return;
    p.budget -= dt; p.lastInput = this.time;
    const inp = { mx:num(m.mx,-1,1), mz:num(m.mz,-1,1), yaw:p.yaw, b:m.b|0 };
    if (p.healing) inp.b &= ~BTN.SPRINT;
    p.moving = Math.hypot(inp.mx,inp.mz) > .1 ? ((inp.b&BTN.SPRINT)?2:1) : 0;
    stepPlayer(this.world, p, inp, dt);
  }

  reload(p) {
    const s = p.slots[p.cur]; if (!s || p.reloading) return;
    const W = WEAPONS[s.w];
    if (s.mag >= W.mag || p.ammo[W.ammo] <= 0) return;
    p.healing = null; p.reloading = this.time + W.reload;
    this.events.push({e:'reload', id:p.id});
  }
  heal(p) {
    if (p.healing || p.mode!=='ground') return;
    let kind = null;
    if (p.hp < 75 && p.heals.bandage) kind='bandage';
    if (p.heals.medkit && (p.hp < 50 || (!kind && p.hp<100))) kind='medkit';
    if (!kind) return;
    p.reloading = 0; p.healing = { kind, dur:kind==='medkit'?4:2, done:this.time+(kind==='medkit'?4:2) };
  }

  fire(p, d, rt) {
    const s = p.slots[p.cur];
    if (!s || p.mode!=='ground' || !vec(d)) return;
    const W = WEAPONS[s.w];
    if (p.reloading || this.time < p.nextShot - .04) return;
    if (s.mag <= 0) return this.reload(p);
    const len = Math.hypot(...d); if (!(len > .5 && len < 1.5)) return;
    s.mag--; p.nextShot = Math.max(this.time, p.nextShot) + W.delay; p.healing = null;
    const o = { x:p.x, y:p.y+(p.crouch?1.1:1.6), z:p.z };
    // lag compensation: look at the world as the shooter saw it
    const when = num(rt, this.time-.4, this.time, this.time);
    let past = this.history[this.history.length-1];
    for (let i=this.history.length-1; i>=0; i--) { past = this.history[i]; if (past.time <= when) break; }
    const hits = new Map(), ends = [];
    const spread = W.spread * (p.crouch?.6:1) * (p.moving===2?2.2:p.moving?1.4:1);
    for (let k=0; k<W.pellets; k++) {
      const j = () => (this.rand()-.5)*2*spread;
      let v = { x:d[0]/len+j(), y:d[1]/len+j(), z:d[2]/len+j() };
      const l = Math.hypot(v.x,v.y,v.z); v = { x:v.x/l, y:v.y/l, z:v.z/l };
      let dist = rayWorld(this.world, o, v, W.range), victim = null, head = false;
      for (const q of this.players.values()) {
        if (q === p || !q.alive || q.mode==='plane') continue;
        const pos = past?.p.get(q.id) || q;
        const h = rayPlayer(o, v, pos, pos.crouch, dist);
        if (h) { dist = h.t; victim = q; head = h.head; }
      }
      ends.push([+(o.x+v.x*dist).toFixed(2), +(o.y+v.y*dist).toFixed(2), +(o.z+v.z*dist).toFixed(2)]);
      if (victim && !this.friendly(p,victim)) {
        let dmg = W.dmg * (head ? (s.w==='sniper'?2.2:1.8) : 1);
        if (dist > W.range*.5) dmg *= .75;
        const h = hits.get(victim) || {dmg:0,head:false}; h.dmg += dmg; h.head ||= head; hits.set(victim,h);
      }
    }
    this.events.push({e:'shot', id:p.id, w:s.w, o:[o.x,o.y,o.z], ends});
    for (const [q,h] of hits) this.damage(q, h.dmg, p, h.head, s.w);
  }
  friendly(a,b) { return this.mode==='teams' && a!==b && a.team===b.team; }

  damage(q, dmg, by, head, w) {
    if (!q.alive) return;
    if (w !== 'zone') {
      const armor = head ? q.helmet : q.vest;
      dmg *= 1 - armor*.2;
    }
    dmg = Math.min(q.hp, dmg);
    q.hp -= dmg;
    if (by && by !== q) { by.damage += dmg; this.events.push({e:'hit', by:by.id, id:q.id, dmg:Math.round(dmg), head, from:[by.x,by.z]}); }
    if (q.ai && by && by!==q) { q.ai.alert = this.time+4; q.ai.target = by.id; }
    if (q.hp <= .001) this.kill(q, by, w, head);
  }
  kill(q, by, w, head=false) {
    q.alive = false; q.hp = 0; q.healing = null;
    if (by && by !== q) by.kills++;
    const place = this.aliveSides() + 1;
    this.events.push({e:'kill', id:q.id, by:by?.id||0, w, head, place});
    const drop = (kind,extra) => this.addLoot(kind, q.x+(this.rand()-.5)*1.8, q.z+(this.rand()-.5)*1.8, extra, true, q.ground?q.y:0);
    for (const s of q.slots) if (s) { drop('weapon',{w:s.w,mag:s.mag}); }
    for (const [a,n] of Object.entries(q.ammo)) if (n) drop('ammo',{a,n});
    if (q.vest) drop('vest',{lvl:q.vest});
    if (q.heals.medkit) drop('medkit',{});
    if (q.heals.bandage) drop('bandage',{});
  }
  aliveSides() {
    const alive = [...this.players.values()].filter(p=>p.alive);
    return this.mode==='teams' ? new Set(alive.map(p=>p.team)).size : alive.length;
  }

  throwNade(p, d) {
    if (!p.nades || p.mode!=='ground' || this.time < p.nextNade || !vec(d)) return;
    const len = Math.hypot(...d); if (!(len>.5 && len<1.5)) return;
    p.nades--; p.nextNade = this.time+1; p.healing = null;
    const n = { id:this.lootId++, by:p.id, x:p.x, y:p.y+1.5, z:p.z, vx:d[0]/len*20, vy:d[1]/len*20+4, vz:d[2]/len*20, t:2.4 };
    this.nades.push(n);
    this.events.push({e:'throw', id:p.id});
  }
  updateNades(dt) {
    for (const n of this.nades) {
      n.t -= dt; n.vy -= 18*dt;
      const sp = Math.hypot(n.vx,n.vy,n.vz);
      if (sp > .2) {
        const d = {x:n.vx/sp,y:n.vy/sp,z:n.vz/sp};
        const hit = rayWorld(this.world, n, d, sp*dt+.15);
        if (hit < sp*dt+.15) {
          // find the axis that is blocked and bounce off it
          for (const [a,va] of [['y','vy'],['x','vx'],['z','vz']]) {
            const one = {x:0,y:0,z:0}; one[a] = Math.sign(n[va]);
            if (one[a] && rayWorld(this.world, n, one, .4) < .4) n[va] *= -.4;
          }
          n.vx*=.7; n.vz*=.7;
        }
      }
      n.x+=n.vx*dt; n.y=Math.max(.12,n.y+n.vy*dt); n.z+=n.vz*dt;
      if (n.t <= 0) {
        this.events.push({e:'boom', x:n.x, y:n.y, z:n.z});
        const by = this.players.get(n.by);
        for (const q of this.players.values()) {
          if (!q.alive || q.mode==='plane') continue;
          const dx=q.x-n.x, dy=q.y+1-n.y, dz=q.z-n.z, dist=Math.hypot(dx,dy,dz);
          if (dist > 8) continue;
          const v = {x:dx/dist,y:dy/dist,z:dz/dist};
          if (rayWorld(this.world, {x:n.x,y:n.y+.3,z:n.z}, v, dist) < dist-.5) continue;
          if (by && this.friendly(by,q)) continue;
          this.damage(q, 120*(1-dist/8.5), by||null, false, 'grenade');
        }
      }
    }
    this.nades = this.nades.filter(n=>n.t>0);
  }

  nextZone() {
    const z = this.zone; z.stage++;
    const Z = ZONES[z.stage]; if (!Z) { z.timer = 9999; return; }
    const maxOff = Math.max(0, Math.min(z.r, HALF) - Z.r) * .8;
    const a = this.rand()*Math.PI*2, d = Math.sqrt(this.rand())*maxOff;
    z.nx = z.x+Math.cos(a)*d; z.nz = z.z+Math.sin(a)*d; z.nr = Z.r;
    z.timer = Z.wait; z.shrinking = false;
  }
  updateZone(dt) {
    const z = this.zone, Z = ZONES[z.stage];
    if (!Z) return;
    z.timer -= dt;
    if (z.shrinking) {
      const k = 1 - Math.max(0,z.timer)/Z.shrink;
      z.x = z.fx+(z.nx-z.fx)*k; z.z = z.fz+(z.nz-z.fz)*k; z.r = z.fr+(z.nr-z.fr)*k;
    }
    if (z.timer <= 0) {
      if (!z.shrinking) { z.shrinking = true; z.timer = Z.shrink; z.fx=z.x; z.fz=z.z; z.fr=z.r; z.dps=Z.dps; this.events.push({e:'zone'}); }
      else this.nextZone();
    }
  }

  newAI() {
    const skill = {easy:.35,normal:.6,hard:.9}[this.level];
    return { skill, think:0, jumpAt:2+this.rand()*14, dest:null, target:0, seen:0, alert:0, strafe:1, stuck:0, side:0, last:null, skip:new Map(), loot:0, lootT:0 };
  }
  bot(p, dt) {
    const ai = p.ai, R = this.rand;
    if (p.mode === 'plane') { if (this.time > ai.jumpAt) this.jumpOut(p); return; }
    let mx=0, mz=0, b=0;
    const inZoneR = Math.hypot(p.x-this.zone.nx, p.z-this.zone.nz);
    if (this.time > ai.think) {
      ai.think = this.time + .25 + R()*.15;
      // find the nearest visible enemy
      let best=null, bd = 45 + ai.skill*45;
      for (const q of this.players.values()) {
        if (q===p || !q.alive || q.mode!=='ground' || this.friendly(p,q)) continue;
        const dx=q.x-p.x, dy=q.y-p.y, dz=q.z-p.z, d=Math.hypot(dx,dy,dz);
        if (d >= bd) continue;
        const facing = (-Math.sin(p.yaw)*dx - Math.cos(p.yaw)*dz)/d;
        if (facing < .1 && d > 14 && !(ai.alert > this.time && ai.target===q.id)) continue;
        if (rayWorld(this.world, {x:p.x,y:p.y+1.6,z:p.z}, {x:dx/d,y:(dy-.4)/d,z:dz/d}, d) < d-.6) continue;
        best=q; bd=d;
      }
      if (best) { if (ai.target!==best.id || !ai.seen) ai.seen = this.time; ai.target = best.id; }
      else ai.seen = 0;
      if (R() < .25) ai.strafe = -ai.strafe;
      // choose where to walk
      ai.dest = null;
      const armed = p.slots.some(s=>s && (s.mag>0 || p.ammo[WEAPONS[s.w].ammo]>0));
      if (this.zone.nr < 250 && inZoneR > this.zone.nr*.8) ai.dest = {x:this.zone.nx, z:this.zone.nz};
      else {
        let item=null, id=90;
        for (const it of this.loot.values()) {
          if ((ai.skip.get(it.id)||0) > this.time || it.y > 1) continue;
          const want = it.kind==='weapon' ? (!p.slots[0] || !p.slots[1]) && !p.slots.some(s=>s&&s.w===it.w)
            : it.kind==='ammo' ? p.slots.some(s=>s&&WEAPONS[s.w].ammo===it.a) && p.ammo[it.a]<60
            : it.kind==='vest'||it.kind==='helmet' ? p[it.kind]<it.lvl : it.kind==='medkit' ? p.heals.medkit<1 : false;
          if (!want) continue;
          const d = Math.hypot(it.x-p.x,it.z-p.z); if (d<id) { id=d; item=it; }
        }
        if (item) {
          if (ai.loot !== item.id) { ai.loot = item.id; ai.lootT = this.time; }
          else if (this.time - ai.lootT > 9) ai.skip.set(item.id, this.time+40);
          ai.dest = item;
        } else if (armed) {
          // hunt: head towards another survivor, loosely
          let q=null, d=1e9;
          for (const o of this.players.values()) if (o!==p && o.alive && !this.friendly(p,o)) {
            const dd = Math.hypot(o.x-p.x,o.z-p.z); if (dd<d) { d=dd; q=o; } }
          if (q) ai.dest = {x:q.x, z:q.z};
        }
        if (!ai.dest) ai.dest = {x:this.zone.nx, z:this.zone.nz};
      }
      if (p.hp < 55 && !ai.seen) this.heal(p);
      // keep the loaded weapon in hand
      const cur = p.slots[p.cur];
      if (!cur || (cur.mag===0 && p.ammo[WEAPONS[cur.w].ammo]===0)) {
        const i = p.slots.findIndex(s=>s && (s.mag>0 || p.ammo[WEAPONS[s.w].ammo]>0));
        if (i>=0) p.cur = i;
      }
    }
    const q = ai.seen ? this.players.get(ai.target) : null;
    const s = p.slots[p.cur];
    if (q && q.alive && s && p.mode==='ground') {
      const dx=q.x-p.x, dz=q.z-p.z, d=Math.hypot(dx,dz);
      p.yaw = Math.atan2(-dx,-dz);
      p.pitch = Math.atan2(q.y+1-(p.y+1.6), d);
      mx = ai.strafe*.7;
      mz = d > (s.w==='shotgun'?8:30) ? 1 : d < 6 ? -.6 : 0;
      if (s.mag===0) this.reload(p);
      else if (this.time - ai.seen > 1.1 - ai.skill*.8 && this.time >= p.nextShot && d < WEAPONS[s.w].range) {
        const err = (1.05-ai.skill)*.07;
        const v = [dx + (R()-.5)*err*d*2, q.y+(q.crouch?.7:1.05)-(p.y+1.6) + (R()-.5)*err*d*1.4, dz + (R()-.5)*err*d*2];
        const l = Math.hypot(...v);
        this.fire(p, v.map(c=>c/l), this.time);
        // bots fire in bursts, a little slower than the weapon allows
        p.nextShot += WEAPONS[s.w].delay*(1.2-ai.skill) + (R()<.12 ? .5 : 0);
      }
    } else if (ai.dest) {
      const dx=ai.dest.x-p.x, dz=ai.dest.z-p.z;
      if (Math.hypot(dx,dz) > .8) {
        p.yaw = Math.atan2(-dx,-dz) + (this.time < ai.stuck ? ai.side : 0);
        mz = 1; if (Math.hypot(dx,dz) > 8) b |= BTN.SPRINT;
      }
      p.pitch = 0;
      if (s && s.mag < WEAPONS[s.w].mag*.4) this.reload(p);
    }
    const before = {x:p.x,z:p.z};
    if (this.time < ai.stuck) b |= BTN.JUMP;
    p.moving = (mx||mz) ? 1 : 0;
    if (p.healing) { mx=0; mz=0; }
    stepPlayer(this.world, p, {mx,mz,yaw:p.yaw,b}, dt);
    if (p.mode==='ground' && mz>0 && this.time >= ai.stuck && Math.hypot(p.x-before.x,p.z-before.z) < dt*1.5) {
      ai.stuck = this.time + .5 + R()*.8; ai.side = (R()<.5?-1:1)*(1+R()*.9);
    }
  }

  tick(dt) {
    if (this.phase !== 'playing') return;
    this.time += dt;
    const pl = this.plane, k = Math.min(1,this.time/pl.dur);
    this.updateZone(dt);
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      p.budget = Math.min(.5, p.budget+dt);
      if (p.mode === 'plane') {
        p.x = pl.x0+(pl.x1-pl.x0)*k; p.z = pl.z0+(pl.z1-pl.z0)*k;
        if (k >= 1) this.jumpOut(p);
      }
      if (p.bot) this.bot(p, dt);
      else if (this.time - p.lastInput > .3 && p.mode!=='plane') { p.moving=0; stepPlayer(this.world, p, {mx:0,mz:0,yaw:p.yaw,b:p.crouch?BTN.CROUCH:0}, dt); }
      if (p.mode === 'ground') this.autoPick(p);
      if (p.reloading && this.time >= p.reloading) {
        const s = p.slots[p.cur]; p.reloading = 0;
        if (s) { const W=WEAPONS[s.w], n=Math.min(W.mag-s.mag, p.ammo[W.ammo]); s.mag+=n; p.ammo[W.ammo]-=n; }
      }
      if (p.healing && this.time >= p.healing.done) {
        const kind = p.healing.kind; p.healing = null;
        if (p.heals[kind]) { p.heals[kind]--; p.hp = Math.min(kind==='medkit'?100:75, p.hp+(kind==='medkit'?100:25)); }
      }
      if (p.mode!=='plane' && Math.hypot(p.x-this.zone.x, p.z-this.zone.z) > this.zone.r) this.damage(p, this.zone.dps*dt, null, false, 'zone');
    }
    this.updateNades(dt);
    this.history.push({ time:this.time, p:new Map([...this.players.values()].filter(p=>p.alive).map(p=>[p.id,{x:p.x,y:p.y,z:p.z,crouch:p.crouch}])) });
    while (this.history.length > 20) this.history.shift();

    this.snapAcc += dt;
    if (!this.endAt && this.aliveSides() <= 1) this.endAt = this.time + 1.5;
    if (!this.endAt && !this.humans.some(p=>p.alive) && this.humans.length) this.endAt = this.time + 12;
    if (this.snapAcc >= .049) { this.snapAcc = 0; this.snapshot(); }
    if (this.endAt && this.time >= this.endAt) this.finish();
  }
  snapshot() {
    const r = v => +v.toFixed(2);
    const list = [...this.players.values()].filter(p=>p.alive).map(p => {
      const s = p.slots[p.cur];
      return [p.id, r(p.x), r(p.y), r(p.z), r(p.yaw), r(p.pitch), p.mode, p.crouch?1:0, p.moving, s?s.w:0, Math.ceil(p.hp)];
    });
    const z = this.zone;
    const base = { t:'snap', time:this.time, p:list, ev:this.events, alive:list.length,
      zone:{x:r(z.x),z:r(z.z),r:r(z.r),nx:r(z.nx),nz:r(z.nz),nr:z.nr,timer:Math.ceil(z.timer),shrinking:z.shrinking,stage:z.stage},
      nades:this.nades.map(n=>[n.id,r(n.x),r(n.y),r(n.z)]) };
    this.events = [];
    for (const p of this.humans) {
      const me = p.alive ? { seq:p.seq, x:p.x, y:p.y, z:p.z, vy:p.vy, mode:p.mode, ground:p.ground, crouch:p.crouch, hp:p.hp,
        vest:p.vest, helmet:p.helmet, slots:p.slots, cur:p.cur, ammo:p.ammo, heals:p.heals, nades:p.nades,
        reload:p.reloading?r(p.reloading-this.time):0, heal:p.healing?{kind:p.healing.kind,left:r(p.healing.done-this.time),dur:p.healing.dur}:null } : null;
      p.send({ ...base, me, kills:p.kills||0 });
    }
  }
  finish() {
    this.snapshot();
    const all = [...this.players.values()].filter(p=>!p.spectator);
    const alive = all.filter(p=>p.alive);
    const winner = this.aliveSides()===1 ? alive[0] : null;
    this.phase = 'over';
    this.broadcast({ t:'over', mode:this.mode, winner:winner?{id:winner.id,name:winner.name,team:winner.team}:null,
      board: all.map(p=>({id:p.id,name:p.name,team:p.team,kills:p.kills,damage:Math.round(p.damage),alive:p.alive}))
        .sort((a,b)=>(b.alive-a.alive)||(b.kills-a.kills)||(b.damage-a.damage)) });
    this.lobby();
  }
}
