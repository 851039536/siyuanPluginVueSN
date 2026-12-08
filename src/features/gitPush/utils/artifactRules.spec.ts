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

  it("目录名按小写比较：大写/小写写法都能命中", () => {
    expect(ids("src/BIN/app.dll")).toEqual(["dotnet"])
    expect(ids(".VS/launch.json")).toEqual(["dotnet"])
    expect(ids("Assets/LIBRARY/ScriptAssemblies/Game.dll")).toEqual(["unity"])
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

  it("目录名保留真实大小写（BFG 区分大小写）", () => {
    expect(artifactFolderGlobs(["unity"])).toEqual(["Library", "Temp", "Logs"])
    expect(artifactFolderGlobs(["unreal"])).toEqual(["Binaries", "Intermediate", "Saved", "DerivedDataCache"])
    expect(artifactFolderGlobs(["cpp"])).toEqual([
      "CMakeFiles",
      "cmake-build-debug",
      "cmake-build-release",
      "cmake-build-relwithdebinfo",
      "cmake-build-minsizerel",
    ])
  })

  it("有仓库实际路径时优先用仓库里的大小写", () => {
    // 仓库把 Unity 的目录写成了小写：按实际写法传，BFG 才匹配得上
    expect(artifactFolderGlobs(["unity"], ["Assets/library/Game.dll", "Temp/x"])).toEqual([
      "library", "Temp", "Logs",
    ])
    // 没有实际路径（或没命中该目录）时回退到规范名
    expect(artifactFolderGlobs(["unity"], ["src/app.ts"])).toEqual(["Library", "Temp", "Logs"])
    // 同一规则重复传入：目录只保留一次（去重按小写比较）
    expect(artifactFolderGlobs(["unity", "unity"], ["Game/Saved/Logs/g.log"])).toEqual([
      "Library", "Temp", "Logs",
    ])
  })

  it("ARTIFACT_DIR_NAMES 覆盖全部规则目录（小写）且去重", () => {
    const expected = new Set(ARTIFACT_RULES.flatMap((rule) => rule.dirNames.map((name) => name.toLowerCase())))
    expect(new Set(ARTIFACT_DIR_NAMES)).toEqual(expected)
    expect(ARTIFACT_DIR_NAMES.length).toBe(expected.size)
    expect(ARTIFACT_DIR_NAMES).toContain("library")
    expect(ARTIFACT_DIR_NAMES).not.toContain("Library")
  })
})
