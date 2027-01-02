<div align="center">

# dsh-desk-migrate

**Migrador seguro em 5 etapas para agentes de desktop rumo ao DeepSeek Harness**

`v0.3.1` · `DSH >=0.4.0-rc.1 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · [Español](README-es.md) · **Português** · [Français](README-fr.md) · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<!-- automd:compat -->
DSH `>=0.4.0-rc.1 <0.5.0-0` (compatível com modo padrão PTC em `0.4.1-alpha.1`) · Node `^24.22.3 || >=26.13.1` · Apache-2.0 · Zero native deps
<!-- /automd:compat -->

## Problema e objetivo

Copiar manualmente configurações do Cursor, WorkBuddy, OpenClaw, Trae, Claude Code, Codex, OpenCode ou Hermes para o DeepSeek Harness traz dois riscos graves: vazar chaves em texto plano (`sk-...` / `ghp_...`) no novo workspace e sobrescrever regras DSH existentes sem volta. O `dsh-desk-migrate` (ID Cordis `perrylink-desk-migrate`) aplica um **ciclo local de migração segura em 5 etapas**: varredura somente leitura → plano de conflitos e mascaramento → snapshot com timestamp → escrita atômica sem segredos → rollback completo em um comando.

- **Descoberta unificada**: Detecta ativos de Cursor (`.cursor/rules/*`, `mcp.json`), WorkBuddy (`skills/*`, `config.json`), OpenClaw (`sessions/*`), Trae (`.trae/*`) e Claude Code / Codex / OpenCode / Hermes, alinhando recomendações de LSP local para `dsh-lsp-actions`.
- **Zero segredos em texto plano**: Identifica `sk-...`, `ghp_/gho_/ghs_`, `AKIA...`, `Bearer`/`Basic` e credenciais em URLs (reduzindo falsos positivos como `primary_key`/`public_key`), mascara saídas como `sk-xxx****xxx` e grava referências `${KEYSEAM_REF:keyseam://migrated/...}` para o `dsh-keyseam`.
- **Diretórios de origem intactos**: Nunca altera nem exclui os diretórios originais das ferramentas anteriores.

## Arquitetura e fluxo de dados

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-desk-migrate-flow-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-desk-migrate-flow-light.svg">
  <img alt="Arquitetura de migração segura em 5 etapas do dsh-desk-migrate" src="docs/assets/dsh-desk-migrate-flow-light.svg">
</picture>

1. **Varredura somente leitura (`migrate_scan_sources`)**: Descobre ativos locais e reporta segredos detectados já mascarados (zero tráfego de rede).
2. **Análise de conflitos e plano (`migrate_plan_diff`)**: Compara com o destino DSH sinalizando `create` vs `overwrite_conflict`, com seleção por item via `selectedItemIds`.
3. **Snapshot e aplicação atômica (`migrate_apply_backup`)**: Faz backup dos arquivos sobrescritos em `snapshot-manifest.json`, substitui segredos por `${KEYSEAM_REF:...}` e grava atomicamente.
4. **Rollback completo (`migrate_rollback`)**: Restaura arquivos sobrescritos e remove arquivos criados usando `snapshot-manifest.json`.

## Início rápido

### 1. Instalar o plugin

```bash
dsh plugin --profile <name> add dsh-desk-migrate
```

### 2. Verificar montagem

```powershell
dsh --profile <name> --dump-config | Select-String 'perrylink-desk-migrate'
```

### 3. Executar um teste somente leitura

Experimente na sua sessão:
> Faça uma varredura somente leitura em `.cursor/rules` e `mcp.json` deste projeto, verifique chaves de API em texto plano e conflitos, mostre primeiro o plano de migração e só aplique com snapshot após minha confirmação.

Remover: `dsh plugin --profile <name> remove dsh-desk-migrate`.

## Capacidades e limites de segurança

| Ferramenta | Nível de permissão | Finalidade e garantias de segurança |
| :--- | :--- | :--- |
| `migrate_scan_sources` | R0 (Somente leitura) | Varre Cursor / WorkBuddy / OpenClaw / Trae / Claude Code / Codex / OpenCode / Hermes e reporta segredos mascarados |
| `migrate_plan_diff` | R0 (Somente leitura) | Gera relatório de conflitos, orientação LSP (`dsh-lsp-actions`) e plano seletivo |
| `migrate_apply_backup` | R2 (Backup + Escrita) | Gera `snapshot-manifest.json`, converte segredos em `${KEYSEAM_REF:...}` e aplica atomicamente |
| `migrate_rollback` | R2 (Restauração) | Restaura arquivos sobrescritos e limpa os novos a partir de `snapshot-manifest.json` |

- **Fronteira de privacidade**: Execução estritamente `Plugin Local-Only` (zero envio externo); nenhum segredo em texto plano chega ao contexto do LLM.
- **Interoperabilidade**: Integra-se com `dsh-keyseam` (cofre de credenciais) e `dsh-lsp-actions` (LSP local).

## Configuração

| Chave | Tipo | Padrão | Descrição |
| :--- | :--- | :--- | :--- |
| `readOnly` | `boolean` | `false` | Quando `true`, registra apenas ferramentas de leitura/planejamento (`migrate_scan_sources`, `migrate_plan_diff`) e desativa escrita/rollback |

```yaml
- insert:
    - id: perrylink-desk-migrate
      name: 'dsh-desk-migrate'
      config:
        readOnly: false
```

## Desenvolvimento e licença

```bash
pnpm install
pnpm run check
```

- **Requisitos**: Node `^24.22.3 || >=26.13.1`, DSH `>=0.4.0-rc.1 <0.5.0-0`, `pnpm@11.28.5`
- **Licença**: [Apache-2.0](LICENSE)

<!-- automd:footer -->
© PerryLink · Apache-2.0 · `dsh-desk-migrate`
<!-- /automd:footer -->
