# Last Zone: 8-player web battle royale

## Run it (Windows)
1. Install Node.js LTS from https://nodejs.org
2. Unzip this folder and double-click `start-windows.bat`.
3. The game opens at http://localhost:3000. Keep the black window open while playing.

Mac or Linux: `npm install --omit=dev && node server.js`

## Play with friends

**Same Wi-Fi or your phone hotspot.** The black window prints a "Same Wi-Fi" address such as
`http://192.168.1.5:3000`. Open that address on your PC, click **Create a room**, then **Invite friends**.
If friends cannot open it, allow Node.js in the Windows firewall prompt.

**Friends in other places, quick way (your PC stays on).** Install `cloudflared` from Cloudflare's
downloads page, then, with the game running, open a second terminal and run:

    cloudflared tunnel --url http://localhost:3000

Open the `https://....trycloudflare.com` address it prints, create a room and share the invite link.
The address changes every time. Cloudflare offers this for testing, with no uptime guarantee.

**Permanent link (free hosting).** Upload this folder to a GitHub repository, then on https://render.com
choose New > Web Service, pick the repository, and use build command `npm install --omit=dev`,
start command `node server.js`, Free plan. A free service sleeps after 15 minutes without traffic,
so the first visit after that takes about a minute. Pick the Singapore region for lower ping from India.

Use your personal laptop and network for all of this, not an office or client machine.

## Controls
| Action | PC | Phone |
|---|---|---|
| Move / run | WASD / Shift | Left joystick (push fully to run) |
| Look | Mouse | Drag on right side |
| Fire / aim | Left / right click | FIRE / AIM |
| Jump, crouch | Space, C | JUMP, DUCK |
| Reload, heal, grenade | R, H, G | LOAD, HEAL, NADE |
| Take weapon, switch | F, 1/2/Q | TAKE, SWAP |
| Map, chat | M, Enter | MAP |

## Changing the game
- Weapons and zone timing: `src/shared/world.js`
- Match rules, loot, bots: `src/shared/room.js`
- Graphics: `src/client/scene.js`; controls and HUD: `src/client/main.js`, `index.html`

After editing, run `npm install` once, then `npm run build`, then restart the server.
