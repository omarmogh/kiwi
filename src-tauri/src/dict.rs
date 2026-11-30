//! Offline dictionary for Spotlight: Princeton's WordNet 3.0 (free, about
//! 10 MB), fetched once into the app's data folder and unpacked with the
//! tar.exe that ships with Windows. After that, lookups read the
//! sorted index files straight from disk: no network and nothing held in memory.

use serde::Serialize;
use std::{
    fs::File,
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Manager};

const URL: &str = "https://wordnetcode.princeton.edu/3.0/WNdb-3.0.tar.gz";
const POS: [(&str, &str); 4] = [("noun", "noun"), ("verb", "verb"), ("adj", "adjective"), ("adv", "adverb")];

/// Only one download at a time.
static FETCHING: Mutex<()> = Mutex::new(());

#[derive(Serialize)]
pub struct Sense {
    pos: &'static str,
    gloss: String,
    /// Other words for the same meaning.
    also: Vec<String>,
}

#[derive(Serialize)]
pub struct Entry {
    word: String,
    senses: Vec<Sense>,
}

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("dictionary"))
}

/// The unpacked `dict` folder, downloading it the first time.
fn ready(app: &AppHandle) -> Result<PathBuf, String> {
    let root = dir(app)?;
    let dict = root.join("dict");
    if dict.join("data.noun").exists() {
        return Ok(dict);
    }
    let _one = FETCHING.lock().unwrap();
    if dict.join("data.noun").exists() {
        return Ok(dict);
    }
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let tgz = root.join("wn.tar.gz");
    let resp = ureq::AgentBuilder::new()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .get(URL)
        .call()
        .map_err(|_| "The dictionary downloads once (10 MB) — connect to the internet and try again.".to_string())?;
    let mut bytes = Vec::new();
    resp.into_reader().take(40 << 20).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    std::fs::write(&tgz, &bytes).map_err(|e| e.to_string())?;
    let mut cmd = std::process::Command::new("tar");
    cmd.arg("-xzf").arg(&tgz).arg("-C").arg(&root);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // no console flash
    let ok = cmd.status().map(|s| s.success()).unwrap_or(false);
    let _ = std::fs::remove_file(&tgz);
    if !ok || !dict.join("data.noun").exists() {
        return Err("Couldn't unpack the dictionary.".into());
    }
    Ok(dict)
}

/// Binary search a sorted WordNet index file for the line about `key`.
fn index_line(path: &Path, key: &str) -> Option<String> {
    let mut f = File::open(path).ok()?;
    let (mut lo, mut hi) = (0u64, f.metadata().ok()?.len());
    let mut buf = String::new();
    // Narrow down by byte offset, then scan the last stretch line by line.
    while hi - lo > 4096 {
        let mid = (lo + hi) / 2;
        f.seek(SeekFrom::Start(mid)).ok()?;
        let mut r = BufReader::new(&f);
        buf.clear();
        r.read_line(&mut buf).ok()?; // the rest of a partial line
        buf.clear();
        if r.read_line(&mut buf).ok()? == 0 {
            hi = mid;
            continue;
        }
        let word = buf.split(' ').next().unwrap_or("");
        if buf.starts_with("  ") || word < key { lo = mid } else { hi = mid }
    }
    f.seek(SeekFrom::Start(lo)).ok()?;
    let r = BufReader::new(&f);
    for line in r.lines().skip(if lo > 0 { 1 } else { 0 }) {
        let line = line.ok()?;
        if line.starts_with("  ") {
            continue;
        }
        let word = line.split(' ').next().unwrap_or("");
        if word == key {
            return Some(line);
        }
        if word > key {
            break;
        }
    }
    None
}

/// One synset from a data file: its words and its gloss.
fn synset(data: &Path, offset: u64) -> Option<(Vec<String>, String)> {
    let mut f = File::open(data).ok()?;
    f.seek(SeekFrom::Start(offset)).ok()?;
    let mut line = String::new();
    BufReader::new(f).read_line(&mut line).ok()?;
    let (head, gloss) = line.split_once(" | ")?;
    let parts: Vec<&str> = head.split(' ').collect();
    let n = usize::from_str_radix(parts.get(3)?, 16).ok()?;
    let words = (0..n).filter_map(|i| parts.get(4 + i * 2)).map(|w| w.replace('_', " ")).map(|w| w.split('(').next().unwrap().to_string()).collect();
    Some((words, gloss.trim().to_string()))
}

/// "base form1 form2;" — irregular forms the suffix rules can't reach.
const IRREGULAR_VERBS: &str = "be was were been is am are;have has had;do does did done;go goes went gone;arise arose arisen;awake awoke awoken;bear bore borne born;beat beaten;become became;begin began begun;bend bent;bet;bind bound;bite bit bitten;bleed bled;blow blew blown;break broke broken;breed bred;bring brought;build built;burn burnt;buy bought;catch caught;choose chose chosen;cling clung;come came;cost;creep crept;cut;deal dealt;dig dug;draw drew drawn;dream dreamt;drink drank drunk;drive drove driven;eat ate eaten;fall fell fallen;feed fed;feel felt;fight fought;find found;flee fled;fly flew flown;forbid forbade forbidden;forget forgot forgotten;forgive forgave forgiven;freeze froze frozen;get got gotten;give gave given;grind ground;grow grew grown;hang hung;hear heard;hide hid hidden;hit;hold held;hurt;keep kept;kneel knelt;know knew known;lay laid;lead led;lean leant;leap leapt;learn learnt;leave left;lend lent;let;lie lay lain;light lit;lose lost;make made;mean meant;meet met;pay paid;prove proven;put;quit;read;ride rode ridden;ring rang rung;rise rose risen;run ran;say said;see saw seen;seek sought;sell sold;send sent;set;shake shook shaken;shed;shine shone;shoot shot;show shown;shrink shrank shrunk;shut;sing sang sung;sink sank sunk;sit sat;sleep slept;slide slid;speak spoke spoken;speed sped;spend spent;spin spun;spit spat;split;spread;spring sprang sprung;stand stood;steal stole stolen;stick stuck;sting stung;stink stank stunk;strike struck stricken;strive strove striven;swear swore sworn;sweep swept;swell swollen;swim swam swum;swing swung;take took taken;teach taught;tear tore torn;tell told;think thought;throw threw thrown;tread trod trodden;understand understood;wake woke woken;wear wore worn;weave wove woven;weep wept;win won;wind wound;withdraw withdrew withdrawn;write wrote written";
const IRREGULAR_NOUNS: &str = "child children;man men;woman women;person people;foot feet;tooth teeth;goose geese;mouse mice;louse lice;ox oxen;criterion criteria;phenomenon phenomena;datum data;bacterium bacteria;medium media;stratum strata;ovum ova;atrium atria;septum septa;foramen foramina;lumen lumina;vertebra vertebrae;larva larvae;alga algae;bursa bursae;fossa fossae;nucleus nuclei;bronchus bronchi;fungus fungi;stimulus stimuli;bacillus bacilli;embolus emboli;thrombus thrombi;villus villi;alveolus alveoli;ganglion ganglia;mitochondrion mitochondria;diagnosis diagnoses;analysis analyses;crisis crises;thesis theses;axis axes;index indices;matrix matrices;appendix appendices;apex apices;cortex cortices;calyx calyces;thorax thoraces;cervix cervices;corpus corpora;viscus viscera;leaf leaves;life lives;knife knives;wife wives;half halves;self selves;calf calves;wolf wolves";
const IRREGULAR_ADJS: &str = "good better best;bad worse worst;far further farther furthest farthest;little less least;many more most;much more most;well better best";

/// Base forms that an inflected word may come from ("ran" -> "run").
fn bases(dict: &Path, pos: &str, w: &str) -> Vec<String> {
    let mut out = vec![w.to_string()];
    if let Some(l) = index_line(&dict.join(format!("{pos}.exc")), w) {
        out.extend(l.split(' ').skip(1).map(str::to_string));
    }
    // The WNdb download has no .exc files, so the common irregulars live here.
    let table = match pos {
        "verb" => IRREGULAR_VERBS,
        "noun" => IRREGULAR_NOUNS,
        "adj" => IRREGULAR_ADJS,
        _ => "",
    };
    for entry in table.split(';') {
        let mut it = entry.split(' ').filter(|x| !x.is_empty());
        if let Some(base) = it.next() {
            if it.any(|f| f == w) {
                out.push(base.to_string());
            }
        }
    }
    let rules: &[(&str, &str)] = match pos {
        "noun" => &[("s", ""), ("ses", "s"), ("xes", "x"), ("zes", "z"), ("ches", "ch"), ("shes", "sh"), ("men", "man"), ("ies", "y")],
        "verb" => &[("s", ""), ("ies", "y"), ("es", "e"), ("es", ""), ("ed", "e"), ("ed", ""), ("ing", "e"), ("ing", "")],
        "adj" => &[("er", ""), ("est", ""), ("er", "e"), ("est", "e")],
        _ => &[],
    };
    for (end, to) in rules {
        if let Some(stem) = w.strip_suffix(end) {
            if !stem.is_empty() {
                out.push(format!("{stem}{to}"));
            }
        }
    }
    out.dedup();
    out
}

pub fn define(dict: &Path, word: &str) -> Option<Entry> {
    let w = word.trim().to_lowercase().split_whitespace().collect::<Vec<_>>().join("_");
    if w.is_empty() || w.len() > 60 {
        return None;
    }
    let mut senses = Vec::new();
    let mut found = None;
    for (pos, name) in POS {
        for base in bases(dict, pos, &w) {
            let Some(line) = index_line(&dict.join(format!("index.{pos}")), &base) else { continue };
            found.get_or_insert_with(|| base.replace('_', " "));
            let p: Vec<&str> = line.split(' ').collect();
            let ptrs: usize = p.get(3).and_then(|n| n.parse().ok()).unwrap_or(0);
            let offsets = p.iter().skip(6 + ptrs).filter_map(|o| o.parse::<u64>().ok());
            for o in offsets.take(4) {
                if let Some((words, gloss)) = synset(&dict.join(format!("data.{pos}")), o) {
                    let me = base.replace('_', " ");
                    let also = words.into_iter().filter(|x| !x.eq_ignore_ascii_case(&me)).take(4).collect();
                    senses.push(Sense { pos: name, gloss, also });
                }
            }
            break;
        }
    }
    Some(Entry { word: found?, senses })
}

/// Definitions of a word, or None when WordNet doesn't know it.
#[tauri::command]
pub async fn dict_define(app: AppHandle, word: String) -> Result<Option<Entry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dict = ready(&app)?;
        Ok(define(&dict, &word))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    /// Runs against the downloaded WordNet when it's there (skips otherwise).
    #[test]
    fn looks_up_words() {
        let Some(d) = std::env::var_os("LOCALAPPDATA")
            .map(|p| std::path::PathBuf::from(p).join("com.kiwi.companion.dev/dictionary/dict"))
            .filter(|d| d.join("data.noun").exists())
        else {
            return;
        };
        for w in ["ran", "kidneys", "Nephron", "better", "abandon", "zymurgy"] {
            let e = super::define(&d, w).unwrap_or_else(|| panic!("no entry for {w}"));
            assert!(!e.senses.is_empty(), "{w}");
            println!("{w} -> {} | {} {}", e.word, e.senses[0].pos, e.senses[0].gloss);
        }
        assert!(super::define(&d, "qwxzv").is_none());
    }
}
