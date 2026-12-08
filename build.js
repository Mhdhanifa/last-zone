// Bundles the browser game. Run after editing anything in src/:  npm run build
import * as esbuild from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
mkdirSync('public',{recursive:true}); mkdirSync('dist',{recursive:true});
const out = await esbuild.build({ entryPoints:['src/client/main.js'], bundle:true, minify:true, format:'iife', write:false, legalComments:'inline' });
const js = out.outputFiles[0].text;
const html = readFileSync('src/client/index.html','utf8');
writeFileSync('public/bundle.js', js);
writeFileSync('public/index.html', html.replace('<!--SCRIPT-->', () => '<script src="/bundle.js"></script>'));
writeFileSync('dist/LastZone-practice.html', html.replace('<!--SCRIPT-->', () => '<script>window.LASTZONE_OFFLINE=true</script>\n<script>'+js.replace(/<\/script/gi,'<\\/script')+'</script>'));
console.log('built');
