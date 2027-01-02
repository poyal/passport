#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]
use base64::{engine::general_purpose::STANDARD, Engine};
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use std::{
    collections::HashMap,
    env,
    fs::OpenOptions,
    io::{Read, Write},
    process::{Command, Stdio},
    sync::{Arc, Mutex},
};
use tauri::{Manager, State};
type Result<T> = std::result::Result<T, String>;
struct Session {
    reader: Mutex<Box<dyn Read + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    terminal: Mutex<Option<Box<dyn MasterPty + Send>>>,
    stop: Mutex<Option<Box<dyn FnOnce() + Send>>>,
}
impl Session {
    fn shutdown(&self) {
        if let Some(stop) = self.stop.lock().unwrap().take() {
            stop()
        }
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        self.shutdown()
    }
}
#[derive(Default)]
struct Bench(Mutex<HashMap<u8, Arc<Session>>>);
#[derive(serde::Deserialize)]
struct Config {
    interactive: Vec<String>,
    local: Vec<String>,
    ssh: Vec<String>,
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols,
        rows,
        pixel_width: 0,
        pixel_height: 0,
    }
}
fn get(b: &Bench, id: u8) -> Result<Arc<Session>> {
    b.0.lock()
        .map_err(err)?
        .get(&id)
        .cloned()
        .ok_or("closed session".into())
}
#[tauri::command]
fn config() -> Result<String> {
    env::var("PASSPORT_LAB_CONFIG").map_err(err)
}
#[tauri::command]
async fn open(id: u8, kind: String, b: State<'_, Bench>) -> Result<()> {
    let cfg: Config = serde_json::from_str(&config()?).map_err(err)?;
    let mut map = b.0.lock().map_err(err)?;
    if id >= 16 || map.contains_key(&id) {
        return Err("invalid session".into());
    }
    let s = match kind.as_str() {
        "ssh" => {
            let mut command = Command::new(&cfg.ssh[0]);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                command.creation_flags(0x08000000);
            }
            let mut child = command
                .args(&cfg.ssh[1..])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn()
                .map_err(err)?;
            Session {
                reader: Mutex::new(Box::new(child.stdout.take().unwrap())),
                writer: Mutex::new(Box::new(child.stdin.take().unwrap())),
                terminal: Mutex::new(None),
                stop: Mutex::new(Some(Box::new(move || {
                    let _ = child.kill();
                    let _ = child.wait();
                }))),
            }
        }
        "local" | "interactive" => {
            let args = if kind == "local" {
                cfg.local
            } else {
                cfg.interactive
            };
            let pair = native_pty_system().openpty(size(80, 24)).map_err(err)?;
            let mut cmd = CommandBuilder::new(&args[0]);
            cmd.args(&args[1..]);
            let reader = pair.master.try_clone_reader().map_err(err)?;
            let writer = pair.master.take_writer().map_err(err)?;
            let mut child = pair.slave.spawn_command(cmd).map_err(err)?;
            Session {
                reader: Mutex::new(reader),
                writer: Mutex::new(writer),
                terminal: Mutex::new(Some(pair.master)),
                stop: Mutex::new(Some(Box::new(move || {
                    let _ = child.kill();
                    let _ = child.wait();
                }))),
            }
        }
        _ => return Err("invalid transport".into()),
    };
    map.insert(id, Arc::new(s));
    Ok(())
}
#[tauri::command]
async fn read(id: u8, b: State<'_, Bench>) -> Result<String> {
    let s = get(&b, id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut buf = [0u8; 32768];
        let n = s.reader.lock().map_err(err)?.read(&mut buf).map_err(err)?;
        Ok(STANDARD.encode(&buf[..n]))
    })
    .await
    .map_err(err)?
}
#[tauri::command]
async fn write(id: u8, text: String, b: State<'_, Bench>) -> Result<()> {
    let s = get(&b, id)?;
    tauri::async_runtime::spawn_blocking(move || {
        s.writer
            .lock()
            .map_err(err)?
            .write_all(text.as_bytes())
            .map_err(err)
    })
    .await
    .map_err(err)?
}
#[tauri::command]
fn resize(id: u8, cols: u16, rows: u16, b: State<Bench>) -> Result<()> {
    let s = get(&b, id)?;
    let master = s.terminal.lock().map_err(err)?;
    master
        .as_ref()
        .ok_or("resize requires a PTY")?
        .resize(size(cols, rows))
        .map_err(err)
}
#[tauri::command]
fn close(id: u8, b: State<Bench>) -> Result<()> {
    if let Some(s) = b.0.lock().map_err(err)?.remove(&id) {
        s.shutdown();
    }
    Ok(())
}
#[tauri::command]
fn report(line: String) -> Result<()> {
    writeln!(
        OpenOptions::new()
            .append(true)
            .open(env::var("PASSPORT_LAB_LOG").map_err(err)?)
            .map_err(err)?,
        "{line}"
    )
    .map_err(err)
}
#[tauri::command]
fn quit(app: tauri::AppHandle) {
    app.exit(0)
}
fn main() {
    tauri::Builder::default()
        .manage(Bench::default())
        .setup(|app| {
            let window = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("Passport terminal comparison")
            .inner_size(1280., 800.);
            #[cfg(target_os = "windows")]
            let window =
                window.data_directory(std::path::PathBuf::from(env::var("PASSPORT_LAB_PROFILE")?));
            window.build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            config, open, read, write, resize, close, report, quit
        ])
        .build(tauri::generate_context!())
        .expect("build Tauri benchmark")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Ok(mut m) = app.state::<Bench>().0.lock() {
                    for (_, s) in m.drain() {
                        s.shutdown()
                    }
                }
            }
        });
}
