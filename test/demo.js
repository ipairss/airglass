// Offline demo: invented songs and generated covers, no account and no sound. Used for tests only and not part of
// the extension.
const WORDS = "Glass Ember Tide Neon Hollow Paper Violet Static Harbor Mirror Northern Slow Copper Winter Signal Velvet Orbit Quiet Golden Salt Echo Midnight Silver Wild".split(" ");
const NOUNS = "Rooms Garden Letters Avenue Hours Machine River Season Theory Lights Weather Architecture Dreams Parade Language Fires".split(" ");
const ACTS = ["Marlow Finch", "The Low Tides", "Iris Vale", "Kestrel & Co", "Juno Harte", "Paper Satellites", "Odessa Rain", "Blue Meridian", "Tomas Wren", "Night Ferry"];
const DEMO_LISTS = ["Late Drive", "Focus, Mostly", "Sunday Kitchen", "Rain Again", "Long Way Home", "Loud Ones", "Soft Landing", "New Finds"];

const demoTitle = (i) => `${WORDS[(i * 7 + 3) % WORDS.length]} ${NOUNS[(i * 5 + Math.floor(i / 16)) % NOUNS.length]}`;
const demoTrack = (i) => {
	const album = Math.floor(i / 6) % 24;
	return {
		uri: `demo:track:${i}`,
		name: demoTitle(i),
		artists: [{ id: `ar${album % 10}`, name: ACTS[album % 10] }],
		album: { id: `al${album}`, name: demoTitle(album * 11 + 2) },
		art: `demo:${album}`,
		cover: `demo:${album}`,
		duration: 145000 + ((i * 37321) % 150000),
		explicit: i % 9 === 4,
	};
};
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const demoCards = (kind, n) =>
	range(n, (i) => {
		const card = { kind, uri: `demo:${kind}:${i}`, editable: false };
		if (kind === "album") return { ...card, id: `al${i}`, title: demoTitle(i * 11 + 2), subtitle: `${2010 + (i % 16)} \u2022 ${ACTS[i % 10]}`, art: `demo:${i % 24}` };
		if (kind === "artist") return { ...card, id: `ar${i}`, title: ACTS[i % 10], subtitle: "Artist", art: `demo:${i + 9}` };
		return { ...card, id: `pl${i}`, title: DEMO_LISTS[i % 8], subtitle: "By Demo", art: `demo:${(i * 5 + 1) % 24}`, editable: true };
	});

function demoPage(key) {
	const n = Number(key.match(/\d+$/)?.[0] ?? 0);
	if (key === "liked") return { card: { kind: "playlist", id: "liked", uri: "", title: "Liked Songs", subtitle: "Your library" }, tracks: range(5000, demoTrack), shelves: [] };
	const [kind] = key.split(":");
	const card = demoCards(kind, n + 1).pop();
	if (kind === "album") return { card, tracks: range(10, (i) => demoTrack(n * 6 + i)), shelves: [] };
	if (kind === "artist") return { card, tracks: range(10, (i) => demoTrack(n * 6 + i * 60)), shelves: [{ title: "Albums", cards: demoCards("album", 8) }] };
	return { card, tracks: range(1200, (i) => demoTrack(i * 3 + n * 17)), shelves: [] };
}

/** A generated cover: overlapping soft discs in a palette picked from the seed. */
function demoCover(url, size = 320) {
	const seed = Number(url.slice(5)) || 0;
	const hue = (k) => (seed * 47 + 200 + k * 19) % 360;
	const c = document.createElement("canvas");
	c.width = c.height = size;
	const x = c.getContext("2d");
	x.fillStyle = `hsl(${hue(0)} 60% 19%)`;
	x.fillRect(0, 0, size, size);
	for (let k = 0; k < 5; k++) {
		const r = (m) => ((seed * 131 + k * 97 + m * 53) % 100) / 100;
		x.globalAlpha = 0.75;
		x.fillStyle = `hsl(${hue(k + 1)} ${45 + 45 * r(4)}% ${35 + 35 * r(5)}%)`;
		x.beginPath();
		x.arc(r(1) * size, r(2) * size, (0.2 + 0.42 * r(3)) * size, 0, 7);
		x.fill();
	}
	return c;
}

class DemoBackend {
	constructor() {
		this.log = [];
		this.saved = new Set(range(40, (i) => `demo:track:${i * 2}`));
		this.queue = [];
		this.index = 0;
	}
	start() {
		const s = this.state;
		Object.assign(s, { started: true, demo: true, me: { name: "Demo" } });
		s.preferences = { quality: true, normalize: true, gapless: false };
		s.loadRoute();
		s.send("library");
	}
	push(change) {
		this.state.onPlayback({ ...this.state.playback, at: Date.now(), position: this.state.nowMs, ...change });
		this.state.queue = this.queue.slice(this.index + 1, this.index + 100).map((track) => ({ track, manual: false }));
	}
	load(i) {
		this.index = clamp(i, 0, this.queue.length - 1);
		this.push({ track: this.queue[this.index], playing: true, position: 0 });
	}
	home() {
		this.state.onHome(ready({
			recent: range(12, (i) => demoTrack(i * 7)),
			top: range(12, (i) => demoTrack(i * 13 + 4)),
			shelves: [
				{ title: "Your playlists", cards: demoCards("playlist", 8) },
				{ title: "Artists you play most", cards: demoCards("artist", 10) },
				{ title: "Saved albums", cards: demoCards("album", 14) },
			],
		}));
	}
	library() {
		this.state.onLibrary({ playlists: demoCards("playlist", 8), albums: demoCards("album", 24), artists: demoCards("artist", 10) });
	}
	page(key) {
		const p = demoPage(key);
		this.state.onPage(key, ready({ ...p, total: p.tracks.length, next: null }));
	}
	find(query) {
		const q = query.toLowerCase();
		const tracks = range(900, demoTrack).filter((t) => t.name.toLowerCase().includes(q)).slice(0, 10);
		this.state.onSearch(query, ready({ query, tracks, shelves: [{ title: "Artists", cards: demoCards("artist", 10) }, { title: "Albums", cards: demoCards("album", 10) }] }));
	}
	loadLyrics(t) {
		// Every third line belongs to a second singer, some words are held, and there is a break after line 6.
		const lines = range(40, (i) => {
			const start = 4000 + i * 4200 + (i > 6 ? 7000 : 0);
			const text = `${demoTitle(i * 3)} in the ${demoTitle(i + 9).toLowerCase()}`;
			const parts = text.split(" ");
			const long = i % 2 ? parts.length - 1 : 0;
			const unit = 3600 / (parts.length + 2);
			let at = start;
			const words = parts.map((w, k) => {
				const from = at;
				at += k === long ? unit * 3 : unit;
				return { text: w, start: from, end: at, joined: false };
			});
			return { start, end: start + 3600, text, words, right: i % 3 === 2 };
		});
		this.state.onLyrics(t.uri, ready({ lines: finishLyrics(lines), instrumental: false, source: "the demo" }));
	}
	loadBeats() {
		this.state.beats = range(900, (i) => ({ start: i * 0.33, loud: -8 - (i % 4) * 5, pitches: range(12, (k) => ((i * 7 + k * 5) % 12) / 12) }));
	}
	play({ tracks, index }) {
		this.log.push(["play", index]);
		this.queue = tracks;
		this.load(index);
	}
	playCard(c) {
		this.play({ tracks: demoPage(`${c.kind}:${c.id}`).tracks, index: 0 });
	}
	toggle() {
		this.log.push(["toggle"]);
		this.push({ playing: !this.state.playback.playing });
	}
	next() {
		this.load(this.index + 1);
	}
	previous() {
		this.load(this.index - 1);
	}
	seek(ms) {
		this.log.push(["seek", ms]);
	}
	volume(v) {
		this.log.push(["volume", v]);
	}
	shuffle() {}
	repeat() {}
	setPreference() {}
	enqueue(t) {
		this.queue.splice(this.index + 1, 0, t);
		this.state.toast(`Added to queue: ${t.name}`);
		this.push({});
	}
	queueJump(i) {
		this.load(this.index + 1 + i);
	}
	queueRemove(i) {
		this.queue.splice(this.index + 1 + i, 1);
		this.push({});
	}
	checkSaved(uris) {
		this.state.onSaved(uris.map((u) => [u, this.saved.has(u)]));
	}
	setSaved() {}
	copyLink() {
		this.state.toast("Link copied");
	}
	listDevices() {
		this.state.devices = [{ id: "1", name: "Kitchen", kind: "Speaker" }];
	}
	useDevice() {}
	window(action) {
		this.log.push(["window", action]);
	}
	createPlaylist() {
		this.state.toast("Playlists cannot be changed in the demo.");
	}
	renamePlaylist() {
		this.createPlaylist();
	}
	addTo() {
		this.createPlaylist();
	}
	removeFrom() {
		this.createPlaylist();
	}
}

const demo = new DemoBackend();
// The real store pages on GitHub, or invented ones without ?live in the address.
const fakeStore = async (url) => {
	const reply = (v) => ({ ok: true, status: 200, json: async () => v, text: async () => String(v) });
	if (url.endsWith("blacklist.json")) return reply({ repos: ["https://github.com/bad/blocked"] });
	if (url.endsWith("snippets.json")) return reply(range(30, (i) => ({ title: `Snippet ${i + 1}`, description: "Changes a small thing", code: `.x${i} { color: red; }`, preview: `demo-${i}.png` })));
	if (url.includes("/search/repositories")) {
		const kind = url.match(/spicetify-(\w+)s&/)[1];
		const page = Number(url.match(/page=(\d+)$/)[1]);
		const items = range(page === 1 ? 100 : 20, (i) => ({ full_name: `${kind}er${i % 7}/${kind}-${page}-${i}`, html_url: `https://github.com/x/${kind}-${i}`, default_branch: "main", stargazers_count: 5000 - i * 40 - page, archived: i === 5, created_at: `2024-01-${10 + (i % 18)}`, pushed_at: "2026-05-01" }));
		items.push({ full_name: "bad/blocked", html_url: "https://github.com/bad/blocked", default_branch: "main", stargazers_count: 9999, archived: false });
		return reply({ total_count: 122, items });
	}
	const m = url.match(/com\/([^/]+)\/((\w+)-(\d+)-(\d+))\/main\/(.*)$/);
	if (m?.[6] === "manifest.json") {
		const n = Number(m[5]);
		const base = { name: demoTitle(n + Number(m[4]) * 50), description: "Does something useful for your Spotify.", preview: `p${n}.png`, readme: "README.md" };
		return reply(m[3] === "extension" ? { ...base, main: "x.js" } : m[3] === "theme" ? { ...base, usercss: "user.css", schemes: "color.ini" } : base);
	}
	if (m?.[6] === "color.ini") return reply("[Ocean]\nmain = 0b1f33\nsidebar = 081522\ncard = 14324f\nbutton = 3fb6ff\n; note\n[Forest]\nmain = 10240f\nsidebar=0a180a\ncard=1d3b1b\nbutton=7bdc5a");
	if (m?.[6] === "README.md") return reply("# Hello\n\nSome **bold** text with a [link](https://example.com).\n\n- one\n- two\n\n```\ncode here\n```");
	return { ok: false, status: 404 };
};
const live = location.search.includes("live");
const app = new App(demo, new ArtLoader(async (url) => (url.startsWith("demo:") || !live ? demoCover(url.startsWith("demo:") ? url : `demo:${Number(url.match(/(\d+)\.png$/)?.[1] ?? 3) + 7}`) : createImageBitmap(await (await fetch(url)).blob()))));
if (!live) app.state.store.read = fakeStore;
window.airglass = { app, demo, View, Gpu, Ui, TextEdit, palette, effective, rect, DEFAULTS, demoTrack, readmeBlocks, parseSchemes, schemeColors, BRAND };
demo.start();
