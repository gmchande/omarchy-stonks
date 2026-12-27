import { test, expect } from "bun:test"
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

// Exercise the actual gate, including its exit status, on disposable sources.
test("boundaries catch unsafe bindings and fail when either Bun check cannot run", () => {
  const root = join(import.meta.dir, "..")
  const cwd = mkdtempSync(join(tmpdir(), "boundaries-"))
  const run = (setup = "") => {
    const result = Bun.spawnSync(["bash", "-c", setup + "\nbash test/boundaries.sh"], { cwd })
    return { code: result.exitCode, report: result.stdout.toString() }
  }
  try {
    mkdirSync(join(cwd, "test/qml"), { recursive: true })
    mkdirSync(join(cwd, ".github/workflows"), { recursive: true })
    const sources = readdirSync(root).filter(f => /\.(js|qml)$/.test(f))
    for (const path of [...sources, "README.md", "manifest.json", "test/boundaries.sh", "test/load.js"])
      copyFileSync(join(root, path), join(cwd, path))

    const probe = join(cwd, "Probe.qml")
    writeFileSync(probe, 'StonksText { text: "Image { } Text { } ToolTip { }"; /* textFormat: Text.RichText */ }')
    expect(run()).toEqual({ code: 0, report: "" })
    const broken = run("bun() { return 1; }; export -f bun")
    expect(broken.code).toBe(1)
    expect(broken.report).toContain("QML check failed")
    expect(broken.report).toContain("host check failed")

    const cases = [
      'Text { textFormat: Text.PlainText }',
      'component BadWord: Text { textFormat: Text.PlainText }',
      'StonksText { textFormat: Text.RichText }',
      'StonksText { Component.onCompleted: textFormat = Text.StyledText }',
      'Field { placeholderText: "bad" }',
      'Controls.Label {}', 'Label {}', 'TextArea {}', 'TextEdit {}', 'Image {}', 'BorderImage {}', 'AnimatedImage {}', 'ToolTip {}', 'WebView {}',
      'Item { Component.onCompleted: Qt.openUrlExternally("https://example.com") }',
      'Item { Component.onCompleted: eval("1") }',
      'Item { Component.onCompleted: Function("return 1")() }'
    ]
    writeFileSync(probe, cases.join("\n") + '\nComponent.onCompleted: { runner.startDetached(); Qt.createQmlObject("import QtQuick; Item{}", parent) }')
    writeFileSync(join(cwd, "Regex.qml"), 'Item { function strip(s) { return s.replace(/"/g, "") }\n Image { source: "x" }\n Text { text: x }\n property string tail: "end" }')
    // Also verify scripted() catches VAR=1 prefixes, `command` wrappers, `/bin/sh -ec`, and XMLHttpRequest.
    writeFileSync(join(cwd, "Commands.js"),
      '\nfunction badPrefix() { var x = new XMLHttpRequest(); return ["/bin/sh", "-ec", "FOO=1 command nc https://example.com && BAR=2 wget https://example.com", "/bin/sh"] }\n',
      { flag: "a" })
    const bindings = [
      'command: ok ? ["unexpected"] : []',
      'command: getCommand()',
      'command: Commands.dndCheck()\n  instanceof Array ? ["unexpected"] : []',
      'command: Commands.dndCheck()\n  in other ? ["unexpected"] : []',
      'onReady: command = ["unexpected"]',
      'command: Commands.dndCheck()\n  , ["unexpected"]',
      'command: Commands.dndCheck() || ["unexpected"]',
      'command: Commands.bounded(4, ok ? ["unexpected"] : [])',
      'command: Commands.dndCheck()\n  ? ["unexpected"] : []'
    ]
    writeFileSync(join(cwd, "Camera.qml"), bindings.join("\n") + "\n", { flag: "a" })
    const unsafe = run()
    expect(unsafe.code).toBe(1)
    expect(unsafe.report).toContain("startDetached")
    expect(unsafe.report).toContain("createQmlObject")
    expect(unsafe.report).toContain("XMLHttpRequest")
    expect(unsafe.report).toContain("Regex.qml:2:")
    expect(unsafe.report).toContain("Regex.qml:3:")
    expect(unsafe.report).toContain("nc:")
    expect(unsafe.report).toContain("wget:")
    cases.forEach((source, i) => expect(unsafe.report, source).toContain("Probe.qml:" + (i + 1) + ":"))
    expect(unsafe.report.match(/Camera.qml:\d+: .*command/g)?.length).toBe(bindings.length)
  } finally {
    rmSync(cwd, { recursive: true })
  }
})
