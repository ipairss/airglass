// Settings page. Every visual effect has its own control, and the glass sample shows changes live.

const ACCENTS = [
	[1.0, 0.25, 0.32],
	[1.0, 0.47, 0.24],
	[0.98, 0.76, 0.28],
	[0.16, 0.84, 0.42],
	[0.22, 0.78, 0.84],
	[0.32, 0.56, 1.0],
	[0.66, 0.46, 1.0],
	[1.0, 0.44, 0.74],
];

const settingsPage = {
	section(ui, area, y, title) {
		y.v += 26;
		ui.text(title, area.x, y.v, 19, "semibold", ui.theme.text);
		y.v += 40;
	},
	label(ui, area, y, title, detail, room) {
		const w = area.w - room;
		ui.textIn(title, rect(area.x, y + (detail ? 4 : 13), w, 0), 14.5, "regular", ui.theme.text);
		if (detail) ui.textIn(detail, rect(area.x, y + 25, w, 0), 12.6, "regular", ui.theme.dim);
	},
	row(ui, area, y, title, detail, on, flip) {
		this.label(ui, area, y.v, title, detail, 80);
		if (ui.toggle(`switch/${title}`, area.right - 44, y.v + 10, on)) flip(!on);
		y.v += 54;
	},
	toggle(ui, s, area, y, title, detail, field) {
		this.row(ui, area, y, title, detail, s.settings[field], (on) => s.change((v) => (v[field] = on)));
	},
	slide(ui, s, area, y, title, lo, hi, field) {
		this.label(ui, area, y.v, title, "", 330);
		const v = s.settings[field];
		// The wheel should scroll this long page, not change settings on the way past.
		const k = ui.slider(`slide/${title}`, rect(area.right - 300, y.v + 12, 240, 22), (v - lo) / (hi - lo), 4.5, false);
		if (k !== null) s.change((o) => (o[field] = lo + (hi - lo) * k));
		ui.textIn(`${Math.round(v * 100)}%`, rect(area.right - 48, y.v + 14, 48, 0), 13, "regular", ui.theme.dim, 2);
		y.v += 46;
	},

	view(ui, s, page, y) {
		const area = rect(page.x, page.y, Math.min(page.w, 860), page.h);
		const c = ui.theme;
		ui.text("Settings", area.x, y.v, 32, "bold", c.text);
		y.v += 62;
		this.sample(ui, s, area, y, page.bottom);

		this.section(ui, area, y, "Glass");
		if (s.settings.gaming) {
			ui.text("Gaming Mode is on. Your choices here come back when you turn it off.", area.x, y.v - 6, 13, "regular", c.dim);
			y.v += 24;
		}
		const now = PRESETS.findIndex((p) => p[0] === s.settings.preset);
		const picked = pages.segmented(ui, "preset", area.x, y.v, PRESETS.map((p) => p[1]), now);
		if (picked !== now) s.change((v) => applyPreset(v, PRESETS[picked][0]));
		y.v += 58;
		this.slide(ui, s, area, y, "Refraction", 0, 1, "refraction");
		this.slide(ui, s, area, y, "Thickness", 0, 1, "thickness");
		this.slide(ui, s, area, y, "Color dispersion", 0, 1, "dispersion");
		this.slide(ui, s, area, y, "Blur", 0, 1, "blur");
		this.slide(ui, s, area, y, "Tint", 0, 0.8, "tint");
		this.slide(ui, s, area, y, "Edge light", 0, 1, "glint");

		this.section(ui, area, y, "Colors");
		this.label(ui, area, y.v, "Theme", "", 260);
		const names = ["Dark", "Light"];
		const w = names.reduce((n, l) => n + ui.width(l, 14, "semibold") + 36, 0);
		const mode = pages.segmented(ui, "theme", area.right - w - 8, y.v + 2, names, s.settings.dark ? 0 : 1);
		s.change((v) => (v.dark = mode === 0));
		y.v += 56;
		this.label(ui, area, y.v, "Accent", "", 330);
		ACCENTS.forEach((a, i) => {
			const d = 26;
			const r = rect(area.right - (ACCENTS.length - i) * 36 + 10, y.v + 9, d, d);
			const h = ui.hit(`accent/${i}`, r);
			ui.fill(r.inset(2 * h.press - 1.5 * h.glow), d * 0.5 + 2, opaque(a));
			if (s.settings.accent.every((v, k) => v === a[k])) ui.stroke(r.inset(-4), d * 0.5 + 4, 2, c.text);
			if (h.clicked) s.change((v) => Object.assign(v, { accent: [...a], accentFromArt: false, themeColors: false }));
		});
		y.v += 52;
		this.toggle(ui, s, area, y, "Accent follows the album cover", "", "accentFromArt");
		if (s.themeColors) this.toggle(ui, s, area, y, "Use the colors of the installed theme", s.store.theme?.title ?? "", "themeColors");
		this.label(ui, area, y.v, "Background", "", 330);
		const kinds = [["cover", "Cover"], ["video", "Video"], ["silk", "Colors"]];
		const kindW = kinds.reduce((n, k) => n + ui.width(k[1], 14, "semibold") + 36, 0);
		const at = Math.max(kinds.findIndex((k) => k[0] === s.settings.background), 0);
		const choice = pages.segmented(ui, "background", area.right - kindW - 8, y.v + 2, kinds.map((k) => k[1]), at);
		if (choice !== at) s.change((v) => (v.background = kinds[choice][0]));
		y.v += 56;
		if (s.settings.background === "silk") this.toggle(ui, s, area, y, "Colors follow the album cover", "", "ambientFromArt");
		else {
			this.slide(ui, s, area, y, "Background blur", 0, 1, "backgroundBlur");
			if (s.settings.background === "video") {
				ui.textIn("Plays the short looping video of a song. Songs without one show their cover.", rect(area.x, y.v, area.w, 0), 12.6, "regular", c.dim);
				y.v += 32;
			}
		}
		this.slide(ui, s, area, y, "Background light", 0, 1, "ambient");

		this.section(ui, area, y, "Motion");
		this.toggle(ui, s, area, y, "Reduce motion", "Turns off springs, transitions and moving backgrounds.", "reducedMotion");
		this.slide(ui, s, area, y, "Animation speed", 0.4, 2, "motionSpeed");
		this.toggle(ui, s, area, y, "Moving background", "Drifts slowly while music plays. Uses the graphics card all the time.", "animatedBackground");
		this.toggle(ui, s, area, y, "Sound visualizer", "Shown behind the Now Playing view.", "visualizer");
		this.toggle(ui, s, area, y, "Covers lift on hover", "", "hoverLift");
		this.toggle(ui, s, area, y, "Glass bends when pressed", "", "elastic");
		this.toggle(ui, s, area, y, "Page transitions", "", "pageMotion");

		this.section(ui, area, y, "Layout");
		this.toggle(ui, s, area, y, "Compact sidebar", "", "compactSidebar");
		this.toggle(ui, s, area, y, "Sidebar on the right", "", "sidebarRight");

		this.section(ui, area, y, "Playback");
		const options = [
			["quality", "Highest quality (320 kbps)", "Off lets Spotify choose the quality by itself."],
			["normalize", "Even out loudness", ""],
			["gapless", "Gapless playback", ""],
		];
		for (const [name, title, detail] of options) {
			if (typeof s.preferences[name] !== "boolean") continue;
			this.row(ui, area, y, title, detail, s.preferences[name], (on) => {
				s.preferences[name] = on;
				s.send("setPreference", { name, on });
			});
		}
		this.toggle(ui, s, area, y, "Lyrics effects", "Words light up, grow and glow as they are sung, like in Spicy Lyrics.", "lyricEffects");
		this.toggle(ui, s, area, y, "Lyrics", "If Spotify has none, the song title, artist, album and length are sent to lrclib.net.", "lyrics");

		this.section(ui, area, y, "Gaming Mode");
		this.toggle(ui, s, area, y, "Gaming Mode", "Stops effects and animations, so games keep the graphics card. Music carries on.", "gaming");

		this.section(ui, area, y, "Airglass");
		this.row(ui, area, y, "Airglass interface", "Off brings Spotify's normal interface back. Your profile menu or Ctrl+Alt+P turns Airglass on again.", true, () => s.window.push("disable"));
		this.toggle(ui, s, area, y, "Show performance numbers", "", "showPerformance");
		ui.textIn(
			`${s.me.name ? `Signed in as ${s.me.name}. ` : ""}Airglass is an independent extension and is not made or endorsed by Spotify.`,
			rect(area.x, y.v + 12, area.w, 0), 12.6, "regular", c.faint, 0, 2,
		);
		y.v += 52;
	},

	/** Two drops of glass over covers: one can be dragged and melts into the other. */
	sample(ui, s, area, y, floor) {
		const r = rect(area.x, y.v, area.w, 190);
		y.v += 206;
		// Glass is not clipped by the page, so it fades out before reaching the bars.
		const seen = clamp(Math.min(r.y - 56, floor - r.bottom) / 30, 0, 1);
		if (r.bottom < -20 || r.y > floor + 100) return;
		const p = s.heroPalette ?? DEFAULT_PALETTE;
		ui.gradient(r, 28, 0.6, opaque(p.accent.map((v) => v * 0.4)), opaque(p.accent.map((v) => v * 0.8)));
		const home = s.home.state === "ready" ? s.home.value : { top: [], recent: [] };
		ui.clipped(r, () => {
			const d = 104;
			[...home.top, ...home.recent].slice(0, 8).forEach((t, i) => {
				ui.coverArt(t.art, rect(r.x + 24 + i * (d + 16), r.y + 20 + (i % 2) * 46, d, d), 18, 1, icon.ALBUM);
			});
			ui.text("Drag the glass", r.x + 26, r.bottom - 30, 13, "semibold", [1, 1, 1, 0.85]);
		});
		if (seen <= 0.01) return;
		let [gx, gy] = s.sample ?? [r.w * 0.36, r.h * 0.5];
		const d = 104;
		ui.on(CHROME, () => {
			const h = ui.hit("sample", rect(r.x + gx - d * 0.5, r.y + gy - d * 0.5, d, d));
			if (ui.dragging("sample")) {
				gx = clamp(ui.input.mouse[0] - r.x, d * 0.5, r.w - d * 0.5);
				gy = clamp(ui.input.mouse[1] - r.y, d * 0.4, r.h - d * 0.4);
				s.sample = [gx, gy];
			}
			const x = ui.spring("sample~x", gx, 20, 0.55);
			const yy = ui.spring("sample~y", gy, 20, 0.55);
			const stretch = ["sample~x", "sample~y"].map((k) => clamp(ui.velocity(k) / 2600, -0.35, 0.35));
			const body = rect(r.x + x - d * 0.5, r.y + yy - d * 0.5, d, d).inset(-3 * h.press);
			const still = rect(r.x + r.w * 0.6, r.cy - 38, Math.min(190, r.w * 0.34), 76);
			ui.glass(body, { radius: d * 0.5, stretch, opacity: seen, joined: [still, 38, 44] });
			ui.faded(seen, () => ui.textIn("Airglass", rect(still.x, still.y + 25, still.w, 0), 18, "semibold", WHITE, 1));
		});
	},
};
