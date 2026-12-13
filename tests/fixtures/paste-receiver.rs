// Windows console receiver for the real PTY paste test. Node/libuv's console
// reader processes this Unicode payload slowly enough to obscure PTY delivery.
// ReadConsoleW through Rust stdin preserves Unicode and reads available batches.
use std::{
    fs::File,
    io::{self, Read, Write},
};

unsafe extern "system" {
    fn GetStdHandle(kind: u32) -> *mut std::ffi::c_void;
    fn SetConsoleMode(handle: *mut std::ffi::c_void, mode: u32) -> i32;
}

fn main() -> io::Result<()> {
    let destination = std::env::args_os().nth(1).expect("output path required");
    // Raw input plus ENABLE_VIRTUAL_TERMINAL_INPUT preserves bracketed-paste
    // delimiters; cooked console input would consume those escape sequences.
    if unsafe { SetConsoleMode(GetStdHandle(-10_i32 as u32), 0x200) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let mut output = File::create(destination)?;
    // The remote fixture also needs a stable PTY identity and byte-count
    // echoes. Never interpret the received text as shell input.
    if let Some(metadata) = std::env::args_os().nth(2) {
        let id = std::env::args().nth(3).expect("fixture id");
        assert!(id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'));
        print!("\x1b[?1049h\x1b[?2004h\x1b[2J\x1b[H{}\x1b[4;1H", id);
        io::stdout().flush()?;
        std::fs::write(
            metadata,
            format!(r#"{{"identity":"{}","pid":{}}}"#, id, std::process::id()),
        )?;
        let mut input = io::stdin().lock();
        let mut buf = [0u8; 32768];
        let mut total = 0usize;
        loop {
            let n = input.read(&mut buf)?;
            if n == 0 {
                return Ok(());
            }
            output.write_all(&buf[..n])?;
            total += n;
            if total == "작성 중".len() {
                print!("작성 중");
            }
            print!("\x1b7\x1b[3;1H\x1b[2Kbytes={}\x1b8", total);
            io::stdout().flush()?;
        }
    }
    print!("\x1b[?2004hPASTE_READY\r\n");
    io::stdout().flush()?;
    io::copy(&mut io::stdin().lock(), &mut output)?;
    Ok(())
}
