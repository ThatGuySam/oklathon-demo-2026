"""Draw the flat wall show: one 48.8 m x 8.36 m picture that wraps the corner.

python show/visual.py --out DIR [--start 0 --end 959] [--stills]

Writes DIR/front/NNNNN.jpg and DIR/side/NNNNN.jpg for the 3D render, and, for a
full run, lossless-quality source videos for encoding. Every position is in
metres on the wall, so lines land on stems and windows.
"""
import argparse
import os
import subprocess
import sys

import cv2
import moderngl
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import geometry as g  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.join(HERE, "assets")
W, H = g.FRONT_PX[0] + g.SIDE_PX[0], g.FRONT_PX[1]
WM, HM = g.FRONT + g.SIDE, g.CANVAS_H
IMPACT_X, IMPACT_T, EXIT_X, EXIT_T = 17.0, 21.6, 12.2, 18.75

COMMON = f"""
#version 330
#define PI 3.14159265
const vec2 WALL = vec2({WM:.5f}, {HM:.5f});
const float FRONT = {g.FRONT:.5f};
const float PITCH = {g.PITCH:.5f};
const float ROOF = {g.ROOF:.5f};
uniform float t;
uniform float level;
uniform float swell;
float hash(float n) {{ return fract(sin(n * 12.9898) * 43758.5453); }}
float hash2(vec2 p) {{ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }}
float noise(vec2 p) {{
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x),
               mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y);
}}
float fbm(vec2 p) {{
    float a = 0.5, s = 0.0;
    for (int i = 0; i < 5; i++) {{ s += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }}
    return s;
}}
// Water surface height at x. Shared by every layer so they stay locked together.
float surf(float x) {{
    float s = 0.13 * sin(x * 0.55 - t * 1.25) + 0.07 * sin(x * 1.23 + t * 1.7 + 1.0) + 0.035 * sin(x * 2.7 - t * 2.6);
    float d = x - {IMPACT_X};
    float ring = exp(-pow((abs(d) - swell * 9.0) / 1.7, 2.0)) * swell * exp(-swell * 0.9) * 3.2;
    return level + s + ring;
}}
"""

QUAD_VS = COMMON + """
in vec2 p;
out vec2 m;
void main() { gl_Position = vec4(p, 0, 1); m = (p * 0.5 + 0.5) * WALL; }
"""

BACK_FS = COMMON + """
in vec2 m;
out vec4 color;
uniform sampler2D sea, deep, reef;
uniform float skyAmt, seaAmt, reefUp, underAmt, boost;
const float TILE_W = FRONT;
const float TILE_H = FRONT / 3.0;
const float LINE_V = 0.535;       // painted waterline, from the top

vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }

float caustic(vec2 p) {
    p = mod(p, 2.0 * PI) - 250.0;
    vec2 i = p;
    float c = 1.0;
    for (int n = 0; n < 4; n++) {
        float q = t * 0.55 * (1.0 - 3.0 / float(n + 2));
        i = p + vec2(cos(q - i.x) + sin(q + i.y), sin(q - i.y) + cos(q + i.x));
        c += 1.0 / length(vec2(p.x / (sin(i.x + q) / 0.006), p.y / (cos(i.y + q) / 0.006)));
    }
    c = 1.17 - pow(c / 4.0, 1.4);
    return clamp(pow(abs(c), 8.0), 0.0, 1.0);
}

// Two crossfaded phases of the same picture drifting along a flow, so a still
// painting of waves keeps rolling without ever resetting visibly.
vec3 flowing(sampler2D tex, vec2 uv, vec2 flow, float period) {
    float a = fract(t / period), b = fract(t / period + 0.5);
    vec3 ca = lin(texture(tex, uv - flow * (a - 0.5)).rgb);
    vec3 cb = lin(texture(tex, uv - flow * (b - 0.5) + vec2(0.0)).rgb);
    return mix(ca, cb, abs(1.0 - 2.0 * a));
}

void main() {
    float s = surf(m.x);
    float d = s - m.y;            // depth below the surface
    // Night sky, fixed to the wall.
    float fold = FRONT - abs(m.x - FRONT);            // mirrored at the corner
    vec2 suv = vec2((0.20 + fold * 0.5 / TILE_W) * 0.5, (1.0 - m.y / WALL.y) * 0.40 + 0.01);
    vec3 sky = lin(texture(sea, suv).rgb) * 1.5;
    vec2 cell = floor(m * 5.0);
    float h = hash2(cell);
    vec2 sp = fract(m * 5.0) - 0.5 - 0.35 * (vec2(hash2(cell + 7.0), hash2(cell + 13.0)) - 0.5);
    float tw = 0.55 + 0.45 * sin(t * (1.0 + 3.0 * hash2(cell + 3.0)) + h * 40.0);
    sky += vec3(0.75, 0.9, 1.0) * step(0.86, h) * tw * 2.6 * exp(-dot(sp, sp) * 210.0);
    sky *= skyAmt;

    // Painted sea, anchored to the moving surface.
    float v = LINE_V + d / TILE_H;
    vec2 uv = vec2(m.x / TILE_W * 0.5, clamp(v, 0.004, 0.996));
    uv.x += 0.002 * sin(m.y * 2.1 + t * 1.3) * smoothstep(0.0, 2.0, d);
    uv.y += 0.004 * sin(m.x * 1.7 - t * 1.6);
    vec3 painted = flowing(sea, uv, vec2(0.013, 0.004), 3.4) * 1.25;

    vec2 duv = vec2(m.x / TILE_W * 0.5 + 0.003 * sin(m.y * 1.3 + t * 0.7),
                    1.0 - (m.y + 0.7) / TILE_H + 0.006 * sin(m.x * 0.9 - t * 0.9));
    vec3 below = flowing(deep, duv, vec2(0.005, 0.010), 6.0) * 1.35;
    float ray = fbm(vec2((m.x + (WALL.y - m.y) * 0.28 * sin(m.x * 0.09)) * 0.75 - t * 0.12, t * 0.16));
    ray = pow(smoothstep(0.38, 0.82, ray), 1.6) * smoothstep(-1.0, 7.5, m.y);
    float net = caustic(m * vec2(1.5, 1.9) + vec2(t * 0.1, 0.0));
    below += vec3(0.05, 0.62, 0.66) * ray * 0.75;
    below += vec3(0.10, 0.55, 0.58) * net * 0.16 * smoothstep(0.5, 7.5, m.y);

    vec3 under = mix(painted, below, smoothstep(1.6, 4.4, d));
    under = mix(under, below, underAmt);
    float wet = smoothstep(-0.02, 0.03, d);
    // Above the surface the painted wave crests fade into the fixed sky.
    float crest = smoothstep(2.6, 0.9, -d) * seaAmt;
    float glow = exp(-max(-d, 0.0) * 2.6) * 0.16;
    vec3 c = mix(mix(sky, painted, crest) + vec3(0.05, 0.6, 0.7) * glow * seaAmt, under, wet * seaAmt);
    c += vec3(0.55, 0.95, 1.0) * exp(-pow(d / 0.045, 2.0)) * 0.55 * seaAmt * (1.0 - underAmt);

    // Reef.
    vec2 ruv = vec2(m.x / TILE_W * 0.5, 1.0 - (m.y - reefUp) / TILE_H);
    ruv.x += 0.0010 * sin(t * 1.1 + m.x * 2.0) * smoothstep(0.7, 2.6, m.y - reefUp);
    if (ruv.y < 1.0 && ruv.y > 0.0) {
        vec4 r = texture(reef, ruv);
        float shade = smoothstep(-0.2, 1.2, d);
        vec3 rc = lin(r.rgb) * (1.25 + 1.5 * net + 0.8 * ray);
        c = mix(c, rc, smoothstep(0.35, 0.75, r.a) * shade);
    }
    color = vec4(c * boost, 1.0);
}
"""

# A textured grid bent in the vertex stage. `kind`: 0 fish, 1 turtle, 2 swimming
# whale, 3 breaching whale.
SPRITE_VS = COMMON + """
in vec2 q;                       // 0..1, y down
in vec4 place;                   // x, z, length, angle
in vec4 look;                    // phase, haze, light, mirror
uniform int kind;
uniform float aspect;            // height / width
uniform float bend;
out vec2 uv;
out vec2 m;
out vec3 info;
float w(float a, float b, float x) { return smoothstep(a, b, x); }
void main() {
    uv = q;
    vec2 c = vec2(q.x - 0.5, (0.5 - q.y) * aspect);
    float ph = look.x;
    if (kind == 0) {
        float tail = 1.0 - q.x;
        c.y += 0.10 * tail * tail * sin(ph + tail * 3.4) + 0.012 * sin(ph);
    } else if (kind == 1) {
        float f = w(0.50, 0.70, q.x) * w(0.36, 0.55, q.y);        // front flipper
        vec2 o = vec2(0.22, 0.10 * aspect);
        float a = f * (0.42 * sin(ph) - 0.05);
        c = o + mat2(cos(a), sin(a), -sin(a), cos(a)) * (c - o);
        float b = w(0.24, 0.05, q.x) * w(0.52, 0.72, q.y);
        c.y += b * 0.045 * sin(ph + 1.6);
        c.y += 0.012 * sin(ph - 0.7);
    } else if (kind == 2) {
        float tail = w(0.35, 1.0, q.x);
        c.y += 0.062 * tail * tail * sin(ph - q.x * 2.4) + 0.010 * sin(ph + q.x * 3.0);
        float f = w(0.46, 0.92, q.y) * w(0.30, 0.42, q.x) * w(0.72, 0.60, q.x);
        c.x += f * 0.050 * sin(ph * 0.5);
        c.y += f * 0.030 * sin(ph * 0.5 + 0.8);
    } else {
        vec2 axis = normalize(vec2(0.73, 0.80 * aspect));
        float along = dot(c, axis);
        vec2 side = vec2(-axis.y, axis.x);
        c += side * bend * along * along * 1.2;
        float fin = w(0.52, 0.18, q.x) * w(0.42, 0.24, q.y);
        c.y += fin * fin * 0.075 * sin(ph);
        c.x += fin * 0.018 * cos(ph);
        float fluke = w(0.42, 0.12, q.x) * w(0.66, 0.90, q.y);
        c += side * fluke * 0.05 * sin(ph * 1.7 + 1.0);
    }
    if (look.w > 0.5) c.x = -c.x;
    float a = place.w;
    c = mat2(cos(a), sin(a), -sin(a), cos(a)) * c * place.z;
    m = place.xy + c;
    info = look.yzx;
    gl_Position = vec4(m / WALL * 2.0 - 1.0, 0, 1);
}
"""

SPRITE_FS = COMMON + """
in vec2 uv;
in vec2 m;
in vec3 info;                    // haze, light, phase
out vec4 color;
uniform sampler2D art;
uniform int kind;
uniform float fade;
uniform float dry;               // 1 when the sprite can leave the water
void main() {
    vec2 u = uv;
    float d = surf(m.x) - m.y;
    float wet = smoothstep(-0.03, 0.06, d);
    u += wet * dry * 0.0028 * vec2(sin(m.y * 6.0 + t * 3.0), cos(m.x * 5.0 + t * 2.6));
    vec4 c = texture(art, u);
    float a = smoothstep(0.22, 0.72, c.a);
    if (a <= 0.003) discard;
    vec3 rgb = pow(c.rgb, vec3(2.2)) * info.y;
    vec3 sea = vec3(0.004, 0.115, 0.205);
    float ripple = 0.75 + 0.6 * noise(m * vec2(1.6, 2.2) + vec2(t * 0.7, -t * 0.4));
    rgb = mix(rgb * ripple, sea * ripple * 1.6, info.x);
    if (dry > 0.5) {
        vec3 sunk = mix(rgb * vec3(0.40, 0.95, 1.05), sea * 1.3, clamp(0.22 + d * 0.13, 0.0, 0.78));
        // Moonlit rim while in the air.
        rgb = mix(rgb * 1.55, sunk, wet);
    }
    if (kind != 3) a *= smoothstep(-0.05, 0.10, d);
    color = vec4(rgb * a, a) * fade;
}
"""

# Water and foam that pass in front of the breaching whale.
FRONT_FS = COMMON + """
in vec2 m;
out vec4 color;
uniform sampler2D sea;
uniform float amount;
const float TILE_W = FRONT;
const float TILE_H = FRONT / 3.0;
void main() {
    float s = surf(m.x) - 0.12 + 0.10 * sin(m.x * 1.9 + t * 2.0);
    float d = s - m.y;
    vec2 uv = vec2((m.x / TILE_W + 0.31) * 0.5 + t * 0.002, clamp(0.545 + d / TILE_H, 0.0, 1.0));
    float a1 = fract(t / 2.8), a2 = fract(t / 2.8 + 0.5);
    vec2 flow = vec2(-0.015, 0.004);
    vec3 c = mix(texture(sea, uv - flow * (a1 - 0.5)).rgb, texture(sea, uv - flow * (a2 - 0.5)).rgb, abs(1.0 - 2.0 * a1));
    float lum = dot(c, vec3(0.2, 0.6, 0.2));
    float body = smoothstep(-0.02, 0.10, d) * smoothstep(1.9, 0.0, d) * 0.62;
    float foam = smoothstep(0.42, 0.75, lum) * smoothstep(-0.55, -0.05, d) * smoothstep(1.5, 0.2, d);
    float a = clamp(max(body, foam), 0.0, 1.0) * amount;
    color = vec4(pow(c, vec3(2.2)) * 1.35 * a, a);
}
"""

# Painted splash, unrolled upward with height control. Additive.
SPLASH_FS = COMMON + """
in vec2 m;
out vec4 color;
uniform sampler2D art;
uniform vec4 box;                // centre x, base z, width, height
uniform float gain, age;
void main() {
    vec2 u = vec2((m.x - box.x) / box.z + 0.5, (m.y - box.y) / box.w);
    if (u.x < 0.0 || u.x > 1.0 || u.y < 0.0 || u.y > 1.0) { color = vec4(0); return; }
    u += (vec2(noise(m * 0.9 + age * 1.3), noise(m * 0.9 + 9.0 - age * 1.1)) - 0.5) * 0.34 * (0.4 + age) / box.zw;
    u.x = 0.5 + (u.x - 0.5) * (1.0 - 0.10 * age * u.y);
    vec3 c = pow(texture(art, vec2(u.x, 1.0 - u.y)).rgb, vec3(2.0));
    float tear = smoothstep(age * 0.55 - 0.30, age * 0.55 + 0.25, fbm(m * 2.1 + vec2(0, -age * 1.6)) + 0.25);
    float edge = smoothstep(0.0, 0.10, u.x) * smoothstep(1.0, 0.90, u.x) * smoothstep(0.0, 0.06, u.y) * smoothstep(1.0, 0.9, u.y);
    color = vec4(c * gain * tear * edge, 0.0);
}
"""

DOT_VS = COMMON + """
in vec2 q;
in vec4 spot;                    // x, z, half length, half width
in vec4 tint;                    // rgb, angle
out vec2 k;
out vec3 col;
void main() {
    k = q * 2.0 - 1.0;
    float a = tint.w;
    vec2 c = mat2(cos(a), sin(a), -sin(a), cos(a)) * (k * spot.zw);
    col = tint.rgb;
    gl_Position = vec4((spot.xy + c) / WALL * 2.0 - 1.0, 0, 1);
}
"""

DOT_FS = COMMON + """
in vec2 k;
in vec3 col;
out vec4 color;
void main() {
    float r = dot(k, k);
    if (r > 1.0) discard;
    color = vec4(col * pow(1.0 - r, 2.2), 0.0);
}
"""

# Light drawn on the real stems and window frames, plus the closing sign.
ARCH_FS = COMMON + """
in vec2 m;
out vec4 color;
uniform float wake, sleep, ambient, sign, signGlow, flash;
uniform vec4 rects[18];
uniform int rectCount;
uniform sampler2D sdf;           // distance to the sign strokes, metres / 0.6
float line(float d, float w) { return exp(-pow(d / w, 2.0)); }
void main() {
    vec3 c = vec3(0);
    vec3 cyan = vec3(0.05, 0.62, 0.95), hot = vec3(0.80, 0.97, 1.0), coral = vec3(1.0, 0.26, 0.10);
    float k = floor(m.x / PITCH);
    for (float j = -1.0; j <= 1.0; j++) {
        float id = k + j;
        if (id < 0.0 || id > 39.0) continue;
        float x = (id + 0.5) * PITCH, away = abs(id - 11.5);
        float up = clamp((wake - away * 0.055) / 0.85, 0.0, 1.0);
        up = 1.0 - pow(1.0 - up, 3.0);
        float top = up * ROOF;
        float down = clamp((sleep - away * 0.035) / 0.8, 0.0, 1.0);
        float base = down * down * ROOF;
        if (up <= 0.0 || down >= 1.0) continue;
        float in_ = smoothstep(top + 0.02, top - 0.05 - 1.1 * step(0.999, up), m.y) * smoothstep(base - 0.02, base + 0.05, m.y);
        float d = m.x - x;
        float chase = pow(0.5 + 0.5 * sin(wake * 3.6 - away * 0.42 + m.y * 0.35), 6.0);
        float e = 0.42 + 1.5 * chase + flash * 1.6;
        vec3 tone = mix(cyan, coral, 0.85 * pow(0.5 + 0.5 * sin(away * 0.33 - wake * 1.7), 3.0));
        c += (hot * line(d, 0.045) * 0.9 + tone * line(d, 0.13) * 0.8 + tone * line(d, 0.42) * 0.16) * in_ * e * ambient;
        float tip = line(m.y - top, 0.16) * line(d, 0.13) * step(up, 0.999);
        c += hot * tip * 5.0;
    }
    for (int i = 0; i < rectCount; i++) {
        vec4 r = rects[i];
        vec2 mid = (r.xy + r.zw) * 0.5, half_ = (r.zw - r.xy) * 0.5 + 0.03;
        vec2 p = m - mid, a = abs(p) - half_;
        float d = length(max(a, 0.0)) + min(max(a.x, a.y), 0.0);
        if (abs(d) > 0.8) continue;
        float grow = clamp((wake - 1.1 - abs(mid.x - 14.6) * 0.045) / 0.7, 0.0, 1.0);
        float around = abs(atan(p.x, -p.y)) / PI;
        float show = smoothstep(grow * 1.08, grow * 1.08 - 0.06, around) * step(0.001, grow) * (1.0 - smoothstep(0.0, 0.5, sleep));
        c += (hot * line(d, 0.035) + vec3(1.0, 0.50, 0.16) * line(d, 0.13) * 0.8) * show * 1.5 * ambient;
    }
    if (sign > 0.0 && m.x < FRONT) {
        float d = texture(sdf, vec2(m.x / FRONT, 1.0 - m.y / WALL.y)).r * 0.6;
        float sweep = smoothstep(-0.3, 0.3, sign * (FRONT * 0.62) - abs(m.x - FRONT * 0.5));
        c += (hot * smoothstep(0.052, 0.018, d) * 2.1 + cyan * exp(-d * 6.5) * 0.85 + cyan * pow(1.0 - d / 0.6, 2.0) * 0.12) * sweep * signGlow;
    }
    color = vec4(c, 0.0);
}
"""

POST_FS = COMMON + """
in vec2 m;
out vec4 color;
uniform sampler2D base, soft, wide;
uniform float master;
void main() {
    vec2 uv = m / WALL;
    vec3 c = texture(base, uv).rgb + texture(soft, uv).rgb * 0.30 + texture(wide, uv).rgb * 0.22;
    c *= master;
    // Nothing above the roof edge on the side wall, which has no canopy.
    if (m.x > FRONT) c *= smoothstep(ROOF + 0.02, ROOF - 0.04, m.y);
    c = c * (1.0 + c / 5.0) / (1.0 + c * 0.62);          // soft shoulder
    c = pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
    c += (hash2(gl_FragCoord.xy + fract(t) * 100.0) - 0.5) / 255.0;
    color = vec4(c, 1.0);
}
"""

BLUR_FS = COMMON + """
in vec2 m;
out vec4 color;
uniform sampler2D src;
uniform vec2 dir;
uniform float cut;
void main() {
    vec2 uv = m / WALL;
    vec3 c = vec3(0);
    float s = 0.0;
    for (int i = -8; i <= 8; i++) {
        float w = exp(-float(i * i) / 22.0);
        vec3 x = min(texture(src, uv + dir * float(i)).rgb, vec3(6.0));
        c += max(x - cut, 0.0) * w;
        s += w;
    }
    color = vec4(c / s, 1.0);
}
"""


def ease(x):
    x = np.clip(x, 0.0, 1.0)
    return x * x * (3 - 2 * x)


def key(t, *pairs):
    """Smoothly eased keyframes."""
    if t <= pairs[0][0]:
        return pairs[0][1]
    for (a, va), (b, vb) in zip(pairs, pairs[1:]):
        if t <= b:
            return va + (vb - va) * float(ease((t - a) / (b - a)))
    return pairs[-1][1]


# ---------- the closing sign: hand-built stroke letters, so no font licence ----------
def sign_strokes():
    """Polylines in metres on the front wall."""
    glyph = {
        "S": [[(1, .88), (.86, 1), (.14, 1), (0, .88), (0, .62), (.14, .5), (.86, .5), (1, .38), (1, .12), (.86, 0), (.14, 0), (0, .12)]],
        "T": [[(0, 1), (1, 1)], [(.5, 1), (.5, 0)]],
        "A": [[(0, 0), (0, .72), (.28, 1), (.72, 1), (1, .72), (1, 0)], [(0, .40), (1, .40)]],
        "R": [[(0, 0), (0, 1), (.86, 1), (1, .88), (1, .60), (.86, .48), (0, .48)], [(.50, .48), (1, 0)]],
        "P": [[(0, 0), (0, 1), (.86, 1), (1, .88), (1, .56), (.86, .44), (0, .44)]],
        "C": [[(1, .86), (.86, 1), (.14, 1), (0, .86), (0, .14), (.14, 0), (.86, 0), (1, .14)]],
        "E": [[(1, 1), (0, 1), (0, 0), (1, 0)], [(0, .5), (.82, .5)]],
        "4": [[(.76, 0), (.76, 1), (0, .32), (1, .32)]],
        "6": [[(.92, 1), (.14, 1), (0, .86), (0, .12), (.14, 0), (.86, 0), (1, .12), (1, .44), (.86, .56), (0, .56)]],
    }
    text, height, wide, gap = "STARSPACE46", 0.86, 1.02, 0.54
    span = len(text) * wide + (len(text) - 1) * gap
    x = g.FRONT / 2 - span / 2
    out = []
    for ch in text:                       # the band between the two window rows
        for poly in glyph[ch]:
            out.append([(x + a * wide, 2.86 + b * height) for a, b in poly])
        x += wide + gap
    cx, cz, r1, r2 = 14.63, 5.52, 1.42, 0.60      # star between the upper windows
    star = []
    for i in range(11):
        r = r1 if i % 2 == 0 else r2
        a = np.pi / 2 + i * np.pi / 5
        star.append((cx + r * np.cos(a), cz + r * np.sin(a)))
    out.append(star)
    return out


def sign_maps():
    w, h = g.FRONT_PX
    mask = np.full((h, w), 255, np.uint8)
    sx, sy = w / g.FRONT, h / HM
    points = []
    for poly in sign_strokes():
        pts = np.array([[x * sx, h - z * sy] for x, z in poly])
        cv2.polylines(mask, [np.round(pts * 16).astype(np.int32)], False, 0, 1, cv2.LINE_8, 4)
        for (x0, z0), (x1, z1) in zip(poly, poly[1:]):
            n = max(2, int(np.hypot(x1 - x0, z1 - z0) / 0.045))
            s = np.linspace(0, 1, n, endpoint=False)
            points.append(np.c_[x0 + (x1 - x0) * s, z0 + (z1 - z0) * s])
    dist = cv2.distanceTransform(mask, cv2.DIST_L2, 5) / sx / 0.6
    return np.clip(dist, 0, 1).astype("f4"), np.vstack(points)


# ---------- whale path ----------
def breach(t):
    """Centre, angle and bend of the breaching whale."""
    s = t - EXIT_T
    x = key(t, (17.6, 9.2), (20.3, 13.0), (21.0, 13.2), (23.6, 17.8))    # face and throat stay between window bays 9 and 15
    z = key(t, (17.6, -5.2), (20.25, 3.35), (20.95, 3.42), (23.5, -5.8))
    a = key(t, (17.6, 0.26), (20.3, 0.05), (21.0, -0.05), (23.2, -1.02))
    b = key(t, (17.6, -0.10), (20.2, 0.13), (21.2, 0.10), (23.0, -0.22))
    return x, z, a, b, s


class Spray:
    """Ballistic droplets, evaluated in closed form so any frame can be drawn alone."""

    def __init__(self, targets):
        rng = np.random.default_rng(46)
        born, x, z, vx, vz, size, life, tone = [], [], [], [], [], [], [], []

        def add(n, when, px, pz, ux, uz, r, l):
            born.append(when), x.append(px), z.append(pz), vx.append(ux), vz.append(uz)
            size.append(r), life.append(l), tone.append(rng.random(n))

        n = 8000                                            # leaving the water
        when = EXIT_T + rng.gamma(1.6, 0.28, n)
        side = rng.normal(0, 1, n)
        add(n, when, EXIT_X - 0.6 + (when - EXIT_T) * 0.9 + side * 0.75, 3.15 + rng.random(n) * 0.5,
            side * 1.5 + rng.normal(0.2, 0.8, n), rng.gamma(3.2, 1.15, n), rng.gamma(2, 0.007, n) + 0.007, rng.uniform(1.3, 2.8, n))
        n = 9000                                            # shed from fin, back and jaw
        when = rng.uniform(EXIT_T + 0.4, 21.8, n)
        a, b = rng.random(n), rng.random(n)
        ux = np.where(b < 0.45, -0.47 + 0.42 * a, -0.18 + 0.62 * a)
        uz = np.where(b < 0.45, 0.26 - 0.07 * a, -0.06 + 0.32 * a)
        L = 12.4
        px, pz, keep = np.zeros(n), np.zeros(n), np.ones(n, bool)
        for i in range(n):
            cx, cz, an, _, _ = breach(when[i])
            px[i] = cx + L * (ux[i] * np.cos(an) - uz[i] * np.sin(an))
            pz[i] = cz + L * (ux[i] * np.sin(an) + uz[i] * np.cos(an))
        pz[pz < 3.0] = -50
        add(n, when, px, pz, rng.normal(-0.5, 0.7, n), rng.normal(0.5, 0.7, n), rng.gamma(2, 0.006, n) + 0.006, rng.uniform(1.0, 2.2, n))
        n = 24000                                           # landing
        when = IMPACT_T + rng.gamma(1.4, 0.22, n)
        side = rng.normal(0, 1, n)
        add(n, when, IMPACT_X + side * 2.6, 3.0 + rng.random(n) * 0.6, side * 3.8 + rng.normal(0, 1.2, n),
            rng.gamma(3.6, 1.55, n), rng.gamma(2, 0.008, n) + 0.008, rng.uniform(1.4, 3.2, n))
        self.born, self.x, self.z, self.vx, self.vz, self.size, self.life, self.tone = map(np.concatenate, (born, x, z, vx, vz, size, life, tone))
        # Some landing droplets hang in the air, then settle onto the sign.
        k = len(targets)
        self.home = targets + rng.normal(0, 0.012, targets.shape)
        ang = rng.uniform(0.12, np.pi - 0.12, k)
        reach = rng.uniform(2.5, 15, k)
        self.air = np.c_[np.clip(IMPACT_X + np.cos(ang) * reach * 1.25, 0.2, g.FRONT - 0.2), np.clip(3.4 + np.sin(ang) * reach * 0.42, 0.8, 7.7)]
        self.lag, self.kr, self.kt = rng.random(k), rng.uniform(0.018, 0.036, k), rng.random(k)

    def dots(self, t):
        a = t - self.born
        on = (a > 0) & (a < self.life)
        a, life = a[on], self.life[on]
        drag, grav = 0.55, 4.6
        k = (1 - np.exp(-drag * a)) / drag
        x = self.x[on] + self.vx[on] * k
        z = self.z[on] + (self.vz[on] + grav / drag) * k - grav / drag * a
        vx = self.vx[on] * np.exp(-drag * a)
        vz = (self.vz[on] + grav / drag) * np.exp(-drag * a) - grav / drag
        speed = np.hypot(vx, vz)
        r = self.size[on]
        light = np.minimum(a / 0.08, 1) * (1 - a / life) ** 0.7 * (0.5 + 1.1 * self.tone[on])
        col = np.c_[0.55 + 0.4 * self.tone[on], 0.90 + 0 * a, 1.0 + 0 * a] * light[:, None] * 1.15
        out = [np.c_[x, z, r * (1 + speed * 0.22), r, col, np.arctan2(vz, vx)]]
        if IMPACT_T + 0.25 < t < 31.4:
            born = IMPACT_T + 0.25
            u = 1 - np.exp(-(t - born) * 1.9)
            start = np.array([[IMPACT_X, 4.0]])
            drift = np.c_[0.16 * np.sin(t * 0.9 + self.kt * 40), 0.12 * np.cos(t * 0.7 + self.lag * 40)]
            air = start + (self.air - start) * u + drift
            s = ease((t - 25.3 - self.lag * 1.5) / 1.7)[:, None]
            p = air + (self.home - air) * s
            arc = np.sin(s[:, 0] * np.pi)
            p[:, 1] += arc * 0.5 * (self.kt - 0.5)
            tw = 0.6 + 0.4 * np.sin(t * (2 + 5 * self.kt) + self.lag * 30)
            fade = min((t - born) / 0.5, 1) * float(1 - ease((t - 30.2) / 1.0))
            light = tw * fade * (1.15 - 0.45 * s[:, 0])
            r = self.kr * (1 - 0.35 * s[:, 0])
            col = np.c_[0.62 + 0.3 * self.kt, 0.92 + 0 * r, 1.0 + 0 * r] * light[:, None] * 1.5
            out.append(np.c_[p, r, r, col, 0 * r])
        return np.vstack(out).astype("f4")


class Bubbles:
    def __init__(self):
        rng = np.random.default_rng(7)
        n = 900
        self.x, self.p, self.s, self.v = rng.uniform(0, WM, n), rng.random(n), rng.gamma(2, 0.012, n) + 0.012, rng.uniform(0.7, 1.6, n)
        self.near = rng.random(n)

    def dots(self, t, level, amount):
        if amount <= 0:
            return np.zeros((0, 8), "f4")
        z = ((self.p * 11 + t * self.v) % 11) - 0.8
        x = self.x + 0.10 * np.sin(t * 2.2 + self.p * 50)
        ok = z < level - 0.1
        light = amount * (0.12 + 0.5 * self.near**3)
        col = np.c_[0.35 * light, 0.9 * light, 1.0 * light]
        return np.c_[x, z, self.s, self.s, col, 0 * x][ok].astype("f4")


class Fish:
    """Three schools on smooth paths. Rows are x, z, length, angle, phase, haze, light, mirror."""

    def __init__(self):
        rng = np.random.default_rng(12)
        self.rows = []
        # count, start, seconds to cross, direction, height, spread x/z, size, haze
        for n, t0, cross, way, z0, sx, sz, size, haze in (
                (190, 8.4, 9.5, 1, 5.3, 6.5, 1.25, 0.66, 0.38),
                (150, 7.4, 11.0, -1, 3.7, 7.0, 0.95, 0.50, 0.55),
                (84, 11.0, 6.8, 1, 3.9, 5.4, 1.95, 1.08, 0.02)):
            off = np.clip(rng.normal(0, 1, (n, 2)), -2.2, 2.2) * [sx * 0.5, sz * 0.5]
            self.rows.append((off, rng.random((n, 4)), t0, cross, way, z0, size, haze))

    def at(self, t):
        out = []
        for off, r, t0, cross, way, z0, size, haze in self.rows:
            s = (t - t0) / cross
            if not -0.25 < s < 1.3:
                continue

            def where(tt):
                q = (tt - t0) / cross
                lane = -9 + q * (WM + 18)
                x = lane + off[:, 0] * (1 + 0.12 * np.sin(tt * 0.6 + r[:, 0] * 6))
                squeeze = 0.72 + 0.42 * np.sin(x * 0.17 + tt * 0.35)
                z = z0 + 0.95 * np.sin(x * 0.20 - tt * 0.45) + off[:, 1] * squeeze + 0.07 * np.sin(tt * 2.1 + r[:, 1] * 30)
                return (x if way > 0 else WM - x), z

            x, z = where(t)
            x2, z2 = where(t + 0.05)
            slope = np.arctan2(z2 - z, np.abs(x2 - x))
            length = size * (0.72 + 0.56 * r[:, 2])
            mirror = np.full_like(x, 0.0 if way > 0 else 1.0)
            angle = slope if way > 0 else -slope
            depth = np.clip(haze + 0.16 * (r[:, 3] - 0.5), 0, 0.9)
            glint = 1.6 + 1.5 * np.maximum(0, np.sin(x * 0.7 + t * 2.0 + r[:, 0] * 3)) ** 4
            out.append(np.c_[x, z, length, angle, t * (9 + 4 * r[:, 1]) + r[:, 0] * 6.3, depth, glint, mirror][np.argsort(-depth)])
        return np.vstack(out).astype("f4") if out else np.zeros((0, 8), "f4")


class Show:
    def __init__(self):
        self.ctx = moderngl.create_context(standalone=True, backend="egl", require=330)
        print("GPU", self.ctx.info["GL_RENDERER"], flush=True)
        c = self.ctx
        self.tex = {}
        for name in ("bg-sky-sea", "bg-deep", "reef", "whale-breach", "whale-swim", "turtle", "fish-a", "splash-crown", "spray"):
            path = next((p for p in (os.path.join(ART, name + e) for e in (".webp", ".png")) if os.path.exists(p)), None)
            if not path:
                sys.exit(f"Missing artwork {name} in {ART}")
            im = cv2.imread(path, cv2.IMREAD_UNCHANGED)
            im = cv2.cvtColor(im, cv2.COLOR_BGRA2RGBA if im.shape[2] == 4 else cv2.COLOR_BGR2RGB)
            if im.shape[2] == 4:
                im = bleed(im)
            tx = c.texture((im.shape[1], im.shape[0]), im.shape[2], im.tobytes(), alignment=1)
            tx.build_mipmaps()
            tx.anisotropy = 8
            tx.repeat_x = tx.repeat_y = False
            if name in ("bg-sky-sea", "bg-deep", "reef"):
                # Mirror at the corner so the picture joins itself on the side wall.
                im = np.hstack([im, im[:, ::-1]])
                tx = c.texture((im.shape[1], im.shape[0]), im.shape[2], im.tobytes(), alignment=1)
                tx.build_mipmaps()
                tx.repeat_x, tx.repeat_y = True, False
            self.tex[name] = (tx, im.shape[0] / im.shape[1])
        dist, targets = sign_maps()
        self.sdf = c.texture((dist.shape[1], dist.shape[0]), 1, dist.tobytes(), dtype="f4")
        self.sdf.filter = (moderngl.LINEAR, moderngl.LINEAR)
        self.quad = c.buffer(np.array([-1, -1, 1, -1, -1, 1, 1, 1], "f4").tobytes())
        self.pass_ = {k: self.full(fs) for k, fs in dict(back=BACK_FS, front=FRONT_FS, splash=SPLASH_FS, arch=ARCH_FS, post=POST_FS, blur=BLUR_FS).items()}
        nx, ny = 56, 28
        gx, gy = np.meshgrid(np.linspace(0, 1, nx + 1), np.linspace(0, 1, ny + 1))
        self.grid = c.buffer(np.c_[gx.ravel(), gy.ravel()].astype("f4").tobytes())
        i = np.arange((nx + 1) * ny).reshape(ny, nx + 1)[:, :-1].ravel()
        self.gridIndex = c.buffer(np.c_[i, i + 1, i + nx + 1, i + 1, i + nx + 2, i + nx + 1].astype("i4").tobytes())
        self.sprite = c.program(vertex_shader=SPRITE_VS, fragment_shader=SPRITE_FS)
        self.rows = c.buffer(reserve=1200 * 32, dynamic=True)
        self.spriteVao = c.vertex_array(self.sprite, [(self.grid, "2f", "q"), (self.rows, "4f 4f/i", "place", "look")], self.gridIndex)
        self.dot = c.program(vertex_shader=DOT_VS, fragment_shader=DOT_FS)
        self.corner = c.buffer(np.array([0, 0, 1, 0, 0, 1, 1, 1], "f4").tobytes())
        self.dotRows = c.buffer(reserve=60000 * 32, dynamic=True)
        self.dotVao = c.vertex_array(self.dot, [(self.corner, "2f", "q"), (self.dotRows, "4f 4f/i", "spot", "tint")])

        def target(w, h, kind="f2"):
            tx = c.texture((w, h), 4, dtype=kind)
            tx.repeat_x = tx.repeat_y = False
            return c.framebuffer([tx])

        self.hdr = target(W, H)
        self.small = [target(W // 4, H // 4) for _ in range(2)]
        self.tiny = [target(W // 16, H // 16) for _ in range(2)]
        self.final = c.framebuffer([c.texture((W, H), 4)])
        self.spray, self.bubbles, self.fish = Spray(targets), Bubbles(), Fish()
        rects = [(a, lo, b, hi) for a, b, lo, hi, _ in g.openings()] + [(g.FRONT + a, lo, g.FRONT + b, hi) for a, b, lo, hi, _ in g.openings(True)]
        self.rects = rects

    def full(self, fs):
        p = self.ctx.program(vertex_shader=QUAD_VS, fragment_shader=fs)
        return p, self.ctx.vertex_array(p, [(self.quad, "2f", "p")])

    @staticmethod
    def put(p, **kw):
        for k, v in kw.items():
            if k in p:
                p[k].value = v

    def run(self, name, **kw):
        p, vao = self.pass_[name]
        self.put(p, t=self.t, level=self.level, swell=self.swell, **kw)
        vao.render(moderngl.TRIANGLE_STRIP)

    def sprites(self, name, kind, rows, fade=1.0, dry=0.0, bend=0.0):
        rows = np.atleast_2d(np.asarray(rows, "f4"))
        if not len(rows):
            return
        tx, aspect = self.tex[name]
        tx.use(0)
        self.rows.orphan()
        self.rows.write(rows.tobytes())
        self.put(self.sprite, t=self.t, level=self.level, swell=self.swell, art=0, kind=kind, aspect=aspect, fade=fade, dry=dry, bend=bend)
        self.spriteVao.render(moderngl.TRIANGLES, instances=len(rows))

    def dots(self, rows):
        if not len(rows):
            return
        self.dotRows.orphan()
        self.dotRows.write(rows.tobytes())
        self.dotVao.render(moderngl.TRIANGLE_STRIP, instances=len(rows))

    def splash(self, name, x, base, width, height, gain, age):
        self.tex[name][0].use(0)
        self.run("splash", art=0, box=(x, base, width, height), gain=gain, age=age)

    def frame(self, t):
        c = self.ctx
        self.t = t
        self.level = key(t, (4.9, -1.4), (9.6, 9.9), (15.4, 9.9), (18.1, 3.15), (24.4, 3.05), (26.6, -2.2))
        self.swell = max(0.0, (t - IMPACT_T) * 1.05) if t < 27 else 0.0
        self.hdr.use()
        c.clear(0, 0, 0, 1)
        c.disable(moderngl.BLEND)
        for i, n in enumerate(("bg-sky-sea", "bg-deep", "reef")):
            self.tex[n][0].use(i)
        sky = key(t, (2.8, 0.0), (5.6, 0.75), (8.0, 1.0), (26.0, 1.0), (30.0, 0.5), (31.2, 0.0))
        under = key(t, (8.4, 0.0), (9.8, 1.0), (15.4, 1.0), (16.8, 0.0))
        self.run("back", sea=0, deep=1, reef=2, skyAmt=sky, underAmt=under, boost=1.12,
                 seaAmt=key(t, (4.9, 0.0), (5.5, 1.0), (25.6, 1.0), (26.8, 0.0)),
                 reefUp=key(t, (6.2, -4.6), (9.4, -1.0), (15.6, -1.0), (18.0, -2.15), (24.4, -2.15), (26.2, -5.0)))
        c.enable(moderngl.BLEND)
        c.blend_func = moderngl.ONE, moderngl.ONE_MINUS_SRC_ALPHA
        fish = self.fish.at(t)
        if 7.0 < t < 22:
            back = fish[fish[:, 5] > 0.25] if len(fish) else fish
            self.sprites("fish-a", 0, back)
        if 9.4 < t < 17.6:                     # the whale crosses both walls, right to left
            s = (t - 9.4) / 7.9
            x = WM + 8 - s * (WM + 20)
            z = 4.35 + 0.55 * np.sin(s * 5.0 + 0.6)
            self.sprites("whale-swim", 2, [x, z, 15.0, 0.06 * np.cos(s * 5.0 + 0.6), t * 1.9, 0.10, 1.95, 0])
        if 9.6 < t < 18.8:
            s = (t - 9.6) / 8.6
            self.sprites("turtle", 1, [-3 + s * 24, 2.35 + 0.45 * np.sin(s * 6), 3.9, 0.10 * np.cos(s * 6), t * 2.3, 0.0, 1.55, 0])
            self.sprites("turtle", 1, [WM + 3 - s * 21, 5.7 + 0.35 * np.sin(s * 5 + 2), 1.9, -0.08 * np.cos(s * 5 + 2), t * 2.6 + 2, 0.34, 1.35, 1])
        if len(fish):
            self.sprites("fish-a", 0, fish[fish[:, 5] <= 0.25])
        if 17.6 < t < 23.7:
            x, z, a, b, _ = breach(t)
            self.sprites("whale-breach", 3, [x, z, 12.4, a, t * 2.1, 0.0, 1.35, 0], dry=1.0, bend=b)
        near = key(t, (16.8, 0.0), (18.2, 1.0), (24.6, 1.0), (26.0, 0.0))
        if near > 0:
            self.tex["bg-sky-sea"][0].use(0)
            self.run("front", sea=0, amount=near)
        c.blend_func = moderngl.ONE, moderngl.ONE
        if EXIT_T - 0.2 < t < EXIT_T + 2.6:    # water thrown up as the whale leaves
            q = (t - EXIT_T + 0.2) / 2.8
            self.splash("splash-crown", EXIT_X - 1.0 + q * 1.4, self.level - 0.75, 7.5 + 2.5 * q, 0.4 + 4.4 * np.sin(min(q * 1.25, 1) * np.pi) ** 0.8, 0.62 * (1 - q) ** 0.7, q * 1.5)
        if IMPACT_T < t < IMPACT_T + 3.6:      # and as it lands
            q = (t - IMPACT_T) / 3.6
            grow = 1 - np.exp(-q * 7)
            fall = float(ease((q - 0.35) / 0.65))
            self.splash("splash-crown", IMPACT_X, self.level - 1.7, 13 + 15 * grow, (1.0 + 8.6 * grow) * (1 - 0.7 * fall), 1.15 * (1 - fall) ** 1.2, q * 1.9)
            self.splash("spray", IMPACT_X + 1, 1.8, 24 + 12 * grow, 7.5, 0.55 * np.sin(min(q * 1.1, 1) * np.pi), q)
        self.put(self.dot, t=t, level=self.level, swell=self.swell)
        self.dots(self.bubbles.dots(t, self.level, key(t, (6.5, 0.0), (9.0, 1.0), (16.5, 1.0), (18.5, 0.25), (24.5, 0.0))))
        self.dots(self.spray.dots(t))
        ambient = key(t, (5.2, 1.0), (8.6, 0.0), (26.2, 0.0), (27.8, 0.34), (31.0, 0.34))
        flash = float(ease((t - 4.05) / 0.5)) * np.exp(-max(0.0, t - 4.55) * 3.2)      # swell, not a strobe
        if ambient > 0.001 or t > 25:
            self.sdf.use(0)
            p, _ = self.pass_["arch"]
            pad = self.rects + [(0.0, 0.0, 0.0, 0.0)] * (18 - len(self.rects))
            self.run("arch", sdf=0, wake=max(0.0, t - 1.5) if t < 15 else max(0.0, t - 26.2) * 1.6, sleep=max(0.0, t - 29.9), ambient=ambient, flash=float(flash),
                     sign=float(ease((t - 26.6) / 1.8)), signGlow=key(t, (26.6, 0.0), (28.4, 1.0), (30.2, 1.0), (31.1, 0.0)), rects=pad, rectCount=len(self.rects))
        c.disable(moderngl.BLEND)
        for chain, src, cut in ((self.small, self.hdr, 0.55), (self.tiny, self.small[0], 0.0)):
            w, h = chain[0].size
            for i, (dst, tx) in enumerate(((chain[1], src), (chain[0], chain[1]))):
                dst.use()
                tx.color_attachments[0].use(0)
                self.run("blur", src=0, dir=((1.0 / w, 0.0) if i == 0 else (0.0, 1.0 / h)), cut=cut if i == 0 else 0.0)
        self.final.use()
        for i, fb in enumerate((self.hdr, self.small[0], self.tiny[0])):
            fb.color_attachments[0].use(i)
        burst = 1 + 0.55 * np.exp(-((t - IMPACT_T - 0.12) / 0.16) ** 2)
        self.run("post", base=0, soft=1, wide=2, master=float(burst * key(t, (1.4, 0.0), (1.6, 1.0), (30.9, 1.0), (31.4, 0.0))))
        data = np.frombuffer(self.final.read(components=3, alignment=1), np.uint8).reshape(H, W, 3)
        return data[::-1]


def bleed(im):
    """Push edge colours into transparent pixels so mipmaps have no dark fringe."""
    solid = (im[..., 3] > 200).astype("f4")
    rgb, weight = im[..., :3].astype("f4") * solid[..., None], solid
    out = im.copy()
    fill, have = rgb.copy(), weight.copy()
    for k in (5, 15, 45, 135):
        b = cv2.blur(rgb, (k, k))
        w = cv2.blur(weight, (k, k))
        new = (have < 0.5) & (w > 1e-3)
        fill[new] = b[new] / w[new][:, None]
        have[new] = 1
    hole = solid < 0.5
    out[..., :3][hole] = np.clip(fill[hole], 0, 255)
    return out


def encoder(path, w, h):
    return subprocess.Popen(["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(g.FPS), "-i", "-",
                             "-vf", "scale=out_color_matrix=bt709:out_range=tv", "-c:v", "libx264", "-preset", "veryfast", "-crf", "10", "-pix_fmt", "yuv444p",
                             "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", path], stdin=subprocess.PIPE)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--start", type=int, default=0)
    ap.add_argument("--end", type=int, default=g.FRAMES - 1)
    ap.add_argument("--step", type=int, default=1)
    ap.add_argument("--wrap", action="store_true", help="write one wide still per frame instead of front and side")
    ap.add_argument("--video", action="store_true", help="also write front.mkv and side.mkv masters")
    a = ap.parse_args()
    show = Show()
    fw = g.FRONT_PX[0]
    names = ["wrap"] if a.wrap else ["front", "side"]
    for n in names:
        os.makedirs(os.path.join(a.out, n), exist_ok=True)
    pipes = [encoder(os.path.join(a.out, "front.mkv"), *g.FRONT_PX), encoder(os.path.join(a.out, "side.mkv"), *g.SIDE_PX)] if a.video else []
    for f in range(a.start, a.end + 1, a.step):
        im = show.frame(f / g.FPS)
        parts = [im] if a.wrap else [im[:, :fw], im[:, fw:]]
        for n, part in zip(names, parts):
            cv2.imwrite(os.path.join(a.out, n, f"{f:05d}.jpg"), cv2.cvtColor(part, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 96])
        for p, part in zip(pipes, parts):
            p.stdin.write(np.ascontiguousarray(part).tobytes())
        if f % 30 == 0:
            print("FRAME", f, flush=True)
    for p in pipes:
        p.stdin.close()
        if p.wait():
            sys.exit("ffmpeg failed")
