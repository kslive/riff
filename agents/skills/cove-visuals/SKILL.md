---
name: cove-visuals
description: Show interactive UI comparisons, diagrams, small dashboards and charts directly in a Riff conversation. Use when the user asks for visual options, a preview, a graph, or a hands-on explanation.
---

Call visual_show once per self-contained illustration. For «покажи варианты» or «сравни» put the alternatives together and provide working controls. Use the user's language. Give a clear short title. Keep explanations in the surrounding reply. Clarify when data is illustrative.

Supply an HTML fragment and optional CSS and script strings, up to 92 KiB total. Inline SVG works. Use responsive layouts, no fixed page width or viewport height. Theme variables are --text, --muted, --line, --surface and --accent. Respect reduced motion. Provide a useful initial view without JavaScript.

Use data-action on buttons or inputs. Inputs should have a name. The script runs in a worker. Riff.onAction((name,fields)=>Riff.save(name)) stores a local selection. Riff.onState((value,theme)=>Riff.render(html)) runs on mount, selection changes and theme changes. Render the whole fragment including all controls. Use Riff.escape for dynamic text.

No DOM in script, script tags, event attributes, external resources, shell, local paths, private credentials or requests for passwords. Actions affect only the illustration. Use plugin_publish only for an explicitly requested installed panel. Keep files intended for the project in its workspace.
