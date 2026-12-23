// Airglass for Spicetify. Built by build.ps1 from src\. Change the files there, not this one.
(() => {
"use strict";
const AIRGLASS_CSS = "/* Airglass draws its whole interface on one canvas. This only places it and hides Spotify's own interface. */\n#airglass {\n\tdisplay: none;\n}\nhtml.airglass-on #airglass {\n\tdisplay: block;\n\tposition: fixed;\n\tinset: 0;\n\tz-index: 900;\n\toverflow: hidden;\n\tbackground: #09080b;\n\tuser-select: none;\n}\n/* Hidden this way Spotify's interface keeps running but costs no layout or painting. */\nhtml.airglass-on #main {\n\tcontent-visibility: hidden;\n}\n#airglass input {\n\tposition: absolute;\n\tleft: 50%;\n\ttop: 40%;\n\twidth: 1px;\n\theight: 1px;\n\tpadding: 0;\n\tborder: 0;\n\topacity: 0;\n\tpointer-events: none;\n}\n.airglass-drag {\n\tposition: absolute;\n\ttop: 0;\n\theight: 58px;\n\t-webkit-app-region: drag;\n}\n";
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

// GPU renderer. A frame is a stack of levels; each level that contains glass
// first snapshots and blurs everything below it, so panels refract real content, including other panels.
const THUMB = 256;
const HERO = 640;
/** The large cover also serves as a blurred background, so it has very small versions too. */
const HERO_MIPS = 7;
const BLUR_LEVELS = 6;
const SHAPE_FLOATS = 24;
const GLASS_FLOATS = 28;

const COMMON = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
layout(std140) uniform Globals {
	vec2 size; float scale; float time;
	vec2 light; float taps; float blur_taps;
	vec4 colors[4];
	vec4 base;    // color, window corner radius
	vec4 ambient; // strength, silk detail, audio energy, dark theme (1) or light (0)
	vec4 misc;    // window button area height, hero crossfade, background (0 silk, 1 cover, 2 video, plus blur), window button area width
} g;
vec2 corner(int i) {
	int k = i == 0 ? 0 : i == 1 ? 1 : i == 2 ? 2 : i == 3 ? 2 : i == 4 ? 1 : 3;
	return vec2(float(k & 1), float(k >> 1));
}
// Textures hold the picture top row first, so pixel and texture coordinates run the same way.
vec4 to_clip(vec2 p) { return vec4(p / g.size * 2.0 - 1.0, 0.0, 1.0); }
// Rounded box with continuous-curvature corners instead of circular arcs.
float sd_squircle(vec2 p, vec2 h, float radius) {
	float r = min(radius, min(h.x, h.y));
	vec2 q = abs(p) - h + vec2(r);
	vec2 m = max(q, vec2(0.0));
	float n = 2.0 + 0.5 * (1.0 - smoothstep(0.75, 1.0, r / max(min(h.x, h.y), 0.001)));
	float outer = pow(pow(m.x, n) + pow(m.y, n), 1.0 / n);
	return min(max(q.x, q.y), 0.0) + outer - r;
}
float hash(vec2 p) {
	vec2 q = fract(p * vec2(0.1031, 0.1030));
	vec2 r = q + dot(q, q.yx + 33.33);
	return fract((r.x + r.y) * r.x);
}
`;

const FULL_VS = `${COMMON}
out vec2 p;
void main() { p = corner(gl_VertexID) * g.size; gl_Position = to_clip(p); }`;

const AMBIENT_FS = `${COMMON}
in vec2 p;
uniform sampler2D hero_a;
uniform sampler2D hero_b;
uniform sampler2D video;
uniform float ratio; // width / height of the video
out vec4 color;
vec3 picture(vec2 uv, float lod, bool moving) {
	if (moving) return textureLod(video, uv, lod).rgb;
	return mix(textureLod(hero_a, uv, lod).rgb, textureLod(hero_b, uv, lod).rgb, g.misc.y);
}
// The cover or video, filling the window and blurred.
vec3 backdrop(bool moving, float blur) {
	float screen = g.size.x / g.size.y;
	float a = moving ? ratio : 1.0;
	vec2 c = p / g.size - 0.5;
	if (screen > a) c.y *= a / screen; else c.x *= screen / a;
	float t = g.time * 0.05;
	vec2 uv = c * 0.92 + 0.5 + 0.02 * vec2(sin(t), cos(t * 0.8));
	float r = blur * blur * 0.24;
	if (r < 0.002) return picture(uv, 0.0, moving);
	float lod = clamp(log2(max(r * 640.0 * 0.42, 1.0)), 0.0, 6.0);
	vec3 sum = vec3(0.0);
	float weight = 0.0;
	for (int i = 0; i < 28; i++) {
		float d = sqrt((float(i) + 0.5) / 28.0);
		float ang = float(i) * 2.3999632;
		float w = exp(-1.5 * d * d);
		sum += picture(clamp(uv + vec2(cos(ang), sin(ang) * a) * d * r, vec2(0.002), vec2(0.998)), lod, moving) * w;
		weight += w;
	}
	return sum / weight;
}
// Height of the cloth. Long folds that wander, with finer ones riding on them.
float cloth(vec2 q, float t) {
	float bend = 0.9 * sin(q.x * 0.9 + t) + 0.35 * sin(q.x * 2.1 - t * 0.8 + q.y);
	float a = q.y * 2.1 - q.x * 0.9 + bend;
	return sin(a) + 0.42 * sin(a * 2.3 + 1.4 * sin(q.x * 0.7 - t * 0.6)) + 0.12 * sin(a * 5.1 + q.x * 1.7);
}
void main() {
	vec2 c = (p - 0.5 * g.size) / g.size.y * 2.0;
	float mode = floor(g.misc.z);
	if (mode > 0.5) {
		vec3 pic = backdrop(mode > 1.5, fract(g.misc.z));
		float l = dot(pic, vec3(0.2126, 0.7152, 0.0722));
		pic = max(mix(vec3(l), pic, 1.15), vec3(0.0));
		// Bright pictures are held back so that text stays readable.
		pic = g.ambient.w > 0.5 ? pic * 0.66 / (0.62 + 0.72 * l) : mix(pic, vec3(1.0), 0.55);
		float shade = 1.0 - 0.25 * g.ambient.w * smoothstep(0.5, 1.9, length(c * vec2(0.75, 1.0)));
		pic = mix(g.base.rgb, pic, g.ambient.x * shade);
		color = vec4(clamp(pic + (hash(gl_FragCoord.xy) - 0.5) * (1.6 / 255.0), vec3(0.0), vec3(1.0)), 1.0);
		return;
	}
	float t = g.time * 0.09;
	float swell = 1.0 + 0.25 * g.ambient.z;
	vec2 q = c;
	q += 0.42 * swell * vec2(sin(q.y * 1.5 + t * 1.3), cos(q.x * 1.2 - t));
	q += 0.20 * swell * vec2(sin(q.y * 2.7 - t * 0.9 + 1.7), cos(q.x * 2.3 + t * 1.1));
	float a = 0.5 + 0.5 * sin(q.x * 1.05 + q.y * 0.75 + t);
	float b = 0.5 + 0.5 * sin(q.y * 1.75 - q.x * 0.6 - t * 0.7 + 2.0);
	float k = 0.5 + 0.5 * sin(length(q) * 1.7 - t * 0.8);
	vec3 col = mix(g.colors[0].rgb, g.colors[1].rgb, smoothstep(0.08, 0.92, a));
	col = mix(col, g.colors[2].rgb, 0.8 * smoothstep(0.25, 0.95, b));
	col = mix(col, g.colors[3].rgb, 0.55 * smoothstep(0.55, 1.0, k));
	// Mixing opposite hues turns grey; give some of the color back.
	float grey = dot(col, vec3(0.2126, 0.7152, 0.0722));
	col = max(mix(vec3(grey), col, 1.22), vec3(0.0));
	// Silk: light the folds like a surface, with a soft sheen on the slopes that face the light.
	float e = 0.012;
	float h0 = cloth(q, t);
	vec2 slope = vec2(cloth(q + vec2(e, 0.0), t) - h0, cloth(q + vec2(0.0, e), t) - h0) / e;
	vec3 normal = normalize(vec3(-slope * 0.34, 1.0));
	float lit = dot(normal, normalize(vec3(-0.45, -0.65, 0.75)));
	float sheen = pow(max(dot(normal, normalize(vec3(-0.25, -0.5, 1.0))), 0.0), 22.0);
	float detail = g.ambient.y;
	col = mix(col, col * (0.38 + 0.95 * max(lit, 0.0)), detail);
	col += (col * 0.55 + vec3(0.035)) * sheen * detail;
	float strength = g.ambient.x;
	float vignette = 1.0 - 0.28 * smoothstep(0.5, 1.9, length(c * vec2(0.75, 1.0)));
	strength *= mix(1.0, vignette, g.ambient.w);
	col = mix(g.base.rgb, col, strength);
	// Below one 8-bit step: hides banding in the slow gradients.
	col += (hash(gl_FragCoord.xy) - 0.5) * (1.6 / 255.0);
	color = vec4(clamp(col, vec3(0.0), vec3(1.0)), 1.0);
}`;

const SHAPE_VS = `${COMMON}
layout(location = 0) in vec4 a_rect;
layout(location = 1) in vec4 a_clip;
layout(location = 2) in vec4 a_c0;
layout(location = 3) in vec4 a_c1;
layout(location = 4) in vec4 a_p;
layout(location = 5) in vec4 a_e;
out vec2 at;
flat out vec4 v_rect, v_c0, v_c1, v_p, v_e;
void main() {
	// Ordinary text is copied pixel by pixel; lyrics need room for their blur and glow.
	vec2 grow = vec2(a_p.z > 8.5 ? max(a_p.x, a_p.y) * 1.6 + 1.0 : a_p.z > 7.5 ? 0.0 : a_p.y * 1.2 + 1.5);
	vec2 lo = max(a_rect.xy - grow, a_clip.xy);
	vec2 hi = max(min(a_rect.xy + a_rect.zw + grow, a_clip.zw), lo);
	at = mix(lo, hi, corner(gl_VertexID));
	gl_Position = to_clip(at);
	v_rect = a_rect; v_c0 = a_c0; v_c1 = a_c1; v_p = a_p; v_e = a_e;
}`;

const SHAPE_FS = `${COMMON}
in vec2 at;
flat in vec4 v_rect, v_c0, v_c1, v_p, v_e; // v_p: radius, softness, kind, gradient angle
uniform sampler2DArray thumbs;
uniform sampler2D hero_a;
uniform sampler2D hero_b;
uniform sampler2DArray atlas;
out vec4 color;
// Right-pointing rounded triangle in a -1..1 box.
float sd_play(vec2 p) {
	vec2 a = vec2(-0.52, -0.68), b = vec2(0.72, 0.0);
	vec2 q = vec2(p.x, -abs(p.y));
	vec2 e = b - a, w = q - a;
	float edge = length(w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0));
	float back = length(q - vec2(a.x, max(q.y, a.y)));
	bool inside = e.x * w.y - e.y * w.x > 0.0 && q.x > a.x;
	return (inside ? -min(edge, back) : min(edge, back)) - 0.13;
}
float sd_bar(vec2 p, vec2 c, vec2 h, float r) {
	vec2 q = abs(p - c) - h + vec2(r);
	return length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
float coverage(float d) { return clamp(0.5 - d, 0.0, 1.0); }
// Lyrics. v_p: blur, glow size, kind, glow strength. v_e: atlas place, layer, scale. v_c1: bright, dim, fill, padding
// (negative when the light runs downward).
float glyph(vec2 q, vec2 size) {
	vec2 inside = step(vec2(0.5), q) * step(q, size - 0.5);
	return textureLod(atlas, vec3((v_e.xy + q) / float(textureSize(atlas, 0).x), floor(v_e.z + 0.5)), 0.0).a * inside.x * inside.y;
}
float soft_glyph(vec2 q, vec2 size, float radius) {
	float sum = glyph(q, size) * 1.4;
	float weight = 1.4;
	for (int i = 0; i < 16; i++) {
		float r = sqrt((float(i) + 0.5) / 16.0);
		float a = float(i) * 2.3999632;
		float w = exp(-1.6 * r * r);
		sum += glyph(q + vec2(cos(a), sin(a)) * r * radius * 1.5, size) * w;
		weight += w;
	}
	return sum / weight;
}
void lyric() {
	vec2 size = v_rect.zw / v_e.w;
	vec2 q = (at - v_rect.xy) / v_e.w;
	float pad = abs(v_c1.w);
	float t = v_c1.w < 0.0 ? (q.y - pad) / (size.y - 2.0 * pad) : (q.x - pad) / (size.x - 2.0 * pad);
	float shade = mix(v_c1.x, v_c1.y, smoothstep(v_c1.z, v_c1.z + 0.2, t));
	float body = (v_p.x > 0.3 ? soft_glyph(q, size, v_p.x / v_e.w) : glyph(q, size)) * shade;
	float halo = v_p.w > 0.01 ? soft_glyph(q, size, v_p.y / v_e.w) * v_p.w : 0.0;
	float al = (body + halo * (1.0 - body)) * v_c0.a;
	color = vec4(v_c0.rgb * al, al);
}
void main() {
	int kind = int(v_p.z + 0.5);
	if (kind == 9) { lyric(); return; }
	if (kind == 8) { // text: white is tinted, colored glyphs (emoji) keep their own color
		vec4 t = texelFetch(atlas, ivec3(ivec2(floor(at - v_rect.xy + v_e.xy)), int(v_e.z + 0.5)), 0);
		float sat = max(t.r, max(t.g, t.b)) - min(t.r, min(t.g, t.b));
		float al = t.a * v_c0.a;
		color = vec4(mix(v_c0.rgb, t.rgb, smoothstep(0.08, 0.25, sat) * step(0.05, t.a)) * al, al);
		return;
	}
	vec2 h = v_rect.zw * 0.5;
	vec2 p = at - v_rect.xy - h;
	vec2 uv = (at - v_rect.xy) / max(v_rect.zw, vec2(0.001));
	vec2 dir = vec2(cos(v_p.w), sin(v_p.w));
	float ramp = clamp(dot(uv - 0.5, dir) / (abs(dir.x) + abs(dir.y)) + 0.5, 0.0, 1.0);
	vec4 col = mix(v_c0, v_c1, ramp);
	float cover;
	float d = sd_squircle(p, h, v_p.x);
	if (kind == 1) { // soft shadow
		float x = clamp(0.5 - d / max(v_p.y * 2.0, 0.001), 0.0, 1.0);
		cover = x * x * (3.0 - 2.0 * x);
	} else if (kind == 2) { // small cover
		float lod = max(log2(256.0 / max(v_rect.z, 1.0)), 0.0);
		vec2 zoom = (uv - 0.5) / max(v_e.y, 0.001) + 0.5;
		vec3 tex = textureLod(thumbs, vec3(zoom, floor(v_e.x + 0.5)), lod).rgb;
		col = vec4(mix(v_c1.rgb, tex, v_e.z) * v_c0.rgb, v_c0.a);
		cover = coverage(d);
	} else if (kind == 3) { // large cover
		float lod = max(log2(640.0 / max(v_rect.z, 1.0)), 0.0);
		vec2 zoom = (uv - 0.5) / max(v_e.y, 0.001) + 0.5;
		col = vec4(mix(textureLod(hero_a, zoom, lod).rgb, textureLod(hero_b, zoom, lod).rgb, g.misc.y) * v_c0.rgb, v_c0.a);
		cover = coverage(d);
	} else if (kind == 4) { // stroke
		cover = coverage(abs(d + v_e.x * 0.5) - v_e.x * 0.5);
	} else if (kind == 5) { // play triangle morphing to pause bars
		float k = h.x;
		vec2 q = p / k;
		float pause = min(sd_bar(q, vec2(-0.40, 0.0), vec2(0.21, 0.78), 0.12), sd_bar(q, vec2(0.40, 0.0), vec2(0.21, 0.78), 0.12));
		cover = coverage(mix(sd_play(q), pause, v_e.x) * k);
	} else if (kind == 6) { // skip
		float k = h.x;
		vec2 q = vec2(p.x * v_e.x, p.y) / k;
		float tri = sd_play((q - vec2(-0.14, 0.0)) / 0.92) * 0.92;
		cover = coverage(min(tri, sd_bar(q, vec2(0.76, 0.0), vec2(0.12, 0.74), 0.08)) * k);
	} else if (kind == 7) { // arc
		float w = v_e.z;
		float r = h.x - w * 0.5;
		float ang = atan(p.y, p.x) - v_e.x;
		float turn = ang - floor(ang / 6.2831853) * 6.2831853;
		float end = v_e.x + v_e.y;
		float dist = abs(length(p) - r) - w * 0.5;
		if (turn > v_e.y) {
			dist = min(length(p - r * vec2(cos(v_e.x), sin(v_e.x))), length(p - r * vec2(cos(end), sin(end)))) - w * 0.5;
		}
		cover = coverage(dist);
	} else {
		cover = coverage(d);
	}
	float al = col.a * cover;
	color = vec4(col.rgb * al, al);
}`;

const GLASS_VS = `${COMMON}
layout(location = 0) in vec4 a_rect;
layout(location = 1) in vec4 a_rect2;
layout(location = 2) in vec4 a_tint;
layout(location = 3) in vec4 a_shape;
layout(location = 4) in vec4 a_optic;
layout(location = 5) in vec4 a_press;
layout(location = 6) in vec4 a_motion;
out vec2 p;
flat out vec4 s_rect, s_rect2, s_tint, s_shape, s_optic, s_press, s_motion;
void main() {
	vec2 lo = a_rect.xy, hi = a_rect.xy + a_rect.zw;
	if (a_rect2.z > 0.0) { lo = min(lo, a_rect2.xy); hi = max(hi, a_rect2.xy + a_rect2.zw); }
	vec2 grow = vec2(34.0 * g.scale * step(0.001, a_motion.w) + 10.0 * g.scale);
	p = mix(lo - grow, hi + grow + vec2(0.0, 8.0 * g.scale), corner(gl_VertexID));
	gl_Position = to_clip(p);
	s_rect = a_rect; s_rect2 = a_rect2; s_tint = a_tint; s_shape = a_shape;
	s_optic = a_optic; s_press = a_press; s_motion = a_motion;
}`;

// Refractive glass. Each panel is a slab whose rim curves like a lens; light is bent with Snell's law and
// the hit point is looked up in a snapshot of everything drawn underneath.
const GLASS_FS = `${COMMON}
in vec2 p;
flat in vec4 s_rect;
flat in vec4 s_rect2;  // optional second body that melts into the first (w = 0 disables)
flat in vec4 s_tint;
flat in vec4 s_shape;  // radius, radius2, merge distance, bevel width
flat in vec4 s_optic;  // refraction depth (px), dispersion, blur (px), fresnel
flat in vec4 s_press;  // x, y, amount, opacity
flat in vec4 s_motion; // stretch x, stretch y, contrast protection, shadow
uniform sampler2D sharp;
uniform sampler2D soft;
out vec4 color;
const float IOR = 1.5;
const float SHADOW_SPREAD = 34.0;
float smin(float a, float b, float k) {
	float h = max(k - abs(a - b), 0.0) / max(k, 0.001);
	return min(a, b) - h * h * k * 0.25;
}
float field(vec2 at) {
	vec2 half_size = s_rect.zw * 0.5;
	vec2 q = at - s_rect.xy - half_size;
	// Elastic stretch along the direction of travel, thinner across it, so area stays about constant.
	float speed = length(s_motion.xy);
	if (speed > 0.0005) {
		vec2 dir = s_motion.xy / speed;
		float along = dot(q, dir);
		q = dir * (along / (1.0 + speed)) + (q - dir * along) * (1.0 + speed * 0.6);
	}
	float d = sd_squircle(q, half_size, s_shape.x);
	if (s_rect2.z > 0.0) {
		vec2 h2 = s_rect2.zw * 0.5;
		d = smin(d, sd_squircle(at - s_rect2.xy - h2, h2, s_shape.y), s_shape.z);
	}
	// A press pushes the surface out around the pointer, like a drop being squeezed.
	if (abs(s_press.z) > 0.001) {
		vec2 r = at - s_press.xy;
		float reach = max(min(half_size.x, half_size.y) * 1.3, 12.0);
		d -= s_press.z * exp(-dot(r, r) / (2.0 * reach * reach));
	}
	return d;
}
vec3 frost(vec2 uv, float lod) {
	if (g.blur_taps < 2.0) return textureLod(soft, uv, lod).rgb;
	vec2 t = 0.75 * exp2(lod + 1.0) / g.size;
	vec3 c = textureLod(soft, uv, lod).rgb * 2.0;
	c += textureLod(soft, uv + vec2(t.x, 0.0), lod).rgb;
	c += textureLod(soft, uv - vec2(t.x, 0.0), lod).rgb;
	c += textureLod(soft, uv + vec2(0.0, t.y), lod).rgb;
	c += textureLod(soft, uv - vec2(0.0, t.y), lod).rgb;
	return c / 6.0;
}
vec3 behind(vec2 at, float blur) {
	vec2 uv = clamp(at / g.size, vec2(0.001), vec2(0.999));
	if (blur < 0.5) return textureLod(sharp, uv, 0.0).rgb;
	vec3 f = frost(uv, max(log2(blur) - 1.0, 0.0));
	if (blur > 2.0) return f;
	return mix(textureLod(sharp, uv, 0.0).rgb, f, (blur - 0.5) / 1.5);
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
	float d = field(p);
	float opacity = s_press.w;
	// Contact shadow outside the body.
	if (d > 1.0) {
		float ds = field(p - vec2(0.0, 8.0 * g.scale));
		float x = clamp(1.0 - max(ds, 0.0) / (SHADOW_SPREAD * g.scale), 0.0, 1.0);
		color = vec4(0.0, 0.0, 0.0, x * x * x * s_motion.w * opacity);
		return;
	}
	float e = 0.75;
	vec2 grad = vec2(field(p + vec2(e, 0.0)) - field(p - vec2(e, 0.0)), field(p + vec2(0.0, e)) - field(p - vec2(0.0, e)));
	vec2 n = grad / max(length(grad), 0.0001);
	// Quarter-circle rim profile: vertical at the edge, flat where the bevel ends.
	float depth = max(-d, 0.0);
	float t = clamp(depth / max(s_shape.w, 1.0), 0.0, 1.0);
	float height = sqrt(max(1.0 - (1.0 - t) * (1.0 - t), 0.0));
	float slope = min((1.0 - t) / max(height, 0.12), 6.0);
	vec3 normal = normalize(vec3(n * slope, 1.0));
	float eta = 1.0 / IOR;
	float cos_i = normal.z;
	float k = sqrt(max(1.0 - eta * eta * (1.0 - cos_i * cos_i), 0.0));
	vec3 ray = vec3((eta * cos_i - k) * normal.xy, -eta - (eta * cos_i - k) * -normal.z);
	// The ray crosses the most glass right at the rim, so the bend is steep there and fades quickly inward.
	float travel = s_optic.x * mix(1.0, 0.4, height);
	vec2 bend = ray.xy / max(abs(ray.z), 0.25) * travel * 1.6;
	// The rim is clearer than the frosted middle, which is what makes it read as a solid edge.
	float blur = s_optic.z * mix(0.3, 1.0, smoothstep(0.0, 1.0, t));
	vec3 col = vec3(0.0);
	int taps = int(g.taps);
	if (taps > 1 && s_optic.y > 0.001 && length(bend) > 0.75) {
		// Shorter wavelengths bend more; accumulate a small spectrum.
		vec3 weight = vec3(0.0);
		for (int i = 0; i < taps; i++) {
			float w = float(i) / float(taps - 1);
			vec3 rgb = clamp(vec3(1.0 - 2.0 * w, 1.0 - abs(2.0 * w - 1.0), 2.0 * w - 1.0), vec3(0.0), vec3(1.0)) + vec3(0.02);
			col += behind(p + bend * (1.0 + (w - 0.5) * s_optic.y), blur) * rgb;
			weight += rgb;
		}
		col /= weight;
	} else {
		col = behind(p + bend, blur);
	}
	// Slight saturation lift, as thick glass gathers light.
	col = max(mix(vec3(luma(col)), col, 1.16), vec3(0.0));
	// Keep text readable: pull the panel toward its tint only as far as the backdrop demands.
	vec2 lo = s_rect.xy, hi = s_rect.xy + s_rect.zw;
	if (s_rect2.z > 0.0) { lo = min(lo, s_rect2.xy); hi = max(hi, s_rect2.xy + s_rect2.zw); }
	float around = luma(textureLod(soft, clamp((lo + hi) * 0.5 / g.size, vec2(0.0), vec2(1.0)), 4.0).rgb);
	float local = mix(around, luma(behind(p, 24.0)), 0.6);
	float dark = g.ambient.w;
	float excess = mix(max(0.62 - local, 0.0), max(local - 0.34, 0.0), dark);
	col = mix(col, s_tint.rgb, clamp(s_tint.a + excess * s_motion.z, 0.0, 0.92));
	// Light: Fresnel rim plus two opposed glints that follow the light position.
	float fresnel = pow(1.0 - normal.z, 3.0) * s_optic.w;
	vec2 to_light = normalize(g.light - p + vec2(0.001));
	float facing = dot(n, to_light);
	float glint = pow(max(facing, 0.0), 2.5) + 0.55 * pow(max(-facing, 0.0), 3.0);
	// Along a straight edge the highlight gathers near the light instead of outlining the whole panel.
	float along = abs(dot(p - g.light, vec2(-n.y, n.x))) / (0.30 * max(g.size.x, g.size.y));
	float spot = 0.22 + 0.78 * exp(-along * along);
	float hairline = 1.0 - smoothstep(0.2 * g.scale, 1.7 * g.scale, depth);
	float halo = (1.0 - t) * (1.0 - t);
	float light = hairline * (0.09 + 0.62 * glint * spot) + fresnel * 0.10 * spot + halo * 0.16 * glint * spot;
	// Opposite inner edge falls into shade, giving the slab thickness.
	col *= 1.0 - 0.30 * halo * (0.35 + 0.65 * max(-facing, 0.0)) * dark;
	col += vec3(light * s_optic.w);
	col += (hash(gl_FragCoord.xy) - 0.5) * (1.4 / 255.0);
	float alpha = clamp(0.5 - d, 0.0, 1.0) * opacity;
	color = vec4(clamp(col, vec3(0.0), vec3(1.0)) * alpha, alpha);
}`;

const BLUR_VS = `#version 300 es
out vec2 uv;
void main() { uv = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0); }`;

// Each level is a wide tent, so sampling between levels gives a smooth, cheap blur.
const BLUR_FS = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D src;
uniform vec2 texel;
out vec4 color;
void main() {
	vec4 c = textureLod(src, uv, 0.0) * 4.0;
	c += textureLod(src, uv + texel * vec2(-1.5, -1.5), 0.0);
	c += textureLod(src, uv + texel * vec2(1.5, -1.5), 0.0);
	c += textureLod(src, uv + texel * vec2(-1.5, 1.5), 0.0);
	c += textureLod(src, uv + texel * vec2(1.5, 1.5), 0.0);
	color = c / 8.0;
}`;

// Spotify darkens the area behind the window buttons to 47%. Brightening it first cancels that out.
const PRESENT_FS = `${COMMON}
uniform sampler2D frame;
out vec4 color;
void main() {
	ivec2 at = ivec2(gl_FragCoord.xy);
	at.y = textureSize(frame, 0).y - 1 - at.y;
	vec3 c = texelFetch(frame, at, 0).rgb;
	if (float(at.y) < g.misc.x && float(at.x) >= g.size.x - g.misc.w) c *= 2.12;
	// The window itself is square; its corners are painted black so it reads as rounded.
	if (g.base.w > 0.0) {
		vec2 h = g.size * 0.5;
		float d = sd_squircle(vec2(at) + 0.5 - h, h, g.base.w);
		c = (c + vec3(0.10) * (1.0 - smoothstep(0.0, 1.5 * g.scale, abs(d + 0.75 * g.scale)))) * clamp(0.5 - d, 0.0, 1.0);
	}
	color = vec4(min(c, vec3(1.0)), 1.0);
}`;

/** Growing list of numbers that is reused every frame, so drawing creates no garbage. */
class Floats {
	constructor(size) {
		this.a = new Float32Array(size);
		this.n = 0;
	}
	room(k) {
		if (this.n + k > this.a.length) {
			const bigger = new Float32Array(this.a.length * 2);
			bigger.set(this.a);
			this.a = bigger;
		}
		const at = this.n;
		this.n += k;
		return at;
	}
}

class Level {
	constructor() {
		this.glass = new Floats(GLASS_FLOATS * 8);
		this.shapes = new Floats(SHAPE_FLOATS * 128);
		this.texts = new Floats(SHAPE_FLOATS * 128);
	}
	clear() {
		this.glass.n = this.shapes.n = this.texts.n = 0;
	}
}

const FACES = {
	regular: "400",
	semibold: "600",
	bold: "700",
	icon: "400",
	lyric: "700",
};
const FAMILY =
	'"Segoe UI", "Segoe UI Emoji", "Segoe UI Symbol", "Yu Gothic UI", "Malgun Gothic", "Microsoft YaHei UI", "Nirmala UI", sans-serif';
// The font that the Spicy Lyrics plugin brings along, when it is installed.
const LYRIC_FAMILY = `"SpicyLyrics", ${FAMILY}`;
const ICON_FAMILY = '"Segoe MDL2 Assets", "Segoe Fluent Icons"';

/** Lines of text are drawn once into an atlas and then reused as small pictures. */
class TextEngine {
	constructor(gl, page = 2048, layers = 2) {
		this.gl = gl;
		this.page = Math.min(page, gl.getParameter(gl.MAX_TEXTURE_SIZE));
		this.layers = layers;
		const stage = document.createElement("canvas");
		stage.width = this.page;
		stage.height = 128;
		this.stage = stage;
		this.ctx = stage.getContext("2d", { willReadFrequently: true });
		this.texture = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
		gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, this.page, this.page, layers);
		gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		this.layouts = new Map();
		this.runs = new Map();
		this.widths = new Map();
		this.metrics = new Map();
		this.layer = 0;
		this.x = this.y = this.shelf = 0;
		this.frame = 1;
		/** Set when a picture that is needed right now was pushed out; the frame has to be built again. */
		this.torn = false;
	}

	font(face, size8) {
		const f = `${FACES[face]} ${size8 / 8}px ${face === "icon" ? ICON_FAMILY : face === "lyric" ? LYRIC_FAMILY : FAMILY}`;
		if (this.ctx.font !== f && this.current !== f) this.ctx.font = f;
		this.current = f;
	}

	lineWidth(text, face, size8) {
		const key = `${face}|${size8}|${text}`;
		let w = this.widths.get(key);
		if (w === undefined) {
			this.font(face, size8);
			w = this.ctx.measureText(text).width;
			if (this.widths.size > 6000) this.widths.clear();
			this.widths.set(key, w);
		}
		return w;
	}

	fit(text, face, size8, room) {
		// Longest beginning that still fits together with the ellipsis.
		const chars = Array.from(text);
		let lo = 0;
		let hi = chars.length;
		this.font(face, size8);
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (this.ctx.measureText(`${chars.slice(0, mid).join("")}\u2026`).width <= room) lo = mid;
			else hi = mid - 1;
		}
		return `${chars.slice(0, lo).join("").trimEnd()}\u2026`;
	}

	/** `size` and `width` are in physical pixels. */
	layout(text, size, face, width, lines) {
		const size8 = Math.round(size * 8);
		const key = `${face}|${size8}|${lines}|${width === Infinity ? "" : Math.round(width)}|${text}`;
		const known = this.layouts.get(key);
		if (known) return known;
		const height = Math.round((size8 / 8) * 1.32);
		let rows;
		const whole = this.lineWidth(text, face, size8);
		if (whole <= width + 0.5 || face === "icon") {
			rows = [text];
		} else if (lines <= 1) {
			rows = [this.fit(text, face, size8, width)];
		} else {
			rows = this.wrap(text, face, size8, width, lines);
		}
		const widths = rows.map((r) => this.lineWidth(r, face, size8));
		const out = { rows, widths, size8, face, height, w: Math.max(...widths), h: rows.length * height };
		if (this.layouts.size > 3000) this.layouts.clear();
		this.layouts.set(key, out);
		return out;
	}

	wrap(text, face, size8, width, lines) {
		const rows = [];
		let line = "";
		const words = text.split(/(?<=\s)/);
		const fits = (s) => this.lineWidth(s.trimEnd(), face, size8) <= width;
		while (words.length) {
			const word = words.shift();
			if (fits(line + word)) {
				line += word;
				continue;
			}
			if (!line) {
				// A single word wider than the box is split between letters.
				const chars = Array.from(word);
				let n = 1;
				while (n < chars.length && fits(chars.slice(0, n + 1).join(""))) n++;
				line = chars.slice(0, n).join("");
				words.unshift(chars.slice(n).join(""));
			} else {
				words.unshift(word);
			}
			if (rows.length === lines - 1) {
				rows.push(this.fit(line + words.join(""), face, size8, width));
				return rows;
			}
			rows.push(line.trimEnd());
			line = "";
		}
		if (line) rows.push(line.trimEnd());
		return rows;
	}

	baseline(face, size8, height) {
		const key = `${face}|${size8}`;
		let m = this.metrics.get(key);
		if (!m) {
			this.font(face, size8);
			const t = this.ctx.measureText(face === "icon" ? "\uE80F" : "Hg");
			m = Math.round((height - t.fontBoundingBoxAscent - t.fontBoundingBoxDescent) / 2 + t.fontBoundingBoxAscent);
			this.metrics.set(key, m);
		}
		return m;
	}

	raster(text, face, size8, height, width) {
		const key = `${face}|${size8}|${text}`;
		const known = this.runs.get(key);
		if (known) {
			known.used = this.frame;
			return known;
		}
		const pad = Math.ceil(size8 / 64) + 2;
		const w = Math.min(Math.ceil(width) + pad * 2, this.page);
		const h = Math.min(height + pad * 2, this.page);
		if (this.x + w > this.page) {
			this.x = 0;
			this.y += this.shelf;
			this.shelf = 0;
		}
		if (this.y + h > this.page) this.turn();
		if (this.stage.height < h) {
			this.stage.height = h;
			this.current = "";
		}
		const c = this.ctx;
		c.clearRect(0, 0, w, h);
		c.fillStyle = "#fff";
		if (face === "path") {
			c.setTransform(width / 24, 0, 0, width / 24, pad, pad);
			c.fill(PATHS[text]);
			c.resetTransform();
		} else {
			this.font(face, size8);
			c.textBaseline = "alphabetic";
			c.fillText(text, pad, pad + this.baseline(face, size8, height));
		}
		const gl = this.gl;
		gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
		gl.texSubImage3D(
			gl.TEXTURE_2D_ARRAY, 0, this.x, this.y, this.layer, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, c.getImageData(0, 0, w, h),
		);
		const run = { x: this.x, y: this.y, w, h, pad, layer: this.layer, used: this.frame };
		this.runs.set(key, run);
		this.x += w;
		this.shelf = Math.max(this.shelf, h);
		return run;
	}

	/** Starts the next atlas page and forgets what was on it. */
	turn() {
		this.layer = (this.layer + 1) % this.layers;
		this.x = this.y = this.shelf = 0;
		for (const [key, run] of this.runs) {
			if (run.layer !== this.layer) continue;
			this.torn ||= run.used === this.frame;
			this.runs.delete(key);
		}
	}

	/** Adds a laid out text to a draw list. `x` and `y` are physical pixels, `box` the width for alignment. */
	place(list, l, x, y, box, align, c, a, clip) {
		for (let i = 0; i < l.rows.length; i++) {
			if (!l.rows[i]) continue;
			const top = y + i * l.height;
			if (top > clip[3] || top + l.height < clip[1]) continue;
			const run = this.raster(l.rows[i], l.face, l.size8, l.height, l.widths[i]);
			const shift = align === 1 ? (box - l.widths[i]) / 2 : align === 2 ? box - l.widths[i] : 0;
			const at = list.room(SHAPE_FLOATS);
			const f = list.a;
			f[at] = Math.round(x + shift) - run.pad;
			f[at + 1] = Math.round(top) - run.pad;
			f[at + 2] = run.w;
			f[at + 3] = run.h;
			f[at + 4] = clip[0];
			f[at + 5] = clip[1];
			f[at + 6] = clip[2];
			f[at + 7] = clip[3];
			f[at + 8] = c[0];
			f[at + 9] = c[1];
			f[at + 10] = c[2];
			f[at + 11] = c[3] * a;
			f.fill(0, at + 12, at + SHAPE_FLOATS);
			f[at + 18] = 8;
			f[at + 20] = run.x;
			f[at + 21] = run.y;
			f[at + 22] = run.layer;
		}
	}

	/** Drops everything drawn in one face, after its font changed. */
	forget(face) {
		for (const map of [this.layouts, this.widths, this.metrics, this.runs]) {
			for (const key of map.keys()) if (key.startsWith(`${face}|`)) map.delete(key);
		}
	}

	endFrame() {
		this.frame++;
	}
}

class Gpu {
	constructor(canvas, thumbLayers) {
		const gl = canvas.getContext("webgl2", {
			alpha: false,
			antialias: false,
			depth: false,
			stencil: false,
			powerPreference: "default",
		});
		if (!gl) throw new Error("WebGL 2 is not available");
		this.gl = gl;
		this.canvas = canvas;
		this.thumbLayers = thumbLayers;
		this.size = [0, 0];

		this.ambient = this.program("ambient", FULL_VS, AMBIENT_FS, { hero_a: 1, hero_b: 2, video: 8 });
		this.ratio = gl.getUniformLocation(this.ambient, "ratio");
		this.videoRatio = 1;
		this.shapes = this.program("shapes", SHAPE_VS, SHAPE_FS, { thumbs: 0, hero_a: 1, hero_b: 2, atlas: 3 });
		this.glass = this.program("glass", GLASS_VS, GLASS_FS, { sharp: 4, soft: 5 });
		this.blur = this.program("blur", BLUR_VS, BLUR_FS, { src: 6 });
		this.texel = gl.getUniformLocation(this.blur, "texel");
		this.present = this.program("present", BLUR_VS, PRESENT_FS, { frame: 6 });

		this.globals = gl.createBuffer();
		gl.bindBuffer(gl.UNIFORM_BUFFER, this.globals);
		gl.bufferData(gl.UNIFORM_BUFFER, 144, gl.DYNAMIC_DRAW);
		gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.globals);

		this.empty = gl.createVertexArray();
		this.shapeBuf = this.instances(6);
		this.glassBuf = this.instances(7);

		this.thumbs = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.thumbs);
		gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 4, gl.RGBA8, THUMB, THUMB, thumbLayers);
		this.smooth(gl.TEXTURE_2D_ARRAY, true);
		this.heroes = [0, 1].map(() => {
			const t = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, t);
			gl.texStorage2D(gl.TEXTURE_2D, HERO_MIPS, gl.RGBA8, HERO, HERO);
			this.smooth(gl.TEXTURE_2D, true);
			return t;
		});
		this.video = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, this.video);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
		this.smooth(gl.TEXTURE_2D, true);
		this.text = new TextEngine(gl);
	}

	/** Takes over the current picture of a playing video. */
	uploadVideo(video) {
		const gl = this.gl;
		gl.activeTexture(gl.TEXTURE7);
		gl.bindTexture(gl.TEXTURE_2D, this.video);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, video);
		gl.generateMipmap(gl.TEXTURE_2D);
		this.videoRatio = video.videoWidth / Math.max(video.videoHeight, 1);
	}

	program(name, vs, fs, samplers = {}) {
		const gl = this.gl;
		const p = gl.createProgram();
		const shaders = [
			[gl.VERTEX_SHADER, vs],
			[gl.FRAGMENT_SHADER, fs],
		].map(([type, source]) => {
			const sh = gl.createShader(type);
			gl.shaderSource(sh, source);
			gl.compileShader(sh);
			gl.attachShader(p, sh);
			return sh;
		});
		gl.linkProgram(p);
		if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
			const why = shaders.map((sh) => gl.getShaderInfoLog(sh)).join("\n") + gl.getProgramInfoLog(p);
			throw new Error(`Shader ${name} did not build: ${why}`);
		}
		shaders.forEach((sh) => gl.deleteShader(sh));
		const block = gl.getUniformBlockIndex(p, "Globals");
		if (block !== gl.INVALID_INDEX) gl.uniformBlockBinding(p, block, 0);
		gl.useProgram(p);
		for (const [sampler, unit] of Object.entries(samplers)) gl.uniform1i(gl.getUniformLocation(p, sampler), unit);
		return p;
	}

	smooth(target, mips) {
		const gl = this.gl;
		gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
		gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	}

	instances(vectors) {
		const gl = this.gl;
		const vao = gl.createVertexArray();
		const buffer = gl.createBuffer();
		gl.bindVertexArray(vao);
		gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
		for (let i = 0; i < vectors; i++) {
			gl.enableVertexAttribArray(i);
			gl.vertexAttribDivisor(i, 1);
		}
		gl.bindVertexArray(null);
		return { vao, buffer, vectors, data: new Float32Array(1024) };
	}

	resize(w, h) {
		if (w === this.size[0] && h === this.size[1]) return;
		const gl = this.gl;
		for (const t of this.targets ?? []) gl.deleteTexture(t);
		for (const f of this.buffers ?? []) gl.deleteFramebuffer(f);
		this.size = [w, h];
		this.canvas.width = w;
		this.canvas.height = h;
		const make = (tw, th, mips) => {
			const t = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, t);
			gl.texStorage2D(gl.TEXTURE_2D, mips, gl.RGBA8, tw, th);
			this.smooth(gl.TEXTURE_2D, mips > 1);
			return t;
		};
		const attach = (t, level) => {
			const f = gl.createFramebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, f);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, level);
			return f;
		};
		gl.activeTexture(gl.TEXTURE7);
		this.frameTex = make(w, h, 1);
		this.behindTex = make(w, h, 1);
		this.half = [Math.max(w >> 1, 1), Math.max(h >> 1, 1)];
		this.mips = Math.min(BLUR_LEVELS, Math.floor(Math.log2(Math.min(...this.half))) + 1);
		this.blurTex = make(this.half[0], this.half[1], this.mips);
		this.frameFb = attach(this.frameTex, 0);
		this.behindFb = attach(this.behindTex, 0);
		this.blurFb = Array.from({ length: this.mips }, (_, i) => attach(this.blurTex, i));
		this.targets = [this.frameTex, this.behindTex, this.blurTex];
		this.buffers = [this.frameFb, this.behindFb, ...this.blurFb];
	}

	upload(target, texture, layer, size, mips) {
		const gl = this.gl;
		gl.activeTexture(gl.TEXTURE7);
		gl.bindTexture(target, texture);
		mips.forEach((data, i) => {
			const s = size >> i;
			if (target === gl.TEXTURE_2D_ARRAY) gl.texSubImage3D(target, i, 0, 0, layer, s, s, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
			else gl.texSubImage2D(target, i, 0, 0, s, s, gl.RGBA, gl.UNSIGNED_BYTE, data);
		});
	}
	uploadThumb(layer, mips) {
		this.upload(this.gl.TEXTURE_2D_ARRAY, this.thumbs, layer, THUMB, mips);
	}
	uploadHero(slot, mips) {
		this.upload(this.gl.TEXTURE_2D, this.heroes[slot], 0, HERO, mips);
	}

	bind(unit, target, texture) {
		const gl = this.gl;
		gl.activeTexture(gl.TEXTURE0 + unit);
		gl.bindTexture(target, texture);
	}

	/** Copies all draw lists into one buffer and returns where each one starts. */
	fill(target, lists) {
		const gl = this.gl;
		const total = lists.reduce((n, l) => n + l.n, 0);
		if (target.data.length < total) target.data = new Float32Array(total * 2);
		let at = 0;
		const starts = lists.map((l) => {
			target.data.set(l.a.subarray(0, l.n), at);
			at += l.n;
			return at - l.n;
		});
		gl.bindBuffer(gl.ARRAY_BUFFER, target.buffer);
		gl.bufferData(gl.ARRAY_BUFFER, target.data, gl.STREAM_DRAW, 0, Math.max(total, 1));
		return starts;
	}

	draw(target, program, start, count) {
		if (!count) return;
		const gl = this.gl;
		const stride = target.vectors * 16;
		gl.useProgram(program);
		gl.bindVertexArray(target.vao);
		gl.bindBuffer(gl.ARRAY_BUFFER, target.buffer);
		for (let i = 0; i < target.vectors; i++) gl.vertexAttribPointer(i, 4, gl.FLOAT, false, stride, start * 4 + i * 16);
		gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count / (target.vectors * 4));
	}

	snapshot() {
		const gl = this.gl;
		const [w, h] = this.size;
		gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.frameFb);
		gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.behindFb);
		gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
		gl.disable(gl.BLEND);
		gl.useProgram(this.blur);
		gl.bindVertexArray(this.empty);
		this.bind(5, gl.TEXTURE_2D, null);
		let [sw, sh] = [w, h];
		for (let i = 0; i < this.mips; i++) {
			this.bind(6, gl.TEXTURE_2D, i ? this.blurTex : this.behindTex);
			if (i) {
				// Reading one level while drawing into the next is only allowed when no other level is visible.
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, i - 1);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, i - 1);
			}
			gl.uniform2f(this.texel, 1 / sw, 1 / sh);
			sw = Math.max(this.half[0] >> i, 1);
			sh = Math.max(this.half[1] >> i, 1);
			gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFb[i]);
			gl.viewport(0, 0, sw, sh);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
		}
		this.bind(5, gl.TEXTURE_2D, this.blurTex);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, this.mips - 1);
		this.bind(4, gl.TEXTURE_2D, this.behindTex);
		gl.enable(gl.BLEND);
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.frameFb);
		gl.viewport(0, 0, w, h);
	}

	render(globals, levels) {
		const gl = this.gl;
		const [w, h] = this.size;
		gl.bindBuffer(gl.UNIFORM_BUFFER, this.globals);
		gl.bufferSubData(gl.UNIFORM_BUFFER, 0, globals);
		const shapeStarts = this.fill(this.shapeBuf, levels.flatMap((l) => [l.shapes, l.texts]));
		const glassStarts = this.fill(this.glassBuf, levels.map((l) => l.glass));

		// Nothing that is drawn into may stay bound for reading.
		this.bind(6, gl.TEXTURE_2D, null);
		this.bind(7, gl.TEXTURE_2D, null);
		this.bind(4, gl.TEXTURE_2D, null);
		this.bind(5, gl.TEXTURE_2D, null);
		this.bind(0, gl.TEXTURE_2D_ARRAY, this.thumbs);
		this.bind(1, gl.TEXTURE_2D, this.heroes[0]);
		this.bind(2, gl.TEXTURE_2D, this.heroes[1]);
		this.bind(3, gl.TEXTURE_2D_ARRAY, this.text.texture);
		this.bind(8, gl.TEXTURE_2D, this.video);

		gl.bindFramebuffer(gl.FRAMEBUFFER, this.frameFb);
		gl.viewport(0, 0, w, h);
		gl.disable(gl.BLEND);
		gl.useProgram(this.ambient);
		gl.uniform1f(this.ratio, this.videoRatio);
		gl.bindVertexArray(this.empty);
		gl.drawArrays(gl.TRIANGLES, 0, 6);
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
		levels.forEach((level, i) => {
			if (level.glass.n) {
				this.snapshot();
				this.draw(this.glassBuf, this.glass, glassStarts[i], level.glass.n);
			}
			this.draw(this.shapeBuf, this.shapes, shapeStarts[i * 2], level.shapes.n + level.texts.n);
		});

		gl.disable(gl.BLEND);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, w, h);
		gl.useProgram(this.present);
		gl.bindVertexArray(this.empty);
		this.bind(6, gl.TEXTURE_2D, this.frameTex);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
	}
}

// ---------------------------------------------------------------- artwork

const luma = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
const saturation = (c) => {
	const hi = Math.max(...c);
	return hi <= 0 ? 0 : (hi - Math.min(...c)) / hi;
};
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

function atLuma(c, lo, hi) {
	const l = Math.max(luma(c), 0.004);
	const want = clamp(l, lo, hi);
	const clipped = c.map((v) => Math.min((v * want) / l, 1));
	// Whatever clipping took away is added back as white, so the target brightness is still reached.
	const missing = Math.max(want - luma(clipped), 0);
	return clipped.map((v) => Math.min(v + missing, 1));
}

const DEFAULT_PALETTE = {
	colors: [[0.1, 0.02, 0.05], [0.42, 0.05, 0.11], [0.16, 0.06, 0.2], [0.8, 0.22, 0.22]],
	accent: [1.0, 0.25, 0.32],
};

/** Four distinct, prominent colors, favoring saturated ones, plus a readable accent. */
function palette(px, size) {
	const bins = new Map();
	const step = Math.max(Math.floor(size / 48), 1);
	for (let y = 0; y < size; y += step) {
		for (let x = 0; x < size; x += step) {
			const i = (y * size + x) * 4;
			const key = ((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4);
			let bin = bins.get(key);
			if (!bin) bins.set(key, (bin = [0, 0, 0, 0]));
			bin[0] += px[i] / 255;
			bin[1] += px[i + 1] / 255;
			bin[2] += px[i + 2] / 255;
			bin[3]++;
		}
	}
	const found = [...bins.values()].map((b) => {
		const c = [b[0] / b[3], b[1] / b[3], b[2] / b[3]];
		return [c, Math.sqrt(b[3]) * (0.25 + saturation(c)) * (0.35 + Math.sqrt(luma(c)))];
	});
	found.sort((a, b) => b[1] - a[1] || a[0][0] - b[0][0]);
	const picked = [];
	for (const threshold of [0.32, 0.18, 0.08]) {
		for (const [c] of found) {
			if (picked.length === 4) break;
			if (picked.every((p) => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) > threshold)) picked.push(c);
		}
	}
	const first = picked[0] ?? [0.2, 0.2, 0.22];
	while (picked.length < 4) {
		const k = 0.55 + 0.35 * picked.length;
		picked.push(first.map((v) => Math.min(v * k, 1)));
	}
	const accent = picked.reduce((a, b) => (saturation(b) >= saturation(a) ? b : a));
	const colors = [...picked].sort((a, b) => luma(a) - luma(b));
	return { colors: colors.map((c) => atLuma(c, 0.05, 0.62)), accent: atLuma(accent, 0.42, 0.75) };
}

function halve(src, size) {
	const s = size >> 1;
	const out = new Uint8Array(s * s * 4);
	for (let y = 0; y < s; y++) {
		for (let x = 0; x < s; x++) {
			const a = (y * 2 * size + x * 2) * 4;
			const b = a + size * 4;
			const o = (y * s + x) * 4;
			for (let i = 0; i < 4; i++) out[o + i] = (src[a + i] + src[a + 4 + i] + src[b + i] + src[b + 4 + i] + 2) >> 2;
		}
	}
	return out;
}

/** Downloads covers, a few at a time, and prepares their smaller versions and colors. */
class ArtLoader {
	constructor(read) {
		this.read = read;
		this.waiting = [];
		this.busy = 0;
		this.canvas = document.createElement("canvas");
		this.ctx = this.canvas.getContext("2d", { willReadFrequently: true });
	}

	load(url, size) {
		return new Promise((done) => {
			this.waiting.push({ url, size, done });
			this.pump();
		});
	}

	async pump() {
		if (this.busy >= 6 || !this.waiting.length) return;
		// Newest first: what is on screen now matters more than what was scrolled past.
		const { url, size, done } = this.waiting.pop();
		this.busy++;
		let art = null;
		try {
			art = this.finish(await this.read(url), size);
		} catch (e) {
			console.debug("[airglass] cover not loaded", url, e);
		}
		this.busy--;
		done(art);
		this.pump();
	}

	finish(image, size) {
		const side = Math.min(image.width, image.height);
		if (this.canvas.width !== size) this.canvas.width = this.canvas.height = size;
		this.ctx.imageSmoothingQuality = "high";
		this.ctx.clearRect(0, 0, size, size);
		this.ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size);
		image.close?.();
		const first = new Uint8Array(this.ctx.getImageData(0, 0, size, size).data.buffer);
		const mips = [first];
		for (let i = 1; i < (size === HERO ? HERO_MIPS : 4); i++) mips.push(halve(mips[i - 1], size >> (i - 1)));
		return { mips, palette: palette(first, size) };
	}
}

// A small immediate-mode toolkit: layout helpers, springs, input, glass
// panels and widgets. The interface is rebuilt only when something changed, so an idle window costs nothing.

// Drawing levels, back to front. Glass on a level refracts everything on the levels below.
const CONTENT = 0;
const CHROME = 1;
const PANEL = 2;
const TOP = 3;

const icon = {
	HOME: "\uE80F",
	SEARCH: "\uE721",
	LIBRARY: "\uE8F1",
	HEART: "\uEB51",
	HEART_FULL: "\uEB52",
	RECENT: "\uE81C",
	PLAYLISTS: "\uE8FD",
	SETTINGS: "\uE713",
	SHUFFLE: "\uE8B1",
	REPEAT: "\uE8EE",
	REPEAT_ONE: "\uE8ED",
	VOLUME: ["\uE74F", "\uE993", "\uE994", "\uE995"],
	QUEUE: "\uE90B",
	LYRICS: "\uE8BD",
	DEVICES: "\uE7F5",
	EXPAND: "\uE70E",
	COLLAPSE: "\uE70D",
	FULLSCREEN: "\uE740",
	MINI: "\uE8A7",
	MINIMIZE: "\uE921",
	MAXIMIZE: "\uE922",
	RESTORE: "\uE923",
	CLOSE: "\uE8BB",
	BACK: "\uE72B",
	FORWARD: "\uE72A",
	ADD: "\uE710",
	MORE: "\uE712",
	REMOVE: "\uE711",
	GAMING: "\uE7FC",
	EDIT: "\uE70F",
	PERSON: "\uE77B",
	ALBUM: "\uE93C",
	POWER: "\uE7E8",
	DOWNLOAD: "\uE896",
	CHECK: "\uE73E",
	TRASH: "\uE74D",
	OPEN: "\uE8A7",
	PALETTE: "\uE790",
	PLUGINS: "\uEA86",
};

class Rect {
	constructor(x, y, w, h) {
		this.x = x;
		this.y = y;
		this.w = w;
		this.h = h;
	}
	get right() {
		return this.x + this.w;
	}
	get bottom() {
		return this.y + this.h;
	}
	get cx() {
		return this.x + this.w * 0.5;
	}
	get cy() {
		return this.y + this.h * 0.5;
	}
	has(p) {
		return p[0] >= this.x && p[0] < this.x + this.w && p[1] >= this.y && p[1] < this.y + this.h;
	}
	inset(d) {
		return new Rect(this.x + d, this.y + d, Math.max(this.w - 2 * d, 0), Math.max(this.h - 2 * d, 0));
	}
	moved(dx, dy) {
		return new Rect(this.x + dx, this.y + dy, this.w, this.h);
	}
	meet(o) {
		const x = Math.max(this.x, o.x);
		const y = Math.max(this.y, o.y);
		return new Rect(x, y, Math.max(Math.min(this.right, o.right) - x, 0), Math.max(Math.min(this.bottom, o.bottom) - y, 0));
	}
	mix(o, t) {
		const m = (a, b) => a + (b - a) * t;
		return new Rect(m(this.x, o.x), m(this.y, o.y), m(this.w, o.w), m(this.h, o.h));
	}
	centered(w, h) {
		return new Rect(this.x + (this.w - w) * 0.5, this.y + (this.h - h) * 0.5, w, h);
	}
}
const rect = (x, y, w, h) => new Rect(x, y, w, h);
const EVERYWHERE = rect(-1e5, -1e5, 2e5, 2e5);

const alpha = (c, a) => [c[0], c[1], c[2], c[3] * a];
const opaque = (c) => [c[0], c[1], c[2], 1];
const mixColor = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
const NONE = [0, 0, 0, 0];
const WHITE = [1, 1, 1, 1];

function makeTheme(dark, accent) {
	const ink = (a) => (dark ? [1, 1, 1, a] : [0.07, 0.05, 0.08, a]);
	return {
		dark,
		text: ink(0.96),
		dim: ink(dark ? 0.66 : 0.7),
		faint: ink(dark ? 0.42 : 0.5),
		accent: opaque(accent),
		onAccent: luma(accent) > 0.5 ? [0.06, 0.02, 0.03, 1] : [1, 1, 1, 1],
		fill: ink(0.075),
		fillHover: ink(0.15),
		base: dark ? [0.035, 0.03, 0.045, 1] : [0.95, 0.94, 0.955, 1],
		glass: dark ? [0.05, 0.045, 0.07] : [0.98, 0.98, 1],
	};
}

class TextEdit {
	constructor(text = "") {
		this.set(text);
	}
	set(s) {
		this.text = s;
		this.caret = s.length;
		this.all = false;
	}
	insert(s) {
		const clean = Array.from(s.replace(/[\u0000-\u001f\u007f]/g, "")).slice(0, 20000).join("");
		if (!clean) return;
		this.dropSelection();
		this.text = this.text.slice(0, this.caret) + clean + this.text.slice(this.caret);
		this.caret += clean.length;
	}
	dropSelection() {
		if (this.all) this.set("");
	}
	/** Applies one key. Returns true when the text changed. */
	key(k) {
		const before = this.text;
		const left = Array.from(this.text.slice(0, this.caret)).pop()?.length ?? 0;
		const right = Array.from(this.text.slice(this.caret))[0]?.length ?? 0;
		if (k.text !== undefined) this.insert(k.text);
		else if (k.name === "SelectAll") this.all = this.text !== "";
		else if ((k.name === "Backspace" || k.name === "Delete") && this.all) this.dropSelection();
		else if (k.name === "Backspace") {
			this.text = this.text.slice(0, this.caret - left) + this.text.slice(this.caret);
			this.caret -= left;
		} else if (k.name === "Delete") this.text = this.text.slice(0, this.caret) + this.text.slice(this.caret + right);
		else if (k.name === "ArrowLeft") [this.caret, this.all] = [this.caret - left, false];
		else if (k.name === "ArrowRight") [this.caret, this.all] = [this.caret + right, false];
		else if (k.name === "Home") [this.caret, this.all] = [0, false];
		else if (k.name === "End") [this.caret, this.all] = [this.text.length, false];
		return before !== this.text;
	}
}

class Ui {
	constructor(gpu, opts = DEFAULTS) {
		this.gpu = gpu;
		this.opts = opts;
		this.theme = makeTheme(opts.dark, opts.accent);
		this.levels = [0, 1, 2, 3].map(() => new Level());
		this.level = CONTENT;
		this.input = { mouse: [0, 0], inside: false, down: false, pressed: false, released: false, right: false, wheel: 0, keys: [] };
		this.size = [1, 1];
		this.scale = 1;
		this.dt = 0;
		this.now = 0;
		this.cursor = "default";
		this.animating = false;
		/** Something drifts slowly; a lower frame rate is enough. */
		this.drifting = false;
		this.grip = null;
		this.alpha = 1;
		this.clip = EVERYWHERE;
		this.frame = 0;
		this.active = null;
		this.focus = null;
		this.showFocus = false;
		this.nav = [];
		this.enter = false;
		this.covers = [];
		this.coversBefore = [];
		this.springs = new Map();
		this.scrolls = new Map();
		this.art = new Map();
		this.palettes = new Map();
		this.artWanted = [];
	}

	begin(dt, now, scale, size) {
		this.frame++;
		this.dt = dt;
		this.now = now;
		this.scale = scale;
		this.size = size;
		this.animating = false;
		this.drifting = false;
		this.alpha = 1;
		this.level = CONTENT;
		this.cursor = "default";
		this.clip = EVERYWHERE;
		this.levels.forEach((l) => l.clear());
		this.coversBefore = this.covers;
		this.covers = [];
		if (this.input.pressed || this.input.right) {
			this.showFocus = false;
			this.focus = null;
		}
		this.navigate();
	}

	/** Tab and arrow keys move focus between the controls drawn last frame. */
	navigate() {
		let nav = this.nav;
		this.nav = [];
		this.enter = false;
		if (!nav.length) return;
		// While a panel is open, focus stays inside it.
		const top = nav.reduce((m, n) => Math.max(m, n[0]), 0);
		if (top >= PANEL) nav = nav.filter((n) => n[0] >= PANEL);
		const here = nav.findIndex((n) => n[1] === this.focus);
		const grip = this.grip !== null && this.grip === this.focus;
		this.grip = null;
		this.input.keys = this.input.keys.filter((k) => {
			let to = -1;
			if (grip && (k.name === "ArrowLeft" || k.name === "ArrowRight")) return true;
			if (k.name === "Tab") {
				const n = nav.length;
				to = here < 0 ? (k.back ? n - 1 : 0) : (here + (k.back ? n - 1 : 1)) % n;
			} else if (k.name?.startsWith("Arrow") && this.showFocus && here >= 0) {
				const from = nav[here][2];
				let best = Infinity;
				nav.forEach((n, i) => {
					const dx = n[2].cx - from.cx;
					const dy = n[2].cy - from.cy;
					const [along, across] = {
						ArrowUp: [-dy, dx],
						ArrowDown: [dy, dx],
						ArrowLeft: [-dx, dy],
						ArrowRight: [dx, dy],
					}[k.name];
					const score = along + Math.abs(across) * 2.5;
					if (along > 2 && score < best) [best, to] = [score, i];
				});
			} else if (k.name === "Enter" && this.showFocus && here >= 0) {
				this.enter = true;
				return false;
			} else return true;
			if (to < 0) return true;
			this.focus = nav[to][1];
			this.showFocus = true;
			return false;
		});
	}

	end() {
		const i = this.input;
		if (i.released) this.active = null;
		i.pressed = i.released = i.right = false;
		i.wheel = 0;
		i.keys.length = 0;
		if (this.springs.size > 600) {
			for (const [k, s] of this.springs) if (s.seen < this.frame - 240) this.springs.delete(k);
		}
	}

	// ---- motion ----

	get still() {
		return this.opts.reducedMotion;
	}

	/** Moves toward `target` like a damped spring. `bounce` 0 settles without overshoot, 1 is lively. */
	spring(key, target, speed, bounce) {
		let s = this.springs.get(key);
		if (!s) this.springs.set(key, (s = { value: target, velocity: 0, seen: 0 }));
		s.seen = this.frame;
		if (this.still) {
			s.value = target;
			s.velocity = 0;
			return target;
		}
		const dt = this.dt * this.opts.motionSpeed;
		const k = speed * speed;
		const c = 2 * speed * (1 - 0.62 * bounce);
		const steps = clamp(Math.ceil(dt * speed * 2), 1, 32);
		const h = dt / steps;
		for (let i = 0; i < steps; i++) {
			s.velocity += (k * (target - s.value) - c * s.velocity) * h;
			s.value += s.velocity * h;
		}
		const near = 0.0015 * Math.max(Math.abs(target), 1);
		if (Math.abs(s.value - target) < near && Math.abs(s.velocity) < near * speed) {
			s.value = target;
			s.velocity = 0;
		} else this.animating = true;
		return s.value;
	}
	setSpring(key, value) {
		this.springs.set(key, { value, velocity: 0, seen: this.frame });
	}
	velocity(key) {
		return this.springs.get(key)?.velocity ?? 0;
	}

	// ---- input ----

	/** Marks an area so that things on lower levels ignore the pointer there. */
	cover(r) {
		this.covers.push([this.level, r]);
	}
	mouseFree(r) {
		const m = this.input.mouse;
		return this.input.inside && r.has(m) && this.clip.has(m) && !this.coversBefore.some(([l, c]) => l > this.level && c.has(m));
	}
	hit(key, r) {
		const seen = r.meet(this.clip);
		if (seen.w > 4 && seen.h > 4) this.nav.push([this.level, key, r]);
		const over = this.mouseFree(r) && (this.active === null || this.active === key);
		if (over && this.input.pressed) this.active = key;
		const held = this.active === key && this.input.down;
		const focused = this.showFocus && this.focus === key;
		const clicked = (over && this.input.released && this.active === key) || (focused && this.enter);
		if (over) this.cursor = "pointer";
		if (focused) this.stroke(r.inset(-3), 12, 2, this.theme.accent);
		const glow = this.spring(`${key}~g`, over || focused ? 1 : 0, 22, 0);
		const press = this.spring(`${key}~p`, held && over ? 1 : 0, 26, 0.75);
		return { hover: over, clicked, right: over && this.input.right, glow, press };
	}
	dragging(key) {
		return this.active === key && this.input.down;
	}
	/** Takes a key press if it is waiting. */
	take(name) {
		const at = this.input.keys.findIndex((k) => k.name === name);
		if (at >= 0) this.input.keys.splice(at, 1);
		return at >= 0;
	}

	// ---- drawing ----

	clipPx() {
		const c = this.clip;
		const s = this.scale;
		return [c.x * s, c.y * s, c.right * s, c.bottom * s];
	}
	clipped(r, body) {
		const before = this.clip;
		this.clip = before.meet(r);
		const out = body();
		this.clip = before;
		return out;
	}
	on(level, body) {
		const before = [this.level, this.clip];
		this.level = level;
		this.clip = EVERYWHERE;
		const out = body();
		[this.level, this.clip] = before;
		return out;
	}
	faded(a, body) {
		const before = this.alpha;
		this.alpha *= clamp(a, 0, 1);
		const out = body();
		this.alpha = before;
		return out;
	}

	shape(r, radius, kind, soft, angle, c0, c1, e0 = 0, e1 = 0, e2 = 0) {
		const grow = soft * 1.2 + 2;
		const c = this.clip;
		const a = this.alpha;
		if (
			a <= 0.003 ||
			r.x - grow >= Math.min(c.right, this.size[0]) ||
			r.right + grow <= Math.max(c.x, 0) ||
			r.y - grow >= Math.min(c.bottom, this.size[1]) ||
			r.bottom + grow <= Math.max(c.y, 0)
		)
			return;
		const list = this.levels[this.level].shapes;
		const i = list.room(SHAPE_FLOATS);
		const f = list.a;
		const s = this.scale;
		f[i] = r.x * s;
		f[i + 1] = r.y * s;
		f[i + 2] = r.w * s;
		f[i + 3] = r.h * s;
		f[i + 4] = c.x * s;
		f[i + 5] = c.y * s;
		f[i + 6] = c.right * s;
		f[i + 7] = c.bottom * s;
		f[i + 8] = c0[0];
		f[i + 9] = c0[1];
		f[i + 10] = c0[2];
		f[i + 11] = c0[3] * a;
		f[i + 12] = c1[0];
		f[i + 13] = c1[1];
		f[i + 14] = c1[2];
		f[i + 15] = c1[3] * a;
		f[i + 16] = radius * s;
		f[i + 17] = soft * s;
		f[i + 18] = kind;
		f[i + 19] = angle;
		f[i + 20] = e0;
		f[i + 21] = e1;
		f[i + 22] = e2;
		f[i + 23] = 0;
	}
	fill(r, radius, c) {
		if (c[3] > 0.002) this.shape(r, radius, 0, 0, 0, c, c);
	}
	/** Two-color fill; the angle is in radians, 0 is left to right. */
	gradient(r, radius, angle, from, to) {
		this.shape(r, radius, 0, 0, angle, from, to);
	}
	shadow(r, radius, soft, c) {
		this.shape(r, radius, 1, soft, 0, c, c);
	}
	stroke(r, radius, width, c) {
		this.shape(r, radius, 4, 0, 0, c, c, width * this.scale);
	}
	arc(r, start, sweep, width, c) {
		this.shape(r, 0, 7, 0, 0, c, c, start, sweep, width * this.scale);
	}
	/** Morphs between a play triangle (0) and pause bars (1). */
	playPause(r, morph, c) {
		if (c[3] > 0.002) this.shape(r, 0, 5, 0, 0, c, c, clamp(morph, 0, 1));
	}
	skip(r, forward, c) {
		this.shape(r, 0, 6, 0, 0, c, c, forward ? 1 : -1);
	}
	spinner(r, c) {
		this.animating = true;
		this.arc(r, (this.now * 5) % (Math.PI * 2), 4.2, 2.5, c);
	}

	glass(r, g = {}) {
		const o = this.opts;
		const s = this.scale;
		const { radius = 26, tint = 1, shadow = 0.34, frost = 1, opacity = 1, press, stretch = [0, 0], joined } = g;
		const small = Math.min(Math.min(r.w, r.h) * 0.5, 60);
		const bevel = Math.min(8 + 34 * o.thickness, small * 0.9);
		const lively = o.elastic && !o.reducedMotion;
		const c = this.theme.glass;
		const list = this.levels[this.level].glass;
		const i = list.room(GLASS_FLOATS);
		const depth = (4 + 34 * o.refraction) * Math.min(o.refraction, 0.2) * 5 * s * clamp(bevel / 24, 0.35, 1.4);
		const j = joined?.[0];
		list.a.set(
			[
				r.x * s, r.y * s, r.w * s, r.h * s,
				j ? j.x * s : 0, j ? j.y * s : 0, j ? j.w * s : 0, j ? j.h * s : 0,
				c[0], c[1], c[2], clamp(o.tint * tint, 0, 0.95),
				radius * s, (joined?.[1] ?? 0) * s, (joined?.[2] ?? 0) * s, bevel * s,
				depth, o.dispersion * 0.55, (1 + 88 * o.blur * o.blur) * frost * s, o.glint * 1.5,
				press && lively ? press[0][0] * s : 0, press && lively ? press[0][1] * s : 0, press && lively ? press[1] * s : 0, opacity * this.alpha,
				lively ? stretch[0] : 0, lively ? stretch[1] : 0, 1.35, shadow,
			],
			i,
		);
		this.cover(r);
	}

	// ---- text ----

	text(s, x, y, size, face, c) {
		return this.textIn(s, rect(x, y, Infinity, 0), size, face, c)[0];
	}
	/** Text inside a box: `align` 0 left, 1 center, 2 right. Longer text ends in an ellipsis. Returns its size. */
	textIn(s, r, size, face, c, align = 0, lines = 1) {
		if (!s || r.w < 1) return [0, 0];
		const line = size * 1.32;
		const k = this.scale;
		if (r.y > Math.min(this.clip.bottom, this.size[1]) || r.y + line * lines < Math.max(this.clip.y, -line) || this.alpha <= 0.003)
			return [Math.min(r.w, 1e4), line];
		const l = this.gpu.text.layout(s, size * k, face, r.w * k, lines);
		if (c[3] * this.alpha > 0.002)
			this.gpu.text.place(this.levels[this.level].texts, l, Math.round(r.x * k), Math.round(r.y * k), r.w * k, align, c, this.alpha, this.clipPx());
		return [l.w / k, l.h / k];
	}
	/** Height that text will take, without drawing it. */
	measure(s, size, face, width, lines) {
		return this.gpu.text.layout(s, size * this.scale, face, width * this.scale, lines).h / this.scale;
	}
	width(s, size, face) {
		return s ? this.gpu.text.lineWidth(s, face, Math.round(size * this.scale * 8)) / this.scale : 0;
	}
	/** One piece of a lyric line. `fill` is how far the light has come, `down` lets it run from top to bottom. */
	lyric(text, size, x, y, c, { scale = 1, blur = 0, glow = 0, fill = 1, bright = 1, dim = 1, down = false }) {
		if (!text.trim() || this.alpha <= 0.003) return;
		const k = this.scale;
		const size8 = Math.round(size * k * 8);
		const t = this.gpu.text;
		const run = t.raster(text, "lyric", size8, Math.round((size8 / 8) * 1.32), t.lineWidth(text, "lyric", size8));
		const list = this.levels[this.level].texts;
		const i = list.room(SHAPE_FLOATS);
		const w = run.w * scale;
		const h = run.h * scale;
		const left = x * k - run.pad - (w - run.w) / 2;
		const top = y * k - run.pad - (h - run.h) / 2;
		list.a.set([left, top, w, h, ...this.clipPx(), c[0], c[1], c[2], this.alpha, bright, dim, fill, down ? -run.pad : run.pad], i);
		list.a.set([blur * k, (0.12 + 0.24 * glow) * size * k, 9, glow, run.x, run.y, run.layer, scale], i + 16);
	}
	/** One of the pictures in PATHS, in one color. */
	path(name, x, y, size, c) {
		if (this.alpha <= 0.003) return;
		const px = Math.round(size * this.scale);
		const l = { rows: [name], widths: [px], size8: px * 8, face: "path", height: px };
		this.gpu.text.place(this.levels[this.level].texts, l, Math.round(x * this.scale), Math.round(y * this.scale), px, 0, c, this.alpha, this.clipPx());
	}
	icon(glyph, r, size, c) {
		this.textIn(glyph, r.centered(size * 2, size * 1.32), size, "icon", c, 1);
	}

	// ---- artwork ----

	artReady(url, art) {
		if (!art) {
			this.art.set(url, { state: "missing" });
			return;
		}
		const used = new Set();
		let oldest = null;
		for (const [key, a] of this.art) {
			if (a.state !== "ready") continue;
			used.add(a.layer);
			if (!oldest || a.used < oldest[1].used) oldest = [key, a];
		}
		let layer = 0;
		while (used.has(layer)) layer++;
		if (layer >= this.gpu.thumbLayers) {
			// Reuse the slot that has gone longest without being drawn.
			layer = oldest[1].layer;
			this.art.delete(oldest[0]);
			this.palettes.delete(oldest[0]);
		}
		this.gpu.uploadThumb(layer, art.mips);
		this.art.set(url, { state: "ready", layer, since: this.now, used: this.frame });
		this.palettes.set(url, art.palette);
	}
	coverArt(url, r, radius, zoom, glyph) {
		const c = this.clip;
		if (
			this.alpha <= 0.003 || r.x >= Math.min(c.right, this.size[0]) || r.right <= Math.max(c.x, 0) ||
			r.y >= Math.min(c.bottom, this.size[1]) || r.bottom <= Math.max(c.y, 0)
		)
			return;
		const empty = this.theme.dark ? [0.13, 0.12, 0.15, 1] : [0.84, 0.83, 0.86, 1];
		let a = null;
		if (url) {
			a = this.art.get(url);
			if (!a) {
				this.art.set(url, { state: "waiting" });
				this.artWanted.push(url);
			}
		}
		if (a?.state === "ready") {
			a.used = this.frame;
			const t = this.still ? 1 : clamp((this.now - a.since) * 4.5, 0, 1);
			if (t < 1) this.animating = true;
			this.shape(r, radius, 2, 0, 0, WHITE, empty, a.layer, zoom, t);
		} else {
			this.fill(r, radius, empty);
			this.icon(glyph, r, Math.min(r.w * 0.32, 54), this.theme.faint);
		}
	}
	hero(r, radius, zoom) {
		this.shape(r, radius, 3, 0, 0, WHITE, NONE, 0, zoom);
	}
	/** Artwork lives on the graphics card; after that was reset everything is requested again. */
	forgetArt() {
		this.art.clear();
		this.palettes.clear();
	}
	/** Artwork that failed to load is tried again on the next visit. */
	retryMissingArt() {
		for (const [k, a] of this.art) if (a.state === "missing") this.art.delete(k);
	}

	// ---- widgets ----

	/** Round icon button. Returns true when clicked. */
	iconButton(key, x, y, d, glyph, size, on = false) {
		const r = rect(x - d * 0.5, y - d * 0.5, d, d);
		const h = this.hit(key, r);
		const grow = 1 - 0.1 * h.press;
		this.fill(r.centered(d * grow, d * grow), d * 0.5, alpha(this.theme.fillHover, h.glow));
		const base = on ? this.theme.accent : this.theme.dim;
		this.icon(glyph, r, size * (1 + 0.06 * h.glow - 0.12 * h.press), mixColor(base, on ? base : this.theme.text, h.glow));
		if (on) this.fill(rect(x - 2, r.bottom - 5, 4, 4), 2, base);
		return h.clicked;
	}

	/** Pill button with a label. `strong` uses the accent color. Returns [clicked, width]. */
	button(key, x, y, label, glyph, strong) {
		const lead = glyph ? 24 : 0;
		const r = rect(x, y, this.width(label, 14, "semibold") + lead + 36, 38);
		const h = this.hit(key, r);
		const t = this.theme;
		const bg = strong
			? [...t.accent.slice(0, 3).map((v) => Math.min(v * (1 + 0.1 * h.glow), 1)), 1]
			: mixColor(t.fill, t.fillHover, 0.35 + 0.65 * h.glow);
		const fg = strong ? t.onAccent : t.text;
		this.fill(r.inset(1.5 * h.press - 0.8 * h.glow), 19, bg);
		if (glyph) this.icon(glyph, rect(r.x + 14, r.y, 20, r.h), 14, fg);
		this.text(label, r.x + 18 + lead, r.y + 9.5, 14, "semibold", fg);
		return [h.clicked, r.w];
	}

	/** Returns the new value while it is being changed, otherwise null. `wheel` lets the mouse wheel change it. */
	slider(key, r, value, thick, wheel = true) {
		const h = this.hit(key, rect(r.x - 6, r.y - 4, r.w + 12, r.h + 8));
		value = clamp(value, 0, 1);
		let out = null;
		if (this.dragging(key) || (h.hover && this.input.pressed)) {
			out = value = clamp((this.input.mouse[0] - r.x) / Math.max(r.w, 1), 0, 1);
		}
		if (wheel && h.hover && this.input.wheel) {
			out = value = clamp(value + Math.sign(this.input.wheel) * 0.04, 0, 1);
			this.input.wheel = 0;
		}
		if (this.showFocus && this.focus === key) {
			this.grip = key;
			for (const [k, d] of [["ArrowLeft", -0.05], ["ArrowRight", 0.05]]) {
				if (this.take(k)) out = value = clamp(value + d, 0, 1);
			}
		}
		const live = Math.max(h.glow, h.press);
		const t = thick * (1 + 0.5 * live);
		const y = r.cy;
		const c = this.theme.text;
		this.fill(rect(r.x, y - t * 0.5, r.w, t), t * 0.5, alpha(c, 0.2));
		this.fill(rect(r.x, y - t * 0.5, Math.max(r.w * value, t), t), t * 0.5, c);
		const k = 11 + 4 * live;
		const x = clamp(r.x + r.w * value, r.x, r.right);
		this.shadow(rect(x - k * 0.5, y - k * 0.5 + 1, k, k), k * 0.5, 4, [0, 0, 0, 0.35 * live]);
		this.fill(rect(x - k * 0.5, y - k * 0.5, k, k), k * 0.5, c);
		return out;
	}

	toggle(key, x, y, on) {
		const r = rect(x, y, 44, 26);
		const h = this.hit(key, r);
		const t = this.spring(`${key}~t`, on ? 1 : 0, 24, 0.45);
		this.fill(r, 13, mixColor(alpha(this.theme.text, 0.2), this.theme.accent, clamp(t, 0, 1)));
		const stretch = 6 * h.press;
		const kx = r.x + 3 + (18 - stretch) * t;
		this.shadow(rect(kx, r.y + 4, 20 + stretch, 20), 10, 4, [0, 0, 0, 0.3]);
		this.fill(rect(kx, r.y + 3, 20 + stretch, 20), 10, WHITE);
		return h.clicked;
	}

	/** Single-line text field. Returns true when the text changed. */
	textField(r, edit, hint, size, active) {
		if (this.mouseFree(r)) this.cursor = "text";
		let changed = false;
		if (active) {
			this.input.keys = this.input.keys.filter((k) => {
				if (["Enter", "Escape", "ArrowUp", "ArrowDown", "Tab", "PageUp", "PageDown"].includes(k.name)) return true;
				changed = edit.key(k) || changed;
				return false;
			});
		}
		const y = r.y + (r.h - size * 1.32) * 0.5;
		const c = this.theme;
		const caret = this.width(edit.text.slice(0, edit.caret), size, "regular");
		const shift = Math.max(caret - r.w + 8, 0);
		this.clipped(r, () => {
			if (!edit.text) this.text(hint, r.x, y, size, "regular", c.faint);
			else {
				if (edit.all) this.fill(rect(r.x - shift, y, this.width(edit.text, size, "regular"), size * 1.35), 4, alpha(c.accent, 0.45));
				this.text(edit.text, r.x - shift, y, size, "regular", c.text);
			}
			if (active) this.fill(rect(r.x + caret - shift, y + 1, 1.6, size * 1.25), 0.8, c.accent);
		});
		return changed;
	}

	/** Scrollable area. The body receives the scroll offset and returns the content height. */
	scroll(key, view, body) {
		let wheel = 0;
		if (this.mouseFree(view)) {
			wheel = this.input.wheel;
			this.input.wheel = 0;
		}
		let page = 0;
		if (this.level === CONTENT) {
			if (this.take("PageDown")) page += view.h * 0.8;
			if (this.take("PageUp")) page -= view.h * 0.8;
		}
		let s = this.scrolls.get(key);
		if (!s) this.scrolls.set(key, (s = { at: 0, target: 0 }));
		s.target += page - wheel;
		if (s.limit !== undefined) s.target = clamp(s.target, 0, s.limit);
		s.at += (s.target - s.at) * (this.still ? 1 : 1 - Math.exp(-this.dt * 16));
		if (Math.abs(s.target - s.at) < 0.3) s.at = s.target;
		else this.animating = true;
		const at = s.at;
		const height = this.clipped(view, () => body(at));
		const limit = Math.max(height - view.h, 0);
		s.limit = limit;
		let target = clamp(s.target, 0, limit);
		if (limit > 1) {
			// Pages run behind the window buttons and the player, their bar stays between the two.
			const track = this.level === CONTENT ? rect(view.x, view.y + 62, view.w, view.h - 174) : rect(view.x, view.y + 4, view.w, view.h - 8);
			const len = Math.max((track.h * view.h) / height, 36);
			const travel = track.h - len;
			const bar = rect(track.right - 9, track.y + travel * clamp(at / limit, 0, 1), 5, len);
			const barKey = `${key}~bar`;
			const over = this.mouseFree(rect(track.right - 14, track.y, 14, track.h));
			if (over && this.input.pressed && this.active === null) this.active = barKey;
			if (this.dragging(barKey)) target = clamp((this.input.mouse[1] - track.y - len * 0.5) / Math.max(travel, 1), 0, 1) * limit;
			const lit = this.spring(`${barKey}~g`, over || this.dragging(barKey) ? 0.5 : 0.16, 18, 0);
			this.fill(bar, 2.5, alpha(this.theme.text, lit));
		}
		if (s.target !== target) this.animating = true;
		s.target = target;
	}
	scrollTo(key, y, now) {
		let s = this.scrolls.get(key);
		if (!s) this.scrolls.set(key, (s = { at: 0, target: 0 }));
		s.target = y;
		s.limit = undefined;
		if (now) s.at = y;
	}
}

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

// Floating glass around the content: navigation, playback bar, side panels and window controls.
const GAP = 14;
const BAR = 88;
const NAV = [
	["home", icon.HOME, "Home"],
	["search", icon.SEARCH, "Search"],
	["library", icon.LIBRARY, "Your Library"],
	["liked", icon.HEART, "Liked Songs"],
	["recent", icon.RECENT, "Recently Played"],
	["playlists", icon.PLAYLISTS, "Playlists"],
	["plugins", icon.PLUGINS, "Plugins"],
];
/** Spotify's own menu (three dots) sits in the top left corner and cannot be moved, so this much is left free. */
const MENU_WIDTH = 46;
const MINI_CORNER = 30;

/** Windows centers its buttons in this height. The light theme cannot hide the dark box behind them, only shrink it. */
const captionHeight = (s) => (s.settings.dark ? 76 : 40);
const CAPTION_WIDTH = 135;

const chrome = {
	layout(ui, s) {
		const [w, h] = ui.size;
		const o = s.settings;
		const compact = o.compactSidebar || w < 1040;
		const sideW = ui.spring("side-width", compact ? 76 : 232, 18, 0.18);
		const bar = rect(GAP, h - GAP - BAR, w - 2 * GAP, BAR);
		const right = o.sidebarRight;
		// The window buttons keep their corner, so a right-hand sidebar starts below them.
		// In the light theme the menu dots sit higher, above the sidebar.
		const top = right ? 62 : this.hasMenuDots(s) && !o.dark ? 40 : GAP;
		const side = rect(right ? w - GAP - sideW : GAP, top, sideW, bar.y - 12 - top);
		const margin = w > 1300 ? 44 : 30;
		const x0 = right ? GAP + margin : side.right + margin;
		const x1 = right ? side.x - margin : w - GAP - margin;
		const area = rect(x0, 78, Math.max(x1 - x0, 200), Math.max(bar.y - 78, 100));
		return { area, side, bar };
	},

	hasMenuDots: (s) => s.nativeButtons && !s.fullscreen,
	menuGlass(ui, s) {
		ui.glass(rect(GAP, captionHeight(s) / 2 - 17, MENU_WIDTH, 34), { radius: 17, shadow: 0.14 });
	},

	/** `away` 0..1 slides everything off for the Now Playing view. */
	view(ui, s, f, away) {
		if (away > 0.995) return;
		ui.on(CHROME, () =>
			ui.faded(1 - away, () => {
				const dir = s.settings.sidebarRight ? 1 : -1;
				this.sidebar(ui, s, f.side.moved(dir * away * (f.side.w + 40), 0));
				this.history(ui, s, f);
				this.playbar(ui, s, f.bar.moved(0, away * (BAR + 40)));
			}),
		);
	},

	history(ui, s, f) {
		const besideDots = s.settings.sidebarRight && this.hasMenuDots(s);
		if (besideDots) this.menuGlass(ui, s);
		const r = rect(besideDots ? Math.max(f.area.x - 8, GAP + MENU_WIDTH + 8) : f.area.x - 8, GAP + 4, 80, 40);
		ui.glass(r, { radius: 20, shadow: 0.16 });
		[icon.BACK, icon.FORWARD].forEach((glyph, i) => {
			ui.faded((i ? s.forward : s.back).length ? 1 : 0.35, () => {
				if (ui.iconButton(`history/${i}`, r.x + 21 + 38 * i, r.y + 20, 34, glyph, 12.5)) {
					if (i) s.goForward();
					else s.goBack();
				}
			});
		});
		if (s.demo) {
			const d = rect(r.right + 10, r.y + 8, 58, 24);
			ui.fill(d, 12, ui.theme.accent);
			ui.textIn("DEMO", rect(d.x, d.y + 4, d.w, 0), 11.5, "bold", ui.theme.onAccent, 1);
		}
	},

	sidebar(ui, s, r) {
		ui.glass(r, { radius: 28 });
		const c = ui.theme;
		// 0 = icons only, 1 = labels fully visible.
		const open = clamp((r.w - 96) / 120, 0, 1);
		ui.clipped(r, () => {
			// The logo stands beside the menu dots, or makes way for them when the sidebar is narrow.
			const dots = this.hasMenuDots(s) && !s.settings.sidebarRight && s.settings.dark;
			const lx = r.x + (dots ? 46 : 22);
			ui.faded(dots ? open : 1, () => BRAND.draw(ui, lx, r.y + 8, 32));
			ui.faded(open, () => ui.text(BRAND.name, lx + 42, r.y + 11, 19, "bold", c.text));

			const top = r.y + 58;
			const step = 44;
			const settingsY = r.bottom - 56;
			const index = NAV.findIndex((n) => n[0] === s.route || (n[0] === "plugins" && s.route.startsWith("plugin/")));
			const selected = s.route === "settings" ? settingsY : index >= 0 ? top + index * step : null;
			const shown = ui.spring("nav-on", selected === null ? 0 : 1, 20, 0);
			if (selected !== null) s.navAt = selected - r.y;
			const to = s.navAt ?? 58;
			// The two edges chase the target at different speeds, so the pill stretches like a droplet.
			const a = ui.spring("nav-a", to, 15, 0.28);
			const b = ui.spring("nav-b", to, 25, 0.28);
			const pill = rect(r.x + 10, r.y + Math.min(a, b), r.w - 20, 40 + Math.abs(a - b));
			ui.faded(shown, () => {
				ui.fill(pill, 20, c.fillHover);
				ui.gradient(pill, 20, Math.PI / 2, alpha(c.text, 0.08), alpha(c.text, 0));
			});
			NAV.forEach(([route, glyph, label], i) => {
				this.nav(ui, s, rect(r.x + 10, top + i * step, r.w - 20, 40), route, glyph, label, open);
			});

			// Playlists, when there is room for names.
			const from = top + NAV.length * step + 12;
			const view = rect(r.x, from, r.w, settingsY - 16 - from);
			if (open > 0.02 && view.h > 60 && s.playlists.length) {
				ui.faded(open, () =>
					ui.scroll("side-lists", view, (at) => {
						const first = Math.max(Math.floor(at / 48), 0);
						const end = Math.min(s.playlists.length, first + Math.ceil(view.h / 48) + 1);
						for (let i = first; i < end; i++) {
							const p = s.playlists[i];
							const row = rect(r.x + 10, view.y - at + i * 48, r.w - 20, 46);
							const h = ui.hit(`side/${p.id}`, row);
							ui.fill(row, 14, alpha(c.fillHover, h.glow * 0.7));
							ui.coverArt(p.art, rect(row.x + 7, row.y + 6, 34, 34), 9, 1, icon.PLAYLISTS);
							const w = row.w - 60;
							ui.textIn(p.title, rect(row.x + 52, row.y + 5.5, w, 0), 13.3, "semibold", c.text);
							ui.textIn(p.subtitle, rect(row.x + 52, row.y + 24, w, 0), 11.8, "regular", c.dim);
							if (h.clicked) s.go(`playlist:${p.id}`);
						}
						return s.playlists.length * 48;
					}),
				);
			}
			this.nav(ui, s, rect(r.x + 10, settingsY, r.w - 20, 40), "settings", icon.SETTINGS, "Settings", open);
		});
	},

	nav(ui, s, r, route, glyph, label, open) {
		const c = ui.theme;
		const on = s.route === route || (route === "plugins" && s.route.startsWith("plugin/"));
		const h = ui.hit(`nav/${route}`, r);
		if (!on) ui.fill(r.inset(h.press), 20, alpha(c.fill, h.glow));
		const color = on ? c.text : alpha(c.text, 0.68 + 0.28 * h.glow);
		ui.icon(glyph, rect(r.x + 9 + 1.5 * h.glow, r.y, 38, r.h), 16.5 * (1 - 0.12 * h.press), on ? c.accent : color);
		ui.faded(open, () => ui.text(label, r.x + 54 + 1.5 * h.glow, r.y + 10.5, 14.2, on ? "semibold" : "regular", color));
		if (h.clicked) s.go(route);
	},

	windowButtons(ui, s) {
		const w = ui.size[0];
		ui.on(CHROME, () => {
			if (s.nativeButtons) {
				// Windows' own buttons sit in the corner; the glass goes underneath them.
				if (!s.fullscreen) ui.glass(rect(w - 131, captionHeight(s) / 2 - 17, 127, 34), { radius: 17, shadow: 0.14 });
				return;
			}
			const c = ui.theme;
			const r = rect(w - GAP - 122, GAP + 4, 122, 34);
			ui.glass(r, { radius: 17, shadow: 0.14 });
			[icon.MINIMIZE, s.maximized ? icon.RESTORE : icon.MAXIMIZE, icon.CLOSE].forEach((glyph, i) => {
				const b = rect(r.x + 4 + 38 * i, r.y + 3, 38, 28);
				const h = ui.hit(`window/${i}`, b);
				const close = i === 2;
				ui.fill(b.inset(h.press), 14, alpha(close ? [0.9, 0.16, 0.2, 1] : c.fillHover, h.glow));
				ui.icon(glyph, b, 9.5, alpha(close && h.glow > 0.5 ? WHITE : c.text, 0.72 + 0.28 * h.glow));
				if (h.clicked) s.window.push(["minimize", "maximize", "close"][i]);
			});
		});
	},

	// ---------------------------------------------------------------- playback

	/** Shuffle, previous, play, next, repeat around the given center. */
	transport(ui, s, x, y, k) {
		const c = ui.theme;
		const live = s.playback.track !== null;
		ui.faded(live ? 1 : 0.45, () => {
			if (ui.iconButton("shuffle", x - 104 * k, y, 34 * k, icon.SHUFFLE, 14.5 * k, s.playback.shuffle)) s.toggleShuffle();
			const glyph = s.playback.repeat === 2 ? icon.REPEAT_ONE : icon.REPEAT;
			if (ui.iconButton("repeat", x + 104 * k, y, 34 * k, glyph, 14.5 * k, s.playback.repeat !== 0)) s.cycleRepeat();
			for (const [dir, command] of [[-1, "previous"], [1, "next"]]) {
				const cx = x + dir * 54 * k;
				const r = rect(cx - 19 * k, y - 19 * k, 38 * k, 38 * k);
				const h = ui.hit(`skip/${dir}`, r);
				ui.fill(r.inset(2 * h.press), 19 * k, alpha(c.fillHover, h.glow));
				// The icon nudges in the direction it skips.
				ui.skip(r.centered(17 * k, 13 * k).moved(dir * 3 * h.press, 0), dir > 0, alpha(c.text, 0.85 + 0.15 * h.glow));
				if (h.clicked && live) s.send(command);
			}
			const d = 46 * k;
			const r = rect(x - d * 0.5, y - d * 0.5, d, d);
			const h = ui.hit("play", r);
			const b = r.inset(3 * h.press - 1.5 * h.glow);
			ui.shadow(b.moved(0, 3), b.w * 0.5, 9, alpha(c.accent, 0.3 + 0.25 * h.glow));
			ui.fill(b, b.w * 0.5, c.accent);
			ui.gradient(b, b.w * 0.5, Math.PI / 2, [1, 1, 1, 0.2], [1, 1, 1, 0]);
			if (s.playback.loading) ui.spinner(b.centered(20 * k, 20 * k), c.onAccent);
			else ui.playPause(b.centered(17 * k, 17 * k), ui.spring("play-morph", s.playback.playing ? 1 : 0, 24, 0.2), c.onAccent);
			if (h.clicked && live) s.send("toggle");
		});
	},

	/** Seek bar with times on both sides (`below` puts them underneath). */
	progress(ui, s, r, below) {
		const c = ui.theme;
		const total = s.duration;
		const bar = below ? rect(r.x, r.y, r.w, 18) : rect(r.x + 50, r.y, r.w - 100, r.h);
		const shown = s.seeking ?? (total > 0 ? s.nowMs / total : 0);
		const moved = ui.slider("seek", bar, shown, 4.5, false);
		if (total > 0) {
			if (moved !== null) s.seeking = moved;
			if (!ui.dragging("seek") && s.seeking !== null) {
				const to = s.seeking * total;
				s.seeking = null;
				s.seek(to);
			}
		}
		const at = shown * total;
		const ty = below ? r.y + 19 : r.cy - 8;
		const pad = below ? 0 : 4;
		ui.textIn(clock(at), rect(r.x + pad, ty, 40, 0), 12, "regular", c.dim, below ? 0 : 2);
		ui.textIn(`-${clock(Math.max(total - at, 0))}`, rect(r.right - 40 - pad, ty, 40, 0), 12, "regular", c.dim, below ? 2 : 0);
	},

	playbar(ui, s, r) {
		const c = ui.theme;
		const open = ui.spring("panel-in", s.panel ? 1 : 0, 15, 0.22);
		const press = ui.spring("bar-press", ui.mouseFree(r) && ui.input.down ? 9 : 0, 18, 0.8);
		if (s.panel) s.lastPanel = s.panel;
		const want = s.lastPanel === "devices" ? 246 + 60 * (s.devices?.length ?? 0) : 560;
		const height = clamp(r.y - 74, 160, want);
		const full = rect(r.right - 372, r.y - 12 - height, 372, height);
		// The panel grows out of the bar and stays attached by a liquid neck until it is clear.
		const panel = rect(r.right - 270, r.y + 16, 150, r.h - 32).mix(full, clamp(open, 0, 1.1));
		const k = clamp(open, 0, 1);
		ui.glass(r, {
			radius: 34,
			press: [ui.input.mouse, press],
			tint: 1 + 0.9 * k,
			frost: 1 + 0.8 * k,
			joined: open > 0.01 ? [panel, 28, 46 * (1 - k) + 6] : null,
		});
		if (open > 0.01) {
			ui.cover(panel);
			ui.faded(open * 1.6 - 0.6, () => ui.clipped(panel, () => this[s.lastPanel](ui, s, full)));
			const outside = ui.input.pressed && !panel.has(ui.input.mouse) && !r.has(ui.input.mouse);
			if (s.panel && !s.menu && (outside || ui.take("Escape"))) s.panel = null;
		}

		// Song
		const side = clamp((r.w - 460) * 0.5, 210, 420);
		const art = rect(r.x + 15, r.y + 15, 58, 58);
		const t = s.playback.track;
		if (t) {
			const h = ui.hit("bar-art", art);
			const a = art.inset(2 * h.press - 1.5 * h.glow);
			ui.shadow(a.moved(0, 3), 17, 7, [0, 0, 0, 0.3]);
			ui.coverArt(t.art, a, 17, 1 + 0.06 * h.glow, icon.ALBUM);
			if (h.glow > 0.01) {
				ui.fill(a, 17, [0, 0, 0, 0.45 * h.glow]);
				ui.icon(icon.EXPAND, a, 15, [1, 1, 1, h.glow]);
			}
			if (h.clicked) s.nowOpen = true;
			const x = art.right + 14;
			const w = side - 118;
			const [tw] = ui.textIn(t.name, rect(x, r.y + 23, w, 0), 14.5, "semibold", c.text);
			this.linkArtist(ui, s, t, rect(x, r.y + 44, w, 18));
			const hx = Math.min(x + Math.max(Math.min(tw, w), 60) + 24, x + w + 22);
			if (ui.iconButton("bar-like", hx, r.y + 33, 32, s.isSaved(t.uri) ? icon.HEART_FULL : icon.HEART, 14)) s.toggleSaved(t.uri);
		} else {
			ui.fill(art, 17, c.fill);
			ui.icon(icon.ALBUM, art, 20, c.faint);
			ui.text("Nothing playing", art.right + 14, r.y + 34, 14, "regular", c.dim);
		}

		// Controls
		this.transport(ui, s, r.cx, r.y + 33, 1);
		const w = clamp(r.w - 2 * side - 30, 300, 620);
		this.progress(ui, s, rect(r.cx - w * 0.5, r.y + 61, w, 18), false);

		// Right side
		const y = r.cy;
		let x = r.right - 34;
		if (ui.iconButton("bar-expand", x, y, 36, icon.EXPAND, 14) && t) s.nowOpen = true;
		const vol = rect(x - 116, y - 11, 86, 22);
		const v = ui.slider("volume", vol, s.volume, 4.5);
		if (v !== null) s.setVolume(v);
		x = vol.x - 24;
		const level = s.volume <= 0 ? 0 : 1 + Math.min(Math.floor(s.volume * 3), 2);
		if (ui.iconButton("mute", x, y, 36, icon.VOLUME[level], 16)) s.toggleMute();
		x -= 38;
		if (ui.iconButton("devices", x, y, 36, icon.DEVICES, 15, s.playback.remote !== null || s.panel === "devices")) s.showPanel("devices");
		x -= 38;
		if (ui.iconButton("queue", x, y, 36, icon.QUEUE, 15, s.panel === "queue")) s.showPanel("queue");
		if (side > 270) {
			x -= 38;
			if (ui.iconButton("lyrics", x, y, 36, icon.LYRICS, 15) && t) s.nowOpen = s.nowLyrics = true;
		}
	},

	/** Artist line that opens the artist page. */
	linkArtist(ui, s, t, r) {
		const c = ui.theme;
		const line = artistLine(t);
		const w = Math.min(ui.width(line, 12.8, "regular"), r.w);
		const h = ui.hit(`artist-link/${Math.round(r.w)}`, rect(r.x, r.y, w, r.h));
		ui.textIn(line, rect(r.x, r.y, r.w, 0), 12.8, "regular", mixColor(c.dim, c.text, h.glow));
		if (h.glow > 0.02) ui.fill(rect(r.x, r.y + 17, w * h.glow, 1), 0.5, alpha(c.text, 0.6 * h.glow));
		if (h.clicked && t.artists[0]?.id) s.go(`artist:${t.artists[0].id}`);
	},

	queue(ui, s, r) {
		const c = ui.theme;
		ui.text("Up next", r.x + 24, r.y + 22, 18, "semibold", c.text);
		const view = rect(r.x, r.y + 62, r.w, r.h - 74);
		if (!s.queue.length)
			ui.textIn("Nothing queued. Right-click a song and choose Add to queue.", rect(r.x + 24, r.y + 70, r.w - 48, 0), 13.5, "regular", c.dim, 0, 3);
		ui.scroll("queue-scroll", view, (at) => {
			s.queue.forEach(({ track: t, manual }, i) => {
				const row = rect(r.x + 12, view.y - at + i * 54, r.w - 26, 52);
				if (row.bottom < view.y || row.y > view.bottom) return;
				const drop = rect(row.right - 38, row.y, 34, row.h);
				const onDrop = ui.mouseFree(drop);
				const h = ui.hit(`queue-row/${i}`, row);
				ui.fill(row.inset(h.press), 14, alpha(c.fillHover, h.glow * 0.8));
				ui.coverArt(t.art, rect(row.x + 8, row.y + 6, 40, 40), 10, 1, icon.ALBUM);
				const w = row.w - 104;
				ui.textIn(t.name, rect(row.x + 60, row.y + 7, w, 0), 14, "semibold", c.text);
				ui.textIn(manual ? `Queued${DOT}${artistLine(t)}` : artistLine(t), rect(row.x + 60, row.y + 27, w, 0), 12.5, "regular", c.dim);
				ui.icon(icon.REMOVE, drop, 11, alpha(onDrop ? c.text : c.dim, h.glow));
				if (h.clicked) s.send(onDrop ? "queueRemove" : "queueJump", i);
			});
			return s.queue.length * 54 + 8;
		});
	},

	devices(ui, s, r) {
		const c = ui.theme;
		ui.text("Listen on", r.x + 24, r.y + 22, 18, "semibold", c.text);
		const rows = [{ id: null, name: "This computer", kind: "Airglass" }, ...(s.devices ?? [])];
		let y = r.y + 62;
		rows.forEach((d, i) => {
			const on = (s.playback.remote?.id ?? null) === d.id;
			const row = rect(r.x + 12, y, r.w - 24, 56);
			const h = ui.hit(`device/${i}`, row);
			ui.fill(row.inset(h.press), 16, alpha(c.fillHover, Math.max(h.glow * 0.8, on ? 0.7 : 0)));
			ui.icon(icon.DEVICES, rect(row.x + 8, row.y, 40, row.h), 17, on ? c.accent : c.dim);
			ui.textIn(d.name, rect(row.x + 58, row.y + 9, row.w - 100, 0), 14.2, "semibold", c.text);
			ui.textIn(d.kind, rect(row.x + 58, row.y + 29, row.w - 100, 0), 12.5, "regular", c.dim);
			if (on) pages.bars(ui, rect(row.right - 36, row.y + 20, 16, 15), s.playback.playing);
			if (h.clicked && !on) {
				s.send("useDevice", d.id);
				s.panel = null;
			}
			y += 60;
		});
		if (!s.devices) {
			ui.spinner(rect(r.cx - 11, y + 16, 22, 22), c.dim);
			return;
		}
		ui.textIn("Other devices show up here while Spotify is open on them.", rect(r.x + 24, y + 10, r.w - 48, 0), 13, "regular", c.dim, 0, 2);
		if (ui.button("refresh-devices", r.x + 24, y + 58, "Refresh")[0]) {
			s.devices = null;
			s.send("listDevices");
		}
	},
};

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

// Animated lyrics in the style of the Spicy Lyrics plugin: words fill with light, grow and glow as they are sung,
// long notes ripple letter by letter, other lines are dimmed and blurred, and breaks show three dots.
// A song's lyrics are { source, instrumental, lines }. A line is
//   { start, end, text, words, right, small, dots }     times in ms, start is null when the song has no timing
// and `words`, when known, is a list of { text, start, end, joined } (joined: no space before the next one).

/** A break at least this long gets dots. */
const BREAK_MS = 3000;
/** How much of a word the bright-to-dim edge covers. */
const EDGE = 0.2;

/** Smooth curve through [time, value] points. */
function curve(points) {
	return (t) => {
		if (t <= points[0][0]) return points[0][1];
		const i = points.findIndex((p) => p[0] >= t);
		if (i < 0) return points.at(-1)[1];
		const [t0, a] = points[i - 1];
		const [t1, b] = points[i];
		const k = (t - t0) / (t1 - t0);
		return a + (b - a) * k * k * (3 - 2 * k);
	};
}
const wordScale = curve([[0, 0.95], [0.7, 1.04], [1, 1]]);
const wordLift = curve([[0, 0.01], [0.9, -1 / 60], [1, 0]]);
const wordGlow = curve([[0, 0], [0.15, 1], [0.6, 1], [1, 0]]);
const dotScale = curve([[0, 0.75], [0.7, 1.05], [1, 1]]);
const dotLight = curve([[0, 0.35], [0.6, 1], [1, 1]]);

/** Adds ends to lines that have none and dots to long breaks. */
function finishLyrics(lines) {
	if (!lines.length || lines[0].start === null) return lines;
	const lead = lines.filter((l) => !l.small);
	lead.forEach((l, i) => (l.end ??= lead[i + 1]?.start ?? l.start + 6000));
	const out = [];
	let last = 0;
	for (const l of lines) {
		// Spotify marks breaks with an empty line; the dots take its place.
		if (!l.small && !l.text) continue;
		if (!l.small && l.start - last >= BREAK_MS) out.push({ start: last, end: l.start, text: "", dots: true });
		out.push(l);
		if (!l.small) last = Math.max(last, l.end);
	}
	return out;
}

const lyricsView = {
	note(ui, r, text) {
		ui.textIn(text, rect(r.x, r.y + r.h * 0.42, r.w, 0), 18, "regular", ui.theme.dim, 0, 3);
	},

	view(ui, s, r, size) {
		const c = ui.theme;
		if (s.lyrics.state === "failed") return this.note(ui, r, "Lyrics could not be loaded right now.");
		if (s.lyrics.state !== "ready") return ui.spinner(rect(r.x, r.y + r.h * 0.42, 26, 26), c.dim);
		const found = s.lyrics.value;
		if (found?.instrumental) return this.note(ui, r, "This one is instrumental.");
		if (!found?.lines.length) return this.note(ui, r, "No lyrics found for this song.");
		const lines = found.lines;
		const synced = lines[0].start !== null;
		const now = s.nowMs;
		if (synced && ui.mouseFree(r) && ui.input.wheel) {
			s.lyricShift -= ui.input.wheel;
			ui.input.wheel = 0;
			s.lyricTouch = ui.now + 3;
		}
		if (s.lyricShift && ui.now > s.lyricTouch) s.lyricShift = 0;

		const sheet = this.layout(ui, found, r.w, size);
		const active = lines.findLastIndex((l) => l.start !== null && !l.small && l.start <= now + 120);
		// Positions first: lines wrap and dots open and close, so each depends on everything above.
		let total = 0;
		const rows = lines.map((l, i) => {
			let h = sheet[i].h;
			if (l.dots) h *= ui.spring(`dots/${i}`, now >= l.start && now < l.end - 250 ? 1 : 0, 12, 0.1);
			const at = total;
			total += h + (l.dots ? h * 0.5 : l.small || lines[i + 1]?.small ? size * 0.25 : size * 0.75);
			return [at, h];
		});
		const draw = (base) => {
			lines.forEach((l, i) => {
				const y = base + rows[i][0];
				const h = rows[i][1];
				if (h < 1 || y + h < r.y || y > r.bottom) return;
				// Soft fade at the top and bottom instead of a hard cut.
				const edge = clamp(Math.min(y + h * 0.5 - r.y, r.bottom - y - h * 0.5) / 80, 0, 1);
				if (edge > 0) ui.faded(edge, () => this.line(ui, s, l, i, sheet[i], rect(r.x, y, r.w, h), size, now, synced ? Math.abs(i - active) : 0));
			});
		};
		if (synced) {
			const focus = active < 0 ? 0 : rows[active][0] + rows[active][1] * 0.5;
			s.lyricShift = clamp(s.lyricShift, -focus, Math.max(total - focus, 0));
			const scroll = ui.spring("lyric-scroll", focus + s.lyricShift, 8, 0.1);
			ui.clipped(rect(r.x - 20, r.y, r.w + 40, r.h), () => draw(r.y + r.h * 0.4 - scroll));
			// The light moves through the words all the time while someone sings.
			if (s.playback.playing && lines.some((l) => now >= l.start - 50 && now < l.end + 50)) ui.animating = true;
		} else {
			ui.scroll(`lyrics/${s.lyricsFor}`, r, (at) => {
				draw(r.y + 40 - at);
				return total + 120;
			});
		}
		ui.text(`Lyrics from ${found.source}`, r.x, r.bottom + 10, 12, "regular", c.faint);
	},

	/** Splits every line into placed pieces. Kept until the song, the width or the size changes. */
	layout(ui, found, width, size) {
		const w = Math.round(width);
		const font = document.fonts.check('700 20px "SpicyLyrics"');
		const old = ui.sheet;
		if (old?.found === found && old.w === w && old.size === size && old.scale === ui.scale && old.font === font) return old.lines;
		if (old && old.font !== font) ui.gpu.text.forget("lyric");
		const lines = found.lines.map((l) => {
			if (l.dots) return { pieces: [], h: size * 0.9 };
			const fs = l.small ? size * 0.68 : size;
			const pitch = fs * 1.22;
			const pieces = l.words ? this.wrapWords(ui, l, w, fs) : this.wrapLine(ui, l.text || "\u266A", w, fs);
			const count = (pieces.at(-1)?.row ?? 0) + 1;
			for (const p of pieces) p.y = p.row * pitch;
			if (l.right) {
				for (let row = 0; row < count; row++) {
					const own = pieces.filter((p) => p.row === row);
					const shift = w - Math.max(...own.map((p) => p.x + p.w));
					for (const p of own) {
						p.x += shift;
						p.middle += shift;
					}
				}
			}
			return { pieces, h: count * pitch, fs, rows: count };
		});
		ui.sheet = { found, w, size, scale: ui.scale, font, lines };
		return lines;
	},
	wrapLine(ui, text, w, fs) {
		const l = ui.gpu.text.layout(text, fs * ui.scale, "lyric", w * ui.scale, 6);
		return l.rows.map((t, row) => ({ text: t, x: 0, w: l.widths[row] / ui.scale, row }));
	},
	wrapWords(ui, l, w, fs) {
		const space = ui.width(" ", fs, "lyric");
		const pieces = [];
		let x = 0;
		let row = 0;
		for (let i = 0; i < l.words.length; ) {
			// Syllables of one word stay together on a row.
			const group = [];
			do group.push(l.words[i++]);
			while (group.at(-1).joined && i < l.words.length);
			const widths = group.map((g) => ui.width(g.text, fs, "lyric"));
			const total = widths.reduce((a, b) => a + b, 0);
			if (x > 0 && x + total > w) {
				x = 0;
				row++;
			}
			const middle = x + total / 2;
			group.forEach((g, k) => {
				const piece = { text: g.text, start: g.start, end: g.end, x, w: widths[k], row, middle };
				const letters = Array.from(g.text);
				// Held notes ripple through their letters.
				if (g.end - g.start >= 1000 && letters.length > 1 && letters.length <= 12) {
					let before = "";
					piece.letters = letters.map((ch) => {
						const lx = ui.width(before, fs, "lyric");
						before += ch;
						return { text: ch, x: lx };
					});
				}
				pieces.push(piece);
				x += widths[k];
			});
			x += space;
		}
		return pieces;
	},

	/** How far a syllable moves when its word shrinks, so that the word stays in one piece. */
	pull: (p, scale) => (p.x + p.w / 2 - p.middle) * (Math.min(scale, 1) - 1),

	line(ui, s, l, i, sheet, r, size, now, distance) {
		const key = `ly/${i}`;
		const timed = l.start !== null;
		const on = timed && now >= l.start && now < l.end;
		const sung = timed && now >= l.end;
		const rich = s.settings.lyricEffects && !ui.still;
		if (l.dots) return this.dots(ui, l, key, r, size, now);
		let hover = 0;
		if (timed) {
			const hit = ui.hit(key, r);
			hover = hit.glow;
			if (hit.clicked) {
				s.seek(l.start);
				s.lyricShift = 0;
			}
		}
		const rest = sung ? 0.497 : 0.51;
		const light = timed ? ui.spring(`${key}~a`, on ? 1 : rest, 12, 0) : 1;
		// Looking around in the lyrics makes everything sharp.
		const blurry = rich && timed && !on && !s.lyricShift && QUALITY[ui.opts.preset][0] > 1;
		const blur = ui.spring(`${key}~b`, blurry ? Math.min(distance * 1.25, 5) * (size / 34) : 0, 9, 0) * (1 - hover);
		const bright = l.small ? 0.6 : 0.95;
		const dim = l.small ? 0.3 : 0.5;
		const c = ui.theme.text;
		ui.faded(Math.max(light, hover), () => {
			for (let k = 0; k < sheet.pieces.length; k++) {
				const p = sheet.pieces[k];
				const x = r.x + p.x;
				const y = r.y + p.y;
				if (p.start === undefined) {
					// Only the line is timed: the light runs through it from top to bottom.
					const t = on ? (now - l.start) / Math.max(l.end - l.start, 1) : 1;
					const fill = (-EDGE + (1 + EDGE) * t) * sheet.rows - p.row;
					ui.lyric(p.text, sheet.fs, x, y, c, { blur, bright, dim: on ? dim : bright, fill, down: true });
				} else if (!on) {
					// The last movement of a finished line still settles.
					const scale = rich && distance <= 1 ? ui.spring(`${key}/${k}~s`, sung ? 1 : 0.95, 5.5, 0.58) : rich && !sung ? 0.95 : 1;
					ui.lyric(p.text, sheet.fs, x + this.pull(p, scale), y, c, { blur, bright, dim: bright, fill: 1, scale });
				} else this.word(ui, p, `${key}/${k}`, x, y, sheet.fs, now, c, bright, dim, rich);
			}
		});
	},

	word(ui, p, key, x, y, fs, now, c, bright, dim, rich) {
		const t = clamp((now - p.start) / Math.max(p.end - p.start, 1), 0, 1);
		const fill = -EDGE + (1 + EDGE) * t;
		if (!rich) return ui.lyric(p.text, fs, x, y, c, { bright, dim, fill });
		if (p.letters) {
			const n = p.letters.length;
			const at = t * n - 0.5;
			const lively = t > 0 && t < 1 ? 1 : 0;
			const power = ui.spring(`${key}~e`, lively, 7.4, 0.3);
			p.letters.forEach((ch, i) => {
				const near = Math.exp(-((i - at) ** 2) / 2.4) * power;
				const own = clamp(t * n - i, 0, 1);
				const base = ui.spring(`${key}/${i}~s`, t > 0 ? 1 : 0.95, 6, 0.2);
				ui.lyric(ch.text, fs, x + ch.x + this.pull(p, base), y - near * fs * 0.05, c, {
					bright,
					dim,
					fill: -EDGE + (1 + EDGE) * own,
					scale: base + 0.13 * near,
					glow: Math.max(near, 0.2 * power * own) * 0.5,
				});
			});
			return;
		}
		const scale = ui.spring(`${key}~s`, wordScale(t), 5.5, 0.58);
		const lift = ui.spring(`${key}~y`, wordLift(t), 9.1, 0.77);
		const glow = ui.spring(`${key}~l`, wordGlow(t), 7.4, 0.71);
		ui.lyric(p.text, fs, x + this.pull(p, scale), y + lift * fs, c, { bright, dim, fill, scale, glow: Math.max(glow, 0) * 0.35 });
	},

	/** Three dots that light up one after another during a break. */
	dots(ui, l, key, r, size, now) {
		const step = (l.end - l.start) / 3;
		const open = clamp(r.h / (size * 0.9), 0, 1);
		for (let i = 0; i < 3; i++) {
			const t = clamp((now - l.start - i * step) / step, 0, 1);
			const d = size * 0.4 * ui.spring(`${key}/${i}~s`, dotScale(t), 4.4, 0.64) * open;
			const x = r.x + size * (0.28 + i * 0.62);
			const y = r.y + r.h * 0.5 - (t > 0 && t < 1 ? size * 0.1 * Math.sin(Math.PI * t) : 0);
			const c = alpha(ui.theme.text, dotLight(t) * open);
			if (t > 0 && t < 1) ui.shadow(rect(x - d * 0.5, y - d * 0.5, d, d), d * 0.5, size * 0.3, alpha(c, 0.35));
			ui.fill(rect(x - d * 0.5, y - d * 0.5, d, d), d * 0.5, c);
		}
	},
};

// Things that float above everything: song menu, dialogs, command palette, messages and performance numbers.
const overlays = {
	view(ui, s) {
		ui.on(PANEL, () => {
			this.menu(ui, s);
			this.prompt(ui, s);
			this.palette(ui, s);
			this.dialog(ui, s);
		});
		ui.on(TOP, () => {
			this.toasts(ui, s);
			if (s.settings.showPerformance) {
				const r = rect(ui.size[0] - 340, 62, 322, 30);
				ui.fill(r, 15, [0, 0, 0, 0.62]);
				ui.textIn(s.perf, rect(r.x, r.y + 7, r.w, 0), 12, "regular", [1, 1, 1, 0.9], 1);
			}
		});
	},

	/** A question with buttons. */
	dialog(ui, s) {
		const d = s.dialog;
		if (!d) return;
		if (d.fresh) ui.setSpring("dialog-in", 0);
		const t = ui.spring("dialog-in", 1, 22, 0.35);
		const c = ui.theme;
		const w = Math.min(440, ui.size[0] - 60);
		const th = ui.measure(d.text, 14, "regular", w - 56, 5);
		const full = this.everything(ui).centered(w, th + 142);
		ui.cover(this.everything(ui));
		ui.glass(full.inset(24 * (1 - t)), { radius: 32, frost: 1.8, tint: 2, opacity: clamp(t, 0, 1) });
		let run = null;
		ui.faded(t * 1.6 - 0.6, () => {
			ui.textIn(d.title, rect(full.x + 28, full.y + 24, w - 56, 0), 19, "semibold", c.text);
			ui.textIn(d.text, rect(full.x + 28, full.y + 58, w - 56, 0), 14, "regular", c.dim, 0, 5);
			let x = full.x + 28;
			d.actions.forEach(([label, action, strong], i) => {
				const [go, bw] = ui.button(`dialog/${i}`, x, full.bottom - 62, label, null, strong);
				if (go) run = action;
				x += bw + 10;
			});
			if (ui.take("Enter")) run = d.actions[0][1];
		});
		const outside = !d.fresh && ui.input.pressed && !full.has(ui.input.mouse);
		d.fresh = false;
		if (run || outside || ui.take("Escape")) s.dialog = null;
		run?.();
	},

	everything: (ui) => rect(0, 0, ...ui.size),

	menu(ui, s) {
		const m = s.menu;
		if (!m) return;
		const t = ui.spring("menu-in", 1, 22, 0.35);
		const c = ui.theme;
		const track = m.track;
		const saved = s.isSaved(track.uri);
		const items = m.adding
			? [
					[icon.ADD, "New playlist", () => this.ask(ui, s, "new")],
					...s.playlists
						.filter((p) => p.editable)
						.map((p) => [icon.PLAYLISTS, p.title, () => s.send("addTo", { playlist: p, track })]),
				]
			: [
					[icon.ADD, "Add to queue", () => s.send("enqueue", track)],
					[saved ? icon.HEART_FULL : icon.HEART, saved ? "Remove from Liked Songs" : "Save to Liked Songs", () => s.toggleSaved(track.uri)],
					[
						icon.PLAYLISTS,
						"Add to playlist",
						() => {
							s.menu = { ...m, adding: true };
							ui.scrollTo("menu-scroll", 0, true);
						},
					],
					// Local files have no pages on Spotify.
					[icon.ALBUM, "Go to album", () => (track.album.id ? s.go(`album:${track.album.id}`) : s.toast("This song has no album page."))],
					[icon.PERSON, "Go to artist", () => track.artists[0]?.id && s.go(`artist:${track.artists[0].id}`)],
					[icon.OPEN, "Copy song link", () => s.send("copyLink", track)],
				];
		if (!m.adding && m.playlist) items.push([icon.REMOVE, "Remove from this playlist", () => s.send("removeFrom", { playlist: m.playlist, track })]);
		const row = 40;
		const w = 252;
		const h = Math.min(items.length, 9) * row + 16;
		const x = Math.min(m.at[0], ui.size[0] - w - 12);
		const y = Math.max(Math.min(m.at[1], ui.size[1] - h - 12), 12);
		const full = rect(x, y, w, h);
		const r = rect(clamp(m.at[0], x, x + w) - 20, clamp(m.at[1], y, y + h) - 20, 40, 40).mix(full, t);
		ui.cover(this.everything(ui));
		ui.glass(r, { radius: 22, frost: 1.8, tint: 2, opacity: Math.min(t * 2, 1) });
		let picked = null;
		ui.faded(t * 2 - 1, () =>
			ui.scroll("menu-scroll", rect(x, y + 8, w, h - 16), (at) => {
				items.forEach(([glyph, label, run], i) => {
					const b = rect(x + 7, y + 8 - at + i * row, w - 14, row);
					const hit = ui.hit(`menu/${m.adding}/${i}`, b);
					ui.fill(b.inset(1 + hit.press), 15, alpha(c.fillHover, hit.glow));
					ui.icon(glyph, rect(b.x + 8, b.y, 28, b.h), 14, c.dim);
					ui.textIn(label, rect(b.x + 44, b.y + 10.5, b.w - 56, 0), 14, "regular", c.text);
					if (hit.clicked) picked = run;
				});
				return items.length * row;
			}),
		);
		// The click that opened the menu is still in this frame's input when the menu is brand new.
		const outside = m.shown && (ui.input.pressed || ui.input.right) && !full.has(ui.input.mouse);
		m.shown = true;
		if (picked) {
			s.menu = null;
			picked();
		} else if (outside || ui.take("Escape")) s.menu = null;
	},

	ask(ui, s, kind) {
		s.openPrompt(kind);
		ui.setSpring("prompt-in", 0);
	},

	prompt(ui, s) {
		const p = s.prompt;
		if (!p) return;
		const t = ui.spring("prompt-in", 1, 22, 0.35);
		const c = ui.theme;
		const full = this.everything(ui).centered(420, 206);
		ui.cover(this.everything(ui));
		ui.glass(full.inset(24 * (1 - t)), { radius: 32, frost: 1.8, tint: 2, opacity: clamp(t, 0, 1) });
		let done = false;
		let cancel = ui.take("Escape") || (!p.fresh && ui.input.pressed && !full.has(ui.input.mouse));
		p.fresh = false;
		ui.faded(t * 1.6 - 0.6, () => {
			const [title, verb, hint] = { new: ["New playlist", "Create", "Name"], rename: ["Rename playlist", "Save", "Name"], snippet: ["Add a snippet", "Next", "Name"], code: [`CSS for ${p.id}`, "Add", "Paste the CSS here"] }[p.kind];
			ui.text(title, full.x + 28, full.y + 24, 19, "semibold", c.text);
			const field = rect(full.x + 28, full.y + 68, full.w - 56, 46);
			ui.fill(field, 14, c.fillHover);
			ui.textField(rect(field.x + 16, field.y, field.w - 32, field.h), p.edit, hint, 15.5, true);
			done = ui.take("Enter");
			const [ok, w] = ui.button("prompt-ok", full.x + 28, full.y + 138, verb, null, true);
			done ||= ok;
			cancel ||= ui.button("prompt-no", full.x + 38 + w, full.y + 138, "Cancel")[0];
		});
		const name = p.edit.text.trim();
		if (done && name) {
			s.prompt = null;
			if (p.kind === "new") s.send("createPlaylist", name);
			else if (p.kind === "snippet") {
				s.openPrompt("code", name);
				ui.setSpring("prompt-in", 0);
			} else if (p.kind === "code") s.store.addSnippet(p.id, name);
			else s.send("renamePlaylist", { uri: p.id, name });
		} else if (cancel) s.prompt = null;
	},

	commands(ui, s, text) {
		const q = text.toLowerCase();
		const go = (route) => () => s.go(route);
		const all = [
			["Play or pause", icon.FORWARD, () => s.send("toggle")],
			["Next song", icon.FORWARD, () => s.send("next")],
			["Previous song", icon.BACK, () => s.send("previous")],
			["Go to Home", icon.HOME, go("home")],
			["Go to Search", icon.SEARCH, go("search")],
			["Go to Your Library", icon.LIBRARY, go("library")],
			["Go to Liked Songs", icon.HEART, go("liked")],
			["Go to Recently Played", icon.RECENT, go("recent")],
			["Go to Playlists", icon.PLAYLISTS, go("playlists")],
			["Open Settings", icon.SETTINGS, go("settings")],
			["Open Now Playing and lyrics", icon.LYRICS, () => (s.nowOpen = s.playback.track !== null)],
			["Mini player", icon.MINI, () => s.window.push("mini")],
			["Full screen", icon.FULLSCREEN, () => s.window.push("fullscreen")],
			["Like or unlike this song", icon.HEART, () => s.playback.track && s.toggleSaved(s.playback.track.uri)],
			["Shuffle on or off", icon.SHUFFLE, () => s.toggleShuffle()],
			["Change repeat mode", icon.REPEAT, () => s.cycleRepeat()],
			["Mute or unmute", icon.VOLUME[0], () => s.toggleMute()],
			["Switch between dark and light", icon.EDIT, () => s.change((v) => (v.dark = !v.dark))],
			["Gaming Mode on or off", icon.GAMING, () => s.toggleGaming()],
			["New playlist", icon.ADD, () => this.ask(ui, s, "new")],
			["Go to Plugins", icon.PLUGINS, go("plugins")],
			["Turn Airglass off", icon.POWER, () => s.window.push("disable")],
		];
		if (!q) return all;
		for (const c of [...s.playlists, ...s.albums, ...s.artists]) all.push([c.title, KIND_ICON[c.kind], go(`${c.kind}:${c.id}`)]);
		const words = q.split(/\s+/);
		const found = all.filter(([name]) => words.every((w) => name.toLowerCase().includes(w))).slice(0, 40);
		found.push([
			`Search Spotify for \u201C${text}\u201D`,
			icon.SEARCH,
			() => {
				s.go("search");
				s.search.set(text);
				s.results = LOADING;
				s.searchDue = ui.now;
			},
		]);
		return found;
	},

	openPalette(ui, s) {
		s.menu = null;
		s.palette = s.palette ? null : { edit: new TextEdit(), selected: 0 };
		ui.setSpring("palette-in", 0);
	},

	palette(ui, s) {
		const p = s.palette;
		if (!p) return;
		const t = ui.spring("palette-in", 1, 22, 0.35);
		const c = ui.theme;
		const [w, h] = ui.size;
		const pw = Math.min(580, w - 60);
		const full = rect((w - pw) * 0.5, Math.max(h * 0.15, 50), pw, Math.min(452, h * 0.75));
		ui.cover(this.everything(ui));
		ui.glass(full.inset(26 * (1 - t)), { radius: 32, frost: 1.8, tint: 2, opacity: clamp(t, 0, 1) });
		const close = ui.take("Escape") || (ui.input.pressed && !full.has(ui.input.mouse));
		let run = null;
		ui.faded(t * 1.6 - 0.6, () => {
			ui.icon(icon.SEARCH, rect(full.x + 18, full.y + 8, 30, 54), 16, c.dim);
			if (ui.textField(rect(full.x + 58, full.y + 8, full.w - 80, 54), p.edit, "Type a command, playlist, album or artist", 17, true)) {
				p.selected = 0;
				ui.scrollTo("palette-scroll", 0, true);
			}
			ui.fill(rect(full.x + 22, full.y + 64, full.w - 44, 1), 0, c.fillHover);
			const items = this.commands(ui, s, p.edit.text.trim());
			const view = rect(full.x, full.y + 72, full.w, full.h - 84);
			const n = items.length;
			const step = (ui.take("ArrowDown") ? 1 : 0) - (ui.take("ArrowUp") ? 1 : 0);
			if (step) {
				p.selected = (p.selected + step + n) % n;
				ui.scrollTo("palette-scroll", Math.max(p.selected * 42 - view.h * 0.4, 0), false);
			}
			if (ui.take("Enter")) run = items[p.selected][2];
			const pill = ui.spring("palette-pill", p.selected * 42, 28, 0.2);
			ui.scroll("palette-scroll", view, (at) => {
				ui.fill(rect(full.x + 12, view.y - at + pill, full.w - 26, 42), 16, c.fillHover);
				items.forEach(([label, glyph, action], i) => {
					const r = rect(full.x + 12, view.y - at + i * 42, full.w - 26, 42);
					if (r.bottom < view.y || r.y > view.bottom) return;
					const hit = ui.hit(`palette/${i}`, r);
					ui.fill(r, 16, alpha(c.fill, hit.glow));
					ui.icon(glyph, rect(r.x + 10, r.y, 30, r.h), 14, i === p.selected ? c.accent : c.dim);
					ui.textIn(label, rect(r.x + 50, r.y + 11.5, r.w - 66, 0), 14.3, "regular", c.text);
					if (hit.clicked) run = action;
				});
				return n * 42;
			});
		});
		if (close || run) s.palette = null;
		run?.();
	},

	toasts(ui, s) {
		s.toasts = s.toasts.filter((t) => t.until > ui.now - 0.4);
		let y = ui.size[1] - 172;
		for (const { text, until } of [...s.toasts].reverse()) {
			const key = `toast/${text}`;
			if (!ui.springs.has(key)) ui.setSpring(key, 0);
			const t = ui.spring(key, until > ui.now ? 1 : 0, 18, 0.3);
			if (t < 0.01 && until < ui.now) {
				ui.springs.delete(key);
				continue;
			}
			const need = ui.width(text, 14, "regular");
			const tw = Math.min(need, 480);
			const h = need > 480 ? 62 : 44;
			const r = rect((ui.size[0] - tw - 48) * 0.5, y - h + 44 + 24 * (1 - t), tw + 48, h);
			ui.glass(r, { radius: 22, frost: 1.8, tint: 2.2, opacity: clamp(t, 0, 1), shadow: 0.26 });
			ui.faded(t, () => ui.textIn(text, rect(r.x + 24, r.y + 12.5, tw + 2, 0), 14, "regular", ui.theme.text, 1, 2));
			y -= (h + 10) * clamp(t, 0, 1);
		}
	},
};

// Settings page. Every visual effect has its own control, and the glass sample shows changes live.

const ACCENTS = [
	[1.0, 0.25, 0.32],
	[1.0, 0.47, 0.24],
	[0.98, 0.76, 0.28],
	[0.16, 0.84, 0.42],
	[0.22, 0.78, 0.84],
	[0.32, 0.56, 1.0],
	[0.66, 0.46, 1.0],
	[1.0, 0.44, 0.74],
];

const settingsPage = {
	section(ui, area, y, title) {
		y.v += 26;
		ui.text(title, area.x, y.v, 19, "semibold", ui.theme.text);
		y.v += 40;
	},
	label(ui, area, y, title, detail, room) {
		const w = area.w - room;
		ui.textIn(title, rect(area.x, y + (detail ? 4 : 13), w, 0), 14.5, "regular", ui.theme.text);
		if (detail) ui.textIn(detail, rect(area.x, y + 25, w, 0), 12.6, "regular", ui.theme.dim);
	},
	row(ui, area, y, title, detail, on, flip) {
		this.label(ui, area, y.v, title, detail, 80);
		if (ui.toggle(`switch/${title}`, area.right - 44, y.v + 10, on)) flip(!on);
		y.v += 54;
	},
	toggle(ui, s, area, y, title, detail, field) {
		this.row(ui, area, y, title, detail, s.settings[field], (on) => s.change((v) => (v[field] = on)));
	},
	slide(ui, s, area, y, title, lo, hi, field) {
		this.label(ui, area, y.v, title, "", 330);
		const v = s.settings[field];
		// The wheel should scroll this long page, not change settings on the way past.
		const k = ui.slider(`slide/${title}`, rect(area.right - 300, y.v + 12, 240, 22), (v - lo) / (hi - lo), 4.5, false);
		if (k !== null) s.change((o) => (o[field] = lo + (hi - lo) * k));
		ui.textIn(`${Math.round(v * 100)}%`, rect(area.right - 48, y.v + 14, 48, 0), 13, "regular", ui.theme.dim, 2);
		y.v += 46;
	},

	view(ui, s, page, y) {
		const area = rect(page.x, page.y, Math.min(page.w, 860), page.h);
		const c = ui.theme;
		ui.text("Settings", area.x, y.v, 32, "bold", c.text);
		y.v += 62;
		this.sample(ui, s, area, y, page.bottom);

		this.section(ui, area, y, "Glass");
		if (s.settings.gaming) {
			ui.text("Gaming Mode is on. Your choices here come back when you turn it off.", area.x, y.v - 6, 13, "regular", c.dim);
			y.v += 24;
		}
		const now = PRESETS.findIndex((p) => p[0] === s.settings.preset);
		const picked = pages.segmented(ui, "preset", area.x, y.v, PRESETS.map((p) => p[1]), now);
		if (picked !== now) s.change((v) => applyPreset(v, PRESETS[picked][0]));
		y.v += 58;
		this.slide(ui, s, area, y, "Refraction", 0, 1, "refraction");
		this.slide(ui, s, area, y, "Thickness", 0, 1, "thickness");
		this.slide(ui, s, area, y, "Color dispersion", 0, 1, "dispersion");
		this.slide(ui, s, area, y, "Blur", 0, 1, "blur");
		this.slide(ui, s, area, y, "Tint", 0, 0.8, "tint");
		this.slide(ui, s, area, y, "Edge light", 0, 1, "glint");

		this.section(ui, area, y, "Colors");
		this.label(ui, area, y.v, "Theme", "", 260);
		const names = ["Dark", "Light"];
		const w = names.reduce((n, l) => n + ui.width(l, 14, "semibold") + 36, 0);
		const mode = pages.segmented(ui, "theme", area.right - w - 8, y.v + 2, names, s.settings.dark ? 0 : 1);
		s.change((v) => (v.dark = mode === 0));
		y.v += 56;
		this.label(ui, area, y.v, "Accent", "", 330);
		ACCENTS.forEach((a, i) => {
			const d = 26;
			const r = rect(area.right - (ACCENTS.length - i) * 36 + 10, y.v + 9, d, d);
			const h = ui.hit(`accent/${i}`, r);
			ui.fill(r.inset(2 * h.press - 1.5 * h.glow), d * 0.5 + 2, opaque(a));
			if (s.settings.accent.every((v, k) => v === a[k])) ui.stroke(r.inset(-4), d * 0.5 + 4, 2, c.text);
			if (h.clicked) s.change((v) => Object.assign(v, { accent: [...a], accentFromArt: false, themeColors: false }));
		});
		y.v += 52;
		this.toggle(ui, s, area, y, "Accent follows the album cover", "", "accentFromArt");
		if (s.themeColors) this.toggle(ui, s, area, y, "Use the colors of the installed theme", s.store.theme?.title ?? "", "themeColors");
		this.label(ui, area, y.v, "Background", "", 330);
		const kinds = [["cover", "Cover"], ["video", "Video"], ["silk", "Colors"]];
		const kindW = kinds.reduce((n, k) => n + ui.width(k[1], 14, "semibold") + 36, 0);
		const at = Math.max(kinds.findIndex((k) => k[0] === s.settings.background), 0);
		const choice = pages.segmented(ui, "background", area.right - kindW - 8, y.v + 2, kinds.map((k) => k[1]), at);
		if (choice !== at) s.change((v) => (v.background = kinds[choice][0]));
		y.v += 56;
		if (s.settings.background === "silk") this.toggle(ui, s, area, y, "Colors follow the album cover", "", "ambientFromArt");
		else {
			this.slide(ui, s, area, y, "Background blur", 0, 1, "backgroundBlur");
			if (s.settings.background === "video") {
				ui.textIn("Plays the short looping video of a song. Songs without one show their cover.", rect(area.x, y.v, area.w, 0), 12.6, "regular", c.dim);
				y.v += 32;
			}
		}
		this.slide(ui, s, area, y, "Background light", 0, 1, "ambient");

		this.section(ui, area, y, "Motion");
		this.toggle(ui, s, area, y, "Reduce motion", "Turns off springs, transitions and moving backgrounds.", "reducedMotion");
		this.slide(ui, s, area, y, "Animation speed", 0.4, 2, "motionSpeed");
		this.toggle(ui, s, area, y, "Moving background", "Drifts slowly while music plays. Uses the graphics card all the time.", "animatedBackground");
		this.toggle(ui, s, area, y, "Sound visualizer", "Shown behind the Now Playing view.", "visualizer");
		this.toggle(ui, s, area, y, "Covers lift on hover", "", "hoverLift");
		this.toggle(ui, s, area, y, "Glass bends when pressed", "", "elastic");
		this.toggle(ui, s, area, y, "Page transitions", "", "pageMotion");

		this.section(ui, area, y, "Layout");
		this.toggle(ui, s, area, y, "Compact sidebar", "", "compactSidebar");
		this.toggle(ui, s, area, y, "Sidebar on the right", "", "sidebarRight");

		this.section(ui, area, y, "Playback");
		const options = [
			["quality", "Highest quality (320 kbps)", "Off lets Spotify choose the quality by itself."],
			["normalize", "Even out loudness", ""],
			["gapless", "Gapless playback", ""],
		];
		for (const [name, title, detail] of options) {
			if (typeof s.preferences[name] !== "boolean") continue;
			this.row(ui, area, y, title, detail, s.preferences[name], (on) => {
				s.preferences[name] = on;
				s.send("setPreference", { name, on });
			});
		}
		this.toggle(ui, s, area, y, "Lyrics effects", "Words light up, grow and glow as they are sung, like in Spicy Lyrics.", "lyricEffects");
		this.toggle(ui, s, area, y, "Lyrics", "If Spotify has none, the song title, artist, album and length are sent to lrclib.net.", "lyrics");

		this.section(ui, area, y, "Gaming Mode");
		this.toggle(ui, s, area, y, "Gaming Mode", "Stops effects and animations, so games keep the graphics card. Music carries on.", "gaming");

		this.section(ui, area, y, "Airglass");
		this.row(ui, area, y, "Airglass interface", "Off brings Spotify's normal interface back. Your profile menu or Ctrl+Alt+P turns Airglass on again.", true, () => s.window.push("disable"));
		this.toggle(ui, s, area, y, "Show performance numbers", "", "showPerformance");
		ui.textIn(
			`${s.me.name ? `Signed in as ${s.me.name}. ` : ""}Airglass is an independent extension and is not made or endorsed by Spotify.`,
			rect(area.x, y.v + 12, area.w, 0), 12.6, "regular", c.faint, 0, 2,
		);
		y.v += 52;
	},

	/** Two drops of glass over covers: one can be dragged and melts into the other. */
	sample(ui, s, area, y, floor) {
		const r = rect(area.x, y.v, area.w, 190);
		y.v += 206;
		// Glass is not clipped by the page, so it fades out before reaching the bars.
		const seen = clamp(Math.min(r.y - 56, floor - r.bottom) / 30, 0, 1);
		if (r.bottom < -20 || r.y > floor + 100) return;
		const p = s.heroPalette ?? DEFAULT_PALETTE;
		ui.gradient(r, 28, 0.6, opaque(p.accent.map((v) => v * 0.4)), opaque(p.accent.map((v) => v * 0.8)));
		const home = s.home.state === "ready" ? s.home.value : { top: [], recent: [] };
		ui.clipped(r, () => {
			const d = 104;
			[...home.top, ...home.recent].slice(0, 8).forEach((t, i) => {
				ui.coverArt(t.art, rect(r.x + 24 + i * (d + 16), r.y + 20 + (i % 2) * 46, d, d), 18, 1, icon.ALBUM);
			});
			ui.text("Drag the glass", r.x + 26, r.bottom - 30, 13, "semibold", [1, 1, 1, 0.85]);
		});
		if (seen <= 0.01) return;
		let [gx, gy] = s.sample ?? [r.w * 0.36, r.h * 0.5];
		const d = 104;
		ui.on(CHROME, () => {
			const h = ui.hit("sample", rect(r.x + gx - d * 0.5, r.y + gy - d * 0.5, d, d));
			if (ui.dragging("sample")) {
				gx = clamp(ui.input.mouse[0] - r.x, d * 0.5, r.w - d * 0.5);
				gy = clamp(ui.input.mouse[1] - r.y, d * 0.4, r.h - d * 0.4);
				s.sample = [gx, gy];
			}
			const x = ui.spring("sample~x", gx, 20, 0.55);
			const yy = ui.spring("sample~y", gy, 20, 0.55);
			const stretch = ["sample~x", "sample~y"].map((k) => clamp(ui.velocity(k) / 2600, -0.35, 0.35));
			const body = rect(r.x + x - d * 0.5, r.y + yy - d * 0.5, d, d).inset(-3 * h.press);
			const still = rect(r.x + r.w * 0.6, r.cy - 38, Math.min(190, r.w * 0.34), 76);
			ui.glass(body, { radius: d * 0.5, stretch, opacity: seen, joined: [still, 38, 44] });
			ui.faded(seen, () => ui.textIn("Airglass", rect(still.x, still.y + 25, still.w, 0), 18, "semibold", WHITE, 1));
		});
	},
};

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
})();
