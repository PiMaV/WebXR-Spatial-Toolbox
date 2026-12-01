# WebXR Spatial Toolbox — Agent Guardrails

- **Tool 0 (`apriltag/`) nie automatisch updaten und nie manuell editieren.** Runtime-Updates aus `../WebXR-AprilTag` erfolgen ausschließlich nach expliziter Freigabe durch den Benutzer per `npm run vendor:core -- --ref <tag>`.
- **Pflicht-Verifikation nach Änderungen:**
  - Nach jedem Tool-0-Sync oder jeder Änderung an `examples/quest.mjs`, `index.html` oder `src/` immer **`npm test`** *und* **`npm run boot:check`** ausführen, bevor eine Aufgabe als erledigt gemeldet wird.
- **Ladefehler sauber zuordnen:** Bei Fehlern in `boot:check` unterscheiden zwischen Tool-0-Schnittstellenbruch (fehlender Export aus `@pimav/webxr-apriltag` / Stacktrace unter `apriltag/src/`) und Tool-1-Ladefehler (`examples/quest.mjs` / `src/`).
