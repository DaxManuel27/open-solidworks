//! `openforge`: the core process. The desktop app runs it as `openforge serve`;
//! scripts and AI assistants use its CLI and MCP subcommands.

mod appearance;
mod asm;
mod bench;
mod display;
mod drawing;
mod evaluate;
mod exchange_colors;
mod mcp;
mod pmi;
mod publish;
mod session;
mod sheet;
mod surfacing;
mod tools;
mod views;
mod visual_export;

use std::io::{BufRead, Write};
use std::path::PathBuf;

use anyhow::bail;
use clap::{Parser, Subcommand};
use of_protocol::{Response, parse_request};
use session::Session;

#[derive(Parser)]
#[command(name = "openforge", version, about = "OpenForge parametric CAD core")]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Serve JSON-RPC 2.0 on stdin/stdout, one message per line (used by the desktop app).
    Serve,
    /// Run a Model Context Protocol server on stdin/stdout for AI assistants.
    Mcp {
        /// Part to open at start.
        part: Option<PathBuf>,
    },
    /// Rebuild a part (or solve an assembly, or draw a drawing) and print its
    /// features, components or views with their errors.
    Info { part: PathBuf },
    /// Export a part or assembly to STEP, IGES or STL, or a drawing to PDF or
    /// DXF (chosen by extension).
    Export {
        part: PathBuf,
        output: PathBuf,
        /// Export this configuration ID instead of the saved active variant.
        #[arg(long)]
        configuration: Option<u32>,
    },
    /// Publish a part or assembly as a 3D PDF: its 3D views, PMI, BOM and
    /// notes laid out by a template.
    Publish {
        part: PathBuf,
        output: PathBuf,
        /// A built-in template's name or a .oft3d file.
        #[arg(long)]
        template: Option<String>,
        /// A note; repeat for more.
        #[arg(long = "note")]
        notes: Vec<String>,
        /// Attach the model as STEP AP242.
        #[arg(long)]
        attach_step: bool,
    },
    /// Run one catalog tool on a file and print its result as JSON: anything
    /// MCP clients can do, such as
    /// `openforge call part.ofp assign_appearance '{"targets": [{"type": "part"}], "library": "Oak"}' --save`.
    Call {
        file: PathBuf,
        /// A tool name or its method; docs/protocol.md lists them.
        tool: String,
        /// The tool's arguments, as JSON.
        #[arg(default_value = "{}")]
        arguments: String,
        /// Save the file afterwards if the call succeeded.
        #[arg(long)]
        save: bool,
    },
    /// Regenerate the TypeScript tool types and protocol tables from the catalog.
    Generate {
        /// Repository root.
        #[arg(long, default_value = ".")]
        root: PathBuf,
        /// Only check that the committed files are current.
        #[arg(long)]
        check: bool,
    },
    /// Check a finished part against a benchmark task's geometry assertions.
    Check {
        /// Task file, such as bench/tasks/01-plate-holes.json.
        task: PathBuf,
        /// The part produced by the task.
        part: PathBuf,
    },
}

fn main() -> anyhow::Result<()> {
    match Cli::parse().command {
        Command::Serve => serve(),
        Command::Mcp { part } => {
            let session = match part {
                Some(p) => Session::open(p).map_err(anyhow::Error::msg)?,
                None => Session::new(),
            };
            mcp::run(session)
        }
        Command::Info { part } => info(part),
        Command::Generate { root, check } => {
            let stale = tools::generate::run(&root, check)?;
            match (check, stale.is_empty()) {
                (true, false) => bail!("stale generated files: {}", stale.join(", ")),
                (false, false) => println!("wrote {}", stale.join(", ")),
                _ => println!("generated files are current"),
            }
            Ok(())
        }
        Command::Publish {
            part,
            output,
            template,
            notes,
            attach_step,
        } => {
            let mut s = Session::new();
            s.handle("doc.open", serde_json::json!({ "path": part }))
                .map_err(|e| anyhow::anyhow!(e.message))?;
            let r = s
                .handle(
                    "publish.pdf",
                    serde_json::json!({
                        "path": output,
                        "template": template,
                        "notes": notes,
                        "attach_step": attach_step,
                    }),
                )
                .map_err(|e| anyhow::anyhow!(e.message))?;
            println!(
                "wrote {} ({} views, {} annotations)",
                output.display(),
                r["views"].as_array().map_or(0, Vec::len),
                r["annotations"]
            );
            for s in r["skipped"].as_array().into_iter().flatten() {
                println!("left out: {}", s.as_str().unwrap_or_default());
            }
            Ok(())
        }
        Command::Call {
            file,
            tool,
            arguments,
            save,
        } => call(file, &tool, &arguments, save),
        Command::Check { task, part } => {
            if bench::run(&task, &part)? {
                Ok(())
            } else {
                bail!("task checks failed")
            }
        }
        Command::Export {
            part,
            output,
            configuration,
        } => {
            let mut s = Session::open(part).map_err(anyhow::Error::msg)?;
            let r = s.handle(
                "export",
                serde_json::json!({ "path": output, "configuration": configuration }),
            );
            match r {
                Ok(r) => {
                    println!("wrote {}", output.display());
                    let list = |v: &serde_json::Value| v.as_array().cloned().unwrap_or_default();
                    for f in list(&r["files"]).iter().filter_map(|f| f.as_str()) {
                        if std::path::Path::new(f) != output {
                            println!("wrote {f}");
                        }
                    }
                    for s in list(&r["skipped"]) {
                        let text = |k: &str| s[k].as_str().unwrap_or_default().to_string();
                        println!(
                            "left out: {} {}: {}",
                            text("kind"),
                            text("name"),
                            text("reason")
                        );
                    }
                    Ok(())
                }
                Err(e) => bail!(e.message),
            }
        }
    }
}

fn call(file: PathBuf, tool: &str, arguments: &str, save: bool) -> anyhow::Result<()> {
    let entry = tools::by_name(tool)
        .or_else(|| tools::by_method(tool))
        .ok_or_else(|| anyhow::anyhow!("no tool {tool}"))?;
    let arguments = serde_json::from_str(arguments)?;
    let mut s = Session::open(file).map_err(anyhow::Error::msg)?;
    let result = tools::envelope::call(&mut s, entry, arguments, None);
    println!("{}", serde_json::to_string_pretty(&result)?);
    if !result.ok {
        bail!("{} failed", entry.tool.name);
    }
    if save {
        s.handle("doc.save", serde_json::json!({}))
            .map_err(|e| anyhow::anyhow!(e.message))?;
    }
    Ok(())
}

/// The request a `$/cancelRequest` notification names, if `line` is one.
fn cancel_target(line: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(line).ok()?;
    (v.get("method")?.as_str()? == "$/cancelRequest").then(|| v["params"]["id"].to_string())
}

fn serve() -> anyhow::Result<()> {
    use std::collections::HashSet;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex, mpsc};

    let mut session = Session::new();
    // The request being handled, with its cancel flag, and requests cancelled
    // before they started. Shared with the reader so a cancel arrives while
    // the core is busy.
    type Running = Option<(String, Arc<AtomicBool>)>;
    let current: Arc<Mutex<Running>> = Default::default();
    let cancelled: Arc<Mutex<HashSet<String>>> = Default::default();
    let (tx, rx) = mpsc::channel::<String>();
    {
        let (current, cancelled) = (current.clone(), cancelled.clone());
        std::thread::spawn(move || {
            for line in std::io::stdin().lock().lines() {
                let Ok(line) = line else { break };
                if let Some(id) = cancel_target(&line) {
                    match &*current.lock().unwrap() {
                        Some((running, flag)) if *running == id => {
                            flag.store(true, Ordering::Relaxed)
                        }
                        _ => {
                            cancelled.lock().unwrap().insert(id);
                        }
                    }
                    continue;
                }
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
    }
    let write = |text: &str| -> std::io::Result<()> {
        let mut out = std::io::stdout().lock();
        writeln!(out, "{text}")?;
        out.flush()
    };
    for line in rx {
        if line.trim().is_empty() {
            continue;
        }
        let resp = match parse_request(&line) {
            Ok(req) => {
                let key = req.id.as_ref().map(|id| id.to_string());
                if let Some(k) = &key
                    && cancelled.lock().unwrap().remove(k)
                {
                    let e = of_protocol::RpcError::coded(
                        of_protocol::ErrorCode::Cancelled,
                        "cancelled before it started",
                    );
                    write(&serde_json::to_string(&Response::err(req.id.unwrap(), e))?)?;
                    continue;
                }
                let flag = Arc::new(AtomicBool::new(false));
                *current.lock().unwrap() = key.clone().map(|k| (k, flag.clone()));
                let id = req.id.clone();
                let ctx =
                    of_model::progress::Context::new(flag.clone(), move |fraction, message| {
                        let Some(id) = &id else { return };
                        let note = serde_json::json!({
                            "jsonrpc": "2.0",
                            "method": "$/progress",
                            "params": { "id": id, "fraction": fraction, "message": message },
                        });
                        let _ = write(&note.to_string());
                    });
                // A panic in one request must not take the app's core down.
                let result = of_model::progress::with(ctx, || {
                    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        session.handle(&req.method, req.params)
                    }))
                });
                *current.lock().unwrap() = None;
                let Some(id) = req.id else { continue };
                match result {
                    Ok(Ok(v)) => Response::ok(id, v),
                    Ok(Err(e)) if flag.load(Ordering::Relaxed) => Response::err(
                        id,
                        of_protocol::RpcError::coded(of_protocol::ErrorCode::Cancelled, e.message),
                    ),
                    Ok(Err(e)) => Response::err(id, e),
                    Err(_) => Response::err(
                        id,
                        of_protocol::RpcError::failed(
                            "internal error; the operation was not completed",
                        ),
                    ),
                }
            }
            Err(resp) => *resp,
        };
        write(&serde_json::to_string(&resp)?)?;
    }
    Ok(())
}

fn info(part: PathBuf) -> anyhow::Result<()> {
    let mut s = Session::open(part).map_err(anyhow::Error::msg)?;
    if s.drawing().is_some() {
        return drawing_info(&mut s);
    }
    if let Some(a) = s.assembly() {
        let doc = a.doc();
        let d = &a.asm.diagnostics;
        for c in &doc.components {
            let status = d
                .component_errors
                .get(&c.id.to_string())
                .map(|e| format!("ERROR: {e}"))
                .unwrap_or_else(|| match d.dof.get(&c.id.to_string()) {
                    _ if c.fixed => "fixed".into(),
                    Some(0) => "fully defined".into(),
                    Some(n) => format!("{n} DOF"),
                    None => "suppressed".into(),
                });
            println!("{:>4}  {:<24} {:<32} {status}", c.id, c.name, c.path);
        }
        for m in &doc.mates {
            let status = d
                .mate_errors
                .get(&m.id)
                .cloned()
                .unwrap_or_else(|| "ok".into());
            println!("{:>4}  {:<24} {status}", m.id, m.name);
        }
        if let Ok(mp) = s.handle("mass_properties", serde_json::Value::Null) {
            println!();
            println!("Mass    {:.4} kg", mp["mass"].as_f64().unwrap_or(0.0));
            println!("Volume  {:.3} mm³", mp["volume"].as_f64().unwrap_or(0.0));
        }
        return Ok(());
    }
    let model = s.model();
    for (f, st) in model.doc.features.iter().zip(model.statuses()) {
        let state = if st.suppressed {
            "suppressed".to_string()
        } else if st.rolled_back {
            "rolled back".to_string()
        } else if let Some(e) = &st.error {
            format!("ERROR: {e}")
        } else if let Some(sk) = &st.sketch {
            sk.summary().to_string()
        } else {
            "ok".to_string()
        };
        println!("{:>4}  {:<24} {state}", f.id, f.name);
    }
    if let Ok(mp) = s.handle("mass_properties", serde_json::Value::Null) {
        println!();
        println!("Volume  {:.3} mm³", mp["volume"].as_f64().unwrap_or(0.0));
        println!("Area    {:.3} mm²", mp["area"].as_f64().unwrap_or(0.0));
        println!("Mass    {:.4} kg", mp["mass"].as_f64().unwrap_or(0.0));
    }
    Ok(())
}

/// Sheets and views of a drawing, each view drawn to report its errors.
fn drawing_info(s: &mut Session) -> anyhow::Result<()> {
    let doc = s.drawing().expect("checked").doc().clone();
    let mut failed = false;
    for sheet in &doc.sheets {
        let (w, h) = sheet.paper();
        println!(
            "{:>4}  {:<24} {} ({w} x {h} mm), {}",
            sheet.id,
            sheet.name,
            sheet.size.name(),
            sheet.scale.label()
        );
        let r = s
            .handle(
                "drawing.render",
                serde_json::json!({ "sheet": sheet.id, "summary": true }),
            )
            .map_err(|e| anyhow::Error::msg(e.message))?;
        for v in &sheet.views {
            let status = r["views"]
                .as_array()
                .and_then(|vs| vs.iter().find(|x| x["id"] == v.id))
                .and_then(|x| x["error"].as_str())
                .map(|e| {
                    failed = true;
                    format!("ERROR: {e}")
                })
                .unwrap_or_else(|| "ok".into());
            println!("{:>8}  {:<20} {status}", v.id, v.name);
        }
    }
    if failed {
        bail!("some views could not be drawn");
    }
    Ok(())
}
