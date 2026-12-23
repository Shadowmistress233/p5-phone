/**
 * Persona 5 Royal inspired Pannable Full-Bleed Stylized Campus & City Map.
 * - GPT Image 2.6 dark-crimson urban backdrop (./assets/map-bg.jpg)
 * - 60+ GPT Image 2.6 hand-cut transparent woodblock landmark stickers (./assets/landmarks/*.png)
 * - Bold black-outlined 0°/45°/90° Tokyo metro transit lines + dynamic branch extension animation
 * - Interactive tap-to-place unlock pin & P5 slam-in unlock animation
 */

import { haptic } from "./native-bridge.js";

const SVG_NS = "http://www.w3.org/2000/svg";
export const WORLD_MIN_X = -260;
export const WORLD_MIN_Y = -380;
export const WORLD_W = 1400;
export const WORLD_H = 1880;
export const WORLD_MAX_X = WORLD_MIN_X + WORLD_W;
export const WORLD_MAX_Y = WORLD_MIN_Y + WORLD_H;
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
  { x: 145, y: 185 },
  { x: 685, y: 245 },
  { x: 455, y: 955 },
  { x: 180, y: 1120 },
  { x: 740, y: 860 },
  { x: 435, y: -60 }
];

const camera = {
  x: 0,
  y: 0,
  initialized: false,
  lastSelectedId: null,
  viewportW: 402,
  viewportH: 812,
  rafId: 0
};

let mounted = null;

function stopCameraMotion() {
  if (camera.rafId) {
    cancelAnimationFrame(camera.rafId);
    camera.rafId = 0;
  }
}

function getCameraBounds(vw, vh, bottomInset = 0, topInset = 0) {
  const scaledW = WORLD_W * MAP_SCALE;
  const scaledH = WORLD_H * MAP_SCALE;
  return {
    minX: Math.min(0, vw - scaledW),
    maxX: 0,
    minY: Math.min(topInset, (vh - bottomInset) - scaledH),
    maxY: topInset
  };
}

function rubberBandAxis(v, min, max) {
  if (v < min) {
    const d = min - v;
    return min - (d / (1 + d / 68)) * 0.48;
  }
  if (v > max) {
    const d = v - max;
    return max + (d / (1 + d / 68)) * 0.48;
  }
  return v;
}

function rubberBandCamera(x, y, vw, vh, bottomInset = 0, topInset = 0) {
  const b = getCameraBounds(vw, vh, bottomInset, topInset);
  return {
    x: rubberBandAxis(x, b.minX, b.maxX),
    y: rubberBandAxis(y, b.minY, b.maxY)
  };
}

function animateCameraTo(stage, targetX, targetY, durationMs = 310) {
  stopCameraMotion();
  const startX = camera.x;
  const startY = camera.y;
  const dx = targetX - startX;
  const dy = targetY - startY;
  if (Math.hypot(dx, dy) < 0.6) {
    camera.x = targetX;
    camera.y = targetY;
    applyStageTransform(stage, camera.x, camera.y);
    return;
  }
  const t0 = performance.now();
  const tick = (now) => {
    const rawT = Math.min(1, (now - t0) / durationMs);
    // P3R fluid breath deceleration (snappy launch, velvety settle)
    const ease = 1 - Math.pow(1 - rawT, 3.6);
    camera.x = startX + dx * ease;
    camera.y = startY + dy * ease;
    applyStageTransform(stage, camera.x, camera.y);
    if (rawT < 1) {
      camera.rafId = requestAnimationFrame(tick);
    } else {
      camera.rafId = 0;
    }
  };
  camera.rafId = requestAnimationFrame(tick);
}

function startCameraInertia(stage, vx0, vy0, getViewport) {
  stopCameraMotion();
  let vx = clamp(vx0, -2.6, 2.6);
  let vy = clamp(vy0, -2.6, 2.6);
  let lastT = performance.now();
  let hitEdgeHaptic = false;

  const tick = (now) => {
    const dt = Math.min(34, Math.max(4, now - lastT));
    lastT = now;
    const { vw, vh, bottomInset, topInset } = getViewport();
    const b = getCameraBounds(vw, vh, bottomInset, topInset);

    camera.x += vx * dt;
    camera.y += vy * dt;

    // Frame-rate-independent exponential friction (identical feel on 60Hz & 120Hz ProMotion)
    const decay = Math.pow(0.935, dt / 16.67);
    vx *= decay;
    vy *= decay;

    // Extra damping when overshooting bounds
    const overX = camera.x < b.minX ? b.minX - camera.x : (camera.x > b.maxX ? camera.x - b.maxX : 0);
    const overY = camera.y < b.minY ? b.minY - camera.y : (camera.y > b.maxY ? camera.y - b.maxY : 0);
    if (overX > 0) {
      vx *= Math.pow(0.65, dt / 16.67);
      camera.x = clamp(camera.x, b.minX - 38, b.maxX + 38);
    }
    if (overY > 0) {
      vy *= Math.pow(0.65, dt / 16.67);
      camera.y = clamp(camera.y, b.minY - 38, b.maxY + 38);
    }
    if ((overX > 6 || overY > 6) && !hitEdgeHaptic) {
      hitEdgeHaptic = true;
      haptic("light");
    }

    applyStageTransform(stage, camera.x, camera.y);

    if (Math.hypot(vx, vy) < 0.032) {
      camera.rafId = 0;
      const settled = clampCamera(camera.x, camera.y, vw, vh, bottomInset, topInset);
      if (Math.hypot(settled.x - camera.x, settled.y - camera.y) > 0.6) {
        animateCameraTo(stage, settled.x, settled.y, 260);
      }
      return;
    }
    camera.rafId = requestAnimationFrame(tick);
  };
  camera.rafId = requestAnimationFrame(tick);
}

function buildTopologySignature(locations, placingCoords) {
  const unlockedSig = locations
    .filter((l) => l.unlocked)
    .map((l) => `${l.id}:${l.name}:${l.coords.x},${l.coords.y}:${l.landmark || ""}:${l.labelSide || ""}:${l.parentId || ""}`)
    .join("|");
  const placeSig = placingCoords ? `${placingCoords.x},${placingCoords.y}` : "";
  return `${unlockedSig}#${placeSig}`;
}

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

function clampCamera(x, y, vw, vh, bottomInset = 0, topInset = 0) {
  const scaledW = WORLD_W * MAP_SCALE;
  const scaledH = WORLD_H * MAP_SCALE;
  const minX = Math.min(0, vw - scaledW);
  const minY = Math.min(topInset, (vh - bottomInset) - scaledH);
  return {
    x: clamp(x, minX, 0),
    y: clamp(y, minY, topInset)
  };
}

function worldFocusToCamera(wx, wy, sx, sy, vw, vh, bottomInset = 0, topInset = 0) {
  const rawX = sx - (wx - WORLD_MIN_X) * MAP_SCALE;
  const rawY = sy - (wy - WORLD_MIN_Y) * MAP_SCALE;
  return clampCamera(rawX, rawY, vw, vh, bottomInset, topInset);
}

function computeDefaultCamera(vw, vh) {
  const focusWorldX = 432;
  const focusWorldY = 535;
  return worldFocusToCamera(focusWorldX, focusWorldY, vw / 2, vh * 0.52, vw, vh);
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
  const wx = clamp(Math.round((vw / 2 - camera.x) / MAP_SCALE + WORLD_MIN_X), WORLD_MIN_X + 95, WORLD_MAX_X - 95);
  const wy = clamp(Math.round((vh * 0.30 - camera.y) / MAP_SCALE + WORLD_MIN_Y), WORLD_MIN_Y + 100, WORLD_MAX_Y - 100);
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
  camera.initialized = true;
  const stage = container.querySelector(".p5-map-stage");
  if (stage) {
    animateCameraTo(stage, target.x, target.y, 320);
  } else {
    camera.x = target.x;
    camera.y = target.y;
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

  const bottomInset = placingCoords ? 380 : (selectedId ? 240 : 0);
  const topInset = placingCoords ? 64 : 0;

  let targetX = camera.x;
  let targetY = camera.y;
  let shouldAnimateFocus = false;
  const focusTargetId = justUnlockedId || selectedId;
  if (focusTargetId && (focusTargetId !== camera.lastSelectedId || justUnlockedId)) {
    const loc = locations.find((l) => l.id === focusTargetId);
    if (loc) {
      const target = worldFocusToCamera(
        loc.coords.x,
        loc.coords.y - 24,
        vw / 2,
        vh * 0.36,
        vw,
        vh,
        bottomInset,
        topInset
      );
      targetX = target.x;
      targetY = target.y;
      shouldAnimateFocus = true;
    }
  }
  camera.lastSelectedId = focusTargetId || null;

  const clampedTarget = clampCamera(targetX, targetY, vw, vh, bottomInset, topInset);
  const topologySig = buildTopologySignature(locations, placingCoords);

  // FAST PATH: keep persistent SVG stage alive across selections so camera glides smoothly with zero rebuild flash
  if (
    mounted
    && mounted.container === container
    && mounted.stage.isConnected
    && mounted.topologySig === topologySig
    && !justUnlockedId
    && !placingCoords
  ) {
    mounted.bottomInset = bottomInset;
    mounted.topInset = topInset;
    mounted.callbacks = { onSelect, onClear, onPickCoords };
    mounted.svg.classList.toggle("has-selection", Boolean(selectedId));
    for (const [id, nodeEl] of mounted.nodeEls.entries()) {
      const isSel = id === selectedId;
      nodeEl.classList.toggle("is-selected", isSel);
      nodeEl.classList.remove("is-pressed");
      const sticker = nodeEl.querySelector(".map-landmark-sticker");
      sticker?.classList.toggle("is-selected", isSel);
      const dot = nodeEl.querySelector(".map-node-dot");
      if (dot) dot.setAttribute("fill", isSel ? "#FFE600" : "#E60012");
      if (isSel) mounted.svg.appendChild(nodeEl);
    }
    if (shouldAnimateFocus || Math.hypot(clampedTarget.x - camera.x, clampedTarget.y - camera.y) > 0.6) {
      animateCameraTo(mounted.stage, clampedTarget.x, clampedTarget.y, 310);
    }
    return;
  }

  stopCameraMotion();
  container.innerHTML = "";
  const prevX = camera.x;
  const prevY = camera.y;
  if (!shouldAnimateFocus) {
    camera.x = clampedTarget.x;
    camera.y = clampedTarget.y;
  }

  const stage = document.createElement("div");
  stage.className = "p5-map-stage";
  stage.style.width = `${WORLD_W}px`;
  stage.style.height = `${WORLD_H}px`;
  applyStageTransform(stage, camera.x, camera.y);

  const svg = el("svg", {
    class: `p5-map-svg${selectedId && !placingCoords ? " has-selection" : ""}${placingCoords ? " is-placing" : ""}`,
    viewBox: `${WORLD_MIN_X} ${WORLD_MIN_Y} ${WORLD_W} ${WORLD_H}`,
    width: WORLD_W,
    height: WORLD_H,
    role: "img",
    "aria-label": "中南大学与周边 P5 风格可拖动探索地图"
  });

  // 1. Pitch-black base + seamless tiled GPT dark-crimson urban texture across expanded world
  const defs = el("defs", {}, [
    el("pattern", {
      id: "map-bg-pattern",
      patternUnits: "userSpaceOnUse",
      x: 0,
      y: 0,
      width: 860,
      height: 1060
    }, [
      el("image", {
        href: "./assets/map-bg.jpg",
        x: 0,
        y: 0,
        width: 860,
        height: 1060,
        preserveAspectRatio: "xMidYMid slice"
      })
    ])
  ]);
  svg.appendChild(defs);

  const bgGroup = el("g", { class: "map-bg-layer" });
  bgGroup.appendChild(el("rect", {
    x: WORLD_MIN_X,
    y: WORLD_MIN_Y,
    width: WORLD_W,
    height: WORLD_H,
    fill: "#0B0B0F"
  }));
  bgGroup.appendChild(el("rect", {
    class: "map-bg-art",
    x: WORLD_MIN_X,
    y: WORLD_MIN_Y,
    width: WORLD_W,
    height: WORLD_H,
    fill: "url(#map-bg-pattern)"
  }));
  svg.appendChild(bgGroup);

  // 2. Geographic orientation cues across expanded 1400×1880 map
  const geoCues = el("g", { "pointer-events": "none" }, [
    el("polyline", {
      points: `${WORLD_MIN_X + 40},545 ${WORLD_MAX_X - 40},545`,
      fill: "none",
      stroke: "#FFFFFF",
      "stroke-width": "1.5",
      "stroke-dasharray": "6 12",
      opacity: "0.18"
    }),
    el("polyline", {
      points: `960,${WORLD_MIN_Y} 942,180 966,680 936,${WORLD_MAX_Y}`,
      fill: "none",
      stroke: "#5E121D",
      "stroke-width": "3.5",
      opacity: "0.65"
    }),
    el("text", {
      x: 988,
      y: 520,
      fill: "#8A2B39",
      "font-size": "16",
      "font-weight": "900",
      "letter-spacing": "0.3em",
      "writing-mode": "tb",
      opacity: "0.8"
    }, ["湘江"]),
    el("text", {
      x: -115,
      y: 340,
      fill: "#6F222E",
      "font-size": "15",
      "font-weight": "900",
      "letter-spacing": "0.25em",
      "writing-mode": "tb",
      opacity: "0.75"
    }, ["岳麓山方向"])
  ]);
  svg.appendChild(geoCues);

  const unlockedLocations = locations.filter((loc) => loc.unlocked);
  const byId = Object.fromEntries(unlockedLocations.map((l) => [l.id, l]));

  // 3. Base white railway spine extending far north & south + crimson core spurs
  const mainSpine = `435,${WORLD_MIN_Y - 20} 435,205 435,260 265,430 265,450 455,640 455,${WORLD_MAX_Y + 20}`;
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
  const nodeEls = new Map();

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
      class: "map-node-dot",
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

    nodeGroup.addEventListener("pointerdown", () => {
      if (placingCoords) return;
      nodeGroup.classList.add("is-pressed");
      haptic("prepare");
    });
    nodeGroup.addEventListener("pointerup", () => nodeGroup.classList.remove("is-pressed"));
    nodeGroup.addEventListener("pointercancel", () => nodeGroup.classList.remove("is-pressed"));
    nodeGroup.addEventListener("pointerleave", () => nodeGroup.classList.remove("is-pressed"));
    nodeGroup.addEventListener("click", (ev) => {
      ev.stopPropagation();
      nodeGroup.classList.remove("is-pressed");
      if (dragged) return;
      if (placingCoords) return;
      mounted?.callbacks?.onSelect?.(loc.id);
    });
    nodeGroup.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        if (!placingCoords) mounted?.callbacks?.onSelect?.(loc.id);
      }
    });
    nodeEls.set(loc.id, nodeGroup);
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

  mounted = {
    container,
    stage,
    svg,
    bgGroup,
    topologySig,
    nodeEls,
    bottomInset,
    topInset,
    placingCoords,
    callbacks: { onSelect, onClear, onPickCoords }
  };

  if (shouldAnimateFocus) {
    camera.x = prevX;
    camera.y = prevY;
    applyStageTransform(stage, camera.x, camera.y);
    animateCameraTo(stage, clampedTarget.x, clampedTarget.y, 320);
  }

  // Smooth single-finger pointer drag / pan with rAF inertial coasting & soft rubber-band bounds
  let pointerId = null;
  let startClientX = 0;
  let startClientY = 0;
  let startCamX = 0;
  let startCamY = 0;
  let lastClientX = 0;
  let lastClientY = 0;
  let lastMoveTime = 0;
  let velX = 0;
  let velY = 0;

  const getViewport = () => ({
    vw: container.clientWidth || vw,
    vh: container.clientHeight || vh,
    bottomInset: mounted?.bottomInset ?? bottomInset,
    topInset: mounted?.topInset ?? topInset
  });

  const onPointerDown = (ev) => {
    if (ev.button && ev.button !== 0) return;
    stopCameraMotion();
    pointerId = ev.pointerId;
    dragged = false;
    startClientX = ev.clientX;
    startClientY = ev.clientY;
    lastClientX = ev.clientX;
    lastClientY = ev.clientY;
    lastMoveTime = performance.now();
    startCamX = camera.x;
    startCamY = camera.y;
    velX = 0;
    velY = 0;
  };

  const onPointerMove = (ev) => {
    if (pointerId === null || ev.pointerId !== pointerId) return;
    const dx = ev.clientX - startClientX;
    const dy = ev.clientY - startClientY;
    if (!dragged && Math.hypot(dx, dy) > 7) {
      dragged = true;
      for (const n of nodeEls.values()) n.classList.remove("is-pressed");
      container.setPointerCapture?.(pointerId);
    }
    if (!dragged) return;

    const now = performance.now();
    const dt = Math.max(1, now - lastMoveTime);
    const instVx = (ev.clientX - lastClientX) / dt;
    const instVy = (ev.clientY - lastClientY) / dt;
    velX = velX * 0.45 + instVx * 0.55;
    velY = velY * 0.45 + instVy * 0.55;
    lastClientX = ev.clientX;
    lastClientY = ev.clientY;
    lastMoveTime = now;

    const vp = getViewport();
    const next = rubberBandCamera(startCamX + dx, startCamY + dy, vp.vw, vp.vh, vp.bottomInset, vp.topInset);
    camera.x = next.x;
    camera.y = next.y;
    applyStageTransform(stage, camera.x, camera.y);
  };

  const onPointerUp = (ev) => {
    if (pointerId === null || ev.pointerId !== pointerId) return;
    const wasDragged = dragged;
    if (wasDragged) {
      container.releasePointerCapture?.(pointerId);
      setTimeout(() => { dragged = false; }, 40);
    }
    pointerId = null;

    if (!wasDragged) return;
    const vp = getViewport();
    const clamped = clampCamera(camera.x, camera.y, vp.vw, vp.vh, vp.bottomInset, vp.topInset);
    const outOfBounds = Math.hypot(clamped.x - camera.x, clamped.y - camera.y) > 0.6;
    const staleDrag = performance.now() - lastMoveTime > 90;
    const speed = staleDrag ? 0 : Math.hypot(velX, velY);

    if (outOfBounds) {
      haptic("light");
      animateCameraTo(stage, clamped.x, clamped.y, 260);
    } else if (speed > 0.08) {
      startCameraInertia(stage, velX, velY, getViewport);
    }
  };

  container.onpointerdown = onPointerDown;
  container.onpointermove = onPointerMove;
  container.onpointerup = onPointerUp;
  container.onpointercancel = onPointerUp;

  svg.addEventListener("click", (ev) => {
    if (dragged) return;
    if (placingCoords && typeof mounted?.callbacks?.onPickCoords === "function") {
      const rect = container.getBoundingClientRect();
      const sx = ev.clientX - rect.left;
      const sy = ev.clientY - rect.top;
      const wx = clamp(Math.round((sx - camera.x) / MAP_SCALE + WORLD_MIN_X), WORLD_MIN_X + 85, WORLD_MAX_X - 85);
      const wy = clamp(Math.round((sy - camera.y) / MAP_SCALE + WORLD_MIN_Y), WORLD_MIN_Y + 95, WORLD_MAX_Y - 95);
      mounted.callbacks.onPickCoords({ x: wx, y: wy });
      return;
    }
    if (ev.target === bgGroup || bgGroup.contains(ev.target)) {
      mounted?.callbacks?.onClear?.();
    }
  });
}
