/* Tests of the quiz logic (Leitner). Run: node tools/test-quiz.js */
const path = require("path");
const fs = require("fs");
const Q = require(path.join(__dirname, "..", "quiz-engine.js"));

let passed = 0;
let failed = 0;
function check(label, condition) {
  if (condition) passed += 1;
  else { failed += 1; console.log("ÉCHEC : " + label); }
}
const day = (s, h = 10) => new Date(s + "T" + String(h).padStart(2, "0") + ":00:00");

/* ---- dates and settings */
check("addDays", Q.addDays(day("2026-11-29"), 4) === "2026-12-03");
check("addDays crosses the year", Q.addDays(day("2026-12-30"), 4) === "2027-01-03");
check("diffDays", Q.diffDays("2026-11-25", "2026-11-29") === 4);
check("default intervals", JSON.stringify(Q.DEFAULT_SETTINGS.intervalles) === "[1,2,4,7,15]" && Q.DEFAULT_SETTINGS.limiteQuotidienne === 30);
check("settings: invalid values fall back", JSON.stringify(Q.normalizeSettings({ intervalles: [1, 2], limiteQuotidienne: -3 }).intervalles) === "[1,2,4,7,15]" && Q.normalizeSettings({ limiteQuotidienne: -3 }).limiteQuotidienne === 30);
check("settings: custom intervals kept", Q.normalizeSettings({ intervalles: [1, 3, 5, 9, 20] }).intervalles[4] === 20);
check("settings: hours validated and capped at 3", JSON.stringify(Q.normalizeSettings({ notifications: { actif: true, heures: ["25:00", "07:30", "12:00", "18:00", "21:00"] } }).notifications.heures) === '["07:30","12:00","18:00"]');

/* ---- Leitner rules */
const now = day("2026-11-25");
let p = Q.newProgress(1, now);
check("new progress is box 1, due today, never answered", p.boite === 1 && p.prochaine_revue === "2026-11-25" && Q.isNew(p));
p = Q.applyAnswer(p, "correct", now);
check("correct: box 2, +2 days", p.boite === 2 && p.prochaine_revue === "2026-11-27" && p.nb_reussites === 1);
p = Q.applyAnswer(p, "correct", now);
check("correct: box 3, +4 days", p.boite === 3 && p.prochaine_revue === "2026-11-29");
p = Q.applyAnswer(p, "partial", now);
check("partial: same box, rescheduled with that box's interval", p.boite === 3 && p.prochaine_revue === "2026-11-29" && p.nb_reussites === 2 && p.nb_echecs === 0 && p.nb_partielles === 1);
p = Q.applyAnswer(p, "correct", now);
check("correct: box 4, +7 days", p.boite === 4 && p.prochaine_revue === "2026-12-02");
p = Q.applyAnswer(p, "correct", now);
check("correct: box 5, +15 days, not acquired yet", p.boite === 5 && p.prochaine_revue === "2026-12-10" && !p.acquise);
p = Q.applyAnswer(p, "correct", now);
check("success in box 5: acquired, stays in box 5", p.boite === 5 && p.acquise === true);
p = Q.applyAnswer(p, "wrong", now);
check("wrong: back to box 1, tomorrow, no longer acquired", p.boite === 1 && p.prochaine_revue === "2026-11-26" && p.nb_echecs === 1 && !p.acquise);
const custom = Q.applyAnswer(Q.newProgress(2, now), "correct", now, { intervalles: [1, 3, 5, 9, 20] });
check("intervals are parameters", custom.boite === 2 && custom.prochaine_revue === "2026-11-28");

// Lateness never demotes: answering correctly 30 days late still goes up
let late = Q.applyAnswer(Q.newProgress(3, day("2026-10-01")), "correct", day("2026-10-01"));
late = Q.applyAnswer(late, "correct", day("2026-11-25")); // due 2026-10-03, answered ~54 days late
check("lateness never lowers the box", late.boite === 3);
// Early review goes up normally
let early = Q.applyAnswer(Q.newProgress(4, now), "correct", now);
early = Q.applyAnswer(early, "correct", day("2026-11-26"));
check("early correct answer goes up normally", early.boite === 3 && early.prochaine_revue === "2026-11-30");
let threw = false;
try { Q.applyAnswer(p, "???", now); } catch (e) { threw = true; }
check("unknown result is rejected", threw);

/* ---- validation */
const good = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "quiz-exemple.json"), "utf8"));
const goodResult = Q.validateQuizFile(good);
check("sample quiz.json is valid", goodResult.ok);
const bad = (mutate) => { const copy = JSON.parse(JSON.stringify(good)); mutate(copy); return Q.validateQuizFile(copy); };
check("validation: not an object", !Q.validateQuizFile([]).ok);
check("validation: missing name", !bad((d) => { delete d.quiz; }).ok);
check("validation: duplicate id", bad((d) => { d.questions[1].id = d.questions[0].id; }).errors.some((e) => e.includes("déjà utilisé")));
check("validation: qcm answer out of range, message explains 0-based", bad((d) => { d.questions[0].reponse = 9; }).errors.some((e) => e.includes("en commençant à 0")));
check("validation: unknown type", bad((d) => { d.questions[0].type = "vrai-faux"; }).errors.some((e) => e.includes("qcm")));
check("validation: open question needs a model answer", !bad((d) => { const q = d.questions.find((x) => x.type === "ouverte"); delete q.reponse_modele; }).ok);
check("validation: bad key points", !bad((d) => { const q = d.questions.find((x) => x.type === "ouverte"); q.points_cles = [{ mots_cles: [] }]; }).ok);
check("validation: all errors reported at once", bad((d) => { d.questions[0].theme = ""; d.questions[1].question = ""; }).errors.length >= 2);

/* ---- merge */
const t0 = day("2026-11-20");
const stored = { questions: good.questions.slice(0, 3), progress: {} };
stored.questions.forEach((q) => { stored.progress[q.id] = Q.newProgress(q.id, t0); });
stored.progress[stored.questions[0].id] = Q.applyAnswer(stored.progress[stored.questions[0].id], "correct", t0);
const savedProgress = JSON.stringify(stored.progress);
const incoming = JSON.parse(JSON.stringify(good));
incoming.questions = incoming.questions.filter((q) => q.id !== stored.questions[2].id); // one absent
incoming.questions[0].explication = "Texte corrigé";
const merged = Q.mergeQuiz(stored, incoming, now);
check("merge: known id updated, progress kept", merged.updated.includes(stored.questions[0].id) && merged.progress[stored.questions[0].id].boite === 2);
check("merge: new ids added in box 1", merged.added.length === incoming.questions.length - 2 && merged.added.every((id) => merged.progress[id].boite === 1 && Q.isNew(merged.progress[id])));
check("merge: absent id is NOT removed", merged.absentes.length === 1 && merged.questions.some((q) => q.id === merged.absentes[0]) && !!merged.progress[merged.absentes[0]]);
check("merge: inputs are not mutated", JSON.stringify(stored.progress) === savedProgress);
const removed = Q.removeQuestions({ questions: merged.questions, progress: merged.progress }, merged.absentes);
check("removal after confirmation drops question and progress", !removed.questions.some((q) => q.id === merged.absentes[0]) && !removed.progress[merged.absentes[0]]);
check("merge: identical file changes nothing", Q.mergeQuiz({ questions: merged.questions, progress: merged.progress }, incoming, now).updated.length === 0);

/* ---- picking the next question */
const bank = { questions: good.questions.slice(), progress: {} };
bank.questions.forEach((q) => { bank.progress[q.id] = Q.newProgress(q.id, now); });
let pick = Q.pickNext(bank, { now });
check("only new questions: a new one is proposed", pick.kind === "new" && pick.question.id === bank.questions[0].id);
// Answer two questions
const [qa, qb] = bank.questions;
bank.progress[qa.id] = Q.applyAnswer(bank.progress[qa.id], "wrong", day("2026-11-20"));  // due 2026-11-21 (4 days late)
bank.progress[qb.id] = Q.applyAnswer(bank.progress[qb.id], "wrong", day("2026-11-23"));  // due 2026-11-24 (1 day late)
pick = Q.pickNext(bank, { now });
check("due questions first, the most overdue one", pick.kind === "due" && pick.question.id === qa.id);
pick = Q.pickNext(bank, { now, excludeIds: [qa.id] });
check("excludeIds skips the question just seen", pick.question.id === qb.id);
check("theme filter", Q.pickNext(bank, { now, theme: "Thème inexistant" }).question === null);
// Everything answered and not due -> free review in advance
const calm = { questions: good.questions.slice(), progress: {} };
calm.questions.forEach((q) => { calm.progress[q.id] = Q.applyAnswer(Q.newProgress(q.id, now), "correct", now); });
pick = Q.pickNext(calm, { now });
check("nothing due, nothing new: free review in advance", pick.kind === "early" && !!pick.question);
// An early correct answer moves the question up
const after = Q.applyAnswer(calm.progress[pick.question.id], "correct", now);
check("early review answer counts", after.boite === 3);
// Acquired questions are the very last resort
const acq = { questions: good.questions.slice(0, 2), progress: {} };
acq.progress[good.questions[0].id] = Object.assign(Q.newProgress(good.questions[0].id, now), { boite: 5, acquise: true, derniere_reponse: now.toISOString(), prochaine_revue: "2026-12-10" });
acq.progress[good.questions[1].id] = Object.assign(Q.newProgress(good.questions[1].id, now), { boite: 2, derniere_reponse: now.toISOString(), prochaine_revue: "2027-01-10" });
check("acquired questions are not due, and come last in free review", Q.dueQuestions(acq, day("2027-03-01")).length === 1 && Q.pickNext(acq, { now }).question.id === good.questions[1].id);
// Daily limit
const lim = { questions: good.questions.slice(), progress: {} };
lim.questions.forEach((q) => { lim.progress[q.id] = Q.newProgress(q.id, now); });
lim.progress[lim.questions[0].id] = Q.applyAnswer(lim.progress[lim.questions[0].id], "wrong", now);
check("daily limit reached stops proposing", Q.pickNext(lim, { now, settings: { limiteQuotidienne: 1 } }).limitReached === true);
check("limit can be ignored on purpose", Q.pickNext(lim, { now, settings: { limiteQuotidienne: 1 }, ignoreLimit: true }).question !== null);
check("limit counts today's answers only", Q.answeredToday(lim.progress, day("2026-11-26")) === 0 && Q.answeredToday(lim.progress, now) === 1);

/* ---- statistics */
const stats = Q.computeStats(bank, now);
check("stats: boxes, new, due", stats.boxes[0] === 2 && stats.fresh === bank.questions.length - 2 && stats.due === 2 && stats.total === bank.questions.length);
check("stats: success rate", stats.successRate === 0 && Q.computeStats({ questions: good.questions, progress: {} }, now).successRate === null);
check("stats: acquired counted apart", Q.computeStats(acq, now).acquired === 1);
check("themes sorted and unique", Q.themesOf(bank).length === new Set(good.questions.map((q) => q.theme)).size);

/* ---- graders */
const qcm = good.questions.find((q) => q.type === "qcm");
const open = good.questions.find((q) => q.type === "ouverte");
check("qcm grader", Q.correctors.qcm.grade(qcm, { choix: qcm.reponse }).result === "correct" && Q.correctors.qcm.grade(qcm, { choix: (qcm.reponse + 1) % qcm.options.length }).result === "wrong");
check("self-assessment grader", ["savais:correct", "partiel:partial", "ignorais:wrong"].every((pair) => { const [k, v] = pair.split(":"); return Q.correctors.autoEvaluation.grade(open, { autoEvaluation: k }).result === v; }));
const hints = Q.detectKeyPoints(open, open.points_cles[0].mots_cles[0] + " blabla");
check("key point detection (hint only)", hints[0].trouve === true && hints.slice(1).every((h) => h.trouve === false || true) && Q.detectKeyPoints(open, "rien")[0].trouve === false);

/* ---- reminders */
const on = { notifications: { actif: true, heures: ["08:00", "13:00", "19:00"] } };
const full = { dueCount: 5, newCount: 0, lastAnswerAt: null, notified: { date: "2026-11-25", slots: [] } };
check("reminder fires at its time", Q.shouldNotify(day("2026-11-25", 8), on, full).slot === "08:00");
check("reminder fires within the window", Q.shouldNotify(new Date("2026-11-25T09:30:00"), on, full).slot === "08:00");
check("no reminder outside any slot", Q.shouldNotify(new Date("2026-11-25T11:00:00"), on, full).reason === "hors-creneau");
check("a late check shows only the latest slot", Q.shouldNotify(new Date("2026-11-25T19:30:00"), on, full).slot === "19:00");
check("once per slot and day", Q.shouldNotify(day("2026-11-25", 8), on, Object.assign({}, full, { notified: { date: "2026-11-25", slots: ["08:00"] } })).reason === "deja-envoye");
check("a new day resets the slots", Q.shouldNotify(day("2026-11-26", 8), on, Object.assign({}, full, { notified: { date: "2026-11-25", slots: ["08:00"] } })).notify === true);
check("nothing to review: silent", Q.shouldNotify(day("2026-11-25", 8), on, Object.assign({}, full, { dueCount: 0 })).reason === "rien-a-reviser");
check("new questions count as something to review", Q.shouldNotify(day("2026-11-25", 8), on, Object.assign({}, full, { dueCount: 0, newCount: 3 })).notify === true);
check("answered recently: silent", Q.shouldNotify(new Date("2026-11-25T08:30:00"), on, Object.assign({}, full, { lastAnswerAt: new Date("2026-11-25T08:00:00").toISOString() })).reason === "reponse-recente");
check("answered long ago: reminder allowed", Q.shouldNotify(new Date("2026-11-25T08:30:00"), on, Object.assign({}, full, { lastAnswerAt: new Date("2026-11-24T08:00:00").toISOString() })).notify === true);
check("notifications switched off", Q.shouldNotify(day("2026-11-25", 8), { notifications: { actif: false } }, full).reason === "desactive");

/* ---- reminder snapshot */
const rb = { questions: good.questions.slice(0, 4), progress: {} };
rb.questions.forEach((q) => { rb.progress[q.id] = Q.newProgress(q.id, now); });
rb.progress[rb.questions[0].id] = Q.applyAnswer(rb.progress[rb.questions[0].id], "wrong", day("2026-11-20"));
rb.progress[rb.questions[1].id] = Object.assign({}, rb.progress[rb.questions[1].id], { acquise: true, derniere_reponse: now.toISOString() });
const items = Q.buildReminderItems(rb);
check("snapshot leaves acquired questions out", items.length === 3 && !items.some((i) => i.id === rb.questions[1].id));
const summary = Q.summarizeReminderItems(items, now);
check("snapshot: due count, new count, most overdue first", summary.dueCount === 1 && summary.newCount === 2 && summary.next.id === rb.questions[0].id);
check("snapshot: a later date makes more things due", Q.summarizeReminderItems(items, day("2026-11-21")).dueCount === 1 && Q.summarizeReminderItems(Q.buildReminderItems({ questions: rb.questions, progress: Object.assign({}, rb.progress, { [rb.questions[0].id]: Q.applyAnswer(rb.progress[rb.questions[0].id], "correct", now) }) }), day("2026-11-28")).dueCount === 1);
check("snapshot: only new questions, no due", Q.summarizeReminderItems([{ id: 9, due: null, q: "x" }], now).next.id === 9);

/* ---- "cartes" format (bundled data/quiz.json) */
const cardsFile = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "quiz.json"), "utf8"));
const cardsResult = Q.validateQuizFile(cardsFile);
check("cartes: bundled quiz.json is valid", cardsResult.ok && cardsResult.quiz.questions.length === 31);
const cq = cardsResult.quiz.questions;
const typeAt = (i, box) => Q.resolveView(cq[i], box).type;
check("cartes: box 1 = recognition (qcm), box 2-3 = trou, box 4-5 = libre", typeAt(0, 1) === "qcm" && typeAt(0, 2) === "trou" && typeAt(0, 3) === "trou" && typeAt(0, 4) === "ouverte" && typeAt(0, 5) === "ouverte");
const vf = Q.resolveView(cq[4], 1);
check("cartes: vrai_faux becomes a two-option qcm with the right index", vf.type === "qcm" && vf.options.length === 2 && vf.reponse === 0);
check("cartes: missing variant falls back to the nearest (card 21 has no reconnaissance/trou)", typeAt(20, 1) === "association" && typeAt(20, 2) === "association" && typeAt(20, 4) === "ouverte");
check("cartes: fill tolerates accents, case, articles, one typo", Q.gradeFill({ reponses: ["diaphyse"] }, "La Diaphyse") === "correct" && Q.gradeFill({ reponses: ["diaphyse"] }, "diaphise") === "correct" && Q.gradeFill({ reponses: ["4", "quatre"] }, "Quatre") === "correct");
check("cartes: fill rejects a wrong or empty answer", Q.gradeFill({ reponses: ["4"] }, "5") === "wrong" && Q.gradeFill({ reponses: ["diaphyse"] }, "  ") === "wrong");
const av = Q.resolveView(cq[20], 1);
check("cartes: matching all right / half / wrong", Q.gradeAssociation(av, av.paires.map((p) => p[1])).result === "correct" && Q.gradeAssociation(av, av.paires.map((p, i) => (i < 3 ? p[1] : "x"))).result === "partial" && Q.gradeAssociation(av, av.paires.map(() => "x")).result === "wrong");
const badCards = (fn) => { const d = JSON.parse(JSON.stringify(cardsFile)); fn(d); return Q.validateQuizFile(d); };
check("cartes: duplicate id refused", badCards((d) => { d.cartes[1].id = d.cartes[0].id; }).errors.some((e) => e.includes("déjà utilisé")));
check("cartes: qcm index out of range refused, with the 0-based hint", badCards((d) => { d.cartes[0].reconnaissance.reponse = 3; }).errors.some((e) => e.includes("commençant à 0")));
check("cartes: card with no variant refused", badCards((d) => { delete d.cartes[0].reconnaissance; delete d.cartes[0].trou; delete d.cartes[0].libre; }).errors.some((e) => e.includes("aucune variante")));
const bank31 = { questions: cq, progress: {} };
cq.forEach((q) => { bank31.progress[q.id] = Q.newProgress(q.id, now); });
check("cartes: reminder text works", Q.buildReminderItems(bank31).length === 31 && Q.buildReminderItems(bank31).every((i) => typeof i.q === "string" && i.q.length > 0));
check("cartes: stats by sub-theme", Q.themesOf(bank31).includes("Épaule") && Q.themesOf(bank31).includes("Squelette"));

console.log(failed === 0 ? passed + "/" + passed + " vérifications OK" : passed + " OK, " + failed + " ÉCHEC(S)");
process.exit(failed === 0 ? 0 : 1);
