// Name and logo at the top of the sidebar. install.ps1 -Brand can swap this file for a private look.

/** Single-color pictures in a 24 x 24 box, drawn with ui.path. */
const PATHS = {
	wave: new Path2D(
		"M5 12.9c1.3-3.3 2.8-4.8 4.6-4.8 3.3 0 3 6.4 4.8 6.4 1 0 1.9-1 2.9-3.3a1.05 1.05 0 0 1 1.9.8c-1.3 3-2.8 4.6-4.8 4.6-3.6 0-3.2-6.4-4.8-6.4-.8 0-1.7 1-2.7 3.5a1.05 1.05 0 0 1-1.9-.8z",
	),
};

const BRAND = {
	name: "Airglass",
	/** A bead of glass in the accent color with a sound wave inside. */
	draw(ui, x, y, size) {
		const c = ui.theme.accent;
		const r = rect(x, y, size, size);
		const tone = (k) => [...c.slice(0, 3).map((v) => Math.min(v * k + (k > 1 ? 0.08 : 0), 1)), 1];
		ui.gradient(r, size / 2, Math.PI / 2, tone(1.12), tone(0.68));
		ui.gradient(rect(x + size * 0.17, y + size * 0.05, size * 0.66, size * 0.4), size * 0.2, Math.PI / 2, [1, 1, 1, 0.6], [1, 1, 1, 0]);
		ui.stroke(r.inset(0.5), size / 2, 1, [1, 1, 1, 0.38]);
		ui.path("wave", x, y, size, [1, 1, 1, 0.97]);
	},
};
