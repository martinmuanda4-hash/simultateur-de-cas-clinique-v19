# Module Quiz (révision espacée, système de Leitner)

## Fichiers
- `quiz-engine.js` : toute la logique (validation, fusion, boîtes, choix de la question, statistiques, décision de rappel, correcteurs). Aucun lien avec l'écran. Testée par `node tools/test-quiz.js`.
- `quiz-store.js` : stockage local, en trois enregistrements séparés (questions, progression, réglages).
- `quiz-notifications.js` : rappels locaux (partagé avec `sw.js`).
- `quiz-ui.js` : les écrans. Les textes français sont dans `data/interface.json`, rubrique `quiz`.
- `data/quiz.json` : le fichier de questions (exemple de 12 questions).

## Format de quiz.json
Comme dans votre cahier des charges. Précisions :
- `id` : nombre entier unique, ne jamais le réutiliser pour une autre question.
- `difficulte` : 1, 2 ou 3.
- `type` : `qcm` ou `ouverte`.
- `reponse` (QCM) : **numéro de la bonne option en commençant à 0** (0 = première option).
- `points_cles` et `explication` sont facultatifs.

## Mettre à jour les questions
1. Remplacez `data/quiz.json` sur le site en **augmentant `version`** : les appareils fusionnent le fichier automatiquement à l'ouverture du quiz (ajouts et modifications seulement, rien n'est jamais supprimé).
2. Ou bien, dans l'application : Quiz, Réglages, « Importer des questions ». Le fichier est vérifié, un résumé est affiché, et les questions absentes du nouveau fichier ne sont supprimées que si vous le confirmez.

## Règles
- Intervalles par défaut : 1, 2, 4, 7, 15 jours (modifiables dans les réglages, ou dans `DEFAULT_SETTINGS` de `quiz-engine.js`).
- Bonne réponse : boîte + 1. Une réussite en boîte 5 rend la question « acquise » (plus proposée, sauf en révision libre). Mauvaise : boîte 1. Partielle : même boîte.
- Un retard ne fait jamais descendre une question. Une révision en avance compte normalement.
- Prochaine question : la plus en retard parmi les dues, sinon une nouvelle, sinon une révision libre. Limite quotidienne : 30 par défaut, jamais bloquante.

## Corriger automatiquement plus tard
L'écran appelle un « correcteur » : `QuizEngine.correctors.autoEvaluation` aujourd'hui. Pour une correction par mots-clés ou IA, ajoutez `QuizEngine.correctors.mots_cles` (ou `.ia`) avec une méthode `grade(question, reponse) -> { result: "correct" | "partial" | "wrong" }` : `quiz-ui.js` l'utilise dès qu'il existe, sans autre changement. `QuizEngine.detectKeyPoints` repère déjà les points clés dans le texte de l'étudiant, à titre indicatif.

## Rappels : ce qui est possible
Sans serveur d'envoi, un téléphone ne peut pas être réveillé à la minute près. Le module combine : vérification chaque minute quand l'application est ouverte, vérification à l'ouverture, et vérification en arrière-plan quand le navigateur l'autorise (application installée sur Chrome Android). Sur iPhone, les rappels hors application nécessitent un serveur de notifications (étape suivante possible).

## Format « cartes » (le quiz d'anatomie)

Un fichier peut contenir `"cartes"` au lieu de `"questions"`. Chaque carte porte **une seule idée**, avec jusqu'à 4 variantes : `reconnaissance` (`qcm` ou `vrai_faux`), `association`, `trou`, `libre`. L'application choisit la variante selon la boîte Leitner (`formats_par_boite`, par défaut : boîte 1 reconnaissance, boîtes 2-3 trou, boîtes 4-5 libre). Si la variante voulue manque, elle prend la plus proche. `reponse` d'un QCM = numéro de la bonne option, **en commençant à 0**. Une carte avec `"a_verifier": true` affiche un rappel de confirmer avec le cours. Les sous-thèmes servent de filtres. Le champ `lies` est conservé mais pas encore utilisé.
Le fichier `data/quiz.json` est maintenant le quiz d'anatomie ; l'ancien quiz d'exemple est dans `tools/fixtures/`.
