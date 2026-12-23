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

#[derive(Clone, Copy, PartialEq, Eq)]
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
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum FeedFilter {
    All,
    Followers,
    Friends,
}

#[derive(Clone, Copy, PartialEq, Eq)]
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

#[derive(Clone, Copy, PartialEq, Eq)]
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

pub(crate) struct DemoMessage {
    pub(crate) user: &'static str,
    pub(crate) body: &'static str,
    pub(crate) kind: FeedKind,
    pub(crate) audience: Audience,
    pub(crate) time: &'static str,
}

pub(crate) const DEMO_FEED: [DemoMessage; 6] = [
    DemoMessage {
        user: "luna_crea",
        body: "Primer directo de la semana, saludos.",
        kind: FeedKind::Chat,
        audience: Audience::Friend,
        time: "12:04",
    },
    DemoMessage {
        user: "mateo_rt",
        body: "Te envió un regalo: Rosa x5",
        kind: FeedKind::Gift,
        audience: Audience::Follower,
        time: "12:05",
    },
    DemoMessage {
        user: "visitante_07",
        body: "¿De qué trata el stream de hoy?",
        kind: FeedKind::Chat,
        audience: Audience::Stranger,
        time: "12:05",
    },
    DemoMessage {
        user: "sofia_live",
        body: "Empezó a seguir la cuenta",
        kind: FeedKind::Follow,
        audience: Audience::Follower,
        time: "12:06",
    },
    DemoMessage {
        user: "diego_play",
        body: "Compartió el directo con 3 amigos",
        kind: FeedKind::Share,
        audience: Audience::Friend,
        time: "12:06",
    },
    DemoMessage {
        user: "sistema",
        body: "Sala de ejemplo preparada para vista previa local.",
        kind: FeedKind::System,
        audience: Audience::Stranger,
        time: "12:07",
    },
];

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

pub(crate) fn feed_item_visible(item: &DemoMessage, chat: &ChatState) -> bool {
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

pub(crate) struct PreviewPlatform {
    pub(crate) name: &'static str,
    pub(crate) connected: bool,
    pub(crate) viewers: u32,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct HudViewerSummary {
    pub(crate) total: Option<u32>,
    pub(crate) platforms: Vec<(&'static str, u32)>,
}

pub(crate) fn summarize_hud_viewers(platforms: &[PreviewPlatform]) -> HudViewerSummary {
    let connected: Vec<(&'static str, u32)> = platforms
        .iter()
        .filter(|platform| platform.connected && platform.viewers > 0)
        .map(|platform| (platform.name, platform.viewers))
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
            preview_platforms: vec![
                PreviewPlatform {
                    name: "TikTok",
                    connected: false,
                    viewers: 1240,
                },
                PreviewPlatform {
                    name: "Twitch",
                    connected: false,
                    viewers: 680,
                },
                PreviewPlatform {
                    name: "Kick",
                    connected: false,
                    viewers: 215,
                },
                PreviewPlatform {
                    name: "YouTube",
                    connected: false,
                    viewers: 490,
                },
            ],
            last_action: "Vista previa local · sin ventana HUD conectada.".to_string(),
        }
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
            Self::Live => "En vivo (ensayo)",
            Self::Paused => "Pausada (ensayo)",
            Self::Ended => "Finalizada (ensayo)",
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
    pub(crate) phase: RoomPhase,
}

impl Default for RoomControls {
    fn default() -> Self {
        Self {
            handle: String::new(),
            title: String::new(),
            phase: RoomPhase::Draft,
        }
    }
}

pub(crate) struct AutomationRule {
    pub(crate) name: &'static str,
    pub(crate) trigger: &'static str,
    pub(crate) action: &'static str,
    pub(crate) enabled: bool,
}

pub(crate) struct RankEntry {
    pub(crate) name: &'static str,
    pub(crate) points: u32,
}

pub(crate) struct MediaItem {
    pub(crate) name: &'static str,
    pub(crate) kind: &'static str,
    pub(crate) meta: &'static str,
}

pub(crate) const DEMO_MEDIA: [MediaItem; 4] = [
    MediaItem {
        name: "alerta-seguidor.webm",
        kind: "WebM",
        meta: "4.2 s · con audio",
    },
    MediaItem {
        name: "brillo-regalo.webm",
        kind: "WebM",
        meta: "2.8 s · sin audio",
    },
    MediaItem {
        name: "fondo-meta.png",
        kind: "Imagen",
        meta: "1920x1080",
    },
    MediaItem {
        name: "voz-bienvenida.mp3",
        kind: "Audio",
        meta: "6.0 s",
    },
];

pub(crate) fn default_rules() -> Vec<AutomationRule> {
    vec![
        AutomationRule {
            name: "Nuevo seguidor",
            trigger: "follow",
            action: "Lanzar alerta y sumar 10 puntos",
            enabled: true,
        },
        AutomationRule {
            name: "Regalo recibido",
            trigger: "gift",
            action: "Reproducir alerta y registrar regalo",
            enabled: true,
        },
        AutomationRule {
            name: "Suscripción",
            trigger: "subscribe",
            action: "Alerta especial y +50 puntos",
            enabled: true,
        },
        AutomationRule {
            name: "Meta de espectadores",
            trigger: "viewers",
            action: "Actualizar meta y resumen del HUD",
            enabled: true,
        },
        AutomationRule {
            name: "Palabra clave en chat",
            trigger: "chat",
            action: "Disparar acción del soundboard",
            enabled: false,
        },
        AutomationRule {
            name: "Compartido",
            trigger: "share",
            action: "Mostrar aviso breve en pantalla",
            enabled: false,
        },
    ]
}

pub(crate) fn default_ranking() -> Vec<RankEntry> {
    vec![
        RankEntry {
            name: "luna_crea",
            points: 320,
        },
        RankEntry {
            name: "mateo_rt",
            points: 240,
        },
        RankEntry {
            name: "diego_play",
            points: 180,
        },
        RankEntry {
            name: "sofia_live",
            points: 90,
        },
    ]
}
