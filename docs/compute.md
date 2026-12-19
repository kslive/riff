# Riff Compute

**English** · [Русский](compute.ru.md) · [Guide](guide.md)

**Compute** appears in the plugin drawer when at least two distinct Macs are connected to Riff. Saved offline connections and nearby devices do not count. If only one Mac remains, the panel closes and its shortcut disappears. The shortcut returns to its chosen location after reconnection.

![Compute showing two Macs helping compile C++ files](release/compute.en.png)

*Example with simulated device activity.*

## Getting started

1. On each Mac that can help, open **⌘I → Share while idle**. This setting is off by default. Only the owner can change it. On Riff Server, run `bash install-server.sh --power-on`. Use `--power-status` to check or `--power-off` to disable it.
2. Pair trusted Macs with the primary Mac as usual. Transfers require direct Wi-Fi or Ethernet connectivity on the same private IPv4 subnet.
3. Open a project chat on the primary Mac. For an assessment without sending project data, ask “Check idle Macs for C++ compilation.” To start work, try “Distribute PNG thumbnail processing across idle Macs.” The agent selects the inputs covered by the request. Riff checks capacity and chooses helpers automatically.
4. Open **Compute** on Mac or Android. Select a Mac to inspect its load and role. **Return to primary** keeps verified results and continues locally. The stop button cancels the entire batch.

Opening the panel or making a routine build request does not start a batch. Each explicit request applies to one batch during the current turn. The agent's normal permission settings still apply.

## Supported work

| Operation | Input | Result |
| --- | --- | --- |
| C17 or C++20 compilation | `.i` or `.ii` files preprocessed on the primary Mac with `clang -E -P` or `clang++ -E -P` | Individual `.o` files for arm64 macOS 14 at `-O2`. This operation requires matching Apple Clang versions on participating Macs |
| Thumbnails | Static PNGs up to 16 megapixels | PNGs up to 512 pixels on the longest side with original metadata removed |

Choose independent files with matching processing settings. Linking, signing and packaging stay on the primary Mac. A running process cannot be split retroactively. Keep builds that require different flags in their regular build system.

## How Riff chooses helpers

The primary Mac times the first operation and keeps its output. For a sufficiently large batch, it continues working while checking up to eight connections. Helpers must have been idle for at least two minutes, be plugged in with Low Power Mode off and have thermal, memory, disk and processor headroom. Riff checks local activity and samples CPU usage over 12 seconds.

Riff measures transfer time and uses up to three helpers if projected savings reach both 30 seconds and 15%. This is an estimate. If no suitable helper is available or transfers cost too much, work stays on the primary Mac. The primary takes over unfinished files when a helper disconnects or its owner returns.

## Data and results

A helper receives the contents of individual prepared files over the authenticated Riff connection. Pair only trusted Macs. Preprocessed code can contain expanded macros and headers. Exclude secrets and sensitive inputs. The project directory, input mapping and build commands stay on the primary Mac. The panel shows local device names. Agent tools refer to helpers by number.

The agent calls `power_start` with a kind (`c`, `cpp` or `png`) and either `files` or a `manifest` pointing to a JSON array of project-relative paths. A batch contains 2–4096 files, up to 12 MiB each and 2 GiB in total. Units above 2 MiB compressed stay local. Hidden paths and links are excluded. Once verification succeeds, a new `riff-power-…` directory holds the outputs and `index.json`. Cancelled batches publish no outputs.
