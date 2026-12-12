//! A product video around a scriptcam take: a title card, the take in a floating window
//! with captions from its steps, and an end card.
//!
//! The take is a scriptcam out folder (`scene.json` and `frames/`). Every frame here draws
//! the page image the scene names for that frame, cropped to the scene's camera, with the
//! cursor, click ripples and shortcut chips on top.
use fframes::{
    AudioMap, Color, Duration, FFramesContext, FontQuery, Frame, Svgr, Transform, Video,
    animation::Easing, include_media_dir, media::ImageData,
};
use std::path::Path;

pub mod scene;
use scene::Scene;

include_media_dir!(pub struct ProductMedia, "media");

pub const WIDTH: usize = 1920;
pub const HEIGHT: usize = 1080;
const FPS: usize = 30;

const FONT: &str = "DM Sans";
const WEIGHT: u16 = 500;
/// Warm, to sit on the halftone pictures.
const ACCENT: &str = "#ffd59e";
/// The take starts while the title card fades.
const TAKE_START: f32 = 1.7;
const OUTRO: f32 = 2.4;
/// Where the take's window sits.
const WIN: (f32, f32, f32, f32) = (240., 80., 1440., 900.);
/// GSAP's back.out(1.2), roughly: overshoots a little, then settles.
const BACK_OUT: Easing = Easing::CubicBezier(0.34, 1.4, 0.64, 1.);

pub struct ProductVideo {
    pub title: String,
    pub tagline: String,
    scene: Scene,
    /// The take's JPEGs, read once; each frame decodes the one it shows.
    jpegs: Vec<Vec<u8>>,
    /// The picture behind everything, decoded once.
    backdrop: ImageData<'static>,
}

impl ProductVideo {
    pub fn load(take: &Path, background: &Path, title: &str, tagline: &str) -> Result<Self, String> {
        let scene = Scene::load(take)?;
        let bytes = std::fs::read(background).map_err(|e| format!("{}: {e}", background.display()))?;
        // Kept for the life of the program, like the video itself.
        let backdrop = ImageData::new_from_bytes("backdrop", Box::leak(bytes.into_boxed_slice()))
            .map_err(|e| format!("{}: {e:?}", background.display()))?;
        let jpegs = scene
            .sources
            .iter()
            .map(|s| std::fs::read(take.join(s)).map_err(|e| format!("{s}: {e}")))
            .collect::<Result<_, _>>()?;
        Ok(Self { title: title.into(), tagline: tagline.into(), scene, jpegs, backdrop })
    }

    fn outro_start(&self) -> f32 {
        TAKE_START + self.scene.duration_s() - 0.2
    }

    fn take<'a>(&'a self, frame: &mut Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        // The take keeps its own frame rate: show the frame nearest this moment.
        let k = ((frame.seconds() - TAKE_START) * self.scene.fps).round().max(0.) as usize;
        let f = self.scene.frame(k);
        let Ok(page) = ImageData::new_from_bytes(&self.scene.sources[f.source], &self.jpegs[f.source]) else {
            return Svgr::empty();
        };
        let (vw, vh) = (self.scene.viewport.width, self.scene.viewport.height);
        let (wx, wy, ww, wh) = WIN;
        let c = &f.crop;

        let ripples: Vec<Svgr> = f
            .ripples
            .iter()
            .map(|&(x, y, p)| {
                let r = 10. + 24. * (1. - (1. - p).powi(3));
                let fade = 1. - p;
                fframes::svgr!(
                    <circle cx={x} cy={y} r={r} fill="#fff" fill-opacity={0.45 * fade} stroke="#1e1e3c" stroke-opacity={0.35 * fade} stroke-width="1.5" />
                )
            })
            .collect();
        let cursor = match &f.cursor {
            Some(cur) => fframes::svgr!(
                <path d={self.scene.cursor_path.as_str()} transform={format!("translate({} {}) scale({})", cur.x, cur.y, cur.scale)}
                      fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round" />
            ),
            None => Svgr::empty(),
        };

        // The chip sits like scriptcam's own: 5% of the window's height, near its bottom.
        let chip = match f.chip {
            Some((text, alpha)) if alpha > 0. => {
                let h = (wh * 0.05).round();
                let size = (h * 0.46).round() as usize;
                let font = FontQuery { family: FONT, size, weight: 700, ..Default::default() };
                let w = frame.text_width(ctx, font, text).map_or(size as f32 * 4., |w| w as f32) + h * 0.9;
                let (x, y) = (wx + (ww - w) / 2., wy + wh - h * 1.6);
                fframes::svgr!(
                    <g opacity={alpha}>
                        <rect x={x} y={y} width={w} height={h} rx={h / 2.} fill="#181820" fill-opacity="0.88" />
                        <text x={x + w / 2.} y={y + h * 0.68} font-family={FONT} font-size={size} font-weight="700" fill="#fff" text-anchor="middle">{text}</text>
                    </g>
                )
            }
            _ => Svgr::empty(),
        };

        // The window rises into place, then fades as the end card comes in.
        let t = frame.seconds();
        let rise = frame.animate(&fframes::timeline!(at TAKE_START => TAKE_START + 0.9, animate 120.0_f32 => 0.0, BACK_OUT));
        let grow = frame.animate(&fframes::timeline!(at TAKE_START => TAKE_START + 0.9, animate 0.92_f32 => 1.0, BACK_OUT));
        let o = self.outro_start();
        let alpha = ((t - TAKE_START) / 0.4).min((o + 0.35 - t) / 0.35).clamp(0., 1.);
        let (cx, cy) = (wx + ww / 2., wy + wh / 2.);
        let place = format!("translate({cx} {}) scale({grow}) translate({} {})", cy + rise, -cx, -cy);

        let caption = match f.step {
            Some(s) => fframes::svgr!(
                <text x={wx} y={wy + wh + 58.} font-family={FONT} font-size="30" font-weight={WEIGHT} fill="#fff" filter="url(#text-shadow)">
                    <tspan fill={ACCENT}>{format!("{}  ", s.n)}</tspan>{s.label.as_str()}
                </text>
            ),
            None => Svgr::empty(),
        };

        fframes::svgr!(
            <g opacity={alpha}>
                <g transform={place}>
                    <rect x={wx} y={wy + 30.} width={ww} height={wh} rx="22" fill="#000" fill-opacity="0.45" filter="url(#shadow)" />
                    <g clip-path="url(#window)">
                        <rect x={wx} y={wy} width={ww} height={wh} fill="#fff" />
                        <svg x={wx} y={wy} width={ww} height={wh} viewBox={format!("{} {} {} {}", c.x, c.y, c.width, c.height)} preserveAspectRatio="none">
                            <image href={page.href()} x="0" y="0" width={vw} height={vh} preserveAspectRatio="none" />
                            {ripples}
                            {cursor}
                        </svg>
                    </g>
                    {chip}
                </g>
                {caption}
            </g>
        )
    }

    fn card<'a>(&'a self, frame: &Frame, start: f32, end: f32, kicker: &'a str, title: &'a str) -> Svgr<'a> {
        let t = frame.seconds();
        if t < start - 0.01 || t >= end {
            return Svgr::empty();
        }
        let rise = frame.animate(&fframes::timeline!(at start => start + 0.7, animate 16.0_f32 => 0.0, Easing::EaseOut));
        let fade_in = if start == 0. { 1. } else { ((t - start) / 0.5).clamp(0., 1.) };
        let fade_out = ((end - t) / 0.3).clamp(0., 1.);
        fframes::svgr!(
            <g opacity={fade_in * fade_out} transform={Transform::translate(0, rise)} filter="url(#text-shadow)">
                <text x={WIDTH as f32 / 2.} y="500" font-family={FONT} font-size="34" font-weight="700" fill={ACCENT} text-anchor="middle">{kicker}</text>
                <text x={WIDTH as f32 / 2.} y="610" font-family={FONT} font-size="96" font-weight="700" fill="#fff" text-anchor="middle">{title}</text>
            </g>
        )
    }
}

impl std::fmt::Debug for ProductVideo {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ProductVideo").field("frames", &self.scene.rows.len()).finish()
    }
}

impl Video for ProductVideo {
    const FPS: usize = FPS;
    const WIDTH: usize = WIDTH;
    const HEIGHT: usize = HEIGHT;
    const BACKGROUND_COLOR: Color = Color::BLACK;

    fn duration(&self) -> Duration<'_> {
        Duration::Seconds(self.outro_start() + OUTRO)
    }

    fn audio(&self) -> AudioMap<'_> {
        AudioMap::none()
    }

    fn render_frame<'a>(&'a self, mut frame: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let t = frame.seconds();
        let take = if t >= TAKE_START { self.take(&mut frame, ctx) } else { Svgr::empty() };
        let o = self.outro_start();
        // The picture drifts slowly closer; a dark wash keeps the type readable, deeper
        // behind the title cards and lighter while the take plays.
        let zoom = 1. + 0.08 * t / (o + OUTRO);
        let wash = 0.62 - 0.34 * ((t - (TAKE_START - 0.15)) / 0.6).min((o + 0.45 - t) / 0.6).clamp(0., 1.);
        let (cx, cy) = (WIDTH as f32 / 2., HEIGHT as f32 / 2.);
        fframes::svgr!(
            <svg xmlns="http://www.w3.org/2000/svg" viewBox={format!("0 0 {WIDTH} {HEIGHT}")} width={WIDTH} height={HEIGHT}>
                <defs>
                    <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0.7" stop-color="#0a0c1e" stop-opacity="0" />
                        <stop offset="1" stop-color="#0a0c1e" stop-opacity="0.75" />
                    </linearGradient>
                    <filter id="text-shadow" x="-20%" y="-50%" width="140%" height="200%"><feDropShadow dx="0" dy="3" stdDeviation="12" flood-color="#000" flood-opacity="0.6" /></filter>
                    <clipPath id="window"><rect x={WIN.0} y={WIN.1} width={WIN.2} height={WIN.3} rx="22" /></clipPath>
                    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="40" /></filter>
                </defs>
                <image href={self.backdrop.href()} x="0" y="0" width={WIDTH} height={HEIGHT} preserveAspectRatio="xMidYMid slice"
                       transform={format!("translate({cx} {cy}) scale({zoom}) translate({} {})", -cx, -cy)} />
                <rect width={WIDTH} height={HEIGHT} fill="#0a0c1e" opacity={wash} />
                <rect width={WIDTH} height={HEIGHT} fill="url(#shade)" />
                {self.card(&frame, 0., TAKE_START + 0.25, self.title.as_str(), self.tagline.as_str())}
                {take}
                {self.card(&frame, o + 0.1, o + OUTRO + 1., "acme.example", "Try it free")}
            </svg>
        )
    }
}
