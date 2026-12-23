// A small immediate-mode toolkit: layout helpers, springs, input, glass
// panels and widgets. The interface is rebuilt only when something changed, so an idle window costs nothing.

// Drawing levels, back to front. Glass on a level refracts everything on the levels below.
const CONTENT = 0;
const CHROME = 1;
const PANEL = 2;
const TOP = 3;

const icon = {
	HOME: "\uE80F",
	SEARCH: "\uE721",
	LIBRARY: "\uE8F1",
	HEART: "\uEB51",
	HEART_FULL: "\uEB52",
	RECENT: "\uE81C",
	PLAYLISTS: "\uE8FD",
	SETTINGS: "\uE713",
	SHUFFLE: "\uE8B1",
	REPEAT: "\uE8EE",
	REPEAT_ONE: "\uE8ED",
	VOLUME: ["\uE74F", "\uE993", "\uE994", "\uE995"],
	QUEUE: "\uE90B",
	LYRICS: "\uE8BD",
	DEVICES: "\uE7F5",
	EXPAND: "\uE70E",
	COLLAPSE: "\uE70D",
	FULLSCREEN: "\uE740",
	MINI: "\uE8A7",
	MINIMIZE: "\uE921",
	MAXIMIZE: "\uE922",
	RESTORE: "\uE923",
	CLOSE: "\uE8BB",
	BACK: "\uE72B",
	FORWARD: "\uE72A",
	ADD: "\uE710",
	MORE: "\uE712",
	REMOVE: "\uE711",
	GAMING: "\uE7FC",
	EDIT: "\uE70F",
	PERSON: "\uE77B",
	ALBUM: "\uE93C",
	POWER: "\uE7E8",
	DOWNLOAD: "\uE896",
	CHECK: "\uE73E",
	TRASH: "\uE74D",
	OPEN: "\uE8A7",
	PALETTE: "\uE790",
	PLUGINS: "\uEA86",
};

class Rect {
	constructor(x, y, w, h) {
		this.x = x;
		this.y = y;
		this.w = w;
		this.h = h;
	}
	get right() {
		return this.x + this.w;
	}
	get bottom() {
		return this.y + this.h;
	}
	get cx() {
		return this.x + this.w * 0.5;
	}
	get cy() {
		return this.y + this.h * 0.5;
	}
	has(p) {
		return p[0] >= this.x && p[0] < this.x + this.w && p[1] >= this.y && p[1] < this.y + this.h;
	}
	inset(d) {
		return new Rect(this.x + d, this.y + d, Math.max(this.w - 2 * d, 0), Math.max(this.h - 2 * d, 0));
	}
	moved(dx, dy) {
		return new Rect(this.x + dx, this.y + dy, this.w, this.h);
	}
	meet(o) {
		const x = Math.max(this.x, o.x);
		const y = Math.max(this.y, o.y);
		return new Rect(x, y, Math.max(Math.min(this.right, o.right) - x, 0), Math.max(Math.min(this.bottom, o.bottom) - y, 0));
	}
	mix(o, t) {
		const m = (a, b) => a + (b - a) * t;
		return new Rect(m(this.x, o.x), m(this.y, o.y), m(this.w, o.w), m(this.h, o.h));
	}
	centered(w, h) {
		return new Rect(this.x + (this.w - w) * 0.5, this.y + (this.h - h) * 0.5, w, h);
	}
}
const rect = (x, y, w, h) => new Rect(x, y, w, h);
const EVERYWHERE = rect(-1e5, -1e5, 2e5, 2e5);

const alpha = (c, a) => [c[0], c[1], c[2], c[3] * a];
const opaque = (c) => [c[0], c[1], c[2], 1];
const mixColor = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
const NONE = [0, 0, 0, 0];
const WHITE = [1, 1, 1, 1];

function makeTheme(dark, accent) {
	const ink = (a) => (dark ? [1, 1, 1, a] : [0.07, 0.05, 0.08, a]);
	return {
		dark,
		text: ink(0.96),
		dim: ink(dark ? 0.66 : 0.7),
		faint: ink(dark ? 0.42 : 0.5),
		accent: opaque(accent),
		onAccent: luma(accent) > 0.5 ? [0.06, 0.02, 0.03, 1] : [1, 1, 1, 1],
		fill: ink(0.075),
		fillHover: ink(0.15),
		base: dark ? [0.035, 0.03, 0.045, 1] : [0.95, 0.94, 0.955, 1],
		glass: dark ? [0.05, 0.045, 0.07] : [0.98, 0.98, 1],
	};
}

class TextEdit {
	constructor(text = "") {
		this.set(text);
	}
	set(s) {
		this.text = s;
		this.caret = s.length;
		this.all = false;
	}
	insert(s) {
		const clean = Array.from(s.replace(/[\u0000-\u001f\u007f]/g, "")).slice(0, 20000).join("");
		if (!clean) return;
		this.dropSelection();
		this.text = this.text.slice(0, this.caret) + clean + this.text.slice(this.caret);
		this.caret += clean.length;
	}
	dropSelection() {
		if (this.all) this.set("");
	}
	/** Applies one key. Returns true when the text changed. */
	key(k) {
		const before = this.text;
		const left = Array.from(this.text.slice(0, this.caret)).pop()?.length ?? 0;
		const right = Array.from(this.text.slice(this.caret))[0]?.length ?? 0;
		if (k.text !== undefined) this.insert(k.text);
		else if (k.name === "SelectAll") this.all = this.text !== "";
		else if ((k.name === "Backspace" || k.name === "Delete") && this.all) this.dropSelection();
		else if (k.name === "Backspace") {
			this.text = this.text.slice(0, this.caret - left) + this.text.slice(this.caret);
			this.caret -= left;
		} else if (k.name === "Delete") this.text = this.text.slice(0, this.caret) + this.text.slice(this.caret + right);
		else if (k.name === "ArrowLeft") [this.caret, this.all] = [this.caret - left, false];
		else if (k.name === "ArrowRight") [this.caret, this.all] = [this.caret + right, false];
		else if (k.name === "Home") [this.caret, this.all] = [0, false];
		else if (k.name === "End") [this.caret, this.all] = [this.text.length, false];
		return before !== this.text;
	}
}

class Ui {
	constructor(gpu, opts = DEFAULTS) {
		this.gpu = gpu;
		this.opts = opts;
		this.theme = makeTheme(opts.dark, opts.accent);
		this.levels = [0, 1, 2, 3].map(() => new Level());
		this.level = CONTENT;
		this.input = { mouse: [0, 0], inside: false, down: false, pressed: false, released: false, right: false, wheel: 0, keys: [] };
		this.size = [1, 1];
		this.scale = 1;
		this.dt = 0;
		this.now = 0;
		this.cursor = "default";
		this.animating = false;
		/** Something drifts slowly; a lower frame rate is enough. */
		this.drifting = false;
		this.grip = null;
		this.alpha = 1;
		this.clip = EVERYWHERE;
		this.frame = 0;
		this.active = null;
		this.focus = null;
		this.showFocus = false;
		this.nav = [];
		this.enter = false;
		this.covers = [];
		this.coversBefore = [];
		this.springs = new Map();
		this.scrolls = new Map();
		this.art = new Map();
		this.palettes = new Map();
		this.artWanted = [];
	}

	begin(dt, now, scale, size) {
		this.frame++;
		this.dt = dt;
		this.now = now;
		this.scale = scale;
		this.size = size;
		this.animating = false;
		this.drifting = false;
		this.alpha = 1;
		this.level = CONTENT;
		this.cursor = "default";
		this.clip = EVERYWHERE;
		this.levels.forEach((l) => l.clear());
		this.coversBefore = this.covers;
		this.covers = [];
		if (this.input.pressed || this.input.right) {
			this.showFocus = false;
			this.focus = null;
		}
		this.navigate();
	}

	/** Tab and arrow keys move focus between the controls drawn last frame. */
	navigate() {
		let nav = this.nav;
		this.nav = [];
		this.enter = false;
		if (!nav.length) return;
		// While a panel is open, focus stays inside it.
		const top = nav.reduce((m, n) => Math.max(m, n[0]), 0);
		if (top >= PANEL) nav = nav.filter((n) => n[0] >= PANEL);
		const here = nav.findIndex((n) => n[1] === this.focus);
		const grip = this.grip !== null && this.grip === this.focus;
		this.grip = null;
		this.input.keys = this.input.keys.filter((k) => {
			let to = -1;
			if (grip && (k.name === "ArrowLeft" || k.name === "ArrowRight")) return true;
			if (k.name === "Tab") {
				const n = nav.length;
				to = here < 0 ? (k.back ? n - 1 : 0) : (here + (k.back ? n - 1 : 1)) % n;
			} else if (k.name?.startsWith("Arrow") && this.showFocus && here >= 0) {
				const from = nav[here][2];
				let best = Infinity;
				nav.forEach((n, i) => {
					const dx = n[2].cx - from.cx;
					const dy = n[2].cy - from.cy;
					const [along, across] = {
						ArrowUp: [-dy, dx],
						ArrowDown: [dy, dx],
						ArrowLeft: [-dx, dy],
						ArrowRight: [dx, dy],
					}[k.name];
					const score = along + Math.abs(across) * 2.5;
					if (along > 2 && score < best) [best, to] = [score, i];
				});
			} else if (k.name === "Enter" && this.showFocus && here >= 0) {
				this.enter = true;
				return false;
			} else return true;
			if (to < 0) return true;
			this.focus = nav[to][1];
			this.showFocus = true;
			return false;
		});
	}

	end() {
		const i = this.input;
		if (i.released) this.active = null;
		i.pressed = i.released = i.right = false;
		i.wheel = 0;
		i.keys.length = 0;
		if (this.springs.size > 600) {
			for (const [k, s] of this.springs) if (s.seen < this.frame - 240) this.springs.delete(k);
		}
	}

	// ---- motion ----

	get still() {
		return this.opts.reducedMotion;
	}

	/** Moves toward `target` like a damped spring. `bounce` 0 settles without overshoot, 1 is lively. */
	spring(key, target, speed, bounce) {
		let s = this.springs.get(key);
		if (!s) this.springs.set(key, (s = { value: target, velocity: 0, seen: 0 }));
		s.seen = this.frame;
		if (this.still) {
			s.value = target;
			s.velocity = 0;
			return target;
		}
		const dt = this.dt * this.opts.motionSpeed;
		const k = speed * speed;
		const c = 2 * speed * (1 - 0.62 * bounce);
		const steps = clamp(Math.ceil(dt * speed * 2), 1, 32);
		const h = dt / steps;
		for (let i = 0; i < steps; i++) {
			s.velocity += (k * (target - s.value) - c * s.velocity) * h;
			s.value += s.velocity * h;
		}
		const near = 0.0015 * Math.max(Math.abs(target), 1);
		if (Math.abs(s.value - target) < near && Math.abs(s.velocity) < near * speed) {
			s.value = target;
			s.velocity = 0;
		} else this.animating = true;
		return s.value;
	}
	setSpring(key, value) {
		this.springs.set(key, { value, velocity: 0, seen: this.frame });
	}
	velocity(key) {
		return this.springs.get(key)?.velocity ?? 0;
	}

	// ---- input ----

	/** Marks an area so that things on lower levels ignore the pointer there. */
	cover(r) {
		this.covers.push([this.level, r]);
	}
	mouseFree(r) {
		const m = this.input.mouse;
		return this.input.inside && r.has(m) && this.clip.has(m) && !this.coversBefore.some(([l, c]) => l > this.level && c.has(m));
	}
	hit(key, r) {
		const seen = r.meet(this.clip);
		if (seen.w > 4 && seen.h > 4) this.nav.push([this.level, key, r]);
		const over = this.mouseFree(r) && (this.active === null || this.active === key);
		if (over && this.input.pressed) this.active = key;
		const held = this.active === key && this.input.down;
		const focused = this.showFocus && this.focus === key;
		const clicked = (over && this.input.released && this.active === key) || (focused && this.enter);
		if (over) this.cursor = "pointer";
		if (focused) this.stroke(r.inset(-3), 12, 2, this.theme.accent);
		const glow = this.spring(`${key}~g`, over || focused ? 1 : 0, 22, 0);
		const press = this.spring(`${key}~p`, held && over ? 1 : 0, 26, 0.75);
		return { hover: over, clicked, right: over && this.input.right, glow, press };
	}
	dragging(key) {
		return this.active === key && this.input.down;
	}
	/** Takes a key press if it is waiting. */
	take(name) {
		const at = this.input.keys.findIndex((k) => k.name === name);
		if (at >= 0) this.input.keys.splice(at, 1);
		return at >= 0;
	}

	// ---- drawing ----

	clipPx() {
		const c = this.clip;
		const s = this.scale;
		return [c.x * s, c.y * s, c.right * s, c.bottom * s];
	}
	clipped(r, body) {
		const before = this.clip;
		this.clip = before.meet(r);
		const out = body();
		this.clip = before;
		return out;
	}
	on(level, body) {
		const before = [this.level, this.clip];
		this.level = level;
		this.clip = EVERYWHERE;
		const out = body();
		[this.level, this.clip] = before;
		return out;
	}
	faded(a, body) {
		const before = this.alpha;
		this.alpha *= clamp(a, 0, 1);
		const out = body();
		this.alpha = before;
		return out;
	}

	shape(r, radius, kind, soft, angle, c0, c1, e0 = 0, e1 = 0, e2 = 0) {
		const grow = soft * 1.2 + 2;
		const c = this.clip;
		const a = this.alpha;
		if (
			a <= 0.003 ||
			r.x - grow >= Math.min(c.right, this.size[0]) ||
			r.right + grow <= Math.max(c.x, 0) ||
			r.y - grow >= Math.min(c.bottom, this.size[1]) ||
			r.bottom + grow <= Math.max(c.y, 0)
		)
			return;
		const list = this.levels[this.level].shapes;
		const i = list.room(SHAPE_FLOATS);
		const f = list.a;
		const s = this.scale;
		f[i] = r.x * s;
		f[i + 1] = r.y * s;
		f[i + 2] = r.w * s;
		f[i + 3] = r.h * s;
		f[i + 4] = c.x * s;
		f[i + 5] = c.y * s;
		f[i + 6] = c.right * s;
		f[i + 7] = c.bottom * s;
		f[i + 8] = c0[0];
		f[i + 9] = c0[1];
		f[i + 10] = c0[2];
		f[i + 11] = c0[3] * a;
		f[i + 12] = c1[0];
		f[i + 13] = c1[1];
		f[i + 14] = c1[2];
		f[i + 15] = c1[3] * a;
		f[i + 16] = radius * s;
		f[i + 17] = soft * s;
		f[i + 18] = kind;
		f[i + 19] = angle;
		f[i + 20] = e0;
		f[i + 21] = e1;
		f[i + 22] = e2;
		f[i + 23] = 0;
	}
	fill(r, radius, c) {
		if (c[3] > 0.002) this.shape(r, radius, 0, 0, 0, c, c);
	}
	/** Two-color fill; the angle is in radians, 0 is left to right. */
	gradient(r, radius, angle, from, to) {
		this.shape(r, radius, 0, 0, angle, from, to);
	}
	shadow(r, radius, soft, c) {
		this.shape(r, radius, 1, soft, 0, c, c);
	}
	stroke(r, radius, width, c) {
		this.shape(r, radius, 4, 0, 0, c, c, width * this.scale);
	}
	arc(r, start, sweep, width, c) {
		this.shape(r, 0, 7, 0, 0, c, c, start, sweep, width * this.scale);
	}
	/** Morphs between a play triangle (0) and pause bars (1). */
	playPause(r, morph, c) {
		if (c[3] > 0.002) this.shape(r, 0, 5, 0, 0, c, c, clamp(morph, 0, 1));
	}
	skip(r, forward, c) {
		this.shape(r, 0, 6, 0, 0, c, c, forward ? 1 : -1);
	}
	spinner(r, c) {
		this.animating = true;
		this.arc(r, (this.now * 5) % (Math.PI * 2), 4.2, 2.5, c);
	}

	glass(r, g = {}) {
		const o = this.opts;
		const s = this.scale;
		const { radius = 26, tint = 1, shadow = 0.34, frost = 1, opacity = 1, press, stretch = [0, 0], joined } = g;
		const small = Math.min(Math.min(r.w, r.h) * 0.5, 60);
		const bevel = Math.min(8 + 34 * o.thickness, small * 0.9);
		const lively = o.elastic && !o.reducedMotion;
		const c = this.theme.glass;
		const list = this.levels[this.level].glass;
		const i = list.room(GLASS_FLOATS);
		const depth = (4 + 34 * o.refraction) * Math.min(o.refraction, 0.2) * 5 * s * clamp(bevel / 24, 0.35, 1.4);
		const j = joined?.[0];
		list.a.set(
			[
				r.x * s, r.y * s, r.w * s, r.h * s,
				j ? j.x * s : 0, j ? j.y * s : 0, j ? j.w * s : 0, j ? j.h * s : 0,
				c[0], c[1], c[2], clamp(o.tint * tint, 0, 0.95),
				radius * s, (joined?.[1] ?? 0) * s, (joined?.[2] ?? 0) * s, bevel * s,
				depth, o.dispersion * 0.55, (1 + 88 * o.blur * o.blur) * frost * s, o.glint * 1.5,
				press && lively ? press[0][0] * s : 0, press && lively ? press[0][1] * s : 0, press && lively ? press[1] * s : 0, opacity * this.alpha,
				lively ? stretch[0] : 0, lively ? stretch[1] : 0, 1.35, shadow,
			],
			i,
		);
		this.cover(r);
	}

	// ---- text ----

	text(s, x, y, size, face, c) {
		return this.textIn(s, rect(x, y, Infinity, 0), size, face, c)[0];
	}
	/** Text inside a box: `align` 0 left, 1 center, 2 right. Longer text ends in an ellipsis. Returns its size. */
	textIn(s, r, size, face, c, align = 0, lines = 1) {
		if (!s || r.w < 1) return [0, 0];
		const line = size * 1.32;
		const k = this.scale;
		if (r.y > Math.min(this.clip.bottom, this.size[1]) || r.y + line * lines < Math.max(this.clip.y, -line) || this.alpha <= 0.003)
			return [Math.min(r.w, 1e4), line];
		const l = this.gpu.text.layout(s, size * k, face, r.w * k, lines);
		if (c[3] * this.alpha > 0.002)
			this.gpu.text.place(this.levels[this.level].texts, l, Math.round(r.x * k), Math.round(r.y * k), r.w * k, align, c, this.alpha, this.clipPx());
		return [l.w / k, l.h / k];
	}
	/** Height that text will take, without drawing it. */
	measure(s, size, face, width, lines) {
		return this.gpu.text.layout(s, size * this.scale, face, width * this.scale, lines).h / this.scale;
	}
	width(s, size, face) {
		return s ? this.gpu.text.lineWidth(s, face, Math.round(size * this.scale * 8)) / this.scale : 0;
	}
	/** One piece of a lyric line. `fill` is how far the light has come, `down` lets it run from top to bottom. */
	lyric(text, size, x, y, c, { scale = 1, blur = 0, glow = 0, fill = 1, bright = 1, dim = 1, down = false }) {
		if (!text.trim() || this.alpha <= 0.003) return;
		const k = this.scale;
		const size8 = Math.round(size * k * 8);
		const t = this.gpu.text;
		const run = t.raster(text, "lyric", size8, Math.round((size8 / 8) * 1.32), t.lineWidth(text, "lyric", size8));
		const list = this.levels[this.level].texts;
		const i = list.room(SHAPE_FLOATS);
		const w = run.w * scale;
		const h = run.h * scale;
		const left = x * k - run.pad - (w - run.w) / 2;
		const top = y * k - run.pad - (h - run.h) / 2;
		list.a.set([left, top, w, h, ...this.clipPx(), c[0], c[1], c[2], this.alpha, bright, dim, fill, down ? -run.pad : run.pad], i);
		list.a.set([blur * k, (0.12 + 0.24 * glow) * size * k, 9, glow, run.x, run.y, run.layer, scale], i + 16);
	}
	/** One of the pictures in PATHS, in one color. */
	path(name, x, y, size, c) {
		if (this.alpha <= 0.003) return;
		const px = Math.round(size * this.scale);
		const l = { rows: [name], widths: [px], size8: px * 8, face: "path", height: px };
		this.gpu.text.place(this.levels[this.level].texts, l, Math.round(x * this.scale), Math.round(y * this.scale), px, 0, c, this.alpha, this.clipPx());
	}
	icon(glyph, r, size, c) {
		this.textIn(glyph, r.centered(size * 2, size * 1.32), size, "icon", c, 1);
	}

	// ---- artwork ----

	artReady(url, art) {
		if (!art) {
			this.art.set(url, { state: "missing" });
			return;
		}
		const used = new Set();
		let oldest = null;
		for (const [key, a] of this.art) {
			if (a.state !== "ready") continue;
			used.add(a.layer);
			if (!oldest || a.used < oldest[1].used) oldest = [key, a];
		}
		let layer = 0;
		while (used.has(layer)) layer++;
		if (layer >= this.gpu.thumbLayers) {
			// Reuse the slot that has gone longest without being drawn.
			layer = oldest[1].layer;
			this.art.delete(oldest[0]);
			this.palettes.delete(oldest[0]);
		}
		this.gpu.uploadThumb(layer, art.mips);
		this.art.set(url, { state: "ready", layer, since: this.now, used: this.frame });
		this.palettes.set(url, art.palette);
	}
	coverArt(url, r, radius, zoom, glyph) {
		const c = this.clip;
		if (
			this.alpha <= 0.003 || r.x >= Math.min(c.right, this.size[0]) || r.right <= Math.max(c.x, 0) ||
			r.y >= Math.min(c.bottom, this.size[1]) || r.bottom <= Math.max(c.y, 0)
		)
			return;
		const empty = this.theme.dark ? [0.13, 0.12, 0.15, 1] : [0.84, 0.83, 0.86, 1];
		let a = null;
		if (url) {
			a = this.art.get(url);
			if (!a) {
				this.art.set(url, { state: "waiting" });
				this.artWanted.push(url);
			}
		}
		if (a?.state === "ready") {
			a.used = this.frame;
			const t = this.still ? 1 : clamp((this.now - a.since) * 4.5, 0, 1);
			if (t < 1) this.animating = true;
			this.shape(r, radius, 2, 0, 0, WHITE, empty, a.layer, zoom, t);
		} else {
			this.fill(r, radius, empty);
			this.icon(glyph, r, Math.min(r.w * 0.32, 54), this.theme.faint);
		}
	}
	hero(r, radius, zoom) {
		this.shape(r, radius, 3, 0, 0, WHITE, NONE, 0, zoom);
	}
	/** Artwork lives on the graphics card; after that was reset everything is requested again. */
	forgetArt() {
		this.art.clear();
		this.palettes.clear();
	}
	/** Artwork that failed to load is tried again on the next visit. */
	retryMissingArt() {
		for (const [k, a] of this.art) if (a.state === "missing") this.art.delete(k);
	}

	// ---- widgets ----

	/** Round icon button. Returns true when clicked. */
	iconButton(key, x, y, d, glyph, size, on = false) {
		const r = rect(x - d * 0.5, y - d * 0.5, d, d);
		const h = this.hit(key, r);
		const grow = 1 - 0.1 * h.press;
		this.fill(r.centered(d * grow, d * grow), d * 0.5, alpha(this.theme.fillHover, h.glow));
		const base = on ? this.theme.accent : this.theme.dim;
		this.icon(glyph, r, size * (1 + 0.06 * h.glow - 0.12 * h.press), mixColor(base, on ? base : this.theme.text, h.glow));
		if (on) this.fill(rect(x - 2, r.bottom - 5, 4, 4), 2, base);
		return h.clicked;
	}

	/** Pill button with a label. `strong` uses the accent color. Returns [clicked, width]. */
	button(key, x, y, label, glyph, strong) {
		const lead = glyph ? 24 : 0;
		const r = rect(x, y, this.width(label, 14, "semibold") + lead + 36, 38);
		const h = this.hit(key, r);
		const t = this.theme;
		const bg = strong
			? [...t.accent.slice(0, 3).map((v) => Math.min(v * (1 + 0.1 * h.glow), 1)), 1]
			: mixColor(t.fill, t.fillHover, 0.35 + 0.65 * h.glow);
		const fg = strong ? t.onAccent : t.text;
		this.fill(r.inset(1.5 * h.press - 0.8 * h.glow), 19, bg);
		if (glyph) this.icon(glyph, rect(r.x + 14, r.y, 20, r.h), 14, fg);
		this.text(label, r.x + 18 + lead, r.y + 9.5, 14, "semibold", fg);
		return [h.clicked, r.w];
	}

	/** Returns the new value while it is being changed, otherwise null. `wheel` lets the mouse wheel change it. */
	slider(key, r, value, thick, wheel = true) {
		const h = this.hit(key, rect(r.x - 6, r.y - 4, r.w + 12, r.h + 8));
		value = clamp(value, 0, 1);
		let out = null;
		if (this.dragging(key) || (h.hover && this.input.pressed)) {
			out = value = clamp((this.input.mouse[0] - r.x) / Math.max(r.w, 1), 0, 1);
		}
		if (wheel && h.hover && this.input.wheel) {
			out = value = clamp(value + Math.sign(this.input.wheel) * 0.04, 0, 1);
			this.input.wheel = 0;
		}
		if (this.showFocus && this.focus === key) {
			this.grip = key;
			for (const [k, d] of [["ArrowLeft", -0.05], ["ArrowRight", 0.05]]) {
				if (this.take(k)) out = value = clamp(value + d, 0, 1);
			}
		}
		const live = Math.max(h.glow, h.press);
		const t = thick * (1 + 0.5 * live);
		const y = r.cy;
		const c = this.theme.text;
		this.fill(rect(r.x, y - t * 0.5, r.w, t), t * 0.5, alpha(c, 0.2));
		this.fill(rect(r.x, y - t * 0.5, Math.max(r.w * value, t), t), t * 0.5, c);
		const k = 11 + 4 * live;
		const x = clamp(r.x + r.w * value, r.x, r.right);
		this.shadow(rect(x - k * 0.5, y - k * 0.5 + 1, k, k), k * 0.5, 4, [0, 0, 0, 0.35 * live]);
		this.fill(rect(x - k * 0.5, y - k * 0.5, k, k), k * 0.5, c);
		return out;
	}

	toggle(key, x, y, on) {
		const r = rect(x, y, 44, 26);
		const h = this.hit(key, r);
		const t = this.spring(`${key}~t`, on ? 1 : 0, 24, 0.45);
		this.fill(r, 13, mixColor(alpha(this.theme.text, 0.2), this.theme.accent, clamp(t, 0, 1)));
		const stretch = 6 * h.press;
		const kx = r.x + 3 + (18 - stretch) * t;
		this.shadow(rect(kx, r.y + 4, 20 + stretch, 20), 10, 4, [0, 0, 0, 0.3]);
		this.fill(rect(kx, r.y + 3, 20 + stretch, 20), 10, WHITE);
		return h.clicked;
	}

	/** Single-line text field. Returns true when the text changed. */
	textField(r, edit, hint, size, active) {
		if (this.mouseFree(r)) this.cursor = "text";
		let changed = false;
		if (active) {
			this.input.keys = this.input.keys.filter((k) => {
				if (["Enter", "Escape", "ArrowUp", "ArrowDown", "Tab", "PageUp", "PageDown"].includes(k.name)) return true;
				changed = edit.key(k) || changed;
				return false;
			});
		}
		const y = r.y + (r.h - size * 1.32) * 0.5;
		const c = this.theme;
		const caret = this.width(edit.text.slice(0, edit.caret), size, "regular");
		const shift = Math.max(caret - r.w + 8, 0);
		this.clipped(r, () => {
			if (!edit.text) this.text(hint, r.x, y, size, "regular", c.faint);
			else {
				if (edit.all) this.fill(rect(r.x - shift, y, this.width(edit.text, size, "regular"), size * 1.35), 4, alpha(c.accent, 0.45));
				this.text(edit.text, r.x - shift, y, size, "regular", c.text);
			}
			if (active) this.fill(rect(r.x + caret - shift, y + 1, 1.6, size * 1.25), 0.8, c.accent);
		});
		return changed;
	}

	/** Scrollable area. The body receives the scroll offset and returns the content height. */
	scroll(key, view, body) {
		let wheel = 0;
		if (this.mouseFree(view)) {
			wheel = this.input.wheel;
			this.input.wheel = 0;
		}
		let page = 0;
		if (this.level === CONTENT) {
			if (this.take("PageDown")) page += view.h * 0.8;
			if (this.take("PageUp")) page -= view.h * 0.8;
		}
		let s = this.scrolls.get(key);
		if (!s) this.scrolls.set(key, (s = { at: 0, target: 0 }));
		s.target += page - wheel;
		if (s.limit !== undefined) s.target = clamp(s.target, 0, s.limit);
		s.at += (s.target - s.at) * (this.still ? 1 : 1 - Math.exp(-this.dt * 16));
		if (Math.abs(s.target - s.at) < 0.3) s.at = s.target;
		else this.animating = true;
		const at = s.at;
		const height = this.clipped(view, () => body(at));
		const limit = Math.max(height - view.h, 0);
		s.limit = limit;
		let target = clamp(s.target, 0, limit);
		if (limit > 1) {
			// Pages run behind the window buttons and the player, their bar stays between the two.
			const track = this.level === CONTENT ? rect(view.x, view.y + 62, view.w, view.h - 174) : rect(view.x, view.y + 4, view.w, view.h - 8);
			const len = Math.max((track.h * view.h) / height, 36);
			const travel = track.h - len;
			const bar = rect(track.right - 9, track.y + travel * clamp(at / limit, 0, 1), 5, len);
			const barKey = `${key}~bar`;
			const over = this.mouseFree(rect(track.right - 14, track.y, 14, track.h));
			if (over && this.input.pressed && this.active === null) this.active = barKey;
			if (this.dragging(barKey)) target = clamp((this.input.mouse[1] - track.y - len * 0.5) / Math.max(travel, 1), 0, 1) * limit;
			const lit = this.spring(`${barKey}~g`, over || this.dragging(barKey) ? 0.5 : 0.16, 18, 0);
			this.fill(bar, 2.5, alpha(this.theme.text, lit));
		}
		if (s.target !== target) this.animating = true;
		s.target = target;
	}
	scrollTo(key, y, now) {
		let s = this.scrolls.get(key);
		if (!s) this.scrolls.set(key, (s = { at: 0, target: 0 }));
		s.target = y;
		s.limit = undefined;
		if (now) s.at = y;
	}
}
