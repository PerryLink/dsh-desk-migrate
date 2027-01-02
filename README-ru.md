<div align="center">

# dsh-desk-migrate

**5-этапный безопасный мигратор десктопных агентов в DeepSeek Harness**

`v0.3.2` · `DSH >=0.4.0-rc.1 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · [Español](README-es.md) · [Português](README-pt.md) · [Français](README-fr.md) · [Deutsch](README-de.md) · **Русский**

</div>

<!-- automd:compat -->
DSH `>=0.4.0-rc.1 <0.5.0-0` (совместим с режимом PTC по умолчанию в `0.4.1-alpha.1`) · Node `^24.22.3 || >=26.13.1` · Apache-2.0 · Zero native deps
<!-- /automd:compat -->

## Проблема и назначение

Ручной перенос настроек из Cursor, WorkBuddy, OpenClaw, Trae, Claude Code, Codex, OpenCode или Hermes в DeepSeek Harness несёт два главных риска: утечку открытых ключей `sk-...` / `ghp_...` и безвозвратную перезапись существующих правил DSH. `dsh-desk-migrate` (ID строки Cordis `perrylink-desk-migrate`) обеспечивает **локальный 5-этапный цикл безопасной миграции**: сканирование только для чтения → план конфликтов и маскирования → резервная копия с меткой времени → атомарная запись без секретов → полный откат одной командой.

- **Единое обнаружение источников**: Находит активы Cursor (`.cursor/rules/*`, `mcp.json`), WorkBuddy (`skills/*`, `config.json`), OpenClaw (`sessions/*`), Trae (`.trae/*`) и Claude Code / Codex / OpenCode / Hermes, направляя рекомендации локального LSP на `dsh-lsp-actions`.
- **Ноль утечек открытых секретов**: Определяет `sk-...`, `ghp_/gho_/ghs_`, `AKIA...`, `Bearer`/`Basic` и учётные данные в URL (снижая ложные срабатывания `primary_key`/`public_key`), маскирует выводы как `sk-xxx****xxx` и заменяет ключи на диске на `${KEYSEAM_REF:keyseam://migrated/...}` для `dsh-keyseam`.
- **Исходные каталоги не изменяются**: Конфигурации исходных инструментов остаются полностью нетронутыми.

## Архитектура и поток данных

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-desk-migrate-flow-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-desk-migrate-flow-light.svg">
  <img alt="Архитектура 5-этапной безопасной миграции dsh-desk-migrate" src="docs/assets/dsh-desk-migrate-flow-light.svg">
</picture>

1. **Сканирование только для чтения (`migrate_scan_sources`)**: Инвентаризирует локальные файлы и маскирует найденные ключи (без сетевых запросов).
2. **Анализ конфликтов и план (`migrate_plan_diff`)**: Сравнивает с целевым DSH (`create` и `overwrite_conflict`) с выборочным фильтром `selectedItemIds`.
3. **Снимок и атомарная запись (`migrate_apply_backup`)**: Сохраняет заменяемые файлы в `snapshot-manifest.json`, заменяет секреты на `${KEYSEAM_REF:...}` и записывает атомарно.
4. **Полный откат (`migrate_rollback`)**: Восстанавливает перезаписанные файлы и удаляет новые по `snapshot-manifest.json`.

## Быстрый старт

### 1. Установите плагин

```bash
dsh plugin --profile <name> add dsh-desk-migrate
```

### 2. Проверьте подключение

```powershell
dsh --profile <name> --dump-config | Select-String 'perrylink-desk-migrate'
```

### 3. Выполните проверку в режиме только чтения

Попробуйте в сессии:
> Просканируй `.cursor/rules` и `mcp.json` этого проекта в режиме только чтения, проверь открытые API-ключи и конфликты, сначала покажи план миграции и применяй с резервной копией только после моего подтверждения.

Удаление: `dsh plugin --profile <name> remove dsh-desk-migrate`.

## Возможности и границы безопасности

| Инструмент | Уровень прав | Назначение и гарантии безопасности |
| :--- | :--- | :--- |
| `migrate_scan_sources` | R0 (Только чтение) | Сканирует Cursor / WorkBuddy / OpenClaw / Trae / Claude Code / Codex / OpenCode / Hermes с маскированием секретов |
| `migrate_plan_diff` | R0 (Только чтение) | Формирует отчёт о конфликтах, рекомендации LSP (`dsh-lsp-actions`) и выборочный план миграции |
| `migrate_apply_backup` | R2 (Бэкап + Запись) | Создаёт `snapshot-manifest.json`, заменяет ключи на `${KEYSEAM_REF:...}` и применяет атомарно |
| `migrate_rollback` | R2 (Восстановление) | Восстанавливает перезаписанные файлы и удаляет созданные по `snapshot-manifest.json` |

- **Граница приватности**: Исполнение строго `Plugin Local-Only` (без внешнего трафика); открытые секреты никогда не попадают в контекст LLM.
- **Совместимость с экосистемой**: Работает в связке с `dsh-keyseam` (хранилище секретов) и `dsh-lsp-actions` (локальный LSP).

## Конфигурация

| Ключ | Тип | По умолчанию | Описание |
| :--- | :--- | :--- | :--- |
| `readOnly` | `boolean` | `false` | При `true` регистрируются только инструменты чтения/планирования (`migrate_scan_sources`, `migrate_plan_diff`), а запись и откат отключаются |

```yaml
- insert:
    - id: perrylink-desk-migrate
      name: 'dsh-desk-migrate'
      config:
        readOnly: false
```

## Разработка и лицензия

```bash
pnpm install
pnpm run check
```

- **Требования**: Node `^24.22.3 || >=26.13.1`, DSH `>=0.4.0-rc.1 <0.5.0-0`, `pnpm@11.28.5`
- **Лицензия**: [Apache-2.0](LICENSE)

<!-- automd:footer -->
© PerryLink · Apache-2.0 · `dsh-desk-migrate`
<!-- /automd:footer -->
