#[cfg(all(
    not(test),
    feature = "dynamic-linking",
    any(target_os = "macos", target_os = "linux"),
    not(target_feature = "crt-static"),
))]
use fframes_dylib as _;
use fframes::cli::clap; // the derive below expands to `clap::...`
use fframes::{EncoderOptions, RenderOptions, StaticMediaProvider, cli};
use fframes_skia_renderer::{
    SkiaFFramesRenderer, SkiaPipelineConcurrencyPolicy, SkiaPipelineConfig, metal::SkiaMetalCtx,
};
use scriptcam_fframes::{HEIGHT, ProductMedia, ProductVideo, WIDTH};
use std::path::PathBuf;
use std::process::ExitCode;

/// Flags of this video next to the standard ones of `fframes::cli` (render, frame, strip,
/// ...). Run `cargo run --release -- --help`.
#[derive(Debug, clap::Args)]
struct VideoArgs {
    /// A scriptcam out folder: scene.json and frames/.
    #[arg(long, default_value = "../../out/tasks", global = true)]
    take: PathBuf,
    /// The picture behind the video.
    #[arg(long, default_value = "../backgrounds/ladakh.jpg", global = true)]
    background: PathBuf,
    #[arg(long, default_value = "Acme Tasks", global = true)]
    title: String,
    #[arg(long, default_value = "Your week, in one list", global = true)]
    tagline: String,
}

fn main() -> ExitCode {
    let args = cli::parse::<VideoArgs>();
    let media = ProductMedia::prepare().expect("media");
    let video = match ProductVideo::load(&args.app.take, &args.app.background, &args.app.title, &args.app.tagline) {
        Ok(video) => video,
        Err(e) => {
            eprintln!("Couldn't read the take: {e}\nFilm one first: `node src/cli.ts record examples/tasks.take.ts` in the scriptcam folder.");
            return ExitCode::FAILURE;
        }
    };
    let gpu = SkiaMetalCtx::new(WIDTH, HEIGHT).expect("GPU context");

    cli::new(
        &video,
        RenderOptions {
            media: Some(&media),
            // The chips' ⌘ and ↵ come from a system font.
            load_system_fonts: true,
            video_encoder_options: EncoderOptions {
                preferred_encoder: Some("libx264"),
                codec_params: Some(&[("crf", "20"), ("preset", "medium"), ("tune", "animation")]),
                ..Default::default()
            },
            ..Default::default()
        },
    )
    .args(args)
    .backend(
        SkiaFFramesRenderer::new_metal(
            &gpu,
            SkiaPipelineConfig {
                concurrency_policy: SkiaPipelineConcurrencyPolicy::MaxPerformance,
                ..Default::default()
            },
        )
        .expect("skia renderer"),
    )
    .preview(fframes_native_player::cli_preview)
    .run()
}
