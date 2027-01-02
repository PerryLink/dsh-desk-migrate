<div align="center">

# dsh-desk-migrate

**Outil de migration sécurisée en 5 étapes des agents de bureau vers DeepSeek Harness**

`v0.3.1` · `DSH >=0.4.0-rc.1 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · [Español](README-es.md) · [Português](README-pt.md) · **Français** · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<!-- automd:compat -->
DSH `>=0.4.0-rc.1 <0.5.0-0` (compatible avec le mode PTC par défaut de `0.4.1-alpha.1`) · Node `^24.22.3 || >=26.13.1` · Apache-2.0 · Zero native deps
<!-- /automd:compat -->

## Problème et positionnement

Copier manuellement des configurations depuis Cursor, WorkBuddy, OpenClaw, Trae, Claude Code, Codex, OpenCode ou Hermes vers DeepSeek Harness expose à deux risques majeurs : importer des clés en clair (`sk-...` / `ghp_...`) et écraser des règles DSH existantes sans retour arrière. `dsh-desk-migrate` (ID Cordis `perrylink-desk-migrate`) impose une **boucle locale de migration sécurisée en 5 étapes** : analyse en lecture seule → plan de conflits et masquage → sauvegarde horodatée → écriture atomique sans secrets → rollback complet en une commande.

- **Découverte multi-sources unifiée** : Détecte les actifs de Cursor (`.cursor/rules/*`, `mcp.json`), WorkBuddy (`skills/*`, `config.json`), OpenClaw (`sessions/*`), Trae (`.trae/*`) et Claude Code / Codex / OpenCode / Hermes, en alignant les recommandations LSP locales sur `dsh-lsp-actions`.
- **Zéro fuite de secret en clair** : Repère `sk-...`, `ghp_/gho_/ghs_`, `AKIA...`, `Bearer`/`Basic` et les identifiants d'URL (tout en limitant les faux positifs `primary_key`/`public_key`), masque chaque sortie en `sk-xxx****xxx` et remplace les secrets sur disque par `${KEYSEAM_REF:keyseam://migrated/...}` pour `dsh-keyseam`.
- **Répertoires sources intacts** : Ne modifie ni ne supprime jamais vos répertoires d'origine.

## Architecture et flux de données

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-desk-migrate-flow-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-desk-migrate-flow-light.svg">
  <img alt="Architecture de migration sécurisée en 5 étapes de dsh-desk-migrate" src="docs/assets/dsh-desk-migrate-flow-light.svg">
</picture>

1. **Analyse en lecture seule (`migrate_scan_sources`)** : Inventorie les actifs locaux et signale les secrets masqués (zéro trafic réseau).
2. **Analyse de conflits et plan (`migrate_plan_diff`)** : Compare avec la cible DSH en distinguant `create` et `overwrite_conflict`, avec sélection fine via `selectedItemIds`.
3. **Instantané et application atomique (`migrate_apply_backup`)** : Sauvegarde les fichiers écrasés avec `snapshot-manifest.json`, remplace les secrets par `${KEYSEAM_REF:...}` et écrit de façon atomique.
4. **Rollback complet (`migrate_rollback`)** : Restaure les fichiers écrasés et supprime les nouveaux fichiers à partir de `snapshot-manifest.json`.

## Démarrage rapide

### 1. Installer le plugin

```bash
dsh plugin --profile <name> add dsh-desk-migrate
```

### 2. Vérifier le montage

```powershell
dsh --profile <name> --dump-config | Select-String 'perrylink-desk-migrate'
```

### 3. Lancer une vérification en lecture seule

Essayez dans votre session :
> Analyse en lecture seule `.cursor/rules` et `mcp.json` de ce projet, vérifie la présence de clés API en clair et de conflits, présente d'abord le plan de migration et n'applique avec sauvegarde qu'après ma confirmation.

Désinstaller : `dsh plugin --profile <name> remove dsh-desk-migrate`.

## Capacités et limites de sécurité

| Outil | Niveau de permission | Usage et garanties de sécurité |
| :--- | :--- | :--- |
| `migrate_scan_sources` | R0 (Lecture seule) | Analyse Cursor / WorkBuddy / OpenClaw / Trae / Claude Code / Codex / OpenCode / Hermes avec masquage des secrets |
| `migrate_plan_diff` | R0 (Lecture seule) | Produit le rapport de conflits, la recommandation LSP (`dsh-lsp-actions`) et le plan sélectif |
| `migrate_apply_backup` | R2 (Sauvegarde + Écriture) | Crée `snapshot-manifest.json`, remplace les secrets par `${KEYSEAM_REF:...}` et applique atomiquement |
| `migrate_rollback` | R2 (Restauration) | Restaure les fichiers écrasés et nettoie les ajouts d'après `snapshot-manifest.json` |

- **Frontière de confidentialité** : Exécution strictement `Plugin Local-Only` (aucune sortie réseau) ; aucun secret en clair n'est renvoyé au LLM.
- **Interopérabilité** : Fonctionne avec `dsh-keyseam` (coffre de secrets) et `dsh-lsp-actions` (LSP local).

## Configuration

| Clé | Type | Défaut | Description |
| :--- | :--- | :--- | :--- |
| `readOnly` | `boolean` | `false` | À `true`, enregistre uniquement les outils de lecture/planification (`migrate_scan_sources`, `migrate_plan_diff`) et désactive écriture/rollback |

```yaml
- insert:
    - id: perrylink-desk-migrate
      name: 'dsh-desk-migrate'
      config:
        readOnly: false
```

## Développement et licence

```bash
pnpm install
pnpm run check
```

- **Prérequis** : Node `^24.22.3 || >=26.13.1`, DSH `>=0.4.0-rc.1 <0.5.0-0`, `pnpm@11.28.5`
- **Licence** : [Apache-2.0](LICENSE)

<!-- automd:footer -->
© PerryLink · Apache-2.0 · `dsh-desk-migrate`
<!-- /automd:footer -->
