//! Reading display settings: the JSON clients draw from, the scene library
//! and the sun's position.

use of_model::display::{Display, ENVIRONMENTS, LightKind, default_lights, scenes};
use of_model::sun::{self, LocalTime, parse_time};
use of_protocol::RpcError;
use schemars::JsonSchema;
use serde::Deserialize;
use serde_json::{Value, json};

use super::{args, edits::WalkKey};

type R = Result<Value, RpcError>;

#[derive(Deserialize, JsonSchema)]
pub struct GetDisplay {
    /// Include the PNG thumbnails of 3D views and snapshots.
    #[serde(default)]
    pub thumbnails: bool,
}

#[derive(Deserialize, JsonSchema)]
pub struct SunAt {
    /// Degrees, north positive.
    pub latitude: f64,
    /// Degrees, east positive.
    pub longitude: f64,
    /// Local date and time, `YYYY-MM-DDTHH:MM`.
    pub time: String,
    /// Hours from UTC, daylight saving included.
    #[serde(default)]
    pub utc_offset: f64,
}

#[derive(Deserialize, JsonSchema)]
pub struct SunPath {
    /// Degrees, north positive.
    pub latitude: f64,
    /// Degrees, east positive.
    pub longitude: f64,
    /// Local date, `YYYY-MM-DD`.
    pub date: String,
    /// Hours from UTC, daylight saving included.
    #[serde(default)]
    pub utc_offset: f64,
    /// First sample's local time, `HH:MM`; midnight when omitted.
    #[serde(default)]
    pub from: Option<String>,
    /// Samples stop at this local time, `HH:MM`; 23:59 when omitted.
    #[serde(default)]
    pub to: Option<String>,
    /// Minutes between samples, 1 to 240; 30 when omitted.
    #[serde(default)]
    pub step: Option<u32>,
}

/// The display settings with every default filled in: the lights in use, the
/// sun lights' direction, walks as `{time, pose}` keys and null for what
/// isn't set.
pub fn view(d: &Display) -> Value {
    let lights: Vec<Value> = d
        .effective_lights()
        .iter()
        .map(|l| {
            let mut v = json!(l);
            if let LightKind::Sun {
                latitude,
                longitude,
                time,
                utc_offset,
            } = &l.kind
                && let Ok(t) = parse_time(time)
            {
                let (elevation, _) = sun::position(*latitude, *longitude, t, *utc_offset);
                v["elevation"] = json!(elevation);
                v["direction"] = json!(sun::direction(*latitude, *longitude, t, *utc_offset));
            }
            v
        })
        .collect();
    let walks: Vec<Value> = d
        .walks
        .iter()
        .map(|w| {
            let keys: Vec<WalkKey> = w
                .keys
                .iter()
                .map(|(time, pose)| WalkKey {
                    time: *time,
                    pose: pose.clone(),
                })
                .collect();
            json!({ "name": w.name, "keys": keys })
        })
        .collect();
    json!({
        "scene": d.scene,
        "lights": lights,
        "lights_edited": d.lights_edited || !d.lights.is_empty(),
        "cameras": d.cameras,
        "named_views": d.named_views,
        "views3d": d.views3d,
        "snapshots": d.snapshots,
        "walks": walks,
        "section": d.section,
        "hidden_types": d.hidden_types,
        "tangent_edges": d.tangent_edges,
        "style": d.style,
        "body_styles": d.body_styles,
        "front": d.front,
        "render": d.render,
        "realistic": d.realistic,
        "cartoon": d.cartoon,
        "perspective": d.perspective,
        "viewports": d.viewports,
        "model_break": d.model_break,
    })
}

/// Answer a method that only reads, or `None`. `view` is the open document's
/// display.
pub fn answer(method: &str, params: &Value, view: impl FnOnce() -> Value) -> Option<R> {
    let params = params.clone();
    Some(match method {
        "display.get" => args(params).map(|p: GetDisplay| {
            let mut v = view();
            if !p.thumbnails {
                for list in ["views3d", "snapshots"] {
                    for item in v[list].as_array_mut().into_iter().flatten() {
                        item.as_object_mut().unwrap().remove("thumbnail");
                    }
                }
            }
            json!({ "display": v })
        }),
        "display.scene.library" => Ok(json!({
            "scenes": scenes(),
            "environments": ENVIRONMENTS,
            "default_lights": default_lights(),
        })),
        "display.sun" => args(params).and_then(sun_at),
        "display.sun.path" => args(params).and_then(sun_path),
        _ => return None,
    })
}

fn sample(p: (f64, f64, f64), t: LocalTime) -> Value {
    let (elevation, azimuth) = sun::position(p.0, p.1, t, p.2);
    json!({
        "elevation": elevation,
        "azimuth": azimuth,
        "direction": sun::direction(p.0, p.1, t, p.2),
    })
}

fn sun_at(p: SunAt) -> R {
    sun::check_place(p.latitude, p.longitude, p.utc_offset).map_err(RpcError::params)?;
    let t = parse_time(&p.time).map_err(RpcError::params)?;
    Ok(sample((p.latitude, p.longitude, p.utc_offset), t))
}

fn sun_path(p: SunPath) -> R {
    sun::check_place(p.latitude, p.longitude, p.utc_offset).map_err(RpcError::params)?;
    let step = p.step.unwrap_or(30);
    if !(1..=240).contains(&step) {
        return Err(RpcError::params("step must be between 1 and 240 minutes"));
    }
    let minute = |clock: Option<&str>, default: &str| {
        parse_time(&format!("{}T{}", p.date, clock.unwrap_or(default)))
            .map(|t| t.hour * 60 + t.minute)
            .map_err(RpcError::params)
    };
    let from = minute(p.from.as_deref(), "00:00")?;
    let to = minute(p.to.as_deref(), "23:59")?;
    if to < from {
        return Err(RpcError::params("`to` must not be before `from`"));
    }
    let day = parse_time(&format!("{}T00:00", p.date)).map_err(RpcError::params)?;
    let at = |m: u32| LocalTime {
        hour: m / 60,
        minute: m % 60,
        ..day
    };
    let stamp = |m: u32| format!("{}T{:02}:{:02}", p.date, m / 60, m % 60);
    let place = (p.latitude, p.longitude, p.utc_offset);
    let samples: Vec<Value> = (from..=to)
        .step_by(step as usize)
        .map(|m| {
            let mut v = sample(place, at(m));
            v["time"] = json!(stamp(m));
            v
        })
        .collect();
    let up: Vec<bool> = (0..1440)
        .map(|m| sun::position(place.0, place.1, at(m), place.2).0 > 0.0)
        .collect();
    let turns = |to: bool| {
        (1..1440)
            .find(|m| up[*m] == to && up[*m - 1] != to)
            .map(|m| stamp(m as u32))
    };
    Ok(json!({
        "samples": samples,
        "sunrise": turns(true),
        "sunset": turns(false),
        "daylight_minutes": up.iter().filter(|u| **u).count(),
    }))
}
