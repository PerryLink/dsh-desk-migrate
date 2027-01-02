<div align="center">

# dsh-desk-migrate

**Migrador seguro de 5 pasos para agentes de escritorio hacia DeepSeek Harness**

`v0.3.1` · `DSH >=0.4.0-rc.1 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · **Español** · [Português](README-pt.md) · [Français](README-fr.md) · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<!-- automd:compat -->
DSH `>=0.4.0-rc.1 <0.5.0-0` (compatible con modo PTC predeterminado en `0.4.1-alpha.1`) · Node `^24.22.3 || >=26.13.1` · Apache-2.0 · Zero native deps
<!-- /automd:compat -->

## Problema y propósito

Copiar manualmente configuraciones desde Cursor, WorkBuddy, OpenClaw, Trae, Claude Code, Codex, OpenCode o Hermes hacia DeepSeek Harness conlleva dos riesgos críticos: filtrar claves en texto plano (`sk-...` / `ghp_...`) al nuevo espacio de trabajo y sobrescribir reglas DSH existentes sin posibilidad de reversión. `dsh-desk-migrate` (ID de fila Cordis `perrylink-desk-migrate`) aplica un **bucle local de migración segura en 5 pasos**: escaneo de solo lectura → plan de conflictos y censura → copia de seguridad con marca de tiempo → aplicación atómica sin secretos → reversión completa en un comando.

- **Descubrimiento unificado**: Detecta activos de Cursor (`.cursor/rules/*`, `mcp.json`), WorkBuddy (`skills/*`, `config.json`), OpenClaw (`sessions/*`), Trae (`.trae/*`) y Claude Code / Codex / OpenCode / Hermes, alineando las recomendaciones de LSP local a `dsh-lsp-actions`.
- **Cero secretos en texto plano**: Identifica `sk-...`, `ghp_/gho_/ghs_`, `AKIA...`, `Bearer`/`Basic` y credenciales en URLs (reduciendo falsos positivos como `primary_key`/`public_key`), enmascara todas las salidas como `sk-xxx****xxx` y reemplaza secretos al guardar por `${KEYSEAM_REF:keyseam://migrated/...}` para `dsh-keyseam`.
- **Directorios originales intactos**: Nunca modifica ni elimina los directorios de las herramientas de origen.

## Arquitectura y flujo de datos

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-desk-migrate-flow-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-desk-migrate-flow-light.svg">
  <img alt="Arquitectura de migración segura en 5 pasos de dsh-desk-migrate" src="docs/assets/dsh-desk-migrate-flow-light.svg">
</picture>

1. **Escaneo de solo lectura (`migrate_scan_sources`)**: Descubre activos locales y reporta secretos detectados de forma enmascarada (cero tráfico de red).
2. **Análisis de conflictos y plan (`migrate_plan_diff`)**: Compara contra el destino DSH marcando `create` frente a `overwrite_conflict`, con selección por elemento mediante `selectedItemIds`.
3. **Instantánea y aplicación atómica (`migrate_apply_backup`)**: Respalda archivos sobrescritos con `snapshot-manifest.json`, sustituye secretos por `${KEYSEAM_REF:...}` y escribe de forma atómica.
4. **Reversión completa (`migrate_rollback`)**: Restaura archivos sobrescritos y elimina los nuevos a partir de `snapshot-manifest.json`.

## Inicio rápido

### 1. Instalar el plugin

```bash
dsh plugin --profile <name> add dsh-desk-migrate
```

### 2. Verificar instalación

```powershell
dsh --profile <name> --dump-config | Select-String 'perrylink-desk-migrate'
```

### 3. Ejecutar una prueba de solo lectura

Prueba en tu sesión:
> Escanea en modo solo lectura `.cursor/rules` y `mcp.json` de este proyecto, comprueba si hay claves API en texto plano o conflictos, muéstrame primero el plan de migración y aplica con instantánea solo tras mi confirmación.

Desinstalar: `dsh plugin --profile <name> remove dsh-desk-migrate`.

## Capacidades y límites de seguridad

| Herramienta | Nivel de permiso | Propósito y garantías de seguridad |
| :--- | :--- | :--- |
| `migrate_scan_sources` | R0 (Solo lectura) | Escanea Cursor / WorkBuddy / OpenClaw / Trae / Claude Code / Codex / OpenCode / Hermes y reporta secretos enmascarados |
| `migrate_plan_diff` | R0 (Solo lectura) | Genera informe de conflictos, guía de LSP (`dsh-lsp-actions`) y plan selectivo de migración |
| `migrate_apply_backup` | R2 (Respaldo + Escritura) | Crea `snapshot-manifest.json`, reemplaza secretos por `${KEYSEAM_REF:...}` y aplica atómicamente |
| `migrate_rollback` | R2 (Restauración) | Restaura archivos sobrescritos y limpia los recién creados desde `snapshot-manifest.json` |

- **Límite de privacidad**: Ejecución estrictamente `Plugin Local-Only` (sin salida de red); ningún secreto en texto plano se devuelve al contexto del LLM.
- **Interoperabilidad**: Se integra con `dsh-keyseam` (bóveda de credenciales) y `dsh-lsp-actions` (LSP local).

## Configuración

| Clave | Tipo | Predeterminado | Descripción |
| :--- | :--- | :--- | :--- |
| `readOnly` | `boolean` | `false` | Con `true`, registra solo herramientas de lectura/planificación (`migrate_scan_sources`, `migrate_plan_diff`) y omite escritura/reversión |

```yaml
- insert:
    - id: perrylink-desk-migrate
      name: 'dsh-desk-migrate'
      config:
        readOnly: false
```

## Desarrollo y licencia

```bash
pnpm install
pnpm run check
```

- **Requisitos**: Node `^24.22.3 || >=26.13.1`, DSH `>=0.4.0-rc.1 <0.5.0-0`, `pnpm@11.28.5`
- **Licencia**: [Apache-2.0](LICENSE)

<!-- automd:footer -->
© PerryLink · Apache-2.0 · `dsh-desk-migrate`
<!-- /automd:footer -->
