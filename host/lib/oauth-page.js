/* ================================================================
   LA PÁGINA DE VUELTA
   ------------------------------------------------------------
   El inicio de sesión sale de Aurora y termina en el navegador de la
   persona: `127.0.0.1:1455/auth/callback`. Lo que se ve ahí es el
   producto, no una hoja de papel — y hasta ahora era una hoja de
   papel: un `<p>` sin estilo que decía "Listo. Podés volver a
   Aurora." en la tipografía por defecto del navegador.

   Tres hechos que deciden cómo está escrita esta página:

   1 · Es un documento aparte. Otro origen, sin acceso a la hoja de
       estilos de la app y sin red: todo va adentro, incluidos el velo
       y la marca. Por eso los tokens están repetidos acá — no hay
       forma de leerlos del otro lado, y una página que se ve rota
       cuando falta un archivo es peor que una que se ve completa.
   2 · Cada final tiene su página. Autorizado, rechazado, enlace
       vencido, enlace ya usado y dirección ajena son cinco estados
       distintos, y decir "listo" en los cinco es la razón por la que
       la gente vuelve a Aurora sin saber si quedó conectada.
   3 · El velo se dibuja con un shader, como el de la app. Si el motor
       no da WebGL, queda el fondo en degradé: nunca un cuadrado
       negro.
   ================================================================ */

const MARK_PATH =
  "M88.0 227.9 C84.9 220.9 81.4 200.2 83.8 185.8 C86.3 171.5 95.1 155.7 102.8 141.7 C110.5 127.6 122.7 114.3 130.1 101.7 C137.5 89.1 142.4 78.2 146.9 66.0 C151.5 53.7 153.2 33.4 157.4 28.1 C161.6 22.8 169.7 27.4 172.2 34.4 C174.6 41.4 174.6 57.9 172.2 70.2 C169.7 82.4 163.8 95.4 157.4 108.0 C151.1 120.6 142.4 132.6 134.3 145.9 C126.2 159.2 114.3 174.3 109.1 187.9 C103.8 201.6 106.3 221.2 102.8 227.9 C99.3 234.6 91.2 234.9 88.0 227.9 Z";

/**
 * Cada final del inicio de sesión, dicho una vez.
 *
 * @typedef {{ tone:'ok'|'error', eyebrow:string, title:string, message:string, next:string }} Outcome
 * @type {Record<string, Outcome>}
 */
const OUTCOMES = {
  ok: {
    tone: "ok",
    eyebrow: "Cuenta conectada",
    title: "Listo.",
    message:
      "Autorizaste tu cuenta de OpenAI. Aurora ya puede leer tus extractos, explicarlos y señalarlos en pantalla.",
    next: "Cerrá esta pestaña y volvé a Aurora: la ventana sigue sola.",
  },
  denied: {
    tone: "error",
    eyebrow: "Sin autorizar",
    title: "No autorizaste el acceso.",
    message:
      "No entró nada: no hay cuenta conectada y ningún documento salió de tu equipo.",
    next: "Volvé a Aurora y probá otra vez cuando quieras. La ventana sigue esperando.",
  },
  mismatch: {
    tone: "error",
    eyebrow: "Enlace ajeno",
    title: "Este enlace no coincide con el inicio de sesión.",
    message:
      "Lo descarté por seguridad: un enlace que no corresponde al intento abierto no puede conectar una cuenta.",
    next: "Volvé a Aurora y empezá el inicio de sesión de nuevo.",
  },
  foreign: {
    tone: "error",
    eyebrow: "Dirección ajena",
    title: "Ese enlace no es para esta aplicación.",
    message: "Aurora espera su propia vuelta en /auth/callback.",
    next: "Volvé a Aurora y empezá el inicio de sesión desde ahí.",
  },
  reused: {
    tone: "error",
    eyebrow: "Enlace usado",
    title: "Este enlace ya se utilizó.",
    message: "Un enlace de autorización sirve una sola vez.",
    next: "Si Aurora no quedó conectada, empezá el inicio de sesión de nuevo desde la app.",
  },
  incomplete: {
    tone: "error",
    eyebrow: "Vuelta incompleta",
    title: "La vuelta de OpenAI llegó sin código.",
    message: "Sin código de autorización no hay nada que canjear por una sesión.",
    next: "Volvé a Aurora y empezá el inicio de sesión de nuevo.",
  },
  invalid: {
    tone: "error",
    eyebrow: "Dirección inválida",
    title: "La dirección del enlace no es válida.",
    message: "No pude leer lo que OpenAI devolvió.",
    next: "Volvé a Aurora y empezá el inicio de sesión de nuevo.",
  },
  method: {
    tone: "error",
    eyebrow: "Método no permitido",
    title: "Esa vuelta sólo se puede abrir con el navegador.",
    message: "Aurora espera una visita normal, no otro tipo de pedido.",
    next: "Volvé a Aurora y empezá el inicio de sesión de nuevo.",
  },
  provider: {
    tone: "error",
    eyebrow: "Error de OpenAI",
    title: "OpenAI no completó el inicio de sesión.",
    message: "La autorización volvió con un error y no se conectó ninguna cuenta.",
    next: "Volvé a Aurora y probá otra vez.",
  },
};

/** El velo: el mismo campo de la app, en un shader que cabe en una página. */
const VEIL_SCRIPT = `
(function(){
  var canvas = document.getElementById('veil');
  var gl = canvas.getContext('webgl', { antialias:false, alpha:false, powerPreference:'low-power' });
  if(!gl) return;
  var vs = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }';
  var fs = [
    'precision mediump float;',
    'uniform vec2 u_res;',
    'uniform float u_time;',
    'float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }',
    'float noise(vec2 p){',
    '  vec2 i = floor(p), f = fract(p);',
    '  f = f * f * (3.0 - 2.0 * f);',
    '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),',
    '             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);',
    '}',
    'void main(){',
    '  vec2 uv = gl_FragCoord.xy / u_res;',
    '  vec2 p = vec2(uv.x * 1.6, uv.y);',
    '  float t = u_time * 0.045;',
    '  vec3 col = vec3(0.030, 0.036, 0.050);',
    '  for(int i = 0; i < 3; i++){',
    '    float fi = float(i);',
    '    float off = t * (0.6 + fi * 0.35) + fi * 0.31;',
    '    float band = 0.34 + fi * 0.16;',
    '    float x = p.x - 0.5 + sin(p.y * (1.4 + fi * 0.5) + off * 6.283) * 0.16;',
    '    float curtain = exp(-pow(x / band, 2.0) * 2.2);',
    '    float grain = noise(vec2(p.x * 3.2 + off * 4.0, p.y * 2.6 - off * 2.0));',
    '    float vert = smoothstep(0.0, 0.45, p.y) * smoothstep(1.25, 0.35, p.y);',
    '    vec3 tint = mix(vec3(0.20, 0.92, 0.56), vec3(0.42, 0.36, 0.92), fi / 2.0);',
    '    tint = mix(tint, vec3(0.32, 0.72, 0.94), 0.28);',
    '    col += tint * curtain * vert * (0.30 + grain * 0.55) * 0.75;',
    '  }',
    '  float glow = exp(-length((uv - vec2(0.5, 0.42)) * vec2(1.25, 1.5)) * 2.3);',
    '  col += vec3(0.34, 0.30, 0.16) * glow * 0.32;',
    '  col *= 1.0 - 0.42 * length(uv - 0.5);',
    '  gl_FragColor = vec4(col, 1.0);',
    '}'
  ].join('\\n');
  function shader(type, src){
    var s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  }
  var program = gl.createProgram();
  var v = shader(gl.VERTEX_SHADER, vs), f = shader(gl.FRAGMENT_SHADER, fs);
  if(!v || !f) return;
  gl.attachShader(program, v); gl.attachShader(program, f); gl.linkProgram(program);
  if(!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
  gl.useProgram(program);
  var buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
  var loc = gl.getAttribLocation(program, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  var uRes = gl.getUniformLocation(program, 'u_res');
  var uTime = gl.getUniformLocation(program, 'u_time');
  var start = performance.now();
  function frame(){
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.max(1, Math.floor(innerWidth * dpr));
    var h = Math.max(1, Math.floor(innerHeight * dpr));
    if(canvas.width !== w || canvas.height !== h){ canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.uniform2f(uRes, w, h);
    gl.uniform1f(uTime, (performance.now() - start) / 1000);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if(!document.documentElement.dataset.calm) requestAnimationFrame(frame);
  }
  frame();
  document.body.dataset.veil = 'on';
})();
`;

const STYLE = `
:root{
  --bg: oklch(13.5% 0.013 258);
  --surface: oklch(17.6% 0.014 258);
  --fg: oklch(96% 0.004 258);
  --muted: oklch(66% 0.015 258);
  --border: oklch(30% 0.019 258);
  --edge: oklch(48% 0.022 258);
  --accent: oklch(83% 0.152 84);
  --pos: oklch(76% 0.132 168);
  --neg: oklch(68% 0.180 25);
  --mono: ui-monospace, SFMono-Regular, Menlo, "Noto Sans Mono", monospace;
  --sans: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif;
}
*{ box-sizing: border-box; }
html, body{ height: 100%; }
body{
  margin: 0; background: var(--bg); color: var(--fg);
  font-family: var(--sans); font-weight: 400;
  display: grid; place-items: center; padding: clamp(20px, 5vw, 64px);
  -webkit-font-smoothing: antialiased;
}
#veil{
  position: fixed; inset: 0; width: 100%; height: 100%; z-index: 0;
  background:
    radial-gradient(120% 90% at 78% 6%, color-mix(in oklch, var(--accent) 20%, transparent) 0%, transparent 58%),
    radial-gradient(90% 80% at 10% 100%, oklch(32% 0.12 232 / .55) 0%, transparent 60%),
    var(--bg);
}
main{
  position: relative; z-index: 1;
  width: min(660px, 100%);
  background: color-mix(in oklch, var(--surface) 90%, transparent);
  border: 1px solid var(--edge);
  box-shadow: 0 30px 70px oklch(4% 0.01 258 / .55);
  padding: clamp(28px, 4vw, 46px);
  --chamfer: 16px;
  clip-path: polygon(var(--chamfer) 0, 100% 0, 100% calc(100% - var(--chamfer)), calc(100% - var(--chamfer)) 100%, 0 100%, 0 var(--chamfer));
}
/* Sin animación de entrada, y es una decisión, no un olvido: una página que
   aparece con opacidad cero depende de que el navegador corra la animación.
   En una pestaña en segundo plano el navegador la frena, y lo que queda es
   una página vacía sobre el velo — justo el defecto que esta página existe
   para arreglar. El movimiento lo pone el velo. */
.mark{ width: 62px; height: 62px; display: block; }
.wordmark{ font-size: 34px; letter-spacing: -.035em; margin: 10px 0 2px; font-weight: 400; }
.kicker{ font-family: var(--mono); font-size: 10px; letter-spacing: .18em; text-transform: uppercase; color: var(--muted); }
.rule{ height: 1px; background: var(--border); border: 0; margin: 22px 0 24px; }
.eyebrow{
  font-family: var(--mono); font-size: 10px; letter-spacing: .18em; text-transform: uppercase;
  display: flex; align-items: center; gap: 10px; margin-bottom: 14px;
}
.eyebrow i{ width: 7px; height: 7px; background: var(--accent); display: block; }
main[data-tone="ok"] .eyebrow i{ background: var(--pos); }
main[data-tone="error"] .eyebrow i{ background: var(--neg); }
main[data-tone="ok"] .eyebrow{ color: var(--pos); }
main[data-tone="error"] .eyebrow{ color: var(--neg); }
h1{ font-size: clamp(24px, 3.4vw, 34px); line-height: 1.15; letter-spacing: -.03em; margin: 0 0 14px; font-weight: 400; }
p{ font-size: 15px; line-height: 1.65; color: var(--fg); margin: 0 0 14px; max-width: 52ch; }
.next{
  font-family: var(--mono); font-size: 10.5px; line-height: 1.7; color: var(--muted);
  border-top: 1px solid var(--border); padding-top: 16px; margin-top: 8px; display: block;
}
.next b{ color: var(--fg); font-weight: 400; }
.foot{ margin-top: 26px; display: flex; align-items: baseline; gap: 14px; }
.foot .micro{ font-family: var(--mono); font-size: 10px; letter-spacing: .18em; text-transform: uppercase; color: var(--muted); }
@media (prefers-reduced-motion: reduce){ #veil{ display: none; } }
`;

/**
 * La página completa, para un final del inicio de sesión.
 *
 * @param {keyof typeof OUTCOMES} kind
 * @param {string} detail línea extra opcional (el código de OpenAI, por ejemplo)
 */
export function callbackPage(kind, detail = "") {
  const outcome = OUTCOMES[kind] || OUTCOMES.provider;
  const extra = detail ? `<p>${escapeHtml(detail)}</p>` : "";
  return `<!doctype html>
<html lang="es" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Aurora Agente Personal Financiero — ${escapeHtml(outcome.title)}</title>
<meta name="color-scheme" content="dark">
<style>${STYLE}</style>
</head>
<body>
<canvas id="veil" aria-hidden="true"></canvas>
<main data-tone="${outcome.tone}">
  <svg class="mark" viewBox="0 0 256 256" aria-hidden="true">
    <defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="232.1" x2="0" y2="21.8">
      <stop offset="0" stop-color="#46F08A"/><stop offset=".24" stop-color="#7DF5B4"/>
      <stop offset=".52" stop-color="#63D9EA"/><stop offset=".76" stop-color="#9A7BD8"/>
      <stop offset=".95" stop-color="#5B4A9E" stop-opacity=".2"/><stop offset="1" stop-color="#3B2E6E" stop-opacity="0"/>
    </linearGradient></defs>
    <path d="${MARK_PATH}" fill="url(#g)"/>
  </svg>
  <div class="wordmark">Aurora</div>
  <div class="kicker">Agente personal financiero</div>
  <hr class="rule">
  <div class="eyebrow"><i aria-hidden="true"></i>${escapeHtml(outcome.eyebrow)}</div>
  <h1>${escapeHtml(outcome.title)}</h1>
  <p>${escapeHtml(outcome.message)}</p>
  ${extra}
  <span class="next"><b>Siguiente paso.</b> ${escapeHtml(outcome.next)}</span>
  <div class="foot"><span class="micro">Aurora · OpenAI</span><span class="micro">Este dispositivo</span></div>
</main>
<script>${VEIL_SCRIPT}</script>
</body>
</html>`;
}

/** @param {string} value */
function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** La respuesta HTTP de la página, con la cabecera que corresponde. */
/** @param {keyof typeof OUTCOMES} kind @param {number} status @param {string} detail */
export function callbackResponse(kind, status = 200, detail = "") {
  return new Response(callbackPage(kind, detail), {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      /* El velo es un shader compilado desde un `<script>` embebido y el
         estilo va en línea: la página no pide nada a la red, y lo dice. */
      "content-security-policy":
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'",
    },
  });
}
