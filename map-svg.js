/**
 * Persona 5 Royal inspired Pannable Full-Bleed Stylized Campus & City Map.
 * - GPT Image 2.6 dark-crimson urban backdrop (./assets/map-bg.jpg)
 * - GPT Image 2.6 hand-cut transparent woodblock landmark stickers (./assets/landmarks/*.png)
 * - Bold black-outlined 0°/45°/90° Tokyo metro transit lines (per Claude Sonnet design critique)
 * - Real-world relative CSU geography (North = Up, East = Xiang River, West = Yuelu Mt.)
 */

const SVG_NS = "http://www.w3.org/2000/svg";
const WORLD_W = 860;
const WORLD_H = 1060;
const MAP_SCALE = 0.86; // Fits all 4 core campus stations cleanly in initial iPhone 17 viewport

// Explicit visual box per GPT Image landmark sticker (preserving natural aspect ratio)
const LANDMARK_SIZES = {
  dorm: { w: 102, h: 96 },
  academic: { w: 132, h: 69 },
  canteen: { w: 94, h: 98 },
  stadium: { w: 134, h: 76 },
  street: { w: 132, h: 80 }
};

// 3 subtle unexplored anchors in surrounding zones
const UNEXPLORED_ANCHORS = [
  { x: 185, y: 265 }, // West / Old Campus
  { x: 645, y: 315 }, // North-East riverside
  { x: 455, y: 895 }  // South new campus extension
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
  // Center the 4 core campus stations cleanly inside the viewport (leaving room for top HUD)
  const focusWorldX = 432;
  const focusWorldY = 595;
  return clampCamera(vw / 2 - focusWorldX * MAP_SCALE, vh * 0.54 - focusWorldY * MAP_SCALE, vw, vh);
}

function applyStageTransform(stage, x, y) {
  stage.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${MAP_SCALE})`;
}

/**
 * Renders the GPT Image 2.6 hand-cut transparent landmark sticker perched above the station plate.
 */
function buildLandmarkSticker(loc, centerX, bottomY, isSelected) {
  const kind = loc.landmark || "street";
  const dim = LANDMARK_SIZES[kind] || { w: 112, h: 86 };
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

export function renderMapSvg(container, { locations, selectedId, onSelect, onClear }) {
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
  if (selectedId && selectedId !== camera.lastSelectedId) {
    const loc = locations.find((l) => l.id === selectedId);
    if (loc) {
      // Center selected landmark + nameplate cleanly in the upper 38% above the bottom sheet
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
  camera.lastSelectedId = selectedId || null;

  const clamped = clampCamera(camera.x, camera.y, vw, vh);
  camera.x = clamped.x;
  camera.y = clamped.y;

  const stage = document.createElement("div");
  stage.className = "p5-map-stage";
  stage.style.width = `${WORLD_W}px`;
  stage.style.height = `${WORLD_H}px`;
  applyStageTransform(stage, camera.x, camera.y);

  const svg = el("svg", {
    class: `p5-map-svg${selectedId ? " has-selection" : ""}`,
    viewBox: `0 0 ${WORLD_W} ${WORLD_H}`,
    width: WORLD_W,
    height: WORLD_H,
    role: "img",
    "aria-label": "中南大学与周边 P5 风格可拖动探索地图"
  });

  // 1. Pitch-black base + dimmed GPT dark-crimson architectural urban texture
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

  // 2. Subtle geographic orientation cues (Qingshui Rd divider, Xiang River east, Yuelu Mt. west)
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

  const byId = Object.fromEntries(locations.map((l) => [l.id, l.coords]));
  const pt = (id, fx, fy) => (byId[id] ? `${byId[id].x},${byId[id].y}` : `${fx},${fy}`);

  // 3. Pure 0° / 45° / 90° Tokyo Metro Geometry with Bold Black-Cut Outlines (Claude review!)
  // Main corridor: North (435,-20) -> Lushan South Rd (435,170) -> 90° down (435,260) -> 45° SW Dorm (265,430)
  //                -> 45° SE Academic A/B (455,640) -> 90° down (455,1080)
  const mainSpine = `435,-20 ${pt("lushannanlu", 435, 205)} 435,260 ${pt("dorm", 265, 430)} 265,450 ${pt("academic-ab", 455, 640)} 455,1080`;
  const activeSpine = `${pt("lushannanlu", 435, 205)} 435,260 ${pt("dorm", 265, 430)} 265,450 ${pt("academic-ab", 455, 640)}`;
  // Campus branch spurs (pure 45° / 0° / 90° metro bends)
  const canteenSpur = `${pt("academic-ab", 455, 640)} 340,755 ${pt("canteen-1", 310, 755)}`;
  const stadiumSpur = `${pt("academic-ab", 455, 640)} 605,490`;

  const transitNetwork = el("g", {
    fill: "none",
    "stroke-linejoin": "miter",
    "stroke-miterlimit": "4",
    "stroke-linecap": "butt",
    "pointer-events": "none"
  }, [
    // Step A: Heavy black cutout halo beneath EVERY line so lines pop cleanly off dark-crimson map
    el("polyline", { points: mainSpine, stroke: "#0B0B0F", "stroke-width": "18" }),
    el("polyline", { points: activeSpine, stroke: "#0B0B0F", "stroke-width": "22" }),
    el("polyline", { points: canteenSpur, stroke: "#0B0B0F", "stroke-width": "18" }),
    el("polyline", { points: stadiumSpur, stroke: "#0B0B0F", "stroke-width": "18" }),

    // Step B: Bold P5 railway sleeper ticks + solid white spine
    el("polyline", {
      points: mainSpine,
      stroke: "#FFFFFF",
      "stroke-width": "16",
      "stroke-dasharray": "3 13",
      opacity: "0.58"
    }),
    el("polyline", {
      points: mainSpine,
      stroke: "#FFFFFF",
      "stroke-width": "7",
      opacity: "0.96"
    }),

    // Step C: Bold Persona 5 crimson express main line (12px) & branch spurs (10px)
    el("polyline", { points: activeSpine, stroke: "#E60012", "stroke-width": "12" }),
    el("polyline", { points: canteenSpur, stroke: "#E60012", "stroke-width": "10" }),
    el("polyline", { points: stadiumSpur, stroke: "#E60012", "stroke-width": "10" }),

    // Step D: Crisp inner white kinetic dash pulse
    el("polyline", {
      points: activeSpine,
      stroke: "#FFFFFF",
      "stroke-width": "2.4",
      "stroke-dasharray": "14 10",
      opacity: "0.9"
    }),
    el("polyline", {
      points: stadiumSpur,
      stroke: "#FFFFFF",
      "stroke-width": "2.2",
      "stroke-dasharray": "12 10",
      opacity: "0.82"
    }),
    el("polyline", {
      points: canteenSpur,
      stroke: "#FFFFFF",
      "stroke-width": "2.2",
      "stroke-dasharray": "12 10",
      opacity: "0.82"
    })
  ]);

  let dragged = false;

  const buildLocationNode = (loc) => {
    const { x, y } = loc.coords;
    const isSelected = loc.id === selectedId;
    const nodeGroup = el("g", {
      class: `map-node${isSelected ? " is-selected" : ""}`,
      "data-id": loc.id,
      tabindex: "0",
      role: "button",
      "aria-label": loc.name
    });

    // Slightly tightened P5 nameplate so the GPT Image landmark sticker is the unmistakable hero
    const charUnits = [...loc.name].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 127 ? 1 : 0.56), 0);
    const stripW = Math.max(76, Math.round(charUnits * 17.5 + 24));
    const stripH = 34;

    const placeLeft = loc.labelSide ? loc.labelSide === "left" : x > 500;
    const labelX = placeLeft ? x - stripW - 22 : x + 22;
    const labelY = y - 16;

    // Hero GPT Image 2.6 woodblock sticker perched directly atop the station plate
    nodeGroup.appendChild(buildLandmarkSticker(loc, labelX + stripW / 2, labelY + 5, isSelected));

    // Bold P5 transfer station diamond marker on the railway intersection
    nodeGroup.appendChild(
      el("polygon", {
        points: `${x},${y - 16} ${x + 16},${y} ${x},${y + 16} ${x - 16},${y}`,
        fill: "#0B0B0F"
      })
    );
    nodeGroup.appendChild(
      el("polygon", {
        points: `${x},${y - 12} ${x + 12},${y} ${x},${y + 12} ${x - 12},${y}`,
        fill: isSelected ? "#E60012" : "#FFFFFF"
      })
    );
    nodeGroup.appendChild(
      el("polygon", {
        points: `${x},${y - 6} ${x + 6},${y} ${x},${y + 6} ${x - 6},${y}`,
        fill: "#0B0B0F"
      })
    );
    nodeGroup.appendChild(
      el("circle", {
        cx: x,
        cy: y,
        r: 2.8,
        fill: isSelected ? "#FFE600" : "#E60012"
      })
    );

    // Angled paper-cut label backing strip with subtle black cut outline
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

    // Outer-edge solid red directional triangle pointer when selected
    const triY = labelY + stripH / 2;
    const triPoints = placeLeft
      ? `${labelX - 18},${triY - 9} ${labelX - 4},${triY} ${labelX - 18},${triY + 9}`
      : `${labelX + stripW + 18},${triY - 9} ${labelX + stripW + 4},${triY} ${labelX + stripW + 18},${triY + 9}`;
    nodeGroup.appendChild(el("polygon", { class: "map-node-pointer", points: triPoints }));

    nodeGroup.appendChild(
      el(
        "text",
        {
          class: "map-node-label-text",
          x: labelX + stripW / 2,
          y: labelY + stripH / 2 + 6,
          "text-anchor": "middle"
        },
        [loc.name]
      )
    );

    nodeGroup.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (dragged) return;
      onSelect(loc.id);
    });
    nodeGroup.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        onSelect(loc.id);
      }
    });
    return nodeGroup;
  };

  const unlockedLocations = locations.filter((loc) => loc.unlocked);

  // Render unselected nodes below transit lines when a location is focused
  if (selectedId) {
    for (const loc of unlockedLocations) {
      if (loc.id !== selectedId) svg.appendChild(buildLocationNode(loc));
    }
  }

  svg.appendChild(transitNetwork);

  // 4. Silent unexplored anchors (max 3)
  const lockedGroup = el("g", { class: "map-node-locked", "pointer-events": "none" });
  for (const ptAnchor of UNEXPLORED_ANCHORS) {
    const occupied = locations.some(
      (loc) => loc.unlocked && Math.hypot(loc.coords.x - ptAnchor.x, loc.coords.y - ptAnchor.y) < 36
    );
    if (occupied) continue;
    lockedGroup.appendChild(
      el("polygon", {
        points: `${ptAnchor.x},${ptAnchor.y - 7} ${ptAnchor.x + 7},${ptAnchor.y} ${ptAnchor.x},${ptAnchor.y + 7} ${ptAnchor.x - 7},${ptAnchor.y}`,
        fill: "#2A181D",
        stroke: "#6B2231",
        "stroke-width": "1.5"
      })
    );
  }
  svg.appendChild(lockedGroup);

  // 5. Render top-layer unlocked nodes
  for (const loc of unlockedLocations) {
    if (!selectedId || loc.id === selectedId) {
      svg.appendChild(buildLocationNode(loc));
    }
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

  bgGroup.addEventListener("click", () => {
    if (dragged) return;
    onClear();
  });
}
