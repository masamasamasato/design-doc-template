/* 公開サイトの図を押すと、全画面の表示を開く。
 * 開いた直後は図を原寸で出し、縦にも横にもスクロール（スワイプ）で動かせる。
 * 横長のフロー図を、スマホでも読める大きさで右端まで見られるようにするため。
 * スクロールとピンチはブラウザの標準の動きを使う。＋／− ボタンと Ctrl（⌘）＋ホイールで図の大きさを変えられる。
 * 印刷と PDF には影響しない。拡大表示は開くまで DOM に作らず、閉じたら消し、印刷では隠す。
 * PDF の生成はページ内のすべての img を検証するため、閉じたあとも拡大表示の要素を残さない。
 * 大きな SVG は、img のビットマップを拡大せず、インラインの SVG を拡大して文字がぼけないようにする。
 */

(() => {
  const SELECTOR = ".md-typeset img";
  const STEP = 1.25;
  const MAX_SCALE = 4;
  const MOVE_PX = 6;

  let dialog = null;
  let viewport = null;
  let canvas = null;
  let media = null;
  let closeBtn = null;
  let plusBtn = null;
  let minusBtn = null;
  let natW = 1;
  let natH = 1;
  let scale = 1;
  let minScale = 1;
  let opener = null;
  let press = null;
  let openSeq = 0;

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
      img.setAttribute("aria-label", `${alt}を拡大する`);
    });
  };

  // 図の全体が画面に収まる倍率。原寸で収まる図は 1
  const fitScale = () => {
    if (!viewport) return 1;
    const cs = getComputedStyle(canvas);
    const w = Math.max(1, viewport.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
    const h = Math.max(1, viewport.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom));
    return Math.min(w / natW, h / natH, 1);
  };

  const updateZoomButtons = () => {
    if (!minusBtn || !plusBtn) return;
    minusBtn.disabled = scale <= minScale + 1e-6;
    plusBtn.disabled = scale >= MAX_SCALE - 1e-6;
  };

  const applySize = () => {
    if (!media) return;
    media.style.width = `${natW * scale}px`;
    media.style.height = `${natH * scale}px`;
    updateZoomButtons();
  };

  // 画面の (clientX, clientY) にある図の点が動かないように、倍率を変えてスクロール位置を合わせる
  const zoomAt = (clientX, clientY, factor) => {
    if (!viewport || !media) return;
    minScale = fitScale();
    const next = Math.min(MAX_SCALE, Math.max(minScale, scale * factor));
    if (Math.abs(next - scale) < 1e-6) return;
    const m = media.getBoundingClientRect();
    const fx = m.width ? (clientX - m.left) / m.width : 0.5;
    const fy = m.height ? (clientY - m.top) / m.height : 0.5;
    scale = next;
    applySize();
    const m2 = media.getBoundingClientRect();
    viewport.scrollLeft += m2.left + fx * m2.width - clientX;
    viewport.scrollTop += m2.top + fy * m2.height - clientY;
  };

  const viewCenter = () => {
    const r = viewport.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };

  const unlock = () => {
    document.documentElement.style.removeProperty("overflow");
  };

  const destroy = () => {
    unlock();
    if (dialog) dialog.remove();
    dialog = viewport = canvas = media = closeBtn = plusBtn = minusBtn = null;
    press = null;
    openSeq += 1;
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
    if (w && h) return { w, h };
    return null;
  };

  const mountMedia = (el) => {
    el.classList.add("doc-zoom__media");
    el.setAttribute("draggable", "false");
    media = el;
    canvas.replaceChildren(el);
    applySize();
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

  const onWheel = (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? STEP : 1 / STEP);
  };

  const onKey = (e) => {
    const c = viewCenter();
    if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      zoomAt(c.x, c.y, STEP);
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      zoomAt(c.x, c.y, 1 / STEP);
    } else if (e.key === "0") {
      e.preventDefault();
      const m = media && media.getBoundingClientRect();
      if (m) zoomAt(m.left + m.width / 2, m.top + m.height / 2, 1 / scale);
    }
    // 矢印キーと Esc は、スクロール領域と dialog の標準の動きに任せる
  };

  const onImage = (x, y) => {
    if (!media) return false;
    const m = media.getBoundingClientRect();
    return x >= m.left && x <= m.right && y >= m.top && y <= m.bottom;
  };

  const onPointerDown = (e) => {
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, outside: !onImage(e.clientX, e.clientY) };
  };

  const onPointerMove = (e) => {
    if (!press || press.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > MOVE_PX) press.moved = true;
  };

  // 図の外（余白）を押して、動かさずに離したときだけ閉じる。スワイプのあとは閉じない
  const onClick = (e) => {
    if (e.target.closest && e.target.closest(".doc-zoom__btn")) return;
    const p = press;
    press = null;
    if (p && (p.moved || !p.outside)) return;
    // キーボードで押したとき（detail 0）は閉じない
    if (e.detail === 0) return;
    if (!onImage(e.clientX, e.clientY)) dialog.close();
  };

  // マウスでは、つかんで動かす操作でもスクロールできるようにする（タッチはブラウザのスワイプに任せる）
  let mousePan = null;

  const onMouseDown = (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    if (e.target.closest && e.target.closest(".doc-zoom__btn")) return;
    mousePan = { id: e.pointerId, x: e.clientX, y: e.clientY, left: viewport.scrollLeft, top: viewport.scrollTop, active: false };
  };

  const onMouseMove = (e) => {
    if (!mousePan || mousePan.id !== e.pointerId) return;
    const dx = e.clientX - mousePan.x;
    const dy = e.clientY - mousePan.y;
    if (!mousePan.active) {
      if (Math.hypot(dx, dy) <= MOVE_PX) return;
      mousePan.active = true;
      try { viewport.setPointerCapture(e.pointerId); } catch (_) {}
      viewport.classList.add("is-dragging");
    }
    e.preventDefault();
    viewport.scrollLeft = mousePan.left - dx;
    viewport.scrollTop = mousePan.top - dy;
  };

  const onMouseUp = (e) => {
    if (!mousePan || mousePan.id !== e.pointerId) return;
    if (mousePan.active && viewport.hasPointerCapture(e.pointerId)) viewport.releasePointerCapture(e.pointerId);
    viewport.classList.remove("is-dragging");
    mousePan = null;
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
    canvas = document.createElement("div");
    canvas.className = "doc-zoom__canvas";
    viewport.appendChild(canvas);
    dialog.append(viewport, closeBtn, controls);
    document.body.appendChild(dialog);

    closeBtn.addEventListener("click", () => dialog.close());
    const zoomBy = (factor) => () => {
      const c = viewCenter();
      zoomAt(c.x, c.y, factor);
    };
    minusBtn.addEventListener("click", zoomBy(1 / STEP));
    plusBtn.addEventListener("click", zoomBy(STEP));
    dialog.addEventListener("close", destroy);
    dialog.addEventListener("keydown", onKey);
    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointermove", onPointerMove);
    dialog.addEventListener("click", onClick);
    viewport.addEventListener("wheel", onWheel, { passive: false });
    viewport.addEventListener("pointerdown", onMouseDown);
    viewport.addEventListener("pointermove", onMouseMove);
    viewport.addEventListener("pointerup", onMouseUp);
    viewport.addEventListener("pointercancel", onMouseUp);
  };

  const open = async (img) => {
    ensureDialog();
    const seq = ++openSeq;
    opener = img;
    document.documentElement.style.overflow = "hidden";
    const alt = (img.getAttribute("alt") || "図").trim();
    dialog.setAttribute("aria-label", `${alt}（拡大）`);
    try {
      await fillStage(img);
    } catch (_) {
      if (seq !== openSeq) return;
      destroy();
      return;
    }
    if (seq !== openSeq || !dialog) return;
    if (!dialog.open) dialog.showModal();
    scale = 1;
    minScale = fitScale();
    applySize();
    // 左上（フロー図の始まり）から見せる
    viewport.scrollLeft = 0;
    viewport.scrollTop = 0;
    viewport.focus({ preventScroll: true });
  };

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
