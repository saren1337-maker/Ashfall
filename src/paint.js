/* The painted textures: name, size and how to draw it. Nothing here needs the page or the
   3D library, so early.js can paint them on another core. */
const rnd = (a, b) => a + Math.random() * (b - a);

export const PAINT = {
  grass: [256, (g, s) => {
    g.fillStyle = '#6c8645'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 9000; i++) {
      const x = rnd(0, s), y = rnd(0, s), h = rnd(2, 7);
      const shade = Math.random();
      g.strokeStyle = shade > 0.7 ? `rgba(158,178,102,${rnd(.2, .5)})`
        : shade > 0.35 ? `rgba(104,124,62,${rnd(.2, .5)})` : `rgba(70,86,44,${rnd(.15, .4)})`;
      g.lineWidth = rnd(.6, 1.5);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + rnd(-1.5, 1.5), y - h); g.stroke();
    }
    for (let i = 0; i < 260; i++) {
      g.fillStyle = `rgba(150,150,110,${rnd(.03, .1)})`;
      g.beginPath(); g.arc(rnd(0, s), rnd(0, s), rnd(1, 4), 0, 7); g.fill();
    }
  }],
  dirt: [256, (g, s) => {
    g.fillStyle = '#6d5b45'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 6000; i++) {
      g.fillStyle = `rgba(${rnd(40, 110) | 0},${rnd(34, 86) | 0},${rnd(24, 62) | 0},${rnd(.15, .55)})`;
      g.beginPath(); g.arc(rnd(0, s), rnd(0, s), rnd(.6, 3.2), 0, 7); g.fill();
    }
    for (let i = 0; i < 220; i++) {
      g.strokeStyle = `rgba(40,32,22,${rnd(.1, .3)})`;
      g.lineWidth = rnd(.5, 1.6);
      g.beginPath();
      const x = rnd(0, s), y = rnd(0, s);
      g.moveTo(x, y); g.lineTo(x + rnd(-14, 14), y + rnd(-14, 14)); g.stroke();
    }
  }],
  cobble: [256, (g, s) => {
    g.fillStyle = '#4f4c46'; g.fillRect(0, 0, s, s);
    const cell = 32;
    for (let y = 0; y < s; y += cell) {
      for (let x = 0; x < s; x += cell) {
        const w = cell - rnd(3, 6), h = cell - rnd(3, 6);
        const ox = x + rnd(1.5, 3), oy = y + rnd(1.5, 3);
        const v = rnd(0.55, 0.95);
        const base = Math.floor(152 * v);
        g.fillStyle = `rgb(${base + 12},${base + 8},${base})`;
        const r = 5;
        g.beginPath();
        g.moveTo(ox + r, oy);
        g.arcTo(ox + w, oy, ox + w, oy + h, r);
        g.arcTo(ox + w, oy + h, ox, oy + h, r);
        g.arcTo(ox, oy + h, ox, oy, r);
        g.arcTo(ox, oy, ox + w, oy, r);
        g.closePath(); g.fill();
        g.fillStyle = `rgba(255,255,255,${rnd(.03, .08)})`;
        g.beginPath(); g.ellipse(ox + w * .4, oy + h * .35, w * .3, h * .22, 0, 0, 7); g.fill();
      }
    }
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `rgba(0,0,0,${rnd(.04, .16)})`;
      g.fillRect(rnd(0, s), rnd(0, s), rnd(1, 4), rnd(1, 4));
    }
  }],
  plaster: [256, (g, s) => {
    g.fillStyle = '#cdbfa3'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 5000; i++) {
      g.fillStyle = `rgba(${rnd(150, 220) | 0},${rnd(140, 205) | 0},${rnd(115, 175) | 0},${rnd(.04, .16)})`;
      g.beginPath(); g.arc(rnd(0, s), rnd(0, s), rnd(1, 9), 0, 7); g.fill();
    }
    for (let i = 0; i < 26; i++) {
      g.strokeStyle = `rgba(90,78,60,${rnd(.05, .14)})`;
      g.lineWidth = rnd(.5, 1.4);
      g.beginPath();
      let x = rnd(0, s), y = rnd(0, s);
      g.moveTo(x, y);
      for (let k = 0; k < 5; k++) { x += rnd(-18, 18); y += rnd(-12, 18); g.lineTo(x, y); }
      g.stroke();
    }
  }],
  wood: [256, (g, s) => {
    g.fillStyle = '#6f5132'; g.fillRect(0, 0, s, s);
    for (let p = 0; p < 6; p++) {
      const w = s / 6, x = p * w;
      g.fillStyle = `rgb(${rnd(118, 158) | 0},${rnd(84, 116) | 0},${rnd(52, 76) | 0})`;
      g.fillRect(x + 1, 0, w - 2, s);
      g.strokeStyle = 'rgba(28,18,10,.85)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, s); g.stroke();
      for (let i = 0; i < 40; i++) {
        g.strokeStyle = `rgba(${rnd(30, 60) | 0},${rnd(20, 40) | 0},${rnd(10, 26) | 0},${rnd(.2, .5)})`;
        g.lineWidth = rnd(.5, 1.6);
        const xx = x + rnd(3, w - 3);
        g.beginPath(); g.moveTo(xx, rnd(0, s)); g.bezierCurveTo(xx + rnd(-4, 4), rnd(0, s), xx + rnd(-4, 4), rnd(0, s), xx + rnd(-2, 2), rnd(0, s)); g.stroke();
      }
    }
  }],
  roof: [256, (g, s) => {
    g.fillStyle = '#565d68'; g.fillRect(0, 0, s, s);
    const rows = 10, rh = s / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < 8; c++) {
        const w = s / 8, x = c * w + (r % 2 ? w / 2 : 0);
        const v = rnd(.55, .9);
        g.fillStyle = `rgb(${(96 * v) | 0},${(106 * v) | 0},${(120 * v) | 0})`;
        g.beginPath();
        g.moveTo(x + 1, r * rh + rh);
        g.lineTo(x + 1, r * rh + 3);
        g.quadraticCurveTo(x + w / 2, r * rh - rh * .35, x + w - 1, r * rh + 3);
        g.lineTo(x + w - 1, r * rh + rh);
        g.closePath(); g.fill();
        g.strokeStyle = 'rgba(0,0,0,.5)'; g.lineWidth = 1.4; g.stroke();
      }
    }
  }],
  stone: [256, (g, s) => {
    g.fillStyle = '#6a6b70'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 140; i++) {
      const x = rnd(0, s), y = rnd(0, s), w = rnd(12, 48), h = rnd(8, 26);
      const v = rnd(.65, 1.05);
      g.fillStyle = `rgb(${(136 * v) | 0},${(138 * v) | 0},${(142 * v) | 0})`;
      g.beginPath(); g.ellipse(x, y, w / 2, h / 2, rnd(0, 3), 0, 7); g.fill();
      g.strokeStyle = 'rgba(20,20,22,.45)'; g.lineWidth = 1.2; g.stroke();
    }
  }],
  bark: [128, (g, s) => {
    g.fillStyle = '#63513d'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 90; i++) {
      g.strokeStyle = `rgba(${rnd(20, 70) | 0},${rnd(14, 50) | 0},${rnd(8, 34) | 0},${rnd(.3, .8)})`;
      g.lineWidth = rnd(1, 3);
      const x = rnd(0, s);
      g.beginPath(); g.moveTo(x, 0);
      g.bezierCurveTo(x + rnd(-8, 8), s * .3, x + rnd(-8, 8), s * .6, x + rnd(-6, 6), s);
      g.stroke();
    }
  }],
  cloth: [128, (g, s) => {
    g.fillStyle = '#8a7a60'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 4000; i++) {
      g.fillStyle = `rgba(${rnd(40, 200) | 0},${rnd(40, 190) | 0},${rnd(30, 160) | 0},${rnd(.03, .12)})`;
      g.fillRect(rnd(0, s), rnd(0, s), rnd(.6, 2), rnd(.6, 2));
    }
  }],
  sign: [256, (g, s) => {
    g.fillStyle = '#3b2c1c'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 30; i++) {
      g.strokeStyle = `rgba(20,12,6,${rnd(.2, .5)})`; g.lineWidth = rnd(.6, 2);
      g.beginPath(); g.moveTo(0, rnd(0, s)); g.lineTo(s, rnd(0, s)); g.stroke();
    }
    g.strokeStyle = 'rgba(201,168,106,.75)'; g.lineWidth = 6;
    g.strokeRect(10, 10, s - 20, s - 20);
  }]
};
