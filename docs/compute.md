# Riff Compute

**English** · [Русский](compute.ru.md) · [Guide](guide.md)

**Compute** appears in the plugin drawer when at least two distinct Macs are connected to Riff. Saved offline connections and nearby devices do not count. If only one Mac remains, the panel closes and its shortcut disappears. The shortcut returns to its chosen location after reconnection.

![Compute showing two Macs helping compile C++ files](release/compute.en.png)

*Example with simulated device activity.*

## Getting started

1. On each Mac that can help, open **⌘I → Share while idle**. This setting is off by default. Only the owner can change it. On Riff Server, run `bash install-server.sh --power-on`. Use `--power-status` to check or `--power-off` to disable it.
2. Pair trusted Macs with the primary Mac as usual. Keep the primary Mac awake and update Riff on all Macs. Each connection requires direct Wi-Fi or Ethernet connectivity on the same private IPv4 subnet. The primary relays requests and results between two other Macs. It can do this while busy or with sharing off. It only runs jobs itself if idle and opted in.
3. Open a project chat on any connected Mac. For an assessment without sending project data, ask “Check idle Macs for C++ compilation.” To start work, try “Distribute PNG thumbnail processing across idle Macs.” The agent selects the inputs covered by the request. Riff checks capacity and chooses helpers automatically.
4. Open **Compute** on Mac or Android. Select a Mac to inspect its load and role. For file batches, **Continue on the project Mac** keeps verified results and continues locally. The stop button cancels the entire batch.

Opening the panel or making a routine build request does not start a batch. Each explicit request applies to one batch during the current turn. The agent's normal permission settings still apply.

## Builds and tests

A request such as “Run simulator tests on idle Macs” lets Riff schedule new, independent jobs. A running process or live simulator stays on its current Mac. Split a test matrix by device or suite. One website build can run as a single job. Release signing stays local.

1. Add `riff.compute.json` at the project root and commit it. Use a separate, clean checkout of the same Git commit on each helper. Riff compares the commit and manifest before starting. Source files, local paths and commands stay in their respective checkouts. Uncommitted edits are unsupported.
2. On each helper use **⌘I → Build projects → Add…**. Review the project and its build code, then choose **Trust project**. Also enable **Share while idle**. Each trusted task runs locally with the owner's privileges, including any code it invokes. Use dedicated checkouts without sensitive data or signing credentials. Reapprove changes to the task manifest. **Revoke** withdraws access.
3. In a project chat on any connected Mac, ask “Build the site on a spare Mac” or “Run the phone and tablet tests on idle Macs.” The agent sees the task IDs and estimates in `power_read`. It calls `power_start` with `kind` set to `project` and 1–64 distinct IDs in `tasks`. A resource assessment alone runs no project code.
4. Follow each task in **Compute** on Mac or Android. **Keep completed** stops the remaining remote work and retains verified results. **Cancel** discards unpublished results. If a connection drops after launch, check the outcome before requesting another run. Riff does not automatically repeat project jobs.

### Example manifest

Keep the entries that fit the project. Adapt target names, paths, devices and estimates to the actual build. The example uses independent tasks.

```json
{
  "version": 1,
  "tasks": [
    {
      "id": "site",
      "runner": "web",
      "target": "build",
      "directory": "website",
      "seconds": 150,
      "memoryMiB": 2048,
      "artifact": "dist",
      "outputMiB": 8
    },
    {
      "id": "phone-tests",
      "runner": "ios-simulator",
      "project": "Example.xcworkspace",
      "target": "Example",
      "device": "iPhone 16",
      "os": "18.1",
      "onlyTesting": "ExampleTests/NavigationTests",
      "seconds": 420,
      "memoryMiB": 4096
    },
    {
      "id": "tablet-tests",
      "runner": "android-device",
      "directory": "android",
      "target": ":app:tabletApi35DebugAndroidTest",
      "seconds": 480,
      "memoryMiB": 5120
    },
    {
      "id": "report",
      "runner": "tool",
      "target": "tools/report",
      "args": ["--summary"],
      "requires": ["python3"],
      "seconds": 120,
      "memoryMiB": 768,
      "artifact": "result/out/report.txt",
      "outputMiB": 1
    }
  ]
}
```

| Runner | Local operation |
| --- | --- |
| `web` | `npm run` for the named package script, with npm offline mode enabled |
| `ios` | Unsigned Xcode build for the generic iOS Simulator destination. Set `project` to a workspace or project and `target` to a scheme |
| `ios-simulator` | Xcode test on a unique available, shut-down simulator matching `device` and `os`. Optionally select a suite with `onlyTesting` |
| `android` | A named Gradle task through the local executable `gradlew`, offline with at most two workers |
| `android-device` | A configured Gradle managed-device test task ending in `AndroidTest`. Prepare the required emulator and system image on the helper |
| `tool` | A local executable under the task directory or `@/bin/` in the managed tools folder. Only this runner takes `args`. Arguments are passed individually |

Use short IDs with letters, digits, hyphens or underscores. Set `seconds` and `memoryMiB` to representative values for each task. Optional `timeoutSeconds` caps an individual task at 1–3500 seconds. A batch has a one-hour deadline. `directory` and `artifact` are relative to the project and task directory respectively. Use `result/out/` for files written under `RIFF_OUTPUT_DIR`, or `result/DerivedData/` for Xcode output. A project-relative build folder should be ignored by Git. Each artifact needs an `outputMiB` estimate. Fresh files or ZIP archives of plain directories are limited to 512 MiB each and 2 GiB total. Exclude hidden files, links, secrets and private materials. A task without an artifact reports status only.

Riff checks CPU, memory, power, temperature, free space and user activity. It selects up to eight helpers, preferring prepared machines. The estimated run must exceed the survey and return-transfer cost. Multiple iOS tests can share a helper if the destinations differ and memory allows. Other tasks run one at a time per helper. Completed outputs are checked and saved in `riff-power-…/` with an `index.json`. If the project checkout changes during the run, Riff discards the outdated result.

### Optional dependency setup

`requires` can list executables on PATH and relative paths containing a slash. Prefix a path with `@/` for managed tools or `@sdk/` for the Android SDK. Use a requirement such as `@sdk/system-images/android-35/google_apis/arm64-v8a` to check for a specific image. To prepare missing tools, add a top-level entry such as `"prepare": {"program":"tools/setup","seconds":300}`. Review that local executable and enable dependency setup separately when approving the project. Setup runs at most once per helper for the job, only when needed. A changed setup program needs approval again. Use pinned versions and verify downloads. The setup program runs as the owner and can make changes outside Riff storage.

Install project tools under `RIFF_TOOLS_DIR/bin`, a JDK under `RIFF_TOOLS_DIR/java` or an Android SDK under `RIFF_TOOLS_DIR/android`. Use `RIFF_CACHE_DIR` for reusable files. Riff checks availability again after setup. System installations requiring interactive approval remain a local action.

On Riff Server run `bash install-server.sh --power-project inspect PATH` and review the tasks. Use `--power-project allow PATH KEY` with the returned `key`. Append `setupKey` only to authorize setup. Use `--power-projects` to list approvals and `--power-project remove KEY` to revoke one.

### Cleanup

Open **Compute → Storage** to measure available Macs. Select **Clear** and confirm **Delete** for a category on one Mac. Temporary workspaces normally disappear as tasks finish. Clear leftover temporary files, reusable caches, installed tools or unchanged outputs separately. Removing tools can require setup on the next job.

Only recorded outputs with unchanged contents and metadata qualify. Added files or edits protect the whole output folder. Review the storage totals again if they change. Remote cleanup is limited to this primary Mac’s data on the helper. The local owner manages this Mac's results. Keep anything important outside generated output directories. External tools can create their own files or global caches outside managed storage.

For the local server use `bash install-server.sh --power-storage`, then `--power-clear-work`, `--power-clear-cache`, `--power-clear-tools` or `--power-clear-outputs SNAPSHOT` with the returned `snapshot`. Active Compute jobs prevent cleanup on the helper.

## File batches

| Operation | Input | Result |
| --- | --- | --- |
| C17 or C++20 compilation | `.i` or `.ii` files preprocessed on the project Mac with `clang -E -P` or `clang++ -E -P` | Individual `.o` files for arm64 macOS 14 at `-O2`. This operation requires matching Apple Clang versions on participating Macs |
| Thumbnails | Static PNGs up to 16 megapixels | PNGs up to 512 pixels on the longest side with original metadata removed |

Choose independent files with matching processing settings. Linking, signing and packaging stay on the project Mac. A running process cannot be split retroactively. Keep builds that require different flags in their regular build system.

### How Riff assigns files

The project Mac times the first operation and keeps its output. For a sufficiently large batch, it continues working while checking the connected Macs in groups of up to eight. Helpers must have been idle for at least two minutes, be plugged in with Low Power Mode off and have thermal, memory, disk and processor headroom. Riff checks local activity and samples CPU usage over 12 seconds.

Riff measures transfer time and uses up to eight helpers if projected savings reach both 30 seconds and 15%. This is an estimate. If no suitable helper is available or transfers cost too much, work stays on the project Mac. The project Mac takes over unfinished files when a helper disconnects or its owner returns.

### Data and results

A helper receives the contents of individual prepared files over the authenticated Riff connection. Pair only trusted Macs. Preprocessed code can contain expanded macros and headers. Exclude secrets and sensitive inputs. The project directory, input mapping and build commands stay on the project Mac. The panel shows local device names. Agent tools refer to helpers by number.

The agent calls `power_start` with a kind (`c`, `cpp` or `png`) and either `files` or a `manifest` pointing to a JSON array of project-relative paths. A batch contains 2–4096 files, up to 12 MiB each and 2 GiB in total. Units above 2 MiB compressed stay local. Hidden paths and links are excluded. Once verification succeeds, a new `riff-power-…` directory holds the outputs and `index.json`. Cancelled batches publish no outputs.
