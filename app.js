const hub = window.SolutionsHub;
const $ = (id) => document.getElementById(id);

qrcode.stringToBytes = qrcode.stringToBytesFuncs["UTF-8"];

function say(id, text, cls) {
  $(id).textContent = text;
  $(id).className = "status" + (cls ? " " + cls : "");
}
function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  Object.assign(e, props || {});
  for (const k of kids) e.append(k);
  return e;
}
function flash(span, text) {
  span.textContent = text;
  setTimeout(() => { if (span.textContent === text) span.textContent = ""; }, 1800);
}

// ---- Tabs ----
for (const t of document.querySelectorAll(".tab")) {
  t.onclick = () => {
    for (const x of document.querySelectorAll(".tab")) x.classList.toggle("on", x === t);
    for (const p of document.querySelectorAll(".pane")) p.classList.toggle("hidden", p.dataset.pane !== t.dataset.tab);
  };
}

// ---- Options (the only thing saved) ----
let opts = { n: 5, k: 3 };

function fillNumbers() {
  const n = $("n"), k = $("k");
  n.textContent = "";
  for (let i = 2; i <= Shamir.MAX_PARTS; i++) n.append(el("option", { value: i, textContent: i + " parts" }));
  n.value = opts.n;
  fillK();
}
function fillK() {
  const k = $("k");
  k.textContent = "";
  for (let i = 2; i <= opts.n; i++) k.append(el("option", { value: i, textContent: "Any " + i }));
  if (opts.k > opts.n) opts.k = opts.n;
  k.value = opts.k;
  explain();
}
function explain() {
  const { n, k } = opts;
  let t = "You'll get " + n + " parts. Any " + k + " of them rebuild your secret, and " + (k - 1) + (k - 1 === 1 ? " part shows" : " or fewer show") + " nothing about it.";
  if (k === n) t += " Losing any one part means you can't rebuild it, so it's usually safer to make more parts than you need.";
  else t += " You can lose up to " + (n - k) + (n - k === 1 ? " part" : " parts") + " and still rebuild it.";
  $("explain").textContent = t;
}
$("n").onchange = () => { opts.n = Number($("n").value); fillK(); saveOpts(); };
$("k").onchange = () => { opts.k = Number($("k").value); explain(); saveOpts(); };
function saveOpts() { hub.storage.setJSON("options", opts).catch(() => {}); }

// ---- Splitting ----
// A recovery phrase (only lower-case words) is tidied to single spaces, so a stray
// space or line break can't change it. Anything else is kept exactly, apart from
// spaces at the very start and end.
function prepared() {
  const raw = $("secret").value.trim();
  if (/^[a-z]+(\s+[a-z]+)*$/.test(raw)) return raw.split(/\s+/).join(" ");
  return raw;
}

function hint() {
  const s = prepared();
  const bytes = new TextEncoder().encode(s).length;
  let t = "";
  if (/^[a-z]+( [a-z]+)*$/.test(s)) {
    const w = s.split(" ").length;
    if ([12, 15, 18, 20, 21, 24, 33].includes(w)) t = "Looks like a " + w + "-word recovery phrase.";
    else if (w > 1) t = w + " words.";
  }
  if (bytes > Shamir.MAX_SECRET) t = "That's too long. Splitter takes up to " + Shamir.MAX_SECRET + " characters.";
  $("hint").textContent = t;
}
$("secret").addEventListener("input", () => { hint(); clearOut(); });

let made = null; // { set, k, n, parts }

function clearOut() {
  made = null;
  $("parts").textContent = "";
  $("out").classList.add("hidden");
  say("split-status", "");
}

$("clear").onclick = () => { $("secret").value = ""; hint(); clearOut(); $("secret").focus(); };

$("split").onclick = async () => {
  clearOut();
  const secret = prepared();
  if (!secret) { say("split-status", "Type the secret you want to split.", "bad"); return; }
  $("split").disabled = true;
  say("split-status", "Splitting and checking...");
  try {
    const r = await Shamir.split(secret, opts.k, opts.n);
    const check = await Shamir.checkAll(secret, r.parts);
    if (!check.ok) { say("split-status", "Something went wrong checking the parts, so they haven't been shown. Please try again.", "bad"); return; }
    made = r;
    showParts();
    say("split-status", "Checked: every group of " + r.k + " parts rebuilds your secret (" + check.groups + (check.groups === 1 ? " group" : " groups") + " tried).", "ok");
  } catch (e) {
    say("split-status", e.message, "bad");
  } finally {
    $("split").disabled = false;
  }
};

function showParts() {
  const box = $("parts");
  box.textContent = "";
  for (const s of document.querySelectorAll(".kk")) s.textContent = made.k;
  made.parts.forEach((text, i) => {
    const x = i + 1;
    const copied = el("span", { className: "copied" });
    const copy = el("button", { textContent: "Copy" });
    const saveText = el("button", { textContent: "Save as text" });
    const savePic = el("button", { textContent: "Save as picture" });
    copy.onclick = async () => {
      try { await hub.copy(text); flash(copied, "Copied"); } catch (e) { flash(copied, e.message); }
    };
    saveText.onclick = async () => {
      try { if (await hub.files.save({ name: fileName(x) + ".txt", data: partText(text, x) })) flash(copied, "Saved"); }
      catch (e) { flash(copied, e.message); }
    };
    savePic.onclick = async () => {
      try {
        const blob = await partPicture(text, x);
        if (!blob) { flash(copied, "That picture couldn't be made. Save it as text instead."); return; }
        if (await hub.files.save({ name: fileName(x) + ".png", data: blob })) flash(copied, "Saved");
      } catch (e) { flash(copied, e.message); }
    };
    box.append(el("div", { className: "part" },
      el("h4", {}, "Part " + x + " of " + made.n, el("span", { textContent: "Set " + made.set })),
      el("div", { className: "code", textContent: text }),
      el("div", { className: "row" }, copy, saveText, savePic, copied)));
  });
  $("out").classList.remove("hidden");
}

function fileName(x) { return "splitter-" + made.set + "-part-" + x + "-of-" + made.n; }

function partText(text, x) {
  return [
    "Splitter part " + x + " of " + made.n + ", set " + made.set,
    "Any " + made.k + " parts from this set rebuild the secret.",
    "",
    text,
    "",
    "Keep this part away from the other parts.",
    "To rebuild the secret, open Splitter in Solutions Hub, go to Rebuild and add " + made.k + " parts.",
    "",
  ].join("\r\n");
}

// A printable card: title, the part as a QR code, and the part written out.
async function partPicture(text, x) {
  const qr = qrcode(0, "M");
  qr.addData(text, "Alphanumeric");
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 4, px = Math.floor(560 / (n + quiet * 2));
  const qsize = (n + quiet * 2) * px;
  const W = 1000, pad = 60;
  const lines = wrapGroups(text, 7);
  const H = pad + 50 + 40 + 30 + qsize + 30 + lines.length * 36 + 30 + 60 + pad;
  const cv = el("canvas", { width: W, height: H });
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#111111"; ctx.textAlign = "center"; ctx.textBaseline = "top";
  let y = pad;
  ctx.font = "bold 38px sans-serif"; ctx.fillText("Splitter part " + x + " of " + made.n, W / 2, y); y += 50;
  ctx.font = "24px sans-serif"; ctx.fillStyle = "#444444";
  ctx.fillText("Set " + made.set + ". Any " + made.k + " parts from this set rebuild the secret.", W / 2, y); y += 40 + 30;
  const qx = Math.round((W - qsize) / 2);
  ctx.fillStyle = "#000000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(qx + (c + quiet) * px, y + (r + quiet) * px, px, px);
  const qy = y;
  y += qsize + 30;
  ctx.font = "26px monospace"; ctx.fillStyle = "#111111";
  for (const line of lines) { ctx.fillText(line, W / 2, y); y += 36; }
  y += 30;
  ctx.font = "22px sans-serif"; ctx.fillStyle = "#444444";
  ctx.fillText("Keep this part away from the other parts.", W / 2, y); y += 30;
  ctx.fillText("To rebuild, open Splitter in Solutions Hub and go to Rebuild.", W / 2, y);
  // Read the code back before handing the picture over.
  const img = ctx.getImageData(qx, qy, qsize, qsize);
  const back = jsQR(img.data, qsize, qsize);
  if (!back || back.data !== text) return null;
  return new Promise((r) => cv.toBlob(r, "image/png"));
}

function wrapGroups(text, perLine) {
  const g = text.split("-");
  const out = [];
  for (let i = 0; i < g.length; i += perLine) out.push(g.slice(i, i + perLine).join("-") + (i + perLine < g.length ? "-" : ""));
  return out;
}

// ---- Rebuilding ----
const have = new Map(); // key "set:x" -> part

function key(p) { return p.set + ":" + p.x; }

async function addText(text, from) {
  const found = await Shamir.readParts(text);
  if (!found.length) {
    say("add-status", from === "file" ? "No Splitter part found in that file." : "That doesn't look like a Splitter part. Parts start with SP1.", "bad");
    return false;
  }
  let added = 0, dupes = 0;
  const problems = [];
  for (const r of found) {
    if (!r.ok) { problems.push(r.reason); continue; }
    const others = [...have.values()];
    if (others.length && others[0].set !== r.part.set) {
      problems.push("That part is from a different split (set " + r.part.set + ", not " + others[0].set + "). Only use parts from one set.");
      continue;
    }
    if (have.has(key(r.part))) { dupes++; continue; }
    have.set(key(r.part), r.part);
    added++;
  }
  if (problems.length) say("add-status", problems[0], "bad");
  else if (!added && dupes) say("add-status", dupes === 1 ? "You've already added that part." : "You've already added those parts.");
  else say("add-status", "");
  await refresh();
  return added > 0 && !problems.length;
}

$("add").onclick = async () => {
  const t = $("in").value;
  if (!t.trim()) return;
  if (await addText(t, "box")) $("in").value = "";
};

$("add-file").onclick = async () => {
  say("add-status", "");
  try {
    const f = await hub.files.open({ as: "bytes", extensions: ["txt", "png", "jpg", "jpeg", "webp", "bmp", "gif"], title: "choose a saved part" });
    if (!f) return;
    const bytes = f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes);
    if (looksLikeImage(bytes)) {
      let bmp;
      try { bmp = await createImageBitmap(new Blob([bytes])); }
      catch (e) { say("add-status", "That picture couldn't be opened. Try a PNG or JPEG.", "bad"); return; }
      const text = decodeImage(bmp);
      if (!text) { say("add-status", "No QR code found in that picture. Try a closer, sharper picture of the part.", "bad"); return; }
      await addText(text, "file");
    } else {
      await addText(new TextDecoder().decode(bytes), "file");
    }
  } catch (e) { say("add-status", e.message, "bad"); }
};

function looksLikeImage(b) {
  const sig = (arr) => arr.every((v, i) => b[i] === v);
  return sig([0x89, 0x50, 0x4e, 0x47]) || sig([0xff, 0xd8, 0xff]) || sig([0x47, 0x49, 0x46]) || sig([0x42, 0x4d]) ||
    (sig([0x52, 0x49, 0x46, 0x46]) && b[8] === 0x57 && b[9] === 0x45);
}

function decodeImage(source) {
  const w = source.width, h = source.height;
  const scale = Math.min(1, 1600 / Math.max(w, h));
  const tries = scale < 1 ? [scale, 1] : [1];
  for (const s of tries) {
    const cw = Math.max(1, Math.round(w * s)), ch = Math.max(1, Math.round(h * s));
    const canvas = el("canvas", { width: cw, height: ch });
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(source, 0, 0, cw, ch);
    const r = jsQR(ctx.getImageData(0, 0, cw, ch).data, cw, ch, { inversionAttempts: "attemptBoth" });
    if (r && r.data) return r.data;
  }
  return null;
}

$("reset").onclick = () => {
  have.clear();
  $("in").value = "";
  say("add-status", "");
  refresh();
};

let masked = true;
let rebuilt = "";

async function refresh() {
  const list = $("have");
  list.textContent = "";
  const parts = [...have.values()].sort((a, b) => a.x - b.x);
  for (const p of parts) {
    const rm = el("button", { textContent: "Remove" });
    rm.onclick = () => { have.delete(key(p)); refresh(); };
    list.append(el("li", {}, el("span", {}, "Part " + p.x + " of " + p.n + " ", el("span", { className: "hub-muted", textContent: "set " + p.set })), rm));
  }
  rebuilt = "";
  $("result").classList.add("hidden");
  $("secret-out").textContent = "";
  if (!parts.length) { $("progress").textContent = ""; return; }
  const k = parts[0].k;
  if (parts.length < k) {
    $("progress").textContent = parts.length + " of the " + k + " parts needed. Add " + (k - parts.length) + " more.";
    return;
  }
  $("progress").textContent = "";
  const r = await Shamir.combine(parts);
  if (!r.ok) { $("progress").textContent = r.reason; $("progress").className = "small status bad"; return; }
  $("progress").className = "small";
  rebuilt = r.secret;
  masked = true;
  paintSecret();
  say("extra", r.mismatched.length
    ? "Part " + r.mismatched.join(" and part ") + " doesn't match the others. It may have been changed, so don't rely on it."
    : (parts.length > k ? "All " + parts.length + " parts agree." : ""), r.mismatched.length ? "bad" : "ok");
  $("result").classList.remove("hidden");
}

function paintSecret() {
  $("secret-out").textContent = masked ? "\u2022".repeat(16) : rebuilt;
  $("secret-out").classList.toggle("masked", masked);
  $("show").textContent = masked ? "Show" : "Hide";
}
$("show").onclick = () => { masked = !masked; paintSecret(); };
$("copy").onclick = async () => {
  try { await hub.copy(rebuilt); flash($("copied"), "Copied"); } catch (e) { flash($("copied"), e.message); }
};

// ---- Start ----
fillNumbers();
hub.ready.then(async () => {
  const saved = await hub.storage.getJSON("options", null).catch(() => null);
  if (saved && Number.isInteger(saved.n) && Number.isInteger(saved.k) && saved.n >= 2 && saved.n <= Shamir.MAX_PARTS && saved.k >= 2 && saved.k <= saved.n) {
    opts = { n: saved.n, k: saved.k };
    fillNumbers();
  }
});
