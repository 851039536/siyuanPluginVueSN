// 产物目录规则单测：路径段匹配、大小写、风险标记、目录去重
import { describe, expect, it } from "vitest"
import { ARTIFACT_DIR_NAMES, ARTIFACT_RULES, artifactFolderGlobs, matchArtifactRules } from "./artifactRules"

function ids(path: string): string[] {
  return matchArtifactRules(path).map((rule) => rule.id)
}

describe("artifactRules：路径匹配", () => {
  it("按目录段命中，嵌套路径同样生效", () => {
    expect(ids("src/bin/Debug/app.dll")).toEqual(["dotnet"])
    expect(ids("node_modules/pkg/index.js")).toEqual(["js"])
    expect(ids("apps/web/.next/server/page.js")).toEqual(["js"])
    expect(ids("pkg/__pycache__/mod.pyc")).toEqual(["python"])
  })

  it("大小写不敏感；.vs 与普通 vs 区分", () => {
    expect(ids("src/BIN/app.dll")).toEqual(["dotnet"])
    expect(ids(".VS/launch.json")).toEqual(["dotnet"])
    expect(ids("vs/readme.md")).toEqual([])
  })

  it("文件名本身叫 bin 不算目录命中", () => {
    expect(ids("docs/bin")).toEqual([])
    expect(ids("bin")).toEqual([])
  })

  it("同一路径可命中多条规则", () => {
    expect(ids("build/target/output.zip").sort()).toEqual(["jvm", "risky-build"])
  })

  it("补充生态：Unity / Unreal / Flutter / C++ 目录", () => {
    expect(ids("Assets/Library/ScriptAssemblies/Game.dll")).toEqual(["unity"])
    expect(ids("Game/Intermediate/Shader/x.pch")).toEqual(["unreal"])
    expect(ids("Game/Saved/Logs/Game.log")).toEqual(["unity", "unreal"])
    expect(ids(".dart_tool/package_config.json")).toEqual(["flutter"])
    expect(ids("cmake-build-debug/CMakeCache.txt")).toEqual(["cpp"])
    expect(ids("CMakeFiles/3.28/CompilerIdCXX/a.cpp")).toEqual(["cpp"])
  })

  it("风险目录带 risky 标记", () => {
    const risky = ARTIFACT_RULES.filter((rule) => rule.risky).map((rule) => rule.id)
    expect(risky).toEqual(["risky-build", "risky-ide"])
    expect(ids("vendor/lib/x.go")).toEqual(["risky-build"])
    expect(ids(".idea/workspace.xml")).toEqual(["risky-ide"])
  })
})

describe("artifactRules：目录合并", () => {
  it("按规则顺序合并去重，未知 id 忽略", () => {
    expect(artifactFolderGlobs(["dotnet", "risky-build", "unknown"])).toEqual([
      "bin", "obj", ".vs", "packages", ".nuget", "build", "out", "vendor",
    ])
    expect(artifactFolderGlobs(["js", "js"])).toEqual([
      "node_modules", "dist", "coverage", ".next", ".nuxt", ".turbo", ".parcel-cache", ".svelte-kit", "storybook-static",
    ])
  })

  it("ARTIFACT_DIR_NAMES 覆盖全部规则目录且去重", () => {
    const expected = new Set(ARTIFACT_RULES.flatMap((rule) => rule.dirNames))
    expect(new Set(ARTIFACT_DIR_NAMES)).toEqual(expected)
    expect(ARTIFACT_DIR_NAMES.length).toBe(expected.size)
  })
})
