<div align="center">

# dsh-desk-migrate

**DeepSeek Harness के लिए 5-चरणीय सुरक्षित डेस्कटॉप Agent माइग्रेशन प्लगइन**

`v0.3.2` · `DSH >=0.4.0-rc.1 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · [한국어](README-ko.md) · **हिन्दी** · [Español](README-es.md) · [Português](README-pt.md) · [Français](README-fr.md) · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<!-- automd:compat -->
DSH `>=0.4.0-rc.1 <0.5.0-0` (`0.4.1-alpha.1` PTC डिफ़ॉल्ट मोड के अनुकूल) · Node `^24.22.3 || >=26.13.1` · Apache-2.0 · Zero native deps
<!-- /automd:compat -->

## समस्या और उद्देश्य

Cursor, WorkBuddy, OpenClaw, Trae, Claude Code, Codex, OpenCode या Hermes से DeepSeek Harness में मैन्युअल रूप से कॉन्फ़िग कॉपी करने पर प्लेनटेक्स्ट `sk-...` / `ghp_...` कुंजियाँ लीक होने या मौजूदा DSH नियमों के स्थायी रूप से ओवरराइट होने का जोखिम रहता है। `dsh-desk-migrate` (Cordis पंक्ति ID `perrylink-desk-migrate`) एक **लोकल-ओनली 5-चरणीय सुरक्षित माइग्रेशन लूप** लागू करता है: रीड-ओनली स्कैन → संघर्ष व रिडैक्शन योजना → टाइमस्टैम्प स्नैपशॉट बैकअप → सीक्रेट स्ट्रिप कर एटॉमिक राइट → वन-कमांड पूर्ण रोलबैक।

- **एकीकृत मल्टी-सोर्स खोज**: Cursor (`.cursor/rules/*`, `mcp.json`), WorkBuddy (`skills/*`, `config.json`), OpenClaw (`sessions/*`), Trae (`.trae/*`) और Claude Code / Codex / OpenCode / Hermes की लोकल संपत्तियाँ पहचानता है और LSP अनुशंसा को `dsh-lsp-actions` पर संरेखित करता है।
- **शून्य प्लेनटेक्स्ट सीक्रेट लीक**: `sk-...`, `ghp_/gho_/ghs_`, `AKIA...`, `Bearer`/`Basic` व URL userinfo क्रेडेंशियल पहचानता है, आउटपुट को `sk-xxx****xxx` में मास्क करता है, और डिस्क पर लिखने से पहले उन्हें `${KEYSEAM_REF:keyseam://migrated/...}` में बदलकर `dsh-keyseam` के लिए तैयार करता है।
- **स्रोत निर्देशिकाएँ पूरी तरह सुरक्षित**: मूल टूल कॉन्फ़िग को कभी संशोधित या हटाया नहीं जाता।

## आर्किटेक्चर और डेटा प्रवाह

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-desk-migrate-flow-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-desk-migrate-flow-light.svg">
  <img alt="dsh-desk-migrate 5-चरणीय सुरक्षित माइग्रेशन आर्किटेक्चर" src="docs/assets/dsh-desk-migrate-flow-light.svg">
</picture>

1. **रीड-ओनली स्कैन (`migrate_scan_sources`)**: डेस्कटॉप Agent निर्देशिकाओं को स्कैन कर माइग्रेशन योग्य फाइलें और मास्क किए गए सीक्रेट दिखाता है (शून्य नेटवर्क आउटबाउंड)।
2. **संघर्ष विश्लेषण और योजना (`migrate_plan_diff`)**: लक्ष्य DSH के साथ तुलना कर `create` बनाम `overwrite_conflict` चिह्नित करता है और `selectedItemIds` द्वारा चयन की सुविधा देता है।
3. **स्नैपशॉट बैकअप और एटॉमिक अप्लाई (`migrate_apply_backup`)**: ओवरराइट होने वाली फाइलों को `snapshot-manifest.json` के साथ बैकअप कर, सीक्रेट्स को `${KEYSEAM_REF:...}` में बदलकर एटॉमिक रूप से लिखता है।
4. **पूर्ण रोलबैक (`migrate_rollback`)**: `snapshot-manifest.json` से ओवरराइट फाइलों को बहाल करता है और नई जोड़ी गई फाइलों को हटा देता है।

## त्वरित शुरुआत

### 1. प्लगइन इंस्टॉल करें

```bash
dsh plugin --profile <name> add dsh-desk-migrate
```

### 2. माउंट सत्यापित करें

```powershell
dsh --profile <name> --dump-config | Select-String 'perrylink-desk-migrate'
```

### 3. रीड-ओनली जाँच चलाएँ

सत्र में आज़माएँ:
> इस प्रोजेक्ट में Cursor `.cursor/rules` और `mcp.json` को रीड-ओनली स्कैन करें, प्लेनटेक्स्ट API Key और संघर्ष जाँचें, पहले माइग्रेशन योजना दिखाएँ और मेरी पुष्टि के बाद ही स्नैपशॉट बैकअप के साथ लागू करें।

अनइंस्टॉल: `dsh plugin --profile <name> remove dsh-desk-migrate`।

## मुख्य क्षमताएँ और सुरक्षा सीमाएँ

| टूल नाम | अनुमति स्तर | उद्देश्य और सुरक्षा गारंटी |
| :--- | :--- | :--- |
| `migrate_scan_sources` | R0 (रीड-ओनली) | Cursor / WorkBuddy / OpenClaw / Trae / Claude Code / Codex / OpenCode / Hermes स्कैन और मास्क की गई सीक्रेट रिपोर्ट |
| `migrate_plan_diff` | R0 (रीड-ओनली) | ओवरराइट संघर्ष रिपोर्ट, LSP मार्गदर्शन (`dsh-lsp-actions`) और आइटम-स्तरीय माइग्रेशन योजना |
| `migrate_apply_backup` | R2 (बैकअप + राइट) | `snapshot-manifest.json` टाइमस्टैम्प बैकअप, `${KEYSEAM_REF:...}` प्रतिस्थापन और एटॉमिक राइट |
| `migrate_rollback` | R2 (स्नैपशॉट रिस्टोर) | `snapshot-manifest.json` के आधार पर ओवरराइट फाइलें बहाल करें और नई फाइलें हटाएँ |

- **गोपनीयता सीमा**: निष्पादन पूरी तरह `Plugin Local-Only` है; सभी खोजी गई कुंजियाँ अनिवार्य रूप से मास्क की जाती हैं और कभी प्लेनटेक्स्ट में LLM को नहीं भेजी जातीं।
- **इकोसिस्टम सहयोग**: `dsh-keyseam` (सुरक्षित क्रेडेंशियल भंडारण) और `dsh-lsp-actions` (लोकल LSP) के साथ सहज रूप से काम करता है।

## कॉन्फ़िगरेशन

| कुंजी | प्रकार | डिफ़ॉल्ट | विवरण |
| :--- | :--- | :--- | :--- |
| `readOnly` | `boolean` | `false` | `true` सेट करने पर केवल रीड-ओनली स्कैन/प्लान टूल्स (`migrate_scan_sources`, `migrate_plan_diff`) पंजीकृत होते हैं और राइट/रोलबैक अक्षम रहता है |

```yaml
- insert:
    - id: perrylink-desk-migrate
      name: 'dsh-desk-migrate'
      config:
        readOnly: false
```

## विकास और लाइसेंस

```bash
pnpm install
pnpm run check
```

- **आवश्यकताएँ**: Node `^24.22.3 || >=26.13.1`, DSH `>=0.4.0-rc.1 <0.5.0-0`, `pnpm@11.28.5`
- **लाइसेंस**: [Apache-2.0](LICENSE)

<!-- automd:footer -->
© PerryLink · Apache-2.0 · `dsh-desk-migrate`
<!-- /automd:footer -->
