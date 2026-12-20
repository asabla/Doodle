import { integer, record, text } from "./board.js";

/** @typedef {{version:number,projectId:string,id:string,versionId:string,sha256:string}} Identity */
/** @typedef {{x:number,y:number,width:number,height:number}} Region */
/** @typedef {Identity & Region} ImageReference */

/** @param {Identity} locator */
export function imageIdentity({ version, projectId, id, versionId, sha256 }) {
  return { version, projectId, id, versionId, sha256 };
}

/** @param {Region} r @param {number} w @param {number} h */
function inside(r, w, h) {
  return (
    r.x >= 0 &&
    r.y >= 0 &&
    r.width > 0 &&
    r.height > 0 &&
    r.width <= w - r.x &&
    r.height <= h - r.y
  );
}

/** @param {Record<string,unknown>} row */
export function region(row) {
  const box = {
    x: integer(row.x),
    y: integer(row.y),
    width: integer(row.width),
    height: integer(row.height),
  };
  if (!inside(box, 8192, 8192)) {
    throw new Error("Invalid region");
  }
  return box;
}

/** @param {unknown} value @param {Identity} expected @param {Region|undefined} selection */
export async function verifyImage(value, expected, selection) {
  const data = record(value);
  const locator = record(data.locator);
  const width = integer(data.originalWidth);
  const height = integer(data.originalHeight);
  const box = { x: 0, y: 0, width, height };
  const selected = selection ?? box;
  const format = text(data.format);
  if (
    data.reader !== "doodle.rgba8.stored.v1" ||
    !["png", "jpeg"].includes(format) ||
    !inside(box, 8192, 8192) ||
    width * height > 4194304 ||
    !inside(selected, width, height) ||
    Object.entries({ ...imageIdentity(expected), ...box }).some(
      ([key, val]) => locator[key] !== val,
    )
  ) {
    throw new Error("Wrong image or bounds");
  }
  const pixels = await unpack(
    text(data.rgba),
    width * height * 4,
    text(data.pixelSha256),
  );
  return {
    pixels,
    format,
    origin: text(data.origin),
    captured: text(data.capturedAt),
    width,
    height,
    selected,
    identity: imageIdentity(expected),
  };
}

/** @param {string} encoded @param {number} size @param {string} digest */
async function unpack(encoded, size, digest) {
  if (encoded.length !== Math.ceil(size / 3) * 4) {
    throw new Error("Invalid pixel count");
  }
  const raw = atob(encoded);
  if (raw.length !== size) {
    throw new Error("Incomplete image");
  }
  const bytes = new Uint8ClampedArray(size);
  for (let i = 0; i < size; i++) {
    bytes[i] = raw.charCodeAt(i);
  }
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(hash), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
  if (hex !== digest) {
    throw new Error("Changed image pixels");
  }
  return bytes;
}

/** @typedef {Awaited<ReturnType<typeof verifyImage>>} Raster */

/** @param {Raster} image */
export function imageView(image) {
  const template = document.getElementById("image-template");
  if (!(template instanceof HTMLTemplateElement)) {
    throw new Error("Missing image template");
  }
  const root = template.content.cloneNode(true);
  if (!(root instanceof DocumentFragment)) {
    throw new Error("Missing image view");
  }
  const canvas = root.querySelector("canvas");
  const context = canvas?.getContext("2d");
  if (!canvas || !context) {
    throw new Error("Image view unavailable");
  }
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.setAttribute("aria-label", image.origin || "Original image");
  context.putImageData(
    new ImageData(image.pixels, image.width, image.height),
    0,
    0,
  );
  const caption = root.querySelector("strong");
  const info = root.querySelector("small");
  const zoom = root.querySelector("select");
  const plane = canvas.parentElement;
  if (!caption || !info || !zoom || !plane) {
    throw new Error("Missing image controls");
  }
  caption.textContent = image.origin || image.identity.id;
  info.textContent =
    image.format.toUpperCase() +
    " · " +
    image.width +
    " × " +
    image.height +
    " px · Stored orientation · No camera rotation applied";
  const version = document.createElement("small");
  version.textContent =
    "Version " + image.identity.versionId + " · " + image.captured;
  info.after(version);
  plane.style.setProperty("--aspect", String(image.width / image.height));
  zoom.addEventListener("change", () => {
    plane.style.width =
      zoom.value === "fit" ? "" : image.width * Number(zoom.value) + "px";
    canvas.style.imageRendering = Number(zoom.value) > 1 ? "pixelated" : "auto";
  });
  bindRegion(root, canvas, image);
  return root;
}

/** @param {DocumentFragment} root @param {HTMLCanvasElement} canvas @param {Raster} image */
function bindRegion(root, canvas, image) {
  const inputs = Array.from(root.querySelectorAll("input"));
  const copy = root.querySelector("button");
  const output = root.querySelector("textarea");
  const status = root.querySelector("output");
  const outline = root.querySelector(".image-outline");
  if (!copy || !output || !status || !(outline instanceof HTMLElement)) {
    throw new Error("Missing region controls");
  }
  const fields = { copy, output, status };
  const update = () => {
    const values = Object.fromEntries(
      inputs.map((input) => [input.name, input.valueAsNumber]),
    );
    const selected = {
      x: values.x ?? NaN,
      y: values.y ?? NaN,
      width: values.width ?? NaN,
      height: values.height ?? NaN,
    };
    const valid =
      Object.values(selected).every(Number.isSafeInteger) &&
      inside(selected, image.width, image.height);
    copy.disabled = outline.hidden = !valid;
    output.hidden = true;
    output.value = "";
    status.textContent = valid ? "" : "Use whole pixels inside the image.";
    if (valid) {
      frame(outline, selected, image);
      output.value = JSON.stringify({ ...image.identity, ...selected });
    }
  };
  for (const field of inputs) {
    field.addEventListener("input", update);
  }
  bindCopy(fields);
  /** @param {Region} box */
  const set = (box) => {
    for (const input of inputs) {
      input.value = String(box[/** @type {keyof Region} */ (input.name)]);
    }
    update();
  };
  set(image.selected);
  bindDrag(canvas, set, (box) => frame(outline, box, image), update);
}

/** @param {HTMLElement} outline @param {Region} selected @param {Raster} image */
function frame(outline, selected, image) {
  outline.hidden = false;
  outline.style.left = (100 * selected.x) / image.width + "%";
  outline.style.top = (100 * selected.y) / image.height + "%";
  outline.style.width = (100 * selected.width) / image.width + "%";
  outline.style.height = (100 * selected.height) / image.height + "%";
}

/** @param {{copy:HTMLButtonElement,output:HTMLTextAreaElement,status:HTMLOutputElement}} fields */
function bindCopy({ copy, output, status }) {
  copy.addEventListener("click", () => {
    const ref = output.value;
    if (!ref) {
      return;
    }
    const fallback = () => {
      if (ref === output.value && output.isConnected) {
        output.hidden = false;
        output.select();
        status.textContent = "Copy the selected JSON.";
      }
    };
    if (!navigator.clipboard) {
      fallback();
      return;
    }
    navigator.clipboard
      .writeText(ref)
      .then(() => {
        if (ref === output.value) {
          status.textContent = "Copied";
        }
      })
      .catch(fallback);
  });
}

/** @param {HTMLCanvasElement} canvas @param {(box:Region)=>void} set @param {(box:Region)=>void} preview @param {()=>void} restore */
function bindDrag(canvas, set, preview, restore) {
  /** @param {PointerEvent} event */
  const pixel = (event) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.min(
        canvas.width - 1,
        Math.max(
          0,
          Math.floor(((event.clientX - rect.left) * canvas.width) / rect.width),
        ),
      ),
      y: Math.min(
        canvas.height - 1,
        Math.max(
          0,
          Math.floor(
            ((event.clientY - rect.top) * canvas.height) / rect.height,
          ),
        ),
      ),
    };
  };
  /** @type {{x:number,y:number,id:number}|undefined} */
  let start;
  canvas.addEventListener("pointerdown", (event) => {
    if (start || event.button !== 0) {
      return;
    }
    canvas.setPointerCapture(event.pointerId);
    start = { ...pixel(event), id: event.pointerId };
  });
  /** @param {PointerEvent} event */
  const drag = (event) => {
    if (start?.id !== event.pointerId) {
      return;
    }
    const end = pixel(event);
    const box = {
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      width: Math.abs(start.x - end.x) + 1,
      height: Math.abs(start.y - end.y) + 1,
    };
    if (event.type === "pointerup") {
      start = undefined;
      set(box);
    } else {
      preview(box);
    }
  };
  canvas.addEventListener("pointermove", drag);
  canvas.addEventListener("pointerup", drag);
  canvas.addEventListener("lostpointercapture", (event) => {
    if (start?.id === event.pointerId) {
      start = undefined;
      restore();
    }
  });
}
