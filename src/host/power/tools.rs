use serde_json::{json, Value};

pub(in crate::host) fn tools() -> Vec<Value> {
    let make = |name: &str, description: &str, properties: Value, required: Value| {
        json!({"name":name,"description":description,"inputSchema":{
            "type":"object","properties":properties,"required":required,"additionalProperties":false
        }})
    };
    let kind = json!({"type":"string","enum":["c","cpp","png"],"description":"Prepared C17 .i, C++20 .ii, or static PNG assets."});
    let path = json!({"type":"string","minLength":1,"maxLength":640});
    vec![
        make("power_read","Read this chat’s Riff Compute job, current turn permission and paired count. No discovery, reservation or transfer. Count includes stored peers. Wait for finished and check phase, retries and result before reporting.",json!({}),json!([])),
        make("power_assess","Only on explicit request to assess idle paired LAN Macs. Starts a 12-second resource and link check. No project data or reservation. Poll power_read. For a distribution request go straight to power_start.",json!({"kind":kind}),json!(["kind"])),
        make("power_start","Riff Compute · Мощности. Only after an explicit user request to distribute this batch across Macs. Use files OR manifest (project-relative JSON string array of 2–4096 paths). C17 .i or C++20 .ii prepared with clang -E -P, compiled for arm64 macOS 14 at -O2. PNG creates static 512px previews. No commands, secrets, absolute paths or symlinks. Automatically checks capacity and benefit, selects paired helpers, falls back locally, and creates a fresh output directory with index.json. Poll power_read until finished in this turn.",json!({"kind":kind,"files":{"type":"array","minItems":2,"maxItems":4096,"items":path},"manifest":path}),json!(["kind"])),
        make("power_stop","Return this job to local execution (local) or cancel the whole batch (cancel) on request. Use this chat’s job id from power_read.", json!({"id":{"type":"string","maxLength":32},"mode":{"type":"string","enum":["local","cancel"]}}),json!(["id","mode"])),
        make("power_open","Show the built-in Riff Compute (Мощности) panel when asked. Visible with two connected Macs. Does not assess or start work.",json!({}),json!([])),
    ]
}
