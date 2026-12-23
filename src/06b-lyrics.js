// Animated lyrics in the style of the Spicy Lyrics plugin: words fill with light, grow and glow as they are sung,
// long notes ripple letter by letter, other lines are dimmed and blurred, and breaks show three dots.
// A song's lyrics are { source, instrumental, lines }. A line is
//   { start, end, text, words, right, small, dots }     times in ms, start is null when the song has no timing
// and `words`, when known, is a list of { text, start, end, joined } (joined: no space before the next one).

/** A break at least this long gets dots. */
const BREAK_MS = 3000;
/** How much of a word the bright-to-dim edge covers. */
const EDGE = 0.2;

/** Smooth curve through [time, value] points. */
function curve(points) {
	return (t) => {
		if (t <= points[0][0]) return points[0][1];
		const i = points.findIndex((p) => p[0] >= t);
		if (i < 0) return points.at(-1)[1];
		const [t0, a] = points[i - 1];
		const [t1, b] = points[i];
		const k = (t - t0) / (t1 - t0);
		return a + (b - a) * k * k * (3 - 2 * k);
	};
}
const wordScale = curve([[0, 0.95], [0.7, 1.04], [1, 1]]);
const wordLift = curve([[0, 0.01], [0.9, -1 / 60], [1, 0]]);
const wordGlow = curve([[0, 0], [0.15, 1], [0.6, 1], [1, 0]]);
const dotScale = curve([[0, 0.75], [0.7, 1.05], [1, 1]]);
const dotLight = curve([[0, 0.35], [0.6, 1], [1, 1]]);

/** Adds ends to lines that have none and dots to long breaks. */
function finishLyrics(lines) {
	if (!lines.length || lines[0].start === null) return lines;
	const lead = lines.filter((l) => !l.small);
	lead.forEach((l, i) => (l.end ??= lead[i + 1]?.start ?? l.start + 6000));
	const out = [];
	let last = 0;
	for (const l of lines) {
		// Spotify marks breaks with an empty line; the dots take its place.
		if (!l.small && !l.text) continue;
		if (!l.small && l.start - last >= BREAK_MS) out.push({ start: last, end: l.start, text: "", dots: true });
		out.push(l);
		if (!l.small) last = Math.max(last, l.end);
	}
	return out;
}

const lyricsView = {
	note(ui, r, text) {
		ui.textIn(text, rect(r.x, r.y + r.h * 0.42, r.w, 0), 18, "regular", ui.theme.dim, 0, 3);
	},

	view(ui, s, r, size) {
		const c = ui.theme;
		if (s.lyrics.state === "failed") return this.note(ui, r, "Lyrics could not be loaded right now.");
		if (s.lyrics.state !== "ready") return ui.spinner(rect(r.x, r.y + r.h * 0.42, 26, 26), c.dim);
		const found = s.lyrics.value;
		if (found?.instrumental) return this.note(ui, r, "This one is instrumental.");
		if (!found?.lines.length) return this.note(ui, r, "No lyrics found for this song.");
		const lines = found.lines;
		const synced = lines[0].start !== null;
		const now = s.nowMs;
		if (synced && ui.mouseFree(r) && ui.input.wheel) {
			s.lyricShift -= ui.input.wheel;
			ui.input.wheel = 0;
			s.lyricTouch = ui.now + 3;
		}
		if (s.lyricShift && ui.now > s.lyricTouch) s.lyricShift = 0;

		const sheet = this.layout(ui, found, r.w, size);
		const active = lines.findLastIndex((l) => l.start !== null && !l.small && l.start <= now + 120);
		// Positions first: lines wrap and dots open and close, so each depends on everything above.
		let total = 0;
		const rows = lines.map((l, i) => {
			let h = sheet[i].h;
			if (l.dots) h *= ui.spring(`dots/${i}`, now >= l.start && now < l.end - 250 ? 1 : 0, 12, 0.1);
			const at = total;
			total += h + (l.dots ? h * 0.5 : l.small || lines[i + 1]?.small ? size * 0.25 : size * 0.75);
			return [at, h];
		});
		const draw = (base) => {
			lines.forEach((l, i) => {
				const y = base + rows[i][0];
				const h = rows[i][1];
				if (h < 1 || y + h < r.y || y > r.bottom) return;
				// Soft fade at the top and bottom instead of a hard cut.
				const edge = clamp(Math.min(y + h * 0.5 - r.y, r.bottom - y - h * 0.5) / 80, 0, 1);
				if (edge > 0) ui.faded(edge, () => this.line(ui, s, l, i, sheet[i], rect(r.x, y, r.w, h), size, now, synced ? Math.abs(i - active) : 0));
			});
		};
		if (synced) {
			const focus = active < 0 ? 0 : rows[active][0] + rows[active][1] * 0.5;
			s.lyricShift = clamp(s.lyricShift, -focus, Math.max(total - focus, 0));
			const scroll = ui.spring("lyric-scroll", focus + s.lyricShift, 8, 0.1);
			ui.clipped(rect(r.x - 20, r.y, r.w + 40, r.h), () => draw(r.y + r.h * 0.4 - scroll));
			// The light moves through the words all the time while someone sings.
			if (s.playback.playing && lines.some((l) => now >= l.start - 50 && now < l.end + 50)) ui.animating = true;
		} else {
			ui.scroll(`lyrics/${s.lyricsFor}`, r, (at) => {
				draw(r.y + 40 - at);
				return total + 120;
			});
		}
		ui.text(`Lyrics from ${found.source}`, r.x, r.bottom + 10, 12, "regular", c.faint);
	},

	/** Splits every line into placed pieces. Kept until the song, the width or the size changes. */
	layout(ui, found, width, size) {
		const w = Math.round(width);
		const font = document.fonts.check('700 20px "SpicyLyrics"');
		const old = ui.sheet;
		if (old?.found === found && old.w === w && old.size === size && old.scale === ui.scale && old.font === font) return old.lines;
		if (old && old.font !== font) ui.gpu.text.forget("lyric");
		const lines = found.lines.map((l) => {
			if (l.dots) return { pieces: [], h: size * 0.9 };
			const fs = l.small ? size * 0.68 : size;
			const pitch = fs * 1.22;
			const pieces = l.words ? this.wrapWords(ui, l, w, fs) : this.wrapLine(ui, l.text || "\u266A", w, fs);
			const count = (pieces.at(-1)?.row ?? 0) + 1;
			for (const p of pieces) p.y = p.row * pitch;
			if (l.right) {
				for (let row = 0; row < count; row++) {
					const own = pieces.filter((p) => p.row === row);
					const shift = w - Math.max(...own.map((p) => p.x + p.w));
					for (const p of own) {
						p.x += shift;
						p.middle += shift;
					}
				}
			}
			return { pieces, h: count * pitch, fs, rows: count };
		});
		ui.sheet = { found, w, size, scale: ui.scale, font, lines };
		return lines;
	},
	wrapLine(ui, text, w, fs) {
		const l = ui.gpu.text.layout(text, fs * ui.scale, "lyric", w * ui.scale, 6);
		return l.rows.map((t, row) => ({ text: t, x: 0, w: l.widths[row] / ui.scale, row }));
	},
	wrapWords(ui, l, w, fs) {
		const space = ui.width(" ", fs, "lyric");
		const pieces = [];
		let x = 0;
		let row = 0;
		for (let i = 0; i < l.words.length; ) {
			// Syllables of one word stay together on a row.
			const group = [];
			do group.push(l.words[i++]);
			while (group.at(-1).joined && i < l.words.length);
			const widths = group.map((g) => ui.width(g.text, fs, "lyric"));
			const total = widths.reduce((a, b) => a + b, 0);
			if (x > 0 && x + total > w) {
				x = 0;
				row++;
			}
			const middle = x + total / 2;
			group.forEach((g, k) => {
				const piece = { text: g.text, start: g.start, end: g.end, x, w: widths[k], row, middle };
				const letters = Array.from(g.text);
				// Held notes ripple through their letters.
				if (g.end - g.start >= 1000 && letters.length > 1 && letters.length <= 12) {
					let before = "";
					piece.letters = letters.map((ch) => {
						const lx = ui.width(before, fs, "lyric");
						before += ch;
						return { text: ch, x: lx };
					});
				}
				pieces.push(piece);
				x += widths[k];
			});
			x += space;
		}
		return pieces;
	},

	/** How far a syllable moves when its word shrinks, so that the word stays in one piece. */
	pull: (p, scale) => (p.x + p.w / 2 - p.middle) * (Math.min(scale, 1) - 1),

	line(ui, s, l, i, sheet, r, size, now, distance) {
		const key = `ly/${i}`;
		const timed = l.start !== null;
		const on = timed && now >= l.start && now < l.end;
		const sung = timed && now >= l.end;
		const rich = s.settings.lyricEffects && !ui.still;
		if (l.dots) return this.dots(ui, l, key, r, size, now);
		let hover = 0;
		if (timed) {
			const hit = ui.hit(key, r);
			hover = hit.glow;
			if (hit.clicked) {
				s.seek(l.start);
				s.lyricShift = 0;
			}
		}
		const rest = sung ? 0.497 : 0.51;
		const light = timed ? ui.spring(`${key}~a`, on ? 1 : rest, 12, 0) : 1;
		// Looking around in the lyrics makes everything sharp.
		const blurry = rich && timed && !on && !s.lyricShift && QUALITY[ui.opts.preset][0] > 1;
		const blur = ui.spring(`${key}~b`, blurry ? Math.min(distance * 1.25, 5) * (size / 34) : 0, 9, 0) * (1 - hover);
		const bright = l.small ? 0.6 : 0.95;
		const dim = l.small ? 0.3 : 0.5;
		const c = ui.theme.text;
		ui.faded(Math.max(light, hover), () => {
			for (let k = 0; k < sheet.pieces.length; k++) {
				const p = sheet.pieces[k];
				const x = r.x + p.x;
				const y = r.y + p.y;
				if (p.start === undefined) {
					// Only the line is timed: the light runs through it from top to bottom.
					const t = on ? (now - l.start) / Math.max(l.end - l.start, 1) : 1;
					const fill = (-EDGE + (1 + EDGE) * t) * sheet.rows - p.row;
					ui.lyric(p.text, sheet.fs, x, y, c, { blur, bright, dim: on ? dim : bright, fill, down: true });
				} else if (!on) {
					// The last movement of a finished line still settles.
					const scale = rich && distance <= 1 ? ui.spring(`${key}/${k}~s`, sung ? 1 : 0.95, 5.5, 0.58) : rich && !sung ? 0.95 : 1;
					ui.lyric(p.text, sheet.fs, x + this.pull(p, scale), y, c, { blur, bright, dim: bright, fill: 1, scale });
				} else this.word(ui, p, `${key}/${k}`, x, y, sheet.fs, now, c, bright, dim, rich);
			}
		});
	},

	word(ui, p, key, x, y, fs, now, c, bright, dim, rich) {
		const t = clamp((now - p.start) / Math.max(p.end - p.start, 1), 0, 1);
		const fill = -EDGE + (1 + EDGE) * t;
		if (!rich) return ui.lyric(p.text, fs, x, y, c, { bright, dim, fill });
		if (p.letters) {
			const n = p.letters.length;
			const at = t * n - 0.5;
			const lively = t > 0 && t < 1 ? 1 : 0;
			const power = ui.spring(`${key}~e`, lively, 7.4, 0.3);
			p.letters.forEach((ch, i) => {
				const near = Math.exp(-((i - at) ** 2) / 2.4) * power;
				const own = clamp(t * n - i, 0, 1);
				const base = ui.spring(`${key}/${i}~s`, t > 0 ? 1 : 0.95, 6, 0.2);
				ui.lyric(ch.text, fs, x + ch.x + this.pull(p, base), y - near * fs * 0.05, c, {
					bright,
					dim,
					fill: -EDGE + (1 + EDGE) * own,
					scale: base + 0.13 * near,
					glow: Math.max(near, 0.2 * power * own) * 0.5,
				});
			});
			return;
		}
		const scale = ui.spring(`${key}~s`, wordScale(t), 5.5, 0.58);
		const lift = ui.spring(`${key}~y`, wordLift(t), 9.1, 0.77);
		const glow = ui.spring(`${key}~l`, wordGlow(t), 7.4, 0.71);
		ui.lyric(p.text, fs, x + this.pull(p, scale), y + lift * fs, c, { bright, dim, fill, scale, glow: Math.max(glow, 0) * 0.35 });
	},

	/** Three dots that light up one after another during a break. */
	dots(ui, l, key, r, size, now) {
		const step = (l.end - l.start) / 3;
		const open = clamp(r.h / (size * 0.9), 0, 1);
		for (let i = 0; i < 3; i++) {
			const t = clamp((now - l.start - i * step) / step, 0, 1);
			const d = size * 0.4 * ui.spring(`${key}/${i}~s`, dotScale(t), 4.4, 0.64) * open;
			const x = r.x + size * (0.28 + i * 0.62);
			const y = r.y + r.h * 0.5 - (t > 0 && t < 1 ? size * 0.1 * Math.sin(Math.PI * t) : 0);
			const c = alpha(ui.theme.text, dotLight(t) * open);
			if (t > 0 && t < 1) ui.shadow(rect(x - d * 0.5, y - d * 0.5, d, d), d * 0.5, size * 0.3, alpha(c, 0.35));
			ui.fill(rect(x - d * 0.5, y - d * 0.5, d, d), d * 0.5, c);
		}
	},
};
