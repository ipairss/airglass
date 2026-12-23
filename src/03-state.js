// Everything the interface knows, and how answers from Spotify change it.
// Routes are plain strings: "home", "search", ... or "playlist:ID", "album:ID", "artist:ID".

const PRESETS = [
	["performance", "Performance", { refraction: 0.35, thickness: 0.35, dispersion: 0, blur: 0.45, glint: 0.5 }],
	["balanced", "Balanced", { refraction: 0.55, thickness: 0.5, dispersion: 0.35, blur: 0.32, glint: 0.6 }],
	["ultra", "Ultra", { refraction: 0.7, thickness: 0.6, dispersion: 0.5, blur: 0.26, glint: 0.7 }],
	["extreme", "Liquid Glass Extreme", { refraction: 1, thickness: 0.85, dispersion: 0.8, blur: 0.14, glint: 0.9 }],
];
/** Spectral samples at glass edges, and frost samples. */
const QUALITY = { performance: [1, 1], balanced: [3, 1], ultra: [5, 5], extreme: [9, 5] };

function applyPreset(o, name) {
	o.preset = name;
	Object.assign(o, PRESETS.find((p) => p[0] === name)[2]);
	o.animatedBackground = name === "ultra" || name === "extreme";
}

const DEFAULTS = {
	preset: "balanced",
	dark: true,
	accent: [1.0, 0.25, 0.32],
	accentFromArt: false,
	tint: 0.22,
	ambientFromArt: true,
	ambient: 0.85,
	/** What is behind everything: "silk" (colored cloth), "cover" or "video". */
	background: "cover",
	backgroundBlur: 0.6,
	/** Use the colors of the installed Spicetify theme. */
	themeColors: true,
	animatedBackground: false,
	visualizer: false,
	hoverLift: true,
	elastic: true,
	pageMotion: true,
	reducedMotion: false,
	motionSpeed: 1,
	compactSidebar: false,
	sidebarRight: false,
	lyrics: true,
	lyricEffects: true,
	showPerformance: false,
	gaming: false,
};
applyPreset(DEFAULTS, "balanced");

const STORE = "airglass:settings";

function loadSettings() {
	const out = { ...DEFAULTS };
	try {
		const saved = JSON.parse(localStorage.getItem(STORE) ?? "{}");
		// Only known settings of the right type are taken over.
		for (const [k, v] of Object.entries(saved)) {
			if (k === "accent" ? Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) : typeof v === typeof out[k]) out[k] = v;
		}
		if (!QUALITY[out.preset]) out.preset = "balanced";
		if (!["silk", "cover", "video"].includes(out.background)) out.background = DEFAULTS.background;
	} catch (e) {
		console.warn("[airglass] saved settings were not readable", e);
	}
	return out;
}

/** What is actually drawn: Gaming Mode overrides the costly effects without changing the saved choices. */
function effective(o) {
	if (!o.gaming) return o;
	const s = { ...o };
	applyPreset(s, "performance");
	return Object.assign(s, { reducedMotion: true, visualizer: false, elastic: false, hoverLift: false, pageMotion: false });
}

const IDLE = { state: "idle" };
const LOADING = { state: "loading" };
const ready = (value) => ({ state: "ready", value });
const failed = (error) => ({ state: "failed", error });

/** Text without its HTML tags. */
function plain(html) {
	return html ? (new DOMParser().parseFromString(html, "text/html").body.textContent ?? "").trim() : "";
}

const artistLine = (t) => t.artists.map((a) => a.name).join(", ");

function clock(ms) {
	const s = Math.floor(ms / 1000);
	const two = (v) => String(v).padStart(2, "0");
	return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

class State {
	constructor() {
		this.settings = loadSettings();
		this.demo = false;
		this.started = false;
		this.me = { name: "" };
		this.route = "home";
		this.back = [];
		this.forward = [];
		this.home = IDLE;
		this.playlists = [];
		this.albums = [];
		this.artists = [];
		this.libraryLoaded = false;
		this.libraryTab = 0;
		this.pages = new Map();
		this.recentPages = [];
		this.loadingMore = false;
		this.search = new TextEdit();
		this.searchFocus = false;
		this.searchDue = null;
		this.results = IDLE;
		this.playback = { track: null, playing: false, loading: false, position: 0, at: 0, shuffle: false, repeat: 0, remote: null };
		this.volume = 0.6;
		this.queue = [];
		this.saved = new Map();
		this.devices = null;
		this.lyrics = IDLE;
		this.lyricsFor = "";
		this.nowOpen = false;
		this.nowLyrics = true;
		this.panel = null;
		/** What the panel showed last, so it keeps its content while closing. */
		this.lastPanel = "queue";
		this.menu = null;
		this.prompt = null;
		this.palette = null;
		this.toasts = [];
		this.fullscreen = false;
		this.maximized = false;
		/** Windows draws its own buttons in the corner; otherwise the interface draws them. */
		this.nativeButtons = false;
		/** Spotify settings that can be switched from here: name -> on, off or undefined when not available. */
		this.preferences = {};
		this.window = [];
		/** A question on glass: { title, text, actions: [[label, run, strong]] }. */
		this.dialog = null;
		this.heroPalette = null;
		this.muteFrom = 0.5;
		this.seeking = null;
		this.lyricShift = 0;
		this.lyricTouch = 0;
		this.sample = null;
		this.beats = null;
		this.perf = "";
		/** Set by the app. */
		this.backend = null;
		this.changed = () => {};
		this.entered = () => {};
		this.store = new PluginStore(this);
	}

	send(command, data) {
		const run = this.backend?.[command];
		if (!run) return console.warn("[airglass] unknown command", command);
		Promise.resolve()
			.then(() => run.call(this.backend, data))
			.catch((e) => {
				console.error("[airglass]", command, e);
				this.toast(`That did not work. ${e?.message ?? ""}`.trim());
			});
	}

	// ---- playback clock ----

	get duration() {
		return this.playback.track?.duration ?? 0;
	}
	get nowMs() {
		const p = this.playback;
		const moved = p.playing && !p.loading ? Date.now() - p.at : 0;
		return clamp(p.position + moved, 0, this.duration);
	}

	// ---- navigation ----

	go(to) {
		this.nowOpen = false;
		this.menu = null;
		if (this.route === to) {
			this.entered(true);
			return;
		}
		this.back.push(this.route);
		if (this.back.length > 50) this.back.shift();
		this.route = to;
		this.forward = [];
		this.enter();
	}
	goBack() {
		if (this.nowOpen) this.nowOpen = false;
		else if (this.back.length) {
			this.forward.push(this.route);
			this.route = this.back.pop();
			this.enter();
		}
	}
	goForward() {
		if (!this.forward.length) return;
		this.back.push(this.route);
		this.route = this.forward.pop();
		this.enter();
	}
	enter() {
		this.searchFocus = this.route === "search";
		this.entered(false);
		this.loadRoute();
	}
	loadRoute() {
		if (this.route === "home" || this.route === "recent") {
			if (this.home.state !== "ready") this.home = LOADING;
			this.send("home");
		} else if (this.route === "library" || this.route === "playlists") this.send("library");
		else if (this.route === "plugins") this.store.refresh();
		else if (this.pageKey) this.open(this.pageKey);
	}
	/** Key of the song list that is open: "liked" or "playlist:ID", ... */
	get pageKey() {
		return this.route === "liked" || (this.route.includes(":") && !this.route.startsWith("plugin/")) ? this.route : null;
	}
	open(key) {
		this.recentPages = this.recentPages.filter((k) => k !== key);
		this.recentPages.push(key);
		// Keep a few pages for instant back navigation; let the rest go to save memory.
		if (this.recentPages.length > 6) this.pages.delete(this.recentPages.shift());
		if (this.pages.get(key)?.state !== "ready") this.pages.set(key, LOADING);
		this.loadingMore = false;
		this.send("page", key);
	}

	toast(text) {
		const now = performance.now() / 1000;
		this.toasts = this.toasts.filter((t) => t.text !== text);
		this.toasts.push({ text, until: now + 4.5 });
		if (this.toasts.length > 3) this.toasts.shift();
		this.changed();
	}

	// ---- actions ----

	isSaved(uri) {
		return this.saved.get(uri) ?? false;
	}
	toggleSaved(uri) {
		const on = !this.isSaved(uri);
		this.saved.set(uri, on);
		this.send("setSaved", { uri, on });
	}
	/** Asks once per song whether it is liked. */
	checkSaved(tracks) {
		if (this.saved.size > 5000) this.saved.clear();
		const unknown = tracks.slice(0, 200).map((t) => t.uri).filter((u) => !this.saved.has(u));
		if (unknown.length) this.send("checkSaved", unknown);
	}
	change(edit) {
		const before = JSON.stringify(this.settings);
		edit(this.settings);
		const after = JSON.stringify(this.settings);
		if (before === after) return;
		try {
			localStorage.setItem(STORE, after);
		} catch (e) {
			console.warn("[airglass] settings were not saved", e);
		}
	}
	toggleGaming() {
		this.change((s) => (s.gaming = !s.gaming));
		this.toast(this.settings.gaming ? "Gaming Mode is on" : "Gaming Mode is off");
	}
	setVolume(v) {
		this.volume = clamp(v, 0, 1);
		this.send("volume", this.volume);
	}
	toggleMute() {
		if (this.volume > 0) this.muteFrom = this.volume;
		this.setVolume(this.volume > 0 ? 0 : this.muteFrom);
	}
	toggleShuffle() {
		this.playback.shuffle = !this.playback.shuffle;
		this.send("shuffle", this.playback.shuffle);
	}
	cycleRepeat() {
		this.playback.repeat = (this.playback.repeat + 1) % 3;
		this.send("repeat", this.playback.repeat);
	}
	seek(ms) {
		// Show the new spot at once instead of jumping back until the player answers.
		this.playback.position = ms;
		this.playback.at = Date.now();
		this.send("seek", Math.round(ms));
	}
	showPanel(p) {
		this.panel = this.panel === p ? null : p;
		if (this.panel === "devices") this.send("listDevices");
	}
	/** Fetches lyrics for the current song, only while they are actually visible. */
	wantLyrics() {
		const t = this.playback.track;
		if (!t || !this.settings.lyrics || this.lyricsFor === t.uri) return;
		this.lyricsFor = t.uri;
		this.lyrics = LOADING;
		this.send("loadLyrics", t);
	}
	openPrompt(kind, id, text = "") {
		this.prompt = { kind, id, edit: new TextEdit(text), fresh: true };
	}

	// ---- answers from Spotify ----

	onHome(result) {
		this.home = result;
		if (result.state === "ready") this.checkSaved(result.value.recent);
		this.changed();
	}
	onLibrary({ playlists, albums, artists }) {
		Object.assign(this, { playlists, albums, artists, libraryLoaded: true });
		this.changed();
	}
	onPage(key, result) {
		// Pages the user already left are dropped instead of piling up in memory.
		if (!this.recentPages.includes(key)) return;
		this.loadingMore = false;
		this.pages.set(key, result);
		if (result.state === "ready") this.markTracks(key, result.value.tracks);
		this.changed();
	}
	onMore(key, tracks, next) {
		this.loadingMore = false;
		const page = this.pages.get(key);
		if (page?.state !== "ready") return;
		page.value.tracks.push(...tracks);
		page.value.next = next;
		this.markTracks(key, tracks);
		this.changed();
	}
	markTracks(key, tracks) {
		if (key === "liked") for (const t of tracks) this.saved.set(t.uri, true);
		else for (let i = 0; i < tracks.length; i += 200) this.checkSaved(tracks.slice(i));
	}
	onSearch(query, result) {
		if (query !== this.search.text.trim()) return;
		if (result.state === "ready") this.checkSaved(result.value.tracks);
		this.results = result;
		this.changed();
	}
	onPlayback(p) {
		const fresh = p.track?.uri !== this.playback.track?.uri;
		this.playback = p;
		if (fresh && p.track) this.checkSaved([p.track]);
		if (fresh) this.beats = null;
		this.changed();
	}
	onSaved(pairs) {
		for (const [uri, on] of pairs) this.saved.set(uri, on);
		this.changed();
	}
	onLyrics(uri, result) {
		if (uri !== this.lyricsFor) return;
		this.lyrics = result;
		this.changed();
	}
}
