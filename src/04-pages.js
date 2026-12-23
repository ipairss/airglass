// Content pages: home, search, library, lists and collections.

const ROW = 58;
const KIND_ICON = { playlist: icon.PLAYLISTS, album: icon.ALBUM, artist: icon.PERSON };
const DARK_INK = [0.05, 0.05, 0.07, 1];
const DOT = "  \u2022  ";

const pages = {
	/** `area` is the unobstructed part; content itself scrolls edge to edge under the glass. */
	page(ui, s, area) {
		const t = ui.spring("page-in", 1, 17, 0);
		const view = rect(area.x - 24, 0, area.w + 48, ui.size[1]);
		ui.faded(t, () =>
			ui.scroll(`page/${s.route}`, view, (at) => {
				const y = { v: area.y - at + (1 - t) * 26 };
				const top = y.v;
				if (s.route === "settings") settingsPage.view(ui, s, area, y);
				else if (s.route === "plugins") storePage.view(ui, s, area, y);
				else if (s.route.startsWith("plugin/")) storePage.detail(ui, s, area, y);
				else if (s.pageKey) this.collection(ui, s, area, y);
				else this[s.route](ui, s, area, y);
				// Room so the last item can scroll clear of the playback bar.
				return y.v - top + area.y + (ui.size[1] - area.bottom) + 20;
			}),
		);
	},

	heading(ui, area, y, title) {
		ui.textIn(title, rect(area.x, y.v, area.w, 0), 32, "bold", ui.theme.text);
		y.v += 60;
	},
	waiting(ui, area, y) {
		ui.spinner(rect(area.cx - 16, y.v + 120, 32, 32), ui.theme.accent);
		y.v += 300;
	},
	message(ui, area, y, title, detail) {
		const w = Math.min(area.w, 520);
		const x = area.x + (area.w - w) * 0.5;
		ui.textIn(title, rect(x, y.v + 80, w, 0), 20, "semibold", ui.theme.text, 1, 2);
		ui.textIn(detail, rect(x, y.v + 114, w, 0), 14.5, "regular", ui.theme.dim, 1, 4);
		y.v += 260;
	},
	/** Failure message with a retry button. */
	failed(ui, s, area, y, e) {
		this.message(ui, area, y, "This page did not load", e);
		if (ui.button("retry", area.cx - 50, y.v - 40, "Try again")[0]) {
			if (s.pageKey) s.pages.delete(s.pageKey);
			s.home = IDLE;
			s.loadRoute();
		}
		y.v += 30;
	},

	// ---------------------------------------------------------------- cards and rows

	card(ui, s, key, r, c) {
		const h = ui.hit(key, r);
		const lift = ui.opts.hoverLift ? h.glow : 0;
		const art = rect(r.x, r.y, r.w, r.w).inset(-3 * lift + 3 * h.press);
		const radius = c.kind === "artist" ? art.w * 0.5 : 18;
		ui.shadow(art.moved(0, 6 + 6 * lift), radius, 14 + 8 * lift, [0, 0, 0, 0.26 + 0.16 * lift]);
		ui.coverArt(c.art, art, radius, 1 + 0.06 * lift, KIND_ICON[c.kind]);
		// Play button floats up from the corner on hover.
		let play = false;
		if (h.glow > 0.01) {
			const d = 42;
			const b = rect(art.right - d - 10, art.bottom - d - 10 + 10 * (1 - h.glow), d, d);
			const over = ui.mouseFree(b);
			const p = ui.spring(`${key}~play`, over ? 1 : 0, 24, 0.5);
			ui.faded(h.glow, () => {
				const big = b.inset(-2 * p);
				ui.shadow(big.moved(0, 4), big.w * 0.5, 9, [0, 0, 0, 0.4]);
				ui.fill(big, big.w * 0.5, ui.theme.accent);
				ui.playPause(big.centered(17, 17), 0, ui.theme.onAccent);
			});
			play = over && h.clicked;
		}
		if (play) s.send("playCard", c);
		else if (h.clicked) s.go(`${c.kind}:${c.id}`);
		const align = c.kind === "artist" ? 1 : 0;
		ui.textIn(c.title, rect(r.x, r.y + r.w + 11, r.w, 0), 14.5, "semibold", ui.theme.text, align);
		ui.textIn(c.subtitle, rect(r.x, r.y + r.w + 32, r.w, 0), 12.5, "regular", ui.theme.dim, align);
	},

	/** Horizontal shelf with paging arrows; the wheel scrolls the page, not the shelf. */
	shelf(ui, s, area, y, sh) {
		const gap = 22;
		const columns = clamp(Math.floor((area.w + gap) / (172 + gap)), 2, 9);
		const w = (area.w - gap * (columns - 1)) / columns;
		const top = y.v;
		y.v += w + 132;
		if (top > ui.size[1] + 40 || y.v < -40) return;
		const key = `shelf/${s.route}/${sh.title}`;
		ui.text(sh.title, area.x, top, 20, "semibold", ui.theme.text);
		const last = Math.max(sh.cards.length - columns, 0);
		const to = Math.min(sh.at ?? 0, last);
		const shift = ui.spring(key, to, 13, 0.12);
		if (last > 0) {
			for (const [glyph, dir, x] of [[icon.BACK, -1, area.right - 52], [icon.FORWARD, 1, area.right - 16]]) {
				ui.faded((dir < 0 ? to > 0 : to < last) ? 1 : 0.35, () => {
					if (ui.iconButton(`${key}/${dir}`, x, top + 14, 32, glyph, 12)) {
						sh.at = clamp(to + dir * columns, 0, last);
						ui.animating = true;
					}
				});
			}
		}
		const row = top + 44;
		ui.clipped(rect(area.x - 14, row - 14, area.w + 28, w + 80), () => {
			sh.cards.forEach((c, i) => {
				const x = area.x + (i - shift) * (w + gap);
				if (x + w < area.x - 14 || x > area.right + 14) return;
				this.card(ui, s, `${key}/${i}/${c.id}`, rect(x, row, w, w + 52), c);
			});
		});
	},

	grid(ui, s, area, y, cards) {
		const gap = 24;
		const columns = clamp(Math.floor((area.w + gap) / (178 + gap)), 2, 9);
		const w = (area.w - gap * (columns - 1)) / columns;
		const step = w + 76;
		const rows = Math.ceil(cards.length / columns);
		const first = Math.max(Math.floor((-y.v - 40) / step), 0);
		const end = Math.min(rows, first + Math.ceil(ui.size[1] / step) + 2);
		for (let i = first * columns; i < Math.min(end * columns, cards.length); i++) {
			const r = rect(area.x + (i % columns) * (w + gap), y.v + Math.floor(i / columns) * step, w, w + 52);
			this.card(ui, s, `grid/${i}/${cards[i].id}`, r, cards[i]);
		}
		y.v += rows * step;
	},

	/** Song list: only the rows on screen are laid out, whatever the length. */
	trackRows(ui, s, area, y, plan) {
		const first = Math.max(Math.floor(-y.v / ROW), 0);
		const end = Math.min(plan.tracks.length, first + Math.ceil(ui.size[1] / ROW) + 2);
		const wide = plan.showAlbum && area.w > 640;
		for (let i = first; i < end; i++) {
			this.trackRow(ui, s, rect(area.x - 10, y.v + i * ROW, area.w + 20, ROW - 4), i, plan, wide);
		}
		y.v += plan.tracks.length * ROW;
	},

	trackRow(ui, s, r, i, plan, wide) {
		const c = ui.theme;
		const t = plan.tracks[i];
		const playing = s.playback.track?.uri === t.uri;
		const more = rect(r.right - 44, r.y, 40, r.h);
		const like = rect(r.right - 132, r.y, 36, r.h);
		const onMore = ui.mouseFree(more);
		const onLike = ui.mouseFree(like);
		const h = ui.hit(`row/${s.route}/${i}/${t.uri}`, r);
		ui.fill(r.inset(h.press), 14, alpha(c.fillHover, Math.max(h.glow * 0.75, playing ? 0.55 : 0)));

		const lead = rect(r.x + 8, r.y, 30, r.h);
		if (h.glow > 0.5) ui.playPause(lead.centered(13, 13), playing && s.playback.playing ? 1 : 0, c.text);
		else if (playing) this.bars(ui, lead.centered(14, 14), s.playback.playing);
		else ui.textIn(String(i + 1), rect(lead.x, r.y + 18, lead.w, 0), 13, "regular", c.faint, 1);

		let x = r.x + 48;
		if (plan.showArt) {
			ui.coverArt(t.art, rect(x, r.y + 6, 42, 42), 10, 1, icon.ALBUM);
			x += 56;
		}
		const right = like.x - 12;
		const titleW = wide ? (right - x) * 0.56 - 16 : right - x;
		ui.textIn(t.name, rect(x, r.y + 7.5, titleW, 0), 14.5, "semibold", playing ? c.accent : c.text);
		const by = artistLine(t);
		ui.textIn(t.explicit ? `E${DOT}${by}` : by, rect(x, r.y + 28, titleW, 0), 12.8, "regular", c.dim);
		if (wide) {
			const ax = x + (right - x) * 0.56;
			ui.textIn(t.album.name, rect(ax, r.y + 17.5, right - ax - 8, 0), 13.2, "regular", c.dim);
		}
		const saved = s.isSaved(t.uri);
		if (saved || h.glow > 0.05) {
			ui.icon(saved ? icon.HEART_FULL : icon.HEART, like, 15, saved ? c.accent : alpha(onLike ? c.text : c.dim, h.glow));
		}
		ui.textIn(clock(t.duration), rect(r.right - 98, r.y + 18, 48, 0), 13, "regular", c.dim, 1);
		ui.icon(icon.MORE, more, 14, alpha(onMore ? c.text : c.dim, h.glow));

		if (h.right || (h.clicked && onMore)) this.openMenu(ui, s, t, plan.playlist);
		else if (h.clicked && onLike) s.toggleSaved(t.uri);
		else if (h.clicked && playing) s.send("toggle");
		else if (h.clicked) s.send("play", { tracks: plan.tracks, index: i, context: plan.context });
	},

	openMenu(ui, s, track, playlist = null) {
		s.menu = { track, at: [...ui.input.mouse], playlist, adding: false };
		ui.setSpring("menu-in", 0);
	},

	/** Little equalizer next to the current song. Still while paused, so it never keeps the GPU awake. */
	bars(ui, r, playing) {
		const moving = playing && !ui.still && ui.opts.animatedBackground;
		ui.drifting ||= moving;
		for (let i = 0; i < 3; i++) {
			const phase = ui.now * (4.2 + i * 1.3) + i * 2;
			const level = !playing ? 0.3 : moving ? 0.35 + 0.6 * Math.abs(Math.sin(phase)) : [0.55, 0.95, 0.7][i];
			ui.fill(rect(r.x + i * 5.2, r.bottom - r.h * level, 3.4, r.h * level), 1.7, ui.theme.accent);
		}
	},

	// ---------------------------------------------------------------- pages

	home(ui, s, area, y) {
		if (s.home.state === "failed") return this.failed(ui, s, area, y, s.home.error);
		if (s.home.state !== "ready") return this.waiting(ui, area, y);
		const home = s.home.value;
		const t = ui.theme;
		ui.text("Welcome back,", area.x, y.v, 15, "regular", t.dim);
		ui.textIn(s.me.name.split(" ")[0], rect(area.x, y.v + 18, area.w, 0), 38, "bold", t.text);
		y.v += 86;
		if (home.recent.length) {
			this.feature(ui, s, rect(area.x, y.v, area.w, 236), home.recent);
			y.v += 268;
		}
		if (home.top.length > 3) {
			ui.text("On repeat lately", area.x, y.v, 20, "semibold", t.text);
			y.v += 42;
			const columns = area.w > 900 ? 3 : 2;
			const gap = 14;
			const w = (area.w - gap * (columns - 1)) / columns;
			const rows = Math.floor(Math.min(home.top.length, columns * 3) / columns);
			for (let i = 0; i < rows * columns; i++) {
				this.tile(ui, s, rect(area.x + (i % columns) * (w + gap), y.v + Math.floor(i / columns) * 78, w, 66), home.top, i);
			}
			y.v += rows * 78 + 26;
		}
		for (const sh of home.shelves) this.shelf(ui, s, area, y, sh);
		if (!home.recent.length && !home.shelves.length) {
			this.message(ui, area, y, "Nothing here yet", "Play or save some music and it will show up here.");
		}
	},

	feature(ui, s, r, list) {
		const t = list[0];
		const p = ui.palettes.get(t.art) ?? DEFAULT_PALETTE;
		// One hue from the cover, bright to deep. Two unrelated hues would meet in grey.
		const tone = (k, a) => [p.accent[0] * k, p.accent[1] * k, p.accent[2] * k, a];
		ui.shadow(r.moved(0, 10), 30, 22, [0, 0, 0, 0.28]);
		ui.gradient(r, 30, 0.35, tone(0.34, 0.94), tone(0.74, 0.78));
		const box = rect(r.x + 24, r.y + 24, 188, 188);
		const h = ui.hit("feature-art", box);
		const lift = ui.opts.hoverLift ? h.glow : 0;
		const art = box.inset(-3 * lift + 3 * h.press);
		ui.shadow(art.moved(0, 8), 22, 16, [0, 0, 0, 0.4]);
		ui.coverArt(t.art, art, 22, 1 + 0.04 * lift, icon.ALBUM);
		const x = r.x + 240;
		const w = r.right - x - 28;
		const white = [1, 1, 1, 0.98];
		ui.text("Pick up where you left off", x, r.y + 38, 13.5, "regular", alpha(white, 0.75));
		ui.textIn(t.name, rect(x, r.y + 60, w, 0), 32, "bold", white);
		ui.textIn(artistLine(t), rect(x, r.y + 104, w, 0), 16, "regular", alpha(white, 0.8));
		const current = s.playback.track?.uri === t.uri;
		const label = current && s.playback.playing ? "Pause" : "Play";
		const full = rect(x, r.y + 152, 112, 44);
		const hb = ui.hit("feature-play", full);
		const b = full.inset(2 * hb.press - hb.glow);
		ui.fill(b, 22, white);
		const bx = b.x + (b.w - ui.width(label, 15, "semibold") - 23) * 0.5;
		ui.playPause(rect(bx, b.cy - 7, 14, 14), label === "Pause" ? 1 : 0, DARK_INK);
		ui.text(label, bx + 23, b.cy - 10.5, 15, "semibold", DARK_INK);
		if (hb.clicked || h.clicked) {
			if (current) s.send("toggle");
			else s.send("play", { tracks: list, index: 0 });
		}
	},

	tile(ui, s, r, list, i) {
		const t = list[i];
		const c = ui.theme;
		const h = ui.hit(`tile/${i}`, r);
		const b = r.inset(1.5 * h.press);
		ui.fill(b, 18, mixColor(c.fill, c.fillHover, h.glow));
		ui.coverArt(t.art, rect(b.x + 8, b.y + 8, b.h - 16, b.h - 16), 12, 1 + 0.05 * h.glow, icon.ALBUM);
		const x = b.x + b.h + 6;
		const w = b.right - x - 44;
		ui.textIn(t.name, rect(x, r.y + 13, w, 0), 14, "semibold", c.text);
		ui.textIn(artistLine(t), rect(x, r.y + 33.5, w, 0), 12.5, "regular", c.dim);
		const playing = s.playback.track?.uri === t.uri;
		const glyph = rect(b.right - 40, b.y, 24, b.h).centered(14, 14);
		if (playing && h.glow < 0.5) this.bars(ui, glyph, s.playback.playing);
		else ui.playPause(glyph, playing && s.playback.playing ? 1 : 0, alpha(c.text, h.glow));
		if (h.right) this.openMenu(ui, s, t);
		else if (h.clicked && playing) s.send("toggle");
		else if (h.clicked) s.send("play", { tracks: list, index: i });
	},

	search(ui, s, area, y) {
		const c = ui.theme;
		// The field stays put on glass while results scroll beneath it.
		const field = rect(area.x, area.y, Math.min(area.w, 620), 54);
		let changed = false;
		ui.on(CHROME, () => {
			ui.glass(field, { radius: 27, shadow: 0.22 });
			ui.icon(icon.SEARCH, rect(field.x + 16, field.y, 26, field.h), 16, c.dim);
			if (ui.input.pressed) s.searchFocus = ui.mouseFree(field);
			const clear = s.search.text !== "";
			const inner = rect(field.x + 52, field.y, field.w - 52 - (clear ? 52 : 20), field.h);
			changed = ui.textField(inner, s.search, "Songs, artists, albums or playlists", 16, s.searchFocus && !s.palette && !s.prompt);
			if (clear && ui.iconButton("clear-search", field.right - 28, field.y + 27, 34, icon.REMOVE, 12)) {
				s.search.set("");
				s.searchFocus = changed = true;
			}
		});
		if (changed) {
			// Wait for a pause in typing.
			s.searchDue = ui.now + 0.38;
			if (!s.search.text.trim()) {
				s.results = IDLE;
				s.searchDue = null;
			} else if (s.results.state !== "ready") s.results = LOADING;
		}
		y.v += 86;
		if (s.results.state === "idle")
			return this.message(ui, area, y, "Find something to play", "Search all of Spotify by song, artist, album or playlist.");
		if (s.results.state === "failed") return this.message(ui, area, y, "Search did not work", s.results.error);
		if (s.results.state === "loading") return this.waiting(ui, area, y);
		const r = s.results.value;
		if (!r.tracks.length && !r.shelves.length)
			this.message(ui, area, y, `No results for \u201C${r.query}\u201D`, "Check the spelling or try fewer words.");
		if (r.tracks.length) {
			ui.text("Songs", area.x, y.v, 20, "semibold", c.text);
			y.v += 40;
			this.trackRows(ui, s, area, y, { tracks: r.tracks, showArt: true, showAlbum: true });
			y.v += 30;
		}
		for (const sh of r.shelves) this.shelf(ui, s, area, y, sh);
	},

	library(ui, s, area, y) {
		this.heading(ui, area, y, "Your Library");
		const tabs = ["Playlists", "Albums", "Artists"];
		s.libraryTab = this.segmented(ui, "library-tabs", area.x, y.v, tabs, s.libraryTab);
		y.v += 66;
		if (!s.libraryLoaded) return this.waiting(ui, area, y);
		const list = [s.playlists, s.albums, s.artists][s.libraryTab];
		const what = tabs[s.libraryTab].toLowerCase();
		if (!list.length) this.message(ui, area, y, `No saved ${what}`, `Saved or followed ${what} from Spotify appear here.`);
		this.grid(ui, s, area, y, list);
	},

	playlists(ui, s, area, y) {
		const top = y.v;
		this.heading(ui, area, y, "Playlists");
		if (ui.button("new-playlist", area.right - 146, top + 4, "New playlist", icon.ADD)[0]) {
			s.openPrompt("new");
			ui.setSpring("prompt-in", 0);
		}
		if (!s.libraryLoaded) return this.waiting(ui, area, y);
		if (!s.playlists.length) this.message(ui, area, y, "No playlists yet", "Create one here, or follow playlists in Spotify.");
		this.grid(ui, s, area, y, s.playlists);
	},

	recent(ui, s, area, y) {
		this.heading(ui, area, y, "Recently Played");
		if (s.home.state === "failed") return this.failed(ui, s, area, y, s.home.error);
		if (s.home.state !== "ready") return this.waiting(ui, area, y);
		const tracks = s.home.value.recent;
		if (!tracks.length) return this.message(ui, area, y, "Nothing played yet", "Songs you listen to on Spotify appear here.");
		this.trackRows(ui, s, area, y, { tracks, showArt: true, showAlbum: true });
	},

	collection(ui, s, area, y) {
		const key = s.pageKey;
		const page = s.pages.get(key) ?? LOADING;
		if (page.state === "failed") return this.failed(ui, s, area, y, page.error);
		if (page.state !== "ready") return this.waiting(ui, area, y);
		const c = page.value;
		const card = c.card;
		const t = ui.theme;
		const liked = key === "liked";
		const round = card.kind === "artist";
		const art = rect(area.x, y.v, 208, 208);
		const radius = round ? 104 : 26;
		ui.shadow(art.moved(0, 12), radius, 24, [0, 0, 0, 0.42]);
		if (liked) {
			const a = t.accent;
			ui.gradient(art, radius, 0.9, a, [a[0] * 0.35, a[1] * 0.12, a[2] * 0.45, 1]);
			ui.icon(icon.HEART_FULL, art, 72, [1, 1, 1, 0.95]);
		} else ui.coverArt(card.art, art, radius, 1, KIND_ICON[card.kind]);
		const x = art.right + 32;
		const w = area.right - x;
		ui.text({ playlist: "Playlist", album: "Album", artist: "Artist" }[card.kind], x, y.v + 22, 14, "regular", t.dim);
		ui.textIn(card.title, rect(x, y.v + 42, w, 0), Array.from(card.title).length > 26 ? 34 : 46, "bold", t.text);
		const facts = [card.subtitle];
		if (!round && c.total > 0) facts.push(`${c.total} ${c.total === 1 ? "song" : "songs"}`);
		ui.textIn(facts.filter(Boolean).join(DOT), rect(x, y.v + 108, w, 0), 14, "regular", t.dim);

		const by = y.v + 150;
		let bx = x;
		if (c.tracks.length) {
			const [play, pw] = ui.button("play-all", bx, by, "Play", null, true);
			bx += pw + 10;
			const [mix, mw] = ui.button("shuffle-all", bx, by, "Shuffle", icon.SHUFFLE);
			bx += mw + 10;
			if (play || mix) {
				if (mix && !s.playback.shuffle) s.toggleShuffle();
				// A random starting song, otherwise shuffle would always open with the first one.
				s.send("play", { tracks: c.tracks, index: mix ? Math.floor(Math.random() * c.tracks.length) : 0, context: card.uri });
			}
		}
		if (!liked && card.uri && !card.editable) {
			const saved = s.isSaved(card.uri);
			const verb = round ? (saved ? "Following" : "Follow") : saved ? "Saved" : "Save";
			if (ui.button("save-page", bx, by, verb, saved ? icon.HEART_FULL : icon.HEART)[0]) s.toggleSaved(card.uri);
			if (!s.saved.has(card.uri)) {
				s.saved.set(card.uri, false);
				s.send("checkSaved", [card.uri]);
			}
		} else if (card.editable && ui.button("rename", bx, by, "Rename", icon.EDIT)[0]) {
			s.openPrompt("rename", card.uri, card.title);
			ui.setSpring("prompt-in", 0);
		}
		y.v += 248;

		if (!c.tracks.length && !c.shelves.length)
			this.message(ui, area, y, "No songs here", "This list is empty, or holds only podcasts.");
		const showArt = card.kind !== "album";
		this.trackRows(ui, s, area, y, {
			tracks: c.tracks,
			context: card.uri,
			playlist: card.editable ? card.uri : null,
			showArt,
			// Spotify leaves the album out of an artist's popular songs.
			showAlbum: showArt && c.tracks.some((t) => t.album.name),
		});
		if (c.next) {
			// Fetch the next part a couple of screens before it is needed.
			if (y.v < ui.size[1] * 3 && !s.loadingMore) {
				s.loadingMore = true;
				s.send("more", { key, next: c.next });
			}
			if (y.v < ui.size[1]) ui.spinner(rect(area.cx - 11, y.v + 14, 22, 22), t.dim);
			y.v += 50;
		}
		if (c.shelves.length) {
			y.v += 34;
			for (const sh of c.shelves) this.shelf(ui, s, area, y, sh);
		}
	},

	/** Tabs with a pill that slides and stretches to the selected one. Returns the selection. */
	segmented(ui, key, x, y, labels, selected) {
		const widths = labels.map((l) => ui.width(l, 14, "semibold") + 36);
		const total = widths.reduce((a, b) => a + b, 0);
		ui.fill(rect(x, y, total + 8, 42), 21, ui.theme.fill);
		const left = widths.slice(0, selected).reduce((a, b) => a + b, 0);
		// Leading and trailing edges move at different speeds, which gives the stretch.
		const a = ui.spring(`${key}~a`, left, 24, 0.25);
		const b = ui.spring(`${key}~b`, left + widths[selected], 17, 0.25);
		ui.fill(rect(x + 4 + Math.min(a, b), y + 4, Math.abs(b - a), 34), 17, ui.theme.accent);
		let picked = selected;
		let at = x + 4;
		labels.forEach((l, i) => {
			const h = ui.hit(`${key}/${i}`, rect(at, y + 4, widths[i], 34));
			const color = i === selected ? ui.theme.onAccent : alpha(ui.theme.text, 0.68 + 0.3 * h.glow);
			ui.textIn(l, rect(at, y + 11.5, widths[i], 0), 14, "semibold", color, 1);
			if (h.clicked) picked = i;
			at += widths[i];
		});
		return picked;
	},

	starting(ui) {
		const card = rect(0, 0, ...ui.size).centered(420, 240);
		ui.on(CHROME, () => {
			ui.glass(card, { radius: 38, frost: 1.3, tint: 1.4 });
			ui.spinner(rect(card.cx - 18, card.cy - 40, 36, 36), ui.theme.accent);
			ui.textIn("Starting", rect(card.x, card.cy + 24, card.w, 0), 15, "regular", ui.theme.dim, 1);
		});
	},
};
