//! scriptcam's `scene.json`: one row per frame of the take, read the way scriptcam's own
//! `sceneFrame` reads it (`src/scene-frame.ts`).
use serde::Deserialize;
use std::path::Path;

#[derive(Debug, Deserialize)]
pub struct Size {
    pub width: f32,
    pub height: f32,
}

#[derive(Debug, Deserialize)]
pub struct Ripple {
    pub t: f32,
    pub end: f32,
    pub x: f32,
    pub y: f32,
}

#[derive(Debug, Deserialize)]
pub struct Chip {
    pub t: f32,
    pub end: f32,
    pub text: String,
}

#[derive(Debug, Deserialize)]
pub struct Step {
    pub n: u32,
    pub label: String,
    pub t: f32,
}

#[derive(Debug, Deserialize)]
pub struct CursorScale {
    pub base: f32,
    pub max: f32,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Scene {
    pub fps: f32,
    pub duration_ms: f32,
    /// The window the page sits in, in scriptcam's own video: sets the cursor's size.
    pub window: Size,
    pub viewport: Size,
    pub sources: Vec<String>,
    /// `[source, cropX, cropY, cropW, cropH, cursorX, cursorY, press]`, page CSS px.
    pub rows: Vec<(usize, f32, f32, f32, f32, Option<f32>, Option<f32>, Option<f32>)>,
    pub ripples: Vec<Ripple>,
    pub chips: Vec<Chip>,
    pub steps: Vec<Step>,
    pub cursor_path: String,
    pub cursor_scale: CursorScale,
}

pub struct Crop {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

pub struct Cursor {
    pub x: f32,
    pub y: f32,
    /// Size of the arrow in page px per arrow unit.
    pub scale: f32,
}

/// Frame `k` of the take: the page image, the camera's crop of it, and what is drawn over it.
pub struct SceneFrame<'a> {
    pub source: usize,
    pub crop: Crop,
    pub cursor: Option<Cursor>,
    /// `(x, y, progress 0–1)` in page px.
    pub ripples: Vec<(f32, f32, f32)>,
    pub chip: Option<(&'a str, f32)>,
    pub step: Option<&'a Step>,
}

impl Scene {
    pub fn load(take: &Path) -> Result<Scene, String> {
        let file = take.join("scene.json");
        let json = std::fs::read_to_string(&file).map_err(|e| format!("{}: {e}", file.display()))?;
        serde_json::from_str(&json).map_err(|e| format!("{}: {e}", file.display()))
    }

    pub fn duration_s(&self) -> f32 {
        self.duration_ms / 1000.
    }

    pub fn frame(&self, k: usize) -> SceneFrame<'_> {
        let (source, x, y, width, height, cx, cy, press) = self.rows[k.min(self.rows.len() - 1)];
        let t = k as f32 * 1000. / self.fps;
        let cursor = match (cx, cy, press) {
            (Some(x), Some(y), Some(press)) => {
                // scriptcam grows the cursor with the zoom, up to a limit, then draws it in
                // window px; here it is drawn inside the crop, so convert to page px.
                let zoom = self.window.width / width;
                let scale = zoom.sqrt().min(self.cursor_scale.max) * self.cursor_scale.base * press;
                Some(Cursor { x, y, scale: scale / zoom })
            }
            _ => None,
        };
        let ripples = self
            .ripples
            .iter()
            .filter(|r| t >= r.t && t < r.end)
            .map(|r| (r.x, r.y, (t - r.t) / (r.end - r.t).max(1.)))
            .collect();
        let chip = self
            .chips
            .iter()
            .rev()
            .find(|c| t >= c.t && t < c.end)
            .map(|c| (c.text.as_str(), ((t - c.t) / 120.).min((c.end - t) / 250.).clamp(0., 1.)));
        SceneFrame {
            source,
            crop: Crop { x, y, width, height },
            cursor,
            ripples,
            chip,
            step: self.steps.iter().rev().find(|s| s.t <= t),
        }
    }
}
