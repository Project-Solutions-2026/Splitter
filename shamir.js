/* Splitter core: Shamir's secret sharing over GF(256), one byte at a time.

   A secret is split into n parts so that any k of them rebuild it and fewer than k
   reveal nothing about it. Each byte of the secret is the constant term of a random
   polynomial of degree k - 1; part x holds the value of every polynomial at x.

   What is split (the payload):
     2 bytes   length of the secret
     ...       the secret (UTF-8)
     ...       zero padding, so parts don't give away the exact length
     4 bytes   first 4 bytes of SHA-256 of the secret, to confirm a rebuild

   A part:
     1 byte    format version (1)
     3 bytes   set code, the same on every part of one split
     1 byte    k, parts needed
     1 byte    n, parts made
     1 byte    x, this part's number (1 to n)
     ...       the part's share of the payload
     4 bytes   first 4 bytes of SHA-256 of everything above, to catch typing mistakes

   Parts are written in Crockford base32 with the prefix SP1, in groups of five. */
(function (root) {
  "use strict";

  const VERSION = 1;
  const PREFIX = "SP1";
  const MAX_SECRET = 1024;
  const MAX_PARTS = 10;

  // ---- GF(256) with the AES polynomial x^8 + x^4 + x^3 + x + 1 ----
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (function () {
    let v = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = v;
      LOG[v] = i;
      // multiply by the generator 3: v * 2 xor v
      let d = v << 1;
      if (d & 0x100) d ^= 0x11b;
      v = d ^ v;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();

  function mul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }
  function div(a, b) {
    if (b === 0) throw new Error("Division by zero");
    if (a === 0) return 0;
    return EXP[LOG[a] + 255 - LOG[b]];
  }

  // ---- Helpers ----
  function randomBytes(n) {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i += 65536) crypto.getRandomValues(out.subarray(i, Math.min(n, i + 65536)));
    return out;
  }
  async function sha4(bytes) {
    const h = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return h.slice(0, 4);
  }
  function concat(...parts) {
    const len = parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
  function same(a, b) {
    if (a.length !== b.length) return false;
    let d = 0;
    for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
    return d === 0;
  }

  // ---- Crockford base32 ----
  const ALPHA = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  function toBase32(bytes) {
    let out = "", bits = 0, val = 0;
    for (const b of bytes) {
      val = (val << 8) | b; bits += 8;
      while (bits >= 5) { out += ALPHA[(val >>> (bits - 5)) & 31]; bits -= 5; }
      val &= (1 << bits) - 1;
    }
    if (bits > 0) out += ALPHA[(val << (5 - bits)) & 31];
    return out;
  }
  function fromBase32(text) {
    const bytes = [];
    let bits = 0, val = 0;
    for (const ch of text) {
      const i = ALPHA.indexOf(ch);
      if (i < 0) throw new Error("bad character");
      val = (val << 5) | i; bits += 5;
      if (bits >= 8) { bytes.push((val >>> (bits - 8)) & 255); bits -= 8; }
      val &= (1 << bits) - 1;
    }
    return new Uint8Array(bytes);
  }
  // Upper case, and read the letters people mix up as the digits they look like.
  function cleanChars(s) {
    return s.toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1");
  }

  function group(body) {
    return body.match(/.{1,5}/g).join("-");
  }

  // ---- Payload ----
  function paddedLength(secretLen) {
    const raw = 2 + secretLen + 4;
    return Math.max(32, Math.ceil(raw / 16) * 16);
  }

  async function makePayload(secret) {
    const len = paddedLength(secret.length);
    const p = new Uint8Array(len);
    p[0] = secret.length >> 8; p[1] = secret.length & 255;
    p.set(secret, 2);
    p.set(await sha4(secret), len - 4);
    return p;
  }

  async function readPayload(p) {
    if (p.length < 32) return null;
    const n = (p[0] << 8) | p[1];
    if (2 + n + 4 > p.length) return null;
    const secret = p.slice(2, 2 + n);
    for (let i = 2 + n; i < p.length - 4; i++) if (p[i] !== 0) return null;
    if (!same(await sha4(secret), p.slice(p.length - 4))) return null;
    return secret;
  }

  // ---- Split and combine (raw bytes) ----
  // Returns n share arrays for x = 1..n.
  function splitBytes(payload, k, n) {
    const shares = [];
    for (let x = 1; x <= n; x++) shares.push(new Uint8Array(payload.length));
    const coeffs = randomBytes(payload.length * (k - 1));
    for (let b = 0; b < payload.length; b++) {
      const c = coeffs.subarray(b * (k - 1), (b + 1) * (k - 1));
      for (let x = 1; x <= n; x++) {
        // Horner's rule: ((c[k-2] * x + c[k-3]) * x + ...) * x + secret
        let y = 0;
        for (let j = k - 2; j >= 0; j--) y = mul(y, x) ^ c[j];
        y = mul(y, x) ^ payload[b];
        shares[x - 1][b] = y;
      }
    }
    coeffs.fill(0);
    return shares;
  }

  // Value at `at` of the polynomial through the points (xs[i], ys[i][b]) for every byte b.
  function interpolate(xs, ys, at) {
    const len = ys[0].length;
    const out = new Uint8Array(len);
    for (let i = 0; i < xs.length; i++) {
      let w = 1;
      for (let j = 0; j < xs.length; j++) {
        if (i === j) continue;
        w = mul(w, div(at ^ xs[j], xs[i] ^ xs[j]));
      }
      const y = ys[i];
      for (let b = 0; b < len; b++) out[b] ^= mul(w, y[b]);
    }
    return out;
  }

  // ---- Parts ----
  async function encodePart(setCode, k, n, x, share) {
    const head = new Uint8Array([VERSION, setCode[0], setCode[1], setCode[2], k, n, x]);
    const body = concat(head, share);
    const bytes = concat(body, await sha4(body));
    return PREFIX + "-" + group(toBase32(bytes));
  }

  function setLabel(setCode) {
    return toBase32(setCode).slice(0, 4);
  }

  // Reads one part. Returns { ok: true, part } or { ok: false, reason }.
  async function decodePart(text) {
    let s = cleanChars(String(text).replace(/[\s\-_.]+/g, ""));
    if (!s.startsWith(PREFIX)) return { ok: false, reason: "This isn't a Splitter part. Parts start with SP1." };
    s = s.slice(PREFIX.length);
    let bytes;
    try { bytes = fromBase32(s); }
    catch (e) { return { ok: false, reason: "This part has a character that can't be in a part. Check it was copied correctly." }; }
    if (bytes.length < 7 + 32 + 4) return { ok: false, reason: "This part is too short. Some of it may be missing." };
    const body = bytes.slice(0, bytes.length - 4);
    if (!same(await sha4(body), bytes.slice(bytes.length - 4))) {
      return { ok: false, reason: "This part doesn't check out. A character may have been copied wrongly or left out." };
    }
    if (body[0] !== VERSION) return { ok: false, reason: "This part was made by a newer version of Splitter." };
    const k = body[4], n = body[5], x = body[6];
    if (k < 2 || n < k || n > 255 || x < 1 || x > n) return { ok: false, reason: "This part's numbers don't make sense." };
    const share = body.slice(7);
    if (share.length % 16 !== 0) return { ok: false, reason: "This part is the wrong length. Some of it may be missing." };
    const setCode = body.slice(1, 4);
    return { ok: true, part: { set: setLabel(setCode), setCode, k, n, x, share, text: PREFIX + "-" + group(toBase32(bytes)) } };
  }

  // Reads every part written in a piece of text. A part may run over several lines, with
  // or without dashes and with blank lines between, as when it's typed from paper.
  // Returns [{ ok, part } or { ok: false, reason }], one for each part found.
  const START = /(^|[^0-9A-Za-z-])(SP[1IL][\s-]*0)/gi;
  const BODY = /^[0-9A-Za-z\s-]*/;
  async function readParts(text) {
    const lines = String(text).split(/\r?\n/);
    const results = [];
    for (let i = 0; i < lines.length; i++) {
      START.lastIndex = 0;
      const starts = [];
      let m;
      while ((m = START.exec(lines[i]))) starts.push(m.index + m[1].length);
      for (let s = 0; s < starts.length; s++) {
        const last = s === starts.length - 1;
        const first = lines[i].slice(starts[s], last ? undefined : starts[s + 1]);
        const head = first.match(BODY)[0];
        const tries = [head];
        // Following lines carry on the part while they hold nothing but part characters.
        if (last && head.length === first.trimEnd().length) {
          let joined = head;
          for (let j = i + 1; j < lines.length && j < i + 40; j++) {
            const t = lines[j].trim();
            START.lastIndex = 0;
            if (START.test(t)) break;
            if (!t) continue;
            if (BODY.exec(t)[0].length !== t.length) break;
            joined += "-" + t;
            tries.push(joined);
          }
        }
        let found = null, lastErr = null;
        for (const t of tries) {
          const r = await decodePart(t);
          if (r.ok) { found = r; break; }
          lastErr = r;
        }
        results.push(found || lastErr);
      }
    }
    return results;
  }

  // ---- Public API ----
  async function split(secretText, k, n) {
    const secret = new TextEncoder().encode(secretText);
    if (secret.length === 0) throw new Error("Type the secret you want to split.");
    if (secret.length > MAX_SECRET) throw new Error("That's too long. Splitter takes up to " + MAX_SECRET + " characters.");
    if (!(Number.isInteger(k) && Number.isInteger(n) && k >= 2 && n >= k && n <= MAX_PARTS)) throw new Error("Choose between 2 and " + MAX_PARTS + " parts, and at least 2 needed.");
    const payload = await makePayload(secret);
    const shares = splitBytes(payload, k, n);
    const setCode = randomBytes(3);
    const parts = [];
    for (let x = 1; x <= n; x++) parts.push(await encodePart(setCode, k, n, x, shares[x - 1]));
    payload.fill(0);
    return { set: setLabel(setCode), k, n, parts };
  }

  // parts: decoded parts. Returns { ok, secret?, reason?, mismatched? }.
  async function combine(parts) {
    if (!parts.length) return { ok: false, reason: "Add some parts first." };
    const first = parts[0];
    for (const p of parts) {
      if (p.set !== first.set || p.k !== first.k || p.n !== first.n || p.share.length !== first.share.length) {
        return { ok: false, reason: "These parts come from different splits. Only use parts with the same set code." };
      }
    }
    const byX = new Map();
    for (const p of parts) byX.set(p.x, p);
    const uniq = [...byX.values()].sort((a, b) => a.x - b.x);
    if (uniq.length < first.k) return { ok: false, reason: "need-more", have: uniq.length, need: first.k };
    const use = uniq.slice(0, first.k);
    const payload = interpolate(use.map((p) => p.x), use.map((p) => p.share), 0);
    const secret = await readPayload(payload);
    if (!secret) return { ok: false, reason: "These parts don't rebuild a secret. One of them may have been changed, or they may not belong together." };
    // Any extra parts must sit on the same polynomials.
    const mismatched = [];
    for (const p of uniq.slice(first.k)) {
      const expect = interpolate(use.map((q) => q.x), use.map((q) => q.share), p.x);
      if (!same(expect, p.share)) mismatched.push(p.x);
    }
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(secret); }
    catch (e) { return { ok: false, reason: "The rebuilt secret isn't readable text." }; }
    return { ok: true, secret: text, mismatched };
  }

  // Rebuilds the secret from every group of k parts, to check a split before it's handed out.
  async function checkAll(secretText, parts) {
    const decoded = [];
    for (const t of parts) {
      const r = await decodePart(t);
      if (!r.ok) return { ok: false, groups: 0 };
      decoded.push(r.part);
    }
    const k = decoded[0].k;
    let groups = 0;
    const pick = [];
    async function walk(start) {
      if (pick.length === k) {
        const r = await combine(pick.map((i) => decoded[i]));
        if (!r.ok || r.secret !== secretText) return false;
        groups++;
        return true;
      }
      for (let i = start; i < decoded.length; i++) {
        pick.push(i);
        const ok = await walk(i + 1);
        pick.pop();
        if (!ok) return false;
      }
      return true;
    }
    const ok = await walk(0);
    return { ok, groups };
  }

  root.Shamir = Object.freeze({
    split, combine, decodePart, readParts, checkAll, MAX_PARTS, MAX_SECRET,
    _internal: { mul, div, splitBytes, interpolate, toBase32, fromBase32, makePayload, readPayload, encodePart },
  });
})(typeof window !== "undefined" ? window : globalThis);
