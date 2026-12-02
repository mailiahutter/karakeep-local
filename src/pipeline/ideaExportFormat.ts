/**
 * Export des idées, lisible par une IA (demande du 2 décembre).
 *
 * Karakeep réunit tout ce que Simon a trouvé bien — recettes, aménagements,
 * dépôts GitHub, skills Claude… Cet export part vers Proton Drive, où Claude
 * le lit sur le PC pour retenir ses goûts et lui reproposer ces idées.
 *
 * Deux fichiers, toujours les mêmes noms, réécrits seulement si quelque chose
 * a changé :
 * - `karakeep-idees.json` : la référence, un objet par idée ;
 * - `karakeep-idees.md` : le même contenu, groupé par thème, à lire d'un œil.
 *
 * Module pur, sans React Native : testé sous Node.
 */

export const EXPORT_FORMAT_VERSION = 1;
export const JSON_NAME = "karakeep-idees.json";
export const MD_NAME = "karakeep-idees.md";

/** Une idée telle qu'exportée. */
export interface IdeaExport {
  id: string;
  titre: string;
  lien: string;
  theme: string | null;
  sous_theme: string | null;
  tags: string[];
  /** Résumé du modèle, sinon description de la page. */
  resume: string | null;
  /** Ce que le modèle a compris du document, en une phrase. */
  sujet: string | null;
  /** Ce que le modèle a vu dans les images ou entendu dans la vidéo. */
  medias: string | null;
  /** Avis de Simon : sa note, ses passages surlignés, son coup de cœur. */
  note_simon: string | null;
  passages_surlignes: { texte: string; note: string | null }[];
  favori: boolean;
  archive: boolean;
  source: string;
  site: string | null;
  /** Dates ISO (AAAA-MM-JJ). */
  ajoute_le: string;
  modifie_le: string;
}

export interface ExportFile {
  format: number;
  application: "Karakeep Local";
  genere_le: string;
  nombre: number;
  idees: IdeaExport[];
}

export function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Empreinte du contenu, date de génération exclue : si rien n'a changé
 * depuis la dernière nuit, rien n'est réécrit (FNV-1a 32 bits, suffisant
 * pour détecter un changement).
 */
export function fingerprint(ideas: IdeaExport[]): string {
  const text = JSON.stringify(ideas);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${ideas.length}-${h.toString(16)}`;
}

/** Ordre stable : les plus récentes d'abord, puis par identifiant. */
export function sortIdeas(ideas: IdeaExport[]): IdeaExport[] {
  return [...ideas].sort((a, b) =>
    a.ajoute_le === b.ajoute_le ? a.id.localeCompare(b.id) : a.ajoute_le < b.ajoute_le ? 1 : -1,
  );
}

export function buildJson(ideas: IdeaExport[], now: number): string {
  const file: ExportFile = {
    format: EXPORT_FORMAT_VERSION,
    application: "Karakeep Local",
    genere_le: new Date(now).toISOString(),
    nombre: ideas.length,
    idees: ideas,
  };
  return JSON.stringify(file, null, 1);
}

function oneLine(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

export function buildMarkdown(ideas: IdeaExport[], now: number): string {
  const out: string[] = [
    "# Karakeep — idées de Simon",
    "",
    `Généré le ${isoDay(now)} par Karakeep Local. ${ideas.length} idées.`,
    "Ce sont des idées que Simon a trouvées bien et gardées. ★ = favori.",
    `Données complètes : \`${JSON_NAME}\`.`,
    "",
  ];
  const groups = new Map<string, IdeaExport[]>();
  for (const idea of ideas) {
    const key = idea.theme ?? "Non rangé";
    const list = groups.get(key) ?? [];
    list.push(idea);
    groups.set(key, list);
  }
  const keys = [...groups.keys()].sort((a, b) =>
    a === "Non rangé" ? 1 : b === "Non rangé" ? -1 : a.localeCompare(b, "fr"),
  );
  for (const key of keys) {
    const list = groups.get(key)!;
    out.push(`## ${key} (${list.length})`, "");
    for (const idea of list) {
      const star = idea.favori ? "★ " : "";
      const sub = idea.sous_theme ? ` — ${idea.sous_theme}` : "";
      out.push(`### ${star}${oneLine(idea.titre) || idea.lien}${sub}`);
      out.push(`- Lien : ${idea.lien}`);
      out.push(`- Ajouté le ${idea.ajoute_le}${idea.archive ? " (archivé)" : ""}`);
      if (idea.tags.length) out.push(`- Tags : ${idea.tags.join(", ")}`);
      if (idea.resume) out.push(`- Résumé : ${oneLine(idea.resume)}`);
      if (idea.note_simon) out.push(`- Note de Simon : ${oneLine(idea.note_simon)}`);
      for (const h of idea.passages_surlignes) {
        out.push(`- Surligné : « ${oneLine(h.texte)} »${h.note ? ` — ${oneLine(h.note)}` : ""}`);
      }
      out.push("");
    }
  }
  return out.join("\n");
}
