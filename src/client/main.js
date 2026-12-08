import * as THREE from 'three';
import { HALF, WEAPONS, TOWNS, ZONES, BTN, makeWorld, stepPlayer, rayWorld, rayPlayer } from '../shared/world.js';
import { Room } from '../shared/room.js';
import { Scene } from './scene.js';
import { sfx, initAudio, toggleMute } from './audio.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const OFFLINE = location.protocol === 'file:' || window.LASTZONE_OFFLINE;
const TOUCH = matchMedia('(pointer: coarse)').matches;
const store = { get(k,d){ try { return localStorage.getItem('lz_'+k) ?? d; } catch { return d; } }, set(k,v){ try { localStorage.setItem('lz_'+k,v); } catch {} } };

const settings = { sens:+store.get('sens',1), quality:store.get('quality', TOUCH?'medium':'high') };
const scene = new Scene($('game'), settings.quality);
addEventListener('resize', () => scene.resize());

let conn=null, myId=0, roomCode='', lobbyState=null;
let world=null, game=null; // game = state of the current match

// ───────────── connection ─────────────
function connectServer(first) {
  const ws = new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}`);
  const c = { send:m => ws.readyState===1 && ws.send(JSON.stringify(m)), close:()=>{ c.closed=true; ws.close(); } };
  ws.onopen = () => c.send(first);
  ws.onmessage = e => { if (!c.closed) onMessage(JSON.parse(e.data)); };
  ws.onclose = () => { if (!c.closed) { leave(); toast('Lost connection to the server.'); } };
  return c;
}
function connectLocal(name) { // practice mode: the same match code, running in this tab
  const room = new Room('SOLO'); let last = performance.now(), id = 0;
  const c = { local:true };
  const deliver = m => { const copy = JSON.parse(JSON.stringify(m)); queueMicrotask(()=>{ if (!c.closed) onMessage(copy); }); };
  const timer = setInterval(() => { const now = performance.now(); if (!paused) room.tick(Math.min(.1,(now-last)/1000)); last = now; }, 33);
  c.send = m => room.handle(id, JSON.parse(JSON.stringify(m)));
  c.close = () => { c.closed = true; clearInterval(timer); };
  id = room.join(deliver, name);
  return c;
}
function playerName() {
  const n = $('name').value.trim() || 'Player'+(Math.random()*90+10|0);
  $('name').value = n; store.set('name',n); return n;
}
function enter(kind) {
  initAudio(); conn?.close();
  if (TOUCH) { document.documentElement.requestFullscreen?.().then(()=>screen.orientation?.lock?.('landscape')).catch(()=>{}); }
  const name = playerName();
  if (kind === 'practice') { conn = connectLocal(name); return; }
  if (kind === 'join' && $('code').value.trim().length !== 4) return toast('Enter the 4-letter room code.');
  conn = connectServer({ t:'join', name, code: kind==='join' ? $('code').value.trim() : '' });
}
function leave() {
  conn?.close(); conn=null; game=null; lobbyState=null; paused=false;
  scene.clearDynamic(); document.exitPointerLock?.(); show('menu');
}

function onMessage(m) {
  if (m.t === 'welcome') { myId = m.id; roomCode = m.code; show('lobby'); }
  else if (m.t === 'error') { leave(); toast(m.text); }
  else if (m.t === 'notice') toast(m.text);
  else if (m.t === 'lobby') { lobbyState = m; renderLobby(); }
  else if (m.t === 'start') startMatch(m);
  else if (m.t === 'snap') onSnap(m);
  else if (m.t === 'over') onOver(m);
  else if (m.t === 'pong') $('ping').textContent = `${Math.round(performance.now()-m.c)} ms`;
  else if (m.t === 'chat') chatLine(`<b>${esc(m.name)}</b> ${esc(m.text)}`);
}
setInterval(() => { if (conn && !conn.local) conn.send({t:'ping',c:performance.now()}); }, 2000);

// ───────────── screens ─────────────
let screenName='menu', paused=false;
function show(name) {
  screenName = name;
  for (const s of ['menu','lobby','hud','result','pause']) $(s).classList.toggle('on', s===name || (s==='hud' && (name==='pause'||name==='result')));
  $('touch').classList.toggle('on', TOUCH && name==='hud');
  resetInput();
}
let toastTimer;
function toast(text) { const t=$('toast'); t.textContent=text; t.classList.add('on'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>t.classList.remove('on'),3200); }
function renderLobby() {
  const L = lobbyState, host = L.host === myId, local = conn?.local;
  $('roomCode').textContent = local ? 'Practice' : roomCode;
  $('inviteBox').style.display = local ? 'none' : '';
  $('players').innerHTML = Array.from({length:8},(_,i) => {
    const p = L.players[i];
    if (!p) return `<li class="empty"><i></i>${L.bots?'Bot':'Open slot'}</li>`;
    return `<li><i style="background:#${p.color.toString(16).padStart(6,'0')}"></i>${esc(p.name)}${p.id===myId?' (you)':''}${p.id===L.host&&!local?' ★':''}${L.mode==='teams'?`<em class="t${p.team}">${p.team?'Blue':'Red'}</em>`:''}</li>`;
  }).join('');
  $('mode').value = L.mode; $('level').value = L.level; $('bots').checked = L.bots;
  for (const id of ['mode','level','bots']) $(id).disabled = !host;
  $('start').style.display = host ? '' : 'none';
  $('waiting').style.display = host ? 'none' : '';
  $('waiting').textContent = L.phase==='playing' ? 'A match is running. You join the next one.' : 'Waiting for the host to start…';
  $('swapTeam').style.display = L.mode==='teams' ? '' : 'none';
  $('again').style.display = host ? '' : 'none';
}

// ───────────── match state ─────────────
function startMatch(m) {
  if (!world || world.seed !== m.seed) { world = makeWorld(m.seed); scene.build(world); }
  scene.clearDynamic(); paused = false; mapOpen = false; $('bigmap').classList.remove('on');
  game = { mode:m.mode, plane:m.plane, roster:new Map(m.roster.map(p=>[p.id,p])), soldiers:new Map(), loot:new Map(), nades:new Map(),
    snaps:[], me:null, pred:null, pending:[], seq:0, err:new THREE.Vector3(), zone:null, alive:m.roster.length, kills:0,
    spectate:0, clock:m.time, offset:null, recoil:0, nextShot:0, hurt:[], killer:0, over:false, dead:!m.roster.some(p=>p.id===myId) };
  for (const it of m.loot) game.loot.set(it.id, { ...it, mesh:scene.lootMesh(it) });
  game.planeMesh = scene.planeMesh();
  look.yaw = Math.atan2(-(m.plane.x1-m.plane.x0), -(m.plane.z1-m.plane.z0)); look.pitch = -.45;
  $('feed').innerHTML = ''; $('death').classList.remove('on');
  show('hud');
  banner(game.dead ? 'Spectating this match' : TOUCH ? 'Tap JUMP to leave the plane' : 'Press SPACE to leave the plane', 5);
  lockPointer();
}
const rosterName = id => game.roster.get(id)?.name || '?';
const teammate = id => game.mode==='teams' && id!==myId && game.roster.get(id)?.team === game.roster.get(myId)?.team;

function onSnap(s) {
  if (!game) return;
  const now = performance.now()/1000, off = s.time - now;
  game.offset = game.offset===null || off > game.offset+.3 || off < game.offset-.3 ? off : game.offset + (off-game.offset)*.05;
  game.snaps.push({ time:s.time, p:new Map(s.p.map(a=>[a[0],{x:a[1],y:a[2],z:a[3],yaw:a[4],pitch:a[5],mode:a[6],crouch:a[7],moving:a[8],w:a[9],hp:a[10]}])) });
  if (game.snaps.length > 30) game.snaps.shift();
  game.zone = s.zone; game.alive = s.alive; game.kills = s.kills; game.clock = s.time;
  const me = s.me;
  if (me) {
    const before = game.pred && { ...game.pred };
    game.me = me;
    game.pred = { x:me.x, y:me.y, z:me.z, vy:me.vy, mode:me.mode, ground:me.ground, crouch:me.crouch };
    game.pending = game.pending.filter(i => i.seq > me.seq);
    for (const i of game.pending) stepPlayer(world, game.pred, i, i.dt);
    if (before && before.mode!=='plane') {
      game.err.add(new THREE.Vector3(before.x-game.pred.x, before.y-game.pred.y, before.z-game.pred.z));
      if (game.err.length() > 3) game.err.set(0,0,0);
    }
  }
  for (const e of s.ev) onEvent(e);
  const seen = new Set(s.nades.map(n=>n[0]));
  for (const [id,x,y,z] of s.nades) { if (!game.nades.has(id)) game.nades.set(id, scene.nadeMesh()); game.nades.get(id).position.set(x,y,z); }
  for (const [id,mesh] of game.nades) if (!seen.has(id)) { scene.dyn.remove(mesh); game.nades.delete(id); }
}

function spatial(x,z) {
  const c = scene.camera.position, dx=x-c.x, dz=z-c.z, d=Math.hypot(dx,dz);
  const right = (dx*Math.cos(look.yaw) - dz*Math.sin(look.yaw)) / (d||1);
  return { vol: Math.max(0, 1-d/170)**2, pan: Math.max(-.9,Math.min(.9,right*Math.min(1,d/6))) };
}
function onEvent(e) {
  if (e.e === 'loot') game.loot.set(e.item.id, { ...e.item, mesh:scene.lootMesh(e.item) });
  else if (e.e === 'unloot') { const it = game.loot.get(e.id); if (it) { scene.dyn.remove(it.mesh); game.loot.delete(e.id); } }
  else if (e.e === 'pick' && e.id === myId) sfx('pick');
  else if (e.e === 'reload' && e.id === myId) sfx('reload');
  else if (e.e === 'shot') {
    const mine = e.id === myId, s = game.soldiers.get(e.id);
    const from = new THREE.Vector3(...e.o);
    if (s) { s.gun.getWorldPosition(from); const yaw = s.root.rotation.y; from.x -= Math.sin(yaw)*.5; from.z -= Math.cos(yaw)*.5; }
    for (const end of e.ends) { const b = new THREE.Vector3(...end); scene.tracer(from, b); scene.puff(b, 0xd8c8a0, .09, 2, 2, .25); }
    scene.flash(from);
    if (!mine) sfx('shot', { ...spatial(e.o[0],e.o[2]), w:e.w });
  }
  else if (e.e === 'hit') {
    if (e.by === myId) { hitMarker(e.head); damageNumber(e); sfx(e.head?'head':'hit'); }
    const s = game.soldiers.get(e.id);
    if (s) scene.puff(s.root.position.clone().add(new THREE.Vector3(0, e.head?1.6:1.1, 0)), 0xffffff, .09, 4, 2, .3);
    if (e.id === myId) { sfx('hurt'); game.hurt.push({ from:e.from, t:1.2 }); vignette(); }
  }
  else if (e.e === 'kill') {
    const how = e.w==='zone' ? 'the zone' : e.w==='left' ? 'left the game' : e.w==='grenade' ? 'grenade' : WEAPONS[e.w]?.name || '';
    const mine = e.by===myId || e.id===myId;
    feed(e.by && e.by!==e.id ? `<b>${esc(rosterName(e.by))}</b> <span>${how}${e.head?' · headshot':''}</span> <b>${esc(rosterName(e.id))}</b>` : `<b>${esc(rosterName(e.id))}</b> <span>${how}</span>`, mine);
    if (e.by === myId && e.id !== myId) { banner(`You eliminated ${rosterName(e.id)}`, 2.2); sfx('kill'); }
    if (e.id === myId) {
      game.dead = true; game.killer = e.by; game.spectate = e.by;
      $('deathTitle').textContent = `You placed #${e.place}`;
      $('deathText').textContent = e.by && e.by!==myId ? `Eliminated by ${rosterName(e.by)}` : 'Eliminated by the zone';
      $('death').classList.add('on'); document.exitPointerLock?.(); resetInput();
    }
  }
  else if (e.e === 'boom') { const p = new THREE.Vector3(e.x,e.y,e.z); scene.boom(p); sfx('boom', spatial(e.x,e.z)); }
  else if (e.e === 'zone') { banner('The zone is shrinking', 3); sfx('alarm'); }
}
function onOver(m) {
  if (!game) return;
  game.over = true;
  const team = game.roster.get(myId)?.team;
  const won = m.winner && (m.mode==='teams' ? m.winner.team===team : m.winner.id===myId);
  $('resultTitle').textContent = won ? 'VICTORY' : m.winner ? 'DEFEAT' : 'MATCH OVER';
  $('resultTitle').className = won ? 'win' : '';
  $('resultText').textContent = won ? 'Last one standing. Superb!' : m.winner ? (m.mode==='teams' ? `${m.winner.team?'Blue':'Red'} team wins` : `${m.winner.name} wins the match`) : 'No survivor from your side';
  $('board').innerHTML = '<tr><th>Player</th><th>Kills</th><th>Damage</th></tr>' + m.board.map(p =>
    `<tr class="${p.id===myId?'me':''}"><td>${m.mode==='teams'?`<em class="t${p.team}"></em>`:''}${esc(p.name)}</td><td>${p.kills}</td><td>${p.damage}</td></tr>`).join('');
  if (won) sfx('win');
  document.exitPointerLock?.(); $('death').classList.remove('on'); show('result');
}

// ───────────── HUD helpers ─────────────
function feed(html, mine) {
  const d = document.createElement('div'); d.innerHTML = html; if (mine) d.className='mine';
  $('feed').prepend(d); setTimeout(()=>d.remove(), 6000);
  while ($('feed').children.length > 5) $('feed').lastChild.remove();
}
const chatLine = html => feed(html);
let bannerT = 0;
function banner(text, secs) { $('banner').textContent = text; bannerT = secs; }
function hitMarker(head) { const h=$('hitmark'); h.className=''; void h.offsetWidth; h.className = head?'on head':'on'; }
function vignette() { const v=$('vignette'); v.className=''; void v.offsetWidth; v.className='on'; }
function damageNumber(e) {
  const s = game.soldiers.get(e.id); if (!s) return;
  const v = s.root.position.clone(); v.y += 2; v.project(scene.camera);
  if (v.z > 1) return;
  const d = document.createElement('div'); d.className = 'dmg'+(e.head?' head':''); d.textContent = e.dmg;
  d.style.left = (v.x+1)/2*innerWidth + (Math.random()*30-15) + 'px'; d.style.top = (1-v.y)/2*innerHeight+'px';
  $('hud').appendChild(d); setTimeout(()=>d.remove(), 700);
}

// ───────────── input ─────────────
const look = { yaw:0, pitch:0 };
const keys = new Set();
const pad = { x:0, y:0, fire:false, ads:false, crouch:false, jump:false };
let mouseFire=false, mouseAds=false, triggerUsed=false, mapOpen=false;
function resetInput() { keys.clear(); mouseFire=mouseAds=false; Object.assign(pad,{x:0,y:0,fire:false,ads:false,jump:false}); }
const playing = () => screenName==='hud' && game && !game.dead && game.me;
function lockPointer() { if (!TOUCH) try { $('game').requestPointerLock?.()?.catch?.(()=>{}); } catch {} }
function turn(dx, dy) {
  const zoom = scene.camera.fov/70;
  look.yaw -= dx*.0023*settings.sens*zoom;
  look.pitch = Math.max(-1.4, Math.min(1.4, look.pitch - dy*.0023*settings.sens*zoom));
}
const send = m => conn?.send(m);
function action(a) {
  if (a === 'spectate') return nextSpectate();
  if (a === 'map') { mapOpen = !mapOpen; $('bigmap').classList.toggle('on', mapOpen); return; }
  if (!playing()) return;
  if (a === 'reload') send({t:'reload'});
  else if (a === 'use') send({t:'use'});
  else if (a === 'heal') send({t:'heal'});
  else if (a === 'nade') send({t:'nade', d:aimDir()});
  else if (a === 'slot0') send({t:'slot',i:0});
  else if (a === 'slot1') send({t:'slot',i:1});
  else if (a === 'swap') send({t:'slot',i:game.me.cur?0:1});
  else if (a === 'jump' && game.me.mode==='plane') send({t:'jump'});
}
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') {
    if (e.target.id==='chat' && e.key==='Enter') { if (e.target.value.trim()) send({t:'chat',text:e.target.value}); e.target.value=''; e.target.blur(); }
    return;
  }
  if (screenName !== 'hud') return;
  if (e.code === 'Space' || e.code === 'Tab' || e.ctrlKey) e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  const map = { KeyR:'reload', KeyF:'use', KeyE:'use', KeyH:'heal', Digit4:'heal', KeyG:'nade', Digit1:'slot0', Digit2:'slot1', KeyQ:'swap', KeyM:'map', Tab:'map', Space:'jump' };
  if (e.code === 'Space' && game?.dead) action('spectate');
  else if (map[e.code]) action(map[e.code]);
  if (e.code === 'Enter' && conn && !conn.local) { e.preventDefault(); document.exitPointerLock?.(); $('chat').focus(); }
  if (e.code === 'Escape') pause();
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', resetInput);
$('game').addEventListener('mousedown', e => {
  if (TOUCH || screenName!=='hud') return;
  if (game?.dead) return nextSpectate();
  if (document.pointerLockElement !== $('game')) { lockPointer(); }
  if (e.button===0) mouseFire = true;
  if (e.button===2) mouseAds = true;
});
addEventListener('mouseup', e => { if (e.button===0) { mouseFire=false; } if (e.button===2) mouseAds=false; });
addEventListener('mousemove', e => { if (screenName==='hud' && (document.pointerLockElement === $('game') || mouseFire || mouseAds)) turn(e.movementX, e.movementY); });
addEventListener('wheel', () => { if (screenName==='hud') action('swap'); }, {passive:true});
addEventListener('contextmenu', e => e.preventDefault());
let wasLocked = false;
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === $('game');
  if (!locked && wasLocked && screenName==='hud' && game && !game.dead && document.activeElement!==$('chat')) pause();
  wasLocked = locked;
});
function pause() { if (screenName!=='hud') return; paused = true; show('pause'); document.exitPointerLock?.(); }
function resume() { paused = false; show('hud'); lockPointer(); }

// touch controls: left side is a floating joystick, right side looks around
{
  const pointers = new Map(), stick=$('stick'), knob=$('knob');
  const area = $('touch');
  area.addEventListener('pointerdown', e => {
    e.preventDefault(); initAudio();
    const btn = e.target.closest('[data-btn]')?.dataset.btn;
    let role;
    if (btn) {
      role = btn;
      if (btn==='fire') pad.fire = true;
      else if (btn==='ads') pad.ads = !pad.ads;
      else if (btn==='crouch') pad.crouch = !pad.crouch;
      else if (btn==='jump') { pad.jump = true; action('jump'); }
      else if (btn==='pause') pause();
      else action(btn);
    } else if (e.clientX < innerWidth*.42) {
      role = 'move'; stick.style.display='block'; stick.style.left=e.clientX+'px'; stick.style.top=e.clientY+'px'; knob.style.transform='';
    } else { role = 'look'; if (game?.dead) nextSpectate(); }
    pointers.set(e.pointerId, { role, x:e.clientX, y:e.clientY, sx:e.clientX, sy:e.clientY });
    try { area.setPointerCapture(e.pointerId); } catch {}
  });
  area.addEventListener('pointermove', e => {
    const p = pointers.get(e.pointerId); if (!p) return;
    if (p.role === 'move') {
      let dx=e.clientX-p.sx, dy=e.clientY-p.sy; const d=Math.hypot(dx,dy), max=60;
      if (d>max) { dx*=max/d; dy*=max/d; }
      knob.style.transform = `translate(${dx}px,${dy}px)`; pad.x=dx/max; pad.y=-dy/max;
    } else if (p.role==='look' || p.role==='fire') turn((e.clientX-p.x)*2.1, (e.clientY-p.y)*2.1);
    p.x=e.clientX; p.y=e.clientY;
  });
  const end = e => {
    const p = pointers.get(e.pointerId); if (!p) return; pointers.delete(e.pointerId);
    if (p.role==='move') { pad.x=pad.y=0; stick.style.display='none'; }
    if (p.role==='fire') pad.fire=false;
    if (p.role==='jump') pad.jump=false;
  };
  area.addEventListener('pointerup', end); area.addEventListener('pointercancel', end);
}

// ───────────── aiming and firing ─────────────
const camDir = () => new THREE.Vector3(-Math.sin(look.yaw)*Math.cos(look.pitch), Math.sin(look.pitch), -Math.cos(look.yaw)*Math.cos(look.pitch));
let aimTarget = null;
// The camera sits behind the shoulder, so aim from the player's eyes at whatever is under the crosshair.
function aimDir() {
  const p = game.pred, o = scene.camera.position, d = camDir();
  const eye = new THREE.Vector3(p.x, p.y+(p.crouch?1.1:1.6), p.z);
  const skip = Math.max(0, eye.clone().sub(o).dot(d));
  const start = o.clone().addScaledVector(d, skip);
  let dist = rayWorld(world, start, d, 350);
  aimTarget = null;
  for (const [id,s] of game.soldiers) {
    if (id===myId || !s.root.visible) continue;
    const h = rayPlayer(start, d, s.root.position, s.crouch, dist);
    if (h) { dist = h.t; aimTarget = id; }
  }
  const dir = start.addScaledVector(d, dist).sub(eye).normalize();
  return (dist < 1 ? d : dir).toArray();
}
function tryFire(now) {
  const wants = mouseFire || pad.fire;
  if (!wants) { triggerUsed = false; return; }
  const me = game.me, s = me.slots[me.cur];
  if (!s || me.mode!=='ground') return;
  const W = WEAPONS[s.w];
  if (now < game.nextShot || me.reload > 0 || (!W.auto && triggerUsed && !pad.fire)) return;
  if (s.mag <= 0) { if (!triggerUsed) { sfx('empty'); send({t:'reload'}); } triggerUsed = true; return; }
  game.nextShot = Math.max(game.nextShot, now-.03) + W.delay; triggerUsed = true; s.mag--;
  send({ t:'fire', d:aimDir(), rt:game.renderTime });
  sfx('shot', { w:s.w, vol:.9 });
  const kick = { pistol:.012, smg:.008, ar:.012, shotgun:.05, sniper:.07 }[s.w] * (me.crouch?.6:1);
  look.pitch = Math.min(1.4, look.pitch+kick); look.yaw += (Math.random()-.5)*kick*.8;
  game.recoil = Math.min(1, game.recoil + kick*14);
}

// ───────────── main loop ─────────────
const lerpA = (a,b,k) => a + Math.atan2(Math.sin(b-a),Math.cos(b-a))*k;
function sample(id, t) {
  const list = game.snaps; let a=null, b=null;
  for (let i=list.length-1; i>=0; i--) if (list[i].time <= t) { a=list[i]; b=list[i+1]||list[i]; break; }
  if (!a) a = b = list[0];
  const pb = b.p.get(id), pa = a.p.get(id) || pb;
  if (!pb) return a===b ? null : pa;
  const k = b.time>a.time ? Math.max(0,Math.min(1,(t-a.time)/(b.time-a.time))) : 0;
  return { ...pb, x:pa.x+(pb.x-pa.x)*k, y:pa.y+(pb.y-pa.y)*k, z:pa.z+(pb.z-pa.z)*k, yaw:lerpA(pa.yaw,pb.yaw,k), pitch:pa.pitch+(pb.pitch-pa.pitch)*k };
}
function nextSpectate() {
  if (!game?.snaps.length) return;
  const alive = [...game.snaps.at(-1).p.keys()].filter(id=>id!==myId); if (!alive.length) return;
  game.spectate = alive[(alive.indexOf(game.spectate)+1)%alive.length];
}

let last = performance.now(), inputAcc = 0, stepAcc = 0, camDist = 3.2;
function frame(nowMs) {
  requestAnimationFrame(frame);
  const dt = Math.min(.1, Math.max(0,(nowMs-last)/1000)); last = nowMs;
  const now = nowMs/1000;
  if (!game || !game.snaps.length) { idleCamera(now); scene.render(); return; }
  if (paused && conn?.local) return;
  const renderTime = game.renderTime = now + game.offset - .1;
  const me = game.dead ? null : game.me;

  // predict own movement
  let moveSpeed = 0;
  if (me && game.pred && screenName!=='result') {
    const k = c => keys.has(c)?1:0;
    const mx = k('KeyD')-k('KeyA') + pad.x + k('ArrowRight')-k('ArrowLeft');
    const mz = k('KeyW')-k('KeyS') + pad.y + k('ArrowUp')-k('ArrowDown');
    const sprint = k('ShiftLeft')||k('ShiftRight')|| pad.y > .85;
    const aiming = mouseAds || pad.ads;
    const crouch = k('KeyC')||k('ControlLeft')||pad.crouch;
    const b = (sprint && !aiming && !mouseFire && !pad.fire ? BTN.SPRINT:0) | (crouch?BTN.CROUCH:0) | (k('Space')||pad.jump?BTN.JUMP:0);
    const clampAxis = v => Math.max(-1,Math.min(1,v));
    const inp = { t:'in', seq:++game.seq, dt:Math.min(.05,dt), mx:clampAxis(mx), mz:clampAxis(mz), yaw:look.yaw, pitch:look.pitch, b };
    // long frames are split so that slow devices keep normal speed
    for (let left=dt; left>.001; left-=.05) {
      const step = { ...inp, seq:left===dt?inp.seq:++game.seq, dt:Math.min(.05,left) };
      send(step); stepPlayer(world, game.pred, step, step.dt);
      if (game.pred.mode!=='plane') game.pending.push(step);
    }
    if (game.pending.length > 120) game.pending.splice(0, game.pending.length-120);
    if (mx||mz) moveSpeed = crouch?2.6:(b&BTN.SPRINT && mz>.3)?8:5;
    tryFire(now);
  }
  game.err.multiplyScalar(Math.max(0,1-dt*10));

  // soldiers
  const latest = game.snaps.at(-1);
  const ids = new Set(latest.p.keys());
  for (const id of ids) {
    let s = game.soldiers.get(id);
    if (!s) {
      const info = game.roster.get(id); if (!info) continue;
      const color = game.mode==='teams' ? (info.team?0x3b72ff:0xe8453c) : info.color;
      s = scene.soldier(color, teammate(id)?info.name:null); game.soldiers.set(id,s);
    }
    const own = id===myId && me && game.pred;
    const d = own ? { ...game.pred, yaw:look.yaw, pitch:look.pitch, moving:moveSpeed?1:0, w:me.slots[me.cur]?.w||0,
        x:game.pred.x+game.err.x, y:game.pred.y+game.err.y, z:game.pred.z+game.err.z } : sample(id, renderTime);
    if (!d) continue;
    s.root.visible = d.mode !== 'plane';
    s.root.position.set(d.x,d.y,d.z); s.root.rotation.y = d.yaw;
    s.crouch = !!d.crouch;
    scene.setWeapon(s, d.w||null);
    const speed = own ? moveSpeed : d.moving===2?8:d.moving?5:0;
    const prevPhase = Math.floor(s.walk/Math.PI);
    scene.animate(s, speed, s.crouch, d.pitch, d.mode, dt);
    if (speed && d.mode==='ground' && !s.crouch && Math.floor(s.walk/Math.PI)!==prevPhase) {
      const sp = own ? {vol:.6,pan:0} : spatial(d.x,d.z); sfx('step', { vol:own?sp.vol:Math.min(1,sp.vol**3*2), pan:sp.pan });
    }
  }
  for (const [id,s] of game.soldiers) if (!ids.has(id)) { scene.dyn.remove(s.root); game.soldiers.delete(id); }

  // plane
  const pl = game.plane, pk = (renderTime)/pl.dur;
  game.planeMesh.visible = pk < 1.5;
  game.planeMesh.position.set(pl.x0+(pl.x1-pl.x0)*pk, pl.y+3, pl.z0+(pl.z1-pl.z0)*pk);
  game.planeMesh.rotation.y = Math.atan2(-(pl.x1-pl.x0), -(pl.z1-pl.z0));

  // loot spin
  for (const it of game.loot.values()) it.mesh.rotation.y = now*1.4;

  updateCamera(dt, me, now);
  const z = game.zone;
  if (z) { scene.zone.visible = z.r < 285; scene.zone.position.set(z.x,60,z.z); scene.zone.scale.set(Math.max(.1,z.r),1,Math.max(.1,z.r)); }
  scene.update(dt, scene.camera.position.clone().setY(0));
  scene.render();
  updateHud(dt, me, now);
}
function idleCamera(now) {
  if (!world) { world = makeWorld(20260); scene.build(world); }
  const a = now*.05;
  scene.camera.position.set(Math.cos(a)*85, 38, Math.sin(a)*85); scene.camera.lookAt(0,0,0);
  scene.update(0, new THREE.Vector3());
}
function updateCamera(dt, me, now) {
  const cam = scene.camera;
  let p, crouch=false, mode='ground', weapon=null, own=!!me;
  if (me && game.pred) { p = new THREE.Vector3(game.pred.x+game.err.x, game.pred.y+game.err.y, game.pred.z+game.err.z); crouch=game.pred.crouch; mode=game.pred.mode; weapon=me.slots[me.cur]?.w; }
  else {
    if (!game.snaps.at(-1).p.has(game.spectate)) nextSpectate();
    const s = game.soldiers.get(game.spectate); if (!s) return;
    p = s.root.position.clone(); crouch = s.crouch;
    look.yaw = lerpA(look.yaw, s.root.rotation.y, Math.min(1,dt*6)); look.pitch += (-.12-look.pitch)*Math.min(1,dt*4);
  }
  if (mode === 'plane') p.copy(game.planeMesh.position);
  const ads = own && (mouseAds||pad.ads) && weapon && mode==='ground';
  const scoped = ads && weapon==='sniper';
  $('scope').classList.toggle('on', scoped);
  const fov = scoped ? 18 : ads ? 46 : moveFov(mode);
  cam.fov += (fov-cam.fov)*Math.min(1,dt*14); cam.updateProjectionMatrix();
  const dir = camDir();
  const eye = p.clone(); eye.y += crouch?1.25:1.75;
  if (scoped) { cam.position.copy(eye); }
  else {
    const right = new THREE.Vector3(Math.cos(look.yaw),0,-Math.sin(look.yaw));
    const side = mode==='plane'?0:ads?.55:.75;
    const pivot = eye.clone().addScaledVector(right, side*Math.min(1,rayWorld(world,eye,right,1.2)/1.2));
    const want = mode==='plane'?32:mode!=='ground'?7:ads?1.7:3.4;
    const back = dir.clone().negate();
    const free = Math.max(.3, rayWorld(world, pivot, back, want+.3)-.25);
    camDist += (Math.min(want,free)-camDist)*Math.min(1,dt*12);
    cam.position.copy(pivot).addScaledVector(back, Math.min(camDist,free));
    cam.position.y = Math.max(.25, cam.position.y);
  }
  cam.lookAt(cam.position.clone().add(dir));
  const self = game.soldiers.get(myId); if (self && scoped) self.root.visible = false;
  // gentle aim assist for touch screens
  if (TOUCH && own && weapon && mode==='ground') {
    for (const [id,s] of game.soldiers) {
      if (id===myId || teammate(id) || !s.root.visible) continue;
      const to = s.root.position.clone(); to.y += s.crouch?.8:1.15; to.sub(eye);
      const d = to.length(); if (d>70) continue; to.divideScalar(d);
      const yaw = Math.atan2(-to.x,-to.z), diff = Math.atan2(Math.sin(yaw-look.yaw),Math.cos(yaw-look.yaw));
      const pdiff = Math.asin(to.y)-look.pitch;
      if (Math.abs(diff)<.09 && Math.abs(pdiff)<.14 && (pad.fire||pad.ads) && rayWorld(world,eye,to,d)>=d-.5) {
        look.yaw += diff*Math.min(1,dt*3); look.pitch += pdiff*Math.min(1,dt*2);
      }
    }
  }
}
const moveFov = mode => mode==='fall'?82:70;

let hudAcc = 0, prompt = '';
function updateHud(dt, me, now) {
  bannerT -= dt; $('banner').style.opacity = bannerT>0 ? 1 : 0;
  game.recoil = Math.max(0, game.recoil-dt*3);
  const weapon = me?.slots[me.cur];
  const spread = weapon ? WEAPONS[weapon.w].spread*(me.crouch?.6:1) : 0;
  $('cross').style.display = me && me.mode==='ground' && !$('scope').classList.contains('on') ? '' : 'none';
  $('cross').style.setProperty('--gap', (4 + spread*260 + game.recoil*14)+'px');
  // damage direction arrows
  game.hurt = game.hurt.filter(h => (h.t -= dt) > 0);
  $('arrows').innerHTML = !game.pred ? '' : game.hurt.map(h => {
    const a = Math.atan2(-(h.from[0]-game.pred.x), -(h.from[1]-game.pred.z)) - look.yaw;
    return `<i style="transform:rotate(${-a}rad) translateY(-90px);opacity:${Math.min(1,h.t)}"></i>`;
  }).join('');
  drawMaps(me);
  if ((hudAcc += dt) < .1) return; hudAcc = 0;

  const z = game.zone;
  $('alive').textContent = game.alive; $('kills').textContent = game.kills;
  const mm = Math.floor(z.timer/60), ss = String(z.timer%60).padStart(2,'0');
  $('zoneText').textContent = z.stage >= ZONES.length ? 'Final zone' : z.shrinking ? `Zone closing ${mm}:${ss}` : `Zone moves in ${mm}:${ss}`;
  const outside = me && Math.hypot(game.pred.x-z.x, game.pred.z-z.z) > z.r && me.mode!=='plane';
  $('outside').classList.toggle('on', !!outside);
  $('me').style.display = me ? '' : 'none';
  $('spectating').textContent = !me && !game.over ? `Watching ${rosterName(game.spectate)} · ${TOUCH?'tap right side':'click'} for next` : '';
  let head = Math.round((-look.yaw*180/Math.PI)%360+360)%360;
  const dirs = ['N','NE','E','SE','S','SW','W','NW'];
  $('compass').textContent = `${dirs[Math.round(head/45)%8]}  ${head}°`;
  if (!me) { $('prompt').textContent=''; $('progress').classList.remove('on'); return; }
  $('hpFill').style.width = me.hp+'%';
  $('hpFill').className = me.hp<30?'low':me.hp<60?'mid':'';
  $('hpText').textContent = Math.ceil(me.hp);
  $('armor').textContent = `Helmet ${me.helmet||'–'}  ·  Vest ${me.vest||'–'}`;
  $('slots').innerHTML = [0,1].map(i => {
    const s = me.slots[i];
    return `<div class="${i===me.cur?'sel':''}" data-i="${i}"><small>${i+1}</small>${s?`<span>${WEAPONS[s.w].name}</span><b>${s.mag}<em>/${me.ammo[WEAPONS[s.w].ammo]}</em></b>`:'<span class="none">Empty</span>'}</div>`;
  }).join('');
  $('items').innerHTML = `<span>Bandage <b>${me.heals.bandage}</b></span><span>Medkit <b>${me.heals.medkit}</b></span><span>Grenade <b>${me.nades}</b></span>`;
  let p = '';
  for (const it of game.loot.values()) {
    if (it.kind==='weapon' && Math.hypot(it.x-game.pred.x, it.y-game.pred.y, it.z-game.pred.z) < 2.6) { p = `${TOUCH?'Tap TAKE':'Press F'} to take ${WEAPONS[it.w].name}`; break; }
  }
  if (!p && me.hp < 40 && (me.heals.bandage||me.heals.medkit) && !me.heal) p = TOUCH ? 'Tap HEAL' : 'Press H to heal';
  if (!p && !weapon && me.mode==='ground') p = 'Find a weapon: look for gold rings inside houses';
  if (me.mode==='fall' || me.mode==='chute') p = 'Steer towards a town for better loot';
  $('prompt').textContent = p;
  $('btnUse').style.display = p.includes('TAKE') ? '' : 'none';
  $('btnJump').textContent = me.mode==='plane' ? 'JUMP ⤓' : 'JUMP';
  const prog = me.heal ? [`Using ${me.heal.kind}`, 1-me.heal.left/me.heal.dur] : me.reload>0 && weapon ? ['Reloading', 1-me.reload/WEAPONS[weapon.w].reload] : null;
  $('progress').classList.toggle('on', !!prog);
  if (prog) { $('progText').textContent = prog[0]; $('progFill').style.width = Math.max(0,Math.min(1,prog[1]))*100+'%'; }
}

function drawMap(cv, span, cx, cz, labels) {
  const g = cv.getContext('2d'), n = cv.width, k = n/span;
  const X = x => (x-cx)*k + n/2, Y = z => (z-cz)*k + n/2;
  g.fillStyle = '#2f6a87'; g.fillRect(0,0,n,n);
  g.drawImage(scene.mapImage, X(-HALF), Y(-HALF), HALF*2*k, HALF*2*k);
  const z = game.zone;
  if (z.r < 285) { // shade everything outside the safe circle
    g.save(); g.beginPath(); g.rect(0,0,n,n); g.arc(X(z.x),Y(z.z),Math.max(0,z.r*k),0,Math.PI*2,true); g.fillStyle='rgba(40,90,255,.32)'; g.fill(); g.restore();
    g.strokeStyle='#3b7bff'; g.lineWidth=2; g.beginPath(); g.arc(X(z.x),Y(z.z),Math.max(0,z.r*k),0,7); g.stroke();
  }
  if (z.nr < 285) { g.strokeStyle='#fff'; g.lineWidth=2; g.beginPath(); g.arc(X(z.nx),Y(z.nz),z.nr*k,0,7); g.stroke(); }
  const pl = game.plane;
  if (game.clock < pl.dur) { g.setLineDash([7,6]); g.strokeStyle='#ffe066'; g.beginPath(); g.moveTo(X(pl.x0),Y(pl.z0)); g.lineTo(X(pl.x1),Y(pl.z1)); g.stroke(); g.setLineDash([]); }
  if (labels) { g.font='600 15px system-ui'; g.textAlign='center'; g.fillStyle='#fff'; g.strokeStyle='#000'; g.lineWidth=3;
    for (const t of TOWNS) { g.strokeText(t.name,X(t.x),Y(t.z)-30); g.fillText(t.name,X(t.x),Y(t.z)-30); } }
  for (const [id,s] of game.soldiers) if (teammate(id)) { g.fillStyle='#4dff88'; g.beginPath(); g.arc(X(s.root.position.x),Y(s.root.position.z),5,0,7); g.fill(); }
}
function drawMaps(me) {
  if (!game.zone) return;
  const self = game.soldiers.get(me ? myId : game.spectate);
  const px = me?.mode==='plane' ? game.planeMesh.position.x : self?.root.position.x ?? 0;
  const pz = me?.mode==='plane' ? game.planeMesh.position.z : self?.root.position.z ?? 0;
  const arrow = (cv, x, y) => {
    const g = cv.getContext('2d'); g.save(); g.translate(x,y); g.rotate(-look.yaw);
    g.fillStyle='#fff'; g.strokeStyle='#000'; g.lineWidth=2; g.beginPath(); g.moveTo(0,-9); g.lineTo(6,7); g.lineTo(0,3); g.lineTo(-6,7); g.closePath(); g.stroke(); g.fill(); g.restore();
  };
  const mini = $('minimap'), span = me?.mode==='plane' ? 400 : 150;
  drawMap(mini, span, px, pz); arrow(mini, mini.width/2, mini.height/2);
  if (mapOpen) { const big = $('bigmap'); drawMap(big, 410, 0, 0, true); arrow(big, (px/410+.5)*big.width, (pz/410+.5)*big.height); }
}

// ───────────── menu wiring ─────────────
$('name').value = store.get('name','');
const invited = new URLSearchParams(location.search).get('room');
if (invited) { $('code').value = invited.toUpperCase().slice(0,4); $('create').textContent = 'Create a new room instead'; $('create').classList.remove('primary'); $('join').classList.add('primary'); $('join').textContent = 'Join your friends'; }
if (OFFLINE) { $('online').style.display='none'; $('practice').classList.add('primary'); $('offlineNote').style.display=''; }
if (TOUCH) document.body.classList.add('touch');
$('create').onclick = () => enter('create');
$('join').onclick = () => enter('join');
$('practice').onclick = () => enter('practice');
$('start').onclick = () => { initAudio(); send({t:'start'}); };
$('again').onclick = () => { initAudio(); send({t:'start'}); };
$('toLobby').onclick = () => { game=null; scene.clearDynamic(); show('lobby'); };
$('leave').onclick = $('quit').onclick = $('resultQuit').onclick = leave;
$('resume').onclick = resume;
$('swapTeam').onclick = () => send({t:'team'});
for (const id of ['mode','level']) $(id).onchange = e => send({t:'config', [id]:e.target.value});
$('bots').onchange = e => send({t:'config', bots:e.target.checked});
$('copy').onclick = async () => {
  const url = `${location.origin}${location.pathname}?room=${roomCode}`;
  try {
    if (navigator.share && TOUCH) await navigator.share({ title:'Last Zone', text:`Join my match. Room ${roomCode}`, url });
    else { await navigator.clipboard.writeText(url); toast('Invite link copied'); }
  } catch { prompt_(url); }
};
const prompt_ = url => window.prompt('Copy this invite link and send it to your friends:', url);
$('sens').value = settings.sens; $('quality').value = settings.quality;
$('sens').oninput = e => { settings.sens = +e.target.value; store.set('sens',settings.sens); };
$('quality').onchange = e => { settings.quality = e.target.value; store.set('quality',e.target.value); scene.setQuality(e.target.value); };
$('mute').onclick = () => { initAudio(); $('mute').textContent = toggleMute() ? 'Sound: off' : 'Sound: on'; };
$('slots').addEventListener('pointerdown', e => { const i = e.target.closest('[data-i]')?.dataset.i; if (i !== undefined) action('slot'+i); });
show('menu');
requestAnimationFrame(frame);
