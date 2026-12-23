// Starts Airglass as a Spicetify extension. While it is on it is the whole interface; switched off, Spotify's own
// interface is back at once. If anything goes wrong here, Spotify's interface simply stays visible.

const SWITCH = "airglass:enabled";
let running = null;
let menuItem = null;

async function readCover(url) {
	const r = await fetch(url);
	if (!r.ok) throw new Error(`${r.status}`);
	return createImageBitmap(await r.blob());
}

function launch() {
	const backend = new SpotifyBackend();
	const app = new App(backend, new ArtLoader(readCover));
	app.onDisable = () => setEnabled(false);
	app.state.nativeButtons = true;
	watchExtensions(app.state.store);
	// Never leave anyone in front of a spinner: after a while Spotify's interface shows until Airglass is ready.
	const patience = setTimeout(() => app.show(false), 20000);
	SpotifyBackend.ready()
		.then(() => backend.start())
		.then(() => {
			clearTimeout(patience);
			app.show(localStorage.getItem(SWITCH) !== "false");
			// Spotify sets the height of the window buttons itself while it starts, sometimes after Airglass did.
			for (const delay of [1000, 3000, 8000, 20000]) setTimeout(() => app.on && backend.interfaceShown(true), delay);
		})
		.catch((e) => {
			clearTimeout(patience);
			console.error("[airglass] Spotify could not be connected", e);
			app.show(false);
		});
	return app;
}

function setEnabled(on) {
	localStorage.setItem(SWITCH, String(on));
	try {
		if (on && !running) window.airglass = running = launch();
		else running?.show(on);
	} catch (e) {
		console.error("[airglass] did not start", e);
		document.documentElement.classList.remove("airglass-on");
		document.getElementById("airglass")?.remove();
	}
	menuItem?.setState(on);
	if (!on) window.Spicetify?.showNotification?.("Airglass is off. Turn it on again in your profile menu or with Ctrl+Alt+P.");
}

function start() {
	if (window.airglassLoaded) return;
	window.airglassLoaded = true;
	// The icons come from a Windows font and the window buttons are placed for Windows.
	if (!navigator.userAgent.includes("Windows")) {
		setTimeout(() => window.Spicetify?.showNotification?.("Airglass only works on Windows for now.", true), 5000);
		return;
	}
	const isOn = () => localStorage.getItem(SWITCH) !== "false";
	window.addEventListener(
		"keydown",
		(e) => {
			if (!e.ctrlKey || !e.altKey || e.code !== "KeyP") return;
			e.preventDefault();
			e.stopImmediatePropagation();
			setEnabled(!isOn());
		},
		true,
	);
	if (isOn()) setEnabled(true);
	const addMenu = () => {
		if (!window.Spicetify?.Menu?.Item) return setTimeout(addMenu, 300);
		menuItem = new Spicetify.Menu.Item("Airglass", isOn(), () => setEnabled(!isOn()));
		menuItem.register();
	};
	addMenu();
}

if (document.body) start();
else document.addEventListener("DOMContentLoaded", start, { once: true });
