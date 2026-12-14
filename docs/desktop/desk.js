// Isolated design walkthrough. All content comes from the fixed North Sound case.
const el = (id) => document.getElementById(id);
const files = "../../testdata/north-sound/inputs/";
const labels = {
  log: "Vessel log",
  station: "Station readings",
  scan: "Ship clock calibration and station cross-check",
  code: "Monitor history",
  audio: "H07 recording",
  video: "Marker footage",
};
const log = [
  ["08:39:20", "Åsa wrote “Holding position.”"],
  ["08:40:00", "Port engine started."],
  ["Time unknown", "Unattributed radio note: “Holding position.”"],
  ["08:41:15", "Line recovered."],
];
const readings = [
  ["08:41:58", 62, 61],
  ["08:41:59", 74, 63],
  ["08:42:00", 97, 62],
  ["08:42:01", 73, 65],
  ["08:42:02", 63, 60],
];
const versions = [
  ["2bad2f9", "timing.py"],
  ["bb13441", "align.py"],
];
const full = matchMedia("(min-width:1101px)");
let currentView = "map";
let origin;
let missing = false;
let reference = { file: "log", row: 1 };
const resume = new Map();
let selected;
let wireStart;
let scale = 1;
let nextID = 0;
const removed = [];
const edges = [];
const nodes = new Map();

function button(label, action) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.onclick = action;
  return b;
}

function view(id) {
  const changed = id !== currentView;
  if (changed) {
    resume.set(currentView, {
      reference,
      origin,
      scroll: el("reader").scrollTop,
    });
    cancelWire();
  }
  currentView = id;
  document.body.classList.remove("reading");
  document.querySelectorAll("main section").forEach((s) => {
    s.hidden = s.id !== id;
  });
  document
    .querySelectorAll("[data-view]")
    .forEach((b) =>
      b.setAttribute("aria-current", String(b.dataset.view === id)),
    );
  if (id === "map") {
    draw();
  }
  if (changed) {
    const saved = resume.get(id);
    origin = saved?.origin;
    const target = saved?.reference ?? {
      file: id === "questions" ? "audio" : "log",
    };
    show(target.file, target.row, false);
    el("reader").scrollTop = saved?.scroll ?? 0;
  }
}

function table() {
  const body = readings.map(
    ([time, a, b], i) =>
      '<tr data-time="' +
      time +
      '"><td>0' +
      (i + 1) +
      "</td><td>" +
      time +
      "</td><td>" +
      a +
      "</td><td>" +
      b +
      "</td></tr>",
  );
  return (
    "<table><thead><tr><th>Row</th><th>UTC</th><th>H07 dB</th><th>H03 dB</th></tr></thead><tbody>" +
    body.join("") +
    "</tbody></table>"
  );
}

function correct() {
  const input = el("shift");
  const valid = input.value && input.validity.valid;
  const time = valid
    ? new Date((31200 + input.valueAsNumber) * 1000).toISOString().slice(11, 19)
    : "";
  el("result").textContent = valid
    ? time +
      " UTC · " +
      (time === "08:42:00"
        ? "Matches the H07 peak. Cause unknown."
        : "No match with the H07 peak.")
    : "Enter whole seconds from −600 to 600.";
  document
    .querySelectorAll("tr[data-time]")
    .forEach((row) => row.classList.toggle("match", row.dataset.time === time));
}

function show(file, row, moveFocus = true) {
  if (moveFocus) {
    origin = document.activeElement;
  }
  reference = { file, row: row ?? (file === "log" ? 1 : 0) };
  const pane = el("reader");
  el("readerTitle").textContent = labels[file];
  document
    .querySelectorAll("nav [data-file]")
    .forEach((b) =>
      b.setAttribute("aria-current", String(b.dataset.file === file)),
    );
  el("place").disabled = missing && file === "log";
  el("compare").disabled = missing && file === "log";
  el("compare").textContent =
    file === "log" ? "Compare accounts" : "Open comparison";
  pane.replaceChildren();
  renderSource(pane, file);
  pane.scrollTop = 0;
  if (moveFocus) {
    document.body.classList.add("reading");
    const target =
      pane.querySelector("[aria-pressed=true], button, audio, video") ||
      el("back");
    target.focus();
  }
}

function renderSource(pane, file) {
  if (file === "log" && missing) {
    pane.innerHTML =
      "<h1>Source unavailable</h1><p>vessel-log.txt · version 1 · line " +
      (reference.row + 2) +
      "</p><p>The saved reference is unchanged.</p>";
    pane.append(button("Restore original log", toggleMissing));
  } else if (file === "log") {
    pane.innerHTML =
      "<h1>Alva · 18 June</h1><p>vessel-log.txt · version 1 · ship clock</p>";
    log.forEach(([time, text], i) => {
      const b = button("", () => {
        show("log", i, false);
        pane.querySelector("[aria-pressed=true]").focus();
      });
      b.className = "passage";
      b.setAttribute("aria-pressed", String(i === reference.row));
      b.innerHTML = "<small>L" + (i + 2) + " · " + time + "</small>" + text;
      pane.append(b);
    });
  } else if (file === "station") {
    pane.innerHTML =
      "<h1>H07 and H03</h1><p>H07.csv · H03.csv · station clock</p>" +
      table() +
      "<p>Peak · H07-03 at 08:42 UTC</p>";
    pane.querySelectorAll("tbody tr")[2].className = "match";
  } else if (file === "scan") {
    pane.innerHTML =
      '<h1>Clock correction</h1><p>clock-scan.png · page 1</p><img alt="Ship clock offset +120 s. Check against station H07." src="' +
      files +
      'clock-scan.png">';
  } else if (file === "code") {
    const [sha, path] = versions[reference.row];
    pane.innerHTML =
      "<h1>" +
      path +
      "</h1><p>monitor · " +
      sha +
      " · line 2</p><code>def station_seconds(ship_seconds):\n<mark>    offset_s = 120</mark>\n    return ship_seconds + offset_s</code><p>The rename kept this calculation unchanged.</p>";
    pane.append(
      button(
        reference.row ? "After rename · 2bad2f9" : "Before rename · bb13441",
        () => {
          show("code", 1 - reference.row, false);
          pane.querySelector("button").focus();
        },
      ),
    );
  } else {
    renderRecording(pane, file);
  }
}

function renderRecording(pane, file) {
  const audio = file === "audio";
  const name = audio ? "H07.wav" : "marker.webm";
  pane.innerHTML = "<h1>" + name + "</h1><p>Starts at 08:41:59 UTC · 2 s</p>";
  const media = document.createElement(file);
  media.src = files + name;
  media.controls = true;
  if (!audio) {
    media.innerHTML =
      '<track kind="captions" label="English" srclang="en" default src="' +
      files +
      'marker.vtt">';
  }
  pane.append(media);
  const q = questions[reference.row];
  pane.append(document.createElement("p"));
  pane.lastChild.textContent =
    q.source === name ? q.text : "Cue from 1.000 to 1.250 s";
  if (file === "video") {
    pane.append("Caption · 1.000–1.250 s · White marker visible.");
  }
}

function toggleMissing() {
  missing = !missing;
  el("toggle").textContent = missing ? "Restore log" : "Simulate missing log";
  document.querySelectorAll('[data-kind="log"]').forEach((card) => {
    card.querySelector("strong").textContent = missing
      ? "Source unavailable"
      : summary(nodes.get(card.id).ref);
  });
  show("log", reference.file === "log" ? reference.row : 1);
}

function summary({ file, row }) {
  if (file === "log") {
    return log[row][1];
  }
  if (file === "code") {
    return "offset_s = 120";
  }
  return {
    scan: "+120 seconds",
    station: "97 dB · 08:42 UTC",
    audio: "H07.wav",
    video: "marker.webm",
  }[file];
}

function locator({ file, row }) {
  if (file === "log") {
    return "Line " + (row + 2) + " · " + log[row][0];
  }
  if (file === "code") {
    return versions[row].join(" · ") + " · L2";
  }
  if (file === "station") {
    return "H07-03 · 18 June";
  }
  if (file === "scan") {
    return "Page 1 · clock-scan.png";
  }
  return questions[row].source ===
    (file === "audio" ? "H07.wav" : "marker.webm")
    ? questions[row].text
    : "08:41:59 UTC";
}

function select(card) {
  if (wireStart && wireStart !== card) {
    if (
      !edges.some(
        (pair) => pair.includes(wireStart.id) && pair.includes(card.id),
      )
    ) {
      edges.push([wireStart.id, card.id]);
    }
    draw();
    cancelWire();
    el("notice").textContent = "Connected on this map only.";
  }
  selected = card;
  nodes.forEach(({ card: b }) =>
    b.setAttribute("aria-pressed", String(b === card)),
  );
  const { file, row } = nodes.get(card.id).ref;
  origin = card;
  show(file, row, !full.matches);
}

function position(card, x, y) {
  card.style.left =
    Math.max(2, Math.min(1800 - card.offsetWidth - 4, x)) + "px";
  card.style.top =
    Math.max(2, Math.min(1200 - card.offsetHeight - 4, y)) + "px";
  draw();
}

function makeCard(ref, x, y) {
  const card = button("", () => select(card));
  card.className = "card";
  card.id = "item" + nextID++;
  card.dataset.kind = ref.file;
  card.innerHTML = "<em></em><strong></strong><small></small>";
  card.firstChild.textContent = labels[ref.file].toUpperCase();
  card.querySelector("strong").textContent = summary(ref);
  card.lastChild.textContent = locator(ref);
  if (ref.file === "station") {
    card
      .querySelector("strong")
      .insertAdjacentHTML(
        "afterend",
        '<svg viewBox="0 0 200 44" width="100%" aria-hidden="true"><path d="M1 43 L1 40 50 28 100 5 150 29 199 39 V43" fill="#d9efe8"/><path d="M1 40 50 28 100 5 150 29 199 39" stroke="#146453" stroke-width="2" fill="none"/><circle cx="100" cy="5" r="4" fill="#146453"/></svg>',
      );
  }
  nodes.set(card.id, { card, ref });
  el("world").append(card);
  position(card, x, y);
  card.onkeydown = (e) => {
    const delta = {
      ArrowLeft: [-10, 0],
      ArrowRight: [10, 0],
      ArrowUp: [0, -10],
      ArrowDown: [0, 10],
    }[e.key];
    if (delta) {
      e.preventDefault();
      position(card, card.offsetLeft + delta[0], card.offsetTop + delta[1]);
      card.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  };
  card.onpointerdown = (e) => {
    card.setPointerCapture(e.pointerId);
    const x = card.offsetLeft - e.clientX / scale,
      y = card.offsetTop - e.clientY / scale;
    card.onpointermove = (event) =>
      position(card, x + event.clientX / scale, y + event.clientY / scale);
  };
  card.onlostpointercapture = () => {
    card.onpointermove = null;
  };
  return card;
}

function draw() {
  el("edges").replaceChildren();
  for (const [a, b] of edges) {
    const from = el(a),
      to = el(b);
    if (!from || !to) {
      continue;
    }
    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    for (const [i, node] of [from, to].entries()) {
      line.setAttribute("x" + (i + 1), node.offsetLeft + node.offsetWidth / 2);
      line.setAttribute("y" + (i + 1), node.offsetTop + node.offsetHeight / 2);
    }
    line.setAttribute("stroke", "#708f86");
    line.setAttribute("stroke-width", "2");
    el("edges").append(line);
  }
}

function zoom(next) {
  scale = Math.max(0.5, Math.min(1.6, next));
  el("world").style.transform = "scale(" + scale + ")";
  el("extent").style.width = 1800 * scale + "px";
  el("extent").style.height = 1200 * scale + "px";
  el("zoom").textContent = Math.round(scale * 100) + "%";
}

function cancelWire() {
  wireStart = null;
  el("connect").textContent = "Connect";
}

function selectExisting() {
  selected = el("world").querySelector("button");
  el("remove").disabled = el("connect").disabled = !selected;
  if (selected) {
    selected.setAttribute("aria-pressed", "true");
  }
}

el("remove").onclick = () => {
  cancelWire();
  removed.push(selected);
  selected.remove();
  draw();
  selectExisting();
  el("undo").disabled = false;
  el("notice").textContent =
    "Removed one placement. The source remains in the project.";
};
el("undo").onclick = () => {
  const card = removed.pop();
  el("world").append(card);
  el("undo").disabled = !removed.length;
  selectExisting();
  select(card);
  draw();
  el("notice").textContent = "Placement restored.";
};
el("connect").onclick = () => {
  if (wireStart) {
    cancelWire();
  } else {
    wireStart = selected;
    el("connect").textContent = "Cancel connection";
    el("notice").textContent = "Select another card to connect it.";
  }
};
el("place").onclick = () => {
  const selection = reference;
  view("map");
  cancelWire();
  const offset = ((nextID - 4) * 22) % 160;
  const card = makeCard(
    selection,
    el("viewport").scrollLeft / scale + 150 + offset,
    el("viewport").scrollTop / scale + 190 + offset,
  );
  selectExisting();
  select(card);
  card.focus();
  document.body.classList.remove("reading");
};
el("back").onclick = () => {
  document.body.classList.remove("reading");
  const target =
    origin?.isConnected &&
    origin.closest("main") &&
    origin.getClientRects().length
      ? origin
      : el("views").querySelector("[aria-current=true]");
  target.focus({ preventScroll: true });
};
el("compare").onclick = () => {
  const selection = reference;
  view("clock");
  show(selection.file, selection.row, false);
  el("shift").focus();
};
el("toggle").onclick = toggleMissing;
el("less").onclick = () => zoom(scale - 0.1);
el("more").onclick = () => zoom(scale + 0.1);
el("zoom").onclick = () => zoom(1);
el("readings").innerHTML = table();
el("shift").oninput = correct;

let seed = 42;
const questions = Array.from({ length: 512 }, (_, start) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  const end = start + 1 + (seed % (2000 - start));
  const source = seed % 2 ? "H07.wav" : "marker.webm";
  const cue = seed % 2 ? "tone" : "white marker";
  return {
    source,
    text:
      "Does the " +
      cue +
      " overlap [" +
      start +
      ", " +
      end +
      ") ms in " +
      source +
      "?",
  };
});

function search() {
  const term = el("filter").value.trim().toLowerCase();
  const queue = el("queue");
  queue.replaceChildren();
  questions.forEach(({ source, text }, i) => {
    const id = "Q-" + (i + 1);
    if (!(id + " " + text).toLowerCase().includes(term)) {
      return;
    }
    const b = button(text, () =>
      show(source === "H07.wav" ? "audio" : "video", i),
    );
    const label = document.createElement("em");
    label.textContent = id;
    b.prepend(label);
    b.tabIndex = queue.childElementCount ? -1 : 0;
    queue.append(b);
  });
  el("count").textContent = queue.childElementCount + " of 512";
}

// Leave one Tab stop in a list that may have hundreds of rows.
el("queue").onfocusin = (event) => {
  const active = el("queue").querySelector('[tabindex="0"]');
  if (active) {
    active.tabIndex = -1;
  }
  event.target.tabIndex = 0;
};
el("queue").onkeydown = (event) => {
  const item = event.target;
  const destinations = {
    ArrowUp: item.previousElementSibling,
    ArrowDown: item.nextElementSibling,
    Home: el("queue").firstElementChild,
    End: el("queue").lastElementChild,
  };
  if (Object.hasOwn(destinations, event.key)) {
    event.preventDefault();
    destinations[event.key]?.focus();
  }
};
el("filter").oninput = search;
document
  .querySelectorAll("[data-view]")
  .forEach((b) => (b.onclick = () => view(b.dataset.view)));
document.querySelectorAll("[data-filter]").forEach(
  (b) =>
    (b.onclick = () => {
      view("questions");
      el("filter").value = b.dataset.filter;
      search();
      el("filter").focus();
    }),
);
document
  .querySelectorAll("[data-file]")
  .forEach((b) => (b.onclick = () => show(b.dataset.file)));
function commands() {
  const matches = el("matches");
  matches.replaceChildren();
  for (const b of [
    ...document.querySelectorAll("#views button"),
    ...document.querySelectorAll("nav button,#compare"),
  ]) {
    if (
      !b.disabled &&
      b.textContent.toLowerCase().includes(el("query").value.toLowerCase())
    ) {
      matches.append(
        button(b.textContent, () => {
          document.querySelector("dialog").close();
          b.click();
        }),
      );
    }
  }
  if (!matches.children.length) {
    matches.textContent = "No matching commands";
  }
}
el("query").oninput = commands;
el("commands").onclick = () => {
  el("query").value = "";
  commands();
  document.querySelector("dialog").showModal();
  el("query").focus();
};
document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    el("commands").click();
  }
  if (event.key === "Escape") {
    cancelWire();
  }
  if (event.key === "Enter" && event.target === el("query")) {
    event.preventDefault();
    el("matches").querySelector("button")?.click();
  }
});

search();
correct();
zoom(1);
const gap = innerWidth >= 1550 ? 402 : 304;
const left = innerWidth >= 1550 ? 105 : 32;
makeCard(reference, left, 74);
makeCard({ file: "station", row: 0 }, left + gap, 144);
makeCard({ file: "scan", row: 0 }, left + 12, 330);
makeCard({ file: "code", row: 0 }, left + gap + 14, 425);
edges.push(["item0", "item1"], ["item0", "item2"], ["item2", "item3"]);
selectExisting();
show("log", 1, false);
view("map");
window.addEventListener("resize", draw);
