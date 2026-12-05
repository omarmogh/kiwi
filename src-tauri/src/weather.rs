//! Weather for the city set in Settings, from Open-Meteo (free, no key, no
//! account). Only the city (its name, or for a city picked from Kiwiti's list
//! its map position) leaves the computer; no IP lookup. Results
//! are kept for 20 minutes; offline it simply returns nothing.

use serde::Serialize;
use serde_json::Value;
use std::{sync::Mutex, time::Duration};
use tauri::Manager;

const FRESH_MS: i64 = 20 * 60_000;

#[derive(Clone, Serialize)]
pub struct Weather {
    city: String,
    temp: f64,
    high: f64,
    low: f64,
    icon: &'static str,
    text: &'static str,
}

/// (city asked for, when, answer)
static CACHE: Mutex<Option<(String, i64, Weather)>> = Mutex::new(None);

fn get(url: &str) -> Result<Value, String> {
    ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(8))
        .build()
        .get(url)
        .call()
        .map_err(|_| "offline".to_string())?
        .into_json()
        .map_err(|e| e.to_string())
}

fn enc(s: &str) -> String {
    s.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-_.".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

/// WMO weather code as an emoji and a word or two.
fn describe(code: i64, day: bool) -> (&'static str, &'static str) {
    match code {
        0 => (if day { "☀️" } else { "🌙" }, "Clear"),
        1 | 2 => (if day { "🌤️" } else { "☁️" }, "Partly cloudy"),
        3 => ("☁️", "Cloudy"),
        45 | 48 => ("🌫️", "Fog"),
        51..=57 => ("🌦️", "Drizzle"),
        61..=67 | 80..=82 => ("🌧️", "Rain"),
        71..=77 | 85 | 86 => ("🌨️", "Snow"),
        95..=99 => ("⛈️", "Thunderstorm"),
        _ => ("🌡️", "—"),
    }
}

static PLACES: Mutex<Vec<(String, f64, f64)>> = Mutex::new(Vec::new());

/// Latitude and longitude of a city (looked up online once, then remembered).
pub fn coords(city: &str) -> Option<(f64, f64)> {
    let key = city.trim().to_lowercase();
    if key.is_empty() {
        return None;
    }
    if let Some(&(_, a, b)) = PLACES.lock().unwrap().iter().find(|p| p.0 == key) {
        return (!a.is_nan()).then_some((a, b)); // NaN: not found (or offline) this session
    }
    let found = get(&format!("https://geocoding-api.open-meteo.com/v1/search?count=1&name={}", enc(city)))
        .ok()
        .and_then(|geo| Some((geo["results"].get(0)?["latitude"].as_f64()?, geo["results"].get(0)?["longitude"].as_f64()?)));
    let (lat, lon) = found.unwrap_or((f64::NAN, f64::NAN));
    PLACES.lock().unwrap().push((key, lat, lon));
    found
}

/// The weather at a picked place (`at`), or at a typed city looked up first.
fn fetch(city: &str, at: Option<(f64, f64)>) -> Result<Weather, String> {
    let (name, lat, lon) = match at {
        Some((lat, lon)) => (city.to_string(), lat, lon),
        None => {
            let geo = get(&format!("https://geocoding-api.open-meteo.com/v1/search?count=1&name={}", enc(city)))?;
            let place = geo["results"].get(0).ok_or_else(|| format!("can't find \"{city}\""))?;
            let name = place["name"].as_str().unwrap_or(city).to_string();
            (name, place["latitude"].as_f64().unwrap_or(0.0), place["longitude"].as_f64().unwrap_or(0.0))
        }
    };
    let w = get(&format!(
        "https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min&forecast_days=1&timezone=auto"
    ))?;
    let cur = &w["current"];
    let (icon, text) = describe(cur["weather_code"].as_i64().unwrap_or(-1), cur["is_day"].as_i64() != Some(0));
    Ok(Weather {
        city: name,
        temp: cur["temperature_2m"].as_f64().unwrap_or(0.0),
        high: w["daily"]["temperature_2m_max"][0].as_f64().unwrap_or(0.0),
        low: w["daily"]["temperature_2m_min"][0].as_f64().unwrap_or(0.0),
        icon,
        text,
    })
}

/// None when no city is set; an error when offline or the city is unknown.
#[tauri::command]
pub async fn weather_now(app: tauri::AppHandle, city: String) -> Result<Option<Weather>, String> {
    let place = app.state::<crate::AppState>().settings.lock().unwrap().place.clone();
    let at = place.as_ref().map(|p| (p.lat, p.lon));
    let city = place.map_or_else(|| city.trim().to_string(), |p| p.city);
    if city.is_empty() {
        return Ok(None);
    }
    let now = crate::sys::now_ms();
    if let Some((c, at, w)) = CACHE.lock().unwrap().as_ref() {
        if c.eq_ignore_ascii_case(&city) && now - at < FRESH_MS {
            return Ok(Some(w.clone()));
        }
    }
    let w = tauri::async_runtime::spawn_blocking({
        let city = city.clone();
        move || fetch(&city, at)
    })
    .await
    .map_err(|e| e.to_string())??;
    *CACHE.lock().unwrap() = Some((city, now, w.clone()));
    Ok(Some(w))
}
