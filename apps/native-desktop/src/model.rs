// Shared data model and constants for the native desktop shell.

pub(crate) const SERVICE_DEFAULT_PORT: u16 = 8090;
pub(crate) const LOOPBACK_HOST: &str = "127.0.0.1";
pub(crate) const LANDSCAPE_PORT: u16 = 19350;
pub(crate) const PORTRAIT_PORT: u16 = 19351;
pub(crate) const RELAY_KEY_LANDSCAPE: &str = "landscape";
pub(crate) const RELAY_KEY_PORTRAIT: &str = "portrait";
pub(crate) const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

pub(crate) const HUD_STAGE_WIDTH: f32 = 1920.0;
pub(crate) const HUD_STAGE_HEIGHT: f32 = 1080.0;
pub(crate) const HUD_STAGE_MARGIN: f32 = 24.0;

pub(crate) const IMAGE_FILE_MACHINE_AMD64: u16 = 0x8664;
pub(crate) const IMAGE_NT_OPTIONAL_HDR64_MAGIC: u16 = 0x20b;
pub(crate) const FFMPEG_MINIMUM_SIZE_BYTES: u64 = 64 + 4 + 20 + 0xf0;
pub(crate) const SDK_MIN_BYTES: u64 = 10_000;
pub(crate) const SDK_MAX_BYTES: u64 = 5 * 1024 * 1024;
pub(crate) const SDK_MARKER: &[u8] = b"byted_acrawler";

pub(crate) const OVERLAY_LINKS: [(&str, &str); 8] = [
    ("Chat", "/overlays/chat.html?username=yourname"),
    ("Alertas", "/overlays/alerts.html"),
    ("Meta", "/overlays/goal.html"),
    ("Temporizador", "/overlays/timer.html"),
    ("Ranking", "/overlays/leaderboard.html"),
    ("Ruleta", "/overlays/wheel.html"),
    ("Acciones", "/overlays/actions.html?app=1"),
    ("HUD flotante", "/overlays/hud.html"),
];

pub(crate) const SENSITIVE_KEYS: [&str; 18] = [
    "token",
    "key",
    "secret",
    "password",
    "passwd",
    "cookie",
    "cookies",
    "session",
    "sessionid",
    "session_id",
    "sig",
    "signature",
    "auth",
    "authorization",
    "x-bogus",
    "x-gnarly",
    "mstoken",
    "ms_token",
];

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Tone {
    Neutral,
    Accent,
    Good,
    Warn,
    Bad,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Workspace {
    Live,
    Broadcast,
    Scene,
    System,
}

impl Workspace {
    pub(crate) const ALL: [Workspace; 4] = [Self::Live, Self::Broadcast, Self::Scene, Self::System];

    pub(crate) fn index(self) -> u8 {
        match self {
            Self::Live => 1,
            Self::Broadcast => 2,
            Self::Scene => 3,
            Self::System => 4,
        }
    }

    pub(crate) fn code(self) -> &'static str {
        match self {
            Self::Live => "live",
            Self::Broadcast => "broadcast",
            Self::Scene => "scene",
            Self::System => "system",
        }
    }

    pub(crate) fn title(self) -> &'static str {
        match self {
            Self::Live => "En Vivo / Control",
            Self::Broadcast => "Emisión · Go Live",
            Self::Scene => "Escena y Eventos",
            Self::System => "Sistema",
        }
    }

    pub(crate) fn short_title(self) -> &'static str {
        match self {
            Self::Live => "En Vivo",
            Self::Broadcast => "Emisión",
            Self::Scene => "Escena",
            Self::System => "Sistema",
        }
    }

    pub(crate) fn subtitle(self) -> &'static str {
        match self {
            Self::Live => "Multichat y HUD flotante en un mismo espacio de trabajo.",
            Self::Broadcast => "Relés RTMP, salud de ffmpeg, SDK local y sala de emisión.",
            Self::Scene => "Reglas, acciones, alertas, media y URLs canónicas para OBS.",
            Self::System => "Apariencia, sesión, diagnóstico saneado y atajos.",
        }
    }

    pub(crate) fn tooltip(self) -> &'static str {
        match self {
            Self::Live => "En Vivo / Control (Ctrl+1)",
            Self::Broadcast => "Emisión · Go Live (Ctrl+2)",
            Self::Scene => "Escena y Eventos (Ctrl+3)",
            Self::System => "Sistema (Ctrl+4)",
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum ProbeState {
    Unknown,
    Ready,
    Warning,
    Missing,
    Invalid,
}

impl Default for ProbeState {
    fn default() -> Self {
        Self::Unknown
    }
}

impl ProbeState {
    pub(crate) fn badge(self) -> &'static str {
        match self {
            Self::Unknown => "Sondeando",
            Self::Ready => "Listo",
            Self::Warning => "Aviso",
            Self::Missing => "Ausente",
            Self::Invalid => "Inválido",
        }
    }

    pub(crate) fn tone(self) -> Tone {
        match self {
            Self::Unknown => Tone::Warn,
            Self::Ready => Tone::Good,
            Self::Warning => Tone::Warn,
            Self::Missing => Tone::Warn,
            Self::Invalid => Tone::Bad,
        }
    }

    pub(crate) fn code(self) -> &'static str {
        match self {
            Self::Unknown => "unknown",
            Self::Ready => "ready",
            Self::Warning => "warning",
            Self::Missing => "missing",
            Self::Invalid => "invalid",
        }
    }
}

#[derive(Clone, Default)]
pub(crate) struct ProbeStatus {
    pub(crate) state: ProbeState,
    pub(crate) source: String,
    pub(crate) detail: String,
}

#[derive(Clone, Default)]
pub(crate) struct BackendStatus {
    pub(crate) checked: bool,
    pub(crate) healthy: bool,
    pub(crate) address: String,
    pub(crate) relay_landscape: bool,
    pub(crate) relay_portrait: bool,
    pub(crate) ffmpeg: ProbeStatus,
    pub(crate) sdk: ProbeStatus,
    pub(crate) session: ProbeStatus,
    pub(crate) ticks: u32,
    pub(crate) ffmpeg_manual_path: Option<String>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum FeedFilter {
    All,
    Followers,
    Friends,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Audience {
    Stranger,
    Follower,
    Friend,
}

impl Audience {
    pub(crate) fn label(self) -> &'static str {
        match self {
            Self::Stranger => "Nuevo",
            Self::Follower => "Seguidor",
            Self::Friend => "Amigo",
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum FeedKind {
    Chat,
    Gift,
    Follow,
    Share,
    System,
}

impl FeedKind {
    pub(crate) fn label(self) -> &'static str {
        match self {
            Self::Chat => "CHAT",
            Self::Gift => "REGALO",
            Self::Follow => "SIGUE",
            Self::Share => "COMPARTE",
            Self::System => "SISTEMA",
        }
    }

    pub(crate) fn tone(self) -> Tone {
        match self {
            Self::Chat => Tone::Accent,
            Self::Gift => Tone::Warn,
            Self::Follow => Tone::Good,
            Self::Share => Tone::Neutral,
            Self::System => Tone::Neutral,
        }
    }
}

#[derive(Clone, Debug)]
pub(crate) struct FeedMessage {
    pub(crate) id: String,
    pub(crate) platform: String,
    pub(crate) user: String,
    pub(crate) body: String,
    pub(crate) kind: FeedKind,
    pub(crate) audience: Audience,
    pub(crate) time: String,
}

pub(crate) struct ChatState {
    pub(crate) filter: FeedFilter,
    pub(crate) hide_strangers: bool,
    pub(crate) hide_gifts: bool,
    pub(crate) hide_follows: bool,
    pub(crate) paused: bool,
}

impl Default for ChatState {
    fn default() -> Self {
        Self {
            filter: FeedFilter::All,
            hide_strangers: false,
            hide_gifts: false,
            hide_follows: false,
            paused: false,
        }
    }
}

pub(crate) fn feed_item_visible(item: &FeedMessage, chat: &ChatState) -> bool {
    let passes_tab = match chat.filter {
        FeedFilter::All => true,
        FeedFilter::Followers => matches!(item.audience, Audience::Follower | Audience::Friend),
        FeedFilter::Friends => matches!(item.audience, Audience::Friend),
    };
    if !passes_tab {
        return false;
    }
    if chat.hide_strangers && matches!(item.audience, Audience::Stranger) {
        return false;
    }
    if chat.hide_gifts && matches!(item.kind, FeedKind::Gift) {
        return false;
    }
    if chat.hide_follows && matches!(item.kind, FeedKind::Follow) {
        return false;
    }
    true
}

#[derive(Clone)]
pub(crate) struct PreviewPlatform {
    pub(crate) name: String,
    pub(crate) connected: bool,
    pub(crate) viewers: u32,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct HudViewerSummary {
    pub(crate) total: Option<u32>,
    pub(crate) platforms: Vec<(String, u32)>,
}

pub(crate) fn summarize_hud_viewers(platforms: &[PreviewPlatform]) -> HudViewerSummary {
    let connected: Vec<(String, u32)> = platforms
        .iter()
        .filter(|platform| platform.connected && platform.viewers > 0)
        .map(|platform| (platform.name.clone(), platform.viewers))
        .collect();
    if connected.is_empty() {
        HudViewerSummary {
            total: None,
            platforms: connected,
        }
    } else {
        let total = connected.iter().map(|(_, viewers)| *viewers).sum();
        HudViewerSummary {
            total: Some(total),
            platforms: connected,
        }
    }
}

#[derive(Clone, Copy)]
pub(crate) enum CornerPreset {
    TopLeft,
    TopRight,
    BottomLeft,
    BottomRight,
    Center,
}

pub(crate) struct HudState {
    pub(crate) enabled: bool,
    pub(crate) auto_show_on_minimize: bool,
    pub(crate) always_on_top: bool,
    pub(crate) click_through: bool,
    pub(crate) opacity: f32,
    pub(crate) x: f32,
    pub(crate) y: f32,
    pub(crate) width: f32,
    pub(crate) height: f32,
    pub(crate) show_viewers: bool,
    pub(crate) show_chat: bool,
    pub(crate) show_gifts: bool,
    pub(crate) show_follows: bool,
    pub(crate) show_subscriptions: bool,
    pub(crate) show_shares: bool,
    pub(crate) show_special: bool,
    pub(crate) preview_platforms: Vec<PreviewPlatform>,
    pub(crate) last_action: String,
}

impl Default for HudState {
    fn default() -> Self {
        Self {
            enabled: true,
            auto_show_on_minimize: true,
            always_on_top: true,
            click_through: false,
            opacity: 0.72,
            x: HUD_STAGE_MARGIN,
            y: HUD_STAGE_MARGIN,
            width: 420.0,
            height: 600.0,
            show_viewers: true,
            show_chat: true,
            show_gifts: true,
            show_follows: true,
            show_subscriptions: true,
            show_shares: true,
            show_special: true,
            preview_platforms: ["tiktok", "twitch", "kick", "youtube"]
                .iter()
                .map(|name| PreviewPlatform {
                    name: platform_display_name(name).to_string(),
                    connected: false,
                    viewers: 0,
                })
                .collect(),
            last_action: "HUD configurado por el servidor local; sin fuentes conectadas."
                .to_string(),
        }
    }
}

pub(crate) fn platform_display_name(platform: &str) -> &'static str {
    match platform {
        "tiktok" => "TikTok",
        "twitch" => "Twitch",
        "kick" => "Kick",
        "youtube" => "YouTube",
        _ => "Plataforma",
    }
}

pub(crate) fn apply_hud_preset(hud: &mut HudState, preset: CornerPreset) {
    let right = (HUD_STAGE_WIDTH - hud.width - HUD_STAGE_MARGIN).max(0.0);
    let bottom = (HUD_STAGE_HEIGHT - hud.height - HUD_STAGE_MARGIN).max(0.0);
    match preset {
        CornerPreset::TopLeft => {
            hud.x = HUD_STAGE_MARGIN;
            hud.y = HUD_STAGE_MARGIN;
        }
        CornerPreset::TopRight => {
            hud.x = right;
            hud.y = HUD_STAGE_MARGIN;
        }
        CornerPreset::BottomLeft => {
            hud.x = HUD_STAGE_MARGIN;
            hud.y = bottom;
        }
        CornerPreset::BottomRight => {
            hud.x = right;
            hud.y = bottom;
        }
        CornerPreset::Center => {
            hud.x = ((HUD_STAGE_WIDTH - hud.width) * 0.5).max(0.0);
            hud.y = ((HUD_STAGE_HEIGHT - hud.height) * 0.5).max(0.0);
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum RoomPhase {
    Draft,
    Ready,
    Live,
    Paused,
    Ended,
}

impl RoomPhase {
    pub(crate) fn label(self) -> &'static str {
        match self {
            Self::Draft => "Borrador",
            Self::Ready => "Preparada",
            Self::Live => "En vivo",
            Self::Paused => "Pausada",
            Self::Ended => "Finalizada",
        }
    }

    pub(crate) fn tone(self) -> Tone {
        match self {
            Self::Draft => Tone::Neutral,
            Self::Ready => Tone::Accent,
            Self::Live => Tone::Good,
            Self::Paused => Tone::Warn,
            Self::Ended => Tone::Neutral,
        }
    }
}

pub(crate) struct RoomControls {
    pub(crate) handle: String,
    pub(crate) title: String,
    pub(crate) dual_layout: bool,
}

impl Default for RoomControls {
    fn default() -> Self {
        Self {
            handle: String::new(),
            title: String::new(),
            dual_layout: true,
        }
    }
}

#[derive(Clone)]
pub(crate) struct AutomationRule {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) trigger: String,
    pub(crate) action: String,
    pub(crate) enabled: bool,
}

#[derive(Clone)]
pub(crate) struct RankEntry {
    pub(crate) name: String,
    pub(crate) points: u32,
}

#[derive(Clone, Default)]
pub(crate) struct MediaItem {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) kind: String,
    pub(crate) raw_kind: String,
    pub(crate) meta: String,
    pub(crate) url: String,
    pub(crate) content_type: String,
    pub(crate) size: u64,
}

#[derive(Clone, Default)]
pub(crate) struct MediaSearchResult {
    pub(crate) title: String,
    pub(crate) url: String,
    pub(crate) thumb: String,
    pub(crate) page_url: String,
}

#[derive(Clone, Default)]
pub(crate) struct SoundboardPad {
    pub(crate) id: String,
    pub(crate) label: String,
    pub(crate) shortcut: String,
}

#[derive(Clone, Default)]
pub(crate) struct OverlaySource {
    pub(crate) name: String,
    pub(crate) html: String,
    pub(crate) css: String,
    pub(crate) js: String,
    pub(crate) customized: bool,
    pub(crate) loaded: bool,
}

#[derive(Clone, Default)]
pub(crate) struct ObsSnapshot {
    pub(crate) state: String,
    pub(crate) current_scene: String,
    pub(crate) scenes: Vec<String>,
    pub(crate) error: String,
}

#[derive(Clone, Default)]
pub(crate) struct TtsSnapshot {
    pub(crate) pending: u32,
    pub(crate) speaking: String,
    pub(crate) muted: bool,
}

#[derive(Clone, Default)]
pub(crate) struct MediaPreview {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) kind: String,
    pub(crate) bytes: Vec<u8>,
    pub(crate) error: String,
}

#[derive(Clone)]
pub(crate) struct RuleDraft {
    pub(crate) original_id: String,
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) trigger_types: String,
    pub(crate) keyword: String,
    pub(crate) steps: String,
    pub(crate) enabled: bool,
}

impl Default for RuleDraft {
    fn default() -> Self {
        Self {
            original_id: String::new(),
            id: String::new(),
            name: String::new(),
            trigger_types: "chat".to_string(),
            keyword: String::new(),
            steps: String::new(),
            enabled: true,
        }
    }
}

#[derive(Clone)]
pub(crate) struct SimDraft {
    pub(crate) platform: String,
    pub(crate) event_type: String,
    pub(crate) username: String,
    pub(crate) message: String,
    pub(crate) gift_name: String,
    pub(crate) gift_count: u32,
}

impl Default for SimDraft {
    fn default() -> Self {
        Self {
            platform: "tiktok".to_string(),
            event_type: "chat".to_string(),
            username: String::new(),
            message: String::new(),
            gift_name: String::new(),
            gift_count: 0,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum MediaKindFilter {
    All,
    Image,
    Video,
    Audio,
}

impl MediaKindFilter {
    pub(crate) const ALL: [MediaKindFilter; 4] = [
        MediaKindFilter::All,
        MediaKindFilter::Image,
        MediaKindFilter::Video,
        MediaKindFilter::Audio,
    ];

    pub(crate) fn label(self) -> &'static str {
        match self {
            Self::All => "Todo",
            Self::Image => "Imagen",
            Self::Video => "Video",
            Self::Audio => "Audio",
        }
    }

    pub(crate) fn raw(self) -> &'static str {
        match self {
            Self::All => "",
            Self::Image => "image",
            Self::Video => "video",
            Self::Audio => "audio",
        }
    }

    pub(crate) fn matches(self, raw_kind: &str) -> bool {
        self == Self::All || self.raw() == raw_kind
    }
}

#[derive(Clone)]
pub(crate) struct MediaDraft {
    pub(crate) upload_path: String,
    pub(crate) upload_name: String,
    pub(crate) filter: MediaKindFilter,
    pub(crate) query: String,
    pub(crate) search_type: MediaKindFilter,
    pub(crate) search_query: String,
    pub(crate) import_url: String,
    pub(crate) import_name: String,
    pub(crate) import_kind: MediaKindFilter,
}

impl Default for MediaDraft {
    fn default() -> Self {
        Self {
            upload_path: String::new(),
            upload_name: String::new(),
            filter: MediaKindFilter::All,
            query: String::new(),
            search_type: MediaKindFilter::Image,
            search_query: String::new(),
            import_url: String::new(),
            import_name: String::new(),
            import_kind: MediaKindFilter::Audio,
        }
    }
}

pub(crate) struct SceneUiState {
    pub(crate) rule_draft: RuleDraft,
    pub(crate) rule_error: String,
    pub(crate) sim_draft: SimDraft,
    pub(crate) sim_error: String,
    pub(crate) media_draft: MediaDraft,
    pub(crate) media_error: String,
    pub(crate) rename_id: String,
    pub(crate) rename_name: String,
    pub(crate) overlay_tab: String,
    pub(crate) overlay_draft: OverlaySource,
    pub(crate) overlay_dirty: bool,
    pub(crate) preview_texture: Option<(String, eframe::egui::TextureHandle)>,
    pub(crate) preview_texture_error: String,
}

impl Default for SceneUiState {
    fn default() -> Self {
        Self {
            rule_draft: RuleDraft::default(),
            rule_error: String::new(),
            sim_draft: SimDraft::default(),
            sim_error: String::new(),
            media_draft: MediaDraft::default(),
            media_error: String::new(),
            rename_id: String::new(),
            rename_name: String::new(),
            overlay_tab: "chat".to_string(),
            overlay_draft: OverlaySource {
                name: "chat".to_string(),
                ..OverlaySource::default()
            },
            overlay_dirty: false,
            preview_texture: None,
            preview_texture_error: String::new(),
        }
    }
}

#[derive(Clone, Default)]
pub(crate) struct ConnectDraft {
    pub(crate) tiktok: String,
    pub(crate) kick: String,
    pub(crate) youtube: String,
}

impl ConnectDraft {
    pub(crate) fn value_for(&self, platform: &str) -> String {
        match platform {
            "tiktok" => self.tiktok.trim().to_string(),
            "kick" => self.kick.trim().to_string(),
            "youtube" => self.youtube.trim().to_string(),
            _ => String::new(),
        }
    }
}
