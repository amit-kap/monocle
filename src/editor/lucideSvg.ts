// A lucide icon as a plain SVG element, for ProseMirror node views and widgets,
// which are not React. The shapes come from lucide-react's own icon data (the
// per-icon modules export it as `__iconData`), so the icon is the real one.
type IconNode = [string, Record<string, string>][];
export type IconData = { node: IconNode };

const SVG_NS = "http://www.w3.org/2000/svg";

export function iconDataOf(module: unknown): IconData {
  const data = (module as { __iconData?: IconData }).__iconData;
  if (!data?.node?.length) throw new Error("lucide icon data missing");
  return data;
}

export function lucideSvg(data: IconData, size = 16, strokeWidth = 1.75): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  const attrs: Record<string, string> = {
    width: String(size),
    height: String(size),
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": String(strokeWidth),
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  };
  for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, v);
  for (const [tag, props] of data.node) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(props)) if (k !== "key") el.setAttribute(k, v);
    svg.append(el);
  }
  return svg;
}
