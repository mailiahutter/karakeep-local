import * as FileSystem from "expo-file-system/legacy";

import { getDb } from "../db/client";
import {
  JSON_NAME,
  MD_NAME,
  buildJson,
  buildMarkdown,
  fingerprint,
  isoDay,
  sortIdeas,
  type IdeaExport,
} from "./ideaExportFormat";

const SAF = FileSystem.StorageAccessFramework;

/**
 * Export automatique des idées vers un dossier choisi une fois avec le
 * sélecteur d'Android — un dossier de Proton Drive, pour que Claude le lise
 * sur le PC. Voir `ideaExportFormat.ts` pour le contenu.
 *
 * Fait pendant la séance de nuit, sur secteur, et seulement si quelque chose
 * a changé depuis le dernier export. L'autorisation sur le dossier est
 * conservée par Android : l'écriture se fait ensuite sans interface.
 */
const KEY_DIR = "ideaExport.dirUri";
const KEY_HASH = "ideaExport.hash";
const KEY_FILES = "ideaExport.files";
const KEY_LAST = "ideaExport.last";

export interface ExportStatus {
  dirUri: string | null;
  /** Dernier export : quand, et ce qui s'est passé. */
  last: { at: number; message: string } | null;
}

async function getSetting(key: string): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>("SELECT value FROM settings WHERE key = ?", [key]);
  return row?.value ?? null;
}

async function setSetting(key: string, value: string | null): Promise<void> {
  const db = await getDb();
  if (value === null) await db.runAsync("DELETE FROM settings WHERE key = ?", [key]);
  else
    await db.runAsync(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [key, value],
    );
}

export async function exportStatus(): Promise<ExportStatus> {
  const dirUri = await getSetting(KEY_DIR);
  let last: ExportStatus["last"] = null;
  try {
    const raw = await getSetting(KEY_LAST);
    if (raw) last = JSON.parse(raw);
  } catch {
    // Valeur illisible : on l'ignore.
  }
  return { dirUri, last };
}

/** Nom lisible du dossier, tiré de son adresse SAF. */
export function folderLabel(dirUri: string): string {
  const id = decodeURIComponent(dirUri.split("/tree/")[1] ?? dirUri);
  const path = id.includes(":") ? id.slice(id.indexOf(":") + 1) : id;
  const provider = dirUri.match(/content:\/\/([^/]+)/)?.[1] ?? "";
  const where = provider.includes("proton") ? "Proton Drive" : provider.includes("externalstorage") ? "Téléphone" : provider;
  return `${where} › ${path || "racine"}`;
}

/**
 * Ouvre le sélecteur de dossiers d'Android. Faux si Simon a annulé.
 * Le prochain export réécrit tout, dans le nouveau dossier.
 */
export async function chooseExportFolder(): Promise<boolean> {
  const res = await SAF.requestDirectoryPermissionsAsync();
  if (!res.granted) return false;
  await setSetting(KEY_DIR, res.directoryUri);
  await setSetting(KEY_HASH, null);
  await setSetting(KEY_FILES, null);
  return true;
}

export async function collectIdeas(): Promise<IdeaExport[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    id: string;
    url: string;
    title: string | null;
    description: string | null;
    summary: string | null;
    subject: string | null;
    media_description: string | null;
    note: string | null;
    favourited: number;
    archived: number;
    source_kind: string | null;
    site_name: string | null;
    created_at: number;
    updated_at: number;
    theme: string | null;
    subtheme: string | null;
  }>(
    `SELECT b.id, b.url, b.title, b.description, b.summary, b.subject, b.media_description,
            b.note, b.favourited, b.archived, b.source_kind, b.site_name, b.created_at, b.updated_at,
            t.name AS theme, s.name AS subtheme
       FROM bookmarks b
       LEFT JOIN themes t ON t.id = b.theme_id
       LEFT JOIN subthemes s ON s.id = b.subtheme_id`,
  );
  const tagRows = await db.getAllAsync<{ bookmark_id: string; name: string }>(
    `SELECT bt.bookmark_id, t.name FROM bookmark_tags bt JOIN tags t ON t.id = bt.tag_id ORDER BY t.name`,
  );
  const highlightRows = await db.getAllAsync<{ bookmark_id: string; text: string; note: string | null }>(
    `SELECT bookmark_id, text, note FROM highlights ORDER BY bookmark_id, position`,
  );
  const tags = new Map<string, string[]>();
  for (const r of tagRows) tags.set(r.bookmark_id, [...(tags.get(r.bookmark_id) ?? []), r.name]);
  const highlights = new Map<string, { texte: string; note: string | null }[]>();
  for (const r of highlightRows) {
    highlights.set(r.bookmark_id, [...(highlights.get(r.bookmark_id) ?? []), { texte: r.text, note: r.note || null }]);
  }
  return sortIdeas(
    rows.map((r) => ({
      id: r.id,
      titre: r.title ?? "",
      lien: r.url,
      theme: r.theme,
      sous_theme: r.subtheme,
      tags: tags.get(r.id) ?? [],
      resume: r.summary || r.description || null,
      sujet: r.subject || null,
      medias: r.media_description || null,
      note_simon: r.note || null,
      passages_surlignes: highlights.get(r.id) ?? [],
      favori: r.favourited === 1,
      archive: r.archived === 1,
      source: r.source_kind ?? "website",
      site: r.site_name,
      ajoute_le: isoDay(r.created_at),
      modifie_le: isoDay(r.updated_at),
    })),
  );
}

/**
 * Remplace un fichier de l'export. On efface l'ancien puis on en crée un
 * neuf : réécrire sur place, c'est risquer qu'un fournisseur garde la fin
 * d'un contenu plus long (ouverture en « w » sans troncature).
 */
async function replaceFile(dirUri: string, name: string, mime: string, content: string, previous: string[]): Promise<string> {
  for (const uri of previous) {
    await SAF.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
  }
  const uri = await SAF.createFileAsync(dirUri, name, mime);
  await SAF.writeAsStringAsync(uri, content);
  return uri;
}

/** Adresses des fichiers de l'export déjà présents : mémorisées, ou retrouvées par leur nom. */
async function existing(dirUri: string, name: string, remembered: string | undefined): Promise<string[]> {
  const found = new Set<string>(remembered ? [remembered] : []);
  try {
    for (const uri of await SAF.readDirectoryAsync(dirUri)) {
      if (decodeURIComponent(uri).endsWith(`/${name}`)) found.add(uri);
    }
  } catch {
    // Fournisseur qui ne liste pas : on se contente de l'adresse mémorisée.
  }
  return [...found];
}

/**
 * Exporte si un dossier est choisi et que quelque chose a changé.
 * Renvoie un message pour le journal, ou null s'il n'y avait rien à faire.
 * `force` : réécrit même sans changement (bouton « Exporter maintenant »).
 */
export async function exportIdeasIfChanged(force = false): Promise<string | null> {
  const dirUri = await getSetting(KEY_DIR);
  if (!dirUri) return null;
  const ideas = await collectIdeas();
  const hash = fingerprint(ideas);
  if (!force && hash === (await getSetting(KEY_HASH))) return null;

  let files: Record<string, string> = {};
  try {
    files = JSON.parse((await getSetting(KEY_FILES)) ?? "{}");
  } catch {
    files = {};
  }
  const now = Date.now();
  try {
    const jsonUri = await replaceFile(
      dirUri,
      JSON_NAME,
      "application/json",
      buildJson(ideas, now),
      await existing(dirUri, JSON_NAME, files.json),
    );
    const mdUri = await replaceFile(
      dirUri,
      MD_NAME,
      "text/markdown",
      buildMarkdown(ideas, now),
      await existing(dirUri, MD_NAME, files.md),
    );
    await setSetting(KEY_FILES, JSON.stringify({ json: jsonUri, md: mdUri }));
    await setSetting(KEY_HASH, hash);
    const message = `Export des idées : ${ideas.length} idées écrites dans ${folderLabel(dirUri)}.`;
    await setSetting(KEY_LAST, JSON.stringify({ at: now, message }));
    return message;
  } catch (err) {
    const message = `Export des idées impossible : ${(err as Error).message}`;
    await setSetting(KEY_LAST, JSON.stringify({ at: now, message }));
    return message;
  }
}
