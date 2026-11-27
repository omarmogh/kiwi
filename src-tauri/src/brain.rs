//! Kiwi's brain: a free online model when the internet is there, a local
//! model served by Ollama on this PC when it isn't. Both stream sentences as
//! they form, so speech can start before the answer is finished.
//! Milestone 3 adds memory and the library behind the same `reply` shape.

use serde::Deserialize;
use serde_json::{json, Value};
use std::fmt;
use std::io::{BufRead, BufReader};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

const CHAT_URL: &str = "http://127.0.0.1:11434/api/chat";
const GENERATE_URL: &str = "http://127.0.0.1:11434/api/generate";
/// Remembered exchanges within one app run (real memory comes in Milestone 3).
const MAX_TURNS: usize = 8;

/// Free online providers (all speak the OpenAI chat format):
/// (id, chat completions URL, default model).
pub const PROVIDERS: [(&str, &str, &str); 3] = [
    ("gemini", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "gemini-flash-latest"),
    ("groq", "https://api.groq.com/openai/v1/chat/completions", "openai/gpt-oss-120b"),
    ("openrouter", "https://openrouter.ai/api/v1/chat/completions", "openrouter/free"),
];

/// Spare models per provider. Free tiers count each model separately, so
/// when one runs out the next one usually still has room.
const SPARE_MODELS: [(&str, &str); 3] = [
    ("gemini", "gemini-flash-lite-latest"),
    ("groq", "llama-3.3-70b-versatile"),
    ("groq", "openai/gpt-oss-20b"),
];

/// Groq's model that can look at pictures.
const GROQ_VISION: &str = "meta-llama/llama-4-scout-17b-16e-instruct";

pub fn provider(id: &str) -> Option<(&'static str, &'static str, &'static str)> {
    PROVIDERS.iter().copied().find(|p| p.0 == id)
}

/// Every model worth trying for a provider: the chosen (or default) one first.
pub fn models_for(id: &str, chosen: &str) -> Vec<String> {
    let mut out = Vec::new();
    let first = if chosen.trim().is_empty() { provider(id).map(|p| p.2).unwrap_or("") } else { chosen.trim() };
    if !first.is_empty() {
        out.push(first.to_string());
    }
    for (p, m) in SPARE_MODELS {
        if p == id && !out.iter().any(|x| x == m) {
            out.push(m.to_string());
        }
    }
    out
}

/// Short name for the chat window ("Gemini · gemini-flash-latest").
pub fn label(provider: &str, model: &str) -> String {
    let p = match provider {
        "gemini" => "Gemini",
        "groq" => "Groq",
        "openrouter" => "OpenRouter",
        _ => "On device",
    };
    format!("{p} · {model}")
}

// ---------------------------------------------------------------- resting models
//
// When a free limit runs out (or a key is refused, or the internet is gone),
// that model rests for a while and the next one in line answers instead. Shared
// by the voice and the chat window, so neither wastes time on a dead end.

static RESTING: Mutex<Vec<(String, Instant)>> = Mutex::new(Vec::new());

fn resting(key: &str) -> bool {
    let now = Instant::now();
    let mut r = RESTING.lock().unwrap();
    r.retain(|(_, t)| *t > now);
    r.iter().any(|(k, _)| k == key)
}

fn rest(key: String, d: Duration) {
    let mut r = RESTING.lock().unwrap();
    r.retain(|(k, _)| *k != key);
    r.push((key, Instant::now() + d));
}

/// Recent free-limit hits per model, so a passing per-minute limit only rests
/// it briefly and a model that keeps hitting it rests longer.
static STRIKES: Mutex<Vec<(String, Instant, u32)>> = Mutex::new(Vec::new());

/// How long a model rests after a 429: 1 minute, then 5, then 15 if it keeps
/// happening within 20 minutes (most free limits are per minute; a daily one
/// shows up as repeated hits).
fn limit_rest(model: &str) -> Duration {
    let now = Instant::now();
    let mut s = STRIKES.lock().unwrap();
    s.retain(|(_, t, _)| now.duration_since(*t) < Duration::from_secs(20 * 60));
    let n = match s.iter_mut().find(|(k, _, _)| k == model) {
        Some(e) => {
            e.1 = now;
            e.2 += 1;
            e.2
        }
        None => {
            s.push((model.to_string(), now, 1));
            1
        }
    };
    Duration::from_secs(match n {
        1 => 60,
        2 => 5 * 60,
        _ => 15 * 60,
    })
}

/// Forget all rests (a new key was saved, settings changed).
pub fn wake_all() {
    RESTING.lock().unwrap().clear();
    STRIKES.lock().unwrap().clear();
}

fn available(o: &Online) -> bool {
    !resting("net") && !resting(&o.provider) && !resting(&format!("{}/{}", o.provider, o.model))
}

#[derive(Debug)]
enum Fail {
    /// Free limit used up (429).
    Limit,
    /// Key refused.
    Auth,
    /// No connection to that provider.
    Net,
    /// Overloaded or down for a bit (5xx, "high demand").
    Busy,
    /// Connected, but no answer in time (queued when busy).
    Slow,
    /// This model can't use tools: ask it again without them.
    NoTools,
    Other(String),
}

impl fmt::Display for Fail {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Fail::Limit => write!(f, "the free limit is used up for now"),
            Fail::Auth => write!(f, "the API key was rejected"),
            Fail::Net => write!(f, "no connection"),
            Fail::Busy => write!(f, "too busy right now"),
            Fail::Slow => write!(f, "took too long to answer"),
            Fail::NoTools => write!(f, "can't use tools"),
            Fail::Other(m) => write!(f, "{m}"),
        }
    }
}

/// A few words on why a model gave up, for the chat's status line.
fn why_short(e: &Fail) -> &'static str {
    match e {
        Fail::Limit => "hit its free limit",
        Fail::Auth => "refused the key",
        Fail::Net => "didn't connect",
        Fail::Busy => "is busy",
        Fail::Slow => "is slow right now",
        _ => "had a problem",
    }
}

/// Puts a failed model (or its provider, or everything online) to rest.
fn rest_after(o: &Online, e: &Fail) {
    let model = format!("{}/{}", o.provider, o.model);
    match e {
        Fail::Limit => {
            let d = limit_rest(&model);
            rest(model, d)
        }
        Fail::Auth => rest(o.provider.clone(), Duration::from_secs(60 * 60)),
        // Only that provider: one being unreachable says nothing about the others.
        Fail::Net => rest(o.provider.clone(), Duration::from_secs(30)),
        Fail::Busy => rest(model, Duration::from_secs(3 * 60)),
        Fail::Slow => rest(model, Duration::from_secs(10 * 60)),
        Fail::NoTools => {}
        Fail::Other(_) => rest(model, Duration::from_secs(5 * 60)),
    }
}

const SYSTEM: &str = "You are Kiwi, a friendly parrot study companion for a medical student. \
Your words are spoken aloud, so answer in plain sentences: no markdown, lists, headings or emojis. \
Talk like a calm tutor in a real conversation: one or two short sentences, then stop and let the student talk. \
Give a longer explanation only when they ask for one. \
Do not end with a question unless the student asked you to quiz them. \
When the student tells you something they have memorized, do not trust it, students often mix things up: \
first state the true textbook fact in one sentence, then say whether they got it right. \
Simpler wording counts as right; a real factual error is wrong, and then name the exact mistake. \
The student's words reach you through speech recognition, which often mishears medical terms \
(for example corner or corn here for cornea). Work out the term they most likely meant. \
If you can't tell, ask which word they meant; never blame them for a mix-up that may be a mishearing. \
Never invent facts. If you are not sure a medical fact is correct, say so plainly instead of guessing.";

/// Small local models flatter the student unless they say the real fact
/// first, so a recited fact gets its answer started for them.
/// Reference passages given to the online model per turn.
const REF_PASSAGES: usize = 3;

const RECALL_LEAD: &str = "The true textbook fact is that";

const QUESTION_WORDS: [&str; 30] = [
    "what", "why", "how", "when", "where", "who", "which", "whats", "what's", "can", "could", "would",
    "should", "is", "are", "do", "does", "did", "explain", "tell", "describe", "define", "hey", "hi",
    "hello", "thanks", "thank", "okay", "ok", "quiz",
];

/// True when the student is reciting a fact rather than asking or chatting.
fn is_recall(text: &str) -> bool {
    let t = text.trim();
    if t.ends_with('?') || t.split_whitespace().count() < 5 {
        return false;
    }
    let first = t.split_whitespace().next().unwrap_or("").trim_matches(|c: char| !c.is_alphanumeric() && c != '\'');
    !QUESTION_WORDS.contains(&first.to_lowercase().as_str())
}

/// Gemma-family chat prompt for raw generation, ending with `lead` already
/// written as the start of Kiwi's turn.
fn gemma_prompt(system: &str, history: &[(String, String)], user: &str, lead: &str) -> String {
    let mut p = String::new();
    let mut first = true;
    let mut turn = |p: &mut String, u: &str| {
        p.push_str("<start_of_turn>user\n");
        if first {
            p.push_str(system);
            p.push('\n');
            first = false;
        }
        p.push_str(u);
        p.push_str("<end_of_turn>\n");
    };
    for (u, a) in history {
        turn(&mut p, u);
        p.push_str("<start_of_turn>model\n");
        p.push_str(a);
        p.push_str("<end_of_turn>\n");
    }
    turn(&mut p, user);
    p.push_str("<start_of_turn>model\n");
    p.push_str(lead);
    p
}

#[derive(Clone, PartialEq)]
pub struct Online {
    pub provider: String,
    pub model: String,
    pub key: String,
}

impl fmt::Debug for Online {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Online({} {}, key hidden)", self.provider, self.model)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct BrainConfig {
    /// Ollama model used offline.
    pub offline_model: String,
    /// Online models to try, best first; empty means offline only. When one
    /// runs out of free use, the next answers, and offline is the last resort.
    pub online: Vec<Online>,
    /// CPU threads for the local model server.
    pub threads: Option<i32>,
}

pub struct Brain {
    pub cfg: BrainConfig,
    history: Vec<(String, String)>,
}

impl Brain {
    pub fn new(cfg: BrainConfig) -> Self {
        Self { cfg, history: Vec::new() }
    }

    /// Swaps models but keeps the conversation.
    pub fn set_config(&mut self, cfg: BrainConfig) {
        self.cfg = cfg;
    }

    fn options(&self) -> Value {
        match self.cfg.threads {
            Some(n) => json!({ "num_thread": n }),
            None => json!({}),
        }
    }

    /// Ask the local server to load its model now, so an offline answer has no
    /// load delay. Skipped when online is set up, to keep RAM free.
    pub fn warm_up(&self) {
        if self.cfg.online.iter().any(available) {
            return;
        }
        let model = self.cfg.offline_model.clone();
        let options = self.options();
        thread::spawn(move || {
            let _ = ureq::post(GENERATE_URL)
                .timeout(Duration::from_secs(120))
                .send_json(json!({ "model": model, "prompt": "", "keep_alive": "30m", "options": options }));
        });
    }

    /// The Groq key, for its speech recognition and voice (separate free
    /// limits from its chat models), unless the key or the internet is down.
    pub fn groq(&self) -> Option<Online> {
        if resting("net") || resting("groq") {
            return None;
        }
        self.cfg.online.iter().find(|o| o.provider == "groq").cloned()
    }

    /// Streams the answer to `user`, calling `on_sentence` for each complete
    /// sentence as soon as it forms. Stops early when `cancelled()` turns true
    /// or `on_sentence` returns false. Online first; if that fails before any
    /// words were spoken, the local model answers instead.
    pub fn reply(
        &mut self,
        user: &str,
        cancelled: impl Fn() -> bool,
        mut on_sentence: impl FnMut(&str) -> bool,
    ) -> Result<(), String> {
        // Everyday commands ("set a timer for 10 minutes") need no model.
        if let Some(a) = crate::agent::quick(user, self.cfg.online.iter().any(available)) {
            eprintln!("brain: quick command");
            on_sentence(&a);
            self.history.push((user.to_string(), a));
            if self.history.len() > MAX_TURNS {
                self.history.remove(0);
            }
            return Ok(());
        }

        // Look the topic up in the student's references first. A follow-up
        // ("isn't that the lens?") also searches with the previous turn.
        let t = Instant::now();
        let mut hits = crate::library::search(user, REF_PASSAGES);
        if hits.is_empty() {
            if let Some((prev, _)) = self.history.last() {
                hits = crate::library::search(&format!("{prev} {user}"), REF_PASSAGES);
            }
        }
        let refs = crate::library::note(&hits);
        if !hits.is_empty() {
            eprintln!("brain: {} reference passages in {:.0}ms", hits.len(), t.elapsed().as_secs_f32() * 1000.0);
        }

        let system = format!("{SYSTEM}{}", crate::agent::prompt_note());
        let mut messages = vec![json!({ "role": "system", "content": system })];
        for (u, a) in &self.history {
            messages.push(json!({ "role": "user", "content": u }));
            messages.push(json!({ "role": "assistant", "content": a }));
        }
        if let Some(r) = &refs {
            messages.push(json!({ "role": "system", "content": r }));
        }
        messages.push(json!({ "role": "user", "content": user }));

        // Online answers arrive fast, so only offline replies are cut into
        // phrases early (that made speech choppy).
        let mut sp = Splitter::new(&mut on_sentence);
        let mut result = Err(String::new());
        if !self.cfg.online.is_empty() {
            let mut on_event = |e: Event| {
                if let Event::Action(a) = e {
                    eprintln!("voice: {a}");
                }
            };
            match run_agent(&self.cfg.online, &mut messages, true, false, &cancelled, &mut |p| sp.push(p), &mut on_event) {
                Ok(o) => {
                    eprintln!("brain: online {} answered in {:.1}s", o.model, t.elapsed().as_secs_f32());
                    result = Ok(());
                }
                Err(e) => {
                    eprintln!("brain: online failed ({e})");
                    sp.reset();
                }
            }
        }
        if result.is_err() && sp.emitted == 0 && !cancelled() {
            sp.reset();
            sp.eager = true;
            let model = &self.cfg.offline_model;
            result = if model.starts_with("medgemma") || model.starts_with("gemma") {
                let recall = is_recall(user);
                let lead = if recall { RECALL_LEAD } else { "Kiwi:" };
                // The small model gets fewer passages: each one adds prompt time.
                let asked = match crate::library::note(&hits[..hits.len().min(2)]) {
                    Some(r) => format!("{r}
Student: {user}"),
                    None => user.to_string(),
                };
                let prompt = gemma_prompt(SYSTEM, &self.history, &asked, lead);
                if recall {
                    sp.push(RECALL_LEAD);
                }
                stream_ollama_raw(model, self.options(), &prompt, &cancelled, &mut |p| sp.push(p))
            } else {
                stream_ollama(model, self.options(), &messages, &cancelled, &mut |p| sp.push(p))
            };
            if result.is_ok() {
                eprintln!("brain: offline {} answered in {:.1}s", self.cfg.offline_model, t.elapsed().as_secs_f32());
            }
        }
        if result.is_err() && sp.emitted > 0 {
            result = Ok(()); // cut off mid-answer: keep what was said
        }
        if !cancelled() {
            sp.finish();
        }

        let full = sp.full;
        if !full.trim().is_empty() {
            self.history.push((user.to_string(), full));
            if self.history.len() > MAX_TURNS {
                self.history.remove(0);
            }
        }
        result
    }
}

/// Collects streamed text and hands out speakable chunks.
struct Splitter<'a, F: FnMut(&str) -> bool> {
    on_sentence: &'a mut F,
    full: String,
    pending: String,
    emitted: usize,
    stopped: bool,
    /// Break the first chunk at a comma or phrase word to start talking sooner.
    eager: bool,
}

impl<'a, F: FnMut(&str) -> bool> Splitter<'a, F> {
    fn new(on_sentence: &'a mut F) -> Self {
        Self { on_sentence, full: String::new(), pending: String::new(), emitted: 0, stopped: false, eager: false }
    }

    /// Returns false once the listener asked to stop.
    fn push(&mut self, piece: &str) -> bool {
        if self.stopped {
            return false;
        }
        self.full.push_str(piece);
        self.pending.push_str(piece);
        while let Some(end) = sentence_end(&self.pending, self.eager && self.emitted == 0) {
            let sentence = clean(&self.pending.drain(..end).collect::<String>());
            if sentence.is_empty() {
                continue;
            }
            self.emitted += 1;
            if !(self.on_sentence)(&sentence) {
                self.stopped = true;
                return false;
            }
        }
        true
    }

    /// Drops text from a failed attempt that was never spoken.
    fn reset(&mut self) {
        if self.emitted == 0 {
            self.full.clear();
            self.pending.clear();
        }
    }

    fn finish(&mut self) {
        let rest = clean(&std::mem::take(&mut self.pending));
        if !self.stopped && !rest.is_empty() {
            self.emitted += 1;
            (self.on_sentence)(&rest);
        }
    }
}

/// Words Whisper should expect, so it spells medical terms right.
const WHISPER_PROMPT: &str = "A medical student talks with a tutor about anatomy, physiology, \
pathology and pharmacology: cornea, conjunctiva, sclera, ciliary body, aqueous humor, retina, \
ventricle, atrium, myocardium, glomerulus, nephron, bradykinin, angiotensin, aldosterone, \
hyperkalemia, hyponatremia, thrombocytopenia, warfarin, heparin, ACE inhibitors, beta blockers, \
diuretics, thiazides, Streptococcus pneumoniae, cranial nerve, vagus, hypothalamus, pituitary.";

/// Speech to text with Whisper large v3 turbo on Groq's free tier.
/// Orpheus voices on Groq (an open Apache-2.0 speech model).
pub const ORPHEUS_VOICES: [&str; 6] = ["autumn", "diana", "hannah", "austin", "daniel", "troy"];

/// Text to speech with Groq's Orpheus. Returns mono samples and their rate.
pub fn speak_groq(key: &str, text: &str, voice: &str) -> Result<(Vec<f32>, u32), String> {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(3))
        .timeout(Duration::from_secs(15))
        .build();
    let r = agent
        .post("https://api.groq.com/openai/v1/audio/speech")
        .set("Authorization", &format!("Bearer {key}"))
        .send_json(json!({
            "model": "canopylabs/orpheus-v1-english",
            "voice": voice,
            "input": text,
            "response_format": "wav",
        }))
        .map_err(|e| match e {
            ureq::Error::Status(401 | 403, _) => "the API key was rejected".to_string(),
            ureq::Error::Status(429, _) => "the free voice limit is used up for now".to_string(),
            ureq::Error::Status(c, r) => {
                let msg = r.into_string().unwrap_or_default();
                if msg.contains("terms") {
                    "its terms need accepting once at console.groq.com".to_string()
                } else {
                    format!("{c}: {}", msg.chars().take(200).collect::<String>())
                }
            }
            e => e.to_string(),
        })?;
    let mut buf = Vec::new();
    std::io::Read::read_to_end(&mut r.into_reader(), &mut buf).map_err(|e| e.to_string())?;
    read_wav(&buf).ok_or_else(|| "unreadable audio".to_string())
}

/// 16-bit PCM WAV to mono f32 samples and sample rate.
fn read_wav(b: &[u8]) -> Option<(Vec<f32>, u32)> {
    if b.len() < 12 || &b[0..4] != b"RIFF" || &b[8..12] != b"WAVE" {
        return None;
    }
    let u16_at = |i: usize| u16::from_le_bytes([b[i], b[i + 1]]);
    let u32_at = |i: usize| u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]);
    let (mut channels, mut rate, mut bits) = (0u16, 0u32, 0u16);
    let mut i = 12;
    while i + 8 <= b.len() {
        let id = &b[i..i + 4];
        let size = u32_at(i + 4) as usize;
        let body = i + 8;
        if id == b"fmt " && body + 16 <= b.len() {
            channels = u16_at(body + 2);
            rate = u32_at(body + 4);
            bits = u16_at(body + 14);
        } else if id == b"data" {
            if bits != 16 || channels == 0 {
                return None;
            }
            // Streamed WAVs may give a placeholder size: read to the end.
            let end = body.saturating_add(size).min(b.len());
            let frame = 2 * channels as usize;
            let samples = b[body..end]
                .chunks_exact(frame)
                .map(|f| i16::from_le_bytes([f[0], f[1]]) as f32 / 32768.0)
                .collect();
            return Some((samples, rate));
        }
        i = body.saturating_add(size + (size & 1));
    }
    None
}

pub fn transcribe_groq(key: &str, samples: &[f32], rate: u32) -> Result<String, String> {
    let wav = wav16(samples, rate);
    let boundary = "kiwiBoundary7MA4YWxkTrZu0gW";
    let mut body = Vec::with_capacity(wav.len() + 2048);
    let field = |body: &mut Vec<u8>, name: &str, value: &str| {
        body.extend_from_slice(
            format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n").as_bytes(),
        );
    };
    field(&mut body, "model", "whisper-large-v3-turbo");
    field(&mut body, "language", "en");
    field(&mut body, "temperature", "0");
    field(&mut body, "response_format", "json");
    field(&mut body, "prompt", WHISPER_PROMPT);
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"speech.wav\"\r\nContent-Type: audio/wav\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(&wav);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(3))
        .timeout(Duration::from_secs(10))
        .build();
    let resp = agent
        .post("https://api.groq.com/openai/v1/audio/transcriptions")
        .set("Authorization", &format!("Bearer {key}"))
        .set("Content-Type", &format!("multipart/form-data; boundary={boundary}"))
        .send_bytes(&body)
        .map_err(|e| match e {
            ureq::Error::Status(code, _) => format!("status {code}"),
            ureq::Error::Transport(t) => format!("no connection ({})", t.kind()),
        })?;
    let v: Value = resp.into_json().map_err(|e| e.to_string())?;
    Ok(v["text"].as_str().unwrap_or("").trim().to_string())
}

/// 16-bit mono WAV file bytes.
fn wav16(samples: &[f32], rate: u32) -> Vec<u8> {
    let data_len = (samples.len() * 2) as u32;
    let mut w = Vec::with_capacity(44 + data_len as usize);
    w.extend_from_slice(b"RIFF");
    w.extend_from_slice(&(36 + data_len).to_le_bytes());
    w.extend_from_slice(b"WAVEfmt ");
    w.extend_from_slice(&16u32.to_le_bytes());
    w.extend_from_slice(&1u16.to_le_bytes()); // PCM
    w.extend_from_slice(&1u16.to_le_bytes()); // mono
    w.extend_from_slice(&rate.to_le_bytes());
    w.extend_from_slice(&(rate * 2).to_le_bytes());
    w.extend_from_slice(&2u16.to_le_bytes());
    w.extend_from_slice(&16u16.to_le_bytes());
    w.extend_from_slice(b"data");
    w.extend_from_slice(&data_len.to_le_bytes());
    for &x in samples {
        w.extend_from_slice(&((x.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes());
    }
    w
}

/// One answer from a model: its text and any tools it wants run.
#[derive(Default, Debug)]
struct Turn {
    text: String,
    calls: Vec<Call>,
}

#[derive(Default, Debug, Clone)]
struct Call {
    id: String,
    name: String,
    args: String,
    /// Provider extras to send back untouched (Gemini's thought signatures).
    extra: Option<Value>,
}

/// Streams one answer from an OpenAI-style API, handing each piece of text to
/// `on_piece` (which returns false to stop). `spoken` keeps it quick.
fn stream_openai(
    o: &Online,
    messages: &[Value],
    tools: Option<&Value>,
    spoken: bool,
    cancelled: &dyn Fn() -> bool,
    on_piece: &mut dyn FnMut(&str) -> bool,
) -> Result<Turn, Fail> {
    let (_, url, _) = provider(&o.provider).ok_or(Fail::Other("unknown online provider".into()))?;
    let mut body = json!({
        "model": o.model,
        "messages": messages,
        "stream": true,
        "max_tokens": if spoken { 1024 } else { 4096 },
    });
    if o.provider == "gemini" || o.model.contains("gpt-oss") {
        body["reasoning_effort"] = json!(if spoken { "low" } else { "medium" });
    }
    if let Some(t) = tools {
        body["tools"] = t.clone();
        body["tool_choice"] = json!("auto");
    }
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(5))
        // Each read: a model that sends nothing for this long is stuck (Gemini
        // sometimes queues requests when busy), so the next model takes over.
        .timeout_read(Duration::from_secs(if spoken { 20 } else { 30 }))
        .build();
    let started = Instant::now();
    let resp = agent
        .post(url)
        .set("Authorization", &format!("Bearer {}", o.key))
        .send_json(body)
        .map_err(|e| match e {
            ureq::Error::Status(401 | 403, _) => Fail::Auth,
            ureq::Error::Status(429, _) => Fail::Limit,
            ureq::Error::Status(code, r) => {
                let msg = r.into_string().unwrap_or_default();
                let low = msg.to_lowercase();
                if low.contains("quota") || msg.contains("RESOURCE_EXHAUSTED") {
                    return Fail::Limit;
                }
                if tools.is_some() && matches!(code, 400 | 404 | 422) && (low.contains("tool") || low.contains("function")) {
                    eprintln!("brain: {} {code}: {}", o.provider, msg.chars().take(300).collect::<String>());
                    return Fail::NoTools;
                }
                if code >= 500 || low.contains("overloaded") || low.contains("unavailable") {
                    return Fail::Busy;
                }
                Fail::Other(format!("{code}: {}", msg.chars().take(200).collect::<String>()))
            }
            ureq::Error::Transport(t) => {
                eprintln!("brain: {} {} connection problem: {t}", o.provider, o.model);
                match t.kind() {
                    ureq::ErrorKind::Dns | ureq::ErrorKind::ConnectionFailed => Fail::Net,
                    _ => Fail::Slow, // reached it, but it never answered
                }
            }
        })?;

    eprintln!("brain: {} {} started answering after {:.1}s", o.provider, o.model, started.elapsed().as_secs_f32());
    let mut turn = Turn::default();
    for line in BufReader::new(resp.into_reader()).lines() {
        if cancelled() {
            return Ok(turn);
        }
        let line = line.map_err(|_| if turn.text.is_empty() && turn.calls.is_empty() { Fail::Slow } else { Fail::Net })?;
        match sse_piece(&line) {
            Err(e) => {
                let l = e.to_lowercase();
                return Err(if l.contains("rate") || l.contains("quota") || l.contains("limit") {
                    Fail::Limit
                } else if l.contains("overloaded") || l.contains("unavailable") || l.contains("demand") {
                    Fail::Busy
                } else {
                    Fail::Other(e)
                });
            }
            Ok(SseLine::Done) => break,
            Ok(SseLine::Skip) => {}
            Ok(SseLine::Text(piece)) => {
                turn.text.push_str(&piece);
                if !on_piece(&piece) {
                    break;
                }
            }
            Ok(SseLine::Calls(piece, calls)) => {
                if !piece.is_empty() {
                    turn.text.push_str(&piece);
                    on_piece(&piece);
                }
                for c in calls {
                    let idx = match c["index"].as_u64() {
                        Some(i) => i as usize,
                        None if c["function"]["name"].is_string() => turn.calls.len(),
                        None => turn.calls.len().saturating_sub(1),
                    };
                    while turn.calls.len() <= idx {
                        turn.calls.push(Call::default());
                    }
                    let call = &mut turn.calls[idx];
                    if let Some(id) = c["id"].as_str().filter(|x| !x.is_empty()) {
                        call.id = id.to_string();
                    }
                    if call.name.is_empty() {
                        if let Some(n) = c["function"]["name"].as_str() {
                            call.name = n.to_string();
                        }
                    }
                    match &c["function"]["arguments"] {
                        Value::String(a) => call.args.push_str(a),
                        v @ Value::Object(_) => call.args = v.to_string(),
                        _ => {}
                    }
                    if let Some(x) = c.get("extra_content") {
                        call.extra = Some(x.clone());
                    }
                }
            }
        }
    }
    turn.calls.retain(|c| !c.name.is_empty());
    if turn.text.trim().is_empty() && turn.calls.is_empty() && !cancelled() {
        return Err(Fail::Other("empty answer".into()));
    }
    Ok(turn)
}

/// Tries each online model in turn until one answers; one that fails rests
/// for a while (see `rest_after`) and the next takes over, so running out of
/// a free limit just means a different model answers. Returns who answered.
fn ask_online(
    cands: &[Online],
    messages: &[Value],
    tools: Option<&Value>,
    spoken: bool,
    cancelled: &dyn Fn() -> bool,
    on_piece: &mut dyn FnMut(&str) -> bool,
    on_status: &mut dyn FnMut(String),
) -> Result<(Online, Turn), String> {
    let mut last = String::from("no online model is free right now");
    let mut gave_up: Option<String> = None;
    for o in cands {
        if cancelled() {
            break;
        }
        if !available(o) {
            continue;
        }
        if let Some(g) = gave_up.take() {
            on_status(format!("{g}, asking {}…", label(&o.provider, &o.model)));
        }
        let mut pieces = 0usize;
        let r = {
            let mut f = |p: &str| {
                pieces += 1;
                on_piece(p)
            };
            let r = stream_openai(o, messages, tools, spoken, cancelled, &mut f);
            if matches!(r, Err(Fail::NoTools)) {
                eprintln!("brain: {} {} can't use tools, asking without", o.provider, o.model);
                stream_openai(o, messages, None, spoken, cancelled, &mut f)
            } else {
                r
            }
        };
        match r {
            Ok(t) => return Ok((o.clone(), t)),
            Err(e) => {
                eprintln!("brain: {} {} failed ({e}), trying the next model", o.provider, o.model);
                rest_after(o, &e);
                if pieces > 0 {
                    return Ok((o.clone(), Turn::default())); // cut off mid-answer: keep what came
                }
                let name = label(&o.provider, &o.model);
                gave_up = Some(format!("{} {}", name.split(" · ").next().unwrap_or(&name), why_short(&e)));
                last = e.to_string();
            }
        }
    }
    Err(last)
}

/// What the agent is up to, for the chat window.
pub enum Event {
    /// A passing status line ("Searching the web…").
    Status(String),
    /// Something Kiwi did ("Timer set · 10 minutes").
    Action(String),
}

/// The agent loop: the model answers or asks for tools; Kiwi runs them and
/// hands back the results, for a few rounds. `careful` starts true when the
/// turn has pictures, and turns true once a web page was read.
fn run_agent(
    cands: &[Online],
    messages: &mut Vec<Value>,
    spoken: bool,
    mut careful: bool,
    cancelled: &dyn Fn() -> bool,
    on_piece: &mut dyn FnMut(&str) -> bool,
    on_event: &mut dyn FnMut(Event),
) -> Result<Online, String> {
    const ROUNDS: usize = 6;
    let tools = crate::agent::tools();
    let mut order = cands.to_vec();
    let said = std::cell::Cell::new(false);
    let mut on_piece = |p: &str| {
        if !p.trim().is_empty() {
            said.set(true);
        }
        on_piece(p)
    };
    let on_piece: &mut dyn FnMut(&str) -> bool = &mut on_piece;
    let mut used: Option<Online> = None;
    for round in 0..ROUNDS {
        let with_tools = round + 1 < ROUNDS;
        let asked = ask_online(&order, messages, with_tools.then_some(&tools), spoken, cancelled, on_piece, &mut |s| {
            on_event(Event::Status(s))
        });
        let (o, turn) = match asked {
            Ok(x) => x,
            Err(e) => {
                return match used {
                    Some(o) => {
                        on_piece(&format!("(That's done, but I couldn't finish my reply: {e}.)"));
                        Ok(o)
                    }
                    None => Err(e),
                }
            }
        };
        used = Some(o.clone());
        if turn.calls.is_empty() || cancelled() {
            return Ok(o);
        }
        // The same model carries on, so its own conventions stay consistent.
        order.retain(|x| *x != o);
        order.insert(0, o.clone());
        if !turn.text.trim().is_empty() {
            on_piece("\n\n");
        }
        let calls: Vec<Value> = turn
            .calls
            .iter()
            .enumerate()
            .map(|(i, c)| {
                let id = if c.id.is_empty() { format!("call_{round}_{i}") } else { c.id.clone() };
                let args = if c.args.trim().is_empty() { "{}".to_string() } else { c.args.clone() };
                let mut v = json!({ "id": id, "type": "function", "function": { "name": c.name, "arguments": args } });
                if let Some(x) = &c.extra {
                    v["extra_content"] = x.clone();
                }
                v
            })
            .collect();
        let content = if turn.text.is_empty() { Value::Null } else { json!(turn.text) };
        messages.push(json!({ "role": "assistant", "content": content, "tool_calls": calls }));
        if spoken {
            crate::agent::avatar_state("executing");
        }
        for v in &calls {
            let name = v["function"]["name"].as_str().unwrap_or("");
            let args: Value = serde_json::from_str(v["function"]["arguments"].as_str().unwrap_or("{}")).unwrap_or(json!({}));
            on_event(Event::Status(crate::agent::doing(name, &args)));
            let out = crate::agent::run(name, &args, careful);
            eprintln!("agent: {name} -> {}", out.chip);
            if crate::agent::is_web(name) {
                careful = true;
            }
            on_event(Event::Action(out.chip));
            messages.push(json!({ "role": "tool", "tool_call_id": v["id"], "name": name, "content": out.content }));
        }
        if spoken {
            crate::agent::avatar_state(if said.get() { "speaking" } else { "thinking" });
        }
    }
    used.ok_or_else(|| "no answer".into())
}

// ---------------------------------------------------------------- chat window

const CHAT_SYSTEM: &str = "You are Kiwi, a friendly parrot study companion for a medical student, \
chatting in a small text window. Be accurate, clear and concise: lead with the answer, then only the \
detail that helps. Light markdown is fine (short lists, bold key terms, code blocks). \
When the student shares a picture (often a snip of their screen: a slide, a question, a figure), \
look at it carefully and explain or answer what they ask about it; if they ask nothing, explain what it shows. \
Never invent facts; if unsure, say so.";

#[derive(Clone, Debug, Deserialize)]
pub struct ChatMsg {
    pub role: String,
    pub text: String,
    /// Pictures as data URLs (data:image/png;base64,...).
    #[serde(default)]
    pub images: Vec<String>,
}

/// Online models for the chat window: the `pick`ed provider first ("auto"
/// keeps the usual order, "offline" uses none). With pictures, providers that
/// can see go first, and Groq switches to its vision model.
pub fn chat_candidates(all: &[Online], pick: &str, images: bool) -> Vec<Online> {
    if pick == "offline" {
        return Vec::new();
    }
    let mut order: Vec<String> = Vec::new();
    let seeing: &[&str] = if images { &["gemini", "groq", "openrouter"] } else { &[] };
    for p in provider(pick).map(|p| p.0).into_iter().chain(seeing.iter().copied()) {
        if !order.iter().any(|x| x == p) {
            order.push(p.to_string());
        }
    }
    for o in all {
        if !order.contains(&o.provider) {
            order.push(o.provider.clone());
        }
    }
    let mut out = Vec::new();
    for p in &order {
        if images && p == "groq" {
            if let Some(o) = all.iter().find(|o| o.provider == "groq") {
                out.push(Online { model: GROQ_VISION.into(), ..o.clone() });
            }
        } else {
            out.extend(all.iter().filter(|o| &o.provider == p).cloned());
        }
    }
    out
}

/// Answers the chat window, streaming text to `on_piece`. Online models first
/// (each falling back to the next), the local model last. Returns a label of
/// who answered.
pub fn chat(
    cands: &[Online],
    offline_model: &str,
    msgs: &[ChatMsg],
    cancelled: &dyn Fn() -> bool,
    on_piece: &mut dyn FnMut(&str) -> bool,
    on_event: &mut dyn FnMut(Event),
) -> Result<String, String> {
    let last_user = msgs.iter().rev().find(|m| m.role == "user").map(|m| m.text.as_str()).unwrap_or("");
    let refs = if last_user.trim().is_empty() {
        None
    } else {
        crate::library::note(&crate::library::search(last_user, REF_PASSAGES))
    };

    let system = format!("{CHAT_SYSTEM}{}", crate::agent::prompt_note());
    let mut messages = vec![json!({ "role": "system", "content": system })];
    if let Some(r) = &refs {
        messages.push(json!({ "role": "system", "content": r }));
    }
    for m in msgs {
        let role = if m.role == "user" { "user" } else { "assistant" };
        if m.images.is_empty() || role != "user" {
            messages.push(json!({ "role": role, "content": m.text }));
        } else {
            let text = if m.text.trim().is_empty() { "Explain this." } else { m.text.as_str() };
            let mut parts = vec![json!({ "type": "text", "text": text })];
            for url in &m.images {
                parts.push(json!({ "type": "image_url", "image_url": { "url": url } }));
            }
            messages.push(json!({ "role": "user", "content": parts }));
        }
    }

    let mut said = false;
    let mut piece = |p: &str| {
        said = true;
        on_piece(p)
    };
    let pictures = msgs.iter().any(|m| !m.images.is_empty());
    let mut why = String::new();
    if !cands.is_empty() {
        match run_agent(cands, &mut messages, false, pictures, cancelled, &mut piece, on_event) {
            Ok(o) => return Ok(label(&o.provider, &o.model)),
            Err(e) => why = e,
        }
    }
    if cancelled() {
        return Ok(String::new());
    }

    // On the device.
    on_event(Event::Status(if pictures {
        "No online model is free, so I'm reading the picture on this laptop. That can take a minute or two…".into()
    } else if cands.is_empty() {
        "Thinking on this laptop…".into()
    } else {
        "Online models are busy, so I'm answering on this laptop…".into()
    }));
    let options = json!({ "num_predict": 1024 });
    let gemma = offline_model.starts_with("medgemma") || offline_model.starts_with("gemma");
    let r = if pictures || !gemma {
        let mut local = vec![json!({ "role": "system", "content": CHAT_SYSTEM })];
        if let Some(r) = &refs {
            local.push(json!({ "role": "system", "content": r }));
        }
        for m in msgs {
            let role = if m.role == "user" { "user" } else { "assistant" };
            let images: Vec<&str> =
                m.images.iter().map(|u| u.split_once("base64,").map(|x| x.1).unwrap_or(u)).collect();
            let mut v = json!({ "role": role, "content": m.text });
            if !images.is_empty() {
                v["images"] = json!(images);
            }
            local.push(v);
        }
        stream_ollama(offline_model, options, &local, cancelled, &mut piece)
    } else {
        let mut p = String::new();
        for (i, m) in msgs.iter().enumerate() {
            let role = if m.role == "user" { "user" } else { "model" };
            p.push_str(&format!("<start_of_turn>{role}\n"));
            if i == 0 {
                p.push_str(CHAT_SYSTEM);
                p.push('\n');
                if let Some(r) = &refs {
                    p.push_str(r);
                    p.push('\n');
                }
            }
            p.push_str(&m.text);
            p.push_str("<end_of_turn>\n");
        }
        p.push_str("<start_of_turn>model\n");
        stream_ollama_raw(offline_model, options, &p, cancelled, &mut piece)
    };
    match r {
        Ok(()) if said => Ok(label("offline", offline_model)),
        Ok(()) => Err("the local model gave no answer".into()),
        Err(e) if said => {
            eprintln!("chat: offline cut off ({e})");
            Ok(label("offline", offline_model))
        }
        Err(e) if why.is_empty() => Err(e),
        Err(e) => Err(format!("{e} (online: {why})")),
    }
}

#[derive(Debug, PartialEq)]
enum SseLine {
    Text(String),
    /// Some text (maybe empty) and tool-call fragments.
    Calls(String, Vec<Value>),
    Skip,
    Done,
}

/// One line of an OpenAI-style server-sent event stream.
fn sse_piece(line: &str) -> Result<SseLine, String> {
    let Some(data) = line.strip_prefix("data:") else { return Ok(SseLine::Skip) };
    let data = data.trim();
    if data == "[DONE]" {
        return Ok(SseLine::Done);
    }
    let v: Value = serde_json::from_str(data).map_err(|e| e.to_string())?;
    if let Some(err) = v.get("error") {
        return Err(err["message"].as_str().unwrap_or("provider error").to_string());
    }
    let delta = &v["choices"][0]["delta"];
    let text = delta["content"].as_str().unwrap_or("").to_string();
    if let Some(calls) = delta["tool_calls"].as_array().filter(|c| !c.is_empty()) {
        return Ok(SseLine::Calls(text, calls.clone()));
    }
    match delta["content"].as_str() {
        Some(s) if !s.is_empty() => Ok(SseLine::Text(s.to_string())),
        _ => Ok(SseLine::Skip),
    }
}

fn stream_ollama(
    model: &str,
    options: Value,
    messages: &[Value],
    cancelled: &dyn Fn() -> bool,
    on_piece: &mut dyn FnMut(&str) -> bool,
) -> Result<(), String> {
    let mut body = json!({
        "model": model,
        "messages": messages,
        "stream": true,
        "keep_alive": "30m",
        "options": options,
    });
    if !model.contains("gemma") {
        body["think"] = json!(false);
    }
    let resp = ureq::post(CHAT_URL)
        .timeout(Duration::from_secs(180))
        .send_json(body)
        .map_err(|e| match e {
            ureq::Error::Status(code, r) => {
                format!("The model server answered {code}: {}", r.into_string().unwrap_or_default())
            }
            ureq::Error::Transport(_) => "I can't reach my brain. Is Ollama running?".into(),
        })?;

    for line in BufReader::new(resp.into_reader()).lines() {
        if cancelled() {
            break;
        }
        let line = line.map_err(|e| e.to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        let v: Value = serde_json::from_str(&line).map_err(|e| e.to_string())?;
        if let Some(err) = v.get("error").and_then(Value::as_str) {
            return Err(format!("Model error: {err}"));
        }
        if !on_piece(v["message"]["content"].as_str().unwrap_or("")) || v["done"].as_bool() == Some(true) {
            break;
        }
    }
    Ok(())
}

/// Raw generation with a hand-built prompt (lets Kiwi start the answer).
fn stream_ollama_raw(
    model: &str,
    mut options: Value,
    prompt: &str,
    cancelled: &dyn Fn() -> bool,
    on_piece: &mut dyn FnMut(&str) -> bool,
) -> Result<(), String> {
    options["stop"] = json!(["<end_of_turn>", "<start_of_turn>"]);
    if options.get("num_predict").is_none() {
        options["num_predict"] = json!(220);
    }
    let resp = ureq::post(GENERATE_URL)
        .timeout(Duration::from_secs(180))
        .send_json(json!({
            "model": model,
            "prompt": prompt,
            "raw": true,
            "stream": true,
            "keep_alive": "30m",
            "options": options,
        }))
        .map_err(|e| match e {
            ureq::Error::Status(code, r) => {
                format!("The model server answered {code}: {}", r.into_string().unwrap_or_default())
            }
            ureq::Error::Transport(_) => "I can't reach my brain. Is Ollama running?".into(),
        })?;

    let mut seen = String::new();
    for line in BufReader::new(resp.into_reader()).lines() {
        if cancelled() {
            break;
        }
        let line = line.map_err(|e| e.to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        let v: Value = serde_json::from_str(&line).map_err(|e| e.to_string())?;
        if let Some(err) = v.get("error").and_then(Value::as_str) {
            return Err(format!("Model error: {err}"));
        }
        let piece = v["response"].as_str().unwrap_or("");
        seen.push_str(piece);
        if seen.contains("<unused") {
            // The model began a hidden reasoning block: far too slow to speak.
            return Err("the model started thinking out loud".into());
        }
        if !on_piece(piece) || v["done"].as_bool() == Some(true) {
            break;
        }
    }
    Ok(())
}

/// Words a speaker naturally pauses before; the first chunk may end there.
const PHRASE_STARTS: [&str; 16] = [
    "and", "but", "or", "which", "that", "because", "so", "while", "when", "where", "to", "from",
    "with", "into", "by", "for",
];

/// Byte index just past the first speakable boundary, if there is one.
/// Short fragments ("Dr.", "e.g.") are not split off on their own.
/// For the `first` chunk of a reply, phrase breaks count too (a comma, or
/// before "which", "to", ...), so Kiwi starts talking sooner.
fn sentence_end(s: &str, first: bool) -> Option<usize> {
    let mut chars = s.char_indices().peekable();
    while let Some((i, c)) = chars.next() {
        if c == '\n' && i > 0 {
            return Some(i + 1);
        }
        let comma = first && c == ',';
        let min = if comma { 16 } else { 24 };
        if (matches!(c, '.' | '!' | '?' | ';' | ':') || comma) && i >= min {
            if let Some(&(j, next)) = chars.peek() {
                if next.is_whitespace() {
                    return Some(j + next.len_utf8());
                }
            }
        }
    }
    if first && s.len() >= 28 {
        // Split before a phrase word, once that word is complete.
        let mut start = 0;
        for (idx, word) in s.split_inclusive(char::is_whitespace).enumerate() {
            if idx > 0 && start >= 28 && word.ends_with(char::is_whitespace) {
                let w = word.trim().to_ascii_lowercase();
                if PHRASE_STARTS.contains(&w.as_str()) {
                    return Some(start);
                }
            }
            start += word.len();
        }
    }
    None
}

/// Strips markdown symbols and squeezes whitespace, for speech.
fn clean(s: &str) -> String {
    let no_marks: String = s
        .chars()
        .filter(|c| !matches!(c, '*' | '#' | '`' | '_' | '>' | '|'))
        .collect();
    no_marks.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_sentences() {
        let s = "The heart has four chambers. The left ventricle pumps";
        let end = sentence_end(s, false).unwrap();
        assert_eq!(&s[..end], "The heart has four chambers. ");
        assert_eq!(sentence_end("Dr. Smith said", false), None);
    }

    #[test]
    fn first_chunk_breaks_early() {
        let s = "The left ventricle pumps oxygenated blood out to the body";
        let end = sentence_end(s, true).unwrap();
        assert_eq!(&s[..end], "The left ventricle pumps oxygenated blood out ");
        assert_eq!(sentence_end(s, false), None);
        let c = "In heart failure, the ventricle";
        assert_eq!(&c[..sentence_end(c, true).unwrap()], "In heart failure, ");
        // An unfinished word might still grow ("to" -> "tonic"): wait.
        assert_eq!(sentence_end("The left ventricle pumps blood to", true), None);
    }

    #[test]
    fn cleans_markdown() {
        assert_eq!(clean("**Bold** and `code`\n- item"), "Bold and code - item");
    }

    #[test]
    fn reads_sse_lines() {
        let l = r#"data: {"choices":[{"delta":{"content":"Hi"}}]}"#;
        assert_eq!(sse_piece(l).unwrap(), SseLine::Text("Hi".into()));
        assert_eq!(sse_piece("data: [DONE]").unwrap(), SseLine::Done);
        assert_eq!(sse_piece(": keep-alive").unwrap(), SseLine::Skip);
        assert_eq!(sse_piece(r#"data: {"choices":[{"delta":{"role":"assistant"}}]}"#).unwrap(), SseLine::Skip);
        assert!(sse_piece(r#"data: {"error":{"message":"rate limited"}}"#).is_err());
        let t = r#"data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"set_timer","arguments":"{}"}}]}}]}"#;
        assert!(matches!(sse_piece(t).unwrap(), SseLine::Calls(s, c) if s.is_empty() && c.len() == 1));
    }

    #[test]
    fn splitter_streams_and_flushes() {
        let mut got = Vec::new();
        let mut f = |s: &str| {
            got.push(s.to_string());
            true
        };
        let mut sp = Splitter::new(&mut f);
        sp.eager = true;
        for piece in ["Wrong. The left ventricle receives ", "oxygenated blood. It pumps", " it out"] {
            sp.push(piece);
        }
        sp.finish();
        drop(sp);
        assert_eq!(got.last().unwrap(), "It pumps it out");
        assert_eq!(got.join(" "), "Wrong. The left ventricle receives oxygenated blood. It pumps it out");
    }

    #[test]
    fn spots_recited_facts() {
        assert!(is_recall("The vagus nerve is cranial nerve nine."));
        assert!(is_recall("So insulin comes from the alpha cells, right"));
        assert!(!is_recall("What does preload mean?"));
        assert!(!is_recall("Explain the RAAS system to me"));
        assert!(!is_recall("Hey Kiwi, how are you today"));
        assert!(!is_recall("Thanks."));
    }

    #[test]
    fn builds_gemma_prompt() {
        let h = vec![("hi".to_string(), "Hello!".to_string())];
        let p = gemma_prompt("SYS", &h, "q", "Kiwi:");
        assert_eq!(
            p,
            "<start_of_turn>user\nSYS\nhi<end_of_turn>\n<start_of_turn>model\nHello!<end_of_turn>\n\
             <start_of_turn>user\nq<end_of_turn>\n<start_of_turn>model\nKiwi:"
        );
    }

    #[test]
    fn reads_wav() {
        let pcm: Vec<i16> = vec![0, 16384, -16384, 32767];
        let mut w = b"RIFF    WAVEfmt ".to_vec();
        w.extend(16u32.to_le_bytes());
        w.extend(1u16.to_le_bytes()); // PCM
        w.extend(1u16.to_le_bytes()); // mono
        w.extend(24000u32.to_le_bytes());
        w.extend(48000u32.to_le_bytes());
        w.extend(2u16.to_le_bytes());
        w.extend(16u16.to_le_bytes());
        w.extend(b"data");
        w.extend(u32::MAX.to_le_bytes()); // streamed: unknown size
        for s in &pcm {
            w.extend(s.to_le_bytes());
        }
        let (samples, rate) = read_wav(&w).unwrap();
        assert_eq!(rate, 24000);
        assert_eq!(samples, vec![0.0, 0.5, -0.5, 32767.0 / 32768.0]);
        assert!(read_wav(b"nope").is_none());
    }

    #[test]
    fn orders_chat_models() {
        let o = |p: &str, m: &str| Online { provider: p.into(), model: m.into(), key: "k".into() };
        let all = vec![o("groq", "a"), o("groq", "b"), o("gemini", "g")];
        let ids = |v: Vec<Online>| v.into_iter().map(|x| format!("{}/{}", x.provider, x.model)).collect::<Vec<_>>();
        assert_eq!(ids(chat_candidates(&all, "auto", false)), ["groq/a", "groq/b", "gemini/g"]);
        assert_eq!(ids(chat_candidates(&all, "gemini", false)), ["gemini/g", "groq/a", "groq/b"]);
        assert_eq!(ids(chat_candidates(&all, "auto", true)), ["gemini/g".to_string(), format!("groq/{GROQ_VISION}")]);
        assert!(chat_candidates(&all, "offline", false).is_empty());
        assert_eq!(models_for("groq", ""), ["openai/gpt-oss-120b", "llama-3.3-70b-versatile", "openai/gpt-oss-20b"]);
    }

    #[test]
    fn tired_models_rest() {
        let a = Online { provider: "gemini".into(), model: "test-rest".into(), key: "k".into() };
        assert!(available(&a));
        rest_after(&a, &Fail::Limit);
        assert!(!available(&a));
        assert!(available(&Online { model: "other".into(), ..a.clone() }));
        wake_all();
        assert!(available(&a));
    }

    #[test]
    fn online_debug_hides_key() {
        let o = Online { provider: "groq".into(), model: "m".into(), key: "secret".into() };
        assert!(!format!("{o:?}").contains("secret"));
    }

    /// The conversation that went wrong, now with a reference library.
    /// Online (Groq key from the keyring) unless KIWI_OFFLINE is set.
    #[test]
    #[ignore]
    fn answers_from_references() {
        let db = std::env::temp_dir().join(format!("kiwi-ref-test-{}.db", std::process::id()));
        crate::library::test_db(&db, &[
            ("Clinical Anatomy of the Eye", 42, "The cornea is the main refracting surface of the eye, contributing about 43 of the eye's roughly 60 dioptres, because of the large difference in refractive index between air and the corneal surface. The crystalline lens adds about 15 to 20 dioptres and, unlike the cornea, can change its curvature during accommodation to focus on near objects."),
            ("Clinical Anatomy of the Eye", 57, "The conjunctiva is a thin, transparent mucous membrane that lines the inner surface of the eyelids (palpebral conjunctiva) and covers the anterior sclera (bulbar conjunctiva), stopping at the limbus. Its goblet cells secrete mucin for the tear film. It protects the eye and lubricates it, and has no refractive role."),
        ]);
        let online: Vec<Online> = std::env::var("KIWI_OFFLINE").is_err().then(|| Online {
            provider: "groq".into(),
            model: "openai/gpt-oss-120b".into(),
            key: keyring::Entry::new("com.kiwi.companion", "groq-api-key").unwrap().get_password().unwrap(),
        }).into_iter().collect();
        let mut b = Brain::new(BrainConfig { offline_model: "medgemma1.5".into(), online, threads: None });
        for q in ["The conjunctiva is important for refraction of light.", "Isn't that the job of the lens?"] {
            let mut out = String::new();
            let t = Instant::now();
            b.reply(q, || false, |s| {
                out.push_str(s);
                out.push(' ');
                true
            })
            .unwrap();
            println!("> {q}
  ({:.1}s) {out}", t.elapsed().as_secs_f32());
        }
        let _ = std::fs::remove_file(&db);
    }

    /// Lists the speech models the saved Groq key can use.
    #[test]
    #[ignore]
    fn groq_speech_models() {
        let key = keyring::Entry::new("com.kiwi.companion", "groq-api-key").unwrap().get_password().unwrap();
        let v: Value = ureq::get("https://api.groq.com/openai/v1/models")
            .set("Authorization", &format!("Bearer {key}"))
            .call()
            .unwrap()
            .into_json()
            .unwrap();
        for m in v["data"].as_array().unwrap() {
            let id = m["id"].as_str().unwrap_or("");
            if ["tts", "orpheus", "playai", "speech", "voice"].iter().any(|w| id.contains(w)) {
                println!("model {id} active={}", m["active"]);
            }
        }
    }

    /// One sentence through Groq's Orpheus speech model: latency, limits.
    #[test]
    #[ignore]
    fn groq_orpheus_tts() {
        let key = keyring::Entry::new("com.kiwi.companion", "groq-api-key").unwrap().get_password().unwrap();
        let voice = std::env::var("KIWI_TTS_VOICE").unwrap_or("tara".into());
        let t = Instant::now();
        let r = ureq::post("https://api.groq.com/openai/v1/audio/speech")
            .set("Authorization", &format!("Bearer {key}"))
            .send_json(json!({
                "model": "canopylabs/orpheus-v1-english",
                "voice": voice,
                "input": "The conjunctiva protects and lubricates the eye. The cornea does most of the focusing.",
                "response_format": "wav"
            }));
        match r {
            Ok(r) => {
                for h in r.headers_names() {
                    if h.contains("ratelimit") {
                        println!("{h}: {}", r.header(&h).unwrap_or(""));
                    }
                }
                let mut buf = Vec::new();
                std::io::Read::read_to_end(&mut r.into_reader(), &mut buf).unwrap();
                let out = std::env::temp_dir().join(format!("orpheus-{voice}.wav"));
                std::fs::write(&out, &buf).unwrap();
                println!("ok {} bytes in {:.2}s -> {}", buf.len(), t.elapsed().as_secs_f32(), out.display());
            }
            Err(ureq::Error::Status(c, r)) => println!("status {c}: {}", r.into_string().unwrap_or_default()),
            Err(e) => println!("error {e}"),
        }
    }
}