fn main() {
    println!("cargo:rerun-if-changed=installer/afklivedesk.manifest");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let mut resource = tauri_winres::WindowsResource::new();
        resource.set_manifest(include_str!("installer/afklivedesk.manifest"));
        resource
            .compile()
            .expect("no se pudo incrustar el manifiesto de Windows");
    }
}
