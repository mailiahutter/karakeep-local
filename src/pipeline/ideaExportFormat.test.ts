import assert from "node:assert/strict";
import { test } from "node:test";

import { buildJson, buildMarkdown, fingerprint, sortIdeas, type IdeaExport } from "./ideaExportFormat.ts";

const idea = (over: Partial<IdeaExport> = {}): IdeaExport => ({
  id: "a",
  titre: "Pain au levain",
  lien: "https://exemple.ch/pain",
  theme: "Cuisine",
  sous_theme: "Recettes",
  tags: ["pain", "levain"],
  resume: "Une recette de pain\nau levain.",
  sujet: null,
  medias: null,
  note_simon: "À essayer ce week-end",
  passages_surlignes: [{ texte: "72 h de fermentation", note: null }],
  favori: true,
  archive: false,
  source: "website",
  site: "exemple.ch",
  ajoute_le: "2026-11-30",
  modifie_le: "2026-12-01",
  ...over,
});

test("l'empreinte ne change que si le contenu change", () => {
  const a = [idea()];
  assert.equal(fingerprint(a), fingerprint([idea()]));
  assert.notEqual(fingerprint(a), fingerprint([idea({ note_simon: "Fait, excellent" })]));
});

test("le JSON porte toutes les idées et se relit", () => {
  const parsed = JSON.parse(buildJson([idea(), idea({ id: "b" })], 0));
  assert.equal(parsed.nombre, 2);
  assert.equal(parsed.idees[0].lien, "https://exemple.ch/pain");
  assert.deepEqual(parsed.idees[0].tags, ["pain", "levain"]);
});

test("le Markdown groupe par thème, non rangé en dernier", () => {
  const md = buildMarkdown(
    [idea({ id: "x", theme: null, titre: "Sans thème" }), idea(), idea({ id: "g", theme: "GitHub", titre: "Repo" })],
    0,
  );
  const cuisine = md.indexOf("## Cuisine");
  const github = md.indexOf("## GitHub");
  const none = md.indexOf("## Non rangé");
  assert.ok(cuisine > 0 && github > cuisine && none > github);
  assert.match(md, /### ★ Pain au levain — Recettes/);
  assert.match(md, /Résumé : Une recette de pain au levain\./);
  assert.match(md, /Note de Simon : À essayer ce week-end/);
  assert.match(md, /Surligné : « 72 h de fermentation »/);
});

test("tri stable, plus récentes d'abord", () => {
  const sorted = sortIdeas([idea({ id: "b", ajoute_le: "2026-01-01" }), idea({ id: "c" }), idea({ id: "a" })]);
  assert.deepEqual(sorted.map((i) => i.id), ["a", "c", "b"]);
});
