// A glass sphere with liquid in it, traced per pixel: the light enters the glass, bends, crosses the wall, meets air or liquid in the
// hollow, the surface of the liquid (from above or from below), and leaves through the back. What makes it read as real at 26 px:
//  - the eye looks a little down, so the surface is an ellipse with a front and a back edge, not a line;
//  - the wall has a thickness: a ring where the light only crosses glass, bright on one side and dark on the other;
//  - the liquid takes light by the length of the way through it, and gathers it low, on the side away from the lamp;
//  - the liquid climbs the glass a little where it touches it, and that edge catches the light;
//  - the lamps are only in the reflections and in what the glass bends, once on the front and once, upside down, on the back wall.
// The page behind shows through by alpha: the sphere is drawn on whatever it lies on.
export const VERT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'

export const FRAG = `precision highp float;
uniform vec2 uRes;      // pixels of the square
uniform float uPad;     // half width of the square in radii
uniform float uLevel;   // height of the liquid, -1..1 of the hollow
uniform vec2 uTilt;     // slope of the surface
uniform vec2 uWave;     // strength and phase of the ripples
uniform vec3 uLiq;      // colour of the liquid
uniform float uLight;   // 1 on a light page
uniform float uIn;      // radius of the hollow
uniform float uDense;   // how much light the liquid takes
uniform float uMilk;    // how much it gives back from inside
uniform float uGloss;   // strength of the lamps
uniform float uFine;    // 1 when there are few pixels: thin lines get wider
const float TILT = .34;
const vec3 LAMP = vec3(-.52,.66,.54);

float box(vec2 p, vec2 b, float s){ vec2 d = abs(p) - b; return 1. - smoothstep(-s, s, max(d.x, d.y)); }

// the room: a window up left, a long narrow lamp on the right, a dim floor
vec3 lamps(vec3 d){
  vec3 f = normalize(LAMP), r = normalize(cross(vec3(0.,1.,0.), f)), u = cross(f, r);
  float k = dot(d, f);
  vec2 q = vec2(dot(d, r), dot(d, u)) / max(k, .05);
  float win = k > 0. ? box(q, vec2(.33,.43), .07) : 0.;
  win *= 1. - .55 * (1. - smoothstep(.015, .06, abs(q.x))) * (1. - uFine);
  float strip = smoothstep(.80, .93, dot(d, normalize(vec3(.93,.16,.12)))) * smoothstep(-.35, .3, d.y + .1);
  float top = smoothstep(.72, 1., d.y);
  return vec3(1.,.985,.96) * win * 2.3 + vec3(.86,.93,1.) * (strip * .75 + top * .28);
}
vec3 room(vec3 d){
  float y = d.y * .5 + .5;
  vec3 dark = mix(vec3(.025,.027,.034), vec3(.40,.42,.47), y * y);
  vec3 pale = mix(vec3(.30,.31,.34), vec3(1.), smoothstep(.1, .75, y));
  return mix(dark, pale, uLight);
}
float fres(float c, float f0){ c = clamp(1. - c, 0., 1.); return f0 + (1. - f0) * c * c * c * c * c; }

float surf(vec2 q){
  float w = sin(q.x * 5.1 + q.y * 1.7 + uWave.y) * .6 + sin(q.y * 6.3 - q.x * 2.2 - uWave.y * 1.31) * .4;
  float edge = uIn - length(vec3(q.x, uLevel, q.y));
  return uLevel + dot(uTilt, q) + uWave.x * w + .055 * exp(-max(edge, 0.) / .07);
}
vec3 surfN(vec2 q){
  float e = .02, h = surf(q);
  return normalize(vec3(h - surf(q + vec2(e, 0.)), e, h - surf(q + vec2(0., e))));
}
// where a ray from o along d meets the surface, -1 when it does not before m
float meet(vec3 o, vec3 d, float m){
  float s = o.y - surf(o.xz), t = 0., last = 0.;
  for (int i = 1; i <= 14; i++) {
    t = m * float(i) / 14.;
    vec3 p = o + d * t;
    float g = p.y - surf(p.xz);
    if (g * s < 0.) {
      float a = last, b = t;
      for (int j = 0; j < 5; j++) { float c = (a + b) * .5; p = o + d * c; if ((p.y - surf(p.xz)) * s < 0.) b = c; else a = c; }
      return (a + b) * .5;
    }
    last = t;
  }
  return -1.;
}

// the light of the liquid along a way of length l that ends on the wall at e
vec3 body(vec3 a, vec3 e, float l, vec3 d, out float through){
  vec3 lamp = normalize(LAMP);
  vec3 take = uDense * (vec3(1.08) - uLiq);
  vec3 tr = exp(-take * l * 1.6);
  through = exp(-uDense * l * 1.15);
  vec3 mid = (a + e) * .5;
  // the sphere is a lens: the lamp comes together low, on the far side
  float focus = pow(max(dot(normalize(e), -normalize(lamp + vec3(0.,.25,0.))), 0.), 5.);
  float side = .5 + .5 * dot(normalize(mid + vec3(1e-3)), lamp);
  float deep = clamp((uLevel - mid.y) / (uIn + uLevel + .15), 0., 1.);
  vec3 col = uLiq * uMilk * mix(1.02, .46, deep) * mix(.60, 1.12, side);
  col += (uLiq + vec3(.10)) * focus * .95;
  col += lamps(d) * tr * .22;
  // seen through a lot of it the colour gets deeper, not only darker
  col = mix(col, col * mix(vec3(1.), uLiq, .10), clamp(l * .55, 0., 1.));
  return col;
}

// colour (premultiplied) and cover
vec4 trace(vec2 uv){
  float r2 = dot(uv, uv);
  if (r2 >= 1.) {
    // what the sphere leaves on the surface under it: a shadow, and in it the light the liquid lets through
    vec2 q = (uv - vec2(.10, -.93)) / vec2(.80, .24);
    float sh = exp(-dot(q, q) * 1.9);
    vec2 g = (uv - vec2(.16, -1.0)) / vec2(.40, .12);
    float gl = exp(-dot(g, g) * 1.6) * smoothstep(-.9, -.2, uLevel);
    float a = sh * mix(.55, .30, uLight);
    return vec4(uLiq * gl * .42, clamp(a + gl * .30, 0., 1.));
  }
  float cs = cos(TILT), sn = sin(TILT);
  mat3 W = mat3(1.,0.,0., 0.,cs,-sn, 0.,sn,cs);
  vec3 P = W * vec3(uv, sqrt(1. - r2));
  vec3 D = W * vec3(0.,0.,-1.);
  float cosi = -dot(D, P);
  float F = fres(cosi, .045);
  vec3 up = reflect(D, P);
  vec3 front = lamps(up) * (.34 + F) * uGloss + room(up) * F * .9;
  vec3 col = vec3(0.);
  float see = 1.;                      // how much of the page comes through
  vec3 T = refract(D, P, 1. / 1.5);
  float b = dot(P, T), disc = b * b - 1. + uIn * uIn;
  if (disc <= 0.) {
    // only glass: a bent, narrow picture of the room
    vec3 Q = P - 2. * b * T;
    vec3 O = refract(T, -Q, 1.5);
    if (dot(O, O) < .1) O = reflect(T, -Q);
    vec3 g = room(O) * .8 + lamps(O) * .8;
    float ring = smoothstep(0., .5, 1. + disc);
    col = mix(g, uLiq * .75, .22 * smoothstep(.15, -.35, P.y - uLevel));
    see = .30 * ring;
    col *= 1. - see * .6;
  } else {
    vec3 I = P + T * (-b - sqrt(disc));
    vec3 Ni = I / uIn;
    float over = I.y - surf(I.xz);
    bool wet = over < 0.;
    float nm = wet ? 1.33 : 1.;
    vec3 T2 = refract(T, Ni, 1.5 / nm);
    if (dot(T2, T2) < .1) {
      // glass against air at a low angle is a mirror: the silver ring of an empty flask
      vec3 R = reflect(T, Ni);
      col = room(R) * .85 + lamps(R) * .9;
      see = .22;
    } else {
      float tw = -2. * dot(I, T2);
      float ts = meet(I + T2 * .004, T2, tw);
      float th = 1.;
      if (wet) {
        vec3 E = I + T2 * (ts > 0. ? ts : tw);
        if (ts > 0.) {
          // the underside of the surface: mostly a mirror
          vec3 n = -surfN(E.xz);
          vec3 R = reflect(T2, n);
          float l2 = max(-2. * dot(E, R) * .5, .1);
          col = body(I, E + R * l2, ts + l2, R, th) * 1.06;
          vec3 G = refract(T2, n, 1.33);
          float k = dot(G, G) < .1 ? 0. : .35;
          see = th * k;
        } else {
          col = body(I, E, tw, T2, th);
          see = th * .55;
        }
        // light the wall takes from the liquid beside it
        col += uLiq * .10 * pow(1. - cosi, 2.);
      } else if (ts > 0.) {
        // down on the surface: its own sheen, then the liquid under it
        vec3 S = I + T2 * ts;
        vec3 n = surfN(S.xz);
        float f = fres(max(-dot(T2, n), 0.), .03);
        vec3 G = refract(T2, n, 1. / 1.33);
        float l = max(-2. * dot(S, G), 0.);
        l = max(-dot(S, G) + sqrt(max(dot(S, G) * dot(S, G) + uIn * uIn - dot(S, S), 0.)), 0.);
        col = body(S, S + G * l, l, G, th) * 1.10 + uLiq * .16;
        vec3 R = reflect(T2, n);
        col = mix(col, room(R) + uLiq * .12, f) + lamps(R) * (f + .10) * uGloss;
        // the liquid climbs the back wall and shines there
        float rim = smoothstep(.13 + .05 * uFine, .01, uIn - length(S));
        col += (uLiq * .55 + vec3(.32)) * rim * .55;
        see = th * .5;
      } else {
        // through the empty part: the back wall shows the lamps once more, upside down
        vec3 E = I + T2 * tw;
        vec3 R = reflect(T2, -E / uIn);
        float fb = fres(max(dot(T2, E / uIn), 0.), .05);
        col = lamps(R) * (fb + .10) * uGloss + room(R) * fb;
        // colour the liquid throws up on the glass above it
        col += uLiq * .16 * exp(-max(E.y - uLevel, 0.) * 3.2);
        see = 1. - clamp(.16 + fb * .8 + .30 * pow(1. - cosi, 2.), 0., 1.);
        col += room(T2) * (1. - see) * .6;
      }
      // where the liquid touches the front glass it climbs a little: a bright edge with a thin dark one over it
      float w = .035 + .03 * uFine;
      float line = exp(-over * over / (w * w));
      col += (uLiq * .6 + vec3(.40)) * line * .42 * (wet ? 1. : .55);
      float cap = exp(-(over - w * 1.9) * (over - w * 1.9) / (w * w * .8)) * (wet ? 0. : 1.);
      col *= 1. - .35 * cap;
      see *= 1. - .4 * max(line, cap * .8);
    }
  }
  // the silhouette: glass turns the room past the edge into a dark or a bright hairline
  float e = smoothstep(.80, 1., sqrt(r2));
  col *= 1. - e * mix(.25, .45, uLight);
  see *= 1. - e * mix(.45, .55, uLight);
  // light from the lamp comes out on the far edge
  float far = pow(max(dot(normalize(uv + vec2(1e-4)), normalize(vec2(.55,-.75))), 0.), 3.) * smoothstep(.84, .97, sqrt(r2));
  col += mix(vec3(.55,.60,.68), uLiq + .15, smoothstep(.1, -.3, P.y - uLevel)) * far * .55 * uGloss;
  col += front;
  // on a dark page a lit hairline along the side of the lamp draws the empty part of the sphere
  float hair = smoothstep(.86, .985, sqrt(r2)) * (.35 + .65 * smoothstep(-.4, .9, dot(normalize(uv + vec2(1e-4)), normalize(vec2(-.5,.86)))));
  col += vec3(.62,.66,.74) * hair * mix(.52, .0, uLight) * (1. - .5 * smoothstep(.1, -.3, P.y - uLevel));
  return vec4(col, 1. - clamp(see, 0., 1.));
}

// too much light goes to white and keeps its hue: cut channel by channel, lime turned yellow
vec3 tone(vec3 c){ float m = max(c.r, max(c.g, c.b)); return m <= 1. ? c : mix(c / m, vec3(1.), min((m - 1.) * .38, .8)); }

void main(){
  vec4 sum = vec4(0.);
  // sixteen rays a pixel: at this size every edge is made of them
  for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++) {
    vec2 o = (vec2(float(i), float(j)) + .5) / 4. - .5;
    vec4 c = trace(((gl_FragCoord.xy + o) / uRes * 2. - 1.) * uPad);
    c.rgb = min(tone(c.rgb), vec3(1.));
    sum += vec4(c.rgb, max(c.a, max(c.r, max(c.g, c.b)) * .9));
  }
  sum /= 16.;
  gl_FragColor = vec4(min(sum.rgb, vec3(sum.a)), sum.a);
}`
