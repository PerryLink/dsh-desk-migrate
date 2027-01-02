<div align="center">

# dsh-desk-migrate

**Abgesicherter 5-Stufen-Migrator für Desktop-Agenten zu DeepSeek Harness**

`v0.3.1` · `DSH >=0.4.0-rc.1 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · [Español](README-es.md) · [Português](README-pt.md) · [Français](README-fr.md) · **Deutsch** · [Русский](README-ru.md)

</div>

<!-- automd:compat -->
DSH `>=0.4.0-rc.1 <0.5.0-0` (kompatibel mit dem PTC-Standardmodus in `0.4.1-alpha.1`) · Node `^24.22.3 || >=26.13.1` · Apache-2.0 · Zero native deps
<!-- /automd:compat -->

## Problem und Positionierung

Das manuelle Kopieren von Konfigurationen aus Cursor, WorkBuddy, OpenClaw, Trae, Claude Code, Codex, OpenCode oder Hermes nach DeepSeek Harness birgt zwei Risiken: Klartext-Schlüssel (`sk-...` / `ghp_...`) gelangen in den neuen Workspace oder bestehende DSH-Regeln werden unwiderruflich überschrieben. `dsh-desk-migrate` (Cordis-ID `perrylink-desk-migrate`) erzwingt eine **rein lokale 5-Stufen-Migrationsschleife**: Nur-Lese-Scan → Konflikt- & Schwärzungsplan → Zeitstempel-Snapshot → atomares Schreiben ohne Klartext-Secrets → vollständiges Rollback.

- **Einheitliche Quellen-Erkennung**: Erkennt Cursor (`.cursor/rules/*`, `mcp.json`), WorkBuddy (`skills/*`, `config.json`), OpenClaw (`sessions/*`), Trae (`.trae/*`) sowie Claude Code / Codex / OpenCode / Hermes und richtet lokale LSP-Empfehlungen einheitlich auf `dsh-lsp-actions` aus.
- **Keine Klartext-Secrets**: Erkennt `sk-...`, `ghp_/gho_/ghs_`, `AKIA...`, `Bearer`/`Basic` und URL-Userinfo (ohne Fehlalarme bei `primary_key`/`public_key`), maskiert alle Ausgaben als `sk-xxx****xxx` und ersetzt Schlüssel beim Schreiben durch `${KEYSEAM_REF:keyseam://migrated/...}` für `dsh-keyseam`.
- **Quellverzeichnisse bleiben unberührt**: Bestehende Tool-Konfigurationen werden niemals geändert oder gelöscht.

## Architektur und Datenfluss

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-desk-migrate-flow-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-desk-migrate-flow-light.svg">
  <img alt="dsh-desk-migrate 5-Stufen-Migrationsarchitektur" src="docs/assets/dsh-desk-migrate-flow-light.svg">
</picture>

1. **Nur-Lese-Scan (`migrate_scan_sources`)**: Inventarisiert lokale Assets und meldet erkannte Secrets maskiert (kein Netzwerkverkehr).
2. **Konfliktanalyse & Auswahlplan (`migrate_plan_diff`)**: Vergleicht mit dem DSH-Ziel (`create` vs. `overwrite_conflict`) und erlaubt Feinauswahl per `selectedItemIds`.
3. **Snapshot & atomares Schreiben (`migrate_apply_backup`)**: Sichert überschriebene Dateien in `snapshot-manifest.json`, ersetzt Secrets durch `${KEYSEAM_REF:...}` und schreibt atomar.
4. **Vollständiges Rollback (`migrate_rollback`)**: Stellt überschriebene Dateien wieder her und entfernt neu erstellte Dateien anhand von `snapshot-manifest.json`.

## Schnellstart

### 1. Plugin installieren

```bash
dsh plugin --profile <name> add dsh-desk-migrate
```

### 2. Einbindung prüfen

```powershell
dsh --profile <name> --dump-config | Select-String 'perrylink-desk-migrate'
```

### 3. Nur-Lese-Test ausführen

In der Sitzung testen:
> Scanne `.cursor/rules` und `mcp.json` dieses Projekts im Nur-Lese-Modus, prüfe auf Klartext-API-Keys und Konflikte, zeige zuerst den Migrationsplan und führe die Migration erst nach meiner Bestätigung mit Snapshot aus.

Deinstallieren: `dsh plugin --profile <name> remove dsh-desk-migrate`.

## Funktionen und Sicherheitsgrenzen

| Tool | Berechtigungsstufe | Zweck & Sicherheitsgarantien |
| :--- | :--- | :--- |
| `migrate_scan_sources` | R0 (Nur Lesen) | Scannt Cursor / WorkBuddy / OpenClaw / Trae / Claude Code / Codex / OpenCode / Hermes mit maskierten Secret-Funden |
| `migrate_plan_diff` | R0 (Nur Lesen) | Erzeugt Konfliktbericht, LSP-Empfehlung (`dsh-lsp-actions`) und auswählbaren Migrationsplan |
| `migrate_apply_backup` | R2 (Backup + Schreiben) | Erstellt `snapshot-manifest.json`, ersetzt Secrets durch `${KEYSEAM_REF:...}` und schreibt atomar |
| `migrate_rollback` | R2 (Wiederherstellung) | Stellt überschriebene Dateien wieder her und bereinigt Neuanlagen per `snapshot-manifest.json` |

- **Datenschutzgrenze**: Strikt `Plugin Local-Only` (kein ausgehender Traffic); Klartext-Schlüssel gelangen nie in den LLM-Kontext.
- **Ökosystem-Interop**: Harmoniert nahtlos mit `dsh-keyseam` (Secret-Tresor) und `dsh-lsp-actions` (lokales LSP).

## Konfiguration

| Schlüssel | Typ | Standard | Beschreibung |
| :--- | :--- | :--- | :--- |
| `readOnly` | `boolean` | `false` | Registriert bei `true` nur Lese-/Planungstools (`migrate_scan_sources`, `migrate_plan_diff`) und deaktiviert Schreiben/Rollback |

```yaml
- insert:
    - id: perrylink-desk-migrate
      name: 'dsh-desk-migrate'
      config:
        readOnly: false
```

## Entwicklung und Lizenz

```bash
pnpm install
pnpm run check
```

- **Voraussetzungen**: Node `^24.22.3 || >=26.13.1`, DSH `>=0.4.0-rc.1 <0.5.0-0`, `pnpm@11.28.5`
- **Lizenz**: [Apache-2.0](LICENSE)

<!-- automd:footer -->
© PerryLink · Apache-2.0 · `dsh-desk-migrate`
<!-- /automd:footer -->
