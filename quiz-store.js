/*
 * MEDIC'S – Quiz storage (on the device only, no online sync).
 *
 * Three separate records, so that replacing the questions never touches the progress:
 *   medics:quiz:questions : { quiz, version, importedAt, questions: [...] }   (from quiz.json)
 *   medics:quiz:progress  : { "<id>": { id, boite, prochaine_revue, nb_reussites, nb_echecs, ... } }
 *   medics:quiz:settings  : reminder hours, intervals, daily limit
 * Falls back to memory when localStorage is blocked (private window), so the app never crashes.
 */
(function (root, factory) {
  root.QuizStore = factory(root.QuizEngine);
})(typeof self !== "undefined" ? self : this, function (Engine) {
  "use strict";

  const KEYS = {
    questions: "medics:quiz:questions",
    progress: "medics:quiz:progress",
    settings: "medics:quiz:settings"
  };
  const memory = {};

  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return key in memory ? memory[key] : fallback;
      return JSON.parse(raw);
    } catch (error) {
      return key in memory ? memory[key] : fallback;
    }
  }

  function write(key, value) {
    memory[key] = value;
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (error) { return false; }
  }

  /** Whole bank as the engine expects it: { questions, progress }, plus meta and settings. */
  function load() {
    const file = read(KEYS.questions, null);
    const progress = read(KEYS.progress, {});
    return {
      meta: file ? { quiz: file.quiz, version: file.version, importedAt: file.importedAt } : null,
      questions: file && Array.isArray(file.questions) ? file.questions : [],
      progress: progress && typeof progress === "object" ? progress : {},
      settings: Engine.normalizeSettings(read(KEYS.settings, null))
    };
  }

  function saveQuestions(meta, questions) {
    return write(KEYS.questions, { quiz: meta.quiz, version: meta.version, importedAt: new Date().toISOString(), questions });
  }

  function saveProgress(progress) { return write(KEYS.progress, progress); }

  function saveSettings(settings) { return write(KEYS.settings, Engine.normalizeSettings(settings)); }

  function resetProgress(questions, now) {
    const progress = {};
    questions.forEach((q) => { progress[q.id] = Engine.newProgress(q.id, now || new Date()); });
    return write(KEYS.progress, progress) && progress;
  }

  return { KEYS, load, saveQuestions, saveProgress, saveSettings, resetProgress };
});
