/*
 * MEDIC'S – Quiz screens.
 * Interface only: every rule (boxes, choice of the next question, validation, merge) comes from
 * QuizEngine, every record from QuizStore. It reuses the helpers of app.js (el, $, iconSvg, state).
 * Texts are in data/interface.json under "quiz".
 */
window.QuizUI = (function () {
  "use strict";

  const Engine = window.QuizEngine;
  const Store = window.QuizStore;
  const Notifications = window.QuizNotifications;

  const ICON_QUIZ = "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.1 1-1.1 1.8M12 17h.01";
  const ICON_CHART = "M4 20V10M10 20V4M16 20v-7M22 20H2";
  const ICON_GEAR = "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z";

  const quiz = {
    bank: null,     // { meta, questions, progress, settings }
    theme: null,    // optional theme filter
    session: { answered: 0, correct: 0 },
    lastId: null,
    loaded: false
  };

  const T = () => state.ui.quiz;
  const now = () => new Date();

  /* ------------------------------------------------------------------ */
  /* Data                                                                */
  /* ------------------------------------------------------------------ */

  function loadBank() {
    quiz.bank = Store.load();
    return quiz.bank;
  }

  function persist() {
    Store.saveProgress(quiz.bank.progress);
    Store.saveSettings(quiz.bank.settings);
    Notifications.syncSnapshot(quiz.bank, quiz.bank.settings).catch(() => {});
  }

  /** Applies an import (already validated) and saves it. Returns the merge report. */
  function applyImport(file, removeAbsent) {
    const bank = quiz.bank || loadBank();
    let report = Engine.mergeQuiz({ questions: bank.questions, progress: bank.progress }, file, now());
    let questions = report.questions;
    let progress = report.progress;
    if (removeAbsent && report.absentes.length) {
      const trimmed = Engine.removeQuestions({ questions, progress }, report.absentes);
      questions = trimmed.questions;
      progress = trimmed.progress;
    }
    Store.saveQuestions({ quiz: file.quiz, version: file.version }, questions);
    Store.saveProgress(progress);
    quiz.bank = Store.load();
    Notifications.syncSnapshot(quiz.bank, quiz.bank.settings).catch(() => {});
    return report;
  }

  /**
   * On first use, and whenever the bundled data/quiz.json has a higher version, merge it in.
   * Nothing is ever deleted automatically.
   */
  const SAMPLE_QUIZ_NAME = "Quiz d'exemple : paludisme, neurologie, urgences";

  async function syncBundledQuiz() {
    try {
      const response = await fetch("data/quiz.json", { cache: "no-cache" });
      if (!response.ok) return null;
      const check = Engine.validateQuizFile(await response.json());
      if (!check.ok) return null;
      const bank = quiz.bank || loadBank();
      // The first bundled quiz was only a sample: the real one replaces it (own imports are never touched).
      if (bank.meta && bank.meta.quiz === SAMPLE_QUIZ_NAME && check.quiz.quiz !== SAMPLE_QUIZ_NAME) {
        Store.saveQuestions({ quiz: check.quiz.quiz, version: check.quiz.version }, []);
        Store.saveProgress({});
        quiz.bank = Store.load();
        return applyImport(check.quiz, false);
      }
      if (bank.meta && bank.meta.version >= check.quiz.version) return null;
      return applyImport(check.quiz, false);
    } catch (error) {
      return null;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                       */
  /* ------------------------------------------------------------------ */

  function page(className) {
    $("#topbar").hidden = true;
    $("#monitor").hidden = true;
    if (typeof stopMonitor === "function") stopMonitor();
    const stage = $("#stage");
    stage.innerHTML = "";
    const node = el("section", "home quiz-page enter" + (className ? " " + className : ""));
    stage.append(node);
    window.scrollTo({ top: 0 });
    return node;
  }

  function button(label, className, onClick) {
    const node = el("button", "btn " + className, label);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }

  function backButton(label, target) {
    return button("← " + label, "btn-ghost back-btn", target);
  }

  function frDate(isoDate) {
    const [y, m, d] = isoDate.split("-");
    return d + "/" + m + "/" + y;
  }

  function when(isoDate) {
    const days = Engine.diffDays(Engine.toDateString(now()), isoDate);
    if (days <= 0) return T().aujourdhui;
    if (days === 1) return T().demain;
    return T().dansJours.replace("{n}", days) + " (" + frDate(isoDate) + ")";
  }

  function counts() {
    const stats = Engine.computeStats({ questions: quiz.bank.questions, progress: quiz.bank.progress }, now(), quiz.theme);
    return { stats, today: Engine.answeredToday(quiz.bank.progress, now()) };
  }

  /* ------------------------------------------------------------------ */
  /* Quiz home                                                           */
  /* ------------------------------------------------------------------ */

  function showQuizHome() {
    if (!quiz.bank) loadBank();
    const text = T();
    const root = page();
    root.append(backButton(text.retourMenu, backToMenu), el("h1", "home-title", text.titre));

    if (quiz.bank.questions.length === 0) {
      root.append(el("p", "home-empty", text.aucuneQuestion));
      root.append(button(text.importer, "btn-primary btn-block", showSettings));
      return;
    }

    const { stats, today } = counts();
    const hero = el("div", "hero quiz-hero");
    hero.append(el("span", "hero-kicker", text.aReviser));
    const big = el("div", "quiz-hero-count");
    big.append(el("span", "quiz-hero-number", String(stats.due)), el("span", "quiz-hero-unit", stats.due > 1 ? text.questionsDues : text.questionDue));
    hero.append(big);
    hero.append(el("span", "hero-meta", text.nouvelles.replace("{n}", stats.fresh) + " · " + text.aujourdhuiCompteur.replace("{n}", today).replace("{max}", quiz.bank.settings.limiteQuotidienne)));
    const play = button(text.uneQuestion, "hero-btn quiz-now", () => nextQuestion(false));
    hero.append(play);
    root.append(hero);
    if (quiz.session.answered > 0) {
      root.append(el("p", "quiz-session", text.seance.replace("{n}", quiz.session.answered).replace("{ok}", quiz.session.correct)));
    }

    // Optional theme filter
    const themes = Engine.themesOf(quiz.bank);
    if (themes.length > 1) {
      root.append(el("h2", "home-section", text.filtreTheme));
      const chips = el("div", "quiz-chips");
      [[null, text.tousThemes]].concat(themes.map((t) => [t, t])).forEach(([value, label]) => {
        const chip = el("button", "quiz-chip" + (quiz.theme === value ? " on" : ""), label);
        chip.type = "button";
        chip.setAttribute("aria-pressed", quiz.theme === value ? "true" : "false");
        chip.addEventListener("click", () => { quiz.theme = value; showQuizHome(); });
        chips.append(chip);
      });
      root.append(chips);
    }

    const row = el("div", "quiz-links");
    [[text.statistiques, ICON_CHART, showStats], [text.reglages, ICON_GEAR, showSettings]].forEach(([label, icon, action]) => {
      const tile = el("button", "tile tile-express quiz-link");
      tile.type = "button";
      const holder = el("span", "tile-icon");
      holder.append(iconSvg(icon, 22));
      tile.append(holder, el("span", "tile-name", label));
      tile.addEventListener("click", action);
      row.append(tile);
    });
    root.append(row);
  }

  /** Back to the main menu of the app (showHome of app.js). */
  function backToMenu() {
    window.showHome();
  }

  /* ------------------------------------------------------------------ */
  /* Question                                                            */
  /* ------------------------------------------------------------------ */

  function nextQuestion(ignoreLimit, forcedId) {
    if (!quiz.bank) loadBank();
    const text = T();
    if (forcedId !== undefined) {
      const forced = quiz.bank.questions.find((q) => q.id === forcedId);
      if (forced) { showQuestion(forced, quiz.bank.progress[forced.id] && Engine.isDue(quiz.bank.progress[forced.id], Engine.toDateString(now())) ? "due" : Engine.isNew(quiz.bank.progress[forced.id]) ? "new" : "early"); return; }
    }
    const pick = Engine.pickNext({ questions: quiz.bank.questions, progress: quiz.bank.progress }, {
      now: now(), theme: quiz.theme, excludeIds: quiz.lastId === null ? [] : [quiz.lastId], ignoreLimit, settings: quiz.bank.settings
    });
    if (pick.question) { showQuestion(pick.question, pick.kind); return; }
    // Maybe the only candidate was the one just seen: allow it.
    if (!pick.limitReached && quiz.lastId !== null) {
      const again = Engine.pickNext({ questions: quiz.bank.questions, progress: quiz.bank.progress }, { now: now(), theme: quiz.theme, ignoreLimit, settings: quiz.bank.settings });
      if (again.question) { showQuestion(again.question, again.kind); return; }
    }
    const root = page();
    root.append(el("h1", "home-title", pick.limitReached ? text.limiteAtteinteTitre : text.rienTitre));
    root.append(el("p", "home-empty", pick.limitReached
      ? text.limiteAtteinte.replace("{max}", quiz.bank.settings.limiteQuotidienne)
      : text.rienARevoir));
    if (pick.limitReached) root.append(button(text.continuerQuandMeme, "btn-primary btn-block", () => nextQuestion(true)));
    root.append(button(text.terminer, "btn-ghost btn-block", showQuizHome));
  }

  const KIND_LABELS = { due: "kindDue", new: "kindNew", early: "kindEarly" };

  function questionHeader(root, question, kind) {
    const text = T();
    const progress = quiz.bank.progress[question.id];
    const bar = el("div", "quiz-meta");
    bar.append(el("span", "quiz-badge kind-" + kind, text[KIND_LABELS[kind]]));
    bar.append(el("span", "quiz-badge", question.theme));
    bar.append(el("span", "quiz-badge", text.difficulte + " " + question.difficulte + "/3"));
    if (progress && !Engine.isNew(progress)) bar.append(el("span", "quiz-badge", text.boite + " " + progress.boite));
    root.append(bar);
    if (kind === "early") root.append(el("p", "quiz-note", text.noteEnAvance));
    root.append(el("h1", "quiz-question", question.question));
  }

  function showQuestion(stored, kind) {
    const root = page();
    const progress = quiz.bank.progress[stored.id];
    const question = Engine.resolveView(stored, progress ? progress.boite : 1);
    questionHeader(root, question, kind);
    if (question.type === "qcm") renderQcm(root, question, kind);
    else if (question.type === "trou") renderFill(root, question, kind);
    else if (question.type === "association") renderMatching(root, question, kind);
    else renderOpen(root, question, kind);
    root.append(button(T().terminer, "btn-ghost btn-block quiz-quit", finishSession));
  }

  function renderQcm(root, question, kind) {
    const list = el("div", "quiz-options");
    question.options.forEach((option, index) => {
      const choice = el("button", "quiz-option", option);
      choice.type = "button";
      choice.addEventListener("click", () => {
        const graded = Engine.correctors.qcm.grade(question, { choix: index });
        record(question, graded.result);
        showCorrection(question, kind, graded.result, { choix: index });
      });
      list.append(choice);
    });
    root.append(list);
  }

  /** Fill in the blank: type the missing word(s). */
  function renderFill(root, question, kind) {
    const text = T();
    const input = el("input", "input quiz-fill");
    input.type = "text";
    input.autocomplete = "off";
    input.autocapitalize = "none";
    input.spellcheck = false;
    input.placeholder = text.placeholderTrou;
    input.setAttribute("aria-label", text.placeholderTrou);
    const submit = (typed) => {
      const result = Engine.gradeFill(question, typed);
      record(question, result);
      showCorrection(question, kind, result, { typed });
    };
    const form = el("form", "quiz-fill-form");
    form.addEventListener("submit", (event) => { event.preventDefault(); submit(input.value); });
    const ok = button(text.valider, "btn-primary", () => submit(input.value));
    ok.type = "submit";
    form.append(input, ok);
    root.append(form, button(text.jeNeSaisPas, "btn-ghost btn-block", () => submit("")));
    setTimeout(() => { try { input.focus(); } catch (error) { /* no focus */ } }, 50);
  }

  /** Matching: pick the role of each part, then validate. */
  function renderMatching(root, question, kind) {
    const text = T();
    const rights = question.paires.map((pair) => pair[1]);
    const shuffled = rights.slice().sort((a, b) => (a < b ? -1 : 1));
    const picks = question.paires.map(() => "");
    const list = el("div", "quiz-match");
    question.paires.forEach((pair, i) => {
      const row = el("label", "quiz-match-row");
      row.append(el("span", "quiz-match-left", pair[0]));
      const select = el("select", "input quiz-match-select");
      select.append(el("option", null, text.associerChoisir));
      select.firstChild.value = "";
      shuffled.forEach((right) => { const option = el("option", null, right); option.value = right; select.append(option); });
      select.addEventListener("change", () => { picks[i] = select.value; ok.disabled = picks.some((p) => !p); });
      row.append(select);
      list.append(row);
    });
    const ok = button(text.valider, "btn-primary btn-block", () => {
      const graded = Engine.gradeAssociation(question, picks);
      record(question, graded.result);
      showCorrection(question, kind, graded.result, { picks, good: graded.good, total: graded.total });
    });
    ok.disabled = true;
    root.append(list, ok);
  }

  /** Open question: write (or think), reveal, then judge yourself. */
  function renderOpen(root, question, kind) {
    const text = T();
    const area = el("textarea", "input quiz-answer");
    area.rows = 4;
    area.placeholder = text.placeholderOuverte;
    area.setAttribute("aria-label", text.placeholderOuverte);
    const reveal = button(text.voirReponse, "btn-blue btn-block", () => {
      area.disabled = true;
      reveal.hidden = true;
      renderModelAnswer(root, question, kind, area.value);
    });
    root.append(area, reveal);
  }

  function renderModelAnswer(root, question, kind, written) {
    const text = T();
    const box = el("div", "quiz-model");
    box.append(el("h2", "quiz-model-title", text.reponseModele), el("p", "quiz-model-text", question.reponse_modele));
    if (question.points_cles && question.points_cles.length) {
      box.append(el("h3", "quiz-model-sub", text.pointsCles));
      const hints = written && written.trim() ? Engine.detectKeyPoints(question, written) : null;
      const list = el("ul", "quiz-points");
      question.points_cles.forEach((point, n) => {
        const item = el("li", "quiz-point" + (hints && hints[n].trouve ? " found" : ""));
        item.append(el("span", "quiz-point-mark", hints ? (hints[n].trouve ? "✓" : "•") : "•"), el("span", null, point.idee));
        list.append(item);
      });
      box.append(list);
      if (hints) box.append(el("p", "quiz-note", text.indiceMotsCles));
    }
    root.append(box);

    // The self-assessment goes through the corrector interface: a keyword or AI corrector
    // can replace Engine.correctors.autoEvaluation later without changing this screen.
    const corrector = Engine.correctors.mots_cles || Engine.correctors.ia || Engine.correctors.autoEvaluation;
    root.append(el("h2", "home-section", text.etesVous));
    const choices = el("div", "quiz-self");
    [["savais", text.jeSavais, "good"], ["partiel", text.partiellement, "mid"], ["ignorais", text.jeNeSavaisPas, "bad"]].forEach(([value, label, tone]) => {
      choices.append(button(label, "quiz-self-btn tone-" + tone, () => {
        const graded = corrector.grade(question, { autoEvaluation: value, texte: written });
        record(question, graded.result);
        showCorrection(question, kind, graded.result, { written });
      }));
    });
    root.append(choices);
  }

  /* ------------------------------------------------------------------ */
  /* Recording an answer, correction screen                              */
  /* ------------------------------------------------------------------ */

  const lastMove = {};

  function record(question, result) {
    const before = quiz.bank.progress[question.id] || Engine.newProgress(question.id, now());
    const after = Engine.applyAnswer(before, result, now(), quiz.bank.settings);
    quiz.bank.progress[question.id] = after;
    quiz.lastId = question.id;
    quiz.session.answered += 1;
    if (result === "correct") quiz.session.correct += 1;
    lastMove[question.id] = { from: before.boite, to: after.boite, acquise: after.acquise && !before.acquise, next: after.prochaine_revue };
    persist();
  }

  function showCorrection(question, kind, result, detail) {
    const text = T();
    const root = page();
    const banner = el("div", "quiz-result tone-" + { correct: "good", partial: "mid", wrong: "bad" }[result]);
    banner.append(el("strong", null, text["resultat_" + result]));
    root.append(banner);
    root.append(el("h1", "quiz-question", question.question));

    if (question.type === "qcm") {
      const list = el("div", "quiz-options done");
      question.options.forEach((option, index) => {
        const row = el("div", "quiz-option" + (index === question.reponse ? " right" : index === detail.choix ? " wrong" : ""));
        row.append(el("span", "quiz-option-mark", index === question.reponse ? "✓" : index === detail.choix ? "✗" : ""), el("span", null, option));
        list.append(row);
      });
      root.append(list);
    } else if (question.type === "trou") {
      const box = el("div", "quiz-model");
      if (detail.typed) box.append(el("h2", "quiz-model-title", text.votreReponse), el("p", "quiz-model-text", detail.typed));
      box.append(el("h2", "quiz-model-title", text.reponseAttendue), el("p", "quiz-model-text", question.reponses[0]));
      root.append(box);
    } else if (question.type === "association") {
      const list = el("div", "quiz-options done");
      question.paires.forEach((pair, i) => {
        const right = detail.picks[i] === pair[1];
        const row = el("div", "quiz-option " + (right ? "right" : "wrong"));
        row.append(el("span", "quiz-option-mark", right ? "✓" : "✗"),
          el("span", null, pair[0] + " → " + pair[1] + (right ? "" : "  (" + text.votreReponse.toLowerCase() + " : " + detail.picks[i] + ")")));
        list.append(row);
      });
      root.append(list, el("p", "quiz-note", text.associationScore.replace("{n}", detail.good).replace("{m}", detail.total)));
    } else {
      const box = el("div", "quiz-model");
      box.append(el("h2", "quiz-model-title", text.reponseModele), el("p", "quiz-model-text", question.reponse_modele));
      root.append(box);
    }

    if (question.a_verifier) root.append(el("p", "quiz-warn", text.aVerifier));
    if (question.explication) {
      const explain = el("div", "quiz-explain");
      explain.append(el("h2", "quiz-model-title", text.explication), el("p", "quiz-model-text", question.explication));
      root.append(explain);
    }

    const move = lastMove[question.id];
    if (move) {
      let line;
      if (move.acquise) line = text.deplacementAcquise;
      else if (result === "wrong") line = text.deplacementRetour.replace("{date}", when(move.next));
      else if (result === "partial") line = text.deplacementMeme.replace("{b}", move.to).replace("{date}", when(move.next));
      else line = text.deplacementMonte.replace("{b}", move.to).replace("{date}", when(move.next));
      root.append(el("p", "quiz-move", line));
    }

    const actions = el("div", "quiz-actions");
    actions.append(button(text.suivante, "btn-primary", () => nextQuestion(false)), button(text.terminer, "btn-ghost", finishSession));
    root.append(actions);
  }

  function finishSession() {
    showQuizHome();
  }

  /* ------------------------------------------------------------------ */
  /* Statistics                                                          */
  /* ------------------------------------------------------------------ */

  function showStats() {
    if (!quiz.bank) loadBank();
    const text = T();
    const root = page();
    root.append(backButton(text.retourQuiz, showQuizHome), el("h1", "home-title", text.statistiques));
    const { stats } = counts();
    const summary = el("div", "quiz-summary");
    [[stats.total, text.statTotal], [stats.due, text.statDues], [stats.acquired, text.statAcquises], [stats.successRate === null ? "–" : stats.successRate + " %", text.statTaux]].forEach(([value, label]) => {
      const cell = el("div", "quiz-summary-cell");
      cell.append(el("span", "quiz-summary-value", String(value)), el("span", "quiz-summary-label", label));
      summary.append(cell);
    });
    root.append(summary);

    root.append(el("h2", "home-section", text.repartition));
    const rows = [[text.statNouvelles, stats.fresh, "new"]]
      .concat(stats.boxes.map((count, i) => [text.boite + " " + (i + 1) + " · " + text.tousLes.replace("{n}", quiz.bank.settings.intervalles[i]), count, "b" + (i + 1)]))
      .concat([[text.statAcquises, stats.acquired, "done"]]);
    const max = Math.max(1, ...rows.map((r) => r[1]));
    const chart = el("div", "quiz-bars");
    rows.forEach(([label, count, tone]) => {
      const row = el("div", "quiz-bar-row");
      const track = el("div", "quiz-bar-track");
      const fill = el("div", "quiz-bar-fill tone-" + tone);
      fill.style.width = Math.round((100 * count) / max) + "%";
      track.append(fill);
      row.append(el("span", "quiz-bar-label", label), track, el("span", "quiz-bar-count", String(count)));
      chart.append(row);
    });
    root.append(chart);
    root.append(el("p", "quiz-note", text.noteTaux.replace("{ok}", stats.successes).replace("{partiel}", stats.partials).replace("{ko}", stats.failures)));
  }

  /* ------------------------------------------------------------------ */
  /* Settings and import                                                 */
  /* ------------------------------------------------------------------ */

  function showSettings() {
    if (!quiz.bank) loadBank();
    const text = T();
    const settings = quiz.bank.settings;
    const root = page();
    root.append(backButton(text.retourQuiz, showQuizHome), el("h1", "home-title", text.reglages));

    const save = () => {
      quiz.bank.settings = Engine.normalizeSettings(settings);
      Store.saveSettings(quiz.bank.settings);
      Notifications.syncSnapshot(quiz.bank, quiz.bank.settings).catch(() => {});
      Notifications.schedule(quiz.bank.settings).catch(() => {});
    };

    // --- Notifications
    const notif = el("section", "quiz-card");
    notif.append(el("h2", "quiz-card-title", text.rappels));
    const toggleRow = el("label", "quiz-row");
    const toggle = el("input");
    toggle.type = "checkbox";
    toggle.checked = settings.notifications.actif;
    toggleRow.append(toggle, el("span", null, text.activerRappels));
    notif.append(toggleRow);
    const status = el("p", "quiz-note");
    const hoursBox = el("div", "quiz-hours");
    const renderHours = () => {
      hoursBox.innerHTML = "";
      settings.notifications.heures.forEach((hour, index) => {
        const field = el("div", "quiz-hour");
        const input = el("input", "input");
        input.type = "time";
        input.value = hour;
        input.setAttribute("aria-label", text.heure + " " + (index + 1));
        input.addEventListener("change", () => {
          if (!/^\d\d:\d\d$/.test(input.value)) return;
          settings.notifications.heures[index] = input.value;
          settings.notifications.heures = Array.from(new Set(settings.notifications.heures)).sort();
          save();
          renderHours();
        });
        field.append(input);
        if (settings.notifications.heures.length > 1) {
          const remove = el("button", "dx-remove", "×");
          remove.type = "button";
          remove.setAttribute("aria-label", text.retirerHeure);
          remove.addEventListener("click", () => { settings.notifications.heures.splice(index, 1); save(); renderHours(); });
          field.append(remove);
        }
        hoursBox.append(field);
      });
      if (settings.notifications.heures.length < 3) {
        const add = button("+ " + text.ajouterHeure, "btn-ghost", () => {
          const taken = new Set(settings.notifications.heures);
          const candidate = ["08:00", "13:00", "19:00", "10:00", "16:00", "21:00"].find((h) => !taken.has(h)) || "12:00";
          settings.notifications.heures.push(candidate);
          settings.notifications.heures.sort();
          save();
          renderHours();
        });
        hoursBox.append(add);
      }
    };
    const refreshStatus = async () => {
      const permission = await Notifications.permissionState();
      status.textContent = permission === "unsupported" ? text.notifNonSupporte
        : permission === "denied" ? text.notifRefusees
        : permission === "granted" ? text.notifAutorisees : text.notifAutoriser;
    };
    toggle.addEventListener("change", async () => {
      settings.notifications.actif = toggle.checked;
      if (toggle.checked) await Notifications.requestPermission();
      save();
      refreshStatus();
    });
    renderHours();
    notif.append(hoursBox, status);
    const test = button(text.testerRappel, "btn-ghost", async () => {
      const permission = await Notifications.requestPermission();
      refreshStatus();
      const sent = permission === "granted" && await Notifications.sendTest({ questions: quiz.bank.questions, progress: quiz.bank.progress });
      showToastMessage(sent ? text.rappelEnvoye : text.rappelImpossible);
    });
    notif.append(test, el("p", "quiz-note", text.noteRappels));
    root.append(notif);
    refreshStatus();

    // --- Daily limit
    const limit = el("section", "quiz-card");
    limit.append(el("h2", "quiz-card-title", text.limite));
    const limitInput = el("input", "input");
    limitInput.type = "number"; limitInput.min = "1"; limitInput.max = "500";
    limitInput.value = String(settings.limiteQuotidienne);
    limitInput.setAttribute("aria-label", text.limite);
    limitInput.addEventListener("change", () => { settings.limiteQuotidienne = Number(limitInput.value); save(); limitInput.value = String(quiz.bank.settings.limiteQuotidienne); });
    limit.append(limitInput, el("p", "quiz-note", text.noteLimite));
    root.append(limit);

    // --- Intervals
    const intervals = el("section", "quiz-card");
    intervals.append(el("h2", "quiz-card-title", text.intervalles));
    const grid = el("div", "quiz-intervals");
    settings.intervalles.forEach((days, index) => {
      const cell = el("label", "quiz-interval");
      const input = el("input", "input");
      input.type = "number"; input.min = "1"; input.max = "365";
      input.value = String(days);
      input.addEventListener("change", () => {
        const next = settings.intervalles.slice();
        next[index] = Number(input.value);
        settings.intervalles = next;
        save();
        settings.intervalles = quiz.bank.settings.intervalles;
        input.value = String(settings.intervalles[index]);
      });
      cell.append(el("span", null, text.boite + " " + (index + 1)), input);
      grid.append(cell);
    });
    intervals.append(grid, el("p", "quiz-note", text.noteIntervalles));
    intervals.append(button(text.parDefaut, "btn-ghost", () => {
      settings.intervalles = Engine.DEFAULT_SETTINGS.intervalles.slice();
      save();
      showSettings();
    }));
    root.append(intervals);

    // --- Import
    root.append(buildImportCard());
  }

  function buildImportCard() {
    const text = T();
    const card = el("section", "quiz-card");
    card.append(el("h2", "quiz-card-title", text.importTitre));
    const meta = quiz.bank.meta;
    card.append(el("p", "quiz-note", meta
      ? text.importActuel.replace("{nom}", meta.quiz).replace("{v}", meta.version).replace("{n}", quiz.bank.questions.length)
      : text.importAucun));
    const result = el("div", "quiz-import-result");
    const input = el("input");
    input.type = "file";
    input.accept = "application/json,.json";
    input.hidden = true;
    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      input.value = "";
      if (file) readImportFile(file, result);
    });
    card.append(input, button(text.importer, "btn-blue btn-block", () => input.click()), result);
    card.append(el("p", "quiz-note", text.importNote));
    card.append(button(text.remettreAZero, "btn-ghost", () => {
      if (typeof window.confirm === "function" && !window.confirm(text.remettreAZeroConfirm)) return;
      Store.resetProgress(quiz.bank.questions, now());
      quiz.bank = Store.load();
      Notifications.syncSnapshot(quiz.bank, quiz.bank.settings).catch(() => {});
      showToastMessage(text.progressionRemise);
    }));
    return card;
  }

  function showErrors(container, errors) {
    const text = T();
    container.innerHTML = "";
    const box = el("div", "quiz-errors");
    box.append(el("strong", null, text.importErreur));
    const list = el("ul");
    errors.slice(0, 12).forEach((message) => list.append(el("li", null, message)));
    if (errors.length > 12) list.append(el("li", null, text.autresErreurs.replace("{n}", errors.length - 12)));
    box.append(list, el("p", "quiz-note", text.importRien));
    container.append(box);
  }

  function readImportFile(file, container) {
    const text = T();
    container.innerHTML = "";
    const reader = new FileReader();
    reader.onerror = () => showErrors(container, [text.lectureImpossible]);
    reader.onload = () => {
      let data;
      try {
        data = JSON.parse(String(reader.result).replace(/^\uFEFF/, ""));
      } catch (error) {
        showErrors(container, [text.jsonInvalide + " (" + error.message + ")"]);
        return;
      }
      const check = Engine.validateQuizFile(data);
      if (!check.ok) { showErrors(container, check.errors); return; }
      previewImport(check.quiz, container);
    };
    reader.readAsText(file);
  }

  /** Shows what the import will do, then asks (only the absent questions need a decision). */
  function previewImport(file, container) {
    const text = T();
    container.innerHTML = "";
    const bank = quiz.bank;
    const report = Engine.mergeQuiz({ questions: bank.questions, progress: bank.progress }, file, now());
    const box = el("div", "quiz-preview");
    box.append(el("strong", null, text.importPret.replace("{nom}", file.quiz).replace("{v}", file.version)));
    const list = el("ul");
    list.append(el("li", null, text.importAjoutees.replace("{n}", report.added.length)));
    list.append(el("li", null, text.importMisesAJour.replace("{n}", report.updated.length)));
    list.append(el("li", null, text.importInchangees.replace("{n}", report.unchanged.length)));
    box.append(list);
    const actions = el("div", "quiz-actions");
    const done = (removeAbsent) => {
      applyImport(file, removeAbsent);
      showToastMessage(text.importTermine);
      showSettings();
    };
    if (report.absentes.length) {
      box.append(el("p", "quiz-warn", text.importAbsentes.replace("{n}", report.absentes.length)));
      actions.append(
        button(text.importGarder, "btn-primary", () => done(false)),
        button(text.importSupprimer, "btn-ghost", () => {
          if (typeof window.confirm === "function" && !window.confirm(text.importSupprimerConfirm.replace("{n}", report.absentes.length))) return;
          done(true);
        })
      );
    } else {
      actions.append(button(text.importConfirmer, "btn-primary", () => done(false)));
    }
    actions.append(button(text.annuler, "btn-ghost", () => { container.innerHTML = ""; }));
    box.append(actions);
    container.append(box);
  }

  /* ------------------------------------------------------------------ */
  /* Entry points                                                        */
  /* ------------------------------------------------------------------ */

  /** Opens the quiz (home, or straight on a question when coming from a notification). */
  async function open(options) {
    loadBank();
    if (!quiz.loaded) {
      quiz.loaded = true;
      const report = await syncBundledQuiz();
      if (report && report.added.length + report.updated.length > 0 && quiz.bank.questions.length > 0) {
        showToastMessage(T().miseAJourAuto.replace("{a}", report.added.length).replace("{u}", report.updated.length));
      }
    }
    Notifications.schedule(quiz.bank.settings).catch(() => {});
    if (options && options.questionId !== undefined && options.questionId !== null) nextQuestion(true, options.questionId);
    else showQuizHome();
  }

  /** Small summary for the main home tile (synchronous: localStorage only). */
  function summary() {
    const bank = Store.load();
    if (bank.questions.length === 0) return { empty: true, due: 0, fresh: 0 };
    const stats = Engine.computeStats({ questions: bank.questions, progress: bank.progress }, now(), null);
    return { empty: false, due: stats.due, fresh: stats.fresh };
  }

  return { open, summary, ICON_QUIZ, _state: quiz };
})();
