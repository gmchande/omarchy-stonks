import { test, expect } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { load } from "./load.js"

// The commands Stonks runs that carry shell code (Commands.js), run as the
// shell runs them, each in a scratch folder. A tool that would reach the
// desktop, such as pw-dump or omarchy, is a stand-in first on PATH.
const C = load("Commands.js")
const S = load("Settings.js")
const root = join(import.meta.dir, "..")

function scratch(body) {
  const dir = mkdtempSync(join(tmpdir(), "stonks-commands-"))
  try { return body(dir) } finally { rmSync(dir, { recursive: true, force: true }) }
}
function run(argv, env, input) {
  const r = Bun.spawnSync(argv, { env, stdin: input === undefined ? "ignore" : new Blob([input]), stdout: "pipe", stderr: "pipe" })
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() }
}
// A folder of the tools named, linked from the system's, for a PATH that
// holds nothing else.
function tools(dir, names) {
  const bin = join(dir, "tools")
  mkdirSync(bin, { recursive: true })
  for (const name of names) symlinkSync(Bun.which(name), join(bin, name))
  return bin
}
function standIn(bin, name, script) {
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, name), "#!/bin/sh\n" + script)
  chmodSync(join(bin, name), 0o755)
}

test("a screenshot is named for its stock and the moment, in the folder and for the editor of the Omarchy installed, and never over another", () => scratch(dir => {
  const home = join(dir, "home")
  mkdirSync(join(home, ".config"), { recursive: true })
  const base = tools(dir, ["sh", "timeout", "setpriv", "mkdir", "cat"])
  standIn(base, "date", "echo 2026-11-11_13-00-00\n")
  const legacyPic = C.userDirsPictures('XDG_DESKTOP_DIR="$HOME/Desktop"\nXDG_PICTURES_DIR="$HOME/Shots"\n')
  expect(legacyPic).toBe("$HOME/Shots")
  const prepare = (env, omasnapFolder = "", xdgPictures = join(home, "Pictures"), legacy = legacyPic) => {
    const r = run(C.screenshotPrepare("AAPL", omasnapFolder, xdgPictures, legacy), { HOME: home, PATH: base, ...env })
    return r.code === 0 ? C.readScreenshotPrepare(r.out) : null
  }
  const name = "stonks-AAPL-2026-11-11_13-00-00.png"
  // Omarchy 4.0: Tensaku, in the pictures folder user-dirs.dirs names, or as
  // OMARCHY_SCREENSHOT_DIR and OMARCHY_SCREENSHOT_EDITOR say.
  expect(prepare({})).toEqual({ editor: "tensaku-edit", file: join(home, "Shots", name) })
  expect(prepare({ OMARCHY_SCREENSHOT_DIR: join(home, "Legacy"), OMARCHY_SCREENSHOT_EDITOR: "my-editor" }))
    .toEqual({ editor: "my-editor", file: join(home, "Legacy", name) })
  // Omarchy 4.5: Omasnap, in Screenshots in the pictures folder, or its
  // settings' folder with ~ read as home, or OMASNAP_SCREENSHOT_DIR first.
  const omasnap = join(dir, "omasnap")
  standIn(omasnap, "omasnap", "exit 1\n")
  const with45 = { PATH: omasnap + ":" + base }
  expect(prepare(with45)).toEqual({ editor: "omasnap", file: join(home, "Pictures/Screenshots", name) })
  expect(prepare(with45, "~/Captures").file).toBe(join(home, "Captures", name))
  expect(prepare({ ...with45, OMASNAP_SCREENSHOT_DIR: join(home, "Snaps"), OMARCHY_SCREENSHOT_DIR: join(home, "Legacy") }, "~/Captures").file)
    .toBe(join(home, "Snaps", name))
  // A name taken in the same second (including an existing file or dangling
  // symlink) takes the next free number without overwriting either.
  writeFileSync(join(home, "Shots", name), "KEEP-1")
  symlinkSync(join(dir, "dangling-target"), join(home, "Shots", name.replace(/\.png$/, "-2.png")))
  expect(prepare({}).file).toBe(join(home, "Shots", name.replace(/\.png$/, "-3.png")))
  expect(readFileSync(join(home, "Shots", name), "utf8")).toBe("KEEP-1")
  expect(existsSync(join(dir, "dangling-target"))).toBe(false)
  // Relative, option-like, or multi-line folders are rejected BEFORE mkdir -p.
  const relDir = join(dir, "cwd")
  mkdirSync(relDir, { recursive: true })
  const relRun = Bun.spawnSync(C.screenshotPrepare("AAPL", "created-before-reject", join(home, "Pictures"), legacyPic), {
    cwd: relDir, env: { HOME: home, ...with45 }, stdout: "pipe", stderr: "pipe"
  })
  expect(relRun.exitCode).not.toBe(0)
  expect(existsSync(join(relDir, "created-before-reject"))).toBe(false)
  expect(prepare(with45, "-Z")).toBeNull()
  expect(prepare(with45, join(home, "Line1") + "\n" + join(home, "Line2"))).toBeNull()
  expect(existsSync(join(home, "Line1"))).toBe(false)
  // A folder it can't make names nothing.
  writeFileSync(join(dir, "blocked"), "")
  expect(prepare({ OMARCHY_SCREENSHOT_DIR: join(dir, "blocked/inside") })).toBeNull()
  expect([C.readScreenshotPrepare("tensaku-edit\nrelative.png\n"), C.readScreenshotPrepare("/only-a-file.png\n"), C.readScreenshotPrepare("")]).toEqual([null, null, null])

  // Process 2 copies the saved PNG to wl-copy and announces it; failing
  // wl-copy returns 2 while a failing notifier still succeeds after copy.
  const shotFile = join(home, "Shots", name)
  const copyBin = join(dir, "copybin")
  const copiedTo = join(dir, "copied.png")
  const notified = join(dir, "notified.txt")
  standIn(copyBin, "wl-copy", `cat > "${copiedTo}"\n`)
  standIn(copyBin, "omarchy-notification-send", `printf '%s\\n' "$@" > "${notified}"\n`)
  const okFinish = run(C.screenshotFinish(shotFile, "omasnap"), { PATH: copyBin + ":" + base })
  expect(okFinish.code).toBe(0)
  expect(readFileSync(copiedTo, "utf8")).toBe("KEEP-1")
  expect(readFileSync(notified, "utf8").trim().split("\n")).toEqual([
    "Screenshot saved to clipboard and file", "Click to edit", "--image", shotFile, "--exec", "omasnap", shotFile
  ])
  standIn(copyBin, "wl-copy", "exit 1\n")
  expect(run(C.screenshotFinish(shotFile, "omasnap"), { PATH: copyBin + ":" + base }).code).toBe(2)
}))

test("Omasnap's folder is read from omasnap.conf's [output] directory", () => {
  const read = text => C.omasnapFolder(text)
  expect(read("[colors]\ndirectory = /colors\n\n  [output]\n# Where saved screenshots go.\ndirectory = ~/Captures ; a folder of their own\n\n[later]\ndirectory = /later\n")).toBe("~/Captures")
  expect(read('[output]\ndirectory = "  /a b  "\n')).toBe("/a b")
  expect(read('[output]\ndirectory = "/semi;quoted"\n')).toBe("/semi;quoted")
  expect(read("[output]\ndirectory = /tab\\there\n")).toBe("/tab\there")
  expect(read("[output]\ndirectory = @String(/str)\n")).toBe("/str")
  expect(read("[output]\ndirectory = /first\ndirectory = /second\n")).toBe("/second")
  expect(read("\ufeff[output]\r\ndirectory = /crlf\r\n")).toBe("/crlf")
  // A list, another type, a commented line, another section's, or none.
  expect([read("[output]\ndirectory = /a,/b\n"), read("[output]\ndirectory = @ByteArray(/b)\n"),
    read("[output]\n; directory = /no\n"), read("[Output]\ndirectory = /no\n"), read("")]).toEqual(["", "", "", "", ""])
})

test("wholeText spots lossy UTF-8 decoding while keeping valid UTF-8, BOM, and literal U+FFFD", () => {
  const latin1 = Buffer.from('{"name":"Caf\xe9"}', "latin1")
  const decodedLossy = new TextDecoder().decode(latin1)
  expect(C.wholeText(decodedLossy, latin1.length)).toBe(false)
  const bom = Buffer.from('\ufeff{"name":"Café"}', "utf8")
  expect(C.wholeText('{"name":"Café"}', bom.length)).toBe(true)
  const literalFffd = Buffer.from('{"name":"\ufffd"}', "utf8")
  expect(C.wholeText('{"name":"\ufffd"}', literalFffd.length)).toBe(true)
  expect(C.fileBytes("Café 📈")).toBe(Buffer.byteLength("Café 📈", "utf8"))
})

test("sha256Text matches Linux sha256sum and publishLists performs atomic 0600 CAS while cachePrepare refuses symlinks", () => scratch(dir => {
  for (const sample of ["", '{"symbols":["AAPL"]}\n', '\ufeff{"name":"Café 日本 📈"}\r\n', "x".repeat(131072)]) {
    const f = join(dir, "hash.bin")
    writeFileSync(f, sample)
    const sys = Bun.spawnSync(["sha256sum", f]).stdout.toString().split(" ")[0]
    expect(C.sha256Text(sample)).toBe(sys)
    expect(C.sha256Bytes(readFileSync(f))).toBe(sys)
  }

  const lists = join(dir, "grvc.stonks.json")
  const pub = (path, mode, body, hash = "") => run(C.publishLists(path, mode, hash), { PATH: process.env.PATH, STONKS_TEXT: body })
  const first = '{"symbols":["AAPL"]}\n'
  expect(pub(lists, "create", first).code).toBe(0)
  expect(Bun.spawnSync(["stat", "-c", "%a", lists]).stdout.toString().trim()).toBe("600")
  expect(pub(lists, "create", "{}\n").code).toBe(2)

  // Replacing over a 0644 file restores 0600 atomically; mismatched hash conflicts (exit 2) untouched.
  chmodSync(lists, 0o644)
  const second = '{"symbols":["MSFT"]}\n'
  expect(pub(lists, "replace", second, "0".repeat(64)).code).toBe(2)
  expect(readFileSync(lists, "utf8")).toBe(first)
  expect(pub(lists, "replace", second, C.sha256Text(first)).code).toBe(0)
  expect([readFileSync(lists, "utf8"), Bun.spawnSync(["stat", "-c", "%a", lists]).stdout.toString().trim()]).toEqual([second, "600"])

  // Dangling symlink is refused (exit 3) without creating target.
  const dangling = join(dir, "dangling.json")
  symlinkSync(join(dir, "absent.json"), dangling)
  expect(pub(dangling, "create", first).code).toBe(3)
  expect(pub(dangling, "replace", first, C.sha256Text(first)).code).toBe(3)
  expect(existsSync(join(dir, "absent.json"))).toBe(false)

  // cachePrepare creates 0700 dir, detects existing 0600 file, and refuses symlinked dir or file.
  const cacheDir = join(dir, "cache")
  const qFile = join(cacheDir, "quotes.json")
  expect(run(C.cachePrepare(cacheDir, qFile), { PATH: process.env.PATH }).code).toBe(0)
  expect(Bun.spawnSync(["stat", "-c", "%a", cacheDir]).stdout.toString().trim()).toBe("700")
  writeFileSync(qFile, "{}", { mode: 0o600 })
  chmodSync(qFile, 0o600)
  const readyRes = run(C.cachePrepare(cacheDir, qFile), { PATH: process.env.PATH })
  expect([readyRes.code, readyRes.out.trim()]).toEqual([0, "600"])
  const outside = join(dir, "outside.txt")
  writeFileSync(outside, "keep")
  chmodSync(outside, 0o644)
  const symFile = join(cacheDir, "sym.json")
  symlinkSync(outside, symFile)
  expect(run(C.cachePrepare(cacheDir, symFile), { PATH: process.env.PATH }).code).not.toBe(0)
  expect(run(C.cacheChmod([symFile]), { PATH: process.env.PATH }).code).not.toBe(0)
  expect(Bun.spawnSync(["stat", "-c", "%a", outside]).stdout.toString().trim()).toBe("644")
}))

test("bounded skips setpriv for single binaries and keeps setpriv for shell pipelines", () => {
  const single = C.primaryCopy()
  expect(single).toEqual(["timeout", "-k", "1", "5", "wl-copy", "--primary"])
  expect(single.includes("setpriv")).toBe(false)
  const shellCmd = C.pastedText(false, 4096)
  expect(shellCmd.slice(0, 8)).toEqual(["timeout", "-k", "1", "2", "setpriv", "--pdeathsig", "USR1", "--"])
})

// The shell names a plugin's files by qs: URLs, Qt by file: ones, and a
// harness that loads the plugin inside the shell's folder by "qs:@/qs/": the
// sounds and the survey of what they're made from find the plugin's files
// from each.
test("the sounds and their survey find the plugin's files from the URL the shell, Qt or a harness names them by", () => scratch(dir => {
  const cache = join(dir, "cache")
  mkdirSync(cache)
  const shellDir = join(dir, "shell")
  mkdirSync(shellDir)
  symlinkSync(root, join(shellDir, "plugin"))
  const urls = ["qs://" + root + "/", "file://" + root + "/", "qs:@/qs/plugin/"]
  for (const url of urls) {
    const folder = C.pluginPath(url, shellDir)
    const surveyed = C.readSoundSurvey(run(C.soundSurvey(folder, cache), { PATH: process.env.PATH }).out, 5)
    expect([url, surveyed.sums.smooth.length, existsSync(C.pluginPath(url + "sounds/smooth/bell.wav", shellDir))]).toEqual([url, 8, true])
  }
  // A folder whose name has a space in it, as a URL spells it.
  expect(C.pluginPath("qs:///home/me/My%20Plugins/grvc.stonks/sounds/smooth/bell.wav", shellDir)).toBe("/home/me/My Plugins/grvc.stonks/sounds/smooth/bell.wav")
}))

test("the sounds made in an earlier run are used again only while what they're made from is unchanged and they are no newer than its stamp", () => scratch(dir => {
  const cache = join(dir, "cache")
  mkdirSync(cache)
  const survey = () => C.readSoundSurvey(run(C.soundSurvey(root, cache), { PATH: process.env.PATH }).out, 5)
  const first = survey()
  expect([first.sums.smooth.length, first.sums.retro.length, first.stamps, first.have]).toEqual([8, 8, {}, {}])
  expect(first.sums.smooth.map(line => line.slice(34)).filter(name => !name.startsWith("sounds/"))).toEqual(["ChartSound.js", "Sounds.qml", "Waking.js"])
  writeFileSync(join(cache, "stamp-smooth"), "abc123\n")
  writeFileSync(join(cache, "chime-smooth-1.wav"), "")
  writeFileSync(join(cache, "chime-smooth-2.wav"), "")
  utimesSync(join(cache, "chime-smooth-1.wav"), 1000, 1000)
  utimesSync(join(cache, "stamp-smooth"), 2000, 2000)
  utimesSync(join(cache, "chime-smooth-2.wav"), 3000, 3000)
  const later = survey()
  expect([later.stamps, later.have]).toEqual([{ smooth: "abc123" }, { "chime-smooth-1.wav": true }])
  expect(C.readSoundSurvey(first.sums.retro.slice(1).join("\n"), 5).sums.retro).toBeNull()
}))

test("the bell keeps quiet under Do Not Disturb, when Omarchy doesn't answer, and while an app records, and rings only when both clear it", () => scratch(dir => {
  const bin = join(dir, "bin")
  const ask = (dndScript, dump) => {
    standIn(bin, "omarchy-shell", dndScript)
    standIn(bin, "pw-dump", `cat <<'EOF'\n${dump}\nEOF\n`)
    const r = run(C.bellCheck(), { PATH: bin + ":" + process.env.PATH })
    return r.code === 0 && !C.recording(r.out)
  }
  const stream = (mediaClass, state, monitor) => ({ type: "PipeWire:Interface:Node", info: { state, props: { "media.class": mediaClass, ...(monitor ? { "stream.capture.sink": true } : {}) } } })
  const quiet = JSON.stringify([stream("Stream/Output/Audio", "running")])
  expect(ask("echo off\n", quiet)).toBe(true)
  expect(ask("echo on\n", quiet)).toBe(false)
  expect(ask("exit 1\n", quiet)).toBe(false)
  expect(ask("echo ''\n", quiet)).toBe(false)
  expect(ask("sleep 3\n", quiet)).toBe(false)
  expect(ask("echo off\n", JSON.stringify([stream("Stream/Input/Audio", "running")]))).toBe(false)
  expect(ask("echo off\n", JSON.stringify([stream("Stream/Input/Audio", "suspended"), stream("Stream/Input/Audio", "running", true)]))).toBe(true)
  expect(ask("echo off\n", "not json")).toBe(false)
}))

// The shell stops a command as QProcess::terminate does, with a TERM to the
// one it started, and kills it outright as it destroys its Process
// (~Process, QProcess::kill): a KILL to that one alone. Either way, what that
// started ends with it. Each stand-in hangs, its PID kept.
test("a bell's check, a paste or the silence, stopped or killed outright by the shell, ends with everything it started", async () => {
  const dir = mkdtempSync(join(tmpdir(), "stonks-commands-"))
  try {
    const bin = join(dir, "bin")
    const commands = [
      ["pw-dump", C.bellCheck()],
      ["wl-paste", C.pastedText(false, 4096)],
      ["pw-cat", C.silenceStream(30)]
    ]
    for (const [name] of commands) standIn(bin, name, `echo $$ > "${dir}/${name}.pid"\nsleep 3600 &\necho $! > "${dir}/${name}.child"\nwait\n`)
    standIn(bin, "omarchy-shell", "echo off\n")
    const live = pid => { try { return !/^\d+ \(.*\) Z /.test(readFileSync(`/proc/${pid}/stat`, "utf8")) } catch (e) { return false } }
    for (const signal of ["SIGTERM", "SIGKILL"]) {
      for (const [name, argv] of commands) {
        for (const kind of ["pid", "child"]) rmSync(join(dir, `${name}.${kind}`), { force: true })
        const proc = Bun.spawn(argv, { env: { PATH: bin + ":" + process.env.PATH }, stdout: "ignore", stderr: "ignore" })
        const pids = () => ["pid", "child"].map(kind => { try { return readFileSync(join(dir, `${name}.${kind}`), "utf8").trim() } catch (e) { return "" } })
        for (let t = 0; t < 100 && pids().includes(""); t++) await Bun.sleep(20)
        expect([signal, name, pids().includes("")]).toEqual([signal, name, false])
        proc.kill(signal)
        await proc.exited
        await Bun.sleep(1500)
        expect([signal, name, pids().filter(live)]).toEqual([signal, name, []])
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 30000)

test("the chimes' player plays each chime it's sent that its names allow, and nothing else", () => scratch(dir => {
  const bin = join(dir, "bin")
  const log = join(dir, "played")
  standIn(bin, "pw-play", `for last; do :; done; echo "$last" >> "${log}"\n`)
  run(C.chimePlayer("chime-smooth-[0-9].wav|chime-smooth-10.wav", "/sounds"), { PATH: bin + ":" + process.env.PATH },
    "chime-smooth-3.wav\nchime-smooth-10.wav\n../../etc/passwd\nchime-retro-3.wav\n")
  Bun.sleepSync(300)
  expect(readFileSync(log, "utf8").trim().split("\n").sort()).toEqual(["/sounds/chime-smooth-10.wav", "/sounds/chime-smooth-3.wav"])
}))

// pw-cat -v says "-> streaming" as its silence reaches the output, and
// Stonks waits for that to know the chimes play at once.
test("the silence's word that it reached the output comes while it plays, and what it says stops at 64 KB", async () => {
  const dir = mkdtempSync(join(tmpdir(), "stonks-commands-"))
  try {
    const bin = join(dir, "bin")
    const said = async script => {
      standIn(bin, "pw-cat", script)
      const proc = Bun.spawn(C.silenceStream(5), { env: { PATH: bin + ":" + process.env.PATH }, stdout: "pipe", stderr: "ignore" })
      const reader = proc.stdout.getReader()
      let text = "", heard = -1
      const started = Date.now()
      const reading = (async () => {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) return
          text += new TextDecoder().decode(value)
          if (heard < 0 && text.includes("-> streaming")) heard = Date.now() - started
        }
      })()
      await Bun.sleep(1000)
      const playing = proc.exitCode === null
      proc.kill("SIGTERM")
      await proc.exited
      await reading
      return { heard, playing, bytes: Buffer.byteLength(text) }
    }
    const quiet = await said("echo 'stream state changed paused -> streaming' >&2\nwhile :; do sleep 0.1; done\n")
    expect(quiet.playing).toBe(true)
    expect(quiet.heard).toBeGreaterThanOrEqual(0)
    expect(quiet.heard).toBeLessThan(500)
    const prelude = await said("for i in $(seq 24); do echo \"property $i\" >&2; sleep 0.02; done\n"
      + "echo 'stream state changed paused -> streaming' >&2\nwhile :; do sleep 0.1; done\n")
    expect(prelude.playing).toBe(true)
    expect(prelude.heard).toBeGreaterThanOrEqual(0)
    const chatty = await said("yes 'stream state changed paused -> streaming' >&2\n")
    expect(chatty.bytes).toBe(65536)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 10000)

test("an update validates pluginId, passes it safely via positional arg, and restarts only when the plugin moved", () => scratch(dir => {
  for (const bad of ["", "../etc", "grvc..stonks", "grvc.stonks; touch /tmp/x", "grvc.stonks' ; id", "-dash", "a".repeat(65)]) {
    expect(S.validPluginId(bad), bad).toBe(false)
    expect(C.update(bad, true), bad).toEqual([])
  }
  expect(S.validPluginId("grvc.stonks")).toBe(true)
  expect(S.validPluginId("user_1.my-plugin")).toBe(true)

  const home = join(dir, "home")
  const plugin = join(home, ".config/omarchy/plugins/grvc.stonks")
  mkdirSync(plugin, { recursive: true })
  const git = (...args) => Bun.spawnSync(["git", "-C", plugin, "-c", "user.name=t", "-c", "user.email=t@t", ...args])
  git("init", "-q")
  git("commit", "-q", "--allow-empty", "-m", "one")
  const bin = join(dir, "bin")
  const log = join(dir, "omarchy.log")
  const hold = join(dir, "hold"), asking = join(dir, "asking")
  const env = { HOME: home, PATH: bin + ":" + process.env.PATH }
  const standIns = moves => {
    standIn(bin, "omarchy", `echo "$*" >> "${log}"
case "$1 $2" in
  "launch floating") shift 5; exec bash -c "$1" ;;
  "plugin update") echo "the changes' pager: $(git var GIT_PAGER)" >> "${log}"
    if [ -e "${hold}" ]; then touch "${asking}"; while [ -e "${hold}" ]; do sleep 0.05; done; fi
    ${moves ? `git -C "${plugin}" -c user.name=t -c user.email=t@t commit -q --allow-empty -m next` : ":"} ;;
esac
`)
    standIn(bin, "omarchy-shell", `echo "omarchy-shell $*" >> "${log}"`)
    writeFileSync(log, "")
  }
  const said = () => readFileSync(log, "utf8").trim().split("\n").filter(line => !line.startsWith("launch "))
  const update = (moves, restarts = true) => {
    standIns(moves)
    run(C.update("grvc.stonks", restarts), env)
    return said()
  }
  expect(update(false)).toEqual(["plugin update grvc.stonks", "the changes' pager: cat"])
  expect(update(true)).toEqual(["plugin update grvc.stonks", "the changes' pager: cat", "omarchy-shell grvc.stonks restartIfSaved"])
  expect(update(true, false)).toEqual(["plugin update grvc.stonks", "the changes' pager: cat"])
  standIns(true)
  writeFileSync(hold, "")
  const first = Bun.spawn(C.update("grvc.stonks", true), { env, stdout: "ignore", stderr: "ignore" })
  const until = (done, ms) => { for (const end = Date.now() + ms; !done() && Date.now() < end;) Bun.sleepSync(20); return done() }
  expect(until(() => existsSync(asking), 3000)).toBe(true)
  const second = run(C.update("grvc.stonks", true), env)
  expect([second.code, second.out.trim()]).toEqual([1, "Stonks is already updating in another terminal."])
  rmSync(hold)
  expect(until(() => said().length === 3, 3000)).toBe(true)
  first.kill()
  expect(said()).toEqual(["plugin update grvc.stonks", "the changes' pager: cat", "omarchy-shell grvc.stonks restartIfSaved"])
}))

test("a paste takes the clipboard's text up to 4096 bytes, and nothing from one past it, from one that never stops, or from one that never answers", () => scratch(dir => {
  const state = join(dir, "state")
  mkdirSync(state)
  const env = { PATH: join(root, "test/qml/bin") + ":" + process.env.PATH, STONKS_FAKE_STATE: state }
  const owner = (kind, text, file = "wl-paste.text") => {
    writeFileSync(join(state, "wl-paste.owner"), kind)
    if (text !== undefined) writeFileSync(join(state, file), text)
  }
  const paste = primary => {
    const began = Date.now()
    const r = Bun.spawnSync(C.pastedText(primary, 4096), { env, stdout: "pipe", stderr: "pipe" })
    return { text: C.readPastedText(r.exitCode, r.stdout.length, r.stdout.toString(), 4096), ms: Date.now() - began }
  }
  const whole = "é".repeat(2048)
  owner("text", whole)
  expect(paste(false).text).toBe(whole)
  owner("text", whole + "x")
  expect(paste(false).text).toBe(null)
  owner("text", "AAPL\nMSFT\r\nNVDA")
  expect(paste(false).text).toBe("AAPL MSFT NVDA")
  owner("text", "TSLA", "wl-paste.primary")
  expect(paste(true).text).toBe("TSLA")
  owner("none")
  expect(paste(false).text).toBe(null)
  owner("endless")
  const endless = paste(false)
  expect(endless.text).toBe(null)
  expect(endless.ms).toBeLessThan(1000)
  owner("silent")
  const silent = paste(false)
  expect(silent.text).toBe(null)
  expect(silent.ms).toBeGreaterThanOrEqual(1900)
  expect(silent.ms).toBeLessThan(3500)
  const stuck = "/proc/" + readFileSync(join(state, "wl-paste.pid"), "utf8").trim()
  const until = Date.now() + 1000
  while (existsSync(stuck) && Date.now() < until) Bun.sleepSync(20)
  expect(existsSync(stuck)).toBe(false)
}))

// ---------------------------------------------------------------- waking the sound output

const W = load("Waking.js")

test("a chime as the output wakes keeps its whole lead-in, and as the lead-in shrinks no chime sent 45 ms after another starts before it", () => {
  const woke = { wokeAt: 0, awakeAt: -1, asleepAfter: 4000, silenceRunning: false }
  expect([W.leadInAt(0, woke), W.leadInAt(500, woke), W.leadInAt(0, { ...woke, silenceRunning: true })]).toEqual([150, 150, 150])
  const heard = { ...woke, awakeAt: 200, silenceRunning: true }
  const starts = Array.from({ length: 20 }, (_, i) => 200 + 45 * i).map(t => t + W.leadInAt(t, heard))
  expect(starts.every((start, i) => i === 0 || start > starts[i - 1])).toBe(true)
  expect([W.leadInAt(200, heard), W.leadInAt(650, heard)]).toEqual([150, 0])
  const leads = new Set(Array.from({ length: 700 }, (_, t) => W.leadInAt(t, heard)))
  expect([...leads].sort((a, b) => a - b)).toEqual([0, 30, 60, 90, 120, 150])
})

test("the output counts as awake once the silence has played the lead-in to it, or a second after it woke without one, and asleep 4 s after the last sound", () => {
  const output = { wokeAt: 0, awakeAt: 200, asleepAfter: 4000, silenceRunning: true }
  expect([W.outputAwake(349, output), W.outputAwake(350, output), W.outputAwake(4000, output)]).toEqual([false, true, false])
  const quiet = { wokeAt: 0, awakeAt: -1, asleepAfter: 4000, silenceRunning: false }
  expect([W.outputAwake(999, quiet), W.outputAwake(1000, quiet), W.outputAwake(1000, { ...quiet, silenceRunning: true })]).toEqual([false, true, false])
})

test("a sound with a lead-in opens with that much silence at its own rate, and plays whole after it", () => {
  const wav = new ArrayBuffer(44 + 8)
  const d = new DataView(wav)
  d.setUint32(4, 36 + 8, true)
  d.setUint32(24, 24000, true)
  d.setUint32(40, 8, true)
  new Uint8Array(wav, 44).set([1, 2, 3, 4, 5, 6, 7, 8])
  const led = W.withLeadIn(wav, 150)
  const o = new DataView(led)
  expect([led.byteLength, o.getUint32(4, true), o.getUint32(40, true), o.getUint32(24, true)]).toEqual([44 + 7200 + 8, 36 + 7208, 7208, 24000])
  expect([...new Uint8Array(led, 44, 7200)].every(b => b === 0)).toBe(true)
  expect([...new Uint8Array(led, 44 + 7200)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
})
