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
