// Draws the application icon with Electron's own Chromium. Run: npx electron scripts/make-icon.mjs
import { app, BrowserWindow } from 'electron'; import fs from 'node:fs'; import pngToIco from 'png-to-ico';
app.whenReady().then(async () => { const w = new BrowserWindow({ show: false });
await w.loadURL('data:text/html,<body>');
const draw = (s) => w.webContents.executeJavaScript(`(()=>{const c=document.createElement('canvas');c.width=c.height=${s};const x=c.getContext('2d');x.scale(${s}/256,${s}/256);
x.fillStyle='#1b1d22';x.beginPath();x.roundRect(8,8,240,240,54);x.fill();x.fillStyle='#ff8152';x.beginPath();x.roundRect(82,40,92,176,18);x.fill();x.fillStyle='#1b1d22';x.fillRect(82,96,92,8);x.fillRect(82,152,92,8);
x.fillStyle='#fff';x.beginPath();x.moveTo(118,113);x.lineTo(118,143);x.lineTo(144,128);x.fill();x.fillStyle='#ff8152';x.globalAlpha=.45;x.beginPath();x.roundRect(40,68,26,120,10);x.fill();x.beginPath();x.roundRect(190,68,26,120,10);x.fill();return c.toDataURL().split(',')[1]})()`).then((b) => Buffer.from(b, 'base64'));
const sizes = [16, 24, 32, 48, 64, 128, 256]; fs.mkdirSync('build', { recursive: true }); fs.writeFileSync('build/icon.png', await draw(512)); fs.writeFileSync('build/icon.ico', await pngToIco(await Promise.all(sizes.map(draw)))); console.log('Icon written.'); app.exit(0); });
