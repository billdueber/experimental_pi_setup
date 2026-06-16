<skill name="slack-export" location="skill path: .pi/agent/skills/slack-export/SKILL.md">

Export Slack channel history from the Slack web app via browser-context API calls.
Uses the user's own session token -- no admin, no API app needed.
Supports full export, incremental update, and user name resolution.

## Prerequisites

1. Slack web app open in Chrome with channel visible.
2. Chrome tools authorized (`/chrome authorize` if needed).
3. Config file: `scripts/channels.json` with channel names + IDs.

### Finding channel IDs

Channels appear in the sidebar with `data-channel-id` attributes:

```
chrome_evaluate(targetId: "SLACK_TAB_ID", expression:
  "Array.from(document.querySelectorAll('[data-channel-id]'))
    .map(el => el.getAttribute('data-channel-id'))
    .filter(Boolean)")
```

Or click a channel, extract ID from URL: `app.slack.com/client/WORKSPACE_ID/CHANNEL_ID`

## Export modes

### A. Full export (new channel)

1. Set channel config in `window.__slack_export_channel`:

```
chrome_evaluate(targetId: "SLACK_TAB_ID", expression:
  'window.__slack_export_channel={name:"chan-name",id:"C12345"};' +
  'window.__slack_team_id="E029PC1PHFX";"ready"')
```

2. Inject the runner script via base64 `eval(atob("..."))` (content of `scripts/slack-export-runner.js` base64-encoded).

3. Wait for execution (poll with `window.__slack_export_result`).

4. Extract result:
```
chrome_evaluate(targetId: "SLACK_TAB_ID", expression:
  'JSON.stringify({channel:window.__slack_export_result.channel,' +
  'count:window.__slack_export_result.count,' +
  'exported_at:window.__slack_export_result.exported_at})')
```

5. Save to `scripts/slack-export-CHAN-enriched.json` via download trigger or write tool.

### B. Incremental update (existing channel)

1. Read existing enriched JSON from `scripts/slack-export-CHAN-enriched.json`.
2. Set config with existing messages in `window.__slack_export_existing`:

```
chrome_evaluate(targetId: "SLACK_TAB_ID", expression:
  'window.__slack_export_channel={name:"chan-name",id:"C12345"};' +
  'window.__slack_export_existing=EXISTING_MESSAGES_ARRAY;' +
  'window.__slack_team_id="E029PC1PHFX";"ready"')
```

3. The runner detects existing data, uses `oldest` parameter to fetch only messages newer than the latest existing message.

4. Merge: runner deduplicates by `ts` and prepends new messages.

### C. Multiple channels

Run mode A/B for each channel sequentially. User cache (`window.__slack_user_cache`) persists across runs within the same session, so user resolution is faster for subsequent channels.

## Output format

Each enriched JSON file:
```json
{
  "channel": "chan-name",
  "channel_id": "C12345",
  "count": 919,
  "messages": [
    {
      "user": "U02R1F5PK89",
      "user_name": "roger",
      "user_real": "Roger Espinosa",
      "ts": "1719341994.812029",
      "text": "message text",
      "reactions": [
        { "name": "+1", "users": ["U02..."], "user_names": ["ssciolla"] }
      ],
      "thread_replies": [
        { "user": "U02...", "user_name": "...", ... }
      ]
    }
  ],
  "user_map": { "U02R1F5PK89": { ... } },
  "exported_at": "2026-06-16T...Z"
}
```

## Files

| File | Purpose |
|------|---------|
| `scripts/channels.json` | Config: workspace + channel name/ID mapping |
| `scripts/slack-export-runner.js` | Browser-context export script (inject via base64) |
| `scripts/slack-export-bundle.js` | Extended version: auto-detect token, multi-channel, incremental |
| `scripts/README.md` | This doc |
| `scripts/slack-export-*-enriched.json` | Exported data |

## Notes

- Token is auto-detected from `localStorage.getItem('localConfig_v2')`.
- Thread replies fetched for all thread roots.
- User names resolved per-message via `users.info` for unknown IDs.
- User cache (`window.__slack_user_cache`) persists in-page across runs.
- Batch download via Blob + anchor click (works in CDP context via new-window data URL fallback).
- Large channels may need `new-window` download method instead of Blob click.

</skill>