/**
 * Persona 5 Royal inspired Pannable Full-Bleed Stylized Campus & City Map.
 * - GPT Image 2.6 dark-crimson urban backdrop (./assets/map-bg.jpg)
 * - 60+ GPT Image 2.6 hand-cut transparent woodblock landmark stickers (./assets/landmarks/*.png)
 * - Bold black-outlined 0°/45°/90° Tokyo metro transit lines + dynamic branch extension animation
 * - Interactive tap-to-place unlock pin & P5 slam-in unlock animation
 */

const SVG_NS = "http://www.w3.org/2000/svg";
export const WORLD_W = 860;
export const WORLD_H = 1060;
const MAP_SCALE = 0.86;

const DEFAULT_LANDMARK_SIZES = {
  dorm: { w: 102, h: 96 },
  academic: { w: 132, h: 69 },
  canteen: { w: 94, h: 98 },
  stadium: { w: 134, h: 76 },
  street: { w: 132, h: 80 }
};

const CORE_IDS = new Set(["lushannanlu", "dorm", "stadium", "academic-ab", "canteen-1"]);

const UNEXPLORED_ANCHORS = [
  { x: 185, y: 265 },
  { x: 645, y: 315 },
  { x: 455, y: 895 }
];

const camera = {
  x: 0,
  y: 0,
  initialized: false,
  lastSelectedId: null,
  viewportW: 402,
  viewportH: 812
};

function el(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (typeof child === "string") {
      node.appendChild(document.createTextNode(child));
    } else if (child) {
      node.appendChild(child);
    }
  }
  return node;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function clampCamera(x, y, vw, vh) {
  const scaledW = WORLD_W * MAP_SCALE;
  const scaledH = WORLD_H * MAP_SCALE;
  const minX = Math.min(0, vw - scaledW);
  const minY = Math.min(0, vh - scaledH);
  return {
    x: clamp(x, minX, 0),
    y: clamp(y, minY, 0)
  };
}

function computeDefaultCamera(vw, vh) {
  const focusWorldX = 432;
  const focusWorldY = 595;
  return clampCamera(vw / 2 - focusWorldX * MAP_SCALE, vh * 0.54 - focusWorldY * MAP_SCALE, vw, vh);
}

function applyStageTransform(stage, x, y) {
  stage.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${MAP_SCALE})`;
}

/**
 * Pure 0° / 45° / 90° Tokyo metro 2-segment elbow from parent (x1,y1) to target (x2,y2).
 */
function computeMetroElbow(p1, p2) {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const diag = Math.min(Math.abs(dx), Math.abs(dy));
  const mx = Math.round(p1.x + Math.sign(dx) * diag);
  const my = Math.round(p1.y + Math.sign(dy) * diag);
  const pts = [{ x: p1.x, y: p1.y }];
  if ((mx !== p1.x || my !== p1.y) && (mx !== p2.x || my !== p2.y)) {
    pts.push({ x: mx, y: my });
  }
  pts.push({ x: p2.x, y: p2.y });

  let length = 0;
  for (let i = 1; i < pts.length; i++) {
    length += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  const pointsAttr = pts.map((p) => `${p.x},${p.y}`).join(" ");
  return { pointsAttr, length: Math.max(10, Math.ceil(length)) };
}

function findNearestParent(loc, pool) {
  let best = null;
  let bestDist = Infinity;
  for (const cand of pool) {
    if (cand.id === loc.id || !cand.unlocked) continue;
    const d = Math.hypot(cand.coords.x - loc.coords.x, cand.coords.y - loc.coords.y);
    if (d < bestDist) {
      bestDist = d;
      best = cand;
    }
  }
  return best;
}

export function getMapViewportCenterWorld(container) {
  const vw = container?.clientWidth || camera.viewportW || 402;
  const vh = container?.clientHeight || camera.viewportH || 812;
  const wx = clamp(Math.round((vw / 2 - camera.x) / MAP_SCALE), 100, WORLD_W - 100);
  const wy = clamp(Math.round((vh * 0.34 - camera.y) / MAP_SCALE), 110, WORLD_H - 130);
  return { x: wx, y: wy };
}

function buildLandmarkSticker(loc, centerX, bottomY, isSelected, catalogSizes) {
  const kind = loc.landmark || "street";
  const dim = catalogSizes?.[kind] || DEFAULT_LANDMARK_SIZES[kind] || { w: 108, h: 86 };
  const x = centerX - dim.w / 2;
  const y = bottomY - dim.h;

  const g = el("g", {
    class: `map-landmark-sticker${isSelected ? " is-selected" : ""}`
  });

  g.appendChild(el("image", {
    href: `./assets/landmarks/${kind}.png`,
    x: x.toFixed(1),
    y: y.toFixed(1),
    width: dim.w,
    height: dim.h,
    preserveAspectRatio: "xMidYMax meet"
  }));

  return g;
}

export function resetMapCamera(container) {
  const vw = container.clientWidth || camera.viewportW || 402;
  const vh = container.clientHeight || camera.viewportH || 812;
  const target = computeDefaultCamera(vw, vh);
  camera.x = target.x;
  camera.y = target.y;
  camera.initialized = true;
  const stage = container.querySelector(".p5-map-stage");
  if (stage) {
    stage.classList.add("is-animating");
    applyStageTransform(stage, camera.x, camera.y);
    setTimeout(() => stage.classList.remove("is-animating"), 320);
  }
}

export function renderMapSvg(container, {
  locations,
  selectedId,
  justUnlockedId = null,
  placingCoords = null,
  catalogSizes = null,
  onSelect,
  onClear,
  onPickCoords
}) {
  container.innerHTML = "";

  const vw = container.clientWidth || 402;
  const vh = container.clientHeight || 812;
  camera.viewportW = vw;
  camera.viewportH = vh;

  if (!camera.initialized) {
    const initPos = computeDefaultCamera(vw, vh);
    camera.x = initPos.x;
    camera.y = initPos.y;
    camera.initialized = true;
  }

  let shouldAnimateFocus = false;
  const focusTargetId = justUnlockedId || selectedId;
  if (focusTargetId && (focusTargetId !== camera.lastSelectedId || justUnlockedId)) {
    const loc = locations.find((l) => l.id === focusTargetId);
    if (loc) {
      const target = clampCamera(
        vw / 2 - loc.coords.x * MAP_SCALE,
        vh * 0.37 - (loc.coords.y - 24) * MAP_SCALE,
        vw,
        vh
      );
      camera.x = target.x;
      camera.y = target.y;
      shouldAnimateFocus = true;
    }
  }
  camera.lastSelectedId = focusTargetId || null;

  const clamped = clampCamera(camera.x, camera.y, vw, vh);
  camera.x = clamped.x;
  camera.y = clamped.y;

  const stage = document.createElement("div");
  stage.className = "p5-map-stage";
  stage.style.width = `${WORLD_W}px`;
  stage.style.height = `${WORLD_H}px`;
  applyStageTransform(stage, camera.x, camera.y);

  const svg = el("svg", {
    class: `p5-map-svg${selectedId && !placingCoords ? " has-selection" : ""}${placingCoords ? " is-placing" : ""}`,
    viewBox: `0 0 ${WORLD_W} ${WORLD_H}`,
    width: WORLD_W,
    height: WORLD_H,
    role: "img",
    "aria-label": "中南大学与周边 P5 风格可拖动探索地图"
  });

  // 1. Pitch-black base + dimmed GPT dark-crimson urban texture
  const bgGroup = el("g", { class: "map-bg-layer" });
  bgGroup.appendChild(el("rect", { x: 0, y: 0, width: WORLD_W, height: WORLD_H, fill: "#0B0B0F" }));
  bgGroup.appendChild(el("image", {
    class: "map-bg-art",
    href: "./assets/map-bg.jpg",
    x: 0,
    y: 0,
    width: WORLD_W,
    height: WORLD_H,
    preserveAspectRatio: "xMidYMid slice"
  }));
  svg.appendChild(bgGroup);

  // 2. Geographic orientation cues
  const geoCues = el("g", { "pointer-events": "none" }, [
    el("polyline", {
      points: "40,545 815,545",
      fill: "none",
      stroke: "#FFFFFF",
      "stroke-width": "1.5",
      "stroke-dasharray": "6 12",
      opacity: "0.18"
    }),
    el("polyline", {
      points: "806,40 796,340 812,660 792,1020",
      fill: "none",
      stroke: "#5E121D",
      "stroke-width": "3",
      opacity: "0.65"
    }),
    el("text", {
      x: 828,
      y: 520,
      fill: "#8A2B39",
      "font-size": "15",
      "font-weight": "900",
      "letter-spacing": "0.3em",
      "writing-mode": "tb",
      opacity: "0.8"
    }, ["湘江"]),
    el("text", {
      x: 56,
      y: 350,
      fill: "#6F222E",
      "font-size": "14",
      "font-weight": "900",
      "letter-spacing": "0.25em",
      "writing-mode": "tb",
      opacity: "0.75"
    }, ["岳麓山方向"])
  ]);
  svg.appendChild(geoCues);

  const unlockedLocations = locations.filter((loc) => loc.unlocked);
  const byId = Object.fromEntries(unlockedLocations.map((l) => [l.id, l]));

  // 3. Base white railway spine + crimson core spurs (safe even if some default stations are deleted)
  const mainSpine = "435,-20 435,205 435,260 265,430 265,450 455,640 455,1080";
  const coreBranches = [];
  if (byId["lushannanlu"] && byId["dorm"]) {
    coreBranches.push({ points: `${byId["lushannanlu"].coords.x},${byId["lushannanlu"].coords.y} 435,260 ${byId["dorm"].coords.x},${byId["dorm"].coords.y}`, width: 12 });
  }
  if (byId["dorm"] && byId["academic-ab"]) {
    coreBranches.push({ points: `${byId["dorm"].coords.x},${byId["dorm"].coords.y} 265,450 ${byId["academic-ab"].coords.x},${byId["academic-ab"].coords.y}`, width: 12 });
  }
  if (byId["academic-ab"] && byId["canteen-1"]) {
    coreBranches.push({ points: `${byId["academic-ab"].coords.x},${byId["academic-ab"].coords.y} 340,755 ${byId["canteen-1"].coords.x},${byId["canteen-1"].coords.y}`, width: 10 });
  }
  if (byId["academic-ab"] && byId["stadium"]) {
    coreBranches.push({ points: `${byId["academic-ab"].coords.x},${byId["academic-ab"].coords.y} ${byId["stadium"].coords.x},${byId["stadium"].coords.y}`, width: 10 });
  }

  // Dynamic metro spurs for ALL user-unlocked custom locations (0°/45°/90° bends!)
  const customSpurs = [];
  const connectedPool = unlockedLocations.filter((l) => CORE_IDS.has(l.id));
  for (const loc of unlockedLocations) {
    if (CORE_IDS.has(loc.id)) continue;
    let parent = (loc.parentId && byId[loc.parentId] && byId[loc.parentId].id !== loc.id)
      ? byId[loc.parentId]
      : findNearestParent(loc, connectedPool.length ? connectedPool : unlockedLocations);
    if (!parent) continue;
    const elbow = computeMetroElbow(parent.coords, loc.coords);
    customSpurs.push({
      id: loc.id,
      points: elbow.pointsAttr,
      length: elbow.length,
      animate: loc.id === justUnlockedId
    });
    connectedPool.push(loc);
  }

  // Preview dashed metro line when user is picking placement coordinates
  let previewSpur = null;
  if (placingCoords && unlockedLocations.length > 0) {
    const nearest = findNearestParent({ id: "__preview__", coords: placingCoords }, unlockedLocations);
    if (nearest) {
      previewSpur = computeMetroElbow(nearest.coords, placingCoords);
    }
  }

  const transitNetwork = el("g", {
    fill: "none",
    "stroke-linejoin": "miter",
    "stroke-miterlimit": "4",
    "stroke-linecap": "butt",
    "pointer-events": "none"
  });

  // Step A: Heavy black cutout halo beneath base spine & core branches
  transitNetwork.appendChild(el("polyline", { points: mainSpine, stroke: "#0B0B0F", "stroke-width": "18" }));
  for (const b of coreBranches) {
    transitNetwork.appendChild(el("polyline", { points: b.points, stroke: "#0B0B0F", "stroke-width": String(b.width + 8) }));
  }

  // Step B: Railway sleeper ticks + solid white spine
  transitNetwork.appendChild(el("polyline", {
    points: mainSpine,
    stroke: "#FFFFFF",
    "stroke-width": "16",
    "stroke-dasharray": "3 13",
    opacity: "0.52"
  }));
  transitNetwork.appendChild(el("polyline", {
    points: mainSpine,
    stroke: "#FFFFFF",
    "stroke-width": "7",
    opacity: "0.94"
  }));

  // Step C: Core crimson express lines + inner white dash pulse
  for (const b of coreBranches) {
    transitNetwork.appendChild(el("polyline", { points: b.points, stroke: "#E60012", "stroke-width": String(b.width) }));
    transitNetwork.appendChild(el("polyline", {
      points: b.points,
      stroke: "#FFFFFF",
      "stroke-width": "2.2",
      "stroke-dasharray": "12 10",
      opacity: "0.86"
    }));
  }

  // Step D: User-unlocked custom 0°/45°/90° metro spurs (with P5 extend animation on unlock!)
  for (const spur of customSpurs) {
    const len = spur.length + 24;
    const animAttrs = spur.animate
      ? {
          class: "map-spur-extending",
          "stroke-dasharray": `${len}`,
          "stroke-dashoffset": `${len}`,
          style: `--spur-len:${len};`
        }
      : {};

    transitNetwork.appendChild(el("polyline", {
      points: spur.points,
      stroke: "#0B0B0F",
      "stroke-width": "18",
      ...animAttrs
    }));
    transitNetwork.appendChild(el("polyline", {
      points: spur.points,
      stroke: "#FFFFFF",
      "stroke-width": "14",
      "stroke-dasharray": spur.animate ? `${len}` : "3 13",
      "stroke-dashoffset": spur.animate ? `${len}` : "0",
      opacity: "0.55",
      ...(spur.animate ? { class: "map-spur-extending", style: `--spur-len:${len};` } : {})
    }));
    transitNetwork.appendChild(el("polyline", {
      points: spur.points,
      stroke: "#E60012",
      "stroke-width": "10",
      ...animAttrs
    }));
    if (!spur.animate) {
      transitNetwork.appendChild(el("polyline", {
        points: spur.points,
        stroke: "#FFFFFF",
        "stroke-width": "2.2",
        "stroke-dasharray": "12 10",
        opacity: "0.86"
      }));
    }
  }

  // Step E: Live dotted preview line while choosing new station location
  if (previewSpur) {
    transitNetwork.appendChild(el("polyline", {
      points: previewSpur.pointsAttr,
      stroke: "#0B0B0F",
      "stroke-width": "14",
      opacity: "0.7"
    }));
    transitNetwork.appendChild(el("polyline", {
      points: previewSpur.pointsAttr,
      stroke: "#FFE600",
      "stroke-width": "5",
      "stroke-dasharray": "10 8",
      class: "map-preview-line"
    }));
  }

  let dragged = false;

  const buildLocationNode = (loc) => {
    const { x, y } = loc.coords;
    const isSelected = loc.id === selectedId && !placingCoords;
    const isNewUnlock = loc.id === justUnlockedId;
    const nodeGroup = el("g", {
      class: `map-node${isSelected ? " is-selected" : ""}${isNewUnlock ? " is-just-unlocked" : ""}`,
      "data-id": loc.id,
      tabindex: "0",
      role: "button",
      "aria-label": loc.name,
      style: isNewUnlock ? `transform-origin:${x}px ${y}px;` : ""
    });

    const charUnits = [...loc.name].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 127 ? 1 : 0.56), 0);
    const stripW = Math.max(76, Math.round(charUnits * 17.5 + 24));
    const stripH = 34;

    const placeLeft = loc.labelSide ? loc.labelSide === "left" : x > 470;
    const labelX = placeLeft ? x - stripW - 22 : x + 22;
    const labelY = y - 16;

    // P5 Crimson slash burst behind newly unlocked sticker!
    if (isNewUnlock) {
      nodeGroup.appendChild(el("polygon", {
        class: "map-unlock-burst",
        points: `${x - 95},${y - 34} ${x + 115},${y - 68} ${x + 88},${y + 32} ${x - 110},${y + 52}`,
        fill: "#E60012"
      }));
    }

    nodeGroup.appendChild(buildLandmarkSticker(loc, labelX + stripW / 2, labelY + 5, isSelected, catalogSizes));

    // P5 transfer station diamond marker
    nodeGroup.appendChild(el("polygon", {
      points: `${x},${y - 16} ${x + 16},${y} ${x},${y + 16} ${x - 16},${y}`,
      fill: "#0B0B0F"
    }));
    nodeGroup.appendChild(el("polygon", {
      points: `${x},${y - 12} ${x + 12},${y} ${x},${y + 12} ${x - 12},${y}`,
      fill: isSelected || isNewUnlock ? "#E60012" : "#FFFFFF"
    }));
    nodeGroup.appendChild(el("polygon", {
      points: `${x},${y - 6} ${x + 6},${y} ${x},${y + 6} ${x - 6},${y}`,
      fill: "#0B0B0F"
    }));
    nodeGroup.appendChild(el("circle", {
      cx: x,
      cy: y,
      r: 2.8,
      fill: isSelected || isNewUnlock ? "#FFE600" : "#E60012"
    }));

    // Angled paper-cut label backing strip
    const slant = 8;
    const stripPoints = `${labelX + slant},${labelY} ${labelX + stripW},${labelY - 2} ${labelX + stripW - slant},${labelY + stripH} ${labelX},${labelY + stripH + 2}`;
    nodeGroup.appendChild(el("polygon", {
      points: stripPoints,
      fill: "#0B0B0F",
      stroke: "#0B0B0F",
      "stroke-width": "5",
      "stroke-linejoin": "miter"
    }));
    nodeGroup.appendChild(el("polygon", { class: "map-node-label-bg", points: stripPoints }));

    const triY = labelY + stripH / 2;
    const triPoints = placeLeft
      ? `${labelX - 18},${triY - 9} ${labelX - 4},${triY} ${labelX - 18},${triY + 9}`
      : `${labelX + stripW + 18},${triY - 9} ${labelX + stripW + 4},${triY} ${labelX + stripW + 18},${triY + 9}`;
    nodeGroup.appendChild(el("polygon", { class: "map-node-pointer", points: triPoints }));

    nodeGroup.appendChild(el("text", {
      class: "map-node-label-text",
      x: labelX + stripW / 2,
      y: labelY + stripH / 2 + 6,
      "text-anchor": "middle"
    }, [loc.name]));

    nodeGroup.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (dragged) return;
      if (placingCoords) return;
      onSelect(loc.id);
    });
    nodeGroup.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        if (!placingCoords) onSelect(loc.id);
      }
    });
    return nodeGroup;
  };

  if (selectedId && !placingCoords) {
    for (const loc of unlockedLocations) {
      if (loc.id !== selectedId) svg.appendChild(buildLocationNode(loc));
    }
  }

  svg.appendChild(transitNetwork);

  // 4. Silent unexplored anchors
  const lockedGroup = el("g", { class: "map-node-locked", "pointer-events": "none" });
  for (const ptAnchor of UNEXPLORED_ANCHORS) {
    const occupied = unlockedLocations.some(
      (loc) => Math.hypot(loc.coords.x - ptAnchor.x, loc.coords.y - ptAnchor.y) < 42
    );
    if (occupied) continue;
    lockedGroup.appendChild(el("polygon", {
      points: `${ptAnchor.x},${ptAnchor.y - 7} ${ptAnchor.x + 7},${ptAnchor.y} ${ptAnchor.x},${ptAnchor.y + 7} ${ptAnchor.x - 7},${ptAnchor.y}`,
      fill: "#2A181D",
      stroke: "#6B2231",
      "stroke-width": "1.5"
    }));
  }
  svg.appendChild(lockedGroup);

  // 5. Render top-layer unlocked nodes
  for (const loc of unlockedLocations) {
    if (!selectedId || placingCoords || loc.id === selectedId) {
      svg.appendChild(buildLocationNode(loc));
    }
  }

  // 6. Interactive placement reticle when unlocking a new station
  if (placingCoords) {
    const { x, y } = placingCoords;
    const pinGroup = el("g", { class: "map-place-pin", "pointer-events": "none" }, [
      el("polygon", {
        points: `${x},${y - 24} ${x + 24},${y} ${x},${y + 24} ${x - 24},${y}`,
        fill: "#E60012",
        stroke: "#0B0B0F",
        "stroke-width": "4"
      }),
      el("polygon", {
        points: `${x},${y - 12} ${x + 12},${y} ${x},${y + 12} ${x - 12},${y}`,
        fill: "#FFE600"
      }),
      el("circle", { cx: x, cy: y, r: 4, fill: "#0B0B0F" })
    ]);
    svg.appendChild(pinGroup);
  }

  stage.appendChild(svg);
  container.appendChild(stage);

  if (shouldAnimateFocus) {
    stage.classList.add("is-animating");
    setTimeout(() => stage.classList.remove("is-animating"), 320);
  }

  // Smooth single-finger pointer drag / pan (with tap-vs-drag threshold)
  let pointerId = null;
  let startClientX = 0;
  let startClientY = 0;
  let startCamX = 0;
  let startCamY = 0;

  const onPointerDown = (ev) => {
    if (ev.button && ev.button !== 0) return;
    pointerId = ev.pointerId;
    dragged = false;
    startClientX = ev.clientX;
    startClientY = ev.clientY;
    startCamX = camera.x;
    startCamY = camera.y;
    stage.classList.remove("is-animating");
    container.setPointerCapture?.(pointerId);
  };

  const onPointerMove = (ev) => {
    if (pointerId === null || ev.pointerId !== pointerId) return;
    const dx = ev.clientX - startClientX;
    const dy = ev.clientY - startClientY;
    if (!dragged && Math.hypot(dx, dy) > 7) {
      dragged = true;
    }
    if (!dragged) return;
    const next = clampCamera(startCamX + dx, startCamY + dy, container.clientWidth || vw, container.clientHeight || vh);
    camera.x = next.x;
    camera.y = next.y;
    applyStageTransform(stage, camera.x, camera.y);
  };

  const onPointerUp = (ev) => {
    if (pointerId === null || ev.pointerId !== pointerId) return;
    container.releasePointerCapture?.(pointerId);
    pointerId = null;
    if (dragged) {
      setTimeout(() => { dragged = false; }, 40);
    }
  };

  container.onpointerdown = onPointerDown;
  container.onpointermove = onPointerMove;
  container.onpointerup = onPointerUp;
  container.onpointercancel = onPointerUp;

  svg.addEventListener("click", (ev) => {
    if (dragged) return;
    if (placingCoords && typeof onPickCoords === "function") {
      const rect = container.getBoundingClientRect();
      const sx = ev.clientX - rect.left;
      const sy = ev.clientY - rect.top;
      const wx = clamp(Math.round((sx - camera.x) / MAP_SCALE), 85, WORLD_W - 85);
      const wy = clamp(Math.round((sy - camera.y) / MAP_SCALE), 95, WORLD_H - 95);
      onPickCoords({ x: wx, y: wy });
      return;
    }
    if (ev.target === bgGroup || bgGroup.contains(ev.target)) {
      onClear();
    }
  });
}
