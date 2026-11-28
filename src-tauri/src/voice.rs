//! Kiwi's voice loop, all on-device:
//! microphone -> Silero VAD -> Parakeet speech recognition -> brain ->
//! Kokoro speech, sentence by sentence -> speakers.
//!
//! Models are loaded once at startup, so a summon only opens the microphone.
//! The microphone is open only while Kiwi is shown. While Kiwi thinks or
//! talks his normal listening is off (there's no echo cancellation), but a
//! small watcher still listens for short bursts of speech and stops him when
//! one of them is his name ("Kiwi!"). The summon shortcut or Ctrl+click also
//! interrupts and goes back to listening.

use crate::brain::{Brain, BrainConfig};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::Serialize;
use sherpa_onnx::{
    GenerationConfig, OfflineRecognizer, OfflineRecognizerConfig, OfflineTransducerModelConfig,
    OfflineTts, OfflineTtsConfig, OfflineTtsKokoroModelConfig, OfflineTtsModelConfig,
    SileroVadModelConfig, VadModelConfig, VoiceActivityDetector,
};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicU8, Ordering::SeqCst};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// Speech engines. Supertonic is the default: ~6x faster than real time on
/// an i5-1334U (RTF 0.16) where Kokoro only just keeps up (RTF ~0.95).
pub const ENGINES: [&str; 2] = ["supertonic", "kokoro"];

const VAD_RATE: u32 = 16_000;
const VAD_WINDOW: usize = 512;
/// Ignore blips shorter than this (coughs, clicks).
const MIN_UTTERANCE_SECS: f32 = 0.35;
/// Go back to sleep after this long without hearing anything.
const IDLE_TIMEOUT: Duration = Duration::from_secs(45);
/// Audio kept before and after each detected utterance, so first and last
/// syllables aren't clipped off (that made "cornea" come out as "corn here").
const PRE_ROLL: usize = (VAD_RATE as usize) * 3 / 10;
const POST_ROLL: usize = (VAD_RATE as usize) / 5;
/// After a sentence that trails off ("I don't think it's"), wait this long
/// for the rest before answering.
/// Longest burst the "Kiwi!" watcher transcribes (longer ones are his own
/// voice coming back through the speakers, or a whole sentence).
const WAKE_MAX_SECS: f32 = 2.5;
const HOLD_WAIT: Duration = Duration::from_millis(2200);
/// Pause after a full sentence and after a mid-sentence chunk.
const SENTENCE_GAP: f32 = 0.32;
const PHRASE_GAP: f32 = 0.08;
/// After the online voice fails (limit, no connection), wait this long
/// before trying it again.
const ONLINE_VOICE_RETRY: Duration = Duration::from_secs(600);
const ONLINE_VOICE_LIMIT_WAIT: Duration = Duration::from_secs(3 * 3600);
/// The online voice is asked once per reply (the free tier counts requests),
/// unless the reply is slow to arrive: then what's ready is spoken.
const ONLINE_BATCH_WAIT: Duration = Duration::from_millis(1500);

const PARAKEET: &str = "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8";
const KOKORO: &str = "kokoro-en-v0_19";
const SUPERTONIC: &str = "sherpa-onnx-supertonic-tts-int8-2026-03-06";
/// Supertonic's natural pace is a little slow for conversation.
const SUPERTONIC_PACE: f32 = 1.15;
/// Supertonic quality/speed trade-off (flow-matching steps).
const SUPERTONIC_STEPS: i32 = 5;

#[derive(Clone, Debug)]
pub struct VoiceConfig {
    /// "supertonic" or "kokoro".
    pub engine: String,
    pub voice: i32,
    pub rate: f32,
    pub input_device: Option<String>,
    pub brain: BrainConfig,
    pub threads: i32,
    /// Groq Orpheus voice used while online, or "off".
    pub online_voice: String,
    /// Saying "Kiwi" while he talks stops him and listens again.
    pub wake_interrupt: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Phase {
    Off = 0,
    Listening = 1,
    Thinking = 2,
    Speaking = 3,
}

impl Phase {
    fn from_u8(v: u8) -> Self {
        match v {
            1 => Phase::Listening,
            2 => Phase::Thinking,
            3 => Phase::Speaking,
            _ => Phase::Off,
        }
    }
    fn name(self) -> &'static str {
        match self {
            Phase::Off => "idle",
            Phase::Listening => "listening",
            Phase::Thinking => "thinking",
            Phase::Speaking => "speaking",
        }
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct VoiceStatus {
    pub ready: bool,
    pub loading: bool,
    pub missing: Vec<String>,
    pub error: Option<String>,
    pub models_dir: String,
}

#[derive(Serialize, Clone)]
struct Line<'a> {
    role: &'a str,
    text: &'a str,
}

struct Shared {
    phase: AtomicU8,
    /// Bumped by stop/interrupt; work started under an older value aborts.
    gen: AtomicU64,
    /// Microphone samples are dropped while true...
    muted: AtomicBool,
    /// ...unless the "Kiwi!" watcher wants them (while he thinks or talks).
    watch: AtomicBool,
    /// Current output loudness (f32 bits), drives the beak.
    level: AtomicU32,
    status: Mutex<VoiceStatus>,
}

enum Cmd {
    Start,
    Stop,
    Interrupt,
    Configure(VoiceConfig),
    Say(String),
}

/// Handle kept in app state; cheap to call from any thread.
pub struct Voice {
    tx: Sender<Cmd>,
    shared: Arc<Shared>,
    dir: PathBuf,
}

impl Voice {
    pub fn spawn(app: AppHandle, models_dir: PathBuf, cfg: VoiceConfig) -> Self {
        let shared = Arc::new(Shared {
            phase: AtomicU8::new(Phase::Off as u8),
            gen: AtomicU64::new(0),
            muted: AtomicBool::new(true),
            watch: AtomicBool::new(false),
            level: AtomicU32::new(0),
            status: Mutex::new(VoiceStatus {
                ready: false,
                loading: true,
                missing: Vec::new(),
                error: None,
                models_dir: models_dir.display().to_string(),
            }),
        });
        let (tx, rx) = mpsc::channel();
        let dir = models_dir.clone();
        {
            let (app, shared) = (app.clone(), shared.clone());
            thread::Builder::new()
                .name("kiwi-voice".into())
                .spawn(move || Engine::new(app, shared, models_dir, cfg).run(rx))
                .expect("voice thread");
        }
        spawn_level_meter(app, shared.clone());
        Self { tx, shared, dir }
    }

    pub fn start(&self) {
        let _ = self.tx.send(Cmd::Start);
    }

    pub fn stop(&self) {
        self.shared.gen.fetch_add(1, SeqCst);
        self.shared.muted.store(true, SeqCst);
        let _ = self.tx.send(Cmd::Stop);
    }

    /// Stop talking/thinking and listen again.
    pub fn interrupt(&self) {
        self.shared.gen.fetch_add(1, SeqCst);
        let _ = self.tx.send(Cmd::Interrupt);
    }

    pub fn configure(&self, cfg: VoiceConfig) {
        let _ = self.tx.send(Cmd::Configure(cfg));
    }

    pub fn say(&self, text: String) {
        let _ = self.tx.send(Cmd::Say(text));
    }

    pub fn phase(&self) -> Phase {
        Phase::from_u8(self.shared.phase.load(SeqCst))
    }

    pub fn engine_installed(&self, engine: &str) -> bool {
        engine_installed(&self.dir, engine)
    }

    pub fn status(&self) -> VoiceStatus {
        self.shared.status.lock().unwrap().clone()
    }
}

/// Sends the speaking loudness to the parrot ~30 times a second.
fn spawn_level_meter(app: AppHandle, shared: Arc<Shared>) {
    thread::spawn(move || {
        let mut was_speaking = false;
        loop {
            let speaking = Phase::from_u8(shared.phase.load(SeqCst)) == Phase::Speaking;
            if speaking {
                let rms = f32::from_bits(shared.level.load(SeqCst));
                let _ = app.emit("kiwi://level", (rms * 5.0).min(1.0));
                thread::sleep(Duration::from_millis(33));
            } else {
                if was_speaking {
                    let _ = app.emit("kiwi://level", 0.0f32);
                }
                thread::sleep(Duration::from_millis(120));
            }
            was_speaking = speaking;
        }
    });
}

// ---------------------------------------------------------------- priority

/// Raise the calling thread's priority, so Windows runs speech work ahead of
/// the language model (which keeps every core busy while it writes).
#[cfg(windows)]
pub fn raise_thread_priority() {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentThread() -> isize;
        fn SetThreadPriority(thread: isize, priority: i32) -> i32;
    }
    const THREAD_PRIORITY_HIGHEST: i32 = 2;
    unsafe {
        SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST);
    }
}

#[cfg(not(windows))]
pub fn raise_thread_priority() {}

// ---------------------------------------------------------------- models

struct Models {
    vad: VoiceActivityDetector,
    /// Quick-cutting VAD for the "Kiwi!" watcher.
    wake_vad: VoiceActivityDetector,
    asr: OfflineRecognizer,
    tts: OfflineTts,
    /// Which engine `tts` is.
    engine: String,
}

fn tts_files(dir: &Path, engine: &str) -> Vec<PathBuf> {
    if engine == "kokoro" {
        let k = dir.join(KOKORO);
        vec![kokoro_model(&k), k.join("voices.bin"), k.join("tokens.txt"), dir.join("lexicon-en-us.txt")]
    } else {
        let d = dir.join(SUPERTONIC);
        [
            "duration_predictor.int8.onnx",
            "text_encoder.int8.onnx",
            "vector_estimator.int8.onnx",
            "vocoder.int8.onnx",
            "tts.json",
            "unicode_indexer.bin",
            "voice.bin",
        ]
        .iter()
        .map(|f| d.join(f))
        .collect()
    }
}

fn model_files(dir: &Path, engine: &str) -> Vec<PathBuf> {
    let p = dir.join(PARAKEET);
    let mut files = vec![
        dir.join("silero_vad.onnx"),
        p.join("encoder.int8.onnx"),
        p.join("decoder.int8.onnx"),
        p.join("joiner.int8.onnx"),
        p.join("tokens.txt"),
    ];
    files.extend(tts_files(dir, engine));
    files
}

pub fn engine_installed(dir: &Path, engine: &str) -> bool {
    tts_files(dir, engine).iter().all(|f| f.exists())
}

fn load_engine_tts(dir: &Path, engine: &str, threads: i32) -> Result<OfflineTts, String> {
    if engine == "kokoro" {
        load_tts(&dir.join(KOKORO), &dir.join("lexicon-en-us.txt"), threads)
    } else {
        load_supertonic(&dir.join(SUPERTONIC), threads)
    }
}

/// The int8 build names its weights model.int8.onnx.
fn kokoro_model(k: &Path) -> PathBuf {
    let int8 = k.join("model.int8.onnx");
    if int8.exists() { int8 } else { k.join("model.onnx") }
}

fn s(p: PathBuf) -> Option<String> {
    Some(p.to_string_lossy().into_owned())
}

fn load_models(dir: &Path, engine: &str, threads: i32) -> Result<Models, String> {
    let mut silero = SileroVadModelConfig::default();
    silero.model = s(dir.join("silero_vad.onnx"));
    silero.threshold = 0.5;
    silero.min_silence_duration = 0.8; // pause that ends your turn
    silero.min_speech_duration = 0.25;
    silero.max_speech_duration = 25.0;
    silero.window_size = VAD_WINDOW as i32;
    let make_vad = |silero: SileroVadModelConfig| {
        VoiceActivityDetector::create(
            &VadModelConfig {
                silero_vad: silero,
                ten_vad: Default::default(),
                sample_rate: VAD_RATE as i32,
                num_threads: 1,
                provider: Some("cpu".into()),
                debug: false,
            },
            60.0,
        )
        .ok_or("Couldn't load the voice activity model.")
    };
    let mut quick = silero.clone();
    quick.threshold = 0.6;
    quick.min_silence_duration = 0.25;
    quick.min_speech_duration = 0.2;
    quick.max_speech_duration = WAKE_MAX_SECS + 0.5;
    let vad = make_vad(silero)?;
    let wake_vad = make_vad(quick)?;

    let p = dir.join(PARAKEET);
    let mut asr_cfg = OfflineRecognizerConfig::default();
    asr_cfg.model_config.transducer = OfflineTransducerModelConfig {
        encoder: s(p.join("encoder.int8.onnx")),
        decoder: s(p.join("decoder.int8.onnx")),
        joiner: s(p.join("joiner.int8.onnx")),
    };
    asr_cfg.model_config.tokens = s(p.join("tokens.txt"));
    asr_cfg.model_config.model_type = Some("nemo_transducer".into());
    asr_cfg.model_config.provider = Some("cpu".into());
    asr_cfg.model_config.num_threads = threads;
    let asr = OfflineRecognizer::create(&asr_cfg).ok_or("Couldn't load the speech recognition model.")?;

    let tts = load_engine_tts(dir, engine, threads)?;

    Ok(Models { vad, wake_vad, asr, tts, engine: engine.to_string() })
}

fn load_supertonic(d: &Path, threads: i32) -> Result<OfflineTts, String> {
    OfflineTts::create(&OfflineTtsConfig {
        model: OfflineTtsModelConfig {
            supertonic: sherpa_onnx::OfflineTtsSupertonicModelConfig {
                duration_predictor: s(d.join("duration_predictor.int8.onnx")),
                text_encoder: s(d.join("text_encoder.int8.onnx")),
                vector_estimator: s(d.join("vector_estimator.int8.onnx")),
                vocoder: s(d.join("vocoder.int8.onnx")),
                tts_json: s(d.join("tts.json")),
                unicode_indexer: s(d.join("unicode_indexer.bin")),
                voice_style: s(d.join("voice.bin")),
            },
            num_threads: threads,
            provider: Some("cpu".into()),
            ..Default::default()
        },
        ..Default::default()
    })
    .ok_or_else(|| "Couldn't load the speech model.".into())
}

fn load_tts(k: &Path, lexicon: &Path, threads: i32) -> Result<OfflineTts, String> {
    OfflineTts::create(&OfflineTtsConfig {
        model: OfflineTtsModelConfig {
            kokoro: OfflineTtsKokoroModelConfig {
                model: s(kokoro_model(k)),
                voices: s(k.join("voices.bin")),
                tokens: s(k.join("tokens.txt")),
                lexicon: s(lexicon.to_path_buf()),
                length_scale: 1.0,
                ..Default::default()
            },
            num_threads: threads,
            debug: false,
            provider: Some("cpu".into()),
            ..Default::default()
        },
        ..Default::default()
    })
    .ok_or_else(|| "Couldn't load the speech model.".into())
}

// ---------------------------------------------------------------- audio I/O

fn find_input(name: Option<&str>) -> Result<cpal::Device, String> {
    let host = cpal::default_host();
    if let Some(want) = name {
        if let Ok(devices) = host.input_devices() {
            for d in devices {
                if d.name().map(|n| n == want).unwrap_or(false) {
                    return Ok(d);
                }
            }
        }
    }
    host.default_input_device().ok_or_else(|| "No microphone found.".into())
}

pub fn input_device_names() -> Vec<String> {
    cpal::default_host()
        .input_devices()
        .map(|ds| ds.filter_map(|d| d.name().ok()).collect())
        .unwrap_or_default()
}

fn to_mono<T: Copy>(data: &[T], channels: usize, conv: impl Fn(T) -> f32) -> Vec<f32> {
    data.chunks(channels.max(1))
        .map(|frame| frame.iter().map(|&x| conv(x)).sum::<f32>() / frame.len() as f32)
        .collect()
}

/// Opens the microphone; mono chunks at the device rate go to the channel.
fn open_mic(
    name: Option<&str>,
    tx: Sender<Vec<f32>>,
    muted: Arc<Shared>,
) -> Result<(cpal::Stream, u32), String> {
    let device = find_input(name)?;
    let supported = device
        .default_input_config()
        .map_err(|e| format!("Microphone unavailable: {e}"))?;
    let rate = supported.sample_rate().0;
    let ch = supported.channels() as usize;
    let config: cpal::StreamConfig = supported.config();
    let err = |e| eprintln!("microphone error: {e}");
    let stream = match supported.sample_format() {
        cpal::SampleFormat::F32 => device.build_input_stream(
            &config,
            move |d: &[f32], _: &cpal::InputCallbackInfo| {
                if !muted.muted.load(SeqCst) || muted.watch.load(SeqCst) {
                    let _ = tx.send(to_mono(d, ch, |x| x));
                }
            },
            err,
            None,
        ),
        cpal::SampleFormat::I16 => device.build_input_stream(
            &config,
            move |d: &[i16], _: &cpal::InputCallbackInfo| {
                if !muted.muted.load(SeqCst) || muted.watch.load(SeqCst) {
                    let _ = tx.send(to_mono(d, ch, |x| x as f32 / 32768.0));
                }
            },
            err,
            None,
        ),
        cpal::SampleFormat::U16 => device.build_input_stream(
            &config,
            move |d: &[u16], _: &cpal::InputCallbackInfo| {
                if !muted.muted.load(SeqCst) || muted.watch.load(SeqCst) {
                    let _ = tx.send(to_mono(d, ch, |x| (x as f32 - 32768.0) / 32768.0));
                }
            },
            err,
            None,
        ),
        f => return Err(format!("Unsupported microphone format {f:?}.")),
    }
    .map_err(|e| format!("Couldn't open the microphone: {e}. Check Windows privacy settings."))?;
    stream.play().map_err(|e| format!("Couldn't start the microphone: {e}"))?;
    Ok((stream, rate))
}

struct PlayQueue {
    samples: VecDeque<f32>,
}

/// Voice volume, 0.0 to 1.0 (f32 bits): applies to the online and the local voice.
static VOLUME: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0x3f80_0000);

pub fn set_volume(v: f32) {
    VOLUME.store(v.clamp(0.0, 1.0).to_bits(), SeqCst);
}

struct Output {
    _stream: cpal::Stream,
    queue: Arc<Mutex<PlayQueue>>,
    rate: u32,
}

impl Output {
    fn open(shared: Arc<Shared>) -> Result<Self, String> {
        let device = cpal::default_host()
            .default_output_device()
            .ok_or("No speakers found.")?;
        let supported = device
            .default_output_config()
            .map_err(|e| format!("Speakers unavailable: {e}"))?;
        let rate = supported.sample_rate().0;
        let ch = supported.channels() as usize;
        let config: cpal::StreamConfig = supported.config();
        let queue = Arc::new(Mutex::new(PlayQueue { samples: VecDeque::new() }));
        let err = |e| eprintln!("speaker error: {e}");

        // Pull one mono sample per frame, copy to every channel, track loudness.
        fn fill<T: Copy>(
            out: &mut [T],
            ch: usize,
            q: &Mutex<PlayQueue>,
            shared: &Shared,
            conv: impl Fn(f32) -> T,
        ) {
            let mut q = q.lock().unwrap();
            let mut sum = 0.0f32;
            let mut n = 0usize;
            let gain = f32::from_bits(VOLUME.load(SeqCst));
            for frame in out.chunks_mut(ch.max(1)) {
                let v = q.samples.pop_front().unwrap_or(0.0);
                // Loudness for his beak is measured before the volume.
                sum += v * v;
                n += 1;
                for x in frame.iter_mut() {
                    *x = conv(v * gain);
                }
            }
            let rms = if n > 0 { (sum / n as f32).sqrt() } else { 0.0 };
            shared.level.store(rms.to_bits(), SeqCst);
        }

        let stream = match supported.sample_format() {
            cpal::SampleFormat::F32 => {
                let (q, sh) = (queue.clone(), shared.clone());
                device.build_output_stream(
                    &config,
                    move |d: &mut [f32], _: &cpal::OutputCallbackInfo| fill(d, ch, &q, &sh, |v| v),
                    err,
                    None,
                )
            }
            cpal::SampleFormat::I16 => {
                let (q, sh) = (queue.clone(), shared.clone());
                device.build_output_stream(
                    &config,
                    move |d: &mut [i16], _: &cpal::OutputCallbackInfo| {
                        fill(d, ch, &q, &sh, |v| (v.clamp(-1.0, 1.0) * 32767.0) as i16)
                    },
                    err,
                    None,
                )
            }
            f => return Err(format!("Unsupported speaker format {f:?}.")),
        }
        .map_err(|e| format!("Couldn't open the speakers: {e}"))?;
        stream.play().map_err(|e| format!("Couldn't start the speakers: {e}"))?;
        Ok(Self { _stream: stream, queue, rate })
    }

    fn push(&self, samples: &[f32], from_rate: u32) {
        let resampled = resample(samples, from_rate, self.rate);
        self.queue.lock().unwrap().samples.extend(resampled);
    }

    fn clear(&self) {
        self.queue.lock().unwrap().samples.clear();
    }

    fn is_empty(&self) -> bool {
        self.queue.lock().unwrap().samples.is_empty()
    }
}

/// One-shot linear resampling (used for speech output).
fn resample(input: &[f32], from: u32, to: u32) -> Vec<f32> {
    if from == to || input.is_empty() {
        return input.to_vec();
    }
    let step = from as f64 / to as f64;
    let n = ((input.len() as f64) / step).floor() as usize;
    (0..n)
        .map(|i| {
            let pos = i as f64 * step;
            let j = pos as usize;
            let frac = (pos - j as f64) as f32;
            let a = input[j];
            let b = *input.get(j + 1).unwrap_or(&a);
            a + (b - a) * frac
        })
        .collect()
}

/// Streaming down-sampler for the microphone: averages each output period
/// (a box filter, enough to keep speech clean for recognition).
struct Decimator {
    step: f64,
    phase: f64,
    sum: f32,
    count: u32,
}

impl Decimator {
    fn new(from: u32, to: u32) -> Self {
        Self { step: from as f64 / to as f64, phase: 0.0, sum: 0.0, count: 0 }
    }

    fn process(&mut self, input: &[f32], out: &mut Vec<f32>) {
        if self.step <= 1.0 {
            out.extend_from_slice(input); // device already at (or below) 16 kHz
            return;
        }
        for &x in input {
            self.sum += x;
            self.count += 1;
            self.phase += 1.0;
            if self.phase >= self.step {
                out.push(self.sum / self.count as f32);
                self.phase -= self.step;
                self.sum = 0.0;
                self.count = 0;
            }
        }
    }
}

// ---------------------------------------------------------------- engine

struct Session {
    _mic: cpal::Stream,
    mic_rx: Receiver<Vec<f32>>,
    decimator: Decimator,
    mic_rate: u32,
    pending: Vec<f32>,
    out: Output,
    last_heard: Instant,
    /// Everything fed to the VAD since `listen()`, for pre-roll.
    heard: Vec<f32>,
    /// Words of an unfinished sentence, waiting for the rest.
    held: Option<(String, Instant)>,
}

struct Engine {
    app: AppHandle,
    shared: Arc<Shared>,
    dir: PathBuf,
    cfg: VoiceConfig,
    models: Option<Models>,
    brain: Brain,
    /// After an online voice failure, use the local voice until then.
    online_voice_down: Option<Instant>,
    session: Option<Session>,
}

impl Engine {
    fn new(app: AppHandle, shared: Arc<Shared>, dir: PathBuf, cfg: VoiceConfig) -> Self {
        let brain = Brain::new(cfg.brain.clone());
        Self { app, shared, dir, cfg, models: None, brain, session: None, online_voice_down: None }
    }

    fn set_status(&self, f: impl FnOnce(&mut VoiceStatus)) {
        let mut st = self.shared.status.lock().unwrap();
        f(&mut st);
        let _ = self.app.emit("kiwi://voice-status", st.clone());
    }

    fn set_phase(&self, p: Phase) {
        self.shared.phase.store(p as u8, SeqCst);
        let _ = self.app.emit("kiwi://state", p.name());
    }

    fn notice(&self, msg: &str) {
        eprintln!("voice: {msg}");
        let _ = self.app.emit("kiwi://notice", msg);
    }

    fn fail(&self, msg: &str) {
        self.notice(msg);
        let _ = self.app.emit("kiwi://state", "error");
    }

    fn load(&mut self) {
        let missing: Vec<String> = model_files(&self.dir, &self.cfg.engine)
            .into_iter()
            .filter(|p| !p.exists())
            .map(|p| p.display().to_string())
            .collect();
        if !missing.is_empty() {
            eprintln!("voice: missing {}", missing.join(", "));
            self.set_status(|s| {
                s.loading = false;
                s.ready = false;
                s.missing = missing;
                s.error = Some("Voice models aren't downloaded yet.".into());
            });
            return;
        }
        let t = Instant::now();
        match load_models(&self.dir, &self.cfg.engine, self.cfg.threads) {
            Ok(m) => {
                eprintln!("voice: models loaded in {:.1}s", t.elapsed().as_secs_f32());
                self.models = Some(m);
                self.set_status(|s| {
                    s.loading = false;
                    s.ready = true;
                    s.missing.clear();
                    s.error = None;
                });
            }
            Err(e) => self.set_status(|s| {
                s.loading = false;
                s.ready = false;
                s.error = Some(e);
            }),
        }
    }

    fn run(mut self, rx: Receiver<Cmd>) {
        raise_thread_priority();
        self.load();
        loop {
            let cmd = if self.session.is_some() {
                match rx.recv_timeout(Duration::from_millis(20)) {
                    Ok(c) => Some(c),
                    Err(RecvTimeoutError::Timeout) => None,
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            } else {
                match rx.recv() {
                    Ok(c) => Some(c),
                    Err(_) => return,
                }
            };
            if let Some(cmd) = cmd {
                self.handle(cmd);
            }
            if self.session.is_some() {
                self.pump();
            }
        }
    }

    fn handle(&mut self, cmd: Cmd) {
        match cmd {
            Cmd::Start => {
                if self.session.is_some() {
                    return;
                }
                if self.models.is_none() {
                    self.load(); // models may have been downloaded since startup
                }
                if self.models.is_none() {
                    let err = self.shared.status.lock().unwrap().error.clone();
                    self.fail(&err.unwrap_or_else(|| "Voice isn't ready.".into()));
                    return;
                }
                match self.open_session() {
                    Ok(s) => {
                        self.session = Some(s);
                        self.brain.warm_up();
                        self.listen();
                    }
                    Err(e) => self.fail(&e),
                }
            }
            Cmd::Stop => {
                self.shared.watch.store(false, SeqCst);
                self.session = None; // closes mic and speakers
                if let Some(m) = &self.models {
                    m.vad.reset();
                }
                self.shared.muted.store(true, SeqCst);
                self.shared.phase.store(Phase::Off as u8, SeqCst);
            }
            Cmd::Interrupt => {
                if let Some(s) = &self.session {
                    s.out.clear();
                    self.listen();
                }
            }
            Cmd::Configure(cfg) => {
                if cfg.brain != self.brain.cfg {
                    self.brain.set_config(cfg.brain.clone());
                }
                let new_engine = self.models.as_ref().is_some_and(|m| m.engine != cfg.engine);
                self.cfg = cfg;
                if new_engine {
                    let t = Instant::now();
                    match load_engine_tts(&self.dir, &self.cfg.engine, self.cfg.threads) {
                        Ok(tts) => {
                            eprintln!("voice: switched to {} in {:.1}s", self.cfg.engine, t.elapsed().as_secs_f32());
                            let m = self.models.as_mut().unwrap();
                            m.tts = tts;
                            m.engine = self.cfg.engine.clone();
                        }
                        Err(e) => self.notice(&e),
                    }
                } else if self.models.is_none() {
                    self.load();
                }
            }
            Cmd::Say(text) => self.say(&text),
        }
    }

    fn open_session(&self) -> Result<Session, String> {
        let (tx, mic_rx) = mpsc::channel();
        let out = Output::open(self.shared.clone())?;
        let (mic, rate) = open_mic(self.cfg.input_device.as_deref(), tx, self.shared.clone())?;
        Ok(Session {
            _mic: mic,
            mic_rx,
            decimator: Decimator::new(rate, VAD_RATE),
            mic_rate: rate,
            pending: Vec::new(),
            out,
            last_heard: Instant::now(),
            heard: Vec::new(),
            held: None,
        })
    }

    /// Back to listening with a clean slate (nothing heard while talking).
    fn listen(&mut self) {
        if let Some(s) = self.session.as_mut() {
            while s.mic_rx.try_recv().is_ok() {}
            s.pending.clear();
            s.heard.clear();
            s.last_heard = Instant::now();
        }
        if let Some(m) = &self.models {
            m.vad.reset();
        }
        self.shared.watch.store(false, SeqCst);
        self.shared.muted.store(false, SeqCst);
        self.set_phase(Phase::Listening);
    }

    /// Feed new microphone audio to the VAD; answer any finished utterance.
    fn pump(&mut self) {
        let Some(models) = self.models.as_ref() else { return };
        let Some(s) = self.session.as_mut() else { return };
        while let Ok(chunk) = s.mic_rx.try_recv() {
            s.decimator.process(&chunk, &mut s.pending);
        }
        let mut utterance: Option<Vec<f32>> = None;
        let mut fed = 0;
        while s.pending.len() - fed >= VAD_WINDOW {
            let window = &s.pending[fed..fed + VAD_WINDOW];
            models.vad.accept_waveform(window);
            s.heard.extend_from_slice(window);
            fed += VAD_WINDOW;
            while let Some(seg) = models.vad.front() {
                let n = seg.samples().len();
                let start = seg.start().max(0) as usize;
                // Re-cut from our own copy with a margin on both sides.
                let samples = if start + n <= s.heard.len() {
                    let a = start.saturating_sub(PRE_ROLL);
                    let b = (start + n + POST_ROLL).min(s.heard.len());
                    s.heard[a..b].to_vec()
                } else {
                    seg.samples().to_vec()
                };
                models.vad.pop();
                if n as f32 / VAD_RATE as f32 >= MIN_UTTERANCE_SECS {
                    utterance = Some(samples);
                }
            }
            if utterance.is_some() {
                break;
            }
        }
        s.pending.drain(..fed);
        if models.vad.detected() {
            s.last_heard = Instant::now();
        }

        if let Some(samples) = utterance {
            self.answer(samples);
        } else if s.held.as_ref().is_some_and(|(_, t)| t.elapsed() > HOLD_WAIT) && !models.vad.detected() {
            // They trailed off and stayed quiet: answer what we have.
            let (text, _) = s.held.take().unwrap();
            self.respond(text);
        } else if s.last_heard.elapsed() > IDLE_TIMEOUT {
            s.last_heard = Instant::now();
            crate::unfocus(&self.app);
        }
    }

    fn cancelled(shared: &Shared, gen: u64) -> bool {
        shared.gen.load(SeqCst) != gen
    }

    /// Transcribe, think, and speak the reply sentence by sentence.
    fn answer(&mut self, samples: Vec<f32>) {
        let gen = self.shared.gen.load(SeqCst);
        self.shared.muted.store(true, SeqCst);
        self.set_phase(Phase::Thinking);

        let t = Instant::now();
        let text = self.transcribe(&samples);
        eprintln!("voice: heard {:?} ({:.2}s)", text, t.elapsed().as_secs_f32());
        let held = self.session.as_mut().and_then(|s| s.held.take()).map(|(h, _)| h);
        if text.is_empty() || !text.chars().any(char::is_alphanumeric) {
            if let Some(h) = held {
                return self.respond(h);
            }
            if !Self::cancelled(&self.shared, gen) {
                self.listen();
            }
            return;
        }
        let text = match held {
            Some(h) => format!("{h} {text}"),
            None => text,
        };
        if sounds_unfinished(&text) {
            // Let them finish the thought instead of answering half of it.
            self.listen();
            if let Some(s) = self.session.as_mut() {
                s.held = Some((text, Instant::now()));
            }
            return;
        }
        self.respond(text);
    }

    /// Speech to text: Groq's Whisper when online (much better with medical
    /// words), Parakeet on this PC otherwise or if that fails.
    fn transcribe(&mut self, samples: &[f32]) -> String {
        if let Some(online) = self.brain.groq() {
            match crate::brain::transcribe_groq(&online.key, samples, VAD_RATE) {
                Ok(text) => return text,
                Err(e) => eprintln!("voice: online speech recognition failed ({e}), using Parakeet"),
            }
        }
        local_asr(self.models.as_ref().unwrap(), samples)
    }

    /// Groq key and Orpheus voice, if the online voice should be used now.
    fn online_voice(&self) -> Option<(String, String)> {
        if self.cfg.online_voice == "off" || self.online_voice_down.is_some_and(|t| Instant::now() < t) {
            return None;
        }
        let online = self.brain.groq()?;
        Some((online.key, self.cfg.online_voice.clone()))
    }

    /// Think about `text` and speak the reply sentence by sentence.
    fn respond(&mut self, text: String) {
        let gen = self.shared.gen.load(SeqCst);
        self.shared.muted.store(true, SeqCst);
        self.set_phase(Phase::Thinking);
        let _ = self.app.emit("kiwi://transcript", Line { role: "user", text: &text });

        let shared = self.shared.clone();
        let app = self.app.clone();
        let cfg = self.cfg.clone();
        let models = self.models.as_ref().unwrap();
        let session = self.session.as_ref().unwrap();
        let out = &session.out;
        let wake = cfg.wake_interrupt.then(|| {
            while session.mic_rx.try_recv().is_ok() {}
            models.wake_vad.reset();
            shared.watch.store(true, SeqCst);
            Wake { rx: &session.mic_rx, decim: Decimator::new(session.mic_rate, VAD_RATE), pending: Vec::new(), heard: false }
        });
        let mut sp = Speaker {
            wake,
            models,
            cfg: &cfg,
            out,
            shared: &shared,
            app: &app,
            gen,
            started: false,
            said: String::new(),
            online_voice: self.online_voice(),
            voice_error: None,
            batch: String::new(),
            batch_since: None,
        };
        let result = self.brain.reply(&text, || Self::cancelled(&shared, gen), |sentence| sp.sentence(sentence));
        if let Err(e) = result {
            self.notice(&e);
            sp.flush();
            sp.play("Sorry, I can't think right now. My brain isn't running.");
        }
        sp.flush();
        // Let the last sentence finish playing (or stop at once if cancelled),
        // still listening for "Kiwi!".
        while !sp.cancelled() && !out.is_empty() {
            sp.check_wake();
            thread::sleep(Duration::from_millis(30));
        }
        self.shared.watch.store(false, SeqCst);
        let barged = sp.wake.as_ref().is_some_and(|w| w.heard);
        let Speaker { said, voice_error, .. } = sp;
        if let Some(e) = voice_error {
            // A used-up daily limit won't come back soon; a blip might.
            let wait = if e.contains("limit") { ONLINE_VOICE_LIMIT_WAIT } else { ONLINE_VOICE_RETRY };
            self.online_voice_down = Some(Instant::now() + wait);
            self.notice(&format!("Online voice unavailable: {e}. Using the local voice for now."));
        }
        if !said.is_empty() {
            let _ = self.app.emit("kiwi://transcript", Line { role: "kiwi", text: said.trim() });
        }

        if barged {
            // "Kiwi!": he stops mid-sentence and listens.
            out.clear();
            self.listen();
        } else if Self::cancelled(&self.shared, gen) {
            out.clear(); // Stop/Interrupt commands decide what happens next
        } else {
            thread::sleep(Duration::from_millis(150)); // device buffer tail
            self.listen();
        }
    }

    /// "Test voice" from settings: speak a line even when the parrot is hidden.
    fn say(&mut self, text: &str) {
        let Some(models) = self.models.as_ref() else {
            self.notice("Voice models aren't loaded.");
            return;
        };
        let gen = self.shared.gen.load(SeqCst);
        let Some((audio, rate)) = synth(models, text, &self.cfg, self.shared.clone(), gen) else {
            return;
        };
        let _ = self.app.emit("kiwi://line", (text, audio.len() as f32 / rate as f32));
        match &self.session {
            Some(s) => s.out.push(&audio, rate),
            None => match Output::open(self.shared.clone()) {
                Ok(out) => {
                    out.push(&audio, rate);
                    let deadline = Instant::now() + Duration::from_secs(30);
                    while !out.is_empty() && Instant::now() < deadline {
                        thread::sleep(Duration::from_millis(30));
                    }
                    thread::sleep(Duration::from_millis(200));
                }
                Err(e) => self.notice(&e),
            },
        }
    }
}

/// Words people pause on mid-thought; a turn ending on one isn't finished.
const TRAILING: [&str; 32] = [
    "and", "or", "but", "so", "because", "the", "a", "an", "of", "to", "is", "it's", "its", "that",
    "which", "with", "uh", "um", "like", "about", "for", "in", "on", "my", "your", "if", "when",
    "then", "are", "was", "i", "i'm",
];

fn sounds_unfinished(text: &str) -> bool {
    let t = text.trim_end();
    if t.ends_with([',', '-', '\u{2014}']) {
        return true;
    }
    if t.ends_with(['.', '?', '!']) && !t.ends_with("...") {
        // Parakeet ends most turns with a period; only trust a few words.
        let last = t.trim_end_matches(['.', '?', '!']).rsplit(' ').next().unwrap_or("").to_lowercase();
        return TRAILING.contains(&last.as_str()) && t.ends_with('.');
    }
    let last = t.rsplit(' ').next().unwrap_or("").trim_matches(|c: char| !c.is_alphanumeric() && c != '\'');
    TRAILING.contains(&last.to_lowercase().as_str())
}

/// Turns reply sentences into sound: one online-voice request per reply
/// when it can, the local voice otherwise.
/// The "Kiwi!" watcher's state for one reply.
struct Wake<'a> {
    rx: &'a Receiver<Vec<f32>>,
    decim: Decimator,
    pending: Vec<f32>,
    heard: bool,
}

/// Parakeet on this PC (no network, no limits).
fn local_asr(m: &Models, samples: &[f32]) -> String {
    let stream = m.asr.create_stream();
    stream.accept_waveform(VAD_RATE as i32, samples);
    m.asr.decode(&stream);
    stream.get_result().map(|r| r.text.trim().to_string()).unwrap_or_default()
}

/// Whether a short burst of speech is someone calling him. `said`: what he
/// has been saying (his own "Kiwi" echoing back shouldn't stop him).
fn is_wake(heard: &str, said: &str) -> bool {
    let low = heard.to_lowercase();
    let words: Vec<&str> = low.split(|c: char| !c.is_alphanumeric() && c != '\'').filter(|w| !w.is_empty()).collect();
    let named = words.iter().any(|w| {
        matches!(*w, "kiwi" | "kiwis" | "kiwi's" | "kiwie" | "kiwee" | "keewee" | "kewi" | "kiwy" | "qiwi" | "keewi" | "kiwii")
    }) || low.contains("key we") || low.contains("kee wee") || low.contains("ki wi");
    if !named {
        return false;
    }
    let tail: String = said.chars().rev().take(240).collect::<Vec<_>>().into_iter().rev().collect();
    words.len() <= 4 || !tail.to_lowercase().contains("kiwi")
}

struct Speaker<'a> {
    wake: Option<Wake<'a>>,
    models: &'a Models,
    cfg: &'a VoiceConfig,
    out: &'a Output,
    shared: &'a Arc<Shared>,
    app: &'a AppHandle,
    gen: u64,
    started: bool,
    said: String,
    online_voice: Option<(String, String)>,
    voice_error: Option<String>,
    batch: String,
    batch_since: Option<Instant>,
}

impl Speaker<'_> {
    fn cancelled(&self) -> bool {
        self.shared.gen.load(SeqCst) != self.gen
    }

    /// Runs the "Kiwi!" watcher over new microphone audio; on a hit, stops
    /// the reply. Cheap unless a short burst of speech needs transcribing.
    fn check_wake(&mut self) {
        let Some(w) = self.wake.as_mut() else { return };
        if w.heard {
            return;
        }
        while let Ok(chunk) = w.rx.try_recv() {
            w.decim.process(&chunk, &mut w.pending);
        }
        let vad = &self.models.wake_vad;
        let mut fed = 0;
        while w.pending.len() - fed >= VAD_WINDOW {
            vad.accept_waveform(&w.pending[fed..fed + VAD_WINDOW]);
            fed += VAD_WINDOW;
            while let Some(seg) = vad.front() {
                let samples = seg.samples().to_vec();
                vad.pop();
                let secs = samples.len() as f32 / VAD_RATE as f32;
                if w.heard || !(0.2..=WAKE_MAX_SECS).contains(&secs) {
                    continue;
                }
                let text = local_asr(self.models, &samples);
                if is_wake(&text, &self.said) {
                    eprintln!("voice: wake word {text:?}, stopping");
                    w.heard = true;
                    self.shared.gen.fetch_add(1, SeqCst);
                }
            }
        }
        w.pending.drain(..fed);
    }

    /// One sentence from the brain. Returns false to stop the reply.
    fn sentence(&mut self, sentence: &str) -> bool {
        self.check_wake();
        if self.cancelled() {
            return false;
        }
        if self.online_voice.is_none() {
            return self.play(sentence);
        }
        if !self.batch.is_empty() {
            self.batch.push(' ');
        }
        self.batch.push_str(sentence);
        let since = *self.batch_since.get_or_insert_with(Instant::now);
        if since.elapsed() > ONLINE_BATCH_WAIT {
            self.flush();
        }
        !self.cancelled()
    }

    /// Speaks whatever is batched.
    fn flush(&mut self) {
        self.batch_since = None;
        let text = std::mem::take(&mut self.batch);
        if !text.trim().is_empty() && !self.cancelled() {
            self.play(&text);
        }
    }

    fn play(&mut self, text: &str) -> bool {
        let mut spoken = None;
        if let Some((key, voice)) = &self.online_voice {
            let t = Instant::now();
            match crate::brain::speak_groq(key, text, voice) {
                Ok(a) => {
                    eprintln!("voice: online {voice} spoke {} chars in {:.2}s", text.len(), t.elapsed().as_secs_f32());
                    spoken = Some(a);
                }
                Err(e) => {
                    eprintln!("voice: online voice failed ({e}), using the local voice");
                    self.voice_error = Some(e);
                    self.online_voice = None;
                }
            }
        }
        let Some((audio, rate)) =
            spoken.or_else(|| synth(self.models, text, self.cfg, self.shared.clone(), self.gen))
        else {
            return !self.cancelled();
        };
        if self.cancelled() {
            return false;
        }
        eprintln!("kiwi: {text}");
        // For the speech bubble: the words and how long they take to say.
        let _ = self.app.emit("kiwi://line", (text, audio.len() as f32 / rate as f32));
        self.out.push(&audio, rate);
        let gap = if text.ends_with(['.', '!', '?']) { SENTENCE_GAP } else { PHRASE_GAP };
        self.out.push(&vec![0.0; (gap * rate as f32) as usize], rate);
        if !self.started {
            self.started = true;
            self.shared.phase.store(Phase::Speaking as u8, SeqCst);
            let _ = self.app.emit("kiwi://state", Phase::Speaking.name());
        }
        self.said.push_str(text);
        self.said.push(' ');
        self.check_wake();
        !self.cancelled()
    }
}

fn synth(m: &Models, text: &str, cfg: &VoiceConfig, shared: Arc<Shared>, gen: u64) -> Option<(Vec<f32>, u32)> {
    let tts = &m.tts;
    let supertonic = m.engine != "kokoro";
    let mut gc = GenerationConfig {
        sid: cfg.voice.clamp(0, (tts.num_speakers() - 1).max(0)),
        speed: cfg.rate.clamp(0.6, 1.6) * if supertonic { SUPERTONIC_PACE } else { 1.0 },
        ..Default::default()
    };
    if supertonic {
        gc.num_steps = SUPERTONIC_STEPS;
    }
    let t = Instant::now();
    let audio = tts.generate_with_config(
        text,
        &gc,
        Some(move |_s: &[f32], _p: f32| shared.gen.load(SeqCst) == gen),
    )?;
    let samples = audio.samples().to_vec();
    let rate = audio.sample_rate() as u32;
    eprintln!(
        "voice: spoke {} chars, {:.1}s audio in {:.2}s",
        text.len(),
        samples.len() as f32 / rate as f32,
        t.elapsed().as_secs_f32()
    );
    Some((samples, rate))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_brain(threads: Option<i32>) -> BrainConfig {
        let model = std::env::var("KIWI_BRAIN").unwrap_or("llama3.2".into());
        BrainConfig { offline_model: model, online: vec![], threads }
    }

    /// Parakeet vs Groq Whisper on medical words (uses the saved Groq key).
    #[test]
    #[ignore]
    fn whisper_vs_parakeet() {
        let dir = PathBuf::from(std::env::var("LOCALAPPDATA").unwrap()).join("com.kiwi.companion").join("models");
        let m = load_models(&dir, "supertonic", 4).expect("models");
        let cfg = VoiceConfig { engine: "supertonic".into(), voice: 6, rate: 1.0, input_device: None, wake_interrupt: false, brain: test_brain(None), threads: 4, online_voice: "off".into() };
        let shared = Arc::new(Shared {
            phase: AtomicU8::new(0), gen: AtomicU64::new(0), muted: AtomicBool::new(true), watch: AtomicBool::new(false),
            level: AtomicU32::new(0), status: Mutex::new(VoiceStatus {
                ready: true, loading: false, missing: vec![], error: None, models_dir: String::new() }),
        });
        let key = keyring::Entry::new("com.kiwi.companion", "groq-api-key").unwrap().get_password().expect("groq key");
        for line in [
            "Is the conjunctiva responsible for refraction, or is that the job of the lens?",
            "The function of the cornea is protection and most of the refraction.",
            "Thrombocytopenia with heparin is called HIT.",
        ] {
            let (audio, rate) = synth(&m, line, &cfg, shared.clone(), 0).unwrap();
            let a16 = resample(&audio, rate, VAD_RATE);
            let st = m.asr.create_stream();
            st.accept_waveform(VAD_RATE as i32, &a16);
            m.asr.decode(&st);
            let t = Instant::now();
            let w = crate::brain::transcribe_groq(&key, &a16, VAD_RATE);
            println!("said:     {line}
parakeet: {}
whisper:  {:?} ({:.2}s)
", st.get_result().unwrap().text, w, t.elapsed().as_secs_f32());
        }
    }

    #[test]
    fn hears_its_name() {
        assert!(is_wake("Kiwi!", "The pinhole blocks the peripheral rays."));
        assert!(is_wake("kiwi wait", ""));
        assert!(is_wake("Hey, Kiwi.", "I'm Kiwi, your study buddy."));
        assert!(!is_wake("The pinhole blocks the peripheral rays", ""));
        // His own sentence about himself, echoing back.
        assert!(!is_wake("my name is Kiwi and I help you study", "My name is Kiwi and I help you study."));
    }

    #[test]
    fn spots_unfinished_turns() {
        assert!(sounds_unfinished("I don't think it's"));
        assert!(sounds_unfinished("So the cornea is,"));
        assert!(sounds_unfinished("The function of the lens is to."));
        assert!(!sounds_unfinished("The function of the cornea is protection, is that right?"));
        assert!(!sounds_unfinished("Yes."));
        assert!(!sounds_unfinished("Insulin comes from beta cells"));
    }

    #[test]
    fn decimates_48k_to_16k() {
        let mut d = Decimator::new(48_000, 16_000);
        let mut out = Vec::new();
        d.process(&vec![0.5; 4800], &mut out);
        assert_eq!(out.len(), 1600);
        assert!((out[10] - 0.5).abs() < 1e-6);
    }

    /// Full offline round trip without a microphone: Kokoro speaks a question,
    /// Parakeet transcribes it, the brain answers, Kokoro speaks the answer.
    /// Needs the downloaded models (and Ollama for the brain part):
    /// `cargo test --release -- --ignored --nocapture round_trip`
    #[test]
    #[ignore]
    fn round_trip() {
        let dir = PathBuf::from(std::env::var("LOCALAPPDATA").unwrap()).join("com.kiwi.companion").join("models");
        let t = Instant::now();
        let engine = std::env::var("KIWI_ENGINE").unwrap_or("supertonic".into());
        let tts_threads: i32 = std::env::var("KIWI_THREADS").ok().and_then(|t| t.parse().ok()).unwrap_or(4);
        if std::env::var("KIWI_PRIORITY").is_ok() {
            raise_thread_priority();
        }
        let m = load_models(&dir, &engine, tts_threads).expect("models");
        println!("load {:.2}s", t.elapsed().as_secs_f32());
        let cfg = VoiceConfig { engine, voice: 1, rate: 1.0, input_device: None, wake_interrupt: false, brain: test_brain(None), threads: 4, online_voice: "off".into() };
        let shared = Arc::new(Shared {
            phase: AtomicU8::new(0), gen: AtomicU64::new(0), muted: AtomicBool::new(true), watch: AtomicBool::new(false),
            level: AtomicU32::new(0), status: Mutex::new(VoiceStatus {
                ready: true, loading: false, missing: vec![], error: None, models_dir: String::new() }),
        });
        let question = "What does the left ventricle of the heart do?";
        let (audio, rate) = synth(&m, question, &cfg, shared.clone(), 0).expect("tts");
        let audio16 = resample(&audio, rate, VAD_RATE);

        let t = Instant::now();
        let stream = m.asr.create_stream();
        stream.accept_waveform(VAD_RATE as i32, &audio16);
        m.asr.decode(&stream);
        let heard = stream.get_result().unwrap().text;
        println!("asr {:.2}s for {:.1}s audio: {heard:?}", t.elapsed().as_secs_f32(), audio16.len() as f32 / 16000.0);
        assert!(heard.to_lowercase().contains("ventricle"), "heard {heard:?}");

        let mut brain = Brain::new(test_brain(std::env::var("KIWI_LLM_THREADS").ok().and_then(|t| t.parse().ok())));
        let t = Instant::now();
        let mut first = None;
        let r = brain.reply(&heard, || false, |sentence| {
            if first.is_none() {
                first = Some(t.elapsed().as_secs_f32());
                let tt = Instant::now();
                synth(&m, sentence, &cfg, shared.clone(), 0);
                println!("first sentence tts {:.2}s", tt.elapsed().as_secs_f32());
            }
            println!("kiwi: {sentence}");
            true
        });
        println!("brain first sentence after {:?}s, total {:.2}s, {r:?}", first, t.elapsed().as_secs_f32());
    }

    /// Speech speed benchmark: `KIWI_TTS=<kokoro folder name> KIWI_THREADS=4
    /// cargo test --release -- --ignored --nocapture tts_speed`
    #[test]
    #[ignore]
    fn tts_speed() {
        let dir = PathBuf::from(std::env::var("LOCALAPPDATA").unwrap()).join("com.kiwi.companion").join("models");
        let name = std::env::var("KIWI_TTS").unwrap_or(KOKORO.into());
        let threads: i32 = std::env::var("KIWI_THREADS").ok().and_then(|t| t.parse().ok()).unwrap_or(4);
        let engine = if name.contains("supertonic") { "supertonic" } else { "kokoro" };
        let m = load_models(&dir, engine, threads).expect("models");
        let cfg = VoiceConfig { engine: engine.into(), voice: 1, rate: 1.0, input_device: None, wake_interrupt: false, brain: test_brain(None), threads, online_voice: "off".into() };
        let shared = Arc::new(Shared {
            phase: AtomicU8::new(0), gen: AtomicU64::new(0), muted: AtomicBool::new(true), watch: AtomicBool::new(false),
            level: AtomicU32::new(0), status: Mutex::new(VoiceStatus {
                ready: true, loading: false, missing: vec![], error: None, models_dir: String::new() }),
        });
        synth(&m, "Warm up.", &cfg, shared.clone(), 0);
        for text in ["The left ventricle pumps oxygenated blood to the body.",
                     "Heart failure with reduced ejection fraction is treated with ACE inhibitors, beta blockers and diuretics."] {
            let t = Instant::now();
            let (a, r) = synth(&m, text, &cfg, shared.clone(), 0).unwrap();
            let secs = a.len() as f32 / r as f32;
            println!("{name} threads={threads}: RTF {:.2} ({:.2}s for {:.1}s)", t.elapsed().as_secs_f32() / secs, t.elapsed().as_secs_f32(), secs);
        }
    }

    /// Compares speech engines; writes a WAV per engine to listen to.
    /// `cargo test --release -- --ignored --nocapture tts_compare`
    #[test]
    #[ignore]
    fn tts_compare() {
        use sherpa_onnx::{OfflineTtsKittenModelConfig, OfflineTtsSupertonicModelConfig};
        let dir = PathBuf::from(std::env::var("LOCALAPPDATA").unwrap()).join("com.kiwi.companion").join("models");
        let threads: i32 = std::env::var("KIWI_THREADS").ok().and_then(|t| t.parse().ok()).unwrap_or(4);
        let kit = dir.join("kitten-mini-en-v0_8");
        let sup = dir.join("sherpa-onnx-supertonic-tts-int8-2026-03-06");
        let lex = s(dir.join("lexicon-en-us.txt"));
        let engines: Vec<(&str, OfflineTtsModelConfig, GenerationConfig)> = vec![
            ("kitten-mini", OfflineTtsModelConfig {
                kitten: OfflineTtsKittenModelConfig {
                    model: s(kit.join("model.onnx")), voices: s(kit.join("voices.bin")),
                    tokens: s(kit.join("tokens.txt")), lexicon: lex.clone(), ..Default::default() },
                num_threads: threads, provider: Some("cpu".into()), ..Default::default() },
                GenerationConfig { sid: 0, ..Default::default() }),
            ("supertonic", OfflineTtsModelConfig {
                supertonic: OfflineTtsSupertonicModelConfig {
                    duration_predictor: s(sup.join("duration_predictor.int8.onnx")),
                    text_encoder: s(sup.join("text_encoder.int8.onnx")),
                    vector_estimator: s(sup.join("vector_estimator.int8.onnx")),
                    vocoder: s(sup.join("vocoder.int8.onnx")),
                    tts_json: s(sup.join("tts.json")),
                    unicode_indexer: s(sup.join("unicode_indexer.bin")),
                    voice_style: s(sup.join("voice.bin")) },
                num_threads: threads, provider: Some("cpu".into()), ..Default::default() },
                GenerationConfig { sid: 0, num_steps: 5, ..Default::default() }),
        ];
        let text = "Heart failure with reduced ejection fraction is treated with ACE inhibitors, beta blockers and diuretics.";
        for (name, model, gc) in engines {
            let Some(tts) = OfflineTts::create(&OfflineTtsConfig { model, ..Default::default() }) else {
                println!("{name}: failed to load"); continue;
            };
            let _ = tts.generate_with_config("Warm up.", &gc, None::<fn(&[f32], f32) -> bool>);
            let t = Instant::now();
            let Some(a) = tts.generate_with_config(text, &gc, None::<fn(&[f32], f32) -> bool>) else {
                println!("{name}: generate failed"); continue;
            };
            let secs = a.samples().len() as f32 / a.sample_rate() as f32;
            println!("{name} threads={threads}: RTF {:.3} ({:.2}s for {:.1}s, {} Hz, {} speakers)",
                t.elapsed().as_secs_f32() / secs, t.elapsed().as_secs_f32(), secs, a.sample_rate(), tts.num_speakers());
            let out = std::env::temp_dir().join(format!("kiwi-{name}.wav"));
            sherpa_onnx::write(out.to_str().unwrap(), a.samples(), a.sample_rate());
            println!("  wrote {}", out.display());
        }
    }

    /// Median pitch of each Supertonic voice (to label them male/female).
    #[test]
    #[ignore]
    fn supertonic_voices() {
        let dir = PathBuf::from(std::env::var("LOCALAPPDATA").unwrap()).join("com.kiwi.companion").join("models");
        let tts = load_supertonic(&dir.join(SUPERTONIC), 4).expect("tts");
        for sid in 0..tts.num_speakers() {
            let gc = GenerationConfig { sid, num_steps: 5, ..Default::default() };
            let a = tts.generate_with_config("Hello there, I am your study companion.", &gc, None::<fn(&[f32], f32) -> bool>).unwrap();
            let (x, sr) = (a.samples(), a.sample_rate() as usize);
            let win = sr / 20;
            let mut f0s = vec![];
            for frame in x.chunks(win) {
                if frame.len() < win || frame.iter().map(|v| v * v).sum::<f32>() / (win as f32) < 1e-4 { continue; }
                let (lo, hi) = (sr / 400, sr / 70);
                let mut best = (0.0f32, 0usize);
                for lag in lo..hi {
                    let c: f32 = (0..win - lag).map(|i| frame[i] * frame[i + lag]).sum();
                    if c > best.0 { best = (c, lag); }
                }
                if best.1 > 0 { f0s.push(sr as f32 / best.1 as f32); }
            }
            f0s.sort_by(|a, b| a.partial_cmp(b).unwrap());
            println!("sid {sid}: median F0 {:.0} Hz", f0s.get(f0s.len() / 2).copied().unwrap_or(0.0));
        }
    }

    /// Intelligibility check: transcribe the WAVs tts_compare wrote.
    #[test]
    #[ignore]
    fn tts_intelligibility() {
        let dir = PathBuf::from(std::env::var("LOCALAPPDATA").unwrap()).join("com.kiwi.companion").join("models");
        let m = load_models(&dir, "supertonic", 4).expect("models");
        for name in ["kitten-mini", "supertonic"] {
            let path = std::env::temp_dir().join(format!("kiwi-{name}.wav"));
            let Some(w) = sherpa_onnx::Wave::read(path.to_str().unwrap()) else { continue };
            let audio16 = resample(w.samples(), w.sample_rate() as u32, VAD_RATE);
            let st = m.asr.create_stream();
            st.accept_waveform(VAD_RATE as i32, &audio16);
            m.asr.decode(&st);
            println!("{name}: {:?}", st.get_result().unwrap().text);
        }
    }

    #[test]
    fn resamples_24k_to_48k() {
        let out = resample(&[0.0, 1.0, 0.0, 1.0], 24_000, 48_000);
        assert_eq!(out.len(), 8);
        assert!((out[1] - 0.5).abs() < 1e-6);
    }
}
