/**
 * Persona 5 Royal inspired Pannable Full-Bleed Stylized Campus & City Map.
 * - GPT Image 2.6 dark-crimson urban backdrop (./assets/map-bg.jpg)
 * - 60+ GPT Image 2.6 hand-cut transparent woodblock landmark stickers (./assets/landmarks/*.png)
 * - Bold black-outlined 0°/45°/90° Tokyo metro transit lines + dynamic branch extension animation
 * - Interactive tap-to-place unlock pin & P5 slam-in unlock animation
 */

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

  const bottomInset = placingCoords ? 380 : (selectedId ? 240 : 0);
  const topInset = placingCoords ? 64 : 0;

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
      camera.x = target.x;
      camera.y = target.y;
      shouldAnimateFocus = true;
    }
  }
  camera.lastSelectedId = focusTargetId || null;

  const clamped = clampCamera(camera.x, camera.y, vw, vh, bottomInset, topInset);
  camera.x = clamped.x;
  camera.y = clamped.y;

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

  // 1. Authentic Persona 5 Crimson Ground + Geometric Darker-Crimson District Blocks
  const bgGroup = el("g", { class: "map-bg-layer" });
  bgGroup.appendChild(el("rect", {
    x: WORLD_MIN_X,
    y: WORLD_MIN_Y,
    width: WORLD_W,
    height: WORLD_H,
    fill: "#B90816"
  }));

  // Layered angular Tokyo-style district polygons (deep crimson / scarlet flat planes)
  const districtPolys = [
    { points: `${WORLD_MIN_X},${WORLD_MIN_Y} 520,${WORLD_MIN_Y} 360,310 ${WORLD_MIN_X},420`, fill: "#9B0511" },
    { points: `520,${WORLD_MIN_Y} ${WORLD_MAX_X},${WORLD_MIN_Y} ${WORLD_MAX_X},380 650,240`, fill: "#C90B1B" },
    { points: `${WORLD_MIN_X},420 360,310 560,620 210,890 ${WORLD_MIN_X},820`, fill: "#A70613" },
    { points: `560,620 960,460 ${WORLD_MAX_X},620 ${WORLD_MAX_X},1140 610,1040`, fill: "#8E040F" },
    { points: `210,890 610,1040 490,${WORLD_MAX_Y} ${WORLD_MIN_X},${WORLD_MAX_Y}`, fill: "#83040E" },
    { points: `610,1040 ${WORLD_MAX_X},1140 ${WORLD_MAX_X},${WORLD_MAX_Y} 490,${WORLD_MAX_Y}`, fill: "#A40613" },
    // Subtle angled urban block accents
    { points: `340,120 690,80 760,360 410,410`, fill: "#C40A19", opacity: "0.55" },
    { points: `190,540 540,490 620,820 260,860`, fill: "#930510", opacity: "0.48" }
  ];
  for (const d of districtPolys) {
    bgGroup.appendChild(el("polygon", {
      points: d.points,
      fill: d.fill,
      ...(d.opacity ? { opacity: d.opacity } : {})
    }));
  }

  // Subtle dark geometric street grid lines printed on the crimson paper
  const gridLines = [
    `${WORLD_MIN_X},190 ${WORLD_MAX_X},110`,
    `${WORLD_MIN_X},545 ${WORLD_MAX_X},545`,
    `${WORLD_MIN_X},910 ${WORLD_MAX_X},840`,
    `150,${WORLD_MIN_Y} 90,${WORLD_MAX_Y}`,
    `720,${WORLD_MIN_Y} 790,${WORLD_MAX_Y}`
  ];
  for (const pts of gridLines) {
    bgGroup.appendChild(el("polyline", {
      points: pts,
      fill: "none",
      stroke: "#5E0209",
      "stroke-width": "2",
      opacity: "0.42"
    }));
  }
  svg.appendChild(bgGroup);

  // 2. Geographic orientation cues across expanded 1400×1880 map
  const geoCues = el("g", { "pointer-events": "none" }, [
    el("polyline", {
      points: `960,${WORLD_MIN_Y} 942,180 966,680 936,${WORLD_MAX_Y}`,
      fill: "none",
      stroke: "#0B0B0F",
      "stroke-width": "14",
      opacity: "0.22"
    }),
    el("polyline", {
      points: `960,${WORLD_MIN_Y} 942,180 966,680 936,${WORLD_MAX_Y}`,
      fill: "none",
      stroke: "#00B8A0",
      "stroke-width": "4",
      opacity: "0.42"
    }),
    el("text", {
      x: 992,
      y: 520,
      fill: "#0B0B0F",
      "font-size": "16",
      "font-weight": "700",
      "letter-spacing": "0.3em",
      "writing-mode": "tb",
      opacity: "0.52"
    }, ["湘江"]),
    el("text", {
      x: -115,
      y: 340,
      fill: "#0B0B0F",
      "font-size": "15",
      "font-weight": "700",
      "letter-spacing": "0.25em",
      "writing-mode": "tb",
      opacity: "0.48"
    }, ["岳麓山方向"])
  ]);
  svg.appendChild(geoCues);

  const unlockedLocations = locations.filter((loc) => loc.unlocked);
  const byId = Object.fromEntries(unlockedLocations.map((l) => [l.id, l]));

  // 3. Base white railway spine + P5 Teal (#00C2A8) & Marigold Yellow (#FFD000) core lines
  const mainSpine = `435,${WORLD_MIN_Y - 20} 435,205 435,260 265,430 265,450 455,640 455,${WORLD_MAX_Y + 20}`;
  const coreBranches = [];
  if (byId["lushannanlu"] && byId["dorm"]) {
    coreBranches.push({
      points: `${byId["lushannanlu"].coords.x},${byId["lushannanlu"].coords.y} 435,260 ${byId["dorm"].coords.x},${byId["dorm"].coords.y}`,
      width: 13,
      color: "#FFD000"
    });
  }
  if (byId["dorm"] && byId["academic-ab"]) {
    coreBranches.push({
      points: `${byId["dorm"].coords.x},${byId["dorm"].coords.y} 265,450 ${byId["academic-ab"].coords.x},${byId["academic-ab"].coords.y}`,
      width: 13,
      color: "#00C2A8"
    });
  }
  if (byId["academic-ab"] && byId["canteen-1"]) {
    coreBranches.push({
      points: `${byId["academic-ab"].coords.x},${byId["academic-ab"].coords.y} 340,755 ${byId["canteen-1"].coords.x},${byId["canteen-1"].coords.y}`,
      width: 11,
      color: "#00C2A8"
    });
  }
  if (byId["academic-ab"] && byId["stadium"]) {
    coreBranches.push({
      points: `${byId["academic-ab"].coords.x},${byId["academic-ab"].coords.y} ${byId["stadium"].coords.x},${byId["stadium"].coords.y}`,
      width: 11,
      color: "#FFD000"
    });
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
      color: loc.regionId === "around" ? "#FFD000" : "#00C2A8",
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
    transitNetwork.appendChild(el("polyline", { points: b.points, stroke: "#0B0B0F", "stroke-width": String(b.width + 10) }));
  }

  // Step B: Railway sleeper ticks + crisp white spine
  transitNetwork.appendChild(el("polyline", {
    points: mainSpine,
    stroke: "#FFFFFF",
    "stroke-width": "14",
    "stroke-dasharray": "3 13",
    opacity: "0.7"
  }));
  transitNetwork.appendChild(el("polyline", {
    points: mainSpine,
    stroke: "#FFFFFF",
    "stroke-width": "6",
    opacity: "0.96"
  }));

  // Step C: Authentic P5 Teal & Marigold Yellow express lines
  for (const b of coreBranches) {
    transitNetwork.appendChild(el("polyline", {
      points: b.points,
      stroke: b.color || "#00C2A8",
      "stroke-width": String(b.width)
    }));
  }

  // Step D: User-unlocked custom 0°/45°/90° metro spurs (Teal for campus, Yellow for around)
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
      "stroke-width": "21",
      ...animAttrs
    }));
    transitNetwork.appendChild(el("polyline", {
      points: spur.points,
      stroke: spur.color || "#00C2A8",
      "stroke-width": "11",
      ...animAttrs
    }));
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

    // P5 transfer station crisp white circular dot on colored transit line
    nodeGroup.appendChild(el("circle", {
      cx: x,
      cy: y,
      r: isSelected || isNewUnlock ? 11.5 : 9.5,
      fill: "#0B0B0F"
    }));
    nodeGroup.appendChild(el("circle", {
      cx: x,
      cy: y,
      r: isSelected || isNewUnlock ? 7.5 : 5.5,
      fill: isSelected || isNewUnlock ? "#FFE600" : "#FFFFFF"
    }));

    // Selected station gets authentic P5 Yongen-Jaya dual teal + crimson geometric burst behind nameplate!
    const slant = 8;
    const stripPoints = `${labelX + slant},${labelY} ${labelX + stripW},${labelY - 2} ${labelX + stripW - slant},${labelY + stripH} ${labelX},${labelY + stripH + 2}`;
    if (isSelected) {
      nodeGroup.appendChild(el("polygon", {
        points: `${labelX - 10},${labelY - 4} ${labelX + stripW + 12},${labelY - 9} ${labelX + stripW - 4},${labelY + stripH + 6} ${labelX - 6},${labelY + stripH + 8}`,
        fill: "#00D4B8",
        stroke: "#0B0B0F",
        "stroke-width": "4"
      }));
    }
    nodeGroup.appendChild(el("polygon", {
      points: stripPoints,
      fill: "#0B0B0F",
      stroke: "#0B0B0F",
      "stroke-width": "6",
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
  };

  const onPointerMove = (ev) => {
    if (pointerId === null || ev.pointerId !== pointerId) return;
    const dx = ev.clientX - startClientX;
    const dy = ev.clientY - startClientY;
    if (!dragged && Math.hypot(dx, dy) > 7) {
      dragged = true;
      container.setPointerCapture?.(pointerId);
    }
    if (!dragged) return;
    const next = clampCamera(startCamX + dx, startCamY + dy, container.clientWidth || vw, container.clientHeight || vh, bottomInset, topInset);
    camera.x = next.x;
    camera.y = next.y;
    applyStageTransform(stage, camera.x, camera.y);
  };

  const onPointerUp = (ev) => {
    if (pointerId === null || ev.pointerId !== pointerId) return;
    if (dragged) {
      container.releasePointerCapture?.(pointerId);
      setTimeout(() => { dragged = false; }, 40);
    }
    pointerId = null;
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
      const wx = clamp(Math.round((sx - camera.x) / MAP_SCALE + WORLD_MIN_X), WORLD_MIN_X + 85, WORLD_MAX_X - 85);
      const wy = clamp(Math.round((sy - camera.y) / MAP_SCALE + WORLD_MIN_Y), WORLD_MIN_Y + 95, WORLD_MAX_Y - 95);
      onPickCoords({ x: wx, y: wy });
      return;
    }
    if (ev.target === bgGroup || bgGroup.contains(ev.target)) {
      onClear();
    }
  });
}
