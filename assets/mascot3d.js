/* flippr. — mascote 3D na web.
   Porta de ios/flippr/Brand/Mascot.swift (SceneKit) para Three.js r128: mesma geometria, cel shading com contorno,
   rosto, animações (respirar, balançar, piscar, surgir, cair, sumir/aparecer, pulinho) e o "olhar" com mola.
   Cada elemento [data-mascot] vira uma cena:
     data-mascot="lime" | "duo" | "lock" (kettlebell que vira cadeado num puff)
     data-entrance="drop" | "pop" (padrão pop) · data-units (largura visível em unidades) · data-floor (margem do chão)
   O <img> de dentro é a reserva: some quando o 3D desenha o primeiro quadro. */
(() => {
  const T = window.THREE;
  const hosts = [...document.querySelectorAll("[data-mascot]")];
  if (!T || !hosts.length) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const FLOOR = -0.9, TAU = Math.PI * 2;

  // ---------- cores (MascotPalette) ----------
  const PAL = {
    lime: { base: 0xD6FF3D, shade: 0x93CC1B, light: 0xF1FFA8, ink: 0x141A00, blush: 0xFF8FA8 },
    violet: { base: 0x6C4CFF, shade: 0x4429CF, light: 0xA18BFF, ink: 0x120A33, blush: 0xFF7FC4 },
  };
  const v3 = hex => new T.Vector3(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);

  // ---------- materiais (MascotMaterial) ----------
  // Cel shading: sombra, base e faixa clara com bordas secas + brilho recortado. Luz fixa em relação à câmera.
  const toon = p => new T.ShaderMaterial({
    uniforms: { shade: { value: v3(p.shade) }, base: { value: v3(p.base) }, light: { value: v3(p.light) } },
    vertexShader: "varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `uniform vec3 shade; uniform vec3 base; uniform vec3 light; varying vec3 vN;
      void main(){
        vec3 n = normalize(vN);
        float d = dot(n, normalize(vec3(-0.45, 0.65, 0.62)));
        vec3 c = mix(shade, base, smoothstep(-0.03, 0.02, d));
        c = mix(c, light, smoothstep(0.88, 0.91, d) * 0.3);
        float s = smoothstep(0.9875, 0.9905, dot(n, normalize(vec3(-0.52, 0.62, 0.59))));
        s = max(s, smoothstep(0.9982, 0.9992, dot(n, normalize(vec3(-0.72, 0.36, 0.59)))));
        gl_FragColor = vec4(mix(c, vec3(1.0), s * 0.95), 1.0);
      }`,
  });
  // Contorno: a mesma malha inflada, desenhada só pelas faces de trás.
  const outline = (ink, w) => new T.ShaderMaterial({
    uniforms: { c: { value: v3(ink) }, w: { value: w } }, side: T.BackSide,
    vertexShader: "uniform float w; void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position + normal * w, 1.0); }",
    fragmentShader: "uniform vec3 c; void main(){ gl_FragColor = vec4(c, 1.0); }",
  });
  const flat = hex => new T.MeshBasicMaterial({ color: hex });
  const part = (geo, p, w = 0.035) => { const m = new T.Mesh(geo, toon(p)); m.add(new T.Mesh(geo, outline(p.ink, w))); return m; };

  // Caixa com cantos arredondados (SCNBox com chamferRadius), normais analíticas para o contorno não abrir.
  function roundedBox(w, h, d, r, seg = 10) {
    const g = new T.BoxGeometry(w, h, d, seg, seg, seg);
    const pos = g.attributes.position, nor = g.attributes.normal, half = [w / 2 - r, h / 2 - r, d / 2 - r];
    const p = new T.Vector3(), inner = new T.Vector3(), dir = new T.Vector3();
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      inner.set(Math.max(-half[0], Math.min(half[0], p.x)), Math.max(-half[1], Math.min(half[1], p.y)), Math.max(-half[2], Math.min(half[2], p.z)));
      dir.subVectors(p, inner);
      if (dir.lengthSq() > 1e-9) { dir.normalize(); p.copy(inner).addScaledVector(dir, r); nor.setXYZ(i, dir.x, dir.y, dir.z); }
      pos.setXYZ(i, p.x, p.y, p.z);
    }
    return g;
  }
  // Recorte com espessura (SCNShape, extrusão centrada em z).
  function shape(draw, mat, z = 0) {
    const s = new T.Shape(); draw(s);
    const g = new T.ExtrudeGeometry(s, { depth: 0.04, bevelEnabled: false, curveSegments: 24 });
    g.translate(0, 0, -0.02);
    const m = new T.Mesh(g, mat); m.position.z = z; return m;
  }

  // ---------- animações (SCNAction por chave) ----------
  const E = { lin: k => k, in: k => k * k, out: k => 1 - (1 - k) * (1 - k), io: k => k * k * (3 - 2 * k) };
  const wait = d => ({ d });
  const call = fn => ({ d: 0, begin: fn });
  // anima a propriedade `key` de `o` até `to` (ou soma `by`)
  const tw = (o, key, to, d, ease = E.lin, by = false) => {
    let a, b;
    return { d, begin() { a = o[key]; b = by ? a + to : to; }, f(k) { o[key] = a + (b - a) * ease(k); } };
  };

  class Char {
    constructor(spec) {
      this.spec = spec;
      const p = this.p = PAL[spec.tint || "lime"];
      this.size = spec.size || 1;
      this.baseY = FLOOR * (1 - this.size);
      this.restYaw = spec.restYaw || 0;
      Object.assign(this, { jy: 0, vis: 1, sw: 1, sh: 1, spin: 0, sway: 0, blink: 1 });
      this.look = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 };
      this.anims = {};

      this.root = new T.Group();
      this.squash = new T.Group(); this.squash.position.y = FLOOR;
      this.lean = new T.Group();
      this.model = new T.Group(); this.model.position.y = -FLOOR;
      this.root.add(this.squash); this.squash.add(this.lean); this.lean.add(this.model);
      this.root.position.set(spec.x || 0, this.baseY, spec.z || 0);

      if (spec.form === "lock") this.buildLock(); else this.buildBell();
      this.buildFace();
      this.buildShadow();
    }

    buildBell() {
      const body = part(new T.SphereGeometry(1, 72, 48), this.p);
      body.scale.set(1, 0.9, 0.96);
      this.model.add(body);
      const handle = part(new T.TorusGeometry(0.5, 0.17, 28, 72), this.p);
      handle.scale.set(1.12, 1, 1);
      handle.position.y = 0.88;
      this.model.add(handle);
      this.face = body;
      this.facePoint = (x, y) => {
        const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
        return [new T.Vector3(x, y, z), new T.Euler(-Math.asin(y), Math.atan2(x, z), 0, "YXZ")];
      };
    }

    buildLock() {
      const body = part(roundedBox(1.75, 1.5, 1.15, 0.4), this.p);
      body.position.y = FLOOR + 0.75;
      this.model.add(body);
      const shackle = part(new T.TorusGeometry(0.48, 0.14, 28, 72), this.p);
      shackle.scale.set(1, 1.35, 1);
      shackle.position.y = FLOOR + 1.5;
      this.model.add(shackle);
      this.face = body;
      this.facePoint = (x, y) => [new T.Vector3(x, y + 0.08, 0.578), new T.Euler()];
    }

    buildFace() {
      const ink = flat(this.p.ink), white = flat(0xffffff);
      this.eyes = [];
      for (const side of [-1, 1]) {
        const [pos, rot] = this.facePoint(0.27 * side, 0.1);
        const eye = new T.Group(); eye.position.copy(pos); eye.rotation.copy(rot);
        const ball = new T.Mesh(new T.SphereGeometry(1, 32, 24), ink); ball.scale.set(0.088, 0.125, 0.035);
        const shine = new T.Mesh(new T.SphereGeometry(0.032, 16, 12), white); shine.position.set(0.028, 0.05, 0.03); shine.scale.z = 0.4;
        eye.add(ball, shine);
        this.face.add(eye); this.eyes.push(eye);

        const [cp, cr] = this.facePoint(0.5 * side, -0.14);
        const cheek = new T.Mesh(new T.SphereGeometry(1, 24, 16), flat(this.p.blush));
        cheek.position.copy(cp); cheek.rotation.copy(cr); cheek.scale.set(0.1, 0.062, 0.012);
        this.face.add(cheek);
      }
      const [mp, mr] = this.facePoint(0, -0.17);
      this.mouth = new T.Group(); this.mouth.position.copy(mp); this.mouth.rotation.copy(mr);
      this.face.add(this.mouth);
      this.setMouth(this.spec.form === "lock" ? null : this.spec.mood || "happy");
    }

    // null = fechadura (boca do cadeado)
    setMouth(mood) {
      this.mouth.clear();
      const ink = flat(this.p.ink);
      if (mood === null) {
        this.mouth.add(shape(s => s.absellipse(0, 0.03, 0.09, 0.09, 0, TAU), ink));
        this.mouth.add(shape(s => { s.moveTo(-0.04, 0); s.lineTo(0.04, 0); s.lineTo(0.075, -0.24); s.lineTo(-0.075, -0.24); s.closePath(); }, ink));
      } else if (mood === "joy") {
        this.mouth.add(shape(s => { s.moveTo(-0.19, 0.05); s.lineTo(0.19, 0.05); s.bezierCurveTo(0.18, -0.25, -0.18, -0.25, -0.19, 0.05); }, ink));
        this.mouth.add(shape(s => s.absellipse(0, -0.12, 0.085, 0.05, 0, TAU), flat(0xFF6B8E), 0.012));
      } else { // happy e tongue (mesmo sorriso)
        this.mouth.add(shape(s => { s.moveTo(-0.16, 0.04); s.quadraticCurveTo(0, -0.2, 0.16, 0.04); s.quadraticCurveTo(0, -0.07, -0.16, 0.04); }, ink));
      }
    }

    buildShadow() {
      const m = new T.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.32, depthWrite: false });
      this.shadow = new T.Mesh(new T.SphereGeometry(1, 32, 16), m);
      this.shadow.renderOrder = -10;
      this.root.add(this.shadow);
    }

    run(key, steps, loop = false) { this.anims[key] = { steps, loop, i: 0, t: 0, started: false }; }
    stop(key) { delete this.anims[key]; }

    tick(dt) {
      for (const key of Object.keys(this.anims)) {
        const a = this.anims[key];
        let rem = dt;
        while (this.anims[key] === a) {
          const s = a.steps[a.i];
          if (!s) { if (a.loop) { a.i = 0; continue; } delete this.anims[key]; break; }
          if (!a.started) { a.started = true; a.t = 0; s.begin && s.begin(); if (this.anims[key] !== a) break; }
          const left = s.d - a.t;
          if (rem < left) { a.t += rem; s.f && s.f(a.t / s.d); break; }
          s.f && s.f(1); rem -= left; a.i++; a.started = false;
        }
      }
      // olhar com mola: chega atrasado, passa um pouco e balança (como o giroscópio no app)
      const L = this.look, k = 70, damp = 10;
      L.vx += (L.tx - L.x) * k * dt - L.vx * damp * dt;
      L.vy += (L.ty - L.y) * k * dt - L.vy * damp * dt;
      L.x += L.vx * dt; L.y += L.vy * dt;
      // rebolado a partir do chão; o olhar gira o corpo pelo centro (look do app: 0,6 de giro e 0,4 de inclinação)
      this.lean.rotation.set(0, 0, -L.x * 0.08 - Math.max(-0.2, Math.min(0.2, L.vx * 0.03)));

      this.root.position.y = this.baseY + this.jy;
      this.root.scale.setScalar(this.size * Math.max(this.vis, 0.001));
      this.squash.scale.set(this.sw, this.sh, this.sw);
      this.model.rotation.set(L.y * 0.4, this.restYaw + this.spin + L.x * 0.6, this.sway);
      for (const e of this.eyes) e.scale.y = this.blink;
      const h = Math.max(0, this.jy), kk = 1 / (1 + h * 0.55);
      this.shadow.position.set(0, FLOOR - 0.03 - h / this.size, -0.05);
      this.shadow.scale.set(0.95 * kk, 0.085 * kk, 0.4 * kk);
      this.shadow.material.opacity = 0.32 * kk * Math.min(1, this.sw);
    }

    squashFrames(frames, from) {
      const steps = [];
      if (from) steps.push(call(() => { this.sw = from[0]; this.sh = from[1]; }));
      for (const [w, h, d] of frames) {
        let a, b;
        steps.push({ d, begin: () => { a = this.sw; b = this.sh; }, f: k => { const e = E.io(k); this.sw = a + (w - a) * e; this.sh = b + (h - b) * e; } });
      }
      return steps;
    }

    startIdle(sway = !reduce) {
      this.spin %= TAU;
      this.run("squash", this.squashFrames([[1.02, 0.975, 1.1], [0.985, 1.02, 1.1], [1, 1, 0.4]]), true);
      if (sway) this.run("sway", [tw(this, "sway", 0.045, 1.4, E.io), tw(this, "sway", -0.045, 1.4, E.io)], true);
      const close = tw(this, "blink", 0.1, 0.07), open = tw(this, "blink", 1, 0.09);
      this.run("blink", [wait(2.6), close, open, wait(0.9), tw(this, "blink", 0.1, 0.07), tw(this, "blink", 1, 0.09), wait(1.7)], true);
    }

    // Surge crescendo do chão, com um quique.
    pop(delay = 0, then) {
      this.sw = this.sh = 0.001;
      this.run("squash", [wait(delay), ...this.squashFrames([[1.16, 1.2, 0.26], [1.06, 0.9, 0.1], [0.97, 1.05, 0.1], [1, 1, 0.1]], [0.001, 0.001]),
        call(() => { this.startIdle(); then && then(); })]);
    }

    // Cai do alto, amassa no chão e dá um pulinho de comemoração.
    drop(height, delay = 0) {
      this.jy = height; this.sw = 0.9; this.sh = 1.14; this.sway = -0.35;
      this.run("move", [wait(delay), tw(this, "jy", 0, 0.5, E.in), wait(0.16), tw(this, "jy", 0.75, 0.2, E.out), tw(this, "jy", 0, 0.2, E.in)]);
      this.run("sway", [wait(delay), tw(this, "sway", 0, 0.5, E.io)]);
      this.run("squash", [wait(delay + 0.5), ...this.squashFrames([[1.32, 0.62, 0.08], [0.86, 1.2, 0.14], [0.95, 1.08, 0.34], [1.18, 0.8, 0.08], [0.97, 1.05, 0.12], [1, 1, 0.12]]),
        call(() => this.startIdle())]);
    }

    // Some girando para cima.
    vanish() {
      this.stop("sway");
      this.run("vis", [tw(this, "vis", 0.001, 0.3, E.in)]);
      this.run("move", [tw(this, "jy", 0.6, 0.3, E.out)]);
      this.run("spin", [tw(this, "spin", TAU * 2, 0.3, E.lin, true)]);
    }

    // Volta girando e assenta no chão com um quique.
    appear(delay = 0) {
      this.run("vis", [wait(delay), tw(this, "vis", 1, 0.26, E.out)]);
      this.run("move", [wait(delay), tw(this, "jy", 0, 0.26, E.in)]);
      this.run("spin", [wait(delay), tw(this, "spin", TAU, 0.36, E.lin, true)]);
      this.run("squash", [wait(delay + 0.26), ...this.squashFrames([[1.24, 0.76, 0.08], [0.92, 1.1, 0.12], [1.04, 0.97, 0.1], [1, 1, 0.1]]), call(() => this.startIdle())]);
    }

    // Pulinho com giro e sorrisão (resposta ao toque).
    hop() {
      if (reduce || this.anims.move || this.vis < 0.5) return;
      this.run("move", [wait(0.08), tw(this, "jy", 0.8, 0.22, E.out), tw(this, "jy", 0, 0.22, E.in)]);
      this.stop("sway");
      // o cadeado não gira no pulo: de perfil, a alça fina em pé vira uma silhueta estranha
      if (this.spec.form !== "lock") this.run("spin", [wait(0.08), tw(this, "spin", TAU, 0.44, E.io, true)]);
      this.run("squash", [...this.squashFrames([[1.14, 0.84, 0.08], [0.9, 1.14, 0.12], [0.96, 1.06, 0.3], [1.2, 0.78, 0.07], [0.97, 1.04, 0.1], [1, 1, 0.1]]), call(() => this.startIdle())]);
      if (this.spec.form !== "lock") {
        this.setMouth("joy");
        this.run("mood", [wait(0.9), call(() => this.setMouth(this.spec.mood || "happy"))]);
      }
    }
  }

  // Puff de tracinhos (MascotProps.poof): cresce e some.
  function poof(scene, at) {
    const g = new T.Group(), colors = [0xD6FF3D, 0xA18BFF, 0xF5F3EE], mats = [];
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * TAU, inner = 1.25, outer = i % 2 ? 1.5 : 1.7, len = outer - inner;
      const m = new T.MeshBasicMaterial({ color: colors[i % 3], transparent: true }); mats.push(m);
      const bar = new T.Mesh(new T.PlaneGeometry(len + 0.09, 0.09), m);
      bar.position.set(Math.cos(a) * (inner + len / 2), Math.sin(a) * (inner + len / 2), 0);
      bar.rotation.z = a;
      g.add(bar);
    }
    g.position.copy(at); g.scale.setScalar(0.35); scene.add(g);
    const fx = { t: 0, tick(dt) {
      this.t += dt; const k = Math.min(1, this.t / 0.42);
      g.scale.setScalar(0.35 + 0.9 * E.out(k));
      const o = 1 - Math.max(0, Math.min(1, (this.t - 0.18) / 0.24)); mats.forEach(m => m.opacity = o);
      if (this.t >= 0.42) { scene.remove(g); return true; }
    } };
    return fx;
  }

  // ---------- cenas ----------
  const scenes = [];
  let mx = null, my = null;

  function makeScene(host) {
    let renderer;
    const canvas = document.createElement("canvas");
    try { renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true }); } catch (e) { return; }
    if (!renderer.getContext()) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    host.appendChild(canvas);

    const kind = host.dataset.mascot || "lime";
    const scene = new T.Scene(), cam = new T.PerspectiveCamera(20, 1, 0.1, 100);
    const S = { host, renderer, scene, cam, chars: [], fx: [], visible: false, started: false, drawn: false, timeline: [] };
    const units = parseFloat(host.dataset.units) || (kind === "duo" ? 5.6 : 4.4);
    const floorMargin = parseFloat(host.dataset.floor) || 0.45;
    S.visibleHeight = 4;

    if (kind === "duo") {
      S.chars.push(new Char({ tint: "lime", x: -0.95, z: 0.4, restYaw: 0.2 }));
      S.chars.push(new Char({ tint: "violet", mood: "tongue", size: 0.8, x: 1.15, z: -0.7, restYaw: -0.24 }));
    } else if (kind === "lock") {
      S.bell = new Char({ tint: "lime" });
      S.lock = new Char({ tint: "violet", form: "lock" });
      S.lock.vis = 0.001; S.lock.jy = 0.6;
      S.chars.push(S.bell, S.lock);
    } else {
      S.chars.push(new Char({ tint: host.dataset.tint || "lime" }));
    }
    S.chars.forEach(c => scene.add(c.root));
    if (!reduce) {
      const entrance = host.dataset.entrance || "pop";
      if (kind === "lock") { S.bell.sw = S.bell.sh = 0.001; }
      else S.chars.forEach(c => { if (entrance === "drop") c.jy = 30; else c.sw = c.sh = 0.001; });
    }

    S.resize = () => {
      const w = host.clientWidth, h = host.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      const dist = 12;
      S.visibleHeight = Math.max(3.4, units * h / w);
      cam.fov = 2 * Math.atan(S.visibleHeight / 2 / dist) * 180 / Math.PI;
      cam.aspect = w / h;
      cam.position.set(0, FLOOR - floorMargin + S.visibleHeight / 2, dist);
      cam.updateProjectionMatrix();
    };
    S.resize();

    S.start = () => {
      S.started = true;
      const entrance = reduce ? "none" : host.dataset.entrance || "pop";
      if (kind === "lock") {
        if (reduce) { S.bell.vis = 0.001; S.lock.vis = 1; S.lock.jy = 0; S.lock.startIdle(false); return; }
        S.bell.pop();
        // kettlebell → puff → cadeado, uma vez; depois o cadeado dá um pulinho de tempos em tempos
        S.timeline = [[1.05, () => { S.bell.vanish(); S.fx.push(poof(scene, new T.Vector3(0, 0.45, 1.6))); S.lock.appear(0.2); }],
                      [2.15, () => S.lock.hop()]];
        S.every = 3.4; S.tl = 0;
        return;
      }
      S.chars.forEach((c, i) => {
        const delay = i * 0.16;
        if (entrance === "none") c.startIdle();
        else if (entrance === "drop") c.drop(S.visibleHeight + 1.5, delay);
        else c.pop(delay);
      });
    };

    const screenOf = c => {
      const p = new T.Vector3(c.root.position.x, c.root.position.y - c.baseY, c.root.position.z).project(cam);
      const r = canvas.getBoundingClientRect();
      return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height };
    };
    S.aim = () => {
      for (const c of S.chars) {
        if (mx === null) { c.look.tx = 0; c.look.ty = 0; continue; }
        const s = screenOf(c);
        c.look.tx = Math.max(-1, Math.min(1, (mx - s.x) / (innerWidth * 0.35)));
        c.look.ty = Math.max(-1, Math.min(1, (my - s.y) / (innerHeight * 0.35)));
      }
    };
    // toque/clique: pula quem estiver mais perto
    canvas.addEventListener("click", e => {
      const live = S.chars.filter(c => c.vis > 0.5);
      if (!live.length) return;
      live.sort((a, b) => Math.abs(screenOf(a).x - e.clientX) - Math.abs(screenOf(b).x - e.clientX));
      live[0].hop();
    });

    new IntersectionObserver(es => {
      S.visible = es[0].isIntersecting;
      if (S.visible && !S.started) S.start();
    }, { threshold: 0.35 }).observe(host);
    scenes.push(S);
  }

  hosts.forEach(makeScene);
  if (!scenes.length) return;

  addEventListener("pointermove", e => { mx = e.clientX; my = e.clientY; }, { passive: true });
  document.addEventListener("pointerleave", () => { mx = my = null; });
  addEventListener("blur", () => { mx = my = null; });
  addEventListener("pointerup", e => { if (e.pointerType === "touch") mx = my = null; });
  addEventListener("resize", () => scenes.forEach(s => s.resize()));

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    for (const S of scenes) {
      if (!S.visible && S.drawn) continue;
      if (S.timeline.length) {
        S.tl += dt;
        while (S.timeline.length && S.tl >= S.timeline[0][0]) S.timeline.shift()[1]();
        if (!S.timeline.length && S.every) S.timeline.push([S.tl + S.every, function again() { S.lock.hop(); S.timeline.push([S.tl + S.every, again]); }]);
      }
      S.aim();
      S.chars.forEach(c => c.tick(dt));
      S.fx = S.fx.filter(f => !f.tick(dt));
      S.renderer.render(S.scene, S.cam);
      if (!S.drawn) { S.drawn = true; S.host.classList.add("is-3d"); }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
