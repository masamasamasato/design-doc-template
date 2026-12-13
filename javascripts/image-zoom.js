/* 公開サイトの図を押すと、全画面の表示を開く。
 * 図は原寸で左上から出る。1本指のドラッグで縦横に動かし（離すと慣性で少し流れる）、
 * 2本指を広げると拡大、閉じると縮小する。指の中点にあった場所が、指に付いてくる。
 * ＋／− ボタンと Ctrl（⌘）＋ホイールは、なめらかにアニメーションして拡大縮小する。
 * 図の動きは transform と requestAnimationFrame で動かす。外部ライブラリは使わない。
 * 印刷と PDF には影響しない。拡大表示は開くまで DOM に作らず、閉じたら消し、印刷では隠す。
 * PDF の生成はページ内のすべての img を検証するため、閉じたあとも拡大表示の要素を残さない。
 * 大きな SVG は、img のビットマップを拡大せず、インラインの SVG を拡大して文字がぼけないようにする。
 */

(() => {
  const SELECTOR = ".md-typeset img";
  const MAX_SCALE = 4; // 原寸の4倍まで
  const STEP = 1.5; // ＋／− ボタン1回の倍率
  const WHEEL_STEP = 1.25; // Ctrl＋ホイール1目盛りの倍率
  const ZOOM_MS = 240; // ズームのアニメーションの長さ
  const DOUBLE_TAP_SCALE = 2; // ダブルタップで拡大する倍率
  const DOUBLE_TAP_MS = 320;
  const DOUBLE_TAP_PX = 32;
  const MOVE_PX = 6;
  const PAN_KEY = 80;
  // 図の上下の余白。上は「閉じる」ボタン、下は ＋／− ボタンに、図の端が隠れないようにする
  const PAD_X = 12;
  const PAD_TOP = 64;
  const PAD_BOTTOM = 64;
  const FRICTION = 0.004; // 慣性の減り方（1ミリ秒あたり）
  const STOP_SPEED = 0.03; // この速さ（px/ms）より遅くなったら止める

  let dialog = null;
  let viewport = null;
  let stage = null;
  let media = null;
  let closeBtn = null;
  let plusBtn = null;
  let minusBtn = null;
  let natW = 1;
  let natH = 1;
  let scale = 1;
  let targetScale = 1; // アニメーションの行き先の倍率。ボタンの有効無効に使う
  let tx = 0;
  let ty = 0;
  let minScale = 1;
  let opener = null;
  let openSeq = 0;
  let raf = 0;
  let willChangeTimer = 0;
  let pushed = false; // 開いたときに history に積んだか
  const pointers = new Map();
  let gesture = null; // { kind: "drag" | "pinch", ... }
  let tap = null;
  let lastTap = null;
  let samples = [];

  const zoomable = (img) =>
    img instanceof HTMLImageElement &&
    img.matches(SELECTOR) &&
    !img.closest("a, button, .doc-zoom");

  const enhance = (root) => {
    (root || document).querySelectorAll(SELECTOR).forEach((img) => {
      if (!zoomable(img) || img.dataset.docZoom === "1") return;
      img.dataset.docZoom = "1";
      img.tabIndex = 0;
      img.setAttribute("role", "button");
      const alt = (img.getAttribute("alt") || "図").trim();
      img.setAttribute("aria-label", alt + "を拡大する");
    });
  };

  const viewSize = () => ({ w: viewport.clientWidth, h: viewport.clientHeight });

  // 図の全体が画面に収まる倍率。原寸で収まる図は 1
  const fitScale = () => {
    const v = viewSize();
    const w = Math.max(1, v.w - PAD_X * 2);
    const h = Math.max(1, v.h - PAD_TOP - PAD_BOTTOM);
    return Math.min(w / natW, h / natH, 1);
  };

  const clampScale = (s) => Math.min(MAX_SCALE, Math.max(minScale, s));

  // 図が画面より大きい向きは、端が余白の位置までしか動かさない。小さい向きは中央に置く
  const clampAxis = (pos, content, view, padA, padB) => {
    const avail = view - padA - padB;
    if (content <= avail) return padA + (avail - content) / 2;
    return Math.min(padA, Math.max(view - padB - content, pos));
  };

  const clampX = (x, s) => clampAxis(x, natW * s, viewSize().w, PAD_X, PAD_X);
  const clampY = (y, s) => clampAxis(y, natH * s, viewSize().h, PAD_TOP, PAD_BOTTOM);

  const updateZoomButtons = () => {
    if (!minusBtn || !plusBtn) return;
    minusBtn.disabled = targetScale <= minScale + 1e-6;
    plusBtn.disabled = targetScale >= MAX_SCALE - 1e-6;
  };

  const apply = () => {
    if (stage) stage.style.transform = "translate(" + tx + "px, " + ty + "px) scale(" + scale + ")";
  };

  const setView = (x, y, s) => {
    scale = s;
    tx = clampX(x, s);
    ty = clampY(y, s);
    apply();
  };

  // 動かしている間だけ will-change を付け、止まったら外して、文字をくっきり描き直す
  const busy = () => {
    if (!stage) return;
    stage.style.willChange = "transform";
    clearTimeout(willChangeTimer);
    willChangeTimer = setTimeout(() => {
      if (stage && !raf && !gesture) stage.style.willChange = "";
    }, 160);
  };

  const stopMotion = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };

  const easeOut = (t) => 1 - Math.pow(1 - t, 3);

  // (ax, ay)（図の表示領域の座標）にある点を動かさずに、倍率をなめらかに変える
  const animateZoom = (ax, ay, target, duration) => {
    if (!viewport) return;
    stopMotion();
    const s0 = scale;
    const s1 = clampScale(target);
    targetScale = s1;
    updateZoomButtons();
    if (Math.abs(s1 - s0) < 1e-6) return;
    const px = (ax - tx) / s0;
    const py = (ay - ty) / s0;
    const ms = duration || ZOOM_MS;
    let t0 = null;
    const step = (now) => {
      if (!viewport) return;
      if (t0 === null) t0 = now;
      const p = Math.min(1, (now - t0) / ms);
      const s = s0 * Math.pow(s1 / s0, easeOut(p));
      setView(ax - px * s, ay - py * s, s);
      busy();
      if (p < 1) {
        raf = requestAnimationFrame(step);
      } else {
        raf = 0;
      }
    };
    busy();
    raf = requestAnimationFrame(step);
  };

  const viewCenter = () => {
    const v = viewSize();
    return { x: v.w / 2, y: v.h / 2 };
  };

  const local = (e) => {
    const r = viewport.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onImage = (x, y) => {
    return x >= tx && x <= tx + natW * scale && y >= ty && y <= ty + natH * scale;
  };

  // 慣性。指を離したときの速さから、だんだん遅くして止める
  const startInertia = (vx, vy) => {
    stopMotion();
    let last = null;
    const step = (now) => {
      if (!viewport) return;
      if (last === null) {
        last = now;
        raf = requestAnimationFrame(step);
        return;
      }
      const dt = Math.min(48, now - last);
      last = now;
      const k = Math.exp(-FRICTION * dt);
      vx *= k;
      vy *= k;
      const nx = clampX(tx + vx * dt, scale);
      const ny = clampY(ty + vy * dt, scale);
      if (nx === tx) vx = 0;
      if (ny === ty) vy = 0;
      tx = nx;
      ty = ny;
      apply();
      busy();
      if (Math.hypot(vx, vy) > STOP_SPEED) {
        raf = requestAnimationFrame(step);
      } else {
        raf = 0;
      }
    };
    raf = requestAnimationFrame(step);
  };

  const recordSample = (x, y) => {
    const now = performance.now();
    samples.push({ t: now, x: x, y: y });
    while (samples.length > 2 && now - samples[0].t > 100) samples.shift();
  };

  const releaseSpeed = () => {
    if (samples.length < 2) return { vx: 0, vy: 0 };
    const a = samples[0];
    const b = samples[samples.length - 1];
    const dt = b.t - a.t;
    if (dt < 8 || performance.now() - b.t > 80) return { vx: 0, vy: 0 };
    const cap = (v) => Math.max(-4, Math.min(4, v));
    return { vx: cap((b.x - a.x) / dt), vy: cap((b.y - a.y) / dt) };
  };

  const pinchState = () => {
    const pts = [...pointers.values()];
    const mx = (pts[0].x + pts[1].x) / 2;
    const my = (pts[0].y + pts[1].y) / 2;
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
    return { mx: mx, my: my, dist: dist };
  };

  const beginDrag = () => {
    const p = [...pointers.values()][0];
    gesture = { kind: "drag", x: p.x, y: p.y, tx: tx, ty: ty };
    samples = [];
    recordSample(p.x, p.y);
  };

  const beginPinch = () => {
    const m = pinchState();
    gesture = {
      kind: "pinch",
      dist: m.dist,
      scale: scale,
      wx: (m.mx - tx) / scale,
      wy: (m.my - ty) / scale,
    };
    samples = [];
  };

  const onPointerDown = (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    stopMotion();
    targetScale = scale;
    updateZoomButtons();
    try { viewport.setPointerCapture(e.pointerId); } catch (_) {}
    const l = local(e);
    pointers.set(e.pointerId, { x: l.x, y: l.y });
    busy();
    if (pointers.size === 1) {
      tap = { x: l.x, y: l.y, ok: true, outside: !onImage(l.x, l.y) };
      beginDrag();
      viewport.classList.add("is-dragging");
    } else if (pointers.size === 2) {
      if (tap) tap.ok = false;
      beginPinch();
    }
  };

  const onPointerMove = (e) => {
    if (!pointers.has(e.pointerId)) return;
    const l = local(e);
    pointers.set(e.pointerId, { x: l.x, y: l.y });
    if (!gesture) return;
    if (gesture.kind === "pinch" && pointers.size >= 2) {
      const m = pinchState();
      const s = clampScale(gesture.scale * (m.dist / gesture.dist));
      setView(m.mx - gesture.wx * s, m.my - gesture.wy * s, s);
      targetScale = s;
      updateZoomButtons();
      busy();
      return;
    }
    if (gesture.kind === "drag" && pointers.size === 1) {
      const dx = l.x - gesture.x;
      const dy = l.y - gesture.y;
      if (tap && Math.hypot(l.x - tap.x, l.y - tap.y) > MOVE_PX) tap.ok = false;
      setView(gesture.tx + dx, gesture.ty + dy, scale);
      recordSample(l.x, l.y);
      busy();
    }
  };

  const handleTap = (t) => {
    const now = performance.now();
    if (t.outside) {
      lastTap = null;
      dialog.close();
      return;
    }
    if (lastTap && now - lastTap.t < DOUBLE_TAP_MS && Math.hypot(t.x - lastTap.x, t.y - lastTap.y) < DOUBLE_TAP_PX) {
      lastTap = null;
      animateZoom(t.x, t.y, scale < 1.5 ? DOUBLE_TAP_SCALE : 1);
      return;
    }
    lastTap = { t: now, x: t.x, y: t.y };
  };

  const onPointerUp = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    try {
      if (viewport.hasPointerCapture(e.pointerId)) viewport.releasePointerCapture(e.pointerId);
    } catch (_) {}
    if (pointers.size >= 2) {
      beginPinch();
    } else if (pointers.size === 1) {
      // 2本指の片方を離したら、残った指のドラッグに切り替える
      beginDrag();
    } else {
      const wasDrag = gesture && gesture.kind === "drag";
      gesture = null;
      viewport.classList.remove("is-dragging");
      const t = tap;
      tap = null;
      if (e.type === "pointercancel") return;
      if (t && t.ok) {
        handleTap(t);
      } else if (wasDrag) {
        const v = releaseSpeed();
        if (Math.hypot(v.vx, v.vy) > STOP_SPEED * 3) startInertia(v.vx, v.vy);
      }
    }
  };

  const onWheel = (e) => {
    e.preventDefault();
    stopMotion();
    const l = local(e);
    if (e.ctrlKey || e.metaKey) {
      const small = e.deltaMode === 0 && Math.abs(e.deltaY) < 30;
      if (small) {
        // トラックパッドのピンチ。指に付いてくるよう、アニメーションせずに動かす
        const s = clampScale(scale * Math.exp(-e.deltaY * 0.01));
        const px = (l.x - tx) / scale;
        const py = (l.y - ty) / scale;
        setView(l.x - px * s, l.y - py * s, s);
        targetScale = s;
        updateZoomButtons();
        busy();
      } else {
        animateZoom(l.x, l.y, targetScale * (e.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP));
      }
      return;
    }
    const unit = e.deltaMode === 1 ? 16 : 1;
    let dx = e.deltaX * unit;
    let dy = e.deltaY * unit;
    if (e.shiftKey && dx === 0) {
      dx = dy;
      dy = 0;
    }
    setView(tx - dx, ty - dy, scale);
    busy();
  };

  const onKey = (e) => {
    if (!dialog || !dialog.open || e.ctrlKey || e.metaKey || e.altKey) return;
    const c = viewCenter();
    if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      animateZoom(c.x, c.y, targetScale * STEP);
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      animateZoom(c.x, c.y, targetScale / STEP);
    } else if (e.key === "0") {
      e.preventDefault();
      animateZoom(c.x, c.y, 1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      setView(tx + PAN_KEY, ty, scale);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setView(tx - PAN_KEY, ty, scale);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setView(tx, ty + PAN_KEY, scale);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setView(tx, ty - PAN_KEY, scale);
    }
  };

  const onResize = () => {
    if (!viewport || !media) return;
    minScale = fitScale();
    setView(tx, ty, clampScale(scale));
    targetScale = scale;
    updateZoomButtons();
  };

  const unlock = () => {
    document.documentElement.style.removeProperty("overflow");
  };

  // 拡大表示を閉じた（閉じるボタン・Esc・「戻る」のどれでも）あとの片付け
  const destroy = () => {
    stopMotion();
    clearTimeout(willChangeTimer);
    unlock();
    window.removeEventListener("resize", onResize);
    document.removeEventListener("keydown", onKey);
    if (dialog) dialog.remove();
    dialog = viewport = stage = media = closeBtn = plusBtn = minusBtn = null;
    pointers.clear();
    gesture = tap = lastTap = null;
    samples = [];
    openSeq += 1;
    // 開いたときに積んだ履歴を、閉じるボタンや Esc で閉じたときは戻して、余計に残さない
    if (pushed) {
      pushed = false;
      history.back();
    }
    if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
    opener = null;
  };

  const isSvgUrl = (src) => /\.svg(?=([?#]|$))/i.test(src || "");

  const isSameOrigin = (src) => {
    try {
      return new URL(src, location.href).origin === location.origin;
    } catch (_) {
      return false;
    }
  };

  const sizeFromSvg = (svg) => {
    const vb = svg.viewBox && svg.viewBox.baseVal;
    if (vb && vb.width && vb.height) return { w: vb.width, h: vb.height };
    const w = parseFloat(svg.getAttribute("width"));
    const h = parseFloat(svg.getAttribute("height"));
    if (w && h) return { w: w, h: h };
    return null;
  };

  const mountMedia = (el) => {
    el.classList.add("doc-zoom__media");
    el.style.width = natW + "px";
    el.style.height = natH + "px";
    el.setAttribute("draggable", "false");
    media = el;
    stage.replaceChildren(el);
  };

  const fillStage = async (img) => {
    const src = img.currentSrc || img.src;
    const alt = (img.getAttribute("alt") || "").trim();
    natW = img.naturalWidth || 1;
    natH = img.naturalHeight || 1;

    if (isSvgUrl(src) && isSameOrigin(src)) {
      try {
        const res = await fetch(src, { cache: "force-cache" });
        if (res.ok) {
          const text = await res.text();
          const parsed = new DOMParser().parseFromString(text, "image/svg+xml");
          const svg = parsed.documentElement;
          if (svg instanceof SVGSVGElement && !parsed.querySelector("parsererror")) {
            const size = sizeFromSvg(svg);
            if (size) {
              natW = size.w;
              natH = size.h;
            }
            svg.removeAttribute("width");
            svg.removeAttribute("height");
            svg.setAttribute("role", "img");
            if (alt) svg.setAttribute("aria-label", alt);
            mountMedia(svg);
            return;
          }
        }
      } catch (_) {
        /* img に戻す */
      }
    }

    const copy = new Image();
    copy.alt = alt;
    copy.src = src;
    if (copy.decode) await copy.decode().catch(() => {});
    if (copy.naturalWidth) {
      natW = copy.naturalWidth;
      natH = copy.naturalHeight;
    }
    mountMedia(copy);
  };

  const ensureDialog = () => {
    if (dialog) return;
    dialog = document.createElement("dialog");
    dialog.className = "doc-zoom";
    dialog.setAttribute("aria-modal", "true");

    closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "doc-zoom__btn doc-zoom__close";
    closeBtn.textContent = "閉じる";

    const controls = document.createElement("div");
    controls.className = "doc-zoom__controls";
    minusBtn = document.createElement("button");
    minusBtn.type = "button";
    minusBtn.className = "doc-zoom__btn";
    minusBtn.textContent = "−";
    minusBtn.setAttribute("aria-label", "縮小");
    plusBtn = document.createElement("button");
    plusBtn.type = "button";
    plusBtn.className = "doc-zoom__btn";
    plusBtn.textContent = "＋";
    plusBtn.setAttribute("aria-label", "拡大");
    controls.append(minusBtn, plusBtn);

    viewport = document.createElement("div");
    viewport.className = "doc-zoom__viewport";
    viewport.tabIndex = 0;
    stage = document.createElement("div");
    stage.className = "doc-zoom__stage";
    viewport.appendChild(stage);
    dialog.append(viewport, closeBtn, controls);
    document.body.appendChild(dialog);

    closeBtn.addEventListener("click", () => dialog.close());
    const zoomBy = (factor) => () => {
      const c = viewCenter();
      animateZoom(c.x, c.y, targetScale * factor);
    };
    minusBtn.addEventListener("click", zoomBy(1 / STEP));
    plusBtn.addEventListener("click", zoomBy(STEP));
    dialog.addEventListener("close", destroy);
    viewport.addEventListener("pointerdown", onPointerDown);
    viewport.addEventListener("pointermove", onPointerMove);
    viewport.addEventListener("pointerup", onPointerUp);
    viewport.addEventListener("pointercancel", onPointerUp);
    viewport.addEventListener("wheel", onWheel, { passive: false });
    // ブラウザ標準のページ全体のズームやスクロールを起こさない
    viewport.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });
    for (const name of ["gesturestart", "gesturechange", "gestureend"]) {
      dialog.addEventListener(name, (e) => e.preventDefault());
    }
    window.addEventListener("resize", onResize);
    // ボタンが無効になるとフォーカスが外れるため、キーは document で受ける
    document.addEventListener("keydown", onKey);
  };

  const open = async (img) => {
    ensureDialog();
    const seq = ++openSeq;
    opener = img;
    document.documentElement.style.overflow = "hidden";
    const alt = (img.getAttribute("alt") || "図").trim();
    dialog.setAttribute("aria-label", alt + "（拡大）");
    try {
      await fillStage(img);
    } catch (_) {
      if (seq !== openSeq) return;
      destroy();
      return;
    }
    if (seq !== openSeq || !dialog) return;
    if (!dialog.open) {
      dialog.showModal();
      // 「戻る」で拡大表示だけが閉じるように、履歴を1つ積む
      history.pushState({ docZoom: 1 }, "");
      pushed = true;
    }
    minScale = fitScale();
    // 原寸で、左上（フロー図の始まり）から見せる。小さい図は中央になる
    setView(PAD_X, PAD_TOP, 1);
    targetScale = 1;
    updateZoomButtons();
    viewport.focus({ preventScroll: true });
  };

  // 「戻る」を押されたら、ページは戻さず、拡大表示だけを閉じる
  window.addEventListener("popstate", () => {
    if (!pushed) return;
    pushed = false;
    if (dialog) dialog.close();
  });

  document.addEventListener("click", (e) => {
    const img = e.target && e.target.closest && e.target.closest(SELECTOR);
    if (!zoomable(img)) return;
    e.preventDefault();
    open(img);
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    if (!zoomable(e.target)) return;
    e.preventDefault();
    open(e.target);
  });

  const boot = () => enhance(document);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
  if (window.document$ && typeof window.document$.subscribe === "function") {
    window.document$.subscribe(boot);
  }
})();
