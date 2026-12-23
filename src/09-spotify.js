// Connects the interface to the running Spotify app through Spicetify. Spotify plays the music and keeps the
// library; this file only asks it for things and turns the answers into the simple objects the pages draw.

const ORIGIN = { featureIdentifier: "airglass" };
const PAGE = 100;
/** Name of the play list Spotify is given when songs come from a place it has no page for, such as a search. */
const OWN_LIST = "spotify:internal:airglass";
// Requests that Spotify only knows after its own search or profile page was opened, and the files that hold them.
const LATE_REQUESTS = { searchDesktop: "xpui-routes-search.js", userTopContent: "xpui-routes-profile.js" };

const PLUGIN_CACHE = "SpicyLyrics_LyricsStore_g1";

const idOf = (uri) => uri?.split(":").pop() ?? "";
const kindOf = (uri) => uri?.split(":")[1] ?? "";
const listOf = (v) => (Array.isArray(v) ? v : (v?.items ?? []));

/** Album covers exist in three fixed sizes that differ only in the middle of the address. */
const SIZED = /^(https:\/\/i\.scdn\.co\/image\/ab67616d0000)(?:1e02|b273|4851)/;

function webAddress(url) {
	if (url?.startsWith("spotify:image:")) return `https://i.scdn.co/image/${idOf(url)}`;
	if (url?.startsWith("spotify:mosaic:")) return `https://mosaic.scdn.co/300/${url.split(":").slice(2).join("")}`;
	return url?.startsWith("https://") ? url : null;
}

/** Picks the smallest picture that is still at least `want` wide. */
function picture(sources, want) {
	const widths = { small: 64, standard: 300, large: 640, xlarge: 1000 };
	const all = listOf(sources)
		.map((s) => ({ url: webAddress(s.url), w: s.width || widths[s.label] || 300 }))
		.filter((s) => s.url)
		.sort((a, b) => a.w - b.w);
	const url = (all.find((s) => s.w >= want) ?? all.at(-1))?.url ?? null;
	return url?.replace(SIZED, want > 300 ? "$1b273" : "$11e02") ?? null;
}

/** Songs arrive in two shapes, from the player and from the web service. */
function toTrack(x) {
	if (!x?.uri) return null;
	const album = x.album ?? x.albumOfTrack ?? x.show ?? null;
	const images = album?.images ?? album?.coverArt?.sources ?? x.images ?? [];
	const artists = listOf(x.artists).map((a) => ({ id: idOf(a.uri), name: a.name ?? a.profile?.name ?? "" }));
	if (!artists.length && album?.name) artists.push({ id: "", name: album.name });
	const isAlbum = kindOf(album?.uri) === "album";
	return {
		uri: x.uri,
		uid: x.uid ?? "",
		name: x.name ?? "",
		artists,
		album: { id: isAlbum ? idOf(album.uri) : "", name: album?.name ?? "" },
		art: picture(images, 256),
		cover: picture(images, 600),
		duration: x.duration?.milliseconds ?? x.duration?.totalMilliseconds ?? 0,
		explicit: x.isExplicit ?? x.contentRating?.label === "EXPLICIT",
	};
}
const toTracks = (list) => list.map(toTrack).filter(Boolean);

function toCard(x) {
	const kind = kindOf(x?.uri);
	if (!KIND_ICON[kind]) return null;
	const card = { kind, id: idOf(x.uri), uri: x.uri, title: x.name ?? x.profile?.name ?? "", subtitle: "", art: null, editable: false };
	if (kind === "album") {
		const by = listOf(x.artists).map((a) => a.name ?? a.profile?.name).join(", ");
		card.subtitle = [x.date?.year, by].filter(Boolean).join(" \u2022 ") || "Album";
		card.art = picture(x.images ?? x.coverArt?.sources, 256);
	} else if (kind === "artist") {
		card.subtitle = "Artist";
		card.art = picture(x.images ?? x.visuals?.avatarImage?.sources, 256);
	} else {
		const owner = x.owner?.displayName ?? x.owner?.name ?? x.ownerV2?.data?.name;
		card.subtitle = plain(x.description) || (owner ? `By ${owner}` : "Playlist");
		card.art = picture(Array.isArray(x.images) ? x.images : x.images?.items?.[0]?.sources, 256);
		card.editable = x.canAdd ?? x.isOwnedBySelf ?? false;
	}
	return card;
}
const toCards = (list) => list.map(toCard).filter(Boolean);
const shelf = (title, cards) => ({ title, cards });

/** Id of the short looping video that belongs to a song, if it has one. */
function loopVideo(item) {
	const m = item?.metadata;
	return m?.["canvas.type"]?.startsWith("VIDEO") ? (m["canvas.fileId"] ?? null) : null;
}

class SpotifyBackend {
	get api() {
		return Spicetify.Platform;
	}

	/** Spotify's functions appear one after another while it starts. */
	static async ready() {
		const has = () => {
			const p = window.Spicetify?.Platform;
			return p?.PlayerAPI?.getState && p.PlaylistAPI && p.LibraryAPI && p.RootlistAPI && p.PlaybackAPI && p.UserAPI && p.History;
		};
		while (!has()) await new Promise((r) => setTimeout(r, 100));
	}

	async start() {
		const s = this.state;
		const p = this.api;
		p.PlayerAPI.getEvents().addListener("update", () => this.readPlayer());
		p.PlayerAPI.getEvents().addListener("queue_update", () => this.readQueue());
		p.PlaybackAPI.getEvents().addListener("volume", () => this.readVolume());
		p.ConnectAPI?.getEvents?.().addListener("update", () => {
			this.readPlayer();
			if (s.devices) this.listDevices();
		});
		this.readPlayer();
		this.readQueue();
		await this.readVolume();
		s.started = true;
		s.loadRoute();
		s.send("library");
		s.changed();
		p.UserAPI.getUser().then((u) => {
			s.me = { name: u?.displayName || u?.username || "" };
			s.changed();
		}, console.warn);
		this.readPreferences();
		this.followHistory();
	}

	interfaceShown(on) {
		this.api?.ControlMessageAPI?.setTitlebarHeight?.(on ? captionHeight(this.state) : 64)?.catch?.(console.warn);
	}
	/** Extensions open their pages in Spotify's hidden interface. Airglass shows its own page for each instead. */
	followHistory() {
		const s = this.state;
		this.api.History.listen((change, kind) => {
			const path = (change.location ?? change).pathname ?? "";
			if (!this.app.on || (change.action ?? kind) !== "PUSH") return;
			const [, page, id] = path.split("/");
			if (["album", "artist", "playlist"].includes(page) && id) s.go(`${page}:${id}`);
			else if (page === "collection") s.go(id === "tracks" ? "liked" : "library");
			else if (page === "search") {
				s.go("search");
				if (id) {
					s.search.set(decodeURIComponent(id));
					s.results = LOADING;
					s.searchDue = performance.now() / 1000;
				}
			} else if (/lyrics/i.test(page)) s.nowOpen = s.nowLyrics = s.playback.track !== null;
			else if (page === "marketplace") s.go("plugins");
			else if (page === "preferences") s.go("settings");
			else if (page) s.toast("That page belongs to Spotify's normal interface. Turn Airglass off to see it.");
			s.changed();
		});
	}
	async copyLink(track) {
		await navigator.clipboard.writeText(`https://open.spotify.com/track/${idOf(track.uri)}`);
		this.state.toast("Link copied");
	}

	// ---- player ----

	/** Spotify's devices; nothing until it has connected. */
	get connect() {
		return this.api.ConnectAPI?.getState?.() ?? null;
	}
	readPlayer() {
		const p = this.api.PlayerAPI.getState();
		const active = this.connect?.activeDevice;
		this.state.onPlayback({
			track: toTrack(p?.item),
			video: loopVideo(p?.item),
			playing: p ? !p.isPaused : false,
			loading: Boolean(p?.isBuffering && !p.isPaused), // a paused player calls itself buffering too
			position: p?.positionAsOfTimestamp ?? 0,
			at: p?.timestamp ?? Date.now(),
			shuffle: p?.shuffle ?? false,
			repeat: p?.repeat ?? 0,
			remote: active && !active.isLocal ? { id: active.id } : null,
		});
	}
	readQueue() {
		const q = this.api.PlayerAPI.getQueue();
		const songs = (list, manual) => (list ?? []).filter((x) => /^spotify:(track|episode|local):/.test(x.uri)).map((x) => ({ track: toTrack(x), manual }));
		this.state.queue = [...songs(q?.queued, true), ...songs(q?.nextUp, false)].slice(0, 100);
		this.state.changed();
	}
	async readVolume() {
		this.state.volume = clamp(Number(await this.api.PlaybackAPI.getVolume()) || 0, 0, 1);
		this.state.changed();
	}

	toggle() {
		return this.state.playback.playing ? this.api.PlayerAPI.pause() : this.api.PlayerAPI.resume();
	}
	next() {
		return this.api.PlayerAPI.skipToNext();
	}
	previous() {
		return this.api.PlayerAPI.skipToPrevious();
	}
	seek(ms) {
		return this.api.PlayerAPI.seekTo(ms);
	}
	volume(v) {
		return this.api.PlaybackAPI.setVolume(v);
	}
	shuffle(on) {
		return this.api.PlayerAPI.setShuffle(on);
	}
	repeat(mode) {
		return this.api.PlayerAPI.setRepeat(mode);
	}

	play({ tracks, index, context }) {
		const track = tracks[index];
		// An artist's own play order is not the list on screen, so that list is handed over instead.
		if (context && kindOf(context) !== "artist") {
			return this.api.PlayerAPI.play({ uri: context }, ORIGIN, { skipTo: track.uid ? { uri: track.uri, uid: track.uid } : { uri: track.uri } });
		}
		const first = Math.max(index - 30, 0);
		const items = tracks.slice(first, first + 200).map((t) => ({ uri: t.uri }));
		return this.api.PlayerAPI.play({ uri: OWN_LIST, pages: [{ items }] }, ORIGIN, { skipTo: { index: index - first } });
	}
	playCard(card) {
		return this.api.PlayerAPI.play({ uri: card.uri }, ORIGIN, {});
	}
	async enqueue(track) {
		await this.api.PlayerAPI.addToQueue([{ uri: track.uri }]);
		this.state.toast(`Added to queue: ${track.name}`);
	}
	queueJump(i) {
		const { track } = this.state.queue[i];
		return this.api.PlayerAPI.skipTo({ uri: track.uri, uid: track.uid });
	}
	queueRemove(i) {
		const { track } = this.state.queue[i];
		return this.api.PlayerAPI.removeFromQueue([{ uri: track.uri, uid: track.uid }]);
	}

	listDevices() {
		const kind = (d) => (d.type ? d.type.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase()) : "Device");
		const all = this.connect?.devices ?? [];
		this.state.devices = all.filter((d) => !d.isLocal).map((d) => ({ id: d.id, name: d.name, kind: kind(d) }));
		this.state.changed();
	}
	useDevice(id) {
		const target = id ?? this.connect?.devices?.find((d) => d.isLocal)?.id;
		if (!target) throw new Error("This computer was not found.");
		return this.api.ConnectAPI.transferPlayback(target, { interactionId: crypto.randomUUID() });
	}

	// ---- library ----

	async library() {
		const p = this.api;
		const lists = [];
		const collect = (rows) => {
			for (const r of rows ?? []) r.type === "folder" ? collect(r.items) : lists.push(r);
		};
		const [root, saved] = await Promise.all([p.RootlistAPI.getContents(), p.LibraryAPI.getContents({ limit: 2000, offset: 0 })]);
		collect(root?.items);
		const cards = toCards(saved?.items ?? []);
		this.state.onLibrary({
			playlists: toCards(lists).filter((c) => c.kind === "playlist"),
			albums: cards.filter((c) => c.kind === "album"),
			artists: cards.filter((c) => c.kind === "artist"),
		});
	}

	async checkSaved(uris) {
		const lists = uris.filter((u) => kindOf(u) === "playlist");
		const items = uris.filter((u) => ["track", "album", "artist", "episode"].includes(kindOf(u)));
		const [a, b] = await Promise.all([
			items.length ? this.api.LibraryAPI.contains(...items) : [],
			lists.length ? this.api.RootlistAPI.contains(lists) : [],
		]);
		this.state.onSaved([...items.map((u, i) => [u, a[i]]), ...lists.map((u, i) => [u, b[i]])]);
	}
	async setSaved({ uri, on }) {
		try {
			if (kindOf(uri) === "playlist") await (on ? this.api.RootlistAPI.add([uri], { before: "start" }) : this.api.RootlistAPI.remove([{ uri }]));
			else await (on ? this.api.LibraryAPI.add({ uris: [uri] }) : this.api.LibraryAPI.remove({ uris: [uri] }));
		} catch (e) {
			this.state.onSaved([[uri, !on]]);
			throw e;
		}
		if (kindOf(uri) !== "track") await this.library();
	}

	async createPlaylist(name) {
		const uri = await this.api.RootlistAPI.createPlaylist(name, { before: "start" });
		if (!uri) throw new Error("Spotify did not create the playlist.");
		await this.library();
		this.state.go(`playlist:${idOf(uri)}`);
		this.state.changed();
	}
	async renamePlaylist({ uri, name }) {
		await this.api.PlaylistAPI.setAttributes(uri, { name });
		await Promise.all([this.library(), this.page(`playlist:${idOf(uri)}`)]);
	}
	async addTo({ playlist, track }) {
		await this.api.PlaylistAPI.add(playlist.uri, [track.uri], { after: "end" });
		this.state.toast(`Added to ${playlist.title}`);
	}
	async removeFrom({ playlist, track }) {
		await this.api.PlaylistAPI.remove(playlist, [{ uri: track.uri, uid: track.uid }]);
		await this.page(`playlist:${idOf(playlist)}`);
	}

	// ---- pages ----

	/** Reads from Spotify's own servers with Spotify's request service; Spicetify's helper is not always there. */
	async service(address) {
		const url = new URL(address);
		const request = this.api.Registry.resolve(Symbol.for("RequestBuilder")).build().withHost(url.origin).withPath(url.pathname);
		const answer = await request.withQueryParameters(Object.fromEntries(url.searchParams)).send();
		return answer.body;
	}

	/** Spicetify does not always find Spotify's request function after a reload; Spotify's registry has it too. */
	async requester() {
		const find = () => {
			if (Spicetify.GraphQL?.Request) return Spicetify.GraphQL.Request;
			try {
				return this.api.Registry.resolve(Symbol.for("GraphQLLoader"));
			} catch {
				return null;
			}
		};
		for (let i = 0; i < 100; i++) {
			const request = find();
			if (request && Spicetify.GraphQL?.Definitions?.getAlbum) return request;
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error("Spotify's web service is not available.");
	}

	/** Asks Spotify's web service. `name` is one of Spotify's own request names. */
	async ask(name, variables) {
		await this.requester();
		const known = Spicetify.GraphQL.Definitions;
		this.late ??= {};
		const definition = known[name] ?? (await (this.late[name] ??= this.findRequest(name).catch((e) => {
			delete this.late[name];
			throw e;
		})));
		const request = await this.requester();
		const answer = await request(definition, variables);
		if (!answer?.data) throw new Error(answer?.errors?.[0]?.message ?? "Spotify gave no answer.");
		return answer.data;
	}
	async findRequest(name) {
		const text = await (await fetch(`/${LATE_REQUESTS[name]}`)).text();
		const hash = text.match(new RegExp(`"${name}","query","([0-9a-f]{64})"`))?.[1];
		if (!hash) throw new Error("This Spotify version does not offer that.");
		const Request = Spicetify.GraphQL.Definitions.getAlbum.constructor;
		return new Request(name, "query", hash, null);
	}

	async home() {
		const s = this.state;
		const p = this.api;
		const top = { offset: 0, limit: 12, sortBy: "AFFINITY", timeRange: "SHORT_TERM" };
		const parts = await Promise.allSettled([
			p.PlayHistoryAPI.getContents(),
			this.ask("userTopContent", { includeTopArtists: true, topArtistsInput: top, includeTopTracks: true, topTracksInput: top }),
			this.ask("home", {
				homeEndUserIntegration: "INTEGRATION_WEB_PLAYER",
				timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
				sp_t: "",
				facet: "",
				sectionItemsLimit: 10,
				includeEpisodeContentRatingsV2: false,
				includeHomeChapterVideoCards: false,
			}),
			s.libraryLoaded ? null : this.library(),
		]);
		parts.filter((r) => r.status === "rejected").forEach((r) => console.warn("[airglass] part of Home is missing", r.reason));
		const [history, mine, feed] = parts.map((r) => r.value);
		if (!history && !mine && !feed) return s.onHome(failed("Spotify could not be reached. Check your connection."));
		const seen = new Set();
		const recent = toTracks(history?.items ?? []).filter((t) => !seen.has(t.uri) && seen.add(t.uri));
		const data = (v) => listOf(v).map((i) => i.data);
		const topArtists = toCards(data(mine?.me?.profile?.topArtists));
		const shelves = [shelf("Your playlists", s.playlists), shelf("Artists you play most", topArtists), shelf("Saved albums", s.albums)].filter((x) => x.cards.length);
		for (const x of feed?.home?.sectionContainer?.sections?.items ?? []) {
			const title = x.data?.title?.transformedLabel;
			const cards = toCards(listOf(x.sectionItems).map((i) => i.content?.data));
			if (title && cards.length >= 3 && !shelves.some((o) => o.title === title)) shelves.push(shelf(title, cards));
		}
		// Shelves keep their paging position when Home is refreshed.
		const old = s.home.state === "ready" ? s.home.value.shelves : [];
		for (const x of shelves) x.at = old.find((o) => o.title === x.title)?.at;
		s.onHome(ready({ recent, top: toTracks(data(mine?.me?.profile?.topTracks)), shelves: shelves.slice(0, 12) }));
	}

	async page(key) {
		try {
			this.state.onPage(key, ready(await this.collection(key)));
		} catch (e) {
			console.error("[airglass]", key, e);
			this.state.onPage(key, failed(e?.message || "Spotify gave no answer."));
		}
	}

	async collection(key) {
		const [kind, id] = key.split(":");
		const uri = `spotify:${kind}:${id}`;
		if (key === "liked") {
			const { tracks, total, next } = await this.likedSongs(0);
			const card = { kind: "playlist", id: "liked", uri: "spotify:collection:tracks", title: "Liked Songs", subtitle: "Your library", art: null, editable: false };
			return { card, tracks, total, next, shelves: [] };
		}
		if (kind === "playlist") {
			const [meta, songs] = await Promise.all([this.api.PlaylistAPI.getMetadata(uri), this.songs(key, 0)]);
			const card = toCard(meta);
			card.editable = meta.canAdd ?? meta.isOwnedBySelf ?? false;
			const owner = meta.owner?.displayName;
			card.subtitle = owner ? `By ${owner}` : "";
			card.art = picture(meta.images, 256);
			return { card, ...songs, shelves: [] };
		}
		if (kind === "album") {
			const { album, ...songs } = await this.songs(key, 0);
			const card = toCard(album);
			card.subtitle = [album.date?.isoString?.slice(0, 4), listOf(album.artists).map((a) => a.profile?.name).join(", ")].filter(Boolean).join(" \u2022 ");
			const more = listOf(album.moreAlbumsByArtist)[0]?.discography?.popularReleasesAlbums;
			const others = toCards(listOf(more)).filter((c) => c.id !== id);
			return { card, ...songs, shelves: others.length ? [shelf(`More by ${listOf(album.artists)[0]?.profile?.name ?? "this artist"}`, others)] : [] };
		}
		const a = (await this.ask("queryArtistOverview", { uri, locale: "", preReleaseV2: false, includeMusicVideoPreviews: false })).artistUnion;
		if (!a?.profile) throw new Error("This artist was not found.");
		const card = toCard({ ...a, uri });
		const listeners = a.stats?.monthlyListeners;
		card.subtitle = listeners ? `${listeners.toLocaleString("en-US")} monthly listeners` : "";
		const releases = (v) => toCards(listOf(v).map((r) => listOf(r.releases)[0]));
		return {
			card,
			tracks: toTracks(listOf(a.discography?.topTracks).map((t) => t.track)),
			total: 0,
			next: null,
			shelves: [
				shelf("Albums", releases(a.discography?.albums)),
				shelf("Singles and EPs", releases(a.discography?.singles)),
				shelf("Fans also like", toCards(listOf(a.relatedContent?.relatedArtists))),
			].filter((x) => x.cards.length),
		};
	}

	/** With Smart Shuffle on, Spotify mixes suggestions into this list. Only songs that are really liked are kept. */
	async likedSongs(offset) {
		const part = await this.songs("liked", offset);
		const real = part.tracks.length ? await this.api.LibraryAPI.contains(...part.tracks.map((t) => t.uri)) : [];
		const tracks = part.tracks.filter((_, i) => real[i]);
		return { ...part, tracks, total: part.total - (part.tracks.length - tracks.length) };
	}

	/** One part of a long list, starting at `offset`. `next` is where the following part starts. */
	async songs(key, offset) {
		const [kind, id] = key.split(":");
		const uri = `spotify:${kind}:${id}`;
		let rows;
		let total;
		let album;
		if (kind === "album") {
			album = (await this.ask("getAlbum", { uri, locale: "", offset, limit: PAGE })).albumUnion;
			if (!album?.tracksV2) throw new Error("This album was not found.");
			// Songs of an album do not repeat what the album already says.
			rows = album.tracksV2.items.map((t) => ({ ...t.track, uid: t.uid, albumOfTrack: { uri, name: album.name, coverArt: album.coverArt } }));
			total = album.tracksV2.totalCount;
		} else {
			const api = key === "liked" ? this.api.LibraryAPI.getTracks({ offset, limit: PAGE }) : this.api.PlaylistAPI.getContents(uri, { offset, limit: PAGE });
			const r = await api;
			rows = r.items;
			total = r.totalLength;
		}
		const end = offset + rows.length;
		return { album, tracks: toTracks(rows), total, next: rows.length && end < total ? end : null };
	}
	async more({ key, next }) {
		try {
			const r = await (key === "liked" ? this.likedSongs(next) : this.songs(key, next));
			this.state.onMore(key, r.tracks, r.next);
		} catch (e) {
			this.state.onMore(key, [], null);
			throw e;
		}
	}

	async find(query) {
		if (!query) return;
		try {
			const r = (
				await this.ask("searchDesktop", {
					searchTerm: query,
					offset: 0,
					limit: 10,
					numberOfTopResults: 5,
					includeArtistHasConcertsField: false,
					includeLocalConcertsField: false,
					includeAudiobooks: false,
					includeAuthors: false,
					includePreReleases: false,
					includeAlbumPreReleases: false,
					includeEpisodeContentRatingsV2: false,
				})
			).searchV2;
			const data = (v) => listOf(v).map((i) => i.data ?? i.item?.data);
			this.state.onSearch(
				query,
				ready({
					query,
					tracks: toTracks(data(r.tracksV2)),
					shelves: [shelf("Artists", toCards(data(r.artists))), shelf("Albums", toCards(data(r.albumsV2))), shelf("Playlists", toCards(data(r.playlists)))].filter((x) => x.cards.length),
				}),
			);
		} catch (e) {
			console.error("[airglass] search", e);
			this.state.onSearch(query, failed(e?.message || "Spotify gave no answer."));
		}
	}

	// ---- lyrics and beats ----

	async loadLyrics(track) {
		let result = null;
		let error = null;
		if (kindOf(track.uri) === "track") {
			result = await this.pluginLyrics(track).catch(() => null);
			if (!result) {
				result = await this.spotifyLyrics(track).catch(() => null);
				this.awaitPlugin(track);
			}
		}
		if (!result) result = await this.freeLyrics(track).catch((e) => ((error = e), null));
		this.state.onLyrics(track.uri, error ? failed(error.message) : ready(result));
	}
	/** The Spicy Lyrics plugin loads every song by itself and keeps the word timings in Spotify's cache. */
	async pluginLyrics(track) {
		if (!(await caches.has(PLUGIN_CACHE))) return null;
		const hit = await (await caches.open(PLUGIN_CACHE)).match(`/${idOf(track.uri)}`);
		return hit ? fromPlugin((await hit.json())?.Content) : null;
	}
	/** A new song takes the plugin a few seconds; its lyrics then replace the simpler ones. */
	async awaitPlugin(track) {
		for (const pause of [700, 1300, 2000, 4000, 6000]) {
			await new Promise((r) => setTimeout(r, pause));
			if (this.state.lyricsFor !== track.uri) return;
			const better = await this.pluginLyrics(track).catch(() => null);
			if (better) return this.state.onLyrics(track.uri, ready(better));
		}
	}
	async spotifyLyrics(track) {
		const r = await this.service(`https://spclient.wg.spotify.com/color-lyrics/v2/track/${idOf(track.uri)}?format=json&vocalRemoval=false&market=from_token`);
		if (!r?.lyrics?.lines?.length) return null;
		const synced = r.lyrics.syncType !== "UNSYNCED";
		const lines = r.lyrics.lines.map((l) => ({ start: synced ? Number(l.startTimeMs) : null, text: l.words === "\u266A" ? "" : l.words }));
		return { lines: finishLyrics(lines), instrumental: false, source: r.lyrics.providerDisplayName || "Spotify" };
	}
	/** LRCLIB is a free public library. Only title, artist, album and length are sent. */
	async freeLyrics(track) {
		const q = new URLSearchParams({
			track_name: track.name,
			artist_name: track.artists[0]?.name ?? "",
			album_name: track.album.name,
			duration: String(Math.round(track.duration / 1000)),
		});
		const r = await fetch(`https://lrclib.net/api/get?${q}`);
		if (r.status === 404) return null;
		if (!r.ok) throw new Error(`The lyrics service answered ${r.status}.`);
		const v = await r.json();
		const lines = v.syncedLyrics?.trim() ? parseLrc(v.syncedLyrics) : (v.plainLyrics ?? "").split("\n").map((l) => ({ start: null, text: l.trim() }));
		return lines.some((l) => l.text) || v.instrumental ? { lines: finishLyrics(lines), instrumental: Boolean(v.instrumental), source: "LRCLIB" } : null;
	}
	/** Loads a song's looping video and returns a local address for it. */
	openVideo(id) {
		this.videos ??= new Map();
		if (!this.videos.has(id)) {
			const loading = this.fetchVideo(id);
			this.videos.set(id, loading);
			loading.catch(() => this.videos.delete(id));
			if (this.videos.size > 4) {
				const [oldest, old] = this.videos.entries().next().value;
				this.videos.delete(oldest);
				old.then(URL.revokeObjectURL, () => {});
			}
		}
		return this.videos.get(id);
	}
	async fetchVideo(id) {
		const m = await this.service(`https://spclient.wg.spotify.com/manifests/v9/json/sources/${id}/options/supports_drm`);
		const part = m?.contents?.[0];
		// Protected videos are not touched. Spotify's browser has no H.264, so only the open formats count.
		if (!part || part.encryption_infos?.length) throw new Error("no open version");
		const probe = document.createElement("video");
		const usable = part.profiles
			.filter((p) => p.video_codec && !p.audio_codec && probe.canPlayType(`${p.mime_type}; codecs="${p.video_codec}"`))
			.sort((a, b) => a.video_width - b.video_width);
		const pick = usable.find((p) => p.video_width >= 480) ?? usable.at(-1);
		if (!pick) throw new Error("no playable version");
		const address = (template, at) =>
			m.base_urls[0] + template.replace("{{profile_id}}", pick.id).replace("{{file_type}}", pick.file_type).replace("{{segment_timestamp}}", at);
		const urls = [address(m.initialization_template, 0)];
		for (let t = 0; t * 1000 < m.end_time_millis && urls.length < 20; t += part.segment_length) urls.push(address(m.segment_template, t));
		const pieces = await Promise.all(
			urls.map(async (u) => {
				const r = await fetch(u);
				if (!r.ok) throw new Error(`video answered ${r.status}`);
				return r.arrayBuffer();
			}),
		);
		return URL.createObjectURL(new Blob(pieces, { type: pick.mime_type }));
	}
	async loadBeats(track) {
		if (kindOf(track.uri) !== "track") return;
		const r = await this.service(`https://spclient.wg.spotify.com/audio-attributes/v1/audio-analysis/${idOf(track.uri)}?format=json`).catch(() => null);
		if (!r?.segments || this.state.playback.track?.uri !== track.uri) return;
		this.state.beats = r.segments.map((x) => ({ start: x.start, loud: x.loudness_max, pitches: x.pitches }));
		this.state.changed();
	}

	// ---- Spotify's own settings ----

	preferences() {
		const s = this.api.SettingsAPI;
		const flag = (v) => v?.getValue && v.setValue && { read: async () => (await v.getValue()) === true, write: (on) => v.setValue(on) };
		const q = s?.quality?.streamingQuality;
		return {
			// 0 lets Spotify choose, 4 is "very high".
			quality: q?.getValue && q.setValue && { read: async () => (await q.getValue()) >= 4, write: (on) => q.setValue(on ? 4 : 0) },
			normalize: flag(s?.quality?.normalizeVolume),
			gapless: flag(s?.playback?.gapless),
		};
	}
	async readPreferences() {
		for (const [name, p] of Object.entries(this.preferences())) {
			if (!p) continue;
			const value = await Promise.race([p.read(), new Promise((r) => setTimeout(r, 3000))]).catch(() => undefined);
			if (value !== undefined) this.state.preferences[name] = value;
		}
		this.state.changed();
	}
	setPreference({ name, on }) {
		return this.preferences()[name].write(on);
	}
}

/** Turns the plugin's stored lyrics into lines. Its times are in seconds. */
function fromPlugin(v) {
	const ms = (t) => Math.round(t * 1000);
	const words = (part) =>
		part.Syllables.filter((x) => x.Text).map((x) => ({ text: x.Text.trim(), start: ms(x.StartTime), end: ms(x.EndTime), joined: Boolean(x.IsPartOfWord) }));
	const sung = (part, extra) => {
		const w = words(part);
		return { start: ms(part.StartTime), end: ms(part.EndTime), text: w.map((x) => x.text + (x.joined ? "" : " ")).join("").trim(), words: w, ...extra };
	};
	let lines;
	if (v?.Type === "Syllable") {
		lines = v.Content.filter((g) => g.Lead?.Syllables?.length).flatMap((g) => {
			const right = Boolean(g.OppositeAligned);
			return [sung(g.Lead, { right }), ...(g.Background ?? []).filter((b) => b.Syllables?.length).map((b) => sung(b, { right, small: true }))];
		});
	} else if (v?.Type === "Line") {
		lines = v.Content.filter((g) => g.Text).map((g) => ({ start: ms(g.StartTime), end: ms(g.EndTime), text: g.Text, right: Boolean(g.OppositeAligned) }));
	} else if (v?.Type === "Static") {
		lines = v.Lines.map((l) => ({ start: null, text: l.Text }));
	}
	return lines?.length ? { lines: finishLyrics(lines), instrumental: false, source: "Spicy Lyrics" } : null;
}

function parseLrc(text) {
	const out = [];
	for (const line of text.split("\n")) {
		const stamps = [];
		const words = line.trim().replace(/\[(\d+):([0-5]?\d(?:\.\d+)?)\]\s*/g, (_, m, s) => {
			stamps.push(Math.round((Number(m) * 60 + Number(s)) * 1000));
			return "";
		});
		if (!words.startsWith("[")) for (const ms of stamps) out.push({ start: ms, text: words });
	}
	return out.sort((a, b) => a.start - b.start);
}
