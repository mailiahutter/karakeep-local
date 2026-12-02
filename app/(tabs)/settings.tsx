import { Ionicons } from "@expo/vector-icons";
import * as WebBrowser from "expo-web-browser";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";

import { isModelInstalled } from "../../src/ai/download";
import { findModel, formatBytes } from "../../src/ai/models";
import { countBookmarks } from "../../src/db/bookmarks";
import {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSetting,
  type Settings,
} from "../../src/db/settings";
import { listTags } from "../../src/db/tags";
import { backupAndShare, lastBackupAt } from "../../src/pipeline/backup";
import {
  chooseExportFolder,
  exportIdeasIfChanged,
  exportStatus,
  folderLabel,
  type ExportStatus,
} from "../../src/pipeline/ideaExport";
import {
  countBelow,
  getAutoAdjust,
  getThreshold,
  setAutoAdjust,
  setThreshold,
} from "../../src/db/verify";
import { Card, Row, SectionTitle } from "../../src/ui/components";
import { currentBuild, currentVersion, releasesUrl } from "../../src/update/updater";
import { spacing, useTheme } from "../../src/ui/theme";

export default function SettingsScreen() {
  const t = useTheme();
  const router = useRouter();

  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [modelReady, setModelReady] = useState(false);
  const [stats, setStats] = useState({ total: 0, archived: 0, tags: 0 });

  const refresh = useCallback(async () => {
    const s = await loadSettings();
    setSettings(s);

    const model = findModel(s.modelId);
    setModelReady(model ? await isModelInstalled(model) : false);

    const counts = await countBookmarks();
    const tags = await listTags();
    setStats({
      total: counts.total,
      archived: counts.archived,
      tags: tags.length,
    });
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const update = useCallback(
    async <K extends keyof Settings>(key: K, value: Settings[K]) => {
      // Optimiste : l'interrupteur ne doit pas attendre l'écriture SQLite.
      setSettings((prev) => ({ ...prev, [key]: value }));
      await saveSetting(key, value);
    },
    [],
  );

  const model = findModel(settings.modelId);

  return (
    <ScrollView
      style={{ backgroundColor: t.bg }}
      contentContainerStyle={styles.content}
    >
      <View>
        <SectionTitle>Intelligence artificielle</SectionTitle>
        <Card>
          <Row style={styles.between}>
            <View style={styles.grow}>
              <Text style={[styles.label, { color: t.text }]}>
                Modèle de tagging
              </Text>
              <Text style={[styles.hint, { color: t.textMuted }]}>
                {model
                  ? `${model.label} · ${formatBytes(model.bytes)}`
                  : "Aucun modèle sélectionné"}
              </Text>
            </View>
            <Row>
              <Ionicons
                name={modelReady ? "checkmark-circle" : "alert-circle-outline"}
                size={18}
                color={modelReady ? t.success : t.warning}
              />
              <Text
                style={[
                  styles.badge,
                  { color: modelReady ? t.success : t.warning },
                ]}
              >
                {modelReady ? "Installé" : "Absent"}
              </Text>
            </Row>
          </Row>

          <NavRow
            icon="cube-outline"
            label="Gérer le modèle"
            onPress={() => router.push("/settings/model")}
          />

          <NavRow
            icon="sync-outline"
            label="Travail en arrière-plan"
            hint="Vérifie qu'Android réveille bien l'application pour traiter les liens."
            onPress={() => router.push("/settings/background")}
          />

          <NavRow
            icon="albums-outline"
            label="Mes tiroirs"
            hint="Créer, renommer, choisir n'importe quel emoji, expliquer à l'IA ce qui va dedans."
            onPress={() => router.push("/settings/themes")}
          />

          <NavRow
            icon="chatbubble-ellipses-outline"
            label="Retours sur l'IA"
            hint="Juge les propositions du modèle, puis transmets tes remarques."
            onPress={() => router.push("/settings/feedback")}
          />

          <NavRow
            icon="logo-instagram"
            label="Compte Instagram"
            hint="Sans session, Instagram masque légendes et carrousels."
            onPress={() => router.push("/settings/instagram")}
          />

          <ToggleRow
            label="Tagger automatiquement"
            hint="Génère des tags après chaque enregistrement."
            value={settings.autoTag}
            onChange={(v) => void update("autoTag", v)}
          />
          <ToggleRow
            label="Lire le contenu des pages"
            hint="Télécharge et extrait le texte pour la recherche plein texte."
            value={settings.autoFetch}
            onChange={(v) => void update("autoFetch", v)}
          />
        </Card>
      </View>

      <VerificationCard />

      <BackupCard />

      <IdeaExportCard />

      <View>
        <SectionTitle>Bibliothèque</SectionTitle>
        <Card>
          <Row style={styles.between}>
            <Text style={[styles.label, { color: t.text }]}>Liens</Text>
            <Text style={[styles.value, { color: t.textMuted }]}>
              {stats.total}
            </Text>
          </Row>
          <Row style={styles.between}>
            <Text style={[styles.label, { color: t.text }]}>Archivés</Text>
            <Text style={[styles.value, { color: t.textMuted }]}>
              {stats.archived}
            </Text>
          </Row>
          <Row style={styles.between}>
            <Text style={[styles.label, { color: t.text }]}>Tags</Text>
            <Text style={[styles.value, { color: t.textMuted }]}>
              {stats.tags}
            </Text>
          </Row>
          <Text style={[styles.hint, { color: t.textFaint }]}>
            Toutes les données sont stockées sur cet appareil. Aucun serveur,
            aucun compte, aucune synchronisation.
          </Text>
        </Card>
      </View>

      <View>
        <SectionTitle>Application</SectionTitle>
        <Card>
          <Row style={styles.between}>
            <Text style={[styles.label, { color: t.text }]}>Version</Text>
            <Text style={[styles.value, { color: t.textMuted }]}>
              {currentVersion()} ({currentBuild()})
            </Text>
          </Row>

          <NavRow
            icon="cloud-download-outline"
            label="Rechercher une mise à jour"
            hint="Interroge les nouvelles versions publiées sur GitHub."
            onPress={() => router.push("/settings/update")}
            highlight
          />

          <NavRow
            icon="logo-github"
            label="Voir les versions publiées"
            onPress={() => void WebBrowser.openBrowserAsync(releasesUrl())}
          />
        </Card>
        <Text style={[styles.footer, { color: t.textFaint }]}>
          Karakeep Local — dérivé de karakeep-app/karakeep, sous licence
          AGPL-3.0.
        </Text>
      </View>
    </ScrollView>
  );
}

/**
 * Le seuil de vérification : une idée rangée avec moins de certitude est
 * montrée dans « À vérifier ». Il s'ajuste seul avec les corrections.
 */
function VerificationCard() {
  const t = useTheme();
  const [threshold, setT] = useState<number | null>(null);
  const [auto, setAuto] = useState(true);
  const [below, setBelow] = useState(0);

  const refresh = useCallback(async () => {
    const value = await getThreshold();
    setT(value);
    setAuto(await getAutoAdjust());
    setBelow(await countBelow(value));
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  if (threshold === null) return null;
  const pct = Math.round(threshold * 100);
  const step = (delta: number) => {
    const next = Math.min(0.95, Math.max(0.4, Math.round((threshold + delta) * 100) / 100));
    void setThreshold(next).then(refresh);
  };

  return (
    <View>
      <SectionTitle>Vérification</SectionTitle>
      <Card>
        <Row style={styles.between}>
          <View style={styles.grow}>
            <Text style={[styles.label, { color: t.text }]}>Me montrer seulement les doutes</Text>
            <Text style={[styles.hint, { color: t.textMuted }]}>
              Une idée rangée avec moins de {pct} % de certitude te sera montrée. Avec ce seuil,{" "}
              {below} idée{below > 1 ? "s" : ""} {below > 1 ? "sont" : "est"} à vérifier.
            </Text>
          </View>
        </Row>
        <Row style={{ justifyContent: "center", gap: spacing.lg }}>
          <Pressable onPress={() => step(-0.05)} accessibilityLabel="Baisser le seuil" hitSlop={10}>
            <Ionicons name="remove-circle-outline" size={30} color={t.accent} />
          </Pressable>
          <Text style={{ color: t.text, fontSize: 22, fontWeight: "800", minWidth: 70, textAlign: "center" }}>
            {pct} %
          </Text>
          <Pressable onPress={() => step(0.05)} accessibilityLabel="Monter le seuil" hitSlop={10}>
            <Ionicons name="add-circle-outline" size={30} color={t.accent} />
          </Pressable>
        </Row>
        <ToggleRow
          label="Ajuster le seuil tout seul"
          hint="Si tu corriges des rangements jugés sûrs, le seuil monte. Si tu valides les doutes sans rien changer, il descend."
          value={auto}
          onChange={(v) => void setAutoAdjust(v).then(refresh)}
        />
      </Card>
    </View>
  );
}

/** Sauvegarde à la demande vers Proton Drive. */
function BackupCard() {
  const t = useTheme();
  const [last, setLast] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void lastBackupAt().then(setLast);
    }, []),
  );

  const run = async () => {
    setBusy(true);
    try {
      const { files, size } = await backupAndShare();
      setLast(await lastBackupAt());
      Alert.alert(
        "Sauvegarde prête",
        `${files} fichiers, ${formatBytes(size)}. Si tu as choisi Proton Drive, l'envoi continue dans son application.`,
      );
    } catch (err) {
      Alert.alert("Sauvegarde impossible", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View>
      <SectionTitle>Tes données</SectionTitle>
      <Card>
        <Text style={[styles.label, { color: t.text }]}>Sauvegarder vers Proton Drive</Text>
        <Text style={[styles.hint, { color: t.textMuted }]}>
          {last
            ? `Dernière sauvegarde : ${new Date(last).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}.`
            : "Aucune sauvegarde pour l'instant. Si le téléphone est perdu, tout est perdu."}{" "}
          Tes idées, tes tiroirs et toutes les photos et vidéos, dans une seule archive ; choisis Proton
          Drive dans le menu de partage.
        </Text>
        <Pressable
          onPress={() => void run()}
          disabled={busy}
          style={({ pressed }) => [styles.backupButton, { backgroundColor: t.accent, opacity: busy ? 0.5 : pressed ? 0.85 : 1 }]}
        >
          <Ionicons name="cloud-upload-outline" size={18} color={t.accentText} />
          <Text style={{ color: t.accentText, fontWeight: "700" }}>{busy ? "Préparation…" : "Sauvegarder"}</Text>
        </Pressable>
      </Card>
    </View>
  );
}

/**
 * Export automatique des idées vers un dossier Proton Drive, pour Claude
 * (voir `src/pipeline/ideaExport.ts`).
 */
function IdeaExportCard() {
  const t = useTheme();
  const [status, setStatus] = useState<ExportStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => void exportStatus().then(setStatus), []);
  useFocusEffect(refresh);

  const choose = async () => {
    try {
      if (await chooseExportFolder()) {
        setBusy(true);
        const msg = await exportIdeasIfChanged(true);
        if (msg) Alert.alert("Export des idées", msg);
      }
    } catch (err) {
      Alert.alert("Dossier non retenu", (err as Error).message);
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const now = async () => {
    setBusy(true);
    try {
      const msg = await exportIdeasIfChanged(true);
      if (msg) Alert.alert("Export des idées", msg);
    } finally {
      setBusy(false);
      refresh();
    }
  };

  if (!status) return null;
  return (
    <View>
      <SectionTitle>Export pour Claude</SectionTitle>
      <Card>
        <Text style={[styles.label, { color: t.text }]}>Idées vers Proton Drive</Text>
        <Text style={[styles.hint, { color: t.textMuted }]}>
          Chaque nuit, sur secteur, toutes tes idées (titre, lien, thème, tags, résumé, ta note) sont
          écrites dans deux fichiers, karakeep-idees.json et karakeep-idees.md, seulement si quelque
          chose a changé. Choisis un dossier de Proton Drive : Claude les lira sur le PC.
        </Text>
        <Text style={[styles.hint, { color: t.text }]}>
          {status.dirUri ? `Dossier : ${folderLabel(status.dirUri)}` : "Aucun dossier choisi : pas d'export."}
        </Text>
        {status.last && (
          <Text style={[styles.hint, { color: t.textFaint }]}>
            {new Date(status.last.at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })} —{" "}
            {status.last.message}
          </Text>
        )}
        <Pressable
          onPress={() => void choose()}
          disabled={busy}
          style={({ pressed }) => [styles.backupButton, { backgroundColor: t.accent, opacity: busy ? 0.5 : pressed ? 0.85 : 1 }]}
        >
          <Ionicons name="folder-open-outline" size={18} color={t.accentText} />
          <Text style={{ color: t.accentText, fontWeight: "700" }}>
            {busy ? "Export…" : status.dirUri ? "Changer de dossier" : "Choisir le dossier"}
          </Text>
        </Pressable>
        {status.dirUri && (
          <NavRow icon="sync-outline" label="Exporter maintenant" onPress={() => void now()} />
        )}
      </Card>
    </View>
  );
}

function ToggleRow({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  const t = useTheme();
  return (
    <Row style={styles.between}>
      <View style={styles.grow}>
        <Text style={[styles.label, { color: t.text }]}>{label}</Text>
        <Text style={[styles.hint, { color: t.textMuted }]}>{hint}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ true: t.accent, false: t.border }}
      />
    </Row>
  );
}

function NavRow({
  icon,
  label,
  hint,
  onPress,
  highlight = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  hint?: string;
  onPress: () => void;
  highlight?: boolean;
}) {
  const t = useTheme();
  const color = highlight ? t.accent : t.text;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.navRow,
        { borderTopColor: t.border, opacity: pressed ? 0.6 : 1 },
      ]}
    >
      <Ionicons name={icon} size={19} color={color} />
      <View style={styles.grow}>
        <Text
          style={[styles.label, { color, fontWeight: highlight ? "700" : "600" }]}
        >
          {label}
        </Text>
        {hint && (
          <Text style={[styles.hint, { color: t.textMuted }]}>{hint}</Text>
        )}
      </View>
      <Ionicons name="chevron-forward" size={17} color={t.textFaint} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.xl, paddingBottom: spacing.xxl },
  between: { justifyContent: "space-between" },
  grow: { flex: 1, gap: 2 },
  label: { fontSize: 15, fontWeight: "600" },
  hint: { fontSize: 12.5, lineHeight: 17 },
  value: { fontSize: 14, fontWeight: "600" },
  badge: { fontSize: 12, fontWeight: "700" },
  navRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingTop: spacing.md,
    minHeight: 44,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  backupButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    paddingVertical: spacing.md,
    borderRadius: 12,
    marginTop: spacing.sm,
  },
  footer: {
    fontSize: 11.5,
    textAlign: "center",
    marginTop: spacing.md,
    lineHeight: 16,
  },
});
