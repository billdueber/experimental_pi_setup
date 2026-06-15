# Debug: bm25s-router crashes '/' command palette

## Symptom

Pressing `/` in the TUI when `bm25s-router` and `pi-qol` are both loaded
produces an error. Startup logs show normal extension load:

```
[bm25s-router] Extension loaded, pi.registerCommand available: function
[bm25s-router] Extension loaded, pi.on available: function
[bm25s-router] Registering command: bm25s-stats
[bm25s-router] Registering tool_call handler
```

## Root cause

Wrong `registerCommand` call signature in
`template/agent/extensions/bm25s-router/index.ts`.

### Expected API (two args)

```js
pi.registerCommand(name: string, options: { description, handler, ... })
```

pi's `createExtensionAPI` in `loader.ts`:

```typescript
registerCommand(name: string, options: Omit<RegisteredCommand, "name" | "sourceInfo">): void {
    runtime.assertActive();
    extension.commands.set(name, {
        name,
        sourceInfo: extension.sourceInfo,
        ...options,
    });
}
```

### Actual call (one arg — object)

```js
pi.registerCommand({
    name: "bm25s-stats",
    description: "Show BM25S router statistics...",
    async handler(ctx) { ... },
});
```

### What happens

1. `name` param receives the **entire object** `{ name: "bm25s-stats", ... }`
2. `options` param is `undefined`
3. `extension.commands.set(objectAsName, { name: objectAsName, sourceInfo, ...undefined })`
4. Map key = `[object Object]` (via `.toString()`)
5. Stored command has `name: [object Object]`, `description: undefined`

### Why '/' crashes

When `/` opens the command palette, `interactive-mode.js` calls:

```js
this.session.extensionRunner
    .getRegisteredCommands()      // iterates extension.commands Map
    .filter(cmd => !builtinCommandNames.has(cmd.name))  // cmd.name = object
    .map(cmd => ({
        name: cmd.invocationName,     // derived from cmd.name → "[object Object]"
        description: this.prefixAutocompleteDescription(cmd.description, cmd.sourceInfo),
        // cmd.description = undefined → may throw or render garbage
    }));
```

`builtinCommandNames.has(object)` does not throw (returns false), but downstream
rendering accesses `.description`, `.invocationName`, or `.getArgumentCompletions`
on malformed entries, triggering the crash.

pi-qol registers ~15 commands via the correct two-arg form — they render fine.
The bm25s-router command is the sole malformed entry.

## Fix

Change the `registerCommand` call from one-arg to two-arg form:

```diff
-  pi.registerCommand({
-    name: "bm25s-stats",
-    description: "Show BM25S router statistics: correction count, accuracy, per-tool breakdown",
-    async handler(ctx) {
+  pi.registerCommand("bm25s-stats", {
+    description: "Show BM25S router statistics: correction count, accuracy, per-tool breakdown",
+    async handler(ctx) {
```

No other changes needed. The `handler` and `description` fields are unchanged.

## Files affected

- `template/agent/extensions/bm25s-router/index.ts` — L212-215 (registerCommand call)
- `~/.pi/agent/extensions/bm25s-router/index.ts` — same (installed copy, if present)

## Repro

```bash
BM25S_DEBUG=1 pi
# wait for startup, then press '/'
```

## Notes

- This is a silent misregistration. No throw at call time — the Map accepts any key.
- The crash only surfaces when the slash palette tries to enumerate/display commands.
- Other extensions using `registerCommand(name, opts)` two-arg form work correctly.
