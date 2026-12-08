// LAST ZONE game server:  node server.js   (PORT env var optional)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { Room } from './src/shared/room.js';

const PORT = process.env.PORT || 3000;
const PUB = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const FILES = { '/':['index.html','text/html'], '/bundle.js':['bundle.js','text/javascript'] };

const server = http.createServer(async (req, res) => {
  const f = FILES[req.url.split('?')[0]];
  if (!f) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'content-type': f[1]+'; charset=utf-8', 'cache-control':'no-cache' });
  res.end(await readFile(path.join(PUB, f[0])));
});

const rooms = new Map();
const code = () => { let c; do c = Array.from({length:4},()=>'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.random()*24|0]).join(''); while (rooms.has(c)); return c; };
const wss = new WebSocketServer({ server, maxPayload: 2048, perMessageDeflate: true });

wss.on('connection', ws => {
  let room = null, id = 0, count = 0;
  const reset = setInterval(() => count = 0, 1000);
  ws.alive = true; ws.on('pong', () => ws.alive = true);
  const send = m => { if (ws.readyState === 1 && ws.bufferedAmount < 1e6) ws.send(JSON.stringify(m)); };
  ws.on('message', data => {
    if (++count > 600) return; // high refresh-rate screens send many inputs
    let m; try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object') return;
    try {
      if (!room) {
        if (m.t !== 'join') return;
        const wanted = String(m.code||'').toUpperCase();
        let r = wanted ? rooms.get(wanted) : null;
        if (wanted && !r) return send({t:'error', text:`Room ${wanted.slice(0,4)} was not found. Check the code, or create a new room.`});
        if (!r) { if (rooms.size >= 100) return send({t:'error',text:'Server is full. Try again soon.'}); r = new Room(code()); rooms.set(r.code, r); }
        id = r.join(send, typeof m.name === 'string' ? m.name : '');
        if (!id) return send({t:'error', text:'That room already has 8 players.'});
        room = r;
      } else room.handle(id, m);
    } catch (e) { console.error(e); }
  });
  ws.on('close', () => {
    clearInterval(reset);
    if (!room) return;
    room.leave(id);
    if (!room.humans.length) rooms.delete(room.code);
  });
  ws.on('error', () => {});
});

let last = process.hrtime.bigint();
setInterval(() => {
  const now = process.hrtime.bigint(), dt = Math.min(.1, Number(now-last)/1e9); last = now;
  for (const r of rooms.values()) try { r.tick(dt); } catch (e) { console.error(e); }
}, 1000/30);
setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) ws.terminate(); else { ws.alive=false; ws.ping(); } } }, 15000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  LAST ZONE is running\n\n  This computer:  http://localhost:${PORT}`);
  for (const list of Object.values(networkInterfaces())) for (const n of list||[])
    if (n.family==='IPv4' && !n.internal) console.log(`  Same Wi-Fi:     http://${n.address}:${PORT}`);
  console.log('');
});
