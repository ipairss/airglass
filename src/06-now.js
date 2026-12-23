// Now Playing view with the visualizer, and the always-on-top mini player.
// The lyrics themselves are drawn in 06b-lyrics.js.

const BARS = 48;
/** The mini player is this tall without and with lyrics. */
const MINI_SIZE = [420, 196];
const MINI_TALL = 500;

const nowPlaying = {
	/** `t` is the opening animation, 0 closed to 1 open. */
	view(ui, s, t, f, bands) {
		const track = s.playback.track;
		if (!track) {
			s.nowOpen = false;
			return;
		}
		const [w, h] = ui.size;
		const c = ui.theme;
		const lyricsOn = s.settings.lyrics && s.nowLyrics && w > 880;
		if (lyricsOn && s.nowOpen) s.wantLyrics();
		const split = ui.spring("now-split", lyricsOn ? 1 : 0, 12, 0.1);
		if (ui.opts.visualizer) this.visualizer(ui, s, t, bands);

		const side = Math.min(h * 0.52, w * 0.36, 560);
		const cardH = 176;
		const tuck = 46;
		const cx = w * (0.5 - 0.215 * split);
		const top = Math.max((h - side - cardH + tuck) * 0.5 + 8, 64);
		const big = rect(cx - side * 0.5, top, side, side);
		// The cover flies from the playback bar to its place here.
		const art = rect(f.bar.x + 15, f.bar.y + 15, 58, 58).mix(big, t);
		const radius = 17 + 17 * t;
		ui.shadow(art.moved(0, 18 * t), radius, 6 + 34 * t, [0, 0, 0, 0.42]);
		if (s.heroPalette) ui.hero(art, radius, 1);
		else ui.coverArt(track.art, art, radius, 1, icon.ALBUM);

		const show = clamp((t - 0.35) / 0.65, 0, 1);
		ui.on(CHROME, () =>
			ui.faded(show, () => {
				const cw = Math.max(side + 52, 400);
				const card = rect(cx - cw * 0.5, big.bottom - tuck + 40 * (1 - show), cw, cardH);
				const press = ui.spring("now-press", ui.mouseFree(card) && ui.input.down ? 10 : 0, 18, 0.8);
				ui.glass(card, { radius: 40, press: [ui.input.mouse, press], tint: 1.25 });
				const x = card.x + 30;
				const iw = card.w - 60;
				ui.textIn(track.name, rect(x, card.y + 22, iw - 46, 0), 19, "semibold", c.text);
				chrome.linkArtist(ui, s, track, rect(x, card.y + 49, iw - 46, 18));
				const heart = s.isSaved(track.uri) ? icon.HEART_FULL : icon.HEART;
				if (ui.iconButton("now-like", card.right - 42, card.y + 44, 38, heart, 17)) s.toggleSaved(track.uri);
				chrome.progress(ui, s, rect(x, card.y + 78, iw, 36), true);
				chrome.transport(ui, s, card.cx, card.y + 138, 1.05);

				// Top controls, next to Spotify's menu dots when those are visible
				const menu = chrome.hasMenuDots(s);
				if (menu) chrome.menuGlass(ui, s);
				const bar = rect(menu ? MENU_WIDTH + GAP + 8 : GAP + 4, GAP + 4, 160, 40);
				ui.glass(bar, { radius: 20, shadow: 0.16 });
				const buttons = [
					[icon.COLLAPSE, false, () => this.close(s)],
					[icon.LYRICS, lyricsOn, () => (s.nowLyrics = !s.nowLyrics)],
					[icon.MINI, false, () => s.window.push("mini")],
					[s.fullscreen ? icon.RESTORE : icon.FULLSCREEN, false, () => s.window.push("fullscreen")],
				];
				buttons.forEach(([glyph, on, run], i) => {
					if (ui.iconButton(`now-top/${i}`, bar.x + 23 + 38 * i, bar.y + 20, 34, glyph, 14, on)) run();
				});
			}),
		);
		if (split > 0.02) {
			const view = rect(w * 0.545, 74, w * 0.455 - 56, h - 148);
			ui.faded(show * split, () => lyricsView.view(ui, s, view.moved(60 * (1 - split), 0), clamp(view.w / 15, 24, 42)));
		}
		if (!s.menu && !s.prompt && !s.palette && s.nowOpen && ui.take("Escape")) this.close(s);
	},

	close(s) {
		s.nowOpen = false;
		if (s.fullscreen) s.window.push("fullscreen");
	},

	visualizer(ui, s, t, bands) {
		const [w, h] = ui.size;
		const step = w / BARS;
		const p = s.heroPalette ?? DEFAULT_PALETTE;
		bands.forEach((v, i) => {
			const tall = 6 + v * h * 0.34 * t;
			const c = p.colors[2 + (i % 2)];
			ui.gradient(rect(i * step + step * 0.18, h - tall, step * 0.64, tall + 14), step * 0.32, Math.PI / 2, [...c, 0.75 * t], [...c, 0.1 * t]);
		});
	},

	/** Compact window: one piece of glass over the cover. Taller windows show the lyrics below. */
	mini(ui, s) {
		const [w, h] = ui.size;
		const c = ui.theme;
		const track = s.playback.track;
		const tall = h > 300;
		if (track && s.heroPalette) {
			const side = Math.max(w, h);
			ui.hero(rect((w - side) * 0.5, (h - side) * 0.5, side, side), 0, 1);
			ui.fill(rect(0, 0, w, h), 0, alpha(c.base, 0.18));
		}
		const r = rect(0, 0, w, h);
		ui.on(CHROME, () => {
			const press = ui.spring("mini-press", ui.input.down && ui.mouseFree(r) ? 8 : 0, 18, 0.8);
			ui.glass(r, { radius: MINI_CORNER, frost: tall ? 5 : 1.5, tint: tall ? 2.4 : 1.5, shadow: 0, press: [ui.input.mouse, press] });
			const art = rect(r.x + 22, r.y + 20, 60, 60);
			ui.shadow(art.moved(0, 3), 16, 8, [0, 0, 0, 0.35]);
			ui.coverArt(track?.art, art, 16, 1, icon.ALBUM);
			const x = art.right + 14;
			const tw = r.right - x - 132;
			ui.textIn(track?.name ?? "Nothing playing", rect(x, r.y + 28, tw, 0), 16, "semibold", c.text);
			ui.textIn(track ? artistLine(track) : "", rect(x, r.y + 51, tw, 0), 13.5, "regular", c.dim);
			const y = r.y + 36;
			if (track) {
				const saved = s.isSaved(track.uri);
				if (ui.iconButton("mini-like", r.right - 108, y, 32, saved ? icon.HEART_FULL : icon.HEART, 14, saved)) s.toggleSaved(track.uri);
			}
			if (ui.iconButton("mini-lyrics", r.right - 72, y, 32, icon.LYRICS, 14, tall)) s.window.push("mini-lyrics");
			if (ui.iconButton("mini-back", r.right - 36, y, 32, icon.EXPAND, 12)) s.window.push("mini");
			chrome.progress(ui, s, rect(r.x + 24, r.y + 94, r.w - 48, 36), true);
			chrome.transport(ui, s, r.cx, r.y + 152, 0.95);
			if (tall) {
				s.wantLyrics();
				ui.fill(rect(r.x + 24, r.y + 190, r.w - 48, 1), 0, c.fillHover);
				lyricsView.view(ui, s, rect(r.x + 28, r.y + 204, r.w - 56, r.h - 204 - 34), clamp(w / 17, 20, 30));
			}
		});
	},
};
