/* Ashfall — finding a way round.
   Corner points are set out around every building, bench and gate, and linked wherever a person can
   walk straight from one to the next. A route is the shortest chain of corners from here to there.
   It is all worked out once, when the town is built: nothing that blocks the way moves after that. */

const ROOM = 0.5;   // a person is 0.4 from middle to edge: keep a little more than that clear
const BAND = 1.4;   // the same for the town wall, which is 0.9 from middle to edge

/** Squared distance from a point to the line from A to B. */
function toLine2(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz;
  let t = len2 ? ((px - ax) * dx + (pz - az) * dz) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const x = ax + dx * t - px, z = az + dz * t - pz;
  return x * x + z * z;
}

const side = (ax, az, bx, bz, px, pz) => (bx - ax) * (pz - az) - (bz - az) * (px - ax);

/** Squared distance between two lines: 0 when they cross. */
function lines2(ax, az, bx, bz, cx, cz, dx, dz) {
  if (side(ax, az, bx, bz, cx, cz) * side(ax, az, bx, bz, dx, dz) < 0 &&
      side(cx, cz, dx, dz, ax, az) * side(cx, cz, dx, dz, bx, bz) < 0) return 0;
  return Math.min(
    toLine2(ax, az, cx, cz, dx, dz), toLine2(bx, bz, cx, cz, dx, dz),
    toLine2(cx, cz, ax, az, bx, bz), toLine2(dx, dz, ax, az, bx, bz)
  );
}

export class Paths {
  /** circles: [{x, z, r}], walls: [[ax, az, bx, bz]], ring: { r, isGate(angle), gateHalf } */
  constructor(circles, walls, ring) {
    this.circles = circles.map((c) => ({ x: c.x, z: c.z, r: c.r }));
    this.walls = walls;
    this.ring = ring;
    this.corners = [];
    this.links = [];
    this.setCorners();
    this.linkCorners();
  }

  /* ---------------------------------------------------------- what is in the way */

  /** Can someone stand here? */
  free(x, z) {
    for (const c of this.circles) {
      const dx = x - c.x, dz = z - c.z, need = c.r + ROOM;
      if (dx * dx + dz * dz < need * need) return false;
    }
    for (const w of this.walls) if (toLine2(x, z, w[0], w[1], w[2], w[3]) < ROOM * ROOM) return false;
    return !this.inWall(x, z);
  }

  inWall(x, z) {
    return Math.abs(Math.hypot(x, z) - this.ring.r) < BAND && !this.ring.isGate(Math.atan2(z, x));
  }

  /** Can someone walk straight from A to B? */
  clear(ax, az, bx, bz, room = ROOM) {
    for (const c of this.circles) {
      const need = c.r + room;
      if (toLine2(c.x, c.z, ax, az, bx, bz) < need * need) return false;
    }
    for (const w of this.walls) if (lines2(ax, az, bx, bz, w[0], w[1], w[2], w[3]) < room * room) return false;
    return this.clearOfWall(ax, az, bx, bz);
  }

  clearOfWall(ax, az, bx, bz) {
    const inner = this.ring.r - BAND, outer = this.ring.r + BAND;
    if (Math.max(ax * ax + az * az, bx * bx + bz * bz) < inner * inner) return true;
    if (toLine2(0, 0, ax, az, bx, bz) > outer * outer) return true;
    // it touches the wall somewhere: every such place must be a gate
    const len = Math.hypot(bx - ax, bz - az), n = Math.ceil(len / 0.5) || 1;
    for (let i = 0; i <= n; i++) {
      if (this.inWall(ax + (bx - ax) * i / n, az + (bz - az) * i / n)) return false;
    }
    return true;
  }

  /* ---------------------------------------------------------- the map of corners */

  setCorners() {
    const around = (x, z, r) => {
      const n = Math.max(6, Math.ceil(4 + r * 1.2));
      const out = (r + ROOM + 0.12) / Math.cos(Math.PI / n); // far enough that the sides of the ring stay clear too
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        this.addCorner(x + Math.cos(a) * out, z + Math.sin(a) * out);
      }
    };
    for (const c of this.circles) around(c.x, c.z, c.r);
    for (const w of this.walls) { around(w[0], w[1], 0); around(w[2], w[3], 0); }
    const R = this.ring.r, n = 24;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      this.addCorner(Math.cos(a) * (R + BAND + 1.2), Math.sin(a) * (R + BAND + 1.2));
    }
    for (let k = 0; k < 4; k++) {
      for (const s of [-0.65, 0, 0.65]) {
        const a = k * Math.PI / 2 + s * this.ring.gateHalf;
        for (const r of [R - BAND - 0.6, R + BAND + 0.6]) this.addCorner(Math.cos(a) * r, Math.sin(a) * r);
      }
    }
  }

  addCorner(x, z) {
    if (this.free(x, z)) this.corners.push({ x, z });
  }

  linkCorners() {
    let all = this.corners;
    let links = all.map(() => []);
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i], b = all[j];
        if (!this.clear(a.x, a.z, b.x, b.z)) continue;
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        links[i].push([j, d]);
        links[j].push([i, d]);
      }
    }
    // keep the largest connected part: a corner in a sealed nook leads nowhere
    const part = new Int32Array(all.length).fill(-1);
    let best = -1, bestSize = 0;
    for (let i = 0; i < all.length; i++) {
      if (part[i] >= 0) continue;
      const todo = [i];
      let size = 0;
      part[i] = i;
      while (todo.length) {
        const k = todo.pop();
        size++;
        for (const [j] of links[k]) if (part[j] < 0) { part[j] = i; todo.push(j); }
      }
      if (size > bestSize) { bestSize = size; best = i; }
    }
    const to = new Int32Array(all.length).fill(-1);
    let n = 0;
    for (let i = 0; i < all.length; i++) if (part[i] === best) to[i] = n++;
    this.corners = all.filter((c, i) => to[i] >= 0);
    this.links = links.filter((l, i) => to[i] >= 0).map((l) => l.map(([j, d]) => [to[j], d]));
  }

  /* ---------------------------------------------------------- routes */

  /** Can someone stand here and get to the rest of the map? A nook sealed in by walls does not count. */
  open(x, z) {
    return this.free(x, z) && this.corners.some((c) => this.clear(x, z, c.x, c.z));
  }

  /** The nearest place to stand that is on the map: people and targets are often right up against a wall.
      When several are as near, take the one on the side of `from`. */
  nearest(x, z, from = null) {
    if (this.open(x, z)) return { x, z };
    const first = from ? Math.atan2(from.z - z, from.x - x) : 0;
    for (let r = 0.2; r < 9; r += r < 1 ? 0.2 : 0.5) {
      for (let i = 0; i < 16; i++) {
        const a = first + (i / 16) * Math.PI * 2;
        const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
        if (this.open(px, pz)) return { x: px, z: pz };
      }
    }
    return null;
  }

  /** The corners to walk by on the way from A to B. Empty when the way is clear, null when there is none. */
  route(ax, az, bx, bz) {
    if (this.clear(ax, az, bx, bz)) return [];
    const from = this.nearest(ax, az), to = this.nearest(bx, bz);
    if (!from || !to) return null;
    if (this.clear(from.x, from.z, to.x, to.z)) return [from, to];

    const n = this.corners.length;
    const cost = new Float64Array(n).fill(Infinity), left = new Float64Array(n);
    const back = new Int32Array(n).fill(-1), done = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const c = this.corners[i];
      left[i] = Math.hypot(c.x - to.x, c.z - to.z);
      if (this.clear(from.x, from.z, c.x, c.z)) cost[i] = Math.hypot(c.x - from.x, c.z - from.z);
    }
    let last = -1, total = Infinity;
    for (;;) {
      let i = -1, low = total;
      for (let k = 0; k < n; k++) if (!done[k] && cost[k] + left[k] < low) { low = cost[k] + left[k]; i = k; }
      if (i < 0) break;
      done[i] = 1;
      const c = this.corners[i];
      if (this.clear(c.x, c.z, to.x, to.z)) { total = cost[i] + left[i]; last = i; continue; }
      for (const [j, d] of this.links[i]) {
        if (cost[i] + d < cost[j]) { cost[j] = cost[i] + d; back[j] = i; }
      }
    }
    if (last < 0) return null;
    const out = [to];
    for (let i = last; i >= 0; i = back[i]) out.push(this.corners[i]);
    out.push(from);
    return out.reverse();
  }
}
