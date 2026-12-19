fn main() {
    println!("cargo:rerun-if-changed=src/host/power/sensors.m");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        cc::Build::new()
            .file("src/host/power/sensors.m")
            .flag("-fobjc-arc")
            .compile("riff_power_sensors");
        for framework in ["Foundation", "IOKit", "CoreGraphics"] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
}
