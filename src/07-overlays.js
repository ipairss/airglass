// Things that float above everything: song menu, dialogs, command palette, messages and performance numbers.
const overlays = {
	view(ui, s) {
		ui.on(PANEL, () => {
			this.menu(ui, s);
			this.prompt(ui, s);
			this.palette(ui, s);
			this.dialog(ui, s);
		});
		ui.on(TOP, () => {
			this.toasts(ui, s);
			if (s.settings.showPerformance) {
				const r = rect(ui.size[0] - 340, 62, 322, 30);
				ui.fill(r, 15, [0, 0, 0, 0.62]);
				ui.textIn(s.perf, rect(r.x, r.y + 7, r.w, 0), 12, "regular", [1, 1, 1, 0.9], 1);
			}
		});
	},

	/** A question with buttons. */
	dialog(ui, s) {
		const d = s.dialog;
		if (!d) return;
		if (d.fresh) ui.setSpring("dialog-in", 0);
		const t = ui.spring("dialog-in", 1, 22, 0.35);
		const c = ui.theme;
		const w = Math.min(440, ui.size[0] - 60);
		const th = ui.measure(d.text, 14, "regular", w - 56, 5);
		const full = this.everything(ui).centered(w, th + 142);
		ui.cover(this.everything(ui));
		ui.glass(full.inset(24 * (1 - t)), { radius: 32, frost: 1.8, tint: 2, opacity: clamp(t, 0, 1) });
		let run = null;
		ui.faded(t * 1.6 - 0.6, () => {
			ui.textIn(d.title, rect(full.x + 28, full.y + 24, w - 56, 0), 19, "semibold", c.text);
			ui.textIn(d.text, rect(full.x + 28, full.y + 58, w - 56, 0), 14, "regular", c.dim, 0, 5);
			let x = full.x + 28;
			d.actions.forEach(([label, action, strong], i) => {
				const [go, bw] = ui.button(`dialog/${i}`, x, full.bottom - 62, label, null, strong);
				if (go) run = action;
				x += bw + 10;
			});
			if (ui.take("Enter")) run = d.actions[0][1];
		});
		const outside = !d.fresh && ui.input.pressed && !full.has(ui.input.mouse);
		d.fresh = false;
		if (run || outside || ui.take("Escape")) s.dialog = null;
		run?.();
	},

	everything: (ui) => rect(0, 0, ...ui.size),

	menu(ui, s) {
		const m = s.menu;
		if (!m) return;
		const t = ui.spring("menu-in", 1, 22, 0.35);
		const c = ui.theme;
		const track = m.track;
		const saved = s.isSaved(track.uri);
		const items = m.adding
			? [
					[icon.ADD, "New playlist", () => this.ask(ui, s, "new")],
					...s.playlists
						.filter((p) => p.editable)
						.map((p) => [icon.PLAYLISTS, p.title, () => s.send("addTo", { playlist: p, track })]),
				]
			: [
					[icon.ADD, "Add to queue", () => s.send("enqueue", track)],
					[saved ? icon.HEART_FULL : icon.HEART, saved ? "Remove from Liked Songs" : "Save to Liked Songs", () => s.toggleSaved(track.uri)],
					[
						icon.PLAYLISTS,
						"Add to playlist",
						() => {
							s.menu = { ...m, adding: true };
							ui.scrollTo("menu-scroll", 0, true);
						},
					],
					// Local files have no pages on Spotify.
					[icon.ALBUM, "Go to album", () => (track.album.id ? s.go(`album:${track.album.id}`) : s.toast("This song has no album page."))],
					[icon.PERSON, "Go to artist", () => track.artists[0]?.id && s.go(`artist:${track.artists[0].id}`)],
					[icon.OPEN, "Copy song link", () => s.send("copyLink", track)],
				];
		if (!m.adding && m.playlist) items.push([icon.REMOVE, "Remove from this playlist", () => s.send("removeFrom", { playlist: m.playlist, track })]);
		const row = 40;
		const w = 252;
		const h = Math.min(items.length, 9) * row + 16;
		const x = Math.min(m.at[0], ui.size[0] - w - 12);
		const y = Math.max(Math.min(m.at[1], ui.size[1] - h - 12), 12);
		const full = rect(x, y, w, h);
		const r = rect(clamp(m.at[0], x, x + w) - 20, clamp(m.at[1], y, y + h) - 20, 40, 40).mix(full, t);
		ui.cover(this.everything(ui));
		ui.glass(r, { radius: 22, frost: 1.8, tint: 2, opacity: Math.min(t * 2, 1) });
		let picked = null;
		ui.faded(t * 2 - 1, () =>
			ui.scroll("menu-scroll", rect(x, y + 8, w, h - 16), (at) => {
				items.forEach(([glyph, label, run], i) => {
					const b = rect(x + 7, y + 8 - at + i * row, w - 14, row);
					const hit = ui.hit(`menu/${m.adding}/${i}`, b);
					ui.fill(b.inset(1 + hit.press), 15, alpha(c.fillHover, hit.glow));
					ui.icon(glyph, rect(b.x + 8, b.y, 28, b.h), 14, c.dim);
					ui.textIn(label, rect(b.x + 44, b.y + 10.5, b.w - 56, 0), 14, "regular", c.text);
					if (hit.clicked) picked = run;
				});
				return items.length * row;
			}),
		);
		// The click that opened the menu is still in this frame's input when the menu is brand new.
		const outside = m.shown && (ui.input.pressed || ui.input.right) && !full.has(ui.input.mouse);
		m.shown = true;
		if (picked) {
			s.menu = null;
			picked();
		} else if (outside || ui.take("Escape")) s.menu = null;
	},

	ask(ui, s, kind) {
		s.openPrompt(kind);
		ui.setSpring("prompt-in", 0);
	},

	prompt(ui, s) {
		const p = s.prompt;
		if (!p) return;
		const t = ui.spring("prompt-in", 1, 22, 0.35);
		const c = ui.theme;
		const full = this.everything(ui).centered(420, 206);
		ui.cover(this.everything(ui));
		ui.glass(full.inset(24 * (1 - t)), { radius: 32, frost: 1.8, tint: 2, opacity: clamp(t, 0, 1) });
		let done = false;
		let cancel = ui.take("Escape") || (!p.fresh && ui.input.pressed && !full.has(ui.input.mouse));
		p.fresh = false;
		ui.faded(t * 1.6 - 0.6, () => {
			const [title, verb, hint] = { new: ["New playlist", "Create", "Name"], rename: ["Rename playlist", "Save", "Name"], snippet: ["Add a snippet", "Next", "Name"], code: [`CSS for ${p.id}`, "Add", "Paste the CSS here"] }[p.kind];
			ui.text(title, full.x + 28, full.y + 24, 19, "semibold", c.text);
			const field = rect(full.x + 28, full.y + 68, full.w - 56, 46);
			ui.fill(field, 14, c.fillHover);
			ui.textField(rect(field.x + 16, field.y, field.w - 32, field.h), p.edit, hint, 15.5, true);
			done = ui.take("Enter");
			const [ok, w] = ui.button("prompt-ok", full.x + 28, full.y + 138, verb, null, true);
			done ||= ok;
			cancel ||= ui.button("prompt-no", full.x + 38 + w, full.y + 138, "Cancel")[0];
		});
		const name = p.edit.text.trim();
		if (done && name) {
			s.prompt = null;
			if (p.kind === "new") s.send("createPlaylist", name);
			else if (p.kind === "snippet") {
				s.openPrompt("code", name);
				ui.setSpring("prompt-in", 0);
			} else if (p.kind === "code") s.store.addSnippet(p.id, name);
			else s.send("renamePlaylist", { uri: p.id, name });
		} else if (cancel) s.prompt = null;
	},

	commands(ui, s, text) {
		const q = text.toLowerCase();
		const go = (route) => () => s.go(route);
		const all = [
			["Play or pause", icon.FORWARD, () => s.send("toggle")],
			["Next song", icon.FORWARD, () => s.send("next")],
			["Previous song", icon.BACK, () => s.send("previous")],
			["Go to Home", icon.HOME, go("home")],
			["Go to Search", icon.SEARCH, go("search")],
			["Go to Your Library", icon.LIBRARY, go("library")],
			["Go to Liked Songs", icon.HEART, go("liked")],
			["Go to Recently Played", icon.RECENT, go("recent")],
			["Go to Playlists", icon.PLAYLISTS, go("playlists")],
			["Open Settings", icon.SETTINGS, go("settings")],
			["Open Now Playing and lyrics", icon.LYRICS, () => (s.nowOpen = s.playback.track !== null)],
			["Mini player", icon.MINI, () => s.window.push("mini")],
			["Full screen", icon.FULLSCREEN, () => s.window.push("fullscreen")],
			["Like or unlike this song", icon.HEART, () => s.playback.track && s.toggleSaved(s.playback.track.uri)],
			["Shuffle on or off", icon.SHUFFLE, () => s.toggleShuffle()],
			["Change repeat mode", icon.REPEAT, () => s.cycleRepeat()],
			["Mute or unmute", icon.VOLUME[0], () => s.toggleMute()],
			["Switch between dark and light", icon.EDIT, () => s.change((v) => (v.dark = !v.dark))],
			["Gaming Mode on or off", icon.GAMING, () => s.toggleGaming()],
			["New playlist", icon.ADD, () => this.ask(ui, s, "new")],
			["Go to Plugins", icon.PLUGINS, go("plugins")],
			["Turn Airglass off", icon.POWER, () => s.window.push("disable")],
		];
		if (!q) return all;
		for (const c of [...s.playlists, ...s.albums, ...s.artists]) all.push([c.title, KIND_ICON[c.kind], go(`${c.kind}:${c.id}`)]);
		const words = q.split(/\s+/);
		const found = all.filter(([name]) => words.every((w) => name.toLowerCase().includes(w))).slice(0, 40);
		found.push([
			`Search Spotify for \u201C${text}\u201D`,
			icon.SEARCH,
			() => {
				s.go("search");
				s.search.set(text);
				s.results = LOADING;
				s.searchDue = ui.now;
			},
		]);
		return found;
	},

	openPalette(ui, s) {
		s.menu = null;
		s.palette = s.palette ? null : { edit: new TextEdit(), selected: 0 };
		ui.setSpring("palette-in", 0);
	},

	palette(ui, s) {
		const p = s.palette;
		if (!p) return;
		const t = ui.spring("palette-in", 1, 22, 0.35);
		const c = ui.theme;
		const [w, h] = ui.size;
		const pw = Math.min(580, w - 60);
		const full = rect((w - pw) * 0.5, Math.max(h * 0.15, 50), pw, Math.min(452, h * 0.75));
		ui.cover(this.everything(ui));
		ui.glass(full.inset(26 * (1 - t)), { radius: 32, frost: 1.8, tint: 2, opacity: clamp(t, 0, 1) });
		const close = ui.take("Escape") || (ui.input.pressed && !full.has(ui.input.mouse));
		let run = null;
		ui.faded(t * 1.6 - 0.6, () => {
			ui.icon(icon.SEARCH, rect(full.x + 18, full.y + 8, 30, 54), 16, c.dim);
			if (ui.textField(rect(full.x + 58, full.y + 8, full.w - 80, 54), p.edit, "Type a command, playlist, album or artist", 17, true)) {
				p.selected = 0;
				ui.scrollTo("palette-scroll", 0, true);
			}
			ui.fill(rect(full.x + 22, full.y + 64, full.w - 44, 1), 0, c.fillHover);
			const items = this.commands(ui, s, p.edit.text.trim());
			const view = rect(full.x, full.y + 72, full.w, full.h - 84);
			const n = items.length;
			const step = (ui.take("ArrowDown") ? 1 : 0) - (ui.take("ArrowUp") ? 1 : 0);
			if (step) {
				p.selected = (p.selected + step + n) % n;
				ui.scrollTo("palette-scroll", Math.max(p.selected * 42 - view.h * 0.4, 0), false);
			}
			if (ui.take("Enter")) run = items[p.selected][2];
			const pill = ui.spring("palette-pill", p.selected * 42, 28, 0.2);
			ui.scroll("palette-scroll", view, (at) => {
				ui.fill(rect(full.x + 12, view.y - at + pill, full.w - 26, 42), 16, c.fillHover);
				items.forEach(([label, glyph, action], i) => {
					const r = rect(full.x + 12, view.y - at + i * 42, full.w - 26, 42);
					if (r.bottom < view.y || r.y > view.bottom) return;
					const hit = ui.hit(`palette/${i}`, r);
					ui.fill(r, 16, alpha(c.fill, hit.glow));
					ui.icon(glyph, rect(r.x + 10, r.y, 30, r.h), 14, i === p.selected ? c.accent : c.dim);
					ui.textIn(label, rect(r.x + 50, r.y + 11.5, r.w - 66, 0), 14.3, "regular", c.text);
					if (hit.clicked) run = action;
				});
				return n * 42;
			});
		});
		if (close || run) s.palette = null;
		run?.();
	},

	toasts(ui, s) {
		s.toasts = s.toasts.filter((t) => t.until > ui.now - 0.4);
		let y = ui.size[1] - 172;
		for (const { text, until } of [...s.toasts].reverse()) {
			const key = `toast/${text}`;
			if (!ui.springs.has(key)) ui.setSpring(key, 0);
			const t = ui.spring(key, until > ui.now ? 1 : 0, 18, 0.3);
			if (t < 0.01 && until < ui.now) {
				ui.springs.delete(key);
				continue;
			}
			const need = ui.width(text, 14, "regular");
			const tw = Math.min(need, 480);
			const h = need > 480 ? 62 : 44;
			const r = rect((ui.size[0] - tw - 48) * 0.5, y - h + 44 + 24 * (1 - t), tw + 48, h);
			ui.glass(r, { radius: 22, frost: 1.8, tint: 2.2, opacity: clamp(t, 0, 1), shadow: 0.26 });
			ui.faded(t, () => ui.textIn(text, rect(r.x + 24, r.y + 12.5, tw + 2, 0), 14, "regular", ui.theme.text, 1, 2));
			y -= (h + 10) * clamp(t, 0, 1);
		}
	},
};
