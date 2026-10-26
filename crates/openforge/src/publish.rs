//! `publish.*` methods: 3D PDF templates and publishing a part or assembly
//! as a 3D PDF. Publishing reads the document and never changes it; it
//! reports progress and can be cancelled.

use std::path::{Path, PathBuf};

use of_drawing::formats::Fields;
use of_drawing::image;
use of_drawing::pdf::Attachment;
use of_drawing::publish::{self, Model3d, Publication, Template3d};
use of_drawing::standard::Standard;
use of_model::progress;
use of_protocol::{ErrorCode, RpcError};
use schemars::JsonSchema;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use crate::session::Session;

type R = Result<Value, RpcError>;

fn args<T: DeserializeOwned>(params: Value) -> Result<T, RpcError> {
    let params = if params.is_null() { json!({}) } else { params };
    serde_json::from_value(params).map_err(|e| RpcError::params(e.to_string()))
}

fn fail(e: impl std::fmt::Display) -> RpcError {
    let e = e.to_string();
    if e == progress::CANCELLED {
        RpcError::coded(ErrorCode::Cancelled, "publishing was cancelled")
    } else {
        RpcError::failed(e)
    }
}

#[derive(Deserialize, JsonSchema)]
pub struct TemplatePath {
    /// A `.oft3d` file.
    pub path: PathBuf,
}

#[derive(Deserialize, JsonSchema)]
pub struct SaveTemplate {
    /// Where to write the `.oft3d` file.
    pub path: PathBuf,
    pub template: Template3d,
}

#[derive(Deserialize, JsonSchema)]
pub struct PublishPdf {
    /// The `.pdf` file to write.
    pub path: PathBuf,
    /// A built-in template's name ("Model and BOM", "Model, views and
    /// notes") or a `.oft3d` file; the first built-in when omitted.
    #[serde(default)]
    pub template: Option<String>,
    /// A template given in full, as the template editor holds it, instead.
    #[serde(default)]
    pub template_data: Option<Template3d>,
    /// 3D view IDs in page order; the views marked for publishing when
    /// omitted, or front, top and isometric when there are none.
    #[serde(default)]
    pub views: Option<Vec<u32>>,
    /// Notes, one paragraph each.
    #[serde(default)]
    pub notes: Vec<String>,
    /// Document title; the file name when omitted.
    #[serde(default)]
    pub title: Option<String>,
    /// Attach the model as a STEP AP242 file with its PMI.
    #[serde(default)]
    pub attach_step: bool,
    /// A picture of the opening view (PNG or JPEG, base64) for readers that
    /// don't show 3D; a drawn one is made when omitted.
    #[serde(default)]
    pub poster: Option<String>,
}

/// Templates every document can use.
pub fn templates() -> Value {
    json!({
        "templates": publish::BUILTIN
            .iter()
            .map(|n| json!({ "name": n, "template": publish::builtin(n) }))
            .collect::<Vec<_>>(),
    })
}

/// `publish.template.*` methods, which need no document.
pub fn template_request(method: &str, params: Value) -> R {
    match method {
        "publish.templates" => Ok(templates()),
        "publish.template.read" => {
            let p: TemplatePath = args(params)?;
            let text = std::fs::read_to_string(&p.path)
                .map_err(|e| fail(format!("could not open {}: {e}", p.path.display())))?;
            let t = publish::read_template(&text).map_err(fail)?;
            Ok(json!({ "template": t, "path": p.path }))
        }
        "publish.template.save" => {
            let p: SaveTemplate = args(params)?;
            let text = publish::write_template(&p.template).map_err(RpcError::params)?;
            std::fs::write(&p.path, text)
                .map_err(|e| fail(format!("could not write {}: {e}", p.path.display())))?;
            Ok(json!({ "path": p.path }))
        }
        _ => Err(RpcError::new(
            RpcError::METHOD_NOT_FOUND,
            format!("unknown method {method}"),
        )),
    }
}

/// The template a request names, resolved relative to `base`.
fn template_of(p: &PublishPdf, base: Option<&Path>) -> Result<Template3d, RpcError> {
    if let Some(t) = &p.template_data {
        t.validate().map_err(RpcError::params)?;
        return Ok(t.clone());
    }
    let name = p.template.as_deref().unwrap_or(publish::BUILTIN[0]);
    if let Some(t) = publish::builtin(name) {
        return Ok(t);
    }
    let path = match base {
        Some(b) if Path::new(name).is_relative() => b.join(name),
        _ => PathBuf::from(name),
    };
    let text = std::fs::read_to_string(&path).map_err(|e| {
        RpcError::params(format!(
            "{name} is neither a built-in template nor a readable .oft3d file: {e}"
        ))
    })?;
    publish::read_template(&text).map_err(RpcError::params)
}

fn poster_of(p: &PublishPdf) -> Result<Option<image::Image>, RpcError> {
    p.poster
        .as_deref()
        .map(|b64| image::decode_base64(b64).map_err(|e| RpcError::params(format!("poster: {e}"))))
        .transpose()
}

/// A temporary STEP file's bytes, written by `write`.
fn step_bytes(
    stem: &str,
    write: impl FnOnce(&Path) -> Result<(), RpcError>,
) -> Result<Attachment, RpcError> {
    let path = std::env::temp_dir().join(format!(
        "openforge-publish-{}-{}.step",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    ));
    let written = write(&path);
    let data = std::fs::read(&path);
    let _ = std::fs::remove_file(&path);
    written?;
    Ok(Attachment {
        name: format!("{stem}.step"),
        data: data.map_err(fail)?,
        mime: "model/step".into(),
        description: "The model as STEP AP242 with its PMI".into(),
    })
}

/// Write the PDF and describe what went in.
fn finish(p: &PublishPdf, t: &Template3d, publication: &Publication) -> R {
    progress::report(0.85, "Writing the PDF");
    if progress::cancelled() {
        return Err(fail(progress::CANCELLED));
    }
    let bytes = publish::write(t, publication, &Standard::iso()).map_err(fail)?;
    std::fs::write(&p.path, &bytes)
        .map_err(|e| fail(format!("could not write {}: {e}", p.path.display())))?;
    let m = &publication.model;
    Ok(json!({
        "path": p.path,
        "bytes": bytes.len(),
        "template": t.name,
        "views": m.views.iter().map(|v| &v.name).collect::<Vec<_>>(),
        "annotations": m.annotations,
        "triangles": m.scene.meshes.iter().map(|x| x.triangles.len()).sum::<usize>(),
        "attachments": publication.attachments.iter().map(|a| &a.name).collect::<Vec<_>>(),
        "skipped": m.skipped,
    }))
}

fn stem(path: Option<&Path>, fallback: &str) -> String {
    path.and_then(|p| p.file_stem())
        .and_then(|s| s.to_str())
        .unwrap_or(fallback)
        .to_string()
}

fn check_path(p: &PublishPdf) -> Result<(), RpcError> {
    if !p
        .path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
    {
        return Err(RpcError::params("publish to a .pdf file"));
    }
    Ok(())
}

impl Session {
    /// `publish.pdf` for the open part.
    pub(crate) fn publish_request(&mut self, method: &str, params: Value) -> R {
        if method != "publish.pdf" {
            return template_request(method, params);
        }
        let p: PublishPdf = args(params)?;
        check_path(&p)?;
        let base = self.path().and_then(|f| f.parent()).map(Path::to_path_buf);
        let template = template_of(&p, base.as_deref())?;
        let poster = poster_of(&p)?;
        progress::report(0.0, "Rebuilding");
        self.model_mut().rebuild();
        let model = self.model();
        if model
            .statuses()
            .iter()
            .any(|s| !s.rolled_back && !s.suppressed && s.error.is_some())
        {
            return Err(fail("resolve feature errors before publishing"));
        }
        progress::report(0.1, "Tessellating");
        let doc = &model.doc;
        let state = model.state();
        let m: Model3d =
            publish::part_model(doc, state, p.views.as_deref()).map_err(RpcError::params)?;
        progress::report(0.6, "Laying out the page");
        let name = stem(self.path(), "Part");
        let properties: std::collections::BTreeMap<String, String> =
            of_model::properties::effective(doc)
                .into_iter()
                .map(|(k, v)| {
                    let value = of_model::properties::evaluate(doc, state, &v.value);
                    (k, value)
                })
                .collect();
        let mass = of_model::measure::mass_properties(doc, state).ok();
        let material = mass
            .as_ref()
            .and_then(|m| m.material.clone())
            .unwrap_or_default();
        let bom = vec![of_assembly::bom::BomRow {
            item: "1".into(),
            level: 0,
            quantity: 1,
            part_number: properties
                .get("PartNo")
                .filter(|s| !s.is_empty())
                .cloned()
                .unwrap_or_else(|| name.clone()),
            description: properties.get("Description").cloned().unwrap_or_default(),
            configuration: doc.configurations.active().name.clone(),
            file: self
                .path()
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_default(),
            assembly: false,
            material: material.clone(),
            mass: mass.as_ref().map(|m| m.mass),
            properties: properties.clone(),
            components: vec![],
        }];
        let publication = Publication {
            title: p.title.clone().unwrap_or_else(|| name.clone()),
            model: m,
            bom,
            notes: p.notes.clone(),
            fields: Fields {
                model: properties.clone(),
                file_name: name.clone(),
                material,
                mass: mass
                    .as_ref()
                    .map(|m| format!("{:.3} kg", m.mass))
                    .unwrap_or_default(),
                sheet: 1,
                sheets: 1,
                scale: "1:1".into(),
                ..Default::default()
            },
            properties,
            poster,
            attachments: Vec::new(),
        };
        let mut publication = publication;
        if p.attach_step {
            progress::report(0.7, "Writing STEP");
            publication.attachments.push(step_bytes(&name, |path| {
                self.handle("export", json!({ "path": path, "pmi": true }))
                    .map(drop)
            })?);
        }
        finish(&p, &template, &publication)
    }
}

impl crate::asm::AsmSession {
    /// `publish.pdf` for the open assembly.
    pub(crate) fn publish(&mut self, params: Value) -> R {
        let p: PublishPdf = args(params)?;
        check_path(&p)?;
        let base = self
            .asm
            .path()
            .and_then(|f| f.parent())
            .map(Path::to_path_buf);
        let template = template_of(&p, base.as_deref())?;
        let poster = poster_of(&p)?;
        let m = publish::assembly_model(&mut self.asm, p.views.as_deref()).map_err(fail)?;
        progress::report(0.6, "Laying out the page");
        let name = stem(self.asm.path(), "Assembly");
        let bom = of_assembly::bom::bom(&mut self.asm, of_assembly::bom::BomType::TopLevel);
        let properties = self.asm.doc.properties.clone();
        let mut publication = Publication {
            title: p.title.clone().unwrap_or_else(|| name.clone()),
            model: m,
            bom,
            notes: p.notes.clone(),
            fields: Fields {
                model: properties.clone(),
                file_name: name.clone(),
                sheet: 1,
                sheets: 1,
                scale: "1:1".into(),
                ..Default::default()
            },
            properties,
            poster,
            attachments: Vec::new(),
        };
        if p.attach_step {
            progress::report(0.7, "Writing STEP");
            let asm = &mut self.asm;
            publication.attachments.push(step_bytes(&name, |path| {
                of_assembly::exchange::export_step(asm, path).map_err(fail)
            })?);
        }
        finish(&p, &template, &publication)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn templates_save_read_and_refuse_bad_files() {
        let dir = std::env::temp_dir().join(format!("of-publish-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("t.oft3d");
        let list = template_request("publish.templates", Value::Null).unwrap();
        assert_eq!(list["templates"].as_array().unwrap().len(), 2);
        let t = list["templates"][1]["template"].clone();
        template_request(
            "publish.template.save",
            json!({ "path": path, "template": t }),
        )
        .unwrap();
        let back = template_request("publish.template.read", json!({ "path": path })).unwrap();
        assert_eq!(back["template"], t);
        // A template without a model region is refused.
        let mut bad = t.clone();
        bad["regions"]
            .as_array_mut()
            .unwrap()
            .retain(|r| r["type"] != "model");
        let e = template_request(
            "publish.template.save",
            json!({ "path": path, "template": bad }),
        )
        .unwrap_err();
        assert!(e.message.contains("model region"), "{}", e.message);
        std::fs::write(&path, "{}").unwrap();
        assert!(template_request("publish.template.read", json!({ "path": path })).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }
}
