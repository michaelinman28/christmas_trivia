/* The Christmas Trivia Show — game logic. No build step, no server, no database. */
(function () {
  "use strict";

  // ---------- Helpers ----------
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function el(tag, props, kids) {
    const node = document.createElement(tag);
    if (props) {
      for (const k in props) {
        if (k === "class") node.className = props[k];
        else if (k === "text") node.textContent = props[k];
        else if (k === "style") node.setAttribute("style", props[k]);
        else if (k.slice(0, 2) === "on") node.addEventListener(k.slice(2), props[k]);
        else if (props[k] !== false && props[k] != null) node.setAttribute(k, props[k] === true ? "" : props[k]);
      }
    }
    [].concat(kids || []).forEach(function (kid) {
      if (kid == null) return;
      node.appendChild(typeof kid === "string" ? document.createTextNode(kid) : kid);
    });
    return node;
  }

  function shuffle(list) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  const store = {
    get: function (key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw == null ? fallback : JSON.parse(raw);
      } catch (e) { return fallback; }
    },
    set: function (key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage unavailable */ }
    },
    del: function (key) {
      try { localStorage.removeItem(key); } catch (e) { /* storage unavailable */ }
    }
  };

  const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");

  // ---------- Question bank ----------
  const CATS = window.CATEGORIES;
  const LEVELS = [
    { d: 1, name: "Easy", pts: 100 },
    { d: 2, name: "Medium", pts: 200 },
    { d: 3, name: "Hard", pts: 300 }
  ];
  const FINAL_POINTS = 500;
  const TEAM_COLORS = ["#e9b949", "#6fc3df", "#f08a7b", "#9bd67a", "#c9a2f2", "#f5a25d"];
  const TEAM_NAMES = ["Team Holly", "Team Tinsel", "Team Comet", "Team Jingle", "Team Frost", "Team Cocoa"];

  const catName = id => (CATS.find(c => c.id === id) || { name: id }).name;
  const levelOf = d => LEVELS[d - 1];
  const qKey = q => String(q.q).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

  function qHash(q) {
    const s = qKey(q);
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }

  // Returns a clean question object, or a string saying what is wrong with it.
  function cleanQuestion(raw) {
    if (!raw || typeof raw !== "object") return "not a question object";
    const cat = String(raw.cat || raw.category || "").trim().toLowerCase();
    if (!CATS.some(c => c.id === cat)) return "unknown category \"" + cat + "\"";
    const d = Number(raw.d || raw.level || raw.difficulty);
    if ([1, 2, 3].indexOf(d) < 0) return "level must be 1, 2 or 3";
    const q = String(raw.q || raw.question || "").trim();
    if (q.length < 8 || q.length > 300) return "question text is missing or too long";
    const a = Array.isArray(raw.a) ? raw.a : raw.answers;
    if (!Array.isArray(a) || a.length !== 4) return "needs exactly four answers";
    const answers = a.map(x => String(x == null ? "" : x).trim());
    if (answers.some(x => !x || x.length > 140)) return "an answer is empty or too long";
    if (new Set(answers.map(x => x.toLowerCase())).size !== 4) return "answers must all be different";
    const fact = String(raw.fact || "").trim().slice(0, 320);
    return { cat: cat, d: d, q: q, a: answers, fact: fact };
  }

  const CORE = [];
  let PACKS = [];
  let CUSTOM = [];
  let BANK = [];

  function rebuildBank() {
    const seenKeys = new Set();
    BANK = [];
    [CORE, PACKS, CUSTOM].forEach(function (group) {
      group.forEach(function (q) {
        const k = qKey(q);
        if (seenKeys.has(k)) return;
        seenKeys.add(k);
        BANK.push(q);
      });
    });
  }

  (window.QUESTIONS || []).forEach(function (raw) {
    const q = cleanQuestion(raw);
    if (typeof q === "object") CORE.push(q);
  });
  (store.get("xt.custom", []) || []).forEach(function (raw) {
    const q = cleanQuestion(raw);
    if (typeof q === "object") CUSTOM.push(q);
  });
  rebuildBank();

  // Extra packs live in /packs and are listed in packs/index.json. They load in the
  // background; if they cannot be fetched the game simply plays with the built-in set.
  function loadPacks() {
    if (!window.fetch || location.protocol === "file:") return;
    fetch("packs/index.json", { cache: "no-cache" })
      .then(r => (r.ok ? r.json() : []))
      .then(function (files) {
        return Promise.all((Array.isArray(files) ? files : []).map(function (file) {
          return fetch("packs/" + encodeURIComponent(file), { cache: "no-cache" })
            .then(r => (r.ok ? r.json() : null))
            .catch(() => null);
        }));
      })
      .then(function (packs) {
        packs.forEach(function (pack) {
          const list = Array.isArray(pack) ? pack : pack && pack.questions;
          (list || []).forEach(function (raw) {
            const q = cleanQuestion(raw);
            if (typeof q === "object") PACKS.push(q);
          });
        });
        rebuildBank();
        refreshCounts();
      })
      .catch(function () { /* play with what we have */ });
  }

  // Questions already played on this device are held back until the rest run out.
  let seen = new Set(store.get("xt.seen", []));
  function markSeen(q) {
    seen.add(qHash(q));
    if (seen.size > BANK.length * 0.85) seen = new Set();
    store.set("xt.seen", Array.from(seen));
  }
  function pick(pool, n) {
    const mixed = shuffle(pool);
    const fresh = mixed.filter(q => !seen.has(qHash(q)));
    const stale = mixed.filter(q => seen.has(qHash(q)));
    return fresh.concat(stale).slice(0, n);
  }

  // ---------- Sound ----------
  let muted = !!store.get("xt.muted", false);
  let audio = null;
  function tone(freq, at, dur, type, vol) {
    if (muted) return;
    try {
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === "suspended") audio.resume();
      const t = audio.currentTime + at;
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = type || "sine";
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(vol || 0.14, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain).connect(audio.destination);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    } catch (e) { /* no audio available */ }
  }
  const sfx = {
    pick: () => { tone(660, 0, 0.09, "triangle"); tone(990, 0.07, 0.12, "triangle"); },
    correct: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.09, 0.22, "triangle")),
    wrong: () => { tone(196, 0, 0.25, "sawtooth", 0.08); tone(147, 0.18, 0.4, "sawtooth", 0.08); },
    tick: () => tone(880, 0, 0.05, "square", 0.04),
    double: () => [784, 988, 1175, 1568, 1175, 1568].forEach((f, i) => tone(f, i * 0.08, 0.18, "triangle")),
    fanfare: () => [523, 523, 523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.13, i === 7 ? 0.7 : 0.16, "triangle", 0.16))
  };
  function paintSoundBtn() {
    const btn = $("#sound-btn");
    btn.textContent = muted ? "Sound off" : "Sound on";
    btn.setAttribute("aria-pressed", String(!muted));
  }

  // ---------- Snow and confetti ----------
  const sky = (function () {
    const canvas = $("#sky");
    const ctx = canvas.getContext("2d");
    const still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0, h = 0, flakes = [], bits = [], running = false;

    function resize() {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = w * ratio; canvas.height = h * ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const count = Math.round(Math.min(110, Math.max(35, w / 14)));
      flakes = [];
      for (let i = 0; i < count; i++) {
        flakes.push({
          x: Math.random() * w, y: Math.random() * h,
          r: 1 + Math.random() * 2.6, v: 0.25 + Math.random() * 0.8,
          sway: Math.random() * Math.PI * 2, o: 0.25 + Math.random() * 0.55
        });
      }
      if (still) draw();
    }

    function draw() {
      ctx.clearRect(0, 0, w, h);
      for (const f of flakes) {
        ctx.globalAlpha = f.o;
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const b of bits) {
        ctx.globalAlpha = Math.min(1, b.life / 40);
        ctx.fillStyle = b.c;
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.rot);
        ctx.fillRect(-b.s / 2, -b.s / 4, b.s, b.s / 2);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }

    function step() {
      for (const f of flakes) {
        f.sway += 0.01;
        f.y += f.v;
        f.x += Math.sin(f.sway) * 0.35;
        if (f.y > h + 5) { f.y = -5; f.x = Math.random() * w; }
      }
      for (const b of bits) {
        b.vy += 0.12; b.x += b.vx; b.y += b.vy; b.vx *= 0.99; b.rot += b.spin; b.life--;
      }
      bits = bits.filter(b => b.life > 0 && b.y < h + 20);
      draw();
      if (!document.hidden) requestAnimationFrame(step); else running = false;
    }

    function start() {
      if (still || running) return;
      running = true;
      requestAnimationFrame(step);
    }

    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", start);
    resize();
    start();

    return {
      confetti: function () {
        if (still) return;
        const colors = ["#e9b949", "#f6dc9a", "#e8534f", "#7fd6a5", "#ffffff"];
        for (let i = 0; i < 160; i++) {
          bits.push({
            x: w / 2 + (Math.random() - 0.5) * w * 0.5, y: h * 0.3,
            vx: (Math.random() - 0.5) * 14, vy: -4 - Math.random() * 9,
            s: 6 + Math.random() * 8, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 0.4,
            c: colors[i % colors.length], life: 150 + Math.random() * 80
          });
        }
        start();
      }
    };
  })();

  // ---------- Screens ----------
  let current = "home";
  let S = null; // the game in progress

  function show(name) {
    stopTimer();
    current = name;
    document.body.setAttribute("data-screen", name);
    $$(".screen").forEach(s => s.classList.toggle("is-active", s.id === "screen-" + name));
    $(".shell").classList.toggle("is-wide", name === "board");
    window.scrollTo(0, 0);
    if (name === "home") paintHome();
    if (name === "packs") paintPacks();
  }

  // ---------- Timer ----------
  let timerRaf = null, timerEnd = 0, timerTotal = 0;
  function startTimer(seconds, onExpire) {
    const box = $("#timer"), bar = $("#timer-bar"), num = $("#timer-num");
    box.hidden = false;
    box.classList.remove("is-low");
    timerTotal = seconds * 1000;
    timerEnd = performance.now() + timerTotal;
    let lastShown = null;
    (function frame() {
      const left = timerEnd - performance.now();
      const secs = Math.max(0, Math.ceil(left / 1000));
      bar.style.transform = "scaleX(" + Math.max(0, left / timerTotal) + ")";
      if (secs !== lastShown) {
        num.textContent = secs;
        if (secs <= 5) { box.classList.add("is-low"); if (secs > 0) sfx.tick(); }
        lastShown = secs;
      }
      if (left <= 0) { timerRaf = null; onExpire(); return; }
      timerRaf = requestAnimationFrame(frame);
    })();
  }
  function stopTimer() {
    if (timerRaf == null) return 0;
    cancelAnimationFrame(timerRaf);
    timerRaf = null;
    return Math.max(0, (timerEnd - performance.now()) / timerTotal);
  }

  // ---------- Asking a question ----------
  let ask = null;
  const LETTERS = ["A", "B", "C", "D"];
  const CHEERS = ["Correct!", "That's right!", "Yes! Nicely done.", "Straight onto the nice list."];

  function renderAnswers(box, q, order, onPick) {
    box.innerHTML = "";
    order.forEach(function (src, i) {
      const tag = onPick ? "button" : "div";
      box.appendChild(el(tag, {
        class: "answer", type: onPick ? "button" : null, "data-src": src,
        onclick: onPick ? () => onPick(i) : null
      }, [el("span", { class: "answer-key", text: LETTERS[i] }), el("span", { text: q.a[src] })]));
    });
  }

  // opts: q, points, hudLeft (node or text), hudRight, color, double, timer, canFlip, speedBonus, onDone(correct, bonus)
  function askQuestion(opts) {
    const q = opts.q;
    const lv = levelOf(q.d);
    ask = { opts: opts, order: shuffle([0, 1, 2, 3]), answered: false, correct: false, bonus: 0 };
    show("question");

    const hudLeft = $("#hud-left");
    hudLeft.innerHTML = "";
    hudLeft.appendChild(typeof opts.hudLeft === "string" ? document.createTextNode(opts.hudLeft) : opts.hudLeft);
    hudLeft.style.setProperty("--team", opts.color || "");
    $("#hud-right").textContent = opts.hudRight || "";
    $("#q-double").hidden = !opts.double;
    $("#q-category").textContent = catName(q.cat);
    $("#q-level").textContent = lv.name;
    $("#q-points").textContent = opts.points + " points";
    $("#q-text").textContent = q.q;
    $("#feedback").hidden = true;
    $("#timer").hidden = true;
    renderAnswers($("#answers"), q, ask.order, answer);
    $("#q-text").focus({ preventScroll: true });

    if (opts.double) sfx.double(); else sfx.pick();
    if (opts.timer) startTimer(opts.timer, () => answer(-1));
  }

  function paintVerdict() {
    const o = ask.opts;
    const title = $("#feedback-title");
    const right = o.q.a[0];
    let text;
    if (ask.correct) {
      text = ask.timedOut || ask.pickedWrong ? "Counted as correct." : CHEERS[Math.floor(Math.random() * CHEERS.length)];
      text += " +" + (o.points + ask.bonus) + (o.who ? " for " + o.who : "");
      if (ask.bonus) text += " (includes " + ask.bonus + " for speed)";
    } else if (ask.timedOut) {
      text = "Time's up! The answer is " + right + ".";
    } else if (ask.pickedWrong) {
      text = "Not this time. The answer is " + right + ".";
    } else {
      text = "Counted as wrong. No points.";
    }
    title.textContent = text;
    title.className = "feedback-title " + (ask.correct ? "is-good" : "is-bad");
    const flip = $("#flip-btn");
    flip.hidden = !o.canFlip;
    flip.textContent = ask.correct ? "Host: count it as wrong instead" : "Host: count it as correct instead";
  }

  function answer(i) {
    if (!ask || ask.answered) return;
    ask.answered = true;
    const left = stopTimer();
    const o = ask.opts;
    const picked = i < 0 ? -1 : ask.order[i];
    ask.correct = picked === 0;
    ask.timedOut = i < 0;
    ask.pickedWrong = i >= 0 && picked !== 0;
    ask.bonus = ask.correct && o.speedBonus && o.timer ? Math.round(left * 50 / 5) * 5 : 0;

    $$("#answers .answer").forEach(function (btn, idx) {
      btn.disabled = true;
      const src = Number(btn.getAttribute("data-src"));
      if (src === 0) btn.classList.add("is-correct");
      else if (idx === i) btn.classList.add("is-wrong");
      else btn.classList.add("is-dim");
    });

    if (ask.correct) sfx.correct(); else sfx.wrong();
    markSeen(o.q);
    $("#feedback-fact").textContent = o.q.fact || "";
    $("#next-btn").textContent = o.nextLabel || "Continue";
    paintVerdict();
    $("#feedback").hidden = false;
    $("#next-btn").focus({ preventScroll: true });
    $("#feedback").scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  $("#flip-btn").addEventListener("click", function () {
    if (!ask || !ask.answered) return;
    ask.correct = !ask.correct;
    ask.bonus = 0;
    paintVerdict();
  });

  $("#next-btn").addEventListener("click", function () {
    if (!ask || !ask.answered) return;
    const done = ask;
    ask = null;
    done.opts.onDone(done.correct, done.bonus);
  });

  document.addEventListener("keydown", function (ev) {
    if (current !== "question" || !ask || ask.answered) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const k = ev.key.toLowerCase();
    const idx = "1234".indexOf(k) >= 0 ? "1234".indexOf(k) : "abcd".indexOf(k);
    if (k.length === 1 && idx >= 0) { ev.preventDefault(); answer(idx); }
  });

  // ---------- Setup forms ----------
  function buildChips() {
    $$('[data-chips="categories"]').forEach(function (box) {
      CATS.forEach(function (c) {
        box.appendChild(el("label", null, [
          el("input", { type: "checkbox", name: "cat", value: c.id, checked: true }),
          el("span", { text: c.name })
        ]));
      });
    });
    $$('[data-chips="levels"]').forEach(function (box) {
      LEVELS.forEach(function (l) {
        box.appendChild(el("label", null, [
          el("input", { type: "checkbox", name: "level", value: l.d, checked: true }),
          el("span", null, [l.name + " ", el("small", { text: l.pts + " pts" })])
        ]));
      });
    });
  }

  function readForm(form) {
    const checked = name => $$('input[name="' + name + '"]:checked', form).map(i => i.value);
    return {
      cats: checked("cat"),
      levels: checked("level").map(Number),
      perLevel: Number(checked("perLevel")[0] || 2),
      count: Number(checked("count")[0] || 10),
      timer: Number(checked("timer")[0] || 0),
      final: !!(form.elements.final && form.elements.final.checked)
    };
  }

  const poolFor = (cats, levels) => BANK.filter(q => cats.indexOf(q.cat) >= 0 && levels.indexOf(q.d) >= 0);

  // Teams
  let teamCount = 2;
  function paintTeams() {
    const saved = store.get("xt.teams", []);
    const list = $("#team-list");
    const existing = $$("input", list).map(i => i.value);
    list.innerHTML = "";
    for (let i = 0; i < teamCount; i++) {
      list.appendChild(el("div", { class: "team-field" }, [
        el("span", { class: "team-dot", style: "background:" + TEAM_COLORS[i] }),
        el("input", {
          type: "text", maxlength: 24, "aria-label": "Team " + (i + 1) + " name",
          value: existing[i] != null ? existing[i] : (saved[i] || TEAM_NAMES[i])
        })
      ]));
    }
    $("#add-team").disabled = teamCount >= 6;
    $("#remove-team").disabled = teamCount <= 1;
  }
  $("#add-team").addEventListener("click", () => { if (teamCount < 6) { teamCount++; paintTeams(); } });
  $("#remove-team").addEventListener("click", () => { if (teamCount > 1) { teamCount--; paintTeams(); } });

  function summarizeShow() {
    const f = readForm($("#show-form"));
    let tiles = 0;
    f.cats.forEach(c => f.levels.forEach(l => { tiles += Math.min(f.perLevel, poolFor([c], [l]).length); }));
    $("[data-summary]", $("#show-form")).textContent = tiles
      ? plural(tiles, "question") + " on the board" + (f.final ? ", plus the final round" : "")
      : "";
    return tiles;
  }
  function summarizeQuiz() {
    const f = readForm($("#quiz-form"));
    const have = poolFor(f.cats, f.levels).length;
    $("[data-summary]", $("#quiz-form")).textContent = !have ? ""
      : have < f.count ? "Only " + plural(have, "question") + " match, so the quiz will be that long"
        : plural(have, "question") + " to draw from";
    return have;
  }
  function refreshCounts() {
    summarizeShow();
    summarizeQuiz();
    const extra = BANK.length - CORE.length;
    $("#bank-note").textContent = plural(BANK.length, "question") + " in the bank" +
      (extra > 0 ? ", including " + extra + " from add-on packs" : "") +
      ". Questions you have already played are held back until the rest run out.";
  }
  $("#show-form").addEventListener("change", summarizeShow);
  $("#quiz-form").addEventListener("change", summarizeQuiz);

  function formError(form, msg) {
    $("[data-note]", form).textContent = msg || "";
    return !msg;
  }

  // ---------- Game Show ----------
  let lastShow = null;

  function startShow(cfg) {
    lastShow = cfg;
    const cells = {};
    const used = new Set();
    cfg.cats.forEach(function (c) {
      cfg.levels.forEach(function (l) {
        cells[c + l] = pick(poolFor([c], [l]), cfg.perLevel);
        cells[c + l].forEach(q => used.add(qKey(q)));
      });
    });
    const tiles = [];
    cfg.levels.slice().sort().forEach(function (l) {
      for (let k = 0; k < cfg.perLevel; k++) {
        cfg.cats.forEach(function (c) {
          const q = cells[c + l][k] || null;
          tiles.push({ cat: c, d: l, q: q, done: !q, right: null, by: null, double: false });
        });
      }
    });
    const live = tiles.filter(t => t.q);
    if (live.length > 3) live[Math.floor(Math.random() * live.length)].double = true;

    let finalQ = null;
    if (cfg.final) {
      const spare = q => !used.has(qKey(q));
      finalQ = pick(poolFor(cfg.cats, [3]).filter(spare), 1)[0] || pick(BANK.filter(spare), 1)[0] || null;
    }

    S = {
      mode: "show",
      teams: cfg.teams.map((name, i) => ({ name: name, color: TEAM_COLORS[i], score: 0, right: 0, asked: 0 })),
      turn: 0, timer: cfg.timer, cats: cfg.cats, tiles: tiles, finalQ: finalQ, phase: "board", cfg: cfg
    };
    saveGame();
    showBoard();
  }

  function saveGame() {
    if (S && S.mode === "show") store.set("xt.game", S);
  }

  function paintScoreboard() {
    const box = $("#scoreboard");
    box.innerHTML = "";
    S.teams.forEach(function (t, i) {
      box.appendChild(el("div", {
        class: "score-chip" + (i === S.turn && S.phase === "board" ? " is-turn" : ""),
        style: "--team:" + t.color
      }, [el("span", { class: "score-name", text: t.name }), el("span", { class: "score-pts", text: String(t.score) })]));
    });
  }

  function showBoard() {
    S.phase = "board";
    show("board");
    paintScoreboard();
    const team = S.teams[S.turn];
    const banner = $("#turn-banner");
    banner.innerHTML = "";
    banner.style.setProperty("--team", team.color);
    banner.appendChild(el("b", { text: team.name }));
    banner.appendChild(document.createTextNode(S.teams.length > 1 ? ", you're up. Pick a category and a level." : ", pick a category and a level."));

    const board = $("#board");
    board.innerHTML = "";
    board.style.setProperty("--cols", S.cats.length);
    board.style.setProperty("--rows", Math.round(S.tiles.length / S.cats.length));
    S.cats.forEach(function (c) {
      const cat = CATS.find(x => x.id === c) || { name: c };
      board.appendChild(el("div", { class: "board-head", role: "columnheader", "aria-label": cat.name }, [
        el("span", { class: "full", text: cat.name }), el("span", { class: "short", text: cat.short || cat.name })
      ]));
    });
    S.tiles.forEach(function (t, i) {
      const lv = levelOf(t.d);
      if (t.done) {
        const by = t.by != null ? S.teams[t.by] : null;
        board.appendChild(el("div", {
          class: "tile is-done" + (t.right ? " is-right" : ""),
          style: by ? "--team:" + by.color : null,
          "aria-label": catName(t.cat) + ", " + lv.name + ", already played"
        }, t.q ? [
          el("span", { class: "tile-pts", text: t.right ? "\u2713" : "\u2715" }),
          el("span", { class: "tile-level", text: t.right && by ? by.name : "" })
        ] : []));
      } else {
        board.appendChild(el("button", {
          class: "tile", type: "button",
          "aria-label": catName(t.cat) + ", " + lv.name + ", " + lv.pts + " points",
          onclick: () => openTile(i)
        }, [el("span", { class: "tile-pts", text: String(lv.pts) }), el("span", { class: "tile-level", text: lv.name })]));
      }
    });
    const left = S.tiles.filter(t => !t.done).length;
    $("#board-left").textContent = plural(left, "question") + " left" + (S.finalQ ? ", then the final round" : "");
    banner.focus({ preventScroll: true });
  }

  function openTile(i) {
    const t = S.tiles[i];
    if (!t || t.done) return;
    const team = S.teams[S.turn];
    const pts = levelOf(t.d).pts * (t.double ? 2 : 1);
    const left = S.tiles.filter(x => !x.done).length;
    askQuestion({
      q: t.q, points: pts, double: t.double, timer: S.timer, canFlip: true,
      who: team.name, color: team.color,
      hudLeft: el("span", null, [el("b", { text: team.name }), " to answer"]),
      hudRight: team.score + " pts",
      nextLabel: left > 1 ? "Back to the board" : S.finalQ ? "On to the final round" : "See the final scores",
      onDone: function (correct) {
        t.done = true; t.right = correct; t.by = S.turn;
        team.asked++;
        if (correct) { team.score += pts; team.right++; }
        S.turn = (S.turn + 1) % S.teams.length;
        afterTile();
      }
    });
  }

  function afterTile() {
    if (S.tiles.some(t => !t.done)) { saveGame(); showBoard(); }
    else if (S.finalQ) showFinal();
    else showResults();
  }

  $("#end-btn").addEventListener("click", function () {
    if (!S) return;
    if (window.confirm("End the game now and go to the scores?")) {
      if (S.finalQ && window.confirm("Play the final round first?")) showFinal(); else showResults();
    }
  });

  // Final round
  function standingsRows(withAwards) {
    const max = Math.max.apply(null, S.teams.map(t => t.score));
    return S.teams.slice().sort((a, b) => b.score - a.score).map(function (t, i, all) {
      const pos = all.findIndex(x => x.score === t.score) + 1;
      return el("div", {
        class: "rank-row" + (withAwards && t.score === max ? " is-winner" : ""),
        style: "--team:" + t.color
      }, [
        el("span", { class: "rank-pos", text: String(pos) }),
        el("span", { class: "rank-name" }, [t.name, withAwards ? el("small", { text: t.right + " of " + t.asked + " answered correctly" }) : null]),
        el("span", { class: "rank-pts", text: String(t.score) })
      ]);
    });
  }

  function showFinal() {
    S.phase = "final";
    saveGame();
    show("final");
    $("#final-intro").hidden = false;
    $("#final-question").hidden = true;
    const box = $("#final-standings");
    box.innerHTML = "";
    standingsRows(false).forEach(r => box.appendChild(r));
    sfx.double();
    $("#final-show").focus({ preventScroll: true });
  }

  $("#final-show").addEventListener("click", function () {
    const q = S.finalQ;
    $("#final-intro").hidden = true;
    $("#final-question").hidden = false;
    $("#final-category").textContent = catName(q.cat);
    $("#final-text").textContent = q.q;
    $("#final-reveal").hidden = false;
    $("#final-score").hidden = true;
    renderAnswers($("#final-answers"), q, shuffle([0, 1, 2, 3]), null);
    sfx.pick();
    $("#final-text").focus({ preventScroll: true });
  });

  $("#final-reveal").addEventListener("click", function () {
    const q = S.finalQ;
    $$("#final-answers .answer").forEach(function (a) {
      a.classList.add(a.getAttribute("data-src") === "0" ? "is-correct" : "is-dim");
    });
    markSeen(q);
    sfx.correct();
    $("#final-reveal").hidden = true;
    $("#final-fact").textContent = "The answer is " + q.a[0] + ". " + (q.fact || "");
    const box = $("#final-teams");
    box.innerHTML = "";
    S.teams.forEach(function (t, i) {
      box.appendChild(el("label", null, [el("input", { type: "checkbox", value: i }), el("span", { text: t.name })]));
    });
    $("#final-score").hidden = false;
    $("#final-score").scrollIntoView({ block: "nearest", behavior: "smooth" });
  });

  $("#final-done").addEventListener("click", function () {
    $$("#final-teams input").forEach(function (box) {
      const t = S.teams[Number(box.value)];
      t.asked++;
      if (box.checked) { t.score += FINAL_POINTS; t.right++; }
    });
    showResults();
  });

  // ---------- Quick Quiz ----------
  let lastQuiz = null;

  function startQuiz(cfg) {
    lastQuiz = cfg;
    const queue = pick(poolFor(cfg.cats, cfg.levels), cfg.count).sort((a, b) => a.d - b.d);
    S = { mode: "quiz", queue: queue, idx: 0, score: 0, right: 0, streak: 0, bestStreak: 0, timer: cfg.timer };
    nextQuizQuestion();
  }

  function nextQuizQuestion() {
    const q = S.queue[S.idx];
    const last = S.idx === S.queue.length - 1;
    askQuestion({
      q: q, points: levelOf(q.d).pts, timer: S.timer, speedBonus: true,
      hudLeft: "Question " + (S.idx + 1) + " of " + S.queue.length + (S.streak > 1 ? " \u00b7 " + S.streak + " in a row" : ""),
      hudRight: S.score + " pts",
      nextLabel: last ? "See how you did" : "Next question",
      onDone: function (correct, bonus) {
        if (correct) {
          S.score += levelOf(q.d).pts + bonus; S.right++; S.streak++;
          S.bestStreak = Math.max(S.bestStreak, S.streak);
        } else S.streak = 0;
        S.idx++;
        if (S.idx < S.queue.length) nextQuizQuestion(); else showResults();
      }
    });
  }

  // ---------- Results ----------
  function showResults() {
    const body = $("#results-body");
    body.innerHTML = "";
    let celebrate = true;

    if (S.mode === "show") {
      store.del("xt.game");
      const max = Math.max.apply(null, S.teams.map(t => t.score));
      const winners = S.teams.filter(t => t.score === max);
      $("#results-eyebrow").textContent = "That's the show";
      if (S.teams.length === 1) {
        $("#results-title").textContent = max + " points";
        $("#results-lede").textContent = S.teams[0].name + " answered " + S.teams[0].right + " of " + S.teams[0].asked + " correctly.";
      } else if (winners.length === 1) {
        $("#results-title").textContent = winners[0].name + " wins!";
        $("#results-lede").textContent = "Champions of Christmas trivia, with " + max + " points and a full year of bragging rights.";
      } else {
        $("#results-title").textContent = "It's a tie!";
        $("#results-lede").textContent = winners.map(t => t.name).join(" and ") + " share the crown with " + max + " points each.";
      }
      standingsRows(true).forEach(r => body.appendChild(r));
    } else {
      const total = S.queue.length;
      const pct = total ? S.right / total : 0;
      const best = store.get("xt.best", 0);
      const isBest = S.score > best;
      if (isBest) store.set("xt.best", S.score);
      celebrate = pct >= 0.5;
      $("#results-eyebrow").textContent = "Quiz complete";
      $("#results-title").textContent =
        pct === 1 ? "A perfect sleigh ride!" :
          pct >= 0.8 ? "Top of the nice list" :
            pct >= 0.5 ? "Merry and bright" : "A lump of coal, this time";
      $("#results-lede").textContent = "You answered " + S.right + " of " + total + " correctly.";
      body.appendChild(el("div", { class: "stats" }, [
        el("div", { class: "stat" }, [el("b", { text: String(S.score) }), el("span", { text: "points" })]),
        el("div", { class: "stat" }, [el("b", { text: S.right + "/" + total }), el("span", { text: "correct" })]),
        el("div", { class: "stat" }, [el("b", { text: String(S.bestStreak) }), el("span", { text: "best streak" })])
      ]));
      body.appendChild(el("p", {
        class: "results-note",
        text: isBest && S.score > 0 ? "That is a new best score on this device." : "Best score on this device: " + Math.max(best, S.score) + "."
      }));
    }

    S.phase = "results";
    show("results");
    if (celebrate) { sfx.fanfare(); sky.confetti(); setTimeout(sky.confetti, 700); }
    $("#results-title").focus({ preventScroll: true });
  }

  $("#again-btn").addEventListener("click", function () {
    if (S && S.mode === "show" && (S.cfg || lastShow)) startShow(S.cfg || lastShow);
    else if (S && S.mode === "quiz" && lastQuiz) startQuiz(lastQuiz);
    else show(S && S.mode === "show" ? "setup-show" : "setup-quiz");
  });
  $("#newgame-btn").addEventListener("click", () => { S = null; show("home"); });

  // ---------- Home ----------
  function paintHome() {
    const saved = store.get("xt.game", null);
    const ok = saved && saved.mode === "show" && Array.isArray(saved.tiles) && Array.isArray(saved.teams);
    $("#resume").hidden = !ok;
    if (ok) {
      const left = saved.tiles.filter(t => !t.done).length;
      $("#resume-text").textContent = "A show is still in progress: " +
        saved.teams.map(t => t.name + " " + t.score).join(", ") + ". " +
        (left ? plural(left, "question") + " left." : "Only the final round is left.");
    }
    refreshCounts();
  }

  $("#resume-btn").addEventListener("click", function () {
    const saved = store.get("xt.game", null);
    if (!saved) return paintHome();
    S = saved;
    if (S.tiles.some(t => !t.done)) showBoard(); else if (S.finalQ) showFinal(); else showResults();
  });
  $("#discard-btn").addEventListener("click", function () {
    if (window.confirm("Discard the game in progress?")) { store.del("xt.game"); paintHome(); }
  });

  $("#home-btn").addEventListener("click", function () {
    if (current === "home") return;
    if (S && S.mode === "quiz" && current === "question" &&
      !window.confirm("Leave this quiz? Your progress will be lost.")) return;
    ask = null;
    show("home");
  });

  $$("[data-go]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      sfx.pick();
      const target = btn.getAttribute("data-go");
      if (target === "setup-show") paintTeams();
      if (target === "setup-quiz") {
        const best = store.get("xt.best", 0);
        $("#best").textContent = best ? "Best score on this device: " + best + "." : "";
      }
      show(target);
      refreshCounts();
    });
  });

  $("#show-form").addEventListener("submit", function (ev) {
    ev.preventDefault();
    const form = ev.currentTarget;
    const f = readForm(form);
    if (!f.cats.length) return formError(form, "Choose at least one category.");
    if (!f.levels.length) return formError(form, "Choose at least one level.");
    if (!summarizeShow()) return formError(form, "There are no questions for that combination.");
    formError(form, "");
    f.teams = $$("#team-list input").map((i, n) => i.value.trim() || TEAM_NAMES[n]);
    store.set("xt.teams", f.teams);
    startShow(f);
  });

  $("#quiz-form").addEventListener("submit", function (ev) {
    ev.preventDefault();
    const form = ev.currentTarget;
    const f = readForm(form);
    if (!f.cats.length) return formError(form, "Choose at least one category.");
    if (!f.levels.length) return formError(form, "Choose at least one level.");
    if (!summarizeQuiz()) return formError(form, "There are no questions for that combination.");
    formError(form, "");
    startQuiz(f);
  });

  $("#sound-btn").addEventListener("click", function () {
    muted = !muted;
    store.set("xt.muted", muted);
    paintSoundBtn();
    if (!muted) sfx.pick();
  });

  // ---------- Add-on questions (paste from any AI assistant) ----------
  function aiPrompt() {
    return [
      "Write 20 new Christmas trivia questions for a family game show.",
      "",
      "Return ONLY a JSON array, with no commentary and no code fences. Each item must look like this:",
      '{"cat": "movies", "d": 1, "q": "Question text?", "a": ["Correct answer", "Wrong answer", "Wrong answer", "Wrong answer"], "fact": "One short, interesting sentence about the answer."}',
      "",
      "Rules:",
      "- cat is one of: " + CATS.map(c => c.id + " (" + c.name + ")").join(", ") + ". Use all of them, four questions each.",
      "- d is the level: 1 easy (a child could get it), 2 medium, 3 hard. Mix the levels within every category.",
      "- a has exactly four different answers and the FIRST one is the correct one. Keep the wrong answers believable and about the same length as the right one.",
      "- Keep it family friendly. Do not quote song lyrics.",
      "",
      "Accuracy check. Do this for every question before you reply:",
      "1. Verify the correct answer against a reliable source. Search the web if you can; otherwise rely only on facts you are certain of.",
      "2. Confirm that none of the three wrong answers could also be argued to be correct, and that the question has only one right answer.",
      "3. Verify every name, date and number in the fact sentence the same way.",
      "4. Avoid anything disputed, legendary or that changes from year to year, unless the question says \"according to tradition\" or similar.",
      "5. Delete any question that fails a check, and write a replacement that passes. Do not keep a question you are unsure about.",
      "Only after every question has passed, return the JSON array.",
      "",
      "- Do not repeat these questions I already have:",
      BANK.map(q => "  - " + q.q).join("\n")
    ].join("\n");
  }

  function parsePack(text) {
    const start = text.indexOf("["), end = text.lastIndexOf("]");
    if (start < 0 || end <= start) throw new Error("No list of questions found. Paste the whole reply, starting with [ and ending with ].");
    let list;
    try { list = JSON.parse(text.slice(start, end + 1)); }
    catch (e) { throw new Error("That text is not valid JSON, so it could not be read. Ask the assistant to send the JSON array again."); }
    if (!Array.isArray(list)) throw new Error("Expected a list of questions.");
    return list;
  }

  function addCustom(text) {
    const list = parsePack(text);
    const have = new Set(BANK.map(qKey));
    const problems = [];
    let added = 0, dupes = 0;
    list.forEach(function (raw, i) {
      const q = cleanQuestion(raw);
      if (typeof q === "string") { problems.push("Question " + (i + 1) + ": " + q + "."); return; }
      if (have.has(qKey(q))) { dupes++; return; }
      have.add(qKey(q));
      CUSTOM.push(q);
      added++;
    });
    store.set("xt.custom", CUSTOM);
    rebuildBank();
    return { added: added, dupes: dupes, problems: problems };
  }

  function paintPacks() {
    $("#packs-count").textContent = plural(CORE.length + PACKS.length, "question") + " came with the game. " +
      (CUSTOM.length ? plural(CUSTOM.length, "question") + " added on this device." : "None added on this device yet.");
    $("#packs-prompt").value = aiPrompt();
    $("#packs-clear").hidden = !CUSTOM.length;
  }

  $("#packs-copy").addEventListener("click", function () {
    const box = $("#packs-prompt");
    const done = () => { $("#packs-copy").textContent = "Copied"; setTimeout(() => { $("#packs-copy").textContent = "Copy the prompt"; }, 1800); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(box.value).then(done, function () { box.select(); document.execCommand("copy"); done(); });
    } else { box.select(); document.execCommand("copy"); done(); }
  });

  $("#packs-add").addEventListener("click", function () {
    const out = $("#packs-result");
    const text = $("#packs-input").value.trim();
    out.className = "note";
    if (!text) { out.textContent = "Paste the assistant's reply into the box first."; return; }
    try {
      const r = addCustom(text);
      const parts = [r.added ? "Added " + plural(r.added, "new question") + "." : "No new questions were added."];
      if (r.dupes) parts.push(plural(r.dupes, "duplicate") + " skipped.");
      if (r.problems.length) parts.push("Skipped: " + r.problems.slice(0, 4).join(" ") + (r.problems.length > 4 ? " And " + (r.problems.length - 4) + " more." : ""));
      out.textContent = parts.join(" ");
      if (r.added) { out.className = "note is-ok"; $("#packs-input").value = ""; }
      paintPacks();
    } catch (e) { out.textContent = e.message; }
  });

  $("#packs-clear").addEventListener("click", function () {
    if (!window.confirm("Remove the " + plural(CUSTOM.length, "question") + " added on this device?")) return;
    CUSTOM = [];
    store.del("xt.custom");
    rebuildBank();
    $("#packs-result").textContent = "";
    paintPacks();
  });

  // ---------- Go ----------
  buildChips();
  paintTeams();
  paintSoundBtn();
  paintHome();
  loadPacks();
})();
