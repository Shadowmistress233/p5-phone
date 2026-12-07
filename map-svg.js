/**
 * Persona 5 Royal inspired Full-Bleed Stylized Transit & Architectural Silhouette Map (SVG).
 * Coordinates live in a 390x760 portrait space.
 * Stations along the diagonal P5 railway spine:
 * - Dorm (114, 438) -> Academic AB (252, 286) -> Lushan South Rd (304, 152)
 */

const SVG_NS = "http://www.w3.org/2000/svg";

// 3 strategic unexplored anchors (clean suspense, zero dot noise)
const UNEXPLORED_ANCHORS = [
  { x: 148, y: 188 }, // campus north-west
  { x: 240, y: 524 }, // campus south
  { x: 332, y: 536 }  // city waterfront
];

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

/**
 * Bespoke P5 paper-cut architectural landmark SVG emblem for each unlocked location.
 */
function buildLandmarkEmblem(loc, x, y, isSelected) {
  const accent = isSelected ? "#FFE600" : "#E60012";
  const g = el("g", { transform: `translate(${x}, ${y})` });
  const kind = loc.landmark || (loc.id === "academic-ab" ? "academic" : loc.id === "dorm" ? "dorm" : "street");

  if (kind === "academic") {
    // Academic Hall / Clocktower paper-cut silhouette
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
    // Campus Canteen steaming ramen/rice bowl + chopsticks paper-cut silhouette
    g.appendChild(el("polygon", {
      points: "-24,-12 24,-12 18,4 -18,4",
      fill: "#FFFFFF",
      stroke: "#FFFFFF",
      "stroke-width": "7",
      "stroke-linejoin": "miter"
    }));
    // Chopsticks silhouette backing
    g.appendChild(el("line", {
      x1: -2, y1: -14, x2: 24, y2: -32,
      stroke: "#FFFFFF", "stroke-width": "9", "stroke-linecap": "square"
    }));
    g.appendChild(el("line", {
      x1: 6, y1: -14, x2: 28, y2: -24,
      stroke: "#FFFFFF", "stroke-width": "8", "stroke-linecap": "square"
    }));
    // Crisp black chopsticks
    g.appendChild(el("line", {
      x1: -2, y1: -14, x2: 23, y2: -31,
      stroke: "#0B0B0F", "stroke-width": "3.2", "stroke-linecap": "square"
    }));
    g.appendChild(el("line", {
      x1: 6, y1: -14, x2: 27, y2: -23,
      stroke: "#0B0B0F", "stroke-width": "3", "stroke-linecap": "square"
    }));
    // Bowl body & base
    g.appendChild(el("polygon", {
      points: "-22,-11 22,-11 16,2 -16,2",
      fill: "#0B0B0F"
    }));
    // Bold crimson/yellow bowl rim band
    g.appendChild(el("polygon", {
      points: "-21,-10 21,-10 19,-5 -19,-5",
      fill: accent
    }));
    // Sharp comic steam slashes on left
    g.appendChild(el("polygon", { points: "-15,-18 -11,-29 -7,-29 -11,-18", fill: accent }));
    g.appendChild(el("polygon", { points: "-6,-19 -2,-32 2,-32 -2,-19", fill: "#FFFFFF" }));
  } else if (kind === "street") {
    // Bustling Commercial Street / Shopfront + Vertical Signboard silhouette (Lushan South Rd)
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
    // Striped shopfront awning bar
    g.appendChild(el("polygon", { points: "-24,-13 10,-13 12,-7 -26,-7", fill: accent }));
    // Lit street shop windows
    g.appendChild(el("rect", { x: -20, y: -4, width: 8, height: 6, fill: "#FFFFFF" }));
    g.appendChild(el("rect", { x: -8, y: -4, width: 10, height: 6, fill: "#FFFFFF" }));
    // Vertical urban neon signboard blade on right building
    g.appendChild(el("rect", { x: 14, y: -28, width: 6, height: 18, fill: accent }));
    g.appendChild(el("rect", { x: 15.5, y: -24, width: 3, height: 3, fill: "#0B0B0F" }));
    g.appendChild(el("rect", { x: 15.5, y: -18, width: 3, height: 3, fill: "#0B0B0F" }));
  } else {
    // Dorm Hideout pitched-roof paper-cut silhouette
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

export function renderMapSvg(container, { locations, selectedId, onSelect, onClear }) {
  container.innerHTML = "";

  const svg = el("svg", {
    class: `p5-map-svg${selectedId ? " has-selection" : ""}`,
    viewBox: "0 0 390 760",
    preserveAspectRatio: "xMidYMid slice",
    role: "img",
    "aria-label": "校园与周边 P5 风格探索地图"
  });

  // 1. Pitch-black base plane (tap blank space to close bottom sheet)
  const bgRect = el("rect", { x: 0, y: 0, width: 390, height: 760, fill: "#0B0B0F" });
  bgRect.addEventListener("click", () => onClear());
  svg.appendChild(bgRect);

  // 2. Bold layered woodblock urban & campus district silhouettes
  const cityBackdrop = el("g", { "pointer-events": "none" }, [
    // Outer city upper-right skyline district (Lushan South Rd territory)
    el("polygon", { points: "188,-12 405,-12 405,232 238,176", fill: "#1A0509" }),
    el("polygon", { points: "242,126 242,58 266,52 266,132", fill: "#28080D" }),
    el("polygon", { points: "272,138 272,30 302,22 302,148", fill: "#20060A" }),
    el("polygon", { points: "308,154 308,46 346,38 346,166", fill: "#2D080E" }),
    el("polygon", { points: "352,172 352,16 392,8 392,186", fill: "#1E060A" }),
    // Tiny lit manga window slits on distant skyline
    el("rect", { x: 279, y: 42, width: 4, height: 3, fill: "#691923" }),
    el("rect", { x: 288, y: 40, width: 4, height: 3, fill: "#691923" }),
    el("rect", { x: 318, y: 58, width: 5, height: 3, fill: "#7A1D29" }),
    el("rect", { x: 328, y: 56, width: 5, height: 3, fill: "#7A1D29" }),
    el("rect", { x: 362, y: 34, width: 5, height: 3, fill: "#691923" }),
    el("rect", { x: 372, y: 32, width: 5, height: 3, fill: "#691923" }),

    // Central Campus fractured crimson-charcoal territory
    el("polygon", { points: "32,190 296,168 348,466 76,542 12,366", fill: "#22060A" }),
    el("polygon", { points: "152,228 292,216 320,378 164,398", fill: "#31090F" }),
    el("polygon", { points: "46,396 196,376 218,528 62,550", fill: "#2B080D" }),
    el("polyline", { points: "46,396 196,376 218,528", fill: "none", stroke: "#4B111A", "stroke-width": "1.2" }),
    el("polyline", { points: "152,228 292,216 320,378", fill: "none", stroke: "#58131D", "stroke-width": "1.2" }),

    // Lower-left urban edge block silhouette
    el("polygon", { points: "-10,564 128,546 154,770 -10,770", fill: "#160407" }),
    el("polygon", { points: "14,634 52,624 58,690 10,700", fill: "#24070B" }),
    el("polygon", { points: "68,618 112,606 120,672 74,682", fill: "#1D0509" }),

    // Sweeping River / Waterfront channel across lower-right
    el("polygon", { points: "212,770 304,608 348,546 405,454 405,770", fill: "#07070A" }),
    el("polyline", { points: "212,770 304,608 348,546 405,454", fill: "none", stroke: "#68131F", "stroke-width": "2.4" }),
    el("polyline", { points: "228,770 316,618 358,558 405,480", fill: "none", stroke: "#2D080E", "stroke-width": "1.5" })
  ]);
  svg.appendChild(cityBackdrop);

  // 3. Minimal secondary dark-red streets (2 clean directional feeders)
  const secondaryRoads = el("g", {
    fill: "none",
    stroke: "#48101A",
    "stroke-width": "1.6",
    "stroke-linejoin": "miter",
    "pointer-events": "none"
  }, [
    el("polyline", { points: "148,188 182,272 252,286" }),
    el("polyline", { points: "114,438 274,422 398,392" })
  ]);
  svg.appendChild(secondaryRoads);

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
    const stripW = Math.max(82, Math.round(charUnits * 19 + 30));
    const stripH = 35;

    const placeLeft = loc.labelSide ? loc.labelSide === "left" : x > 210;
    const labelX = placeLeft ? x - stripW - 18 : x + 16;
    const labelY = y - 16;

    // Bespoke architectural paper-cut landmark standing right above the label
    nodeGroup.appendChild(buildLandmarkEmblem(loc, labelX + stripW / 2, labelY - 6, isSelected));

    // Bold P5 transfer station marker on the railway line
    nodeGroup.appendChild(
      el("polygon", {
        points: `${x},${y - 11} ${x + 11},${y} ${x},${y + 11} ${x - 11},${y}`,
        fill: isSelected ? "#E60012" : "#FFFFFF"
      })
    );
    nodeGroup.appendChild(
      el("polygon", {
        points: `${x},${y - 5.5} ${x + 5.5},${y} ${x},${y + 5.5} ${x - 5.5},${y}`,
        fill: "#0B0B0F"
      })
    );
    nodeGroup.appendChild(
      el("circle", {
        cx: x,
        cy: y,
        r: 2.3,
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

  // 4. Iconic Persona 5 Railway Corridor connecting Dorm -> Academic AB -> Lushan South Rd -> Outer City
  const railwayPath = "-12,542 66,486 114,438 182,388 214,332 252,286 286,218 304,152 346,96 404,64";
  const activeUnlockedRail = "114,438 182,388 214,332 252,286 286,218 304,152";
  const transitNetwork = el("g", {
    fill: "none",
    "stroke-linejoin": "miter",
    "stroke-linecap": "butt",
    "pointer-events": "none"
  }, [
    // Single clean cross-campus bent white avenue
    el("polyline", {
      points: "42,220 116,262 182,272 252,286 274,422 240,524 188,554 156,770",
      stroke: "#FFFFFF",
      "stroke-width": "2.4",
      opacity: "0.48"
    }),
    // P5 Railway sleeper ticks
    el("polyline", {
      points: railwayPath,
      stroke: "#FFFFFF",
      "stroke-width": "9",
      "stroke-dasharray": "2 8",
      opacity: "0.46"
    }),
    // Main P5 Railway solid white spine
    el("polyline", {
      points: railwayPath,
      stroke: "#FFFFFF",
      "stroke-width": "3.4",
      opacity: "0.95"
    }),
    // Active crimson express line connecting unlocked stations + campus spur to Canteen 1
    el("polyline", {
      points: activeUnlockedRail,
      stroke: "#E60012",
      "stroke-width": "5"
    }),
    el("polyline", {
      points: "252,286 266,384",
      stroke: "#E60012",
      "stroke-width": "4.2"
    }),
    el("polyline", {
      points: activeUnlockedRail,
      stroke: "#FFFFFF",
      "stroke-width": "1.2",
      "stroke-dasharray": "8 6",
      opacity: "0.85"
    })
  ]);
  svg.appendChild(transitNetwork);

  // 5. Silent unexplored anchors (max 3)
  const lockedGroup = el("g", { class: "map-node-locked", "pointer-events": "none" });
  for (const pt of UNEXPLORED_ANCHORS) {
    const occupied = locations.some(
      (loc) => loc.unlocked && Math.hypot(loc.coords.x - pt.x, loc.coords.y - pt.y) < 28
    );
    if (occupied) continue;
    lockedGroup.appendChild(
      el("polygon", {
        points: `${pt.x},${pt.y - 5.5} ${pt.x + 5.5},${pt.y} ${pt.x},${pt.y + 5.5} ${pt.x - 5.5},${pt.y}`,
        fill: "#2A181D",
        stroke: "#4E1B26",
        "stroke-width": "1"
      })
    );
  }
  svg.appendChild(lockedGroup);

  // 6. Render top-layer unlocked nodes
  for (const loc of unlockedLocations) {
    if (!selectedId || loc.id === selectedId) {
      svg.appendChild(buildLocationNode(loc));
    }
  }

  container.appendChild(svg);
}
