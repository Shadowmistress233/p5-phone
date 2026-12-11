/**
 * Persona 5 Royal inspired Pannable Full-Bleed Stylized Campus & City Map (SVG + GPT Art Backdrop).
 * World space: 900 x 1100 (North = Up, South = Down, West = Left / Yuelu Mt., East = Right / Xiang River)
 * Real Central South University (CSU) relative layout:
 * - Lushan South Rd (North):      (430, 195)
 * - Dorm / Shenghua (NW):         (255, 445)
 * - Academic A/B (South-Center):  (470, 695)
 * - Canteen 1 (West of A/B):      (300, 765)
 * - Stadium / Gym (East / River): (715, 610)
 */

const SVG_NS = "http://www.w3.org/2000/svg";
const WORLD_W = 900;
const WORLD_H = 1100;

// 3 subtle unexplored anchors in real-world surrounding zones
const UNEXPLORED_ANCHORS = [
  { x: 165, y: 265 }, // Yuelu Mt. / Old Campus west
  { x: 635, y: 390 }, // North-east riverside
  { x: 545, y: 885 }  // South new campus extension
];

// Persistent camera state across re-renders
const camera = {
  x: 0,
  y: 0,
  initialized: false,
  lastSelectedId: null,
  viewportW: 390,
  viewportH: 760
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
  const minX = Math.min(0, vw - WORLD_W);
  const minY = Math.min(0, vh - WORLD_H);
  return {
    x: clamp(x, minX, 0),
    y: clamp(y, minY, 0)
  };
}

/**
 * Bespoke P5 paper-cut architectural landmark SVG emblem for each unlocked location.
 */
function buildLandmarkEmblem(loc, x, y, isSelected) {
  const accent = isSelected ? "#FFE600" : "#E60012";
  const g = el("g", { transform: `translate(${x}, ${y})` });
  const kind = loc.landmark || "street";

  if (kind === "academic") {
    g.appendChild(el("polygon", {
      points: "-28,4 -28,-16 -14,-16 -10,-32 0,-42 10,-32 14,-16 28,-16 28,4",
      fill: "#FFFFFF",
      stroke: "#FFFFFF",
      "stroke-width": "7",
      "stroke-linejoin": "miter"
    }));
    g.appendChild(el("polygon", {
      points: "-26,2 -26,-14 -12,-14 -8,-30 0,-39 8,-30 12,-14 26,-14 26,2",
      fill: "#0B0B0F"
    }));
    g.appendChild(el("polygon", { points: "-6,-27 0,-34 6,-27 0,-20", fill: accent }));
    g.appendChild(el("rect", { x: -20, y: -9, width: 6, height: 6, fill: "#FFFFFF" }));
    g.appendChild(el("rect", { x: -11, y: -9, width: 6, height: 6, fill: "#FFFFFF" }));
    g.appendChild(el("rect", { x: 5, y: -9, width: 6, height: 6, fill: "#FFFFFF" }));
    g.appendChild(el("rect", { x: 14, y: -9, width: 6, height: 6, fill: "#FFFFFF" }));
    g.appendChild(el("rect", { x: -3, y: -11, width: 6, height: 13, fill: accent }));
  } else if (kind === "canteen") {
    g.appendChild(el("polygon", {
      points: "-24,-12 24,-12 18,4 -18,4",
      fill: "#FFFFFF",
      stroke: "#FFFFFF",
      "stroke-width": "7",
      "stroke-linejoin": "miter"
    }));
    g.appendChild(el("line", {
      x1: -2, y1: -14, x2: 24, y2: -32,
      stroke: "#FFFFFF", "stroke-width": "9", "stroke-linecap": "square"
    }));
    g.appendChild(el("line", {
      x1: 6, y1: -14, x2: 28, y2: -24,
      stroke: "#FFFFFF", "stroke-width": "8", "stroke-linecap": "square"
    }));
    g.appendChild(el("line", {
      x1: -2, y1: -14, x2: 23, y2: -31,
      stroke: "#0B0B0F", "stroke-width": "3.2", "stroke-linecap": "square"
    }));
    g.appendChild(el("line", {
      x1: 6, y1: -14, x2: 27, y2: -23,
      stroke: "#0B0B0F", "stroke-width": "3", "stroke-linecap": "square"
    }));
    g.appendChild(el("polygon", {
      points: "-22,-11 22,-11 16,2 -16,2",
      fill: "#0B0B0F"
    }));
    g.appendChild(el("polygon", {
      points: "-21,-10 21,-10 19,-5 -19,-5",
      fill: accent
    }));
    g.appendChild(el("polygon", { points: "-15,-18 -11,-29 -7,-29 -11,-18", fill: accent }));
    g.appendChild(el("polygon", { points: "-6,-19 -2,-32 2,-32 -2,-19", fill: "#FFFFFF" }));
  } else if (kind === "stadium") {
    // Athletic Stadium / Gym sweeping curved arch + track lanes paper-cut silhouette
    g.appendChild(el("polygon", {
      points: "-32,4 -28,-16 -14,-28 14,-28 28,-16 32,4",
      fill: "#FFFFFF",
      stroke: "#FFFFFF",
      "stroke-width": "7",
      "stroke-linejoin": "miter"
    }));
    g.appendChild(el("polygon", {
      points: "-30,2 -26,-14 -12,-25 12,-25 26,-14 30,2",
      fill: "#0B0B0F"
    }));
    // Crimson/yellow sweeping roof rib
    g.appendChild(el("polygon", {
      points: "-24,-14 -10,-23 10,-23 24,-14 18,-10 -18,-10",
      fill: accent
    }));
    // Crisp white running track lane bars
    g.appendChild(el("rect", { x: -20, y: -5, width: 40, height: 3, fill: "#FFFFFF" }));
    g.appendChild(el("rect", { x: -14, y: 0, width: 28, height: 2.5, fill: accent }));
  } else if (kind === "street") {
    g.appendChild(el("polygon", {
      points: "-28,4 -28,-22 -6,-26 -6,-18 8,-18 8,-34 26,-36 26,4",
      fill: "#FFFFFF",
      stroke: "#FFFFFF",
      "stroke-width": "7",
      "stroke-linejoin": "miter"
    }));
    g.appendChild(el("polygon", {
      points: "-26,2 -26,-20 -8,-23 -8,-16 10,-16 10,-32 24,-34 24,2",
      fill: "#0B0B0F"
    }));
    g.appendChild(el("polygon", { points: "-24,-13 10,-13 12,-7 -26,-7", fill: accent }));
    g.appendChild(el("rect", { x: -20, y: -4, width: 8, height: 6, fill: "#FFFFFF" }));
    g.appendChild(el("rect", { x: -8, y: -4, width: 10, height: 6, fill: "#FFFFFF" }));
    g.appendChild(el("rect", { x: 14, y: -28, width: 6, height: 18, fill: accent }));
    g.appendChild(el("rect", { x: 15.5, y: -24, width: 3, height: 3, fill: "#0B0B0F" }));
    g.appendChild(el("rect", { x: 15.5, y: -18, width: 3, height: 3, fill: "#0B0B0F" }));
  } else {
    g.appendChild(el("polygon", {
      points: "-26,4 -26,-12 -30,-12 0,-34 30,-12 26,-12 26,4",
      fill: "#FFFFFF",
      stroke: "#FFFFFF",
      "stroke-width": "7",
      "stroke-linejoin": "miter"
    }));
    g.appendChild(el("polygon", {
      points: "-24,2 -24,-11 -27,-11 0,-31 27,-11 24,-11 24,2",
      fill: "#0B0B0F"
    }));
    g.appendChild(el("polygon", { points: "-20,-13 0,-27 20,-13 14,-13 0,-22 -14,-13", fill: accent }));
    g.appendChild(el("rect", { x: -16, y: -8, width: 8, height: 6, fill: "#FFFFFF" }));
    g.appendChild(el("rect", { x: -4, y: -8, width: 8, height: 6, fill: "#FFFFFF" }));
    g.appendChild(el("rect", { x: 9, y: -8, width: 7, height: 10, fill: accent }));
  }

  return g;
}

export function resetMapCamera(container, locations) {
  const vw = container.clientWidth || camera.viewportW || 390;
  const vh = container.clientHeight || camera.viewportH || 760;
  // Center around the CSU core cluster (Dorm + A/B + Canteen + Stadium)
  const targetX = vw / 2 - 445;
  const targetY = vh / 2 - 615;
  const clamped = clampCamera(targetX, targetY, vw, vh);
  camera.x = clamped.x;
  camera.y = clamped.y;
  camera.initialized = true;
  const stage = container.querySelector(".p5-map-stage");
  if (stage) {
    stage.classList.add("is-animating");
    stage.style.transform = `translate3d(${camera.x}px, ${camera.y}px, 0)`;
    setTimeout(() => stage.classList.remove("is-animating"), 320);
  }
}

export function renderMapSvg(container, { locations, selectedId, onSelect, onClear }) {
  container.innerHTML = "";

  const vw = container.clientWidth || 390;
  const vh = container.clientHeight || 760;
  camera.viewportW = vw;
  camera.viewportH = vh;

  // Initial framing centered on CSU campus heart
  if (!camera.initialized) {
    const initPos = clampCamera(vw / 2 - 445, vh / 2 - 615, vw, vh);
    camera.x = initPos.x;
    camera.y = initPos.y;
    camera.initialized = true;
  }

  // Smoothly focus newly selected station above the bottom sheet
  let shouldAnimateFocus = false;
  if (selectedId && selectedId !== camera.lastSelectedId) {
    const loc = locations.find((l) => l.id === selectedId);
    if (loc) {
      const target = clampCamera(vw / 2 - loc.coords.x, vh * 0.36 - loc.coords.y, vw, vh);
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
  stage.style.transform = `translate3d(${camera.x}px, ${camera.y}px, 0)`;

  const svg = el("svg", {
    class: `p5-map-svg${selectedId ? " has-selection" : ""}`,
    viewBox: `0 0 ${WORLD_W} ${WORLD_H}`,
    width: WORLD_W,
    height: WORLD_H,
    role: "img",
    "aria-label": "中南大学与周边 P5 风格可拖动探索地图"
  });

  // 1. Pitch-black base + GPT-generated dark crimson P5 urban skyline/map art backdrop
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

  // 2. Subtle geographic orientation cues (Yuelu Mt. West / Xiang River East / Qingshui Rd divider)
  const geoCues = el("g", { "pointer-events": "none" }, [
    // Subtle Qingshui Rd east-west campus divider between Dorm (NW) & New Campus (South)
    el("polyline", {
      points: "30,560 320,552 620,534 860,510",
      fill: "none",
      stroke: "#FFFFFF",
      "stroke-width": "1.6",
      "stroke-dasharray": "6 10",
      opacity: "0.22"
    }),
    // Xiang River subtle eastern waterfront silhouette line
    el("polyline", {
      points: "842,40 832,340 848,660 826,1060",
      fill: "none",
      stroke: "#6B1522",
      "stroke-width": "3",
      opacity: "0.7"
    }),
    el("text", {
      x: 866,
      y: 520,
      fill: "#8A2B39",
      "font-size": "15",
      "font-weight": "900",
      "letter-spacing": "0.3em",
      "writing-mode": "tb",
      opacity: "0.8"
    }, ["湘江"]),
    el("text", {
      x: 68,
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

  // Helper: look up unlocked location coordinates by id
  const byId = Object.fromEntries(locations.map((l) => [l.id, l.coords]));
  const pt = (id, fx, fy) => (byId[id] ? `${byId[id].x},${byId[id].y}` : `${fx},${fy}`);

  // 3. Real-world aligned Persona 5 Railway Spine & Active Campus Express Lines
  const mainSpine = `475,-20 ${pt("lushannanlu", 450, 175)} 340,310 ${pt("dorm", 225, 430)} 345,575 ${pt("academic-ab", 465, 715)} 545,895 610,1130`;
  const activeSpine = `${pt("lushannanlu", 450, 175)} 340,310 ${pt("dorm", 225, 430)} 345,575 ${pt("academic-ab", 465, 715)}`;
  const canteenSpur = `${pt("academic-ab", 465, 715)} ${pt("canteen-1", 275, 775)}`;
  const stadiumSpur = `${pt("academic-ab", 465, 715)} 595,605 ${pt("stadium", 685, 485)}`;
  const dormToCanteenShortcut = `${pt("dorm", 225, 430)} 245,610 ${pt("canteen-1", 275, 775)}`;

  const transitNetwork = el("g", {
    fill: "none",
    "stroke-linejoin": "miter",
    "stroke-linecap": "butt",
    "pointer-events": "none"
  }, [
    // Subtle direct student walk path Dorm -> Canteen 1
    el("polyline", {
      points: dormToCanteenShortcut,
      stroke: "#FFFFFF",
      "stroke-width": "2.2",
      "stroke-dasharray": "5 7",
      opacity: "0.38"
    }),
    // P5 Railway sleeper ticks along main corridor
    el("polyline", {
      points: mainSpine,
      stroke: "#FFFFFF",
      "stroke-width": "10",
      "stroke-dasharray": "2 9",
      opacity: "0.45"
    }),
    // Solid white P5 railway spine
    el("polyline", {
      points: mainSpine,
      stroke: "#FFFFFF",
      "stroke-width": "3.6",
      opacity: "0.95"
    }),
    // Active crimson express routes connecting all unlocked campus & city stations
    el("polyline", { points: activeSpine, stroke: "#E60012", "stroke-width": "5.6" }),
    el("polyline", { points: canteenSpur, stroke: "#E60012", "stroke-width": "4.8" }),
    el("polyline", { points: stadiumSpur, stroke: "#E60012", "stroke-width": "4.8" }),
    // Crisp white inner dash pulse along express line
    el("polyline", {
      points: activeSpine,
      stroke: "#FFFFFF",
      "stroke-width": "1.3",
      "stroke-dasharray": "9 7",
      opacity: "0.88"
    }),
    el("polyline", {
      points: stadiumSpur,
      stroke: "#FFFFFF",
      "stroke-width": "1.2",
      "stroke-dasharray": "7 6",
      opacity: "0.78"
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

    const charUnits = [...loc.name].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 127 ? 1 : 0.56), 0);
    const stripW = Math.max(88, Math.round(charUnits * 19 + 30));
    const stripH = 36;

    const placeLeft = loc.labelSide ? loc.labelSide === "left" : x > 560;
    const labelX = placeLeft ? x - stripW - 18 : x + 16;
    const labelY = y - 16;

    // Bespoke architectural paper-cut landmark standing right above the label
    nodeGroup.appendChild(buildLandmarkEmblem(loc, labelX + stripW / 2, labelY - 8, isSelected));

    // Bold P5 transfer station diamond marker on the railway line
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
        r: 2.6,
        fill: isSelected ? "#FFE600" : "#E60012"
      })
    );

    // Angled paper-cut label backing strip
    const slant = 8;
    const stripPoints = `${labelX + slant},${labelY} ${labelX + stripW},${labelY - 2} ${labelX + stripW - slant},${labelY + stripH} ${labelX},${labelY + stripH + 2}`;
    nodeGroup.appendChild(el("polygon", { class: "map-node-label-bg", points: stripPoints }));

    // Outer-edge solid red directional triangle pointer when selected
    const triY = labelY + stripH / 2;
    const triPoints = placeLeft
      ? `${labelX - 16},${triY - 8} ${labelX - 3},${triY} ${labelX - 16},${triY + 8}`
      : `${labelX + stripW + 16},${triY - 8} ${labelX + stripW + 3},${triY} ${labelX + stripW + 16},${triY + 8}`;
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
        points: `${ptAnchor.x},${ptAnchor.y - 6} ${ptAnchor.x + 6},${ptAnchor.y} ${ptAnchor.x},${ptAnchor.y + 6} ${ptAnchor.x - 6},${ptAnchor.y}`,
        fill: "#2A181D",
        stroke: "#5E1E2C",
        "stroke-width": "1.2"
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

  // Smooth single-finger pointer drag / pan (with tap-vs-drag detection)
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
    stage.style.transform = `translate3d(${camera.x}px, ${camera.y}px, 0)`;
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

  // Tap blank background (without dragging) to dismiss bottom sheet
  bgGroup.addEventListener("click", () => {
    if (dragged) return;
    onClear();
  });
}
