/*
 * MEDIC'S – Quiz engine (Leitner spaced repetition).
 *
 * Pure logic: no DOM, no storage, no clock of its own (the caller passes `now`).
 * Works in the browser (global `QuizEngine`) and in Node (module.exports) so that
 * it can be tested without any interface.
 *
 * Vocabulary
 *   question  : item of quiz.json (id, theme, type, ...)
 *   progress  : { id, boite, prochaine_revue, nb_reussites, nb_echecs, ... } (one per question)
 *   result    : "correct" | "partial" | "wrong"
 *   dates     : "YYYY-MM-DD" in the device's local time
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.QuizEngine = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const BOX_COUNT = 5;

  /** Every tunable value lives here (and can be overridden by the user's settings). */
  const DEFAULT_SETTINGS = {
    intervalles: [1, 2, 4, 7, 15], // days, boxes 1 to 5
    limiteQuotidienne: 30,
    silenceApresReponseMin: 120, // no notification right after an answer
    fenetreRappelMin: 180, // a reminder may fire up to 3 h after its time
    notifications: { actif: true, heures: ["08:00", "13:00", "19:00"] }
  };

  /* ------------------------------------------------------------------ */
  /* Dates                                                               */
  /* ------------------------------------------------------------------ */

  function pad(n) { return String(n).padStart(2, "0"); }

  /** Local date "YYYY-MM-DD" of a Date. */
  function toDateString(date) {
    return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  }

  /** Date string `days` days after `now` (calendar days, local time). */
  function addDays(now, days) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    date.setDate(date.getDate() + days);
    return toDateString(date);
  }

  /** Whole days between two date strings (b - a). */
  function diffDays(a, b) {
    const [ya, ma, da] = a.split("-").map(Number);
    const [yb, mb, db] = b.split("-").map(Number);
    return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86400000);
  }

  /* ------------------------------------------------------------------ */
  /* Settings                                                            */
  /* ------------------------------------------------------------------ */

  function isTime(value) {
    return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  }

  /** Merges stored settings over the defaults and repairs anything invalid. */
  function normalizeSettings(raw) {
    const base = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    const input = raw && typeof raw === "object" ? raw : {};
    if (Array.isArray(input.intervalles) && input.intervalles.length === BOX_COUNT &&
        input.intervalles.every((n) => Number.isInteger(n) && n >= 1 && n <= 365)) {
      base.intervalles = input.intervalles.slice();
    }
    if (Number.isInteger(input.limiteQuotidienne) && input.limiteQuotidienne >= 1 && input.limiteQuotidienne <= 500) {
      base.limiteQuotidienne = input.limiteQuotidienne;
    }
    if (Number.isInteger(input.silenceApresReponseMin) && input.silenceApresReponseMin >= 0) {
      base.silenceApresReponseMin = input.silenceApresReponseMin;
    }
    if (Number.isInteger(input.fenetreRappelMin) && input.fenetreRappelMin >= 10) {
      base.fenetreRappelMin = input.fenetreRappelMin;
    }
    const notif = input.notifications;
    if (notif && typeof notif === "object") {
      if (typeof notif.actif === "boolean") base.notifications.actif = notif.actif;
      if (Array.isArray(notif.heures)) {
        const hours = Array.from(new Set(notif.heures.filter(isTime))).sort().slice(0, 3);
        if (hours.length >= 1) base.notifications.heures = hours;
      }
    }
    return base;
  }

  /* ------------------------------------------------------------------ */
  /* Quiz file validation                                                */
  /* ------------------------------------------------------------------ */

  const isText = (value) => typeof value === "string" && value.trim() !== "";

  /* ------------------------------------------------------------------ */
  /* "Cartes" format: one idea per card, up to 4 variants of rising      */
  /* difficulty (reconnaissance, association, trou, libre). The variant  */
  /* shown depends on the Leitner box (formats_par_boite).               */
  /* ------------------------------------------------------------------ */

  const VARIANT_ORDER = ["reconnaissance", "association", "trou", "libre"];
  const DEFAULT_FORMATS = { 1: "reconnaissance", 2: "trou", 3: "trou", 4: "libre", 5: "libre" };

  function validateCards(data) {
    const errors = [];
    if (!isText(data.quiz)) errors.push("Le nom du quiz (« quiz ») est manquant.");
    if (typeof data.version !== "number" || !isFinite(data.version)) errors.push("La « version » doit être un nombre.");
    if (data.cartes.length === 0) errors.push("La liste « cartes » est vide.");
    const formats = Object.assign({}, DEFAULT_FORMATS, data.formats_par_boite || {});
    Object.keys(formats).forEach((box) => {
      if (VARIANT_ORDER.indexOf(formats[box]) < 0) errors.push("formats_par_boite : « " + formats[box] + " » n'est pas une variante connue (reconnaissance, association, trou, libre).");
    });
    const seen = new Set();
    const questions = [];
    data.cartes.forEach((c, index) => {
      const where = "Carte n° " + (index + 1) + (c && c.id !== undefined ? " (id " + c.id + ")" : "");
      const fail = (message) => errors.push(where + " : " + message);
      if (!c || typeof c !== "object") { fail("ce n'est pas un objet."); return; }
      if (!Number.isInteger(c.id) || c.id < 0) fail("l'« id » doit être un nombre entier.");
      else if (seen.has(c.id)) fail("cet « id » est déjà utilisé par une autre carte.");
      else seen.add(c.id);
      if (!isText(c.sous_theme) && !isText(data.theme)) fail("le « sous_theme » (ou un « theme » général) est manquant.");
      if (!Number.isInteger(c.difficulte) || c.difficulte < 1 || c.difficulte > 3) fail("la « difficulte » doit valoir 1, 2 ou 3.");
      const variantes = {};
      const r = c.reconnaissance;
      if (r !== undefined) {
        if (r && r.type === "qcm") {
          if (!isText(r.question) || !Array.isArray(r.options) || r.options.length < 2 || !r.options.every(isText)) fail("reconnaissance : « question » et au moins deux « options » sont attendues.");
          else if (!Number.isInteger(r.reponse) || r.reponse < 0 || r.reponse >= r.options.length) fail("reconnaissance : « reponse » doit être le numéro de la bonne option, en commençant à 0 (0 à " + (r.options.length - 1) + ").");
          else variantes.reconnaissance = r;
        } else if (r && r.type === "vrai_faux") {
          if (!isText(r.affirmation) || typeof r.reponse !== "boolean") fail("reconnaissance vrai_faux : « affirmation » et « reponse » (true ou false) sont attendues.");
          else variantes.reconnaissance = r;
        } else fail("reconnaissance : le « type » doit être « qcm » ou « vrai_faux ».");
      }
      if (c.trou !== undefined) {
        const t = c.trou;
        if (!t || !isText(t.texte) || !Array.isArray(t.reponses) || t.reponses.length === 0 || !t.reponses.every(isText)) fail("trou : « texte » et une liste « reponses » non vide sont attendus.");
        else variantes.trou = t;
      }
      if (c.libre !== undefined) {
        const l = c.libre;
        if (!l || !isText(l.question) || !isText(l.reponse_modele)) fail("libre : « question » et « reponse_modele » sont attendues.");
        else if (l.points_cles !== undefined && (!Array.isArray(l.points_cles) || !l.points_cles.every((pt) => pt && isText(pt.idee) && (pt.mots_cles === undefined || (Array.isArray(pt.mots_cles) && pt.mots_cles.every(isText)))))) fail("libre : « points_cles » doit être une liste de { idee, mots_cles }.");
        else variantes.libre = l;
      }
      if (c.association !== undefined) {
        const a = c.association;
        if (!a || !isText(a.consigne) || !Array.isArray(a.paires) || a.paires.length < 2 || !a.paires.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every(isText))) fail("association : « consigne » et au moins 2 « paires » [élément, rôle] sont attendues.");
        else variantes.association = a;
      }
      if (Object.keys(variantes).length === 0) fail("aucune variante utilisable (reconnaissance, association, trou ou libre).");
      const first = variantes.libre ? variantes.libre.question : variantes.reconnaissance
        ? (variantes.reconnaissance.question || variantes.reconnaissance.affirmation)
        : variantes.association ? variantes.association.consigne : variantes.trou ? variantes.trou.texte : "";
      questions.push({
        id: c.id, type: "carte", theme: isText(c.sous_theme) ? c.sous_theme : data.theme, domaine: data.theme || null,
        difficulte: c.difficulte, source: c.source || null, lies: Array.isArray(c.lies) ? c.lies : [],
        a_verifier: c.a_verifier === true, explication: typeof c.explication === "string" ? c.explication : "",
        question: first, formats, variantes
      });
    });
    if (errors.length) return { ok: false, errors, quiz: null };
    return { ok: true, errors: [], quiz: { quiz: data.quiz, version: data.version, questions } };
  }

  /**
   * The concrete question to show for a stored one, according to the Leitner box.
   * A normal question is returned as it is. For a card, the wanted variant is taken from
   * formats_par_boite; if it is missing, the nearest existing variant is used.
   */
  function resolveView(q, box) {
    if (!q || q.type !== "carte") return q;
    const have = VARIANT_ORDER.filter((name) => q.variantes[name]);
    const wanted = (q.formats && q.formats[String(box)]) || DEFAULT_FORMATS[box] || "libre";
    const wi = VARIANT_ORDER.indexOf(wanted);
    const name = have.slice().sort((a, b) => Math.abs(VARIANT_ORDER.indexOf(a) - wi) - Math.abs(VARIANT_ORDER.indexOf(b) - wi) || VARIANT_ORDER.indexOf(a) - VARIANT_ORDER.indexOf(b))[0];
    const base = { id: q.id, theme: q.theme, difficulte: q.difficulte, explication: q.explication, a_verifier: q.a_verifier, variante: name };
    const v = q.variantes[name];
    if (name === "reconnaissance") {
      if (v.type === "vrai_faux") return Object.assign(base, { type: "qcm", question: "Vrai ou faux : " + v.affirmation, options: ["Vrai", "Faux"], reponse: v.reponse ? 0 : 1 });
      return Object.assign(base, { type: "qcm", question: v.question, options: v.options, reponse: v.reponse });
    }
    if (name === "trou") return Object.assign(base, { type: "trou", question: v.texte, reponses: v.reponses });
    if (name === "association") return Object.assign(base, { type: "association", question: v.consigne, paires: v.paires });
    return Object.assign(base, { type: "ouverte", question: v.question, reponse_modele: v.reponse_modele, points_cles: v.points_cles || [] });
  }

  function distance(a, b) {
    const row = [];
    for (let j = 0; j <= b.length; j++) row[j] = j;
    for (let i = 1; i <= a.length; i++) {
      let prev = row[0];
      row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const keep = row[j];
        row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = keep;
      }
    }
    return row[b.length];
  }

  /** Fill-in-the-blank: accents, case and punctuation ignored; one typo tolerated on long words. */
  function gradeFill(view, typed) {
    const given = normalizeText(typed);
    if (!given) return "wrong";
    const ok = view.reponses.some((answer) => {
      const wanted = normalizeText(answer);
      if (!wanted) return false;
      if (given === wanted) return true;
      if ((" " + given + " ").includes(" " + wanted + " ") && wanted.length >= 4) return true;
      return wanted.length >= 6 && given.split(" ").concat([given]).some((word) => distance(word, wanted) <= 1);
    });
    return ok ? "correct" : "wrong";
  }

  /** Matching: all right = correct, at least half = partial, else wrong. `chosen[i]` = right-hand text picked for pair i. */
  function gradeAssociation(view, chosen) {
    const total = view.paires.length;
    const good = view.paires.filter((pair, i) => chosen[i] === pair[1]).length;
    return { good, total, result: good === total ? "correct" : good * 2 >= total ? "partial" : "wrong" };
  }

  /**
   * Checks a parsed quiz.json. Returns { ok, errors[], quiz }.
   * Messages are in French because they are shown to the user as they are.
   */
  function validateQuizFile(data) {
    const errors = [];
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { ok: false, errors: ["Le fichier doit contenir un objet JSON avec « quiz », « version » et « questions » (ou « cartes »)."], quiz: null };
    }
    if (Array.isArray(data.cartes) && !Array.isArray(data.questions)) return validateCards(data);
    if (!isText(data.quiz)) errors.push("Le nom du quiz (« quiz ») est manquant.");
    if (typeof data.version !== "number" || !isFinite(data.version)) errors.push("La « version » doit être un nombre.");
    if (!Array.isArray(data.questions)) {
      errors.push("« questions » doit être une liste.");
      return { ok: false, errors, quiz: null };
    }
    if (data.questions.length === 0) errors.push("La liste « questions » est vide.");

    const seen = new Set();
    data.questions.forEach((q, index) => {
      const where = "Question n° " + (index + 1) + (q && q.id !== undefined ? " (id " + q.id + ")" : "");
      const fail = (message) => errors.push(where + " : " + message);
      if (!q || typeof q !== "object") { fail("ce n'est pas un objet."); return; }
      if (!Number.isInteger(q.id) || q.id < 0) fail("l'« id » doit être un nombre entier.");
      else if (seen.has(q.id)) fail("cet « id » est déjà utilisé par une autre question.");
      else seen.add(q.id);
      if (!isText(q.theme)) fail("le « theme » est manquant.");
      if (!Number.isInteger(q.difficulte) || q.difficulte < 1 || q.difficulte > 3) fail("la « difficulte » doit valoir 1, 2 ou 3.");
      if (!isText(q.question)) fail("le texte de la « question » est manquant.");
      if (q.type === "qcm") {
        if (!Array.isArray(q.options) || q.options.length < 2 || !q.options.every(isText)) {
          fail("« options » doit contenir au moins deux propositions non vides.");
        } else if (!Number.isInteger(q.reponse) || q.reponse < 0 || q.reponse >= q.options.length) {
          fail("« reponse » doit être le numéro de la bonne option, en commençant à 0 (0 à " + (q.options.length - 1) + ").");
        }
      } else if (q.type === "ouverte") {
        if (!isText(q.reponse_modele)) fail("la « reponse_modele » est manquante.");
        if (q.points_cles !== undefined) {
          if (!Array.isArray(q.points_cles)) fail("« points_cles » doit être une liste.");
          else q.points_cles.forEach((point, n) => {
            if (!point || !isText(point.idee)) fail("point clé " + (n + 1) + " : « idee » manquante.");
            else if (point.mots_cles !== undefined && (!Array.isArray(point.mots_cles) || !point.mots_cles.every(isText))) {
              fail("point clé " + (n + 1) + " : « mots_cles » doit être une liste de mots.");
            }
          });
        }
      } else {
        fail("le « type » doit être « qcm » ou « ouverte ».");
      }
      if (q.explication !== undefined && typeof q.explication !== "string") fail("l'« explication » doit être un texte.");
    });

    if (errors.length) return { ok: false, errors, quiz: null };
    return { ok: true, errors: [], quiz: data };
  }

  /* ------------------------------------------------------------------ */
  /* Progress                                                            */
  /* ------------------------------------------------------------------ */

  /** A question added to the bank starts in box 1, due today, never answered. */
  function newProgress(id, now) {
    return {
      id, boite: 1, prochaine_revue: toDateString(now),
      nb_reussites: 0, nb_echecs: 0, nb_partielles: 0, acquise: false, derniere_reponse: null
    };
  }

  const isNew = (progress) => !progress || !progress.derniere_reponse;

  /**
   * Applies one answer. Rules:
   *   correct -> up one box; success in box 5 makes the question "acquise" (stays in box 5)
   *   wrong   -> back to box 1
   *   partial -> same box
   * Being late NEVER moves a question down: nothing here depends on how overdue it was.
   * A review done early is handled exactly like a normal one.
   */
  function applyAnswer(progress, result, now, settings) {
    const config = normalizeSettings(settings);
    const next = Object.assign(newProgress(progress.id, now), progress);
    if (result === "correct") {
      if (next.boite >= BOX_COUNT) next.acquise = true;
      else next.boite += 1;
      next.nb_reussites += 1;
    } else if (result === "wrong") {
      next.boite = 1;
      next.acquise = false;
      next.nb_echecs += 1;
    } else if (result === "partial") {
      next.nb_partielles += 1;
    } else {
      throw new Error("Résultat inconnu : " + result);
    }
    next.prochaine_revue = addDays(now, config.intervalles[next.boite - 1]);
    next.derniere_reponse = now.toISOString();
    return next;
  }

  /* ------------------------------------------------------------------ */
  /* Merging an imported quiz file                                       */
  /* ------------------------------------------------------------------ */

  /**
   * Merges an incoming (validated) quiz into the stored bank.
   *   known id   -> question replaced, progress kept
   *   new id     -> question added, progress created in box 1
   *   absent id  -> nothing removed here; listed in `absentes` so the UI can ask
   * Inputs are not mutated.
   */
  function mergeQuiz(stored, incoming, now) {
    const byId = new Map(stored.questions.map((q) => [q.id, q]));
    const progress = Object.assign({}, stored.progress);
    const added = [];
    const updated = [];
    const unchanged = [];
    const incomingIds = new Set();
    incoming.questions.forEach((q) => {
      incomingIds.add(q.id);
      if (byId.has(q.id)) {
        (JSON.stringify(byId.get(q.id)) === JSON.stringify(q) ? unchanged : updated).push(q.id);
      } else {
        added.push(q.id);
      }
      byId.set(q.id, q);
      if (!progress[q.id]) progress[q.id] = newProgress(q.id, now);
    });
    const absentes = stored.questions.filter((q) => !incomingIds.has(q.id)).map((q) => q.id);
    // File order first (it is the teaching order), absent questions keep their place at the end.
    const questions = incoming.questions.concat(stored.questions.filter((q) => !incomingIds.has(q.id)));
    return { questions, progress, added, updated, unchanged, absentes };
  }

  /** Removes questions (and their progress) after the user confirmed. */
  function removeQuestions(bank, ids) {
    const drop = new Set(ids);
    const progress = Object.assign({}, bank.progress);
    ids.forEach((id) => { delete progress[id]; });
    return { questions: bank.questions.filter((q) => !drop.has(q.id)), progress };
  }

  /* ------------------------------------------------------------------ */
  /* Choosing the next question                                          */
  /* ------------------------------------------------------------------ */

  function inScope(question, theme) {
    return !theme || question.theme === theme;
  }

  /** How many answers were given today (derniere_reponse is the last one per question). */
  function answeredToday(progressMap, now) {
    const today = toDateString(now);
    return Object.values(progressMap).filter((p) => p.derniere_reponse && toDateString(new Date(p.derniere_reponse)) === today).length;
  }

  /** Is this question due? (answered before, not acquired, date reached). */
  function isDue(progress, today) {
    return !!progress && !isNew(progress) && !progress.acquise && progress.prochaine_revue <= today;
  }

  function dueQuestions(bank, now, theme) {
    const today = toDateString(now);
    return bank.questions
      .filter((q) => inScope(q, theme) && isDue(bank.progress[q.id], today))
      .sort((a, b) => {
        const pa = bank.progress[a.id];
        const pb = bank.progress[b.id];
        return pa.prochaine_revue.localeCompare(pb.prochaine_revue) || pa.boite - pb.boite || a.id - b.id;
      });
  }

  function newQuestions(bank, theme) {
    return bank.questions.filter((q) => inScope(q, theme) && isNew(bank.progress[q.id]));
  }

  /**
   * Picks the next question. Order: the most overdue due question; else a new one;
   * else a free review in advance (soonest first, acquired ones last).
   * Returns { question, kind: "due" | "new" | "early" | null, limitReached }.
   * The daily limit is a soft cap: with `ignoreLimit` the student can go on.
   */
  function pickNext(bank, options) {
    const opts = Object.assign({ now: new Date(), theme: null, excludeIds: [], ignoreLimit: false, settings: null }, options);
    const config = normalizeSettings(opts.settings);
    const exclude = new Set(opts.excludeIds);
    if (!opts.ignoreLimit && answeredToday(bank.progress, opts.now) >= config.limiteQuotidienne) {
      return { question: null, kind: null, limitReached: true };
    }
    const due = dueQuestions(bank, opts.now, opts.theme).filter((q) => !exclude.has(q.id));
    if (due.length) return { question: due[0], kind: "due", limitReached: false };
    const fresh = newQuestions(bank, opts.theme).filter((q) => !exclude.has(q.id));
    if (fresh.length) return { question: fresh[0], kind: "new", limitReached: false };
    const early = bank.questions
      .filter((q) => inScope(q, opts.theme) && !exclude.has(q.id) && bank.progress[q.id] && !isNew(bank.progress[q.id]))
      .sort((a, b) => {
        const pa = bank.progress[a.id];
        const pb = bank.progress[b.id];
        return Number(pa.acquise) - Number(pb.acquise) || pa.prochaine_revue.localeCompare(pb.prochaine_revue) || a.id - b.id;
      });
    if (early.length) return { question: early[0], kind: "early", limitReached: false };
    return { question: null, kind: null, limitReached: false };
  }

  /* ------------------------------------------------------------------ */
  /* Statistics                                                          */
  /* ------------------------------------------------------------------ */

  function themesOf(bank) {
    return Array.from(new Set(bank.questions.map((q) => q.theme))).sort((a, b) => a.localeCompare(b, "fr"));
  }

  function computeStats(bank, now, theme) {
    const scope = bank.questions.filter((q) => inScope(q, theme));
    const boxes = [0, 0, 0, 0, 0];
    let acquired = 0;
    let fresh = 0;
    let successes = 0;
    let failures = 0;
    let partials = 0;
    scope.forEach((q) => {
      const p = bank.progress[q.id];
      if (!p) return;
      successes += p.nb_reussites;
      failures += p.nb_echecs;
      partials += p.nb_partielles || 0;
      if (p.acquise) acquired += 1;
      else if (isNew(p)) fresh += 1;
      else boxes[p.boite - 1] += 1;
    });
    const attempts = successes + failures + partials;
    return {
      total: scope.length,
      boxes,
      acquired,
      fresh,
      due: dueQuestions(bank, now, theme).length,
      successes, failures, partials,
      successRate: attempts ? Math.round((100 * successes) / attempts) : null
    };
  }

  /* ------------------------------------------------------------------ */
  /* Grading (replaceable)                                               */
  /* ------------------------------------------------------------------ */

  /**
   * A corrector turns what the student did into a result.
   *   grade(question, answer) -> { result, detail }
   * The UI only talks to this interface: a keyword or AI corrector can be registered
   * later (QuizEngine.correctors.mots_cles, .ia, ...) without touching the screens.
   */
  const correctors = {
    /** QCM: exact index. */
    qcm: {
      id: "qcm",
      grade(question, answer) {
        return { result: answer.choix === question.reponse ? "correct" : "wrong", detail: null };
      }
    },
    /** Open question: the student judges himself after reading the model answer. */
    autoEvaluation: {
      id: "auto-evaluation",
      needsSelfJudgement: true,
      grade(question, answer) {
        const map = { savais: "correct", partiel: "partial", ignorais: "wrong" };
        const result = map[answer.autoEvaluation];
        if (!result) throw new Error("Auto-évaluation manquante.");
        return { result, detail: null };
      }
    }
  };

  function normalizeText(text) {
    return String(text || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  }

  /**
   * Optional helper (not the default grader): which key points of an open question
   * appear in the student's text. The UI may show it as a hint next to the self-assessment.
   */
  function detectKeyPoints(question, text) {
    const normalized = " " + normalizeText(text) + " ";
    return (question.points_cles || []).map((point) => {
      const words = point.mots_cles || [];
      const found = words.some((word) => normalized.includes(" " + normalizeText(word) + " ") || normalized.includes(normalizeText(word)));
      return { idee: point.idee, trouve: words.length > 0 && found };
    });
  }

  /* ------------------------------------------------------------------ */
  /* Reminders                                                           */
  /* ------------------------------------------------------------------ */

  const minutesOf = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

  /**
   * Decides whether a reminder should be shown now.
   * snapshot = { dueCount, newCount, lastAnswerAt (ISO | null), notified: { date, slots: ["08:00"] } }
   * A reminder fires for a slot when now is inside [slot, slot + window), once per slot and per day,
   * only if something is waiting, and not right after an answer.
   */
  function shouldNotify(now, settings, snapshot) {
    const config = normalizeSettings(settings);
    if (!config.notifications.actif) return { notify: false, reason: "desactive" };
    if (!snapshot || snapshot.dueCount + snapshot.newCount <= 0) return { notify: false, reason: "rien-a-reviser" };
    if (snapshot.lastAnswerAt) {
      const sinceMin = (now.getTime() - new Date(snapshot.lastAnswerAt).getTime()) / 60000;
      if (sinceMin >= 0 && sinceMin < config.silenceApresReponseMin) return { notify: false, reason: "reponse-recente" };
    }
    const today = toDateString(now);
    const done = snapshot.notified && snapshot.notified.date === today ? snapshot.notified.slots : [];
    const minutes = now.getHours() * 60 + now.getMinutes();
    // Latest slot first, so a late check shows one reminder and skips the older ones.
    const slot = config.notifications.heures.slice().sort().reverse().find((time) => {
      const start = minutesOf(time);
      return minutes >= start && minutes < start + config.fenetreRappelMin;
    });
    if (!slot) return { notify: false, reason: "hors-creneau" };
    if (done.includes(slot)) return { notify: false, reason: "deja-envoye" };
    return { notify: true, slot, reason: "ok" };
  }

  /**
   * Compact picture of the bank that a background worker can store and read without the
   * whole bank: for each active question, its next due date (null = never answered) and its text.
   */
  function buildReminderItems(bank) {
    return bank.questions
      .filter((q) => bank.progress[q.id] && !bank.progress[q.id].acquise)
      .map((q) => {
        const p = bank.progress[q.id];
        const text = q.question.length > 140 ? q.question.slice(0, 137) + "…" : q.question;
        return { id: q.id, due: isNew(p) ? null : p.prochaine_revue, q: text };
      });
  }

  /** What is waiting at `now`, and which question a reminder should show. */
  function summarizeReminderItems(items, now) {
    const today = toDateString(now);
    const due = items.filter((item) => item.due !== null && item.due <= today)
      .sort((a, b) => a.due.localeCompare(b.due) || a.id - b.id);
    const fresh = items.filter((item) => item.due === null);
    return { dueCount: due.length, newCount: fresh.length, next: due[0] || fresh[0] || null };
  }

  return {
    BOX_COUNT, DEFAULT_SETTINGS, correctors,
    toDateString, addDays, diffDays,
    normalizeSettings, validateQuizFile, resolveView, gradeFill, gradeAssociation, VARIANT_ORDER,
    newProgress, applyAnswer, isNew, isDue,
    mergeQuiz, removeQuestions,
    answeredToday, dueQuestions, newQuestions, pickNext,
    themesOf, computeStats, detectKeyPoints, shouldNotify, buildReminderItems, summarizeReminderItems
  };
});
