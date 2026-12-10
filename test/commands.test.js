import { test, expect } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { load } from "./load.js"

// The commands Stonks runs that carry shell code (Commands.js), run as the
// shell runs them, each in a scratch folder. A tool that would reach the
// desktop, such as pw-dump or omarchy, is a stand-in first on PATH.
const C = load("Commands.js")
const F = load("Fetch.js")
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
  writeFileSync(join(home, ".config/user-dirs.dirs"), 'XDG_PICTURES_DIR="$HOME/Shots"\n')
  const base = tools(dir, ["sh", "timeout", "setpriv", "mkdir", "mktemp", "ln", "dd", "rm", "sed", "tail", "head"])
  standIn(base, "date", "echo 2026-11-11_13-00-00\n")
  const named = (env, omasnapFolder = "", pictures = join(home, "Pictures")) => {
    const r = run(C.screenshotName("AAPL", omasnapFolder, pictures), { HOME: home, PATH: base, ...env })
    return C.readScreenshotName(r.out)
  }
  const published = (env, omasnapFolder = "", pictures = join(home, "Pictures"), payload = "PNGDATA") => {
    const staged = named(env, omasnapFolder, pictures)
    if (!staged) return null
    expect(statSync(staged.file).mode & 0o777).toBe(0o600)
    writeFileSync(staged.file, payload)
    const pub = run(C.publishScreenshot(staged.file, "AAPL"), { HOME: home, PATH: base, ...env })
    const file = C.readPublishedScreenshot(pub.out)
    expect(existsSync(staged.file)).toBe(false)
    return file ? { editor: staged.editor, file } : null
  }
  const name = "stonks-AAPL-2026-11-11_13-00-00.png"
  // Omarchy 4.0: Tensaku, in the pictures folder user-dirs.dirs names, or as
  // OMARCHY_SCREENSHOT_DIR and OMARCHY_SCREENSHOT_EDITOR say.
  expect(published({})).toEqual({ editor: "tensaku-edit", file: join(home, "Shots", name) })
  expect(published({ OMARCHY_SCREENSHOT_DIR: join(home, "Legacy"), OMARCHY_SCREENSHOT_EDITOR: "my-editor" }))
    .toEqual({ editor: "my-editor", file: join(home, "Legacy", name) })
  // Omarchy 4.5: Omasnap, in Screenshots in the pictures folder, or its
  // settings' folder with ~ read as home, or OMASNAP_SCREENSHOT_DIR first.
  const omasnap = join(dir, "omasnap")
  standIn(omasnap, "omasnap", "exit 1\n")
  const with45 = { PATH: omasnap + ":" + base }
  expect(published(with45)).toEqual({ editor: "omasnap", file: join(home, "Pictures/Screenshots", name) })
  expect(published(with45, "~/Captures").file).toBe(join(home, "Captures", name))
  expect(published({ ...with45, OMASNAP_SCREENSHOT_DIR: join(home, "Snaps"), OMARCHY_SCREENSHOT_DIR: join(home, "Legacy") }, "~/Captures").file)
    .toBe(join(home, "Snaps", name))
  // A name taken in the same second (including a pre-existing file or dangling
  // symlink placed right before publish) is never overwritten: takes the next number.
  writeFileSync(join(home, "Shots", name), "KEEP-1")
  symlinkSync(join(dir, "dangling-target"), join(home, "Shots", name.replace(/\.png$/, "-2.png")))
  const next = published({}, "", join(home, "Pictures"), "NEW-3")
  expect(next.file).toBe(join(home, "Shots", name.replace(/\.png$/, "-3.png")))
  expect(readFileSync(join(home, "Shots", name), "utf8")).toBe("KEEP-1")
  expect(existsSync(join(dir, "dangling-target"))).toBe(false)
  expect(readFileSync(next.file, "utf8")).toBe("NEW-3")
  // On a mount without hard links (ln fails EPERM), dd conv=excl still publishes
  // without overwriting an existing file or following a symlink.
  const noLn = join(dir, "noln")
  standIn(noLn, "ln", "exit 1\n")
  const noLnNext = published({ PATH: noLn + ":" + base }, "", join(home, "Pictures"), "FAT-4")
  expect(noLnNext.file).toBe(join(home, "Shots", name.replace(/\.png$/, "-4.png")))
  expect(readFileSync(noLnNext.file, "utf8")).toBe("FAT-4")
  expect(readFileSync(join(home, "Shots", name), "utf8")).toBe("KEEP-1")
  expect(existsSync(join(dir, "dangling-target"))).toBe(false)
  // If the fallback copy fails mid-write (e.g., ENOSPC on a nearly full mount),
  // publish exits right away and removes both the partial target and stage file.
  const fullDisk = join(dir, "fulldisk")
  standIn(fullDisk, "ln", "exit 1\n")
  standIn(fullDisk, "dd", "exit 1\n")
  const beforeFull = Bun.spawnSync(["ls", "-A", join(home, "Shots")]).stdout.toString()
  expect(published({ PATH: fullDisk + ":" + base }, "", join(home, "Pictures"), "FULL")).toBeNull()
  expect(Bun.spawnSync(["ls", "-A", join(home, "Shots")]).stdout.toString()).toBe(beforeFull)
  // Relative, option-like, or multi-line folders are rejected BEFORE mkdir -p.
  const relDir = join(dir, "cwd")
  mkdirSync(relDir, { recursive: true })
  const relRun = Bun.spawnSync(C.screenshotName("AAPL", "created-before-reject", join(home, "Pictures")), {
    cwd: relDir, env: { HOME: home, ...with45 }, stdout: "pipe", stderr: "pipe"
  })
  expect(C.readScreenshotName(relRun.stdout.toString())).toBeNull()
  expect(existsSync(join(relDir, "created-before-reject"))).toBe(false)
  expect(named(with45, "-Z")).toBeNull()
  expect(named(with45, join(home, "Line1") + "\n" + join(home, "Line2"))).toBeNull()
  expect(existsSync(join(home, "Line1"))).toBe(false)
  // A folder it can't make names nothing.
  writeFileSync(join(dir, "blocked"), "")
  expect(named({ OMARCHY_SCREENSHOT_DIR: join(dir, "blocked/inside") })).toBeNull()
  // An answer that names no whole file names nothing.
  expect([C.readScreenshotName("tensaku-edit\nrelative.png\n"), C.readScreenshotName("/only-a-file.png\n"), C.readScreenshotName("")]).toEqual([null, null, null])
  expect([C.readPublishedScreenshot("relative.png\n"), C.readPublishedScreenshot("/a\n/b\n"), C.readPublishedScreenshot("")]).toEqual([null, null, null])
}))

// Omasnap reads omasnap.conf with Qt's QSettings; these read as Qt reads
// them, checked against Qt's own Settings when this rule was written.
test("Omasnap's folder is read from omasnap.conf as Qt's QSettings reads it", () => {
  const read = text => C.omasnapFolder(text)
  expect(read("[colors]\ndirectory = /colors\n\n  [output]\n# Where saved screenshots go.\ndirectory = ~/Captures ; a folder of their own\n\n[later]\ndirectory = /later\n")).toBe("~/Captures")
  expect(read('[output]\ndirectory = "  /a b  "\n')).toBe("/a b")
  expect(read('[output]\ndirectory = "/semi;quoted"\n')).toBe("/semi;quoted")
  expect(read("[output]\ndirectory = /tab\\there\n")).toBe("/tab\there")
  expect(read("[output]\ndirectory = @String(/str)\n")).toBe("/str")
  expect(read("[output]\ndirectory = /first\ndirectory = /second\n")).toBe("/second")
  expect(read("[out%70ut]\ndir%65ctory = /escaped\n")).toBe("/escaped")
  expect(read("\ufeff[output]\r\ndirectory = /crlf\r\n")).toBe("/crlf")
  // A list, another type, a commented line, another section's, or none.
  expect([read("[output]\ndirectory = /a,/b\n"), read("[output]\ndirectory = @ByteArray(/b)\n"),
    read("[output]\n; directory = /no\n"), read("[Output]\ndirectory = /no\n"), read("")]).toEqual(["", "", "", "", ""])
})

test("the lists file reader and publisher keep it 0600, confirm rev before replacing, and refuse unreadable or foreign targets", () => scratch(dir => {
  const readL = (path, cap = 131072) => {
    const r = Bun.spawnSync(C.readLists(path, cap), { stdout: "pipe", stderr: "pipe" })
    return C.readListsAnswer(r.exitCode, r.stdout.length, new TextDecoder().decode(r.stdout), r.stderr.toString(), cap)
  }
  const pubL = (path, mode, body, rev = "") => {
    const env = { PATH: process.env.PATH, STONKS_TEXT: body, STONKS_REV: rev }
    return run(C.publishLists(path, mode), env)
  }

  // Create makes a 0600 file atomically via ln and refuses to overwrite an existing file.
  // The command line holds only constants and the path (no body, byte count or rev).
  const path = join(dir, "grvc.stonks.json")
  const argv = C.publishLists(path, "replace")
  expect(argv.slice(-3)).toEqual(["sh", path, "replace"])
  expect(readL(path)).toEqual({ kind: "missing" })
  const created = pubL(path, "create", '{"symbols":["AAPL"]}\n')
  const createdRev = C.readPublishedLists(created.out)
  expect([created.code, readFileSync(path, "utf8"), statSync(path).mode & 0o777, createdRev !== ""])
    .toEqual([0, '{"symbols":["AAPL"]}\n', 0o600, true])
  const again = pubL(path, "create", "{}\n")
  expect([again.code, readFileSync(path, "utf8")]).toEqual([2, '{"symbols":["AAPL"]}\n'])
  // Create's returned rev is the final inode state (after unlinking the stage temp) and passes replace at once.
  const afterCreate = pubL(path, "replace", '{"symbols":["AAPL","AMD"]}\n', createdRev)
  expect([afterCreate.code, readFileSync(path, "utf8")]).toEqual([0, '{"symbols":["AAPL","AMD"]}\n'])
  expect(Bun.spawnSync(["ls", "-A", dir]).stdout.toString().trim().split("\n")).toEqual(["grvc.stonks.json"])

  // Replace leaves 0644 permissions untouched on read, publishes 0600 when rev matches,
  // and exits 2 untouched when the file changed on disk (including same-size in-place writes).
  chmodSync(path, 0o644)
  const r0 = readL(path)
  expect([r0.kind, r0.writable, statSync(path).mode & 0o777]).toEqual(["ok", true, 0o644])
  const rep = pubL(path, "replace", '{"symbols":["MSFT"]}\n', r0.rev)
  const repRev = C.readPublishedLists(rep.out)
  expect([rep.code, readFileSync(path, "utf8"), statSync(path).mode & 0o777, repRev !== ""])
    .toEqual([0, '{"symbols":["MSFT"]}\n', 0o600, true])
  // Stale rev -> exit 2, disk untouched.
  const stale = pubL(path, "replace", '{"symbols":["STALE"]}\n', r0.rev)
  expect([stale.code, readFileSync(path, "utf8")]).toEqual([2, '{"symbols":["MSFT"]}\n'])
  // Same-size in-place overwrite moves stat rev -> exit 2, disk untouched.
  expect(Bun.spawnSync(["sh", "-c", 'printf \'{"symbols":["GOOG"]}\\n\' 1<> "$1"', "sh", path]).exitCode).toBe(0)
  const inPlace = pubL(path, "replace", '{"symbols":["NOPE"]}\n', repRev)
  expect([inPlace.code, readFileSync(path, "utf8")]).toEqual([2, '{"symbols":["GOOG"]}\n'])
  const afterInPlace = readL(path)
  // Empty or missing STONKS_TEXT -> exit 1, disk untouched, no temp left.
  const emptyText = pubL(path, "replace", "", afterInPlace.rev)
  expect([emptyText.code, readFileSync(path, "utf8")]).toEqual([1, '{"symbols":["GOOG"]}\n'])
  // A save at the 130,944-byte save cap lands whole through STONKS_TEXT.
  const maxBody = '{"note":"' + "x".repeat(131072 - 128 - 12) + '"}\n'
  expect(Buffer.byteLength(maxBody)).toBe(131072 - 128)
  const maxOk = pubL(path, "replace", maxBody, afterInPlace.rev)
  expect([maxOk.code, readFileSync(path, "utf8").length, statSync(path).mode & 0o777]).toEqual([0, maxBody.length, 0o600])
  expect(Bun.spawnSync(["ls", "-A", dir]).stdout.toString().trim().split("\n")).toEqual(["grvc.stonks.json"])

  // UTF-8 BOM and non-ASCII text read cleanly and publish with matching rev.
  writeFileSync(path, '\ufeff{"name":"Café"}\r\n')
  const bomRead = readL(path)
  expect([bomRead.kind, bomRead.text]).toEqual(["ok", '{"name":"Café"}\r\n'])
  expect(pubL(path, "replace", '{"name":"Café","ok":true}\n', bomRead.rev).code).toBe(0)

  // Dotfiles symlink to user-owned regular file keeps target mode untouched on read
  // and replaces target 0600 keeping link intact.
  const linkTarget = join(dir, "real-target.json")
  const linkPath = join(dir, "link.json")
  writeFileSync(linkTarget, '{"v":1}\n')
  chmodSync(linkTarget, 0o644)
  symlinkSync(linkTarget, linkPath)
  const lr = readL(linkPath)
  expect([lr.kind, lr.writable, statSync(linkTarget).mode & 0o777]).toEqual(["ok", true, 0o644])
  const linkRep = pubL(linkPath, "replace", '{"v":2}\n', lr.rev)
  const linkRev2 = C.readPublishedLists(linkRep.out)
  expect([linkRep.code, readFileSync(linkTarget, "utf8"), statSync(linkTarget).mode & 0o777]).toEqual([0, '{"v":2}\n', 0o600])
  expect(Bun.spawnSync(["test", "-L", linkPath]).exitCode).toBe(0)

  // A save arriving between the final pre-check and `mv --exchange` is caught by
  // inspecting the displaced file: the intervening save is swapped back intact,
  // only our staged temp is removed, and replace exits 2 (conflict).
  const raceDir = join(dir, "race-single")
  mkdirSync(raceDir)
  const raceFile = join(raceDir, "grvc.stonks.json")
  writeFileSync(raceFile, '{"v":1}\n')
  chmodSync(raceFile, 0o600)
  const raceRev = readL(raceFile).rev
  const realMv = Bun.spawnSync(["sh", "-c", "command -v mv"]).stdout.toString().trim()
  const fakeBin1 = join(dir, "fake-mv-1")
  mkdirSync(fakeBin1)
  const mvCount1 = join(dir, "mv1.count")
  writeFileSync(join(fakeBin1, "mv"), `#!/bin/sh
n=$(cat "${mvCount1}" 2>/dev/null || echo 0)
n=$((n + 1))
echo "$n" > "${mvCount1}"
if [ "$n" = 1 ]; then
  printf '{"v":"external-2"}\\n' > "${raceFile}.ext"
  "${realMv}" -f "${raceFile}.ext" "${raceFile}"
fi
exec "${realMv}" "$@"
`, { mode: 0o755 })
  const raceRes = run(C.publishLists(raceFile, "replace"), {
    PATH: `${fakeBin1}:${process.env.PATH}`, STONKS_TEXT: '{"v":"stale"}\n', STONKS_REV: raceRev
  })
  expect([raceRes.code, readFileSync(raceFile, "utf8")]).toEqual([2, '{"v":"external-2"}\n'])
  expect(Bun.spawnSync(["ls", "-A", raceDir]).stdout.toString().trim().split("\n")).toEqual(["grvc.stonks.json"])

  // A second external save landing before rollback prevents swap-back from
  // clobbering the newer save and preserves the displaced file on disk (never unlinked).
  const raceDir2 = join(dir, "race-double")
  mkdirSync(raceDir2)
  const raceFile2 = join(raceDir2, "grvc.stonks.json")
  writeFileSync(raceFile2, '{"v":1}\n')
  chmodSync(raceFile2, 0o600)
  const raceRev2 = readL(raceFile2).rev
  const fakeBin2 = join(dir, "fake-mv-2")
  mkdirSync(fakeBin2)
  const mvCount2 = join(dir, "mv2.count")
  writeFileSync(join(fakeBin2, "mv"), `#!/bin/sh
n=$(cat "${mvCount2}" 2>/dev/null || echo 0)
n=$((n + 1))
echo "$n" > "${mvCount2}"
if [ "$n" = 1 ]; then
  printf '{"v":"external-2"}\\n' > "${raceFile2}.ext2"
  "${realMv}" -f "${raceFile2}.ext2" "${raceFile2}"
  "${realMv}" "$@"
  rc=$?
  printf '{"v":"external-3"}\\n' > "${raceFile2}.ext3"
  "${realMv}" -f "${raceFile2}.ext3" "${raceFile2}"
  exit "$rc"
fi
exec "${realMv}" "$@"
`, { mode: 0o755 })
  const raceRes2 = run(C.publishLists(raceFile2, "replace"), {
    PATH: `${fakeBin2}:${process.env.PATH}`, STONKS_TEXT: '{"v":"stale"}\n', STONKS_REV: raceRev2
  })
  const keptMatch = raceRes2.err.match(/preserved displaced watchlist at (\S+)/)
  expect([raceRes2.code, readFileSync(raceFile2, "utf8"), !!keptMatch]).toEqual([1, '{"v":"external-3"}\n', true])
  expect(readFileSync(keptMatch[1], "utf8")).toBe('{"v":"external-2"}\n')

  // A symlink repointed right before `mv --exchange` restores the original target untouched and exits 2.
  const symDir = join(dir, "race-symlink")
  mkdirSync(symDir)
  const origTarget = join(symDir, "orig.json")
  const newTarget = join(symDir, "new.json")
  const symLink = join(symDir, "grvc.stonks.json")
  writeFileSync(origTarget, '{"from":"orig"}\n')
  chmodSync(origTarget, 0o644)
  writeFileSync(newTarget, '{"from":"new"}\n')
  symlinkSync(origTarget, symLink)
  const symRev = readL(symLink).rev
  const fakeBin3 = join(dir, "fake-mv-3")
  mkdirSync(fakeBin3)
  const mvCount3 = join(dir, "mv3.count")
  writeFileSync(join(fakeBin3, "mv"), `#!/bin/sh
n=$(cat "${mvCount3}" 2>/dev/null || echo 0)
n=$((n + 1))
echo "$n" > "${mvCount3}"
if [ "$n" = 1 ]; then
  ln -sfn "${newTarget}" "${symLink}"
fi
exec "${realMv}" "$@"
`, { mode: 0o755 })
  const symRes = run(C.publishLists(symLink, "replace"), {
    PATH: `${fakeBin3}:${process.env.PATH}`, STONKS_TEXT: '{"from":"stale"}\n', STONKS_REV: symRev
  })
  expect([symRes.code, readFileSync(origTarget, "utf8"), statSync(origTarget).mode & 0o777, readFileSync(newTarget, "utf8")])
    .toEqual([2, '{"from":"orig"}\n', 0o644, '{"from":"new"}\n'])

  // An external save landing right after `mv --exchange` (before newrev stat)
  // must NOT be returned as our own rev: publishLists prints no rev so ListsFile re-reads it.
  const postDir = join(dir, "race-post-exchange")
  mkdirSync(postDir)
  const postFile = join(postDir, "grvc.stonks.json")
  writeFileSync(postFile, '{"v":1}\n')
  chmodSync(postFile, 0o600)
  const postRev = readL(postFile).rev
  const fakeBin4 = join(dir, "fake-mv-4")
  mkdirSync(fakeBin4)
  writeFileSync(join(fakeBin4, "mv"), `#!/bin/sh
"${realMv}" "$@"
rc=$?
printf '{"v":"after-exchange"}\\n' > "${postFile}.post"
"${realMv}" -f "${postFile}.post" "${postFile}"
exit "$rc"
`, { mode: 0o755 })
  const postRes = run(C.publishLists(postFile, "replace"), {
    PATH: `${fakeBin4}:${process.env.PATH}`, STONKS_TEXT: '{"v":"ours"}\n', STONKS_REV: postRev
  })
  expect([postRes.code, C.readPublishedLists(postRes.out), readFileSync(postFile, "utf8")])
    .toEqual([0, "", '{"v":"after-exchange"}\n'])

  // An explicitly read-only file owned by the user in a writable directory (direct or via symlink)
  // reports writable: false and is refused on replace without modifying its contents or mode.
  if (process.getuid() !== 0) {
    const roFile = join(dir, "readonly.json")
    writeFileSync(roFile, '{"v":"ro"}\n', { mode: 0o444 })
    chmodSync(roFile, 0o444)
    const roRead = readL(roFile)
    expect([roRead.kind, roRead.writable, statSync(roFile).mode & 0o777]).toEqual(["ok", false, 0o444])
    expect(pubL(roFile, "replace", '{"v":"overwrite"}\n', roRead.rev).code).toBe(2)
    expect([readFileSync(roFile, "utf8"), statSync(roFile).mode & 0o777]).toEqual(['{"v":"ro"}\n', 0o444])

    const roTarget = join(dir, "ro-target.json")
    const roLink = join(dir, "ro-link.json")
    writeFileSync(roTarget, '{"v":"ro-link"}\n', { mode: 0o400 })
    chmodSync(roTarget, 0o400)
    symlinkSync(roTarget, roLink)
    const roLinkRead = readL(roLink)
    expect([roLinkRead.kind, roLinkRead.writable, statSync(roTarget).mode & 0o777]).toEqual(["ok", false, 0o400])
    expect(pubL(roLink, "replace", '{"v":"overwrite"}\n', roLinkRead.rev).code).toBe(2)
    expect([readFileSync(roTarget, "utf8"), statSync(roTarget).mode & 0o777]).toEqual(['{"v":"ro-link"}\n', 0o400])

    // Making the file writable again allows the save to land.
    chmodSync(roFile, 0o600)
    const rwRead = readL(roFile)
    expect(rwRead.writable).toBe(true)
    expect(pubL(roFile, "replace", '{"v":"saved"}\n', rwRead.rev).code).toBe(0)
    expect(readFileSync(roFile, "utf8")).toBe('{"v":"saved"}\n')
    chmodSync(roTarget, 0o600)
  }

  // Dangling symlink is refused (not missing), and non-owned symlink is read-only and refused on replace.
  const danglingLink = join(dir, "dangling-link.json")
  symlinkSync(join(dir, "missing-target.json"), danglingLink)
  expect(readL(danglingLink)).toEqual({ kind: "refused" })
  expect(pubL(danglingLink, "replace", "NOPE", linkRev2).code).toBe(2)
  if (process.getuid() !== 0 && existsSync("/etc/hostname")) {
    const foreignLink = join(dir, "foreign.json")
    symlinkSync("/etc/hostname", foreignLink)
    const fr = readL(foreignLink)
    expect([fr.kind, fr.writable]).toEqual(["ok", false])
    // A link retargeted to someone else's file fails the revision check before staging (exit 2).
    expect(pubL(foreignLink, "replace", "NOPE", linkRev2).code).toBe(2)
  }
}))

test("a saved file is read only when it is a regular file of at most its cap, at once, and a missing one is told apart from one that can't be read", () => scratch(dir => {
  // Decoded as Qt does it here: a byte that isn't UTF-8 as U+FFFD, and a
  // byte-order mark at the start dropped.
  const read = (path, cap = 16) => {
    const began = Date.now()
    const r = Bun.spawnSync(C.readSaved(path, cap), { stdout: "pipe", stderr: "pipe" })
    expect(Date.now() - began).toBeLessThan(2000)
    return C.readSavedFile(r.exitCode, r.stdout.length, new TextDecoder().decode(r.stdout), cap)
  }
  const file = join(dir, "lists.json")
  writeFileSync(file, "x".repeat(16))
  expect(read(file)).toEqual({ text: "x".repeat(16) })
  writeFileSync(file, "x".repeat(17))
  expect(read(file)).toEqual({ refused: true })
  writeFileSync(file, "")
  expect(read(file)).toEqual({ text: "" })
  // A file that isn't UTF-8, as an editor saving Latin-1 leaves "Café", is
  // read lossily, and says so. A byte-order mark, and a U+FFFD the file
  // holds, lose nothing.
  writeFileSync(file, Buffer.from('{"name":"Caf\xe9"}', "latin1"))
  expect(read(file, 64)).toEqual({ text: '{"name":"Caf\ufffd"}', lossy: true })
  writeFileSync(file, '\ufeff{"name":"Café"}')
  expect(read(file, 64)).toEqual({ text: '{"name":"Café"}' })
  writeFileSync(file, '{"name":"\ufffd"}')
  expect(read(file, 64)).toEqual({ text: '{"name":"\ufffd"}' })
  // Through a link to a regular file, as a hand-made setup may have it.
  writeFileSync(file, "{}")
  symlinkSync(file, join(dir, "linked"))
  expect(read(join(dir, "linked"))).toEqual({ text: "{}" })
  expect(read(join(dir, "none"))).toEqual({ missing: true })
  symlinkSync(join(dir, "gone"), join(dir, "dangling"))
  expect(read(join(dir, "dangling"))).toEqual({ missing: true })
  // A folder, a FIFO no one writes, and a device that never ends: refused,
  // the FIFO at once.
  mkdirSync(join(dir, "folder"))
  expect(read(join(dir, "folder"))).toEqual({ refused: true })
  expect(Bun.spawnSync(["mkfifo", join(dir, "fifo")]).exitCode).toBe(0)
  expect(read(join(dir, "fifo"))).toEqual({ refused: true })
  symlinkSync("/dev/zero", join(dir, "zero"))
  expect(read(join(dir, "zero"))).toEqual({ refused: true })
  // One its owner can't read.
  if (process.getuid() !== 0) {
    chmodSync(file, 0)
    expect(read(file)).toEqual({ refused: true })
  }
}))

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
  // Nothing made yet: each look's sources come whole, with no stamp. They
  // name every file the sounds are made from, so a change to any of them
  // makes the sounds again.
  const first = survey()
  expect([first.sums.smooth.length, first.sums.retro.length, first.stamps, first.have]).toEqual([8, 8, {}, {}])
  expect(first.sums.smooth.map(line => line.slice(34)).filter(name => !name.startsWith("sounds/"))).toEqual(["ChartSound.js", "Sounds.qml", "Waking.js"])
  // A stamp, a file made before it, and one written after it by an older Stonks.
  writeFileSync(join(cache, "stamp-smooth"), "abc123\n")
  writeFileSync(join(cache, "chime-smooth-1.wav"), "")
  writeFileSync(join(cache, "chime-smooth-2.wav"), "")
  utimesSync(join(cache, "chime-smooth-1.wav"), 1000, 1000)
  utimesSync(join(cache, "stamp-smooth"), 2000, 2000)
  utimesSync(join(cache, "chime-smooth-2.wav"), 3000, 3000)
  const later = survey()
  expect([later.stamps, later.have]).toEqual([{ smooth: "abc123" }, { "chime-smooth-1.wav": true }])
  // A source missing from the answer leaves that look to be made again.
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
  // Failing, empty, unknown, or timed-out DND checks keep the bell quiet.
  expect(ask("exit 1\n", quiet)).toBe(false)
  expect(ask("echo ''\n", quiet)).toBe(false)
  expect(ask("sleep 3\n", quiet)).toBe(false)
  // A call's microphone running stops it; a paused one, or a level meter
  // reading a speaker, doesn't.
  expect(ask("echo off\n", JSON.stringify([stream("Stream/Input/Audio", "running")]))).toBe(false)
  expect(ask("echo off\n", JSON.stringify([stream("Stream/Input/Audio", "suspended"), stream("Stream/Input/Audio", "running", true)]))).toBe(true)
  // An answer that doesn't read counts as recording.
  expect(ask("echo off\n", "not json")).toBe(false)
}))

// The shell stops a command as QProcess::terminate does, with a TERM to the
// one it started, and kills it outright as it destroys its Process
// (~Process, QProcess::kill): a KILL to that one alone. Either way, what that
// started ends with it. Each stand-in hangs, its PID kept.
test("a request, a bell's check, a paste or the silence, stopped or killed outright by the shell, ends with everything it started", async () => {
  const dir = mkdtempSync(join(tmpdir(), "stonks-commands-"))
  try {
    const bin = join(dir, "bin")
    const commands = [
      ["curl", F.curlCommand(["https://example.com/a", "https://example.com/b"], 1000)],
      ["pw-dump", C.bellCheck()],
      ["wl-paste", C.pastedText(false, 4096)],
      ["pw-cat", C.silenceStream(30)]
    ]
    for (const [name] of commands) standIn(bin, name, `echo $$ > "${dir}/${name}.pid"\nsleep 3600 &\necho $! > "${dir}/${name}.child"\nwait\n`)
    standIn(bin, "omarchy-shell", "echo off\n")
    // A process gone, or a zombie no one has reaped yet, has ended.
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

// Curl stops a body past --max-filesize, and the cap holds again where
// curl's output leaves it, whatever curl writes. The rows asked first show
// first, so each answer passes on as it comes, not with the next.
test("a request hands on each answer whole as it comes, and never more than its cap for each URL, however much curl writes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "stonks-commands-"))
  try {
    const bin = join(dir, "bin")
    const env = { PATH: bin + ":" + process.env.PATH }
    const first = "{\"chart\":1}\n@@stonks 0 200 0 \n", second = "{\"chart\":2}\n@@stonks 1 200 0 \n"
    standIn(bin, "curl", `printf '%s' '${first}'\nsleep 1\nprintf '%s' '${second}'\n`)
    const proc = Bun.spawn(F.curlCommand(["https://example.com/a", "https://example.com/b"], 1000), { env, stdout: "pipe", stderr: "ignore" })
    const reader = proc.stdout.getReader()
    let text = "", early = null
    const started = Date.now()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      text += new TextDecoder().decode(value)
      if (early === null && text === first) early = Date.now() - started < 800
    }
    expect([early, text]).toEqual([true, first + second])
    standIn(bin, "curl", "head -c 1000000 /dev/zero\n")
    const flood = run(F.curlCommand(["https://example.com/a", "https://example.com/b"], 1000), env)
    expect(flood.out.length).toBe(2 * (1000 + F.MARK_ROOM))
    // URLs carry symbols and search words, so they ride stdin (-K -) rather
    // than argv, and only strict https URLs without config metacharacters pass.
    const secretUrls = ["https://query2.finance.yahoo.com/v1/finance/search?q=PRIVATE_QUERY", "https://example.com/b"]
    const argv = F.curlCommand(secretUrls, 1000)
    expect(argv.some(a => a.includes("PRIVATE_QUERY") || a.includes("https://"))).toBe(false)
    const cfg = F.curlConfig(secretUrls)
    expect(cfg).toBe('url = "https://query2.finance.yahoo.com/v1/finance/search?q=PRIVATE_QUERY"\nurl = "https://example.com/b"\n')
    for (const bad of [
      [],
      ["http://example.com/a"],
      ['https://example.com/a"'],
      ["https://example.com/a\\b"],
      ["https://example.com/a b"],
      ["https://example.com/a\nurl = \"https://evil.test\""],
      ["https://example.com/a\x00"],
      ["https://example.com/<a>"]
    ]) expect(F.curlConfig(bad)).toBeNull()
    // Optional headers and response-header inclusion ride stdin (-K -) too,
    // never argv, and any header with config metacharacters or control chars fails closed.
    const authCfg = F.curlConfig(["https://query1.finance.yahoo.com/v1/test/getcrumb"],
      { headers: ["Cookie: A3=abc-123_456&d=1"], includeHeaders: true })
    expect(authCfg).toBe('include\nheader = "Cookie: A3=abc-123_456&d=1"\nurl = "https://query1.finance.yahoo.com/v1/test/getcrumb"\n')
    for (const badHeader of [
      "",
      "Cookie:",
      "Cookie: ",
      "Cookie:   ",
      "Cookie: a ",
      "NoColon",
      "Bad Name: value",
      'Cookie: a"b',
      "Cookie: a\\b",
      "Cookie: a\nurl = \"https://evil.test\"",
      "Cookie: a\rX-Evil: 1",
      "Cookie: a\x00b",
      "Cookie: a\x7fb",
      "Cookie: café",
      "Cookie: " + "a".repeat(4097)
    ]) expect(F.curlConfig(["https://example.com/a"], { headers: [badHeader] }), badHeader).toBeNull()
    expect(F.curlConfig(["https://example.com/a"], { headers: Array.from({ length: 5 }, (_, i) => `X-H${i}: ok`) })).toBeNull()
    standIn(bin, "curl", 'printf "ARGS:%s\\n" "$*"\ncat\n')
    const piped = run(argv, env, cfg)
    expect(piped.out.startsWith("ARGS:-q --proto =https ")).toBe(true)
    expect(piped.out).toContain("-K -")
    expect(piped.out).toContain(cfg)
    // A multi-URL run caps both the URL count in curlConfig and the aggregate
    // timeout and head -c budget in curlCommand.
    const many = Array.from({ length: 70 }, (_, i) => `https://example.com/${i}`)
    expect(F.curlConfig(many)).toBeNull()
    const capped = F.curlCommand(many, F.SPARK_CAP)
    expect(Number(capped[3])).toBeLessThanOrEqual(10 * F.MOST_URLS + 5)
    expect(capped.join(" ")).toContain("head -c " + F.MOST_URLS * (F.SPARK_CAP + F.MARK_ROOM))
    // Real curl: -q comes first so ~/.curlrc is ignored, --proto =https
    // refuses non-HTTPS URLs before opening any socket (exit code 1), and
    // curl follows no redirects.
    expect(argv.indexOf("-q")).toBeGreaterThan(0)
    expect(argv.some(a => a === "-L" || a === "--location")).toBe(false)
    writeFileSync(join(dir, ".curlrc"), '-w "FROM_CURLRC\\n"\n')
    const realEnv = { HOME: dir, PATH: process.env.PATH }
    const plainHttp = run(F.curlCommand(["http://127.0.0.1:1/"], 1000), realEnv, 'url = "http://127.0.0.1:1/"\n')
    expect(plainHttp.out).not.toContain("FROM_CURLRC")
    expect(plainHttp.out).toMatch(new RegExp(F.ANSWER_MARK + " 0 000 1\\b"))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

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
    // As pw-cat says its stream's properties, line by line, before it plays.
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

test("an update asks Stonks to restart the shell only when the plugin's folder moved, and a second update, opened while the first asks, runs nothing", () => scratch(dir => {
  const home = join(dir, "home")
  const plugin = join(home, ".config/omarchy/plugins/grvc.stonks")
  mkdirSync(plugin, { recursive: true })
  const git = (...args) => Bun.spawnSync(["git", "-C", plugin, "-c", "user.name=t", "-c", "user.email=t@t", ...args])
  git("init", "-q")
  git("commit", "-q", "--allow-empty", "-m", "one")
  const bin = join(dir, "bin")
  const log = join(dir, "omarchy.log")
  // While `hold` is there, Omarchy's update waits on its question, and says
  // so in `asking`.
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
  // Omarchy's update shows the changes with git, whose pager would hold a
  // long list until q is pressed, with nothing saying so: git runs without
  // one, so the changes print and Omarchy's question follows.
  expect(update(false)).toEqual(["plugin update grvc.stonks", "the changes' pager: cat"])
  // Stonks restarts the shell if it holds no change unsaved then.
  expect(update(true)).toEqual(["plugin update grvc.stonks", "the changes' pager: cat", "omarchy-shell grvc.stonks restartIfSaved"])
  // The update alone, as while a change is unsaved, never restarts.
  expect(update(true, false)).toEqual(["plugin update grvc.stonks", "the changes' pager: cat"])
  // A second update, opened while the first waits on its question, says so
  // and runs nothing: the first moving the folder would have had it ask for
  // the restart whatever its own answer.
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

// The clipboard's owner is the stand-in wl-paste beside the stand-in curl
// (test/qml/bin/wl-paste), as the walks have it.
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
  // 4096 bytes of a two-byte character: the cap is counted in bytes.
  const whole = "é".repeat(2048)
  owner("text", whole)
  expect(paste(false).text).toBe(whole)
  owner("text", whole + "x")
  expect(paste(false).text).toBe(null)
  // A field is one line.
  owner("text", "AAPL\nMSFT\r\nNVDA")
  expect(paste(false).text).toBe("AAPL MSFT NVDA")
  // The middle button's is the primary selection.
  owner("text", "TSLA", "wl-paste.primary")
  expect(paste(true).text).toBe("TSLA")
  owner("none")
  expect(paste(false).text).toBe(null)
  // One that never stops is cut at once.
  owner("endless")
  const endless = paste(false)
  expect(endless.text).toBe(null)
  expect(endless.ms).toBeLessThan(1000)
  // One that never answers is stopped at 2 s, and gone.
  owner("silent")
  const silent = paste(false)
  expect(silent.text).toBe(null)
  expect(silent.ms).toBeGreaterThanOrEqual(1900)
  expect(silent.ms).toBeLessThan(3500)
  // Killed, it can stay listed for a moment until it's reaped.
  const stuck = "/proc/" + readFileSync(join(state, "wl-paste.pid"), "utf8").trim()
  const until = Date.now() + 1000
  while (existsSync(stuck) && Date.now() < until) Bun.sleepSync(20)
  expect(existsSync(stuck)).toBe(false)
}))

// ---------------------------------------------------------------- waking the sound output

const W = load("Waking.js")

test("a chime as the output wakes keeps its whole lead-in, and as the lead-in shrinks no chime sent 45 ms after another starts before it", () => {
  const woke = { wokeAt: 0, awakeAt: -1, asleepAfter: 4000, silenceRunning: false }
  // Woken, with nothing heard yet: the whole 150 ms, with or without the
  // silence playing.
  expect([W.leadInAt(0, woke), W.leadInAt(500, woke), W.leadInAt(0, { ...woke, silenceRunning: true })]).toEqual([150, 150, 150])
  // The silence heard reaching it at 200: each chime's sound starts after
  // the last one's, in a run of chimes 45 ms apart.
  const heard = { ...woke, awakeAt: 200, silenceRunning: true }
  const starts = Array.from({ length: 20 }, (_, i) => 200 + 45 * i).map(t => t + W.leadInAt(t, heard))
  expect(starts.every((start, i) => i === 0 || start > starts[i - 1])).toBe(true)
  expect([W.leadInAt(200, heard), W.leadInAt(650, heard)]).toEqual([150, 0])
  // In 30 ms steps, each a sound made ahead (`Sounds.leadSteps`).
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
  // A WAV header for 24 kHz mono 16-bit, and four samples.
  const wav = new ArrayBuffer(44 + 8)
  const d = new DataView(wav)
  d.setUint32(4, 36 + 8, true)
  d.setUint32(24, 24000, true)
  d.setUint32(40, 8, true)
  new Uint8Array(wav, 44).set([1, 2, 3, 4, 5, 6, 7, 8])
  const led = W.withLeadIn(wav, 150)
  const o = new DataView(led)
  // 150 ms at 24,000 samples a second, two bytes each.
  expect([led.byteLength, o.getUint32(4, true), o.getUint32(40, true), o.getUint32(24, true)]).toEqual([44 + 7200 + 8, 36 + 7208, 7208, 24000])
  expect([...new Uint8Array(led, 44, 7200)].every(b => b === 0)).toBe(true)
  expect([...new Uint8Array(led, 44 + 7200)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
})
