// Checks for the offline test page: load test\index.html, then run this file in it. Returns a list of results.
(async () => {
	const { app, Ui, TextEdit, palette, effective, rect, DEFAULTS, readmeBlocks, parseSchemes } = window.airglass;
	const view = app.view;
	const s = app.state;
	const results = [];
	const check = (name, ok, detail = "") => results.push(`${ok ? "ok  " : "FAIL"} ${name}${detail !== "" ? ` (${detail})` : ""}`);
	const step = (n = 1) => {
		for (let i = 0; i < n; i++) {
			view.cancel();
			view.last = performance.now() / 1000 - 1 / 60;
			view.draw();
		}
		view.cancel();
	};
	const wait = (ms) => new Promise((r) => setTimeout(r, ms));
	HTMLCanvasElement.prototype.setPointerCapture = () => {};
	const mouse = (type, x, y, button = 0) => {
		view.canvas.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button, pointerId: 1, bubbles: true }));
		step(2);
	};
	const click = (x, y, button = 0) => {
		mouse("pointermove", x, y);
		mouse("pointerdown", x, y, button);
		mouse("pointerup", x, y, button);
	};
	const press = (key, more = {}) => {
		(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }));
		step(2);
	};

	// A page in the background is measured late; without a size nothing would be drawn.
	view.pixels ??= [innerWidth, innerHeight];
	s.change((v) => Object.assign(v, DEFAULTS));
	s.go("home");
	await wait(300);
	step(60);

	// Springs
	let fine = true;
	for (const dt of [1 / 144, 1 / 60, 0.1]) {
		const ui = new Ui(view.gpu);
		ui.opts = { ...DEFAULTS };
		ui.setSpring("k", 0);
		let v = 0;
		for (let i = 0; i < 3 / dt; i++) {
			ui.dt = dt;
			ui.animating = false;
			v = ui.spring("k", 1, 26, 0.75);
			fine &&= v > -0.5 && v < 2;
		}
		fine &&= v === 1 && !ui.animating;
	}
	check("springs settle, also after long pauses", fine);
	const calm = new Ui(view.gpu);
	calm.opts = { ...DEFAULTS, reducedMotion: true };
	calm.setSpring("k", 0);
	calm.dt = 0.016;
	check("reduced motion jumps to the target", calm.spring("k", 1, 10, 0.5) === 1 && !calm.animating);

	// Text editing
	const e = new TextEdit();
	e.key({ text: "h\u00e9\u{1F525}" });
	e.key({ name: "ArrowLeft" });
	e.key({ name: "Backspace" });
	const one = e.text === "h\u{1F525}";
	e.key({ name: "Delete" });
	e.key({ text: "\n\u0008i" });
	const two = e.text === "hi";
	e.key({ name: "SelectAll" });
	e.key({ text: "x" });
	check("text editing handles emoji, control characters and select all", one && two && e.text === "x" && e.caret === 1);

	// Colors and settings
	const px = new Uint8Array(256 * 256 * 4);
	for (let i = 0; i < px.length; i += 4) px.set(i / 4 % 256 < 128 ? [220, 20, 30, 255] : [10, 20, 160, 255], i);
	const p = palette(px, 256);
	const luma = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
	check("cover colors are found and the accent stays readable", p.colors.some((c) => c[0] > c[2] * 2) && p.colors.some((c) => c[2] > c[0] * 2) && luma(p.accent) >= 0.4 && luma(palette(new Uint8Array(64 * 64 * 4), 64).accent) >= 0.4);
	const g = effective({ ...DEFAULTS, preset: "extreme", gaming: true, visualizer: true });
	check("Gaming Mode overrides without changing the choices", g.reducedMotion && !g.visualizer && g.preset === "performance" && DEFAULTS.preset === "balanced");

	// Clicking through the interface
	const nav = [["search", 136], ["library", 180], ["liked", 224], ["recent", 268], ["playlists", 312], ["plugins", 356], ["home", 92]];
	const bad = [];
	for (const [route, y] of nav) {
		click(110, y);
		await wait(30);
		step(10);
		if (s.route !== route) bad.push(route);
	}
	check("every menu entry opens its page", !bad.length, bad.join());
	click(110, innerHeight - 14 - 88 - 12 - 36);
	check("Settings opens", s.route === "settings");
	press("ArrowLeft", { altKey: true });
	check("Alt+Left goes back", s.route === "home");
	s.go("liked");
	await wait(100);
	step(60);
	click(700, 420, 2);
	step(40);
	check("right click opens the song menu", s.menu !== null);
	const track = s.menu?.track;
	press("Escape");
	step(30);
	check("Escape closes it", s.menu === null);
	click(700, 420);
	await wait(30);
	step(5);
	check("clicking a song plays it", s.playback.track?.uri === track?.uri && s.playback.playing);
	document.body.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
	await wait(30);
	check("Space pauses", !s.playback.playing);
	press("k", { ctrlKey: true });
	step(40);
	const before = s.route;
	click(110, 180);
	check("the open command palette blocks what is under it", s.route === before && s.palette === null);

	// Long lists: nothing may be missing after a fast scroll through all songs
	s.go("liked");
	await wait(100);
	step(20);
	const scroll = view.ui.scrolls.get("page/liked");
	let torn = 0;
	const times = [];
	for (let i = 0; i < 150; i++) {
		scroll.target = scroll.at = (i / 149) * scroll.limit;
		const layer = view.gpu.text.layer;
		const t = performance.now();
		step();
		times.push(performance.now() - t);
		if (view.gpu.text.layer !== layer) torn++;
	}
	const texts = view.ui.levels[0].texts.n / 24;
	times.sort((a, b) => a - b);
	check("5000 songs scroll with all text present", texts > 60 && torn > 0, `${texts} texts, atlas turned ${torn}x, typical ${times[75].toFixed(1)} ms, slowest ${times.at(-1).toFixed(1)} ms`);

	// The plugin store, with the same storage the Marketplace reads
	for (const k of Object.keys(localStorage)) if (k.startsWith("marketplace:")) localStorage.removeItem(k);
	const st = s.store;
	st.refresh();
	s.go("plugins");
	step(10);
	await wait(300);
	step(20);
	const exts = st.visible("extension");
	check("extensions load, archived and blocked ones are left out", exts.length >= 99 && exts.every((x) => x.user !== "bad" && !x.key.includes("extension-1-5/")) && exts[0].stars >= exts[1].stars, exts.length);
	st.filter.set(exts[3].title);
	step(6);
	await wait(200);
	step(6);
	check("the search narrows the list", st.visible("extension").length > 0 && st.visible("extension").length < exts.length && st.visible("extension").every((x) => x.title.includes(exts[3].title.split(" ")[0])));
	st.filter.set("");
	const one0 = exts[0];
	await st.toggle(one0);
	const saved0 = JSON.parse(localStorage.getItem(one0.key));
	check(
		"installing an extension stores what the Marketplace loader needs",
		saved0.extensionURL.endsWith("/x.js") && saved0.manifest.main === "x.js" && JSON.parse(localStorage.getItem("marketplace:installed-extensions")).includes(one0.key) && s.dialog?.title.includes("installed"),
	);
	step(30);
	press("Escape");
	step(3);
	await st.toggle(one0);
	s.dialog = null;
	check("removing it leaves nothing behind", localStorage.getItem(one0.key) === null && !JSON.parse(localStorage.getItem("marketplace:installed-extensions")).length);
	st.tab = 1;
	step(10);
	await wait(300);
	step(10);
	const theme = st.visible("theme")[0];
	await st.toggle(theme);
	const blue = s.themeColors?.accent;
	st.setScheme(theme.key, "Forest");
	const green = s.themeColors?.accent;
	check("a theme colors Airglass, and its color sets can be switched", blue?.[2] > blue?.[0] && green?.[1] > green?.[2] && localStorage.getItem("marketplace:theme-installed") === theme.key);
	await st.toggle(st.visible("theme")[1]);
	check("only one theme is active", JSON.parse(localStorage.getItem("marketplace:installed-themes")).length === 1 && localStorage.getItem(theme.key) === null);
	await st.toggle(st.visible("theme")[1]);
	check("removing the theme brings the own colors back", s.themeColors === null && localStorage.getItem("marketplace:theme-installed") === null);
	st.tab = 2;
	step(5);
	await wait(100);
	step(5);
	const snip = st.visible("snippet")[0];
	await st.toggle(snip);
	const inPage = document.querySelector("style.marketplaceSnippets")?.textContent.includes(".x0");
	await st.addSnippet("My own", ".mine{color:blue}");
	const both = document.querySelector("style.marketplaceSnippets").textContent.includes(".mine");
	await st.toggle(snip);
	check("snippets work at once, also self-made ones", inPage && both && !document.querySelector("style.marketplaceSnippets").textContent.includes(".x0"));
	st.tab = 4;
	step(20);
	check("the Installed page draws", !gl0());
	// Airglass from the store: listed once, under Interface, and not among the other extensions
	const ownKey = "marketplace:installed:someone/airglass/dist/airglass.js";
	localStorage.setItem(ownKey, JSON.stringify({ title: "Airglass", manifest: { name: "Airglass", main: "dist/airglass.js" }, extensionURL: "x" }));
	localStorage.setItem("marketplace:installed-extensions", JSON.stringify([ownKey]));
	st.refresh();
	step(5);
	check("Airglass knows its own store entry", st.own?.key === ownKey && !st.localExtensions().length && !gl0());
	function gl0() {
		return view.gpu.gl.getError();
	}
	const md = readmeBlocks("# T\n\n<img src=x> Hi **you** [a](b)\n- x\n```\ncode\n```");
	check("description pages become clean text", md.length === 4 && md[1].text === "Hi you a" && md[3].code);
	check("theme color files are read", parseSchemes("; c\n[A]\na = 112233 ; x\n[B C]\nb=445566").A.a === "112233");
	for (const k of Object.keys(localStorage)) if (k.startsWith("marketplace:")) localStorage.removeItem(k);
	st.refresh();
	st.tab = 0;
	s.toasts = [];

	// Every page in every look, watching for graphics errors
	const gl = view.gpu.gl;
	let errors = 0;
	for (const preset of ["performance", "balanced", "ultra", "extreme"]) {
		for (const dark of [true, false]) {
			s.change((v) => {
				Object.assign(v, { preset, dark, visualizer: true, background: dark ? "cover" : "silk" });
				v.dispersion = preset === "performance" ? 0 : 0.8;
			});
			for (const route of ["home", "settings", "artist:ar3", "album:al2"]) {
				s.go(route);
				await wait(5);
				step(3);
				if (gl.getError()) errors++;
			}
		}
	}
	check("no graphics errors in any look", errors === 0, errors || "");
	const cost = {};
	for (const preset of ["balanced", "extreme"]) {
		s.change((v) => Object.assign(v, DEFAULTS, { preset, dispersion: preset === "extreme" ? 0.8 : 0.35, refraction: preset === "extreme" ? 1 : 0.55 }));
		s.go("home");
		step(30);
		const pixel = new Uint8Array(4);
		const t = performance.now();
		for (let i = 0; i < 60; i++) {
			step();
			gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); // waits for the graphics card
		}
		cost[preset] = (performance.now() - t) / 60;
	}
	check("a full frame fits well into 10 ms", cost.balanced < 10 && cost.extreme < 10, Object.entries(cost).map(([k, v]) => `${k} ${v.toFixed(1)} ms`).join(", "));
	s.change((v) => Object.assign(v, DEFAULTS));
	return results.join("\n");
})();
