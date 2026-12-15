const svgNS = "http://www.w3.org/2000/svg";

/** @param {import("./board.js").Item} item */
function mark(item) {
  if (item.points) {
    const stroke = document.createElementNS(svgNS, "polyline");
    stroke.setAttribute(
      "points",
      item.points.map((p) => p.x + "," + p.y).join(" "),
    );
    return stroke;
  }
  const path = document.createElementNS(svgNS, "path");
  const outline =
    item.shape === "diamond"
      ? "M5000 0 L10000 5000 5000 10000 0 5000 Z"
      : item.shape === "ellipse"
        ? "M0 5000 A5000 5000 0 1 1 10000 5000 A5000 5000 0 1 1 0 5000 Z"
        : "M0 0 H10000 V10000 H0 Z";
  path.setAttribute("d", outline);
  return path;
}

/** @param {HTMLButtonElement} card @param {import("./board.js").Item} item */
export function renderInk(card, item) {
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", "0 0 10000 10000");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  const line = mark(item);
  line.setAttribute("vector-effect", "non-scaling-stroke");
  const hit = line.cloneNode(true);
  if (hit instanceof SVGElement) {
    hit.classList.add("hit");
  }
  svg.append(line, hit);
  card.setAttribute("aria-label", item.shape ?? "Freehand stroke");
  card.replaceChildren(svg);
}
