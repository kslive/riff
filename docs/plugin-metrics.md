# Plugin metrics

[Русский](plugin-metrics.ru.md) · [Guide](guide.md)

From Riff 0.1.15, a panel can offer readings in **Usage → Plugin metrics**. Update the Mac hosting the panel and the clients that display it. Click a row to pin or unpin it. Pins sync across paired clients for that Mac. New readings start unpinned and keep their original units when you switch between **Remaining** and **Used**.

## Add readings to an existing panel

1. Call `plugin_list` on the Mac that owns the panel. Check that `plugin_publish` supports `metrics`.
2. Pass the current `id`, `expectedVersion`, `title` and an array of `metrics` to `plugin_publish`. Omit `view` and `rows` to keep the panel and its state. A new plugin can declare the same array next to its view.
3. Call `plugin_list` again to check the resolved readings. Only the user chooses the pins.

For a panel that saves `{"jobs":{"active":3},"queueMs":1500}`, the following array shows **3** and **1.5s**.

```json
[
  { "id": "jobs", "label": "Active jobs", "short": "Jobs", "source": "/jobs/active" },
  { "id": "delay", "label": "Wait time", "short": "Wait", "source": "/queueMs", "divisor": 1000, "unit": "s" }
]
```

| Field | Meaning |
| --- | --- |
| `id` | Stable key of 1–30 ASCII letters, digits, underscores or hyphens. Keep it when changing names, order or versions. |
| `label` | Display name of up to 48 characters. |
| `short`, `unit` | Optional compact label and unit, up to 8 characters each. |
| `value` | A number, or `null` for no reading. Zero is displayed as zero. |
| `source` | For interactive panels, a JSON Pointer into that panel’s saved state in place of `value`. A missing or nonnumeric field displays a dash. |
| `divisor` | Optional positive number to divide the source reading by. |

There are up to 24 readings per panel. Labels and units appear as supplied by the plugin. The manifest is limited to 8 KiB and shared state to 16 KiB.

## Update readings

Use `Riff.save` on a user action or when data changes. Preserve existing fields. The host resolves `source` even while the panel is closed. For computed values, save `riffMetrics` with explicit numbers or `null`. This array replaces the whole declared list while present. An empty list hides it. Optionally supply `riffMetricsAt` as Unix milliseconds.

```js
Riff.save({
  ...state,
  riffMetrics: [{ id: 'jobs', label: 'Active jobs', short: 'Jobs', value: count }],
  riffMetricsAt: Date.now(),
})
```

A trusted local collector can use `riff-host plugin-state --panels DIR --id ID --version N` to read `revision` and `value`. To replace the value, add `--revision R` and send the new JSON value on standard input. On a conflict, read the current revision and merge again. The command runs locally on the owning Mac. The panel sandbox has no shell or network access.

Paired clients and `plugin_list` can see published readings. Exclude credentials, private paths and personal data. Riff sends only the declared labels and readings from the panel state in the catalog. A plugin needs no custom build of Riff.

## Availability counters

In Riff 0.1.16, pinned limits and plugin metrics share the available space. Numeric plugin readings keep their units. An external usage source can also show an available count such as **2/5**. The count stays the same when you switch between **Remaining** and **Used**.

From 0.1.18, Riff wraps the values before sizing the bars. Plugins only supply readings and units. Riff handles the spacing for all panels.

On a Mac running 0.1.16 or later, include `count` in a window in the existing `usage-<id>.json` report in the host state directory. Set `at` to the sample time in Unix milliseconds. Keep `remaining` as the percentage available, rounded to the nearest percent or more precisely. `available` and `total` are nonnegative integers. The total must be positive and at least as large as the available count.

```json
{"id":"pool","provider":"Example","account":"","at":1800000000000,"windows":[{"hours":0,"remaining":40,"count":{"available":2,"total":5}}]}
```
