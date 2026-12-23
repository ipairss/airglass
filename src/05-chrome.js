// Floating glass around the content: navigation, playback bar, side panels and window controls.
const GAP = 14;
const BAR = 88;
const NAV = [
	["home", icon.HOME, "Home"],
	["search", icon.SEARCH, "Search"],
	["library", icon.LIBRARY, "Your Library"],
	["liked", icon.HEART, "Liked Songs"],
	["recent", icon.RECENT, "Recently Played"],
	["playlists", icon.PLAYLISTS, "Playlists"],
	["plugins", icon.PLUGINS, "Plugins"],
];
/** Spotify's own menu (three dots) sits in the top left corner and cannot be moved, so this much is left free. */
const MENU_WIDTH = 46;
const MINI_CORNER = 30;

/** Windows centers its buttons in this height. The light theme cannot hide the dark box behind them, only shrink it. */
const captionHeight = (s) => (s.settings.dark ? 76 : 40);
const CAPTION_WIDTH = 135;

const chrome = {
	layout(ui, s) {
		const [w, h] = ui.size;
		const o = s.settings;
		const compact = o.compactSidebar || w < 1040;
		const sideW = ui.spring("side-width", compact ? 76 : 232, 18, 0.18);
		const bar = rect(GAP, h - GAP - BAR, w - 2 * GAP, BAR);
		const right = o.sidebarRight;
		// The window buttons keep their corner, so a right-hand sidebar starts below them.
		// In the light theme the menu dots sit higher, above the sidebar.
		const top = right ? 62 : this.hasMenuDots(s) && !o.dark ? 40 : GAP;
		const side = rect(right ? w - GAP - sideW : GAP, top, sideW, bar.y - 12 - top);
		const margin = w > 1300 ? 44 : 30;
		const x0 = right ? GAP + margin : side.right + margin;
		const x1 = right ? side.x - margin : w - GAP - margin;
		const area = rect(x0, 78, Math.max(x1 - x0, 200), Math.max(bar.y - 78, 100));
		return { area, side, bar };
	},

	hasMenuDots: (s) => s.nativeButtons && !s.fullscreen,
	menuGlass(ui, s) {
		ui.glass(rect(GAP, captionHeight(s) / 2 - 17, MENU_WIDTH, 34), { radius: 17, shadow: 0.14 });
	},

	/** `away` 0..1 slides everything off for the Now Playing view. */
	view(ui, s, f, away) {
		if (away > 0.995) return;
		ui.on(CHROME, () =>
			ui.faded(1 - away, () => {
				const dir = s.settings.sidebarRight ? 1 : -1;
				this.sidebar(ui, s, f.side.moved(dir * away * (f.side.w + 40), 0));
				this.history(ui, s, f);
				this.playbar(ui, s, f.bar.moved(0, away * (BAR + 40)));
			}),
		);
	},

	history(ui, s, f) {
		const besideDots = s.settings.sidebarRight && this.hasMenuDots(s);
		if (besideDots) this.menuGlass(ui, s);
		const r = rect(besideDots ? Math.max(f.area.x - 8, GAP + MENU_WIDTH + 8) : f.area.x - 8, GAP + 4, 80, 40);
		ui.glass(r, { radius: 20, shadow: 0.16 });
		[icon.BACK, icon.FORWARD].forEach((glyph, i) => {
			ui.faded((i ? s.forward : s.back).length ? 1 : 0.35, () => {
				if (ui.iconButton(`history/${i}`, r.x + 21 + 38 * i, r.y + 20, 34, glyph, 12.5)) {
					if (i) s.goForward();
					else s.goBack();
				}
			});
		});
		if (s.demo) {
			const d = rect(r.right + 10, r.y + 8, 58, 24);
			ui.fill(d, 12, ui.theme.accent);
			ui.textIn("DEMO", rect(d.x, d.y + 4, d.w, 0), 11.5, "bold", ui.theme.onAccent, 1);
		}
	},

	sidebar(ui, s, r) {
		ui.glass(r, { radius: 28 });
		const c = ui.theme;
		// 0 = icons only, 1 = labels fully visible.
		const open = clamp((r.w - 96) / 120, 0, 1);
		ui.clipped(r, () => {
			// The logo stands beside the menu dots, or makes way for them when the sidebar is narrow.
			const dots = this.hasMenuDots(s) && !s.settings.sidebarRight && s.settings.dark;
			const lx = r.x + (dots ? 46 : 22);
			ui.faded(dots ? open : 1, () => BRAND.draw(ui, lx, r.y + 8, 32));
			ui.faded(open, () => ui.text(BRAND.name, lx + 42, r.y + 11, 19, "bold", c.text));

			const top = r.y + 58;
			const step = 44;
			const settingsY = r.bottom - 56;
			const index = NAV.findIndex((n) => n[0] === s.route || (n[0] === "plugins" && s.route.startsWith("plugin/")));
			const selected = s.route === "settings" ? settingsY : index >= 0 ? top + index * step : null;
			const shown = ui.spring("nav-on", selected === null ? 0 : 1, 20, 0);
			if (selected !== null) s.navAt = selected - r.y;
			const to = s.navAt ?? 58;
			// The two edges chase the target at different speeds, so the pill stretches like a droplet.
			const a = ui.spring("nav-a", to, 15, 0.28);
			const b = ui.spring("nav-b", to, 25, 0.28);
			const pill = rect(r.x + 10, r.y + Math.min(a, b), r.w - 20, 40 + Math.abs(a - b));
			ui.faded(shown, () => {
				ui.fill(pill, 20, c.fillHover);
				ui.gradient(pill, 20, Math.PI / 2, alpha(c.text, 0.08), alpha(c.text, 0));
			});
			NAV.forEach(([route, glyph, label], i) => {
				this.nav(ui, s, rect(r.x + 10, top + i * step, r.w - 20, 40), route, glyph, label, open);
			});

			// Playlists, when there is room for names.
			const from = top + NAV.length * step + 12;
			const view = rect(r.x, from, r.w, settingsY - 16 - from);
			if (open > 0.02 && view.h > 60 && s.playlists.length) {
				ui.faded(open, () =>
					ui.scroll("side-lists", view, (at) => {
						const first = Math.max(Math.floor(at / 48), 0);
						const end = Math.min(s.playlists.length, first + Math.ceil(view.h / 48) + 1);
						for (let i = first; i < end; i++) {
							const p = s.playlists[i];
							const row = rect(r.x + 10, view.y - at + i * 48, r.w - 20, 46);
							const h = ui.hit(`side/${p.id}`, row);
							ui.fill(row, 14, alpha(c.fillHover, h.glow * 0.7));
							ui.coverArt(p.art, rect(row.x + 7, row.y + 6, 34, 34), 9, 1, icon.PLAYLISTS);
							const w = row.w - 60;
							ui.textIn(p.title, rect(row.x + 52, row.y + 5.5, w, 0), 13.3, "semibold", c.text);
							ui.textIn(p.subtitle, rect(row.x + 52, row.y + 24, w, 0), 11.8, "regular", c.dim);
							if (h.clicked) s.go(`playlist:${p.id}`);
						}
						return s.playlists.length * 48;
					}),
				);
			}
			this.nav(ui, s, rect(r.x + 10, settingsY, r.w - 20, 40), "settings", icon.SETTINGS, "Settings", open);
		});
	},

	nav(ui, s, r, route, glyph, label, open) {
		const c = ui.theme;
		const on = s.route === route || (route === "plugins" && s.route.startsWith("plugin/"));
		const h = ui.hit(`nav/${route}`, r);
		if (!on) ui.fill(r.inset(h.press), 20, alpha(c.fill, h.glow));
		const color = on ? c.text : alpha(c.text, 0.68 + 0.28 * h.glow);
		ui.icon(glyph, rect(r.x + 9 + 1.5 * h.glow, r.y, 38, r.h), 16.5 * (1 - 0.12 * h.press), on ? c.accent : color);
		ui.faded(open, () => ui.text(label, r.x + 54 + 1.5 * h.glow, r.y + 10.5, 14.2, on ? "semibold" : "regular", color));
		if (h.clicked) s.go(route);
	},

	windowButtons(ui, s) {
		const w = ui.size[0];
		ui.on(CHROME, () => {
			if (s.nativeButtons) {
				// Windows' own buttons sit in the corner; the glass goes underneath them.
				if (!s.fullscreen) ui.glass(rect(w - 131, captionHeight(s) / 2 - 17, 127, 34), { radius: 17, shadow: 0.14 });
				return;
			}
			const c = ui.theme;
			const r = rect(w - GAP - 122, GAP + 4, 122, 34);
			ui.glass(r, { radius: 17, shadow: 0.14 });
			[icon.MINIMIZE, s.maximized ? icon.RESTORE : icon.MAXIMIZE, icon.CLOSE].forEach((glyph, i) => {
				const b = rect(r.x + 4 + 38 * i, r.y + 3, 38, 28);
				const h = ui.hit(`window/${i}`, b);
				const close = i === 2;
				ui.fill(b.inset(h.press), 14, alpha(close ? [0.9, 0.16, 0.2, 1] : c.fillHover, h.glow));
				ui.icon(glyph, b, 9.5, alpha(close && h.glow > 0.5 ? WHITE : c.text, 0.72 + 0.28 * h.glow));
				if (h.clicked) s.window.push(["minimize", "maximize", "close"][i]);
			});
		});
	},

	// ---------------------------------------------------------------- playback

	/** Shuffle, previous, play, next, repeat around the given center. */
	transport(ui, s, x, y, k) {
		const c = ui.theme;
		const live = s.playback.track !== null;
		ui.faded(live ? 1 : 0.45, () => {
			if (ui.iconButton("shuffle", x - 104 * k, y, 34 * k, icon.SHUFFLE, 14.5 * k, s.playback.shuffle)) s.toggleShuffle();
			const glyph = s.playback.repeat === 2 ? icon.REPEAT_ONE : icon.REPEAT;
			if (ui.iconButton("repeat", x + 104 * k, y, 34 * k, glyph, 14.5 * k, s.playback.repeat !== 0)) s.cycleRepeat();
			for (const [dir, command] of [[-1, "previous"], [1, "next"]]) {
				const cx = x + dir * 54 * k;
				const r = rect(cx - 19 * k, y - 19 * k, 38 * k, 38 * k);
				const h = ui.hit(`skip/${dir}`, r);
				ui.fill(r.inset(2 * h.press), 19 * k, alpha(c.fillHover, h.glow));
				// The icon nudges in the direction it skips.
				ui.skip(r.centered(17 * k, 13 * k).moved(dir * 3 * h.press, 0), dir > 0, alpha(c.text, 0.85 + 0.15 * h.glow));
				if (h.clicked && live) s.send(command);
			}
			const d = 46 * k;
			const r = rect(x - d * 0.5, y - d * 0.5, d, d);
			const h = ui.hit("play", r);
			const b = r.inset(3 * h.press - 1.5 * h.glow);
			ui.shadow(b.moved(0, 3), b.w * 0.5, 9, alpha(c.accent, 0.3 + 0.25 * h.glow));
			ui.fill(b, b.w * 0.5, c.accent);
			ui.gradient(b, b.w * 0.5, Math.PI / 2, [1, 1, 1, 0.2], [1, 1, 1, 0]);
			if (s.playback.loading) ui.spinner(b.centered(20 * k, 20 * k), c.onAccent);
			else ui.playPause(b.centered(17 * k, 17 * k), ui.spring("play-morph", s.playback.playing ? 1 : 0, 24, 0.2), c.onAccent);
			if (h.clicked && live) s.send("toggle");
		});
	},

	/** Seek bar with times on both sides (`below` puts them underneath). */
	progress(ui, s, r, below) {
		const c = ui.theme;
		const total = s.duration;
		const bar = below ? rect(r.x, r.y, r.w, 18) : rect(r.x + 50, r.y, r.w - 100, r.h);
		const shown = s.seeking ?? (total > 0 ? s.nowMs / total : 0);
		const moved = ui.slider("seek", bar, shown, 4.5, false);
		if (total > 0) {
			if (moved !== null) s.seeking = moved;
			if (!ui.dragging("seek") && s.seeking !== null) {
				const to = s.seeking * total;
				s.seeking = null;
				s.seek(to);
			}
		}
		const at = shown * total;
		const ty = below ? r.y + 19 : r.cy - 8;
		const pad = below ? 0 : 4;
		ui.textIn(clock(at), rect(r.x + pad, ty, 40, 0), 12, "regular", c.dim, below ? 0 : 2);
		ui.textIn(`-${clock(Math.max(total - at, 0))}`, rect(r.right - 40 - pad, ty, 40, 0), 12, "regular", c.dim, below ? 2 : 0);
	},

	playbar(ui, s, r) {
		const c = ui.theme;
		const open = ui.spring("panel-in", s.panel ? 1 : 0, 15, 0.22);
		const press = ui.spring("bar-press", ui.mouseFree(r) && ui.input.down ? 9 : 0, 18, 0.8);
		if (s.panel) s.lastPanel = s.panel;
		const want = s.lastPanel === "devices" ? 246 + 60 * (s.devices?.length ?? 0) : 560;
		const height = clamp(r.y - 74, 160, want);
		const full = rect(r.right - 372, r.y - 12 - height, 372, height);
		// The panel grows out of the bar and stays attached by a liquid neck until it is clear.
		const panel = rect(r.right - 270, r.y + 16, 150, r.h - 32).mix(full, clamp(open, 0, 1.1));
		const k = clamp(open, 0, 1);
		ui.glass(r, {
			radius: 34,
			press: [ui.input.mouse, press],
			tint: 1 + 0.9 * k,
			frost: 1 + 0.8 * k,
			joined: open > 0.01 ? [panel, 28, 46 * (1 - k) + 6] : null,
		});
		if (open > 0.01) {
			ui.cover(panel);
			ui.faded(open * 1.6 - 0.6, () => ui.clipped(panel, () => this[s.lastPanel](ui, s, full)));
			const outside = ui.input.pressed && !panel.has(ui.input.mouse) && !r.has(ui.input.mouse);
			if (s.panel && !s.menu && (outside || ui.take("Escape"))) s.panel = null;
		}

		// Song
		const side = clamp((r.w - 460) * 0.5, 210, 420);
		const art = rect(r.x + 15, r.y + 15, 58, 58);
		const t = s.playback.track;
		if (t) {
			const h = ui.hit("bar-art", art);
			const a = art.inset(2 * h.press - 1.5 * h.glow);
			ui.shadow(a.moved(0, 3), 17, 7, [0, 0, 0, 0.3]);
			ui.coverArt(t.art, a, 17, 1 + 0.06 * h.glow, icon.ALBUM);
			if (h.glow > 0.01) {
				ui.fill(a, 17, [0, 0, 0, 0.45 * h.glow]);
				ui.icon(icon.EXPAND, a, 15, [1, 1, 1, h.glow]);
			}
			if (h.clicked) s.nowOpen = true;
			const x = art.right + 14;
			const w = side - 118;
			const [tw] = ui.textIn(t.name, rect(x, r.y + 23, w, 0), 14.5, "semibold", c.text);
			this.linkArtist(ui, s, t, rect(x, r.y + 44, w, 18));
			const hx = Math.min(x + Math.max(Math.min(tw, w), 60) + 24, x + w + 22);
			if (ui.iconButton("bar-like", hx, r.y + 33, 32, s.isSaved(t.uri) ? icon.HEART_FULL : icon.HEART, 14)) s.toggleSaved(t.uri);
		} else {
			ui.fill(art, 17, c.fill);
			ui.icon(icon.ALBUM, art, 20, c.faint);
			ui.text("Nothing playing", art.right + 14, r.y + 34, 14, "regular", c.dim);
		}

		// Controls
		this.transport(ui, s, r.cx, r.y + 33, 1);
		const w = clamp(r.w - 2 * side - 30, 300, 620);
		this.progress(ui, s, rect(r.cx - w * 0.5, r.y + 61, w, 18), false);

		// Right side
		const y = r.cy;
		let x = r.right - 34;
		if (ui.iconButton("bar-expand", x, y, 36, icon.EXPAND, 14) && t) s.nowOpen = true;
		const vol = rect(x - 116, y - 11, 86, 22);
		const v = ui.slider("volume", vol, s.volume, 4.5);
		if (v !== null) s.setVolume(v);
		x = vol.x - 24;
		const level = s.volume <= 0 ? 0 : 1 + Math.min(Math.floor(s.volume * 3), 2);
		if (ui.iconButton("mute", x, y, 36, icon.VOLUME[level], 16)) s.toggleMute();
		x -= 38;
		if (ui.iconButton("devices", x, y, 36, icon.DEVICES, 15, s.playback.remote !== null || s.panel === "devices")) s.showPanel("devices");
		x -= 38;
		if (ui.iconButton("queue", x, y, 36, icon.QUEUE, 15, s.panel === "queue")) s.showPanel("queue");
		if (side > 270) {
			x -= 38;
			if (ui.iconButton("lyrics", x, y, 36, icon.LYRICS, 15) && t) s.nowOpen = s.nowLyrics = true;
		}
	},

	/** Artist line that opens the artist page. */
	linkArtist(ui, s, t, r) {
		const c = ui.theme;
		const line = artistLine(t);
		const w = Math.min(ui.width(line, 12.8, "regular"), r.w);
		const h = ui.hit(`artist-link/${Math.round(r.w)}`, rect(r.x, r.y, w, r.h));
		ui.textIn(line, rect(r.x, r.y, r.w, 0), 12.8, "regular", mixColor(c.dim, c.text, h.glow));
		if (h.glow > 0.02) ui.fill(rect(r.x, r.y + 17, w * h.glow, 1), 0.5, alpha(c.text, 0.6 * h.glow));
		if (h.clicked && t.artists[0]?.id) s.go(`artist:${t.artists[0].id}`);
	},

	queue(ui, s, r) {
		const c = ui.theme;
		ui.text("Up next", r.x + 24, r.y + 22, 18, "semibold", c.text);
		const view = rect(r.x, r.y + 62, r.w, r.h - 74);
		if (!s.queue.length)
			ui.textIn("Nothing queued. Right-click a song and choose Add to queue.", rect(r.x + 24, r.y + 70, r.w - 48, 0), 13.5, "regular", c.dim, 0, 3);
		ui.scroll("queue-scroll", view, (at) => {
			s.queue.forEach(({ track: t, manual }, i) => {
				const row = rect(r.x + 12, view.y - at + i * 54, r.w - 26, 52);
				if (row.bottom < view.y || row.y > view.bottom) return;
				const drop = rect(row.right - 38, row.y, 34, row.h);
				const onDrop = ui.mouseFree(drop);
				const h = ui.hit(`queue-row/${i}`, row);
				ui.fill(row.inset(h.press), 14, alpha(c.fillHover, h.glow * 0.8));
				ui.coverArt(t.art, rect(row.x + 8, row.y + 6, 40, 40), 10, 1, icon.ALBUM);
				const w = row.w - 104;
				ui.textIn(t.name, rect(row.x + 60, row.y + 7, w, 0), 14, "semibold", c.text);
				ui.textIn(manual ? `Queued${DOT}${artistLine(t)}` : artistLine(t), rect(row.x + 60, row.y + 27, w, 0), 12.5, "regular", c.dim);
				ui.icon(icon.REMOVE, drop, 11, alpha(onDrop ? c.text : c.dim, h.glow));
				if (h.clicked) s.send(onDrop ? "queueRemove" : "queueJump", i);
			});
			return s.queue.length * 54 + 8;
		});
	},

	devices(ui, s, r) {
		const c = ui.theme;
		ui.text("Listen on", r.x + 24, r.y + 22, 18, "semibold", c.text);
		const rows = [{ id: null, name: "This computer", kind: "Airglass" }, ...(s.devices ?? [])];
		let y = r.y + 62;
		rows.forEach((d, i) => {
			const on = (s.playback.remote?.id ?? null) === d.id;
			const row = rect(r.x + 12, y, r.w - 24, 56);
			const h = ui.hit(`device/${i}`, row);
			ui.fill(row.inset(h.press), 16, alpha(c.fillHover, Math.max(h.glow * 0.8, on ? 0.7 : 0)));
			ui.icon(icon.DEVICES, rect(row.x + 8, row.y, 40, row.h), 17, on ? c.accent : c.dim);
			ui.textIn(d.name, rect(row.x + 58, row.y + 9, row.w - 100, 0), 14.2, "semibold", c.text);
			ui.textIn(d.kind, rect(row.x + 58, row.y + 29, row.w - 100, 0), 12.5, "regular", c.dim);
			if (on) pages.bars(ui, rect(row.right - 36, row.y + 20, 16, 15), s.playback.playing);
			if (h.clicked && !on) {
				s.send("useDevice", d.id);
				s.panel = null;
			}
			y += 60;
		});
		if (!s.devices) {
			ui.spinner(rect(r.cx - 11, y + 16, 22, 22), c.dim);
			return;
		}
		ui.textIn("Other devices show up here while Spotify is open on them.", rect(r.x + 24, y + 10, r.w - 48, 0), 13, "regular", c.dim, 0, 2);
		if (ui.button("refresh-devices", r.x + 24, y + 58, "Refresh")[0]) {
			s.devices = null;
			s.send("listDevices");
		}
	},
};
