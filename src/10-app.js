// The app: draws frames only when something changed, and passes mouse and keyboard to the interface.
// The window itself belongs to Spotify.

const fromAccent = (a) =>
	[[0.1, [0.01, 0, 0.03]], [0.4, [0, 0, 0]], [0.16, [0.04, 0.02, 0.13]], [0.78, [0.05, 0.04, 0.02]]].map(([k, w]) => a.map((v, i) => v * k + w[i]));

/** One drawing surface: the main window or the mini player. */
class View {
	constructor(app, win, host, mini) {
		this.app = app;
		this.win = win;
		this.mini = mini;
		this.s = app.state;
		this.canvas = win.document.createElement("canvas");
		this.canvas.tabIndex = -1;
		this.canvas.setAttribute("role", "application");
		this.canvas.setAttribute("aria-label", "Airglass");
		this.canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;outline:none;touch-action:none";
		host.append(this.canvas);
		this.gpu = new Gpu(this.canvas, mini ? 8 : 128);
		this.ui = new Ui(this.gpu, effective(this.s.settings));
		this.colors = fromAccent(this.s.settings.accent);
		this.globals = new Float32Array(36);
		this.bands = new Float32Array(BARS);
		this.heroUrl = null;
		this.heroSlot = 0;
		this.drift = 0;
		this.last = 0;
		this.handle = 0;
		this.timer = 0;
		this.shown = true;
		this.frames = [];
		this.listeners = new AbortController();
		this.listen();
		this.observer = new win.ResizeObserver(([entry]) => {
			const px = entry.devicePixelContentBoxSize?.[0];
			const k = this.win.devicePixelRatio;
			this.pixels = px
				? [px.inlineSize, px.blockSize]
				: [Math.round(entry.contentRect.width * k), Math.round(entry.contentRect.height * k)];
			if (!this.mini) this.s.maximized = win.outerWidth >= win.screen.availWidth && win.outerHeight >= win.screen.availHeight;
			// Drawn at once: a resized canvas is empty until the next frame.
			this.cancel();
			this.draw();
		});
		this.observer.observe(this.canvas, { box: "device-pixel-content-box" });
	}

	destroy() {
		this.shown = false;
		this.cancel();
		this.listeners.abort();
		this.observer.disconnect();
		this.gpu.gl.getExtension("WEBGL_lose_context")?.loseContext();
		this.canvas.remove();
	}

	// ---- input ----

	listen() {
		const { canvas, ui } = this;
		const i = ui.input;
		const on = (type, run, options = {}) =>
			canvas.addEventListener(
				type,
				(e) => {
					run(e);
					this.redraw();
				},
				{ signal: this.listeners.signal, ...options },
			);
		const move = (e) => {
			i.mouse = [e.offsetX, e.offsetY];
			i.inside = true;
		};
		on("pointermove", move);
		on("pointerdown", (e) => {
			move(e);
			canvas.focus({ preventScroll: true });
			if (e.button === 0) {
				canvas.setPointerCapture(e.pointerId);
				i.pressed = i.down = true;
			} else if (e.button === 2) i.right = true;
			else if (e.button === 3) this.s.goBack();
			else if (e.button === 4) this.s.goForward();
			e.preventDefault();
		});
		on("pointerup", (e) => {
			move(e);
			if (e.button === 0) {
				i.released = i.down;
				i.down = false;
			}
			e.preventDefault();
		});
		on("pointercancel", () => {
			i.down = false;
			i.released = true;
			i.inside = false;
		});
		on("pointerleave", () => {
			if (!i.down) i.inside = false;
		});
		on("contextmenu", (e) => e.preventDefault());
		on(
			"wheel",
			(e) => {
				if (e.ctrlKey) return; // zoom belongs to Spotify
				e.preventDefault();
				move(e);
				i.wheel -= e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
			},
			{ passive: false },
		);
		on("webglcontextlost", (e) => {
			e.preventDefault();
			this.lost = true;
		});
		on("webglcontextrestored", () => {
			this.gpu = ui.gpu = new Gpu(canvas, this.gpu.thumbLayers);
			ui.forgetArt();
			this.heroUrl = null;
			this.lost = false;
		});
	}

	// ---- frames ----

	cancel() {
		this.win.cancelAnimationFrame(this.handle);
		clearTimeout(this.timer);
		this.handle = this.timer = 0;
	}
	redraw() {
		if (this.handle || !this.shown || this.win.document.hidden) return;
		clearTimeout(this.timer);
		this.timer = 0;
		this.handle = this.win.requestAnimationFrame(() => {
			this.handle = 0;
			this.draw();
		});
	}

	draw() {
		if (!this.shown || this.lost || !this.pixels?.[0] || !this.pixels[1]) return;
		const started = performance.now();
		const now = started / 1000;
		// After a pause the next frame counts as a normal one, so nothing jumps.
		const gap = now - this.last;
		const dt = gap > 0.12 ? 1 / 60 : gap;
		this.last = now;
		this.gpu.resize(...this.pixels);
		this.followVideo();
		this.build(dt, now);
		if (this.gpu.text.torn) {
			// The text atlas ran full in the middle of the frame. The second pass draws what was pushed out again.
			this.gpu.text.torn = false;
			this.gpu.text.endFrame();
			this.build(0, now);
			this.gpu.text.torn = false;
		}
		this.gpu.render(this.globals, this.ui.levels);
		this.gpu.text.endFrame();
		if (this.canvas.style.cursor !== this.ui.cursor) this.canvas.style.cursor = this.ui.cursor;
		this.measure(started, gap);
		if (this.mini) this.app.runActions();
		else this.app.afterFrame(this);
		const next = this.nextChange(now);
		if (next === 0) this.redraw();
		else if (next < Infinity) this.timer = setTimeout(() => this.redraw(), next * 1000);
	}

	measure(started, gap) {
		this.busyMs = (this.busyMs ?? 0) * 0.9 + (performance.now() - started) * 0.1;
		if (gap < 0.12) this.fps = (this.fps ?? 60) * 0.9 + (1 / Math.max(gap, 0.001)) * 0.1;
		this.count = (this.count ?? 0) + 1;
		if (!this.mini) this.s.perf = `${Math.round(this.fps ?? 0)} fps${DOT}${this.busyMs.toFixed(1)} ms per frame${DOT}${this.count} frames`;
	}

	build(dt, now) {
		const { ui, s } = this;
		const opts = effective(s.settings);
		const themed = opts.themeColors ? s.themeColors : null;
		const accent = opts.accentFromArt && s.heroPalette ? s.heroPalette.accent : (themed?.accent ?? opts.accent);
		ui.theme = makeTheme(opts.dark, accent);
		ui.opts = opts;
		this.requestHero();
		const scale = this.win.devicePixelRatio;
		ui.begin(dt, now, scale, [this.pixels[0] / scale, this.pixels[1] / scale]);
		this.listenToBeats(dt, opts);
		this.nowShown = false;
		if (this.mini) nowPlaying.mini(ui, s);
		else this.main(now);
		for (const url of ui.artWanted.splice(0)) {
			this.app.art.load(url, THUMB).then((art) => {
				ui.artReady(url, art);
				this.redraw();
			});
		}
		this.fillGlobals(dt, scale, opts);
		ui.end();
	}

	main(now) {
		const { ui, s } = this;
		if (s.searchDue !== null && now >= s.searchDue) {
			s.searchDue = null;
			s.send("find", s.search.text.trim());
		}
		if (!s.started) {
			pages.starting(ui);
			chrome.windowButtons(ui, s);
			return;
		}
		const f = chrome.layout(ui, s);
		this.area = f.area;
		const t = clamp(ui.spring("now", s.nowOpen ? 1 : 0, 13, 0), 0, 1);
		this.nowShown = t > 0.005;
		if (t < 0.995) ui.faded(1 - t * 1.6, () => pages.page(ui, s, f.area));
		if (this.nowShown) nowPlaying.view(ui, s, t, f, this.bands);
		chrome.view(ui, s, f, t);
		chrome.windowButtons(ui, s);
		overlays.view(ui, s);
	}

	requestHero() {
		const want = this.s.playback.track?.cover ?? null;
		if (want === this.heroUrl) return;
		this.heroUrl = want;
		if (!want) {
			if (!this.mini) this.s.heroPalette = null;
			return;
		}
		this.app.art.load(want, HERO).then((art) => {
			if (this.heroUrl !== want) return;
			if (art) {
				this.heroSlot ^= 1;
				this.gpu.uploadHero(this.heroSlot, art.mips);
			}
			if (!this.mini) {
				this.s.heroPalette = art?.palette ?? null;
				this.app.redraw();
			}
			this.redraw();
		});
	}

	startVideo(url) {
		const v = document.createElement("video");
		Object.assign(v, { muted: true, loop: true, playsInline: true, src: url });
		const next = () => {
			if (this.video !== v) return;
			this.videoFresh = true;
			this.redraw();
			v.requestVideoFrameCallback(next);
		};
		v.requestVideoFrameCallback(next);
		v.onerror = () => console.warn("[airglass] background video not playable", v.error?.message);
		this.video = v;
		this.redraw();
	}
	/** Keeps the background video on the current song, and still while the music or the window is. */
	followVideo() {
		const { s } = this;
		if (this.mini) return;
		const opts = effective(s.settings);
		const want = opts.background === "video" && !opts.reducedMotion ? (s.playback.video ?? null) : null;
		if (want !== (this.videoId ?? null)) {
			this.videoId = want;
			this.videoReady = this.videoFresh = false;
			this.video?.pause();
			this.video = null;
			if (want && s.backend.openVideo) {
				s.backend.openVideo(want).then(
					(url) => this.videoId === want && this.startVideo(url),
					(e) => console.debug("[airglass] no background video", e),
				);
			}
		}
		const v = this.video;
		if (!v) return;
		const run = s.playback.playing || !this.videoReady;
		if (run && v.paused) v.play().catch(() => {});
		else if (!run && !v.paused) v.pause();
		if (this.videoFresh) {
			this.videoFresh = false;
			this.gpu.uploadVideo(v);
			this.videoReady = true;
		}
	}

	/** Bar heights for the visualizer, from the loudness and pitches Spotify has measured for the song. */
	listenToBeats(dt, opts) {
		const { s, bands } = this;
		if (!opts.visualizer) return;
		if (!s.beats && s.playback.track && !this.mini) {
			s.beats = [];
			s.send("loadBeats", s.playback.track);
		}
		const at = s.nowMs / 1000;
		let lo = 0;
		let hi = s.beats?.length ?? 0;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (s.beats[mid].start <= at) lo = mid + 1;
			else hi = mid;
		}
		const beat = s.playback.playing ? s.beats?.[lo - 1] : null;
		const age = beat ? at - beat.start : 0;
		for (let i = 0; i < BARS; i++) {
			let want = 0;
			if (beat) {
				const pitch = beat.pitches[(i * 5) % 12] * 0.65 + beat.pitches[Math.floor(i / 4)] * 0.35;
				want = clamp((beat.loud + 42) / 42, 0, 1) * (0.25 + 0.75 * pitch) * Math.exp(-age * 1.6) * (1.05 - (0.45 * i) / BARS);
			}
			bands[i] += (want - bands[i]) * (1 - Math.exp(-dt * (want > bands[i] ? 30 : 9)));
		}
	}

	fillGlobals(dt, scale, o) {
		const { ui, s, globals: g } = this;
		const themed = o.themeColors ? s.themeColors : null;
		let want = themed?.colors ?? (o.ambientFromArt && s.heroPalette ? s.heroPalette.colors : fromAccent(o.accent));
		// Bright covers would wash out the text; keep the scene in the lower half.
		want = o.dark ? want.map((c) => c.map((v) => v * (0.42 / Math.max(luma(c), 0.42)))) : want.map((c) => c.map((v) => 0.66 + 0.34 * v));
		const k = o.reducedMotion ? 1 : 1 - Math.exp(-dt * 3.2);
		this.colors.forEach((c, i) =>
			c.forEach((v, j) => {
				c[j] += (want[i][j] - v) * k;
				if (Math.abs(want[i][j] - c[j]) > 0.004) ui.animating = true;
			}),
		);
		const fade = ui.spring("hero-mix", this.heroSlot, 9, 0);
		if (o.animatedBackground && !o.reducedMotion && s.playback.playing) {
			this.drift += dt;
			ui.drifting = true;
		}
		const [w, h] = this.pixels;
		const energy = o.visualizer ? this.bands.slice(0, 8).reduce((a, b) => a + b, 0) / 8 : 0;
		const [mx, my] = ui.input.mouse;
		const light = o.reducedMotion || !ui.input.inside ? [w * 0.3, -h * 0.35] : [w * 0.15 + mx * scale * 0.7, -h * 0.35 + my * scale * 0.45];
		const [taps, blurTaps] = QUALITY[o.preset];
		g.set([w, h, scale, 40 + this.drift, light[0], light[1], taps, blurTaps]);
		this.colors.forEach((c, i) => g.set([c[0], c[1], c[2], 1], 8 + i * 4));
		const square = !this.mini && (s.maximized || s.fullscreen);
		g.set([...ui.theme.base.slice(0, 3), square ? 0 : (this.mini ? MINI_CORNER : 16) * scale], 24);
		g.set([o.ambient, o.dark ? 0.6 : 0.4, energy, o.dark ? 1 : 0], 28);
		const caption = s.nativeButtons && !s.fullscreen && !this.mini;
		const picture = o.background === "video" && this.videoReady ? 2 : o.background !== "silk" && this.heroUrl && s.heroPalette ? 1 : 0;
		g.set([caption ? captionHeight(s) * scale : 0, fade, picture + (picture ? o.backgroundBlur * 0.99 : 0), caption ? CAPTION_WIDTH * scale : 0], 32);
	}

	/** Seconds until something on screen changes by itself; Infinity means wait for input. */
	nextChange(now) {
		const { ui, s } = this;
		if (ui.animating) return 0;
		let next = ui.drifting ? 1 / 30 : Infinity;
		if (s.playback.playing && s.started) {
			if (ui.opts.visualizer && this.nowShown) next = 1 / 60;
			const ms = s.nowMs;
			// One pixel of the seek bar, or the next second on the clock, whichever comes first.
			const pixel = Math.max(s.duration, 1) / 500 / ui.scale;
			next = Math.min(next, Math.max(Math.min(pixel, 1000 - (ms % 1000)), 100) / 1000);
			if ((this.nowShown || this.mini) && s.lyrics.state === "ready") {
				const line = s.lyrics.value?.lines.find((l) => l.start !== null && l.start > ms + 50);
				if (line) next = Math.min(next, (line.start - ms - 50) / 1000 + 0.005);
			}
		}
		if (this.mini) return next;
		for (const t of s.toasts) next = Math.min(next, Math.max(t.until - now, 0.02));
		if (s.searchDue !== null) next = Math.min(next, Math.max(s.searchDue - now, 0.001));
		if (s.lyricShift) next = Math.min(next, Math.max(s.lyricTouch - now, 0.02));
		return next;
	}
}

class App {
	constructor(backend, art) {
		this.state = new State();
		this.art = art;
		const s = this.state;
		s.backend = backend;
		backend.state = s;
		backend.app = this;
		s.changed = () => this.redraw();
		s.entered = (same) => {
			const ui = this.view.ui;
			if (same) return ui.scrollTo(`page/${s.route}`, 0, false);
			ui.setSpring("page-in", ui.opts.pageMotion ? 0 : 1);
			ui.retryMissingArt();
		};

		this.host = document.createElement("div");
		this.host.id = "airglass";
		// Receives typed text, so that input methods, dead keys and pasting work as everywhere else.
		this.tap = document.createElement("input");
		this.tap.setAttribute("aria-label", "Text");
		this.tap.spellcheck = false;
		this.tap.autocomplete = "off";
		this.drag = document.createElement("div");
		this.drag.className = "airglass-drag";
		this.host.append(this.tap);
		this.view = new View(this, window, this.host, false);
		this.host.append(this.drag);
		document.body.append(this.host);

		if (!document.getElementById("airglass-style")) {
			const style = document.createElement("style");
			style.id = "airglass-style";
			style.textContent = AIRGLASS_CSS;
			document.head.append(style);
		}

		this.onDisable = () => {};
		this.show(true);
		this.listen();
	}

	get views() {
		return this.pip ? [this.view, this.pip.view] : [this.view];
	}
	redraw() {
		this.views.forEach((v) => v.redraw());
	}

	/** Switches between Airglass and Spotify's own interface. */
	show(on) {
		this.on = on;
		document.documentElement.classList.toggle("airglass-on", on);
		this.view.shown = on;
		if (on) {
			this.view.canvas.focus({ preventScroll: true });
			this.view.redraw();
		} else {
			this.view.cancel();
			this.view.video?.pause();
		}
		this.state.backend.interfaceShown?.(on);
	}

	listen() {
		document.addEventListener("visibilitychange", () => (document.hidden ? this.view.video?.pause() : this.redraw()));
		document.addEventListener("fullscreenchange", () => {
			this.state.fullscreen = document.fullscreenElement === this.host;
			this.redraw();
		});
		window.addEventListener("keydown", (e) => this.key(e), true);
		// Spotify listens for these too; its hidden interface must not react to them.
		for (const type of ["keyup", "keypress"]) {
			window.addEventListener(type, (e) => this.on && this.ours(e) && e.stopImmediatePropagation(), true);
		}
		const read = () => {
			const text = this.tap.value;
			this.tap.value = "";
			if (text) this.view.ui.input.keys.push({ text });
			this.view.redraw();
		};
		this.tap.addEventListener("input", (e) => !e.isComposing && read());
		this.tap.addEventListener("compositionend", read);
	}

	/** Keys pressed inside another panel (for example Spotify Smooth's) stay there. */
	ours(e) {
		return e.target === document.body || e.target === document.documentElement || this.host.contains(e.target);
	}
	get typing() {
		const s = this.state;
		return s.palette !== null || s.prompt !== null || (s.store.focus && s.route === "plugins" && !s.nowOpen && !s.dialog) || (s.searchFocus && s.route === "search" && !s.nowOpen);
	}

	key(e) {
		if (!this.on || !this.ours(e) || e.isComposing) return;
		const { state: s, typing } = this;
		const ui = this.view.ui;
		const push = (key) => ui.input.keys.push(key);
		const letter = e.key.length === 1 ? e.key.toLowerCase() : "";
		const altGr = e.getModifierState("AltGraph");
		let used = true;
		if (e.ctrlKey && !e.altKey) {
			const editing = s.palette?.edit ?? s.prompt?.edit ?? (s.route === "plugins" ? s.store.filter : s.search);
			if (e.shiftKey) used = false;
			else if (e.key === "ArrowRight" && !typing) s.send("next");
			else if (e.key === "ArrowLeft" && !typing) s.send("previous");
			else if (e.key === "ArrowUp") s.setVolume(s.volume + 0.05);
			else if (e.key === "ArrowDown") s.setVolume(s.volume - 0.05);
			else if (letter === "k") overlays.openPalette(ui, s);
			else if (letter === "a" && typing) push({ name: "SelectAll" });
			else if (letter === "c" && typing && editing.all) navigator.clipboard.writeText(editing.text);
			else if (letter === "f" || letter === "l") {
				s.go("search");
				s.searchFocus = true;
				push({ name: "SelectAll" });
			} else if (letter === ",") s.go("settings");
			else if (letter === "m") s.window.push("mini");
			else if (letter === "s") s.toggleShuffle();
			else if (letter === "r") s.cycleRepeat();
			else used = false; // zoom, paste, quit
		} else if (e.altKey && !altGr) {
			if (e.key === "ArrowLeft") s.goBack();
			else if (e.key === "ArrowRight") s.goForward();
			else used = false;
		} else if (e.key === " " && !typing) {
			if (!e.repeat) s.send("toggle");
		} else if (e.key === "F11") s.window.push("fullscreen");
		else if (e.key === "BrowserBack") s.goBack();
		else if (e.key === "BrowserForward") s.goForward();
		else if (e.key === "Tab") push({ name: "Tab", back: e.shiftKey });
		else if (/^(Enter|Escape|Arrow\w+|Home|End|Backspace|Delete|Page\w+)$/.test(e.key)) push({ name: e.key });
		else used = false;
		if (used) e.preventDefault();
		// Ordinary keys must not reach Spotify's hidden shortcuts; combinations it owns pass through.
		if (used || (!e.ctrlKey && !e.altKey && !/^F\d+$/.test(e.key) && !e.key.startsWith("Media")) || altGr) e.stopImmediatePropagation();
		if (this.typing) this.tap.focus({ preventScroll: true });
		this.view.redraw();
	}

	/** Runs what the interface asked the window to do. */
	afterFrame(view) {
		const s = this.state;
		if (this.wasDark !== s.settings.dark) {
			this.wasDark = s.settings.dark;
			s.backend.interfaceShown?.(this.on);
		}
		const active = document.activeElement;
		if (this.typing && active !== this.tap && (active === view.canvas || active === document.body)) this.tap.focus({ preventScroll: true });
		else if (!this.typing && active === this.tap) view.canvas.focus({ preventScroll: true });
		this.placeDrag(view);
		this.runActions();
	}
	runActions() {
		const s = this.state;
		for (const action of s.window.splice(0)) {
			if (action === "fullscreen") {
				if (document.fullscreenElement) document.exitFullscreen();
				else this.host.requestFullscreen().catch((e) => s.toast(`Full screen is not available. ${e.message}`));
			} else if (action === "mini") this.toggleMini();
			else if (action === "mini-lyrics") this.toggleMiniLyrics();
			else if (action === "disable") {
				this.onDisable();
			} else s.send("window", action);
		}
	}

	/** The free strip at the top moves the window, like a title bar. */
	placeDrag(view) {
		const { state: s, drag } = this;
		const w = view.ui.size[0];
		const x0 = s.nowOpen || !view.area ? 244 : Math.max(view.area.x, 76) + (s.demo ? 160 : 84);
		const x1 = w - 150;
		const off = s.menu || s.prompt || s.palette || s.dialog || s.fullscreen || x1 - x0 < 40;
		const css = off ? "display:none" : `left:${Math.round(x0)}px;width:${Math.round(x1 - x0)}px`;
		if (this.dragCss !== css) drag.style.cssText = this.dragCss = css;
	}

	/** Lyrics need a taller window; the interface follows its height. */
	toggleMiniLyrics() {
		const win = this.pip?.window;
		if (!win) return;
		const tall = win.innerHeight > 300;
		const frame = win.outerHeight - win.innerHeight;
		try {
			win.resizeTo(win.outerWidth, (tall ? MINI_SIZE[1] : MINI_TALL) + frame);
		} catch (e) {
			console.warn("[airglass] mini player size", e);
			this.state.toast("Drag the mini player taller to see the lyrics.");
		}
	}

	async toggleMini() {
		if (this.pip) return this.pip.window.close();
		if (!window.documentPictureInPicture) return this.state.toast("The mini player is not available in this Spotify version.");
		try {
			const [width, height] = MINI_SIZE;
			const win = await window.documentPictureInPicture.requestWindow({ width, height });
			win.document.title = "Airglass";
			win.document.body.style.cssText = "margin:0;overflow:hidden;background:#000";
			const view = new View(this, win, win.document.body, true);
			// The left part of the top row moves the window.
			const handle = win.document.createElement("div");
			handle.style.cssText = "position:absolute;left:0;top:0;right:132px;height:84px;-webkit-app-region:drag";
			win.document.body.append(handle);
			this.pip = { window: win, view };
			win.document.addEventListener("keydown", (e) => {
				if (e.key === " ") this.state.send("toggle");
				else if (e.ctrlKey && e.key.toLowerCase() === "m") win.close();
				else return;
				e.preventDefault();
			});
			win.addEventListener("pagehide", () => {
				this.pip = null;
				view.destroy();
			});
		} catch (e) {
			this.state.toast(`The mini player did not open. ${e.message}`);
		}
	}
}
