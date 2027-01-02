<div align="center">

# dsh-desk-migrate

**DeepSeek Harness를 위한 데스크톱 Agent 5단계 안전 마이그레이션 플러그인**

`v0.3.1` · `DSH >=0.4.0-rc.1 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · **한국어** · [हिन्दी](README-hi.md) · [Español](README-es.md) · [Português](README-pt.md) · [Français](README-fr.md) · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<!-- automd:compat -->
DSH `>=0.4.0-rc.1 <0.5.0-0` (`0.4.1-alpha.1` PTC 기본 모드 호환) · Node `^24.22.3 || >=26.13.1` · Apache-2.0 · Zero native deps
<!-- /automd:compat -->

## 문제와 역할

Cursor, WorkBuddy, OpenClaw, Trae, Claude Code, Codex, OpenCode, Hermes 설정을 DeepSeek Harness로 수동 복사하면 평문 `sk-...` / `ghp_...` 키가 새 워크스페이스에 유출되거나 기존 DSH 규칙을 되돌릴 수 없게 덮어쓸 위험이 있습니다. `dsh-desk-migrate`(Cordis 행 ID `perrylink-desk-migrate`)는 **로컬 전용 5단계 안전 마이그레이션 루프**(읽기 전용 스캔 → 충돌 및 마스킹 계획 → 타임스탬프 스냅샷 백업 → 평문 키 제거 후 원자적 쓰기 → 원클릭 전체 롤백)를 강제합니다.

- **다중 소스 통합 탐지**: Cursor(`.cursor/rules/*`, `mcp.json`), WorkBuddy(`skills/*`, `config.json`), OpenClaw(`sessions/*`), Trae(`.trae/*`), Claude Code / Codex / OpenCode / Hermes 자산을 자동 탐지하고 로컬 LSP 추천을 `dsh-lsp-actions`로 통일합니다.
- **평문 키 유출 제로**: `sk-...`, `ghp_/gho_/ghs_`, `AKIA...`, `Bearer`/`Basic`, URL userinfo 자격 증명을 탐지하고(`primary_key`/`public_key` 오탐 최소화), 응답을 `sk-xxx****xxx`로 마스킹하며 저장 시 `${KEYSEAM_REF:keyseam://migrated/...}`로 치환해 `dsh-keyseam` 등록을 안내합니다.
- **원본 디렉터리 절대 읽기 전용**: 기존 도구 디렉터리를 수정하거나 삭제하지 않아 안전한 병행 전환이 가능합니다.

## 아키텍처 및 데이터 흐름

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-desk-migrate-flow-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-desk-migrate-flow-light.svg">
  <img alt="dsh-desk-migrate 5단계 안전 마이그레이션 아키텍처" src="docs/assets/dsh-desk-migrate-flow-light.svg">
</picture>

1. **읽기 전용 스캔(`migrate_scan_sources`)**: 로컬 데스크톱 Agent 디렉터리를 스캔해 마이그레이션 대상과 평문 키를 마스킹 보고합니다(외부 통신 없음).
2. **충돌 분석 및 선택 계획(`migrate_plan_diff`)**: 대상 DSH 디렉터리와 비교해 `create` / `overwrite_conflict`를 구분하고 `selectedItemIds`로 항목별 선택을 지원합니다.
3. **스냅샷 백업 및 원자적 적용(`migrate_apply_backup`)**: 덮어쓸 파일을 `snapshot-manifest.json`과 함께 백업한 뒤 평문 키를 `${KEYSEAM_REF:...}`로 제거해 원자적으로 기록합니다.
4. **전체 롤백(`migrate_rollback`)**: `snapshot-manifest.json`을 기준으로 덮어쓴 파일을 복원하고 새로 추가된 파일을 정리합니다.

## 빠른 시작

### 1. 플러그인 설치

```bash
dsh plugin --profile <name> add dsh-desk-migrate
```

### 2. 마운트 확인

```powershell
dsh --profile <name> --dump-config | Select-String 'perrylink-desk-migrate'
```

### 3. 읽기 전용 동작 확인

세션에서 다음과 같이 요청해 보세요:
> 현재 프로젝트의 Cursor `.cursor/rules`와 `mcp.json`을 읽기 전용으로 스캔해 평문 API Key와 충돌 여부를 확인하고, 마이그레이션 계획을 먼저 보여 준 뒤 승인하면 스냅샷 백업과 함께 적용해 줘.

제거: `dsh plugin --profile <name> remove dsh-desk-migrate`.

## 핵심 기능 및 보안 경계

| 도구명 | 권한 수준 | 용도 및 보안 보장 |
| :--- | :--- | :--- |
| `migrate_scan_sources` | R0 (읽기 전용) | Cursor / WorkBuddy / OpenClaw / Trae / Claude Code / Codex / OpenCode / Hermes 스캔 및 평문 키 마스킹 보고 |
| `migrate_plan_diff` | R0 (읽기 전용) | 덮어쓰기 충돌 보고서, LSP 추천(`dsh-lsp-actions`), 항목별 마이그레이션 계획 생성 |
| `migrate_apply_backup` | R2 (백업 + 쓰기) | `snapshot-manifest.json` 생성, 키를 `${KEYSEAM_REF:...}`로 치환 후 원자적 적용 |
| `migrate_rollback` | R2 (스냅샷 복원) | `snapshot-manifest.json` 기반 덮어쓴 파일 복원 및 신규 파일 삭제 |

- **프라이버시 경계**: `Plugin Local-Only`로 외부 전송이 없으며, 탐지된 모든 키는 강제 마스킹되어 LLM 컨텍스트에 평문으로 노출되지 않습니다.
- **생태계 연동**: `dsh-keyseam`(분리된 자격 증명 보관) 및 `dsh-lsp-actions`(로컬 LSP)와 자연스럽게 연계됩니다.

## 설정

| 키 | 타입 | 기본값 | 설명 |
| :--- | :--- | :--- | :--- |
| `readOnly` | `boolean` | `false` | `true` 설정 시 읽기 전용 스캔/계획 도구(`migrate_scan_sources`, `migrate_plan_diff`)만 등록하고 쓰기/롤백 도구를 비활성화 |

```yaml
- insert:
    - id: perrylink-desk-migrate
      name: 'dsh-desk-migrate'
      config:
        readOnly: false
```

## 개발 및 라이선스

```bash
pnpm install
pnpm run check
```

- **요구 사항**: Node `^24.22.3 || >=26.13.1`, DSH `>=0.4.0-rc.1 <0.5.0-0`, `pnpm@11.28.5`
- **라이선스**: [Apache-2.0](LICENSE)

<!-- automd:footer -->
© PerryLink · Apache-2.0 · `dsh-desk-migrate`
<!-- /automd:footer -->
