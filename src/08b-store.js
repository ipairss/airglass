// The plugin store: extensions, themes, snippets and apps for Spicetify, inside Airglass.
// It uses the same public lists and the same storage as the Spicetify Marketplace, whose loader starts everything
// that is installed. So both can be used side by side, and what one installs the other can remove.

const STORE_KINDS = [
	["extension", "Extensions"],
	["theme", "Themes"],
	["snippet", "Snippets"],
	["app", "Apps"],
	["installed", "Installed"],
];
const STORE_SORTS = [
	["stars", "Stars"],
	["newest", "Newest"],
	["updated", "Updated"],
	["name", "A-Z"],
];
const RESOURCES = "https://raw.githubusercontent.com/spicetify/marketplace/main/";
const LISTS = { extension: "marketplace:installed-extensions", theme: "marketplace:installed-themes", snippet: "marketplace:installed-snippets" };
const ACTIVE_THEME = "marketplace:theme-installed";

function readJson(key, fallback) {
	try {
		return JSON.parse(localStorage.getItem(key)) ?? fallback;
	} catch {
		return fallback;
	}
}

/** Reads a color.ini: { scheme name: { color name: hex } }. */
function parseSchemes(text) {
	const out = {};
	let section = null;
	for (const line of text.split(/\r?\n/)) {
		if (/^\s*;/.test(line)) continue;
		const head = line.match(/^\s*\[\s*([^\]]*?)\s*\]\s*$/);
		if (head) section = out[head[1]] = {};
		else {
			const pair = line.match(/^\s*([^=]+?)\s*=\s*([^;]*?)\s*(;.*)?$/);
			if (pair && section && !line.includes("xrdb")) section[pair[1]] = pair[2];
		}
	}
	return out;
}

/** The colors Airglass takes from a theme: four for the background and one accent. */
function schemeColors(scheme) {
	const hex = (name) => {
		const v = scheme?.[name]?.replace("#", "");
		return /^[0-9a-f]{6}$/i.test(v ?? "") ? [0, 2, 4].map((i) => Number.parseInt(v.slice(i, i + 2), 16) / 255) : null;
	};
	const accent = hex("button") ?? hex("button-active") ?? hex("text");
	if (!accent) return null;
	const back = ["main", "sidebar", "card", "player", "main-elevated", "highlight"].map(hex).filter(Boolean).slice(0, 3);
	while (back.length < 3) back.push(accent.map((v) => v * 0.2));
	const colors = [...back, accent.map((v) => v * 0.7)].sort((a, b) => luma(a) - luma(b));
	return { colors: colors.map((c) => atLuma(c, 0.03, 0.5)), accent: atLuma(accent, 0.42, 0.75) };
}

/** Turns a README into simple text blocks: { text, size, face, indent, gap }. */
function readmeBlocks(text) {
	const clean = (t) =>
		plain(
			t
				.replace(/!\[[^\]]*\]\([^)]*\)/g, "")
				.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
				.replace(/(\*\*|__|~~|`)/g, "")
				.replace(/(^|\W)[_*](\S(?:[^_*]*\S)?)[_*](?=\W|$)/g, "$1$2"),
		).replace(/\s+/g, " ");
	const out = [];
	let para = [];
	const flush = () => {
		const t = clean(para.join(" "));
		if (t) out.push({ text: t, size: 14, face: "regular", indent: 0, gap: 12 });
		para = [];
	};
	let code = false;
	for (const line of text.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
		if (/^\s*```/.test(line)) {
			flush();
			code = !code;
			continue;
		}
		if (code) {
			if (line.trim()) out.push({ text: line, size: 13, face: "regular", indent: 18, gap: 2, code: true });
			continue;
		}
		const head = line.match(/^\s*(#{1,6})\s+(.*)$/);
		const item = line.match(/^\s*(?:[-*+]|\d+\.)\s+(.*)$/);
		if (head) {
			flush();
			const t = clean(head[2]);
			if (t) out.push({ text: t, size: [24, 20, 17, 15, 15, 15][head[1].length - 1], face: "semibold", indent: 0, gap: 10, before: 14 });
		} else if (item) {
			flush();
			const t = clean(item[1]);
			if (t) out.push({ text: `\u2022  ${t}`, size: 14, face: "regular", indent: 10, gap: 6 });
		} else if (!line.trim() || /^\s*[-=|:\s]+$/.test(line)) flush();
		else para.push(line);
		if (out.length > 250) break;
	}
	flush();
	return out;
}

/** Loads a public file and keeps it for some hours: GitHub answers only a few list requests per minute. */
async function readStored(url) {
	const keep = await caches.open("airglass-store").catch(() => null);
	const old = await keep?.match(url);
	if (old && Date.now() - Number(old.headers.get("x-saved")) < 6 * 3600 * 1000) return old;
	try {
		const r = await fetch(url, { signal: AbortSignal.timeout(9000) });
		if (r.ok || r.status === 404) {
			const body = await r.text();
			const make = () => new Response(body, { status: r.status, headers: { "x-saved": String(Date.now()) } });
			// The Cache API takes any status except partial ones; missing files are remembered as well.
			await keep?.put(url, make()).catch(() => {});
			return make();
		}
		return old ?? r;
	} catch (e) {
		if (old) return old;
		throw e;
	}
}

class PluginStore {
	constructor(state, read = readStored) {
		this.s = state;
		this.read = read;
		this.tab = 0;
		this.sort = 0;
		this.filter = new TextEdit();
		this.focus = false;
		this.lists = new Map();
		this.byKey = new Map();
		this.readmes = new Map();
		/** Things other extensions put into Spotify's menus and bars: { name, where, run }. */
		this.buttons = [];
		this.refresh();
	}

	// ---- what is installed ----

	refresh() {
		this.installed = new Set(Object.values(LISTS).flatMap((k) => readJson(k, [])));
		const theme = readJson(localStorage.getItem(ACTIVE_THEME) ?? "", null);
		this.theme = theme;
		this.s.themeColors = theme ? schemeColors(theme.schemes?.[theme.activeScheme]) : null;
		this.s.changed();
	}
	installedItems(kind) {
		return readJson(LISTS[kind], [])
			.map((key) => {
				const v = readJson(key, null);
				if (!v) return null;
				const item = { ...v, key, kind, title: v.title ?? v.manifest?.name ?? "Unnamed", subtitle: v.subtitle ?? v.description ?? "" };
				if (!this.byKey.has(key)) this.byKey.set(key, item);
				return item;
			})
			.filter(Boolean);
	}
	/** Airglass itself, when it came from the store. */
	get own() {
		return this.installedItems("extension").find((x) => x.manifest?.main?.endsWith("airglass.js"));
	}
	/** Extensions that were installed with the command line. */
	localExtensions() {
		return (window.Spicetify?.Config?.extensions ?? [])
			.filter((f) => !/^airglass\.js$/i.test(f) && !this.installedItems("extension").some((x) => x.manifest?.main?.endsWith(f)))
			.map((f) => ({ title: f.replace(/\.m?js$/, "").replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()), file: f }));
	}

	list(name, key, add) {
		const all = readJson(name, []).filter((k) => k !== key);
		if (add) all.push(key);
		localStorage.setItem(name, JSON.stringify(all));
	}

	async toggle(item) {
		if (item.kind === "app") return this.openLink(item);
		if (this.busy === item.key) return;
		this.busy = item.key;
		this.s.changed();
		try {
			if (this.installed.has(item.key)) this.remove(item);
			else await this.install(item);
		} catch (e) {
			console.error("[airglass] plugin", e);
			this.s.toast(`${item.title} could not be installed. ${e?.message ?? ""}`.trim());
		}
		this.busy = null;
		this.refresh();
	}
	async install(item) {
		const { key, kind, manifest, title, subtitle, authors, user, repo, branch, imageURL, readmeURL, stars, tags, lastUpdated, created } = item;
		if (kind === "snippet") {
			localStorage.setItem(key, JSON.stringify({ code: item.code, title, description: subtitle, imageURL, ...(item.custom ? { custom: true } : {}) }));
			this.list(LISTS.snippet, key, true);
			this.applySnippets();
			this.s.toast(`${title} is on. Snippets change Spotify's normal look, not Airglass.`);
			return;
		}
		const common = { manifest, type: kind, title, subtitle, authors, user, repo, branch, imageURL, readmeURL, stars, tags, lastUpdated, created };
		if (kind === "extension") {
			localStorage.setItem(key, JSON.stringify({ ...common, extensionURL: item.extensionURL }));
			this.list(LISTS.extension, key, true);
			this.askReload(`${title} is installed`, "It starts after Spotify's page has been reloaded. Your music keeps playing.");
			return;
		}
		let schemes = {};
		if (item.schemesURL) {
			const r = await this.read(item.schemesURL);
			if (!r.ok) throw new Error("Its colors could not be loaded.");
			schemes = parseSchemes(await r.text());
		}
		const old = localStorage.getItem(ACTIVE_THEME);
		if (old) this.dropTheme(old);
		localStorage.setItem(
			key,
			JSON.stringify({ ...common, cssURL: item.cssURL, schemesURL: item.schemesURL, include: item.include, schemes, activeScheme: Object.keys(schemes)[0] ?? null }),
		);
		this.list(LISTS.theme, key, true);
		localStorage.setItem(ACTIVE_THEME, key);
		this.s.change((v) => Object.assign(v, { themeColors: true, background: "silk" }));
		this.s.toast(`${title} is on. Airglass uses its colors.`);
	}
	dropTheme(key) {
		localStorage.removeItem(key);
		this.list(LISTS.theme, key, false);
		localStorage.removeItem(ACTIVE_THEME);
	}
	remove(item) {
		if (item.kind === "theme") {
			this.dropTheme(item.key);
			this.s.toast(`${item.title} is removed.`);
			return;
		}
		localStorage.removeItem(item.key);
		this.list(LISTS[item.kind], item.key, false);
		if (item.kind === "snippet") {
			this.applySnippets();
			this.s.toast(`${item.title} is removed.`);
		} else this.askReload(`${item.title} is removed`, "It stops after Spotify's page has been reloaded. Your music keeps playing.");
	}
	setScheme(key, name) {
		const theme = readJson(key, null);
		if (!theme) return;
		theme.activeScheme = name;
		localStorage.setItem(key, JSON.stringify(theme));
		this.s.change((v) => (v.themeColors = true));
		this.refresh();
	}
	/** Puts all snippets into the page the way the Marketplace does. */
	applySnippets() {
		document.querySelector("style.marketplaceSnippets")?.remove();
		const style = document.createElement("style");
		style.className = "marketplaceSnippets";
		style.textContent = this.installedItems("snippet").map((x) => `/* ${x.title} - ${x.subtitle} */\n${x.code}\n`).join("");
		document.body.append(style);
	}
	addSnippet(title, code) {
		return this.toggle({ key: `marketplace:installed:snippet:${title.replaceAll(" ", "-")}`, kind: "snippet", title, subtitle: "Your own snippet", code, custom: true });
	}
	askReload(title, text) {
		this.s.dialog = { title, text, fresh: true, actions: [["Reload now", () => location.reload(), true], ["Later", () => {}]] };
	}
	openLink(item) {
		if (item.user && item.repo) window.open(`https://github.com/${item.user}/${item.repo}`, "_blank");
	}

	// ---- the public lists ----

	get kind() {
		return STORE_KINDS[this.tab][0];
	}
	/** Loads the next part of a list, unless that is already happening or there is no more. */
	async load(kind) {
		let list = this.lists.get(kind);
		if (!list) this.lists.set(kind, (list = { items: [], page: 0, busy: false, done: false, error: null }));
		if (list.busy || list.done || list.error) return;
		list.busy = true;
		try {
			if (kind === "snippet") await this.loadSnippets(list);
			else await this.loadRepos(kind, list);
		} catch (e) {
			console.warn("[airglass] store", e);
			list.error = e?.message || "No connection.";
		}
		list.busy = false;
		this.s.changed();
	}
	retry(kind) {
		const list = this.lists.get(kind);
		if (list) list.error = null;
		this.load(kind);
	}
	async json(url) {
		const r = await this.read(url);
		if (r.status === 403 || r.status === 429) throw new Error("GitHub allows only a few requests per minute. Try again shortly.");
		if (!r.ok) throw new Error(`The list answered ${r.status}.`);
		return r.json();
	}
	async loadSnippets(list) {
		const all = await this.json(`${RESOURCES}resources/snippets.json`);
		list.items = all
			.filter((x) => x.title && x.code)
			.map((x, i) =>
				this.keep({
					key: `marketplace:installed:snippet:${x.title.replaceAll(" ", "-")}`,
					kind: "snippet",
					title: x.title,
					subtitle: x.description ?? "",
					code: x.code,
					imageURL: x.preview ? (x.preview.startsWith("http") ? x.preview : RESOURCES + x.preview) : null,
					order: i,
				}),
			);
		list.done = true;
	}
	async loadRepos(kind, list) {
		this.blocked ??= await this.json(`${RESOURCES}resources/blacklist.json`).then((b) => new Set((b.repos ?? []).map((u) => u.toLowerCase())));
		const page = list.page + 1;
		const found = await this.json(`https://api.github.com/search/repositories?q=${encodeURIComponent(`topic:spicetify-${kind}s`)}&per_page=100&page=${page}`);
		list.page = page;
		list.done = page * 100 >= Math.min(found.total_count, 1000) || !found.items.length;
		const repos = found.items.filter((r) => !r.archived && !this.blocked.has(r.html_url.toLowerCase()));
		// Every repository describes its plugins in a manifest file. A few are read at a time, the best known first.
		const next = async () => {
			for (let r = repos.shift(); r; r = repos.shift()) {
				const items = await this.manifest(kind, r).catch(() => []);
				if (items.length) {
					list.items.push(...items.filter((x) => !list.items.some((o) => o.key === x.key)));
					list.version = (list.version ?? 0) + 1;
					this.s.changed();
				}
			}
		};
		await Promise.all(Array.from({ length: 8 }, next));
	}
	async manifest(kind, repo) {
		const [user, name] = repo.full_name.split("/");
		const r = await this.read(`https://raw.githubusercontent.com/${user}/${name}/${repo.default_branch}/manifest.json`);
		if (!r.ok) return [];
		const all = await r.json();
		return (Array.isArray(all) ? all : [all])
			.filter((m) => m?.name && m.description && (kind === "extension" ? m.main : kind === "theme" ? m.usercss : !m.main && !m.usercss))
			.map((m) => {
				const branch = m.branch || repo.default_branch;
				const file = (path) => (path ? (path.startsWith("http") ? path : `https://raw.githubusercontent.com/${user}/${name}/${branch}/${path}`) : null);
				const file0 = kind === "extension" ? m.main : kind === "theme" ? m.usercss : m.name;
				return this.keep({
					key: `marketplace:installed:${user}/${name}/${file0}`,
					kind,
					manifest: m,
					title: m.name,
					subtitle: m.description,
					authors: m.authors?.length ? m.authors : [{ name: user, url: `https://github.com/${user}` }],
					user,
					repo: name,
					branch,
					imageURL: file(m.preview),
					readmeURL: file(m.readme),
					extensionURL: kind === "extension" ? file(m.main) : undefined,
					cssURL: kind === "theme" ? file(m.usercss) : undefined,
					schemesURL: kind === "theme" ? file(m.schemes) : undefined,
					include: m.include,
					stars: repo.stargazers_count,
					tags: m.tags ?? [],
					created: repo.created_at,
					lastUpdated: repo.pushed_at,
				});
			});
	}
	keep(item) {
		this.byKey.set(item.key, item);
		return item;
	}

	/** The list as it is shown: filtered and sorted. Worked out again only when something changed. */
	visible(kind) {
		const list = this.lists.get(kind);
		if (!list) return [];
		const q = this.filter.text.trim().toLowerCase();
		const sign = `${list.items.length}|${list.version}|${q}|${this.sort}`;
		if (list.sign === sign) return list.shown;
		const words = q.split(/\s+/).filter(Boolean);
		const text = (x) => `${x.title} ${x.subtitle} ${x.user ?? ""} ${(x.tags ?? []).join(" ")}`.toLowerCase();
		const out = list.items.filter((x) => words.every((w) => text(x).includes(w)));
		const time = (v) => (v ? Date.parse(v) : 0);
		const by = {
			stars: (a, b) => (b.stars ?? 0) - (a.stars ?? 0) || (a.order ?? 0) - (b.order ?? 0),
			newest: (a, b) => time(b.created) - time(a.created),
			updated: (a, b) => time(b.lastUpdated) - time(a.lastUpdated),
			name: (a, b) => a.title.localeCompare(b.title),
		}[STORE_SORTS[this.sort][0]];
		list.sign = sign;
		list.shown = out.sort(by);
		return list.shown;
	}

	async readme(item) {
		if (this.readmes.has(item.key) || !item.readmeURL) return;
		this.readmes.set(item.key, LOADING);
		try {
			const r = await this.read(item.readmeURL);
			if (!r.ok) throw new Error(String(r.status));
			this.readmes.set(item.key, ready(readmeBlocks(await r.text())));
		} catch {
			this.readmes.set(item.key, failed("Its description page could not be loaded."));
		}
		this.s.changed();
	}
}

const storePage = {
	view(ui, s, area, y) {
		const st = s.store;
		const c = ui.theme;
		pages.heading(ui, area, y, "Plugins");
		const tab = pages.segmented(ui, "store-tabs", area.x, y.v, STORE_KINDS.map((k) => k[1]), st.tab);
		if (tab !== st.tab) {
			st.tab = tab;
			st.focus = false;
		}
		y.v += 58;
		if (st.kind === "installed") return this.installed(ui, s, area, y);

		// Search on the left, order on the right, or below it when there is little room
		const field = rect(area.x, y.v, Math.min(area.w, 300), 42);
		ui.fill(field, 21, c.fill);
		ui.icon(icon.SEARCH, rect(field.x + 10, field.y, 26, field.h), 13, c.dim);
		if (ui.input.pressed) st.focus = ui.mouseFree(field);
		ui.textField(rect(field.x + 42, field.y, field.w - 58, field.h), st.filter, `Search ${STORE_KINDS[st.tab][1].toLowerCase()}`, 14, st.focus && !s.palette && !s.prompt && !s.dialog);
		const names = STORE_SORTS.map((k) => k[1]);
		const need = names.reduce((n, l) => n + ui.width(l, 14, "semibold") + 36, 8);
		if (st.kind !== "snippet") {
			const below = area.w < field.w + need + 20;
			if (below) y.v += 52;
			st.sort = pages.segmented(ui, "store-sort", below ? area.x : area.right - need, y.v, names, st.sort);
		} else if (ui.button("store-add", area.right - 148, y.v + 2, "Add snippet", icon.ADD)[0]) {
			s.openPrompt("snippet");
			ui.setSpring("prompt-in", 0);
		}
		y.v += 62;
		if (st.kind === "app") {
			ui.textIn("Apps have to be installed with Spicetify itself. Each one opens its page on GitHub, which explains how.", rect(area.x, y.v, area.w, 0), 13.5, "regular", c.dim, 0, 2);
			y.v += 34;
		}

		const list = st.lists.get(st.kind);
		if (!list) {
			st.load(st.kind);
			return pages.waiting(ui, area, y);
		}
		const items = st.visible(st.kind);
		this.grid(ui, s, area, y, items);
		if (list.error) {
			pages.message(ui, area, y, "The list did not load", list.error);
			if (ui.button("store-retry", area.cx - 50, y.v - 40, "Try again")[0]) st.retry(st.kind);
			y.v += 30;
		} else if (list.busy || !list.done) {
			// The next part comes a couple of screens early. A search looks through the whole list.
			if (y.v < ui.size[1] * 3) st.load(st.kind);
			if (y.v < ui.size[1]) ui.spinner(rect(area.cx - 14, y.v + 30, 28, 28), c.accent);
			y.v += 90;
		} else if (!items.length) pages.message(ui, area, y, "Nothing found", "Try other words.");
	},

	grid(ui, s, area, y, items) {
		const gap = 18;
		const columns = clamp(Math.floor((area.w + gap) / (216 + gap)), 2, 8);
		const w = (area.w - gap * (columns - 1)) / columns;
		const step = w + 104 + gap;
		const rows = Math.ceil(items.length / columns);
		const first = Math.max(Math.floor(-y.v / step), 0);
		const end = Math.min(rows, first + Math.ceil(ui.size[1] / step) + 1);
		for (let i = first * columns; i < Math.min(end * columns, items.length); i++) {
			this.card(ui, s, rect(area.x + (i % columns) * (w + gap), y.v + Math.floor(i / columns) * step, w, w + 104), items[i]);
		}
		y.v += rows * step;
	},

	card(ui, s, r, x) {
		const st = s.store;
		const c = ui.theme;
		const key = `store/${x.key}`;
		const on = st.installed.has(x.key);
		const h = ui.hit(key, r);
		const b = r.inset(1.5 * h.press);
		ui.fill(b, 22, mixColor(c.fill, c.fillHover, h.glow));
		const art = rect(b.x + 12, b.y + 12, b.w - 24, b.w - 24);
		ui.coverArt(x.imageURL, art, 14, 1 + 0.04 * (ui.opts.hoverLift ? h.glow : 0), x.kind === "theme" ? icon.PALETTE : icon.PLUGINS);
		const act = rect(art.right - 50, art.bottom - 50, 40, 40);
		const over = ui.mouseFree(act);
		const seen = on || st.busy === x.key ? 1 : h.glow;
		if (seen > 0.01) {
			ui.faded(seen, () => {
				const p = ui.spring(`${key}~act`, over ? 1 : 0, 24, 0.5);
				const big = act.inset(-2 * p);
				ui.shadow(big.moved(0, 4), 22, 9, [0, 0, 0, 0.4]);
				ui.fill(big, 22, on && !over ? [0.12, 0.11, 0.14, 0.92] : c.accent);
				const glyph = x.kind === "app" ? icon.OPEN : on ? (over ? icon.TRASH : icon.CHECK) : icon.DOWNLOAD;
				if (st.busy === x.key) ui.spinner(big.centered(20, 20), c.onAccent);
				else ui.icon(glyph, big, 15, on && !over ? c.accent : c.onAccent);
			});
		}
		const tx = b.x + 14;
		const tw = b.w - 28;
		ui.textIn(x.title, rect(tx, art.bottom + 10, tw, 0), 14.5, "semibold", c.text);
		const by = [x.authors?.map((a) => a.name).join(", "), x.stars !== undefined ? `\u2605 ${x.stars.toLocaleString("en-US")}` : null].filter(Boolean).join(DOT);
		const ty = art.bottom + 31;
		if (by) ui.textIn(by, rect(tx, ty, tw, 0), 12.3, "regular", c.accent);
		ui.textIn(x.subtitle, rect(tx, ty + (by ? 19 : 0), tw, 0), 12.3, "regular", c.dim, 0, by ? 2 : 3);
		if (h.clicked && over) st.toggle(x);
		else if (h.clicked) s.go(`plugin/${x.key}`);
	},

	/** One plugin: picture, facts, install button, color choices and its description page. */
	detail(ui, s, area, y) {
		const st = s.store;
		const c = ui.theme;
		const key = s.route.slice("plugin/".length);
		const x = st.byKey.get(key);
		if (!x) return pages.message(ui, area, y, "This plugin is gone", "Go back to the list.");
		const on = st.installed.has(key);
		const art = rect(area.x, y.v, 208, 208);
		ui.shadow(art.moved(0, 12), 26, 24, [0, 0, 0, 0.42]);
		ui.coverArt(x.imageURL, art, 26, 1, icon.PLUGINS);
		const tx = art.right + 32;
		const w = area.right - tx;
		ui.text({ extension: "Extension", theme: "Theme", snippet: "Snippet", app: "App" }[x.kind], tx, y.v + 8, 14, "regular", c.dim);
		ui.textIn(x.title, rect(tx, y.v + 28, w, 0), Array.from(x.title).length > 22 ? 30 : 40, "bold", c.text);
		ui.textIn(x.subtitle, rect(tx, y.v + 84, w, 0), 14, "regular", c.dim, 0, 2);
		const date = x.lastUpdated ? `Updated ${new Date(x.lastUpdated).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : null;
		const facts = [x.authors?.map((a) => a.name).join(", "), x.stars !== undefined ? `\u2605 ${x.stars.toLocaleString("en-US")}` : null, date].filter(Boolean);
		ui.textIn(facts.join(DOT), rect(tx, y.v + 128, w, 0), 13, "regular", c.accent);
		let bx = tx;
		if (x.kind !== "app") {
			const label = st.busy === key ? "Working" : on ? "Remove" : "Install";
			const [go, bw] = ui.button("plugin-go", bx, y.v + 162, label, on ? icon.TRASH : icon.DOWNLOAD, !on);
			if (go) st.toggle(x);
			bx += bw + 10;
		}
		if (x.user && ui.button("plugin-link", bx, y.v + 162, "GitHub", icon.OPEN)[0]) st.openLink(x);
		y.v += 236;

		if (x.kind === "extension" && !on) {
			ui.textIn("Extensions are programs by other people that run inside Spotify. Install only what you trust.", rect(area.x, y.v, area.w, 0), 13, "regular", c.faint, 0, 2);
			y.v += 34;
		}
		if (x.kind === "theme" && on) y.v += this.schemes(ui, s, key, area.x, y.v, area.w);
		if (x.kind === "snippet") {
			const box = ui.measure(x.code, 13, "regular", area.w - 40, 40);
			ui.fill(rect(area.x, y.v, area.w, box + 32), 18, c.fill);
			ui.textIn(x.code, rect(area.x + 20, y.v + 16, area.w - 40, 0), 13, "regular", c.dim, 0, 40);
			y.v += box + 50;
			return;
		}
		st.readme(x);
		const doc = st.readmes.get(key);
		if (!doc) return;
		if (doc.state === "loading") return pages.waiting(ui, area, y);
		if (doc.state === "failed") return pages.message(ui, area, y, "No description", doc.error);
		const dw = Math.min(area.w, 820);
		for (const b of doc.value) {
			y.v += b.before ?? 0;
			const h = ui.measure(b.text, b.size, b.face, dw - b.indent, 60);
			if (y.v + h > 0 && y.v < ui.size[1]) {
				if (b.code) ui.fill(rect(area.x, y.v - 2, dw, h + 5), 6, c.fill);
				ui.textIn(b.text, rect(area.x + b.indent, y.v, dw - b.indent, 0), b.size, b.face, b.face === "semibold" ? c.text : c.dim, 0, 60);
			}
			y.v += h + b.gap;
		}
	},

	/** The color sets a theme offers. Returns the height used. */
	schemes(ui, s, key, x, top, w) {
		const st = s.store;
		const names = Object.keys(st.theme?.schemes ?? {});
		if (names.length < 2) return 0;
		let cx = x;
		let cy = top;
		for (const name of names) {
			const cw = ui.width(name, 13, "semibold") + 58;
			if (cx + cw > x + w) {
				cx = x;
				cy += 44;
			}
			const r = rect(cx, cy, cw, 36);
			const h = ui.hit(`scheme/${name}`, r);
			const on = st.theme.activeScheme === name;
			ui.fill(r.inset(h.press), 18, on ? ui.theme.fillHover : mixColor(ui.theme.fill, ui.theme.fillHover, h.glow));
			if (on) ui.stroke(r, 18, 2, ui.theme.accent);
			const dot = schemeColors(st.theme.schemes[name]);
			if (dot) {
				ui.fill(rect(r.x + 11, r.y + 10, 16, 16), 8, opaque(dot.colors[1]));
				ui.fill(rect(r.x + 19, r.y + 10, 16, 16), 8, opaque(dot.accent));
			}
			ui.text(name, r.x + 43, r.y + 9, 13, "semibold", ui.theme.text);
			if (h.clicked) st.setScheme(key, name);
			cx += cw + 8;
		}
		return cy - top + 56;
	},

	/** One line of the Installed page. */
	row(ui, area, y, { glyph, image, title, detail, open, buttons = [], toggle }) {
		const c = ui.theme;
		const r = rect(area.x, y.v, area.w, 74);
		y.v += 82;
		if (r.bottom < 0 || r.y > ui.size[1]) return;
		const h = open ? ui.hit(`row/${title}`, r) : { glow: 0, press: 0, clicked: false };
		ui.fill(r.inset(h.press), 20, mixColor(c.fill, c.fillHover, h.glow * 0.7));
		ui.coverArt(image, rect(r.x + 13, r.y + 13, 48, 48), 13, 1, glyph);
		let right = r.right - 18;
		let used = false;
		if (toggle) {
			if (ui.toggle(`row-switch/${title}`, right - 44, r.y + 24, toggle.on)) toggle.run();
			used = ui.mouseFree(rect(right - 44, r.y, 44, r.h));
			right -= 60;
		}
		for (const [label, run, icn] of [...buttons].reverse()) {
			const w = ui.width(label, 14, "semibold") + 36 + (icn ? 24 : 0);
			right -= w;
			if (ui.button(`row-button/${title}/${label}`, right, r.y + 18, label, icn)[0]) run();
			used ||= ui.mouseFree(rect(right, r.y + 18, w, 38));
			right -= 8;
		}
		ui.textIn(title, rect(r.x + 76, r.y + 15, right - r.x - 92, 0), 15, "semibold", c.text);
		ui.textIn(detail, rect(r.x + 76, r.y + 38, right - r.x - 92, 0), 12.8, "regular", c.dim);
		if (h.clicked && !used) open();
	},

	installed(ui, s, area, y) {
		const st = s.store;
		const c = ui.theme;
		const title = (text) => {
			y.v += 18;
			ui.text(text, area.x, y.v, 19, "semibold", c.text);
			y.v += 36;
		};
		y.v -= 14;
		title("Interface");
		this.row(ui, area, y, {
			glyph: icon.PLUGINS,
			title: "Airglass",
			detail: "This interface. Turn it off to get Spotify's normal one back; your profile menu or Ctrl+Alt+P turns it on again.",
			toggle: { on: true, run: () => s.window.push("disable") },
			buttons: st.own ? [["Remove", () => st.toggle(st.own), icon.TRASH]] : [],
		});
		const part = (kind, name, empty) => {
			title(name);
			const items = st.installedItems(kind).filter((x) => x.key !== st.own?.key);
			for (const x of items) {
				this.row(ui, area, y, {
					glyph: kind === "theme" ? icon.PALETTE : icon.PLUGINS,
					image: x.imageURL,
					title: x.title,
					detail: x.subtitle || "Installed",
					open: () => s.go(`plugin/${x.key}`),
					buttons: [["Remove", () => st.toggle(x), icon.TRASH]],
				});
			}
			return items.length || empty;
		};
		const some = part("extension", "Extensions", 0);
		for (const x of st.localExtensions()) {
			this.row(ui, area, y, { glyph: icon.PLUGINS, title: x.title, detail: `Installed with the Spicetify command line (${x.file}).` });
		}
		if (!some && !st.localExtensions().length) this.empty(ui, area, y, "No extensions installed.");
		if (!part("theme", "Theme", false)) this.empty(ui, area, y, "No theme installed. A theme from the list also colors Airglass.");
		else y.v += this.schemes(ui, s, localStorage.getItem(ACTIVE_THEME), area.x, y.v + 4, area.w);
		if (!part("snippet", "Snippets", false)) this.empty(ui, area, y, "No snippets installed.");

		if (st.buttons.length) {
			title("From your extensions");
			ui.textIn("What your extensions added to Spotify's menus and bars.", rect(area.x, y.v - 6, area.w, 0), 13.5, "regular", c.dim);
			y.v += 24;
			let x = area.x;
			for (const [i, b] of st.buttons.entries()) {
				const w = ui.width(b.name, 14, "semibold") + 36;
				if (x + w > area.right) {
					x = area.x;
					y.v += 46;
				}
				if (ui.button(`ext/${i}`, x, y.v, b.name)[0]) b.run();
				x += w + 8;
			}
			y.v += 58;
		}
	},
	empty(ui, area, y, text) {
		ui.textIn(text, rect(area.x, y.v - 4, area.w, 0), 14, "regular", ui.theme.dim);
		y.v += 30;
	},
};

/** Notices every button and menu entry that extensions create, so Airglass can offer them too. */
function watchExtensions(store) {
	const add = (name, where, run) => {
		if (!name || typeof run !== "function" || /^airglass/i.test(name)) return;
		store.buttons = store.buttons.filter((b) => b.name !== name);
		store.buttons.push({ name: String(name), where, run: () => {
			try {
				run();
			} catch (e) {
				console.warn("[airglass] extension button", name, e);
				store.s.toast(`${name} did not respond.`);
			}
		} });
		store.s.changed();
	};
	const wrap = (owner, where, call) => {
		const Original = owner?.[where === "Menu" ? "Item" : "Button"];
		if (!Original || Original.airglass) return Boolean(Original);
		const Watched = new Proxy(Original, {
			construct(target, args, as) {
				const made = Reflect.construct(target, args, as);
				add(args[0], where, () => call(made, args));
				return made;
			},
			get: (target, key) => (key === "airglass" ? true : Reflect.get(target, key)),
		});
		owner[where === "Menu" ? "Item" : "Button"] = Watched;
		return true;
	};
	const tick = () => {
		const sp = window.Spicetify;
		const done = [
			wrap(sp?.Menu, "Menu", (made, args) => args[2](made)),
			wrap(sp?.Playbar, "Playbar", (made) => made.onClick(made)),
			wrap(sp?.Topbar, "Topbar", (made) => made.onClick(made)),
		];
		if (!done.every(Boolean)) setTimeout(tick, 20);
	};
	tick();
}
